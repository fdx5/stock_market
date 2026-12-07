"""Persistent storage for the AI 종목예측 batch results.

Unlike the rest of this app's data (price/indicator/news caches that live only in
the in-process TTL cache and are re-derived on demand), a prediction is a claim
made at a specific point in time that must still be readable tomorrow — both to
show it on the page and to let anyone check it against what actually happened.
That means a real table, so this follows comment_store.py's Turso-with-local-
fallback pattern rather than the cache.
"""

import json
import logging
import queue
import os
import threading
import time
from pathlib import Path

from app.services import libsql_gate, turso
from dotenv import load_dotenv

from app.data.prediction_universe import MARKET_KOSDAQ, MARKET_KOSPI, MARKET_NASDAQ

load_dotenv()

logger = logging.getLogger(__name__)

TURSO_DATABASE_URL = os.environ.get("TURSO_DATABASE_URL")
TURSO_AUTH_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")

LOCAL_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "store" / "predictions.db"

# Bounded + breakered, so a sick Turso cannot drain the worker threadpool and
# take the whole site down with it. See services/libsql_gate.py.
_gate = libsql_gate.Gate("prediction_store")

# Page reads get their own small pool of connections, each behind its own gate. The
# batch and the grader write a session's ~94 rows one statement at a time, and a
# dropped Turso stream adds reconnect pauses on top — seconds with the writer's lock
# held. Readers queued on that same lock ran past its 4s bound and the AI 예측 page
# answered `503 prediction_store: busy for over 4.0s`. A single read connection was
# not enough either: a cold page (after a deploy) asks for six or seven things at
# once, the accuracy summary alone pulls ~12k rows, and they queued past the bound
# behind each other. With a few connections they run side by side.
_READ_POOL_SIZE = 4
_READ_WAIT_SECONDS = 4.0
_read_gates = [libsql_gate.Gate(f"prediction_store_read{i}") for i in range(_READ_POOL_SIZE)]
_read_free: "queue.Queue[int]" = queue.Queue()
for _i in range(_READ_POOL_SIZE):
    _read_free.put(_i)
_conns: dict = {}

# The columns the spec asks for are collect_date/predict_date/stock_code/stock_name/
# predict_result/predict_price/change_rate/detail/created_at/updated_at. Four more are
# carried alongside them because the page can't be built without them: `market` (the
# page groups by KOSPI/KOSDAQ/NASDAQ and the two batches write on different schedules),
# `base_price` (an absolute 예측시세 means nothing without the close it moved from),
# and `score`/`confidence` (the 40/60 weighted total and its strength — what the UI
# renders as the conviction gauge).
#
# The rest of the table is the prediction's account of itself: the three direction
# probabilities and the 보합 band they were measured against, the reliability score with
# the reasons behind it, the close explanation and its evidence list — and the five
# grading columns, which stay NULL until the predicted session has actually traded and
# prediction_grader fills them in.
#
# UNIQUE(collect_date, stock_code) is what makes a re-run an update instead of a
# duplicate: the GitHub Actions cron can fire twice (a retry, a manual dispatch after
# a failure) and the second run must overwrite the first day's row, not append to it.
_SCHEMA = """
CREATE TABLE IF NOT EXISTS stock_predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collect_date TEXT NOT NULL,
    predict_date TEXT NOT NULL,
    stock_code TEXT NOT NULL,
    stock_name TEXT NOT NULL,
    market TEXT NOT NULL,
    predict_result TEXT NOT NULL,
    base_price REAL NOT NULL,
    predict_price REAL NOT NULL,
    change_rate REAL NOT NULL,
    score REAL NOT NULL,
    confidence TEXT NOT NULL,
    detail TEXT NOT NULL,
    prob_up REAL,
    prob_flat REAL,
    prob_down REAL,
    flat_band REAL,
    reliability REAL,
    reliability_grade TEXT,
    reliability_notes TEXT,
    close_change_rate REAL,
    close_summary TEXT,
    evidence TEXT,
    market_cap REAL,
    actual_price REAL,
    actual_change_rate REAL,
    actual_result TEXT,
    hit INTEGER,
    graded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (collect_date, stock_code)
)
"""

# Columns added after the table first shipped. A deployed database (Turso, or a local
# predictions.db from an earlier run) already has the original 14 columns and rows in
# them, so CREATE TABLE IF NOT EXISTS is a no-op there and these have to be introduced
# by ALTER. Every one is nullable with no default: an existing row genuinely has no
# probability or grade, and backfilling a zero would be indistinguishable from a real
# 0% that some later query would then average in.
_ADDED_COLUMNS = (
    ("prob_up", "REAL"),
    ("prob_flat", "REAL"),
    ("prob_down", "REAL"),
    ("flat_band", "REAL"),
    ("reliability", "REAL"),
    ("reliability_grade", "TEXT"),
    ("reliability_notes", "TEXT"),
    ("close_change_rate", "REAL"),
    ("close_summary", "TEXT"),
    ("evidence", "TEXT"),
    # Snapshotted per row rather than read from the live roster: market-cap rank shifts
    # daily, and a past session's page has to order its names the way they ranked *that
    # day*, not the way they rank now.
    ("market_cap", "REAL"),
    ("actual_price", "REAL"),
    ("actual_change_rate", "REAL"),
    ("actual_result", "TEXT"),
    ("hit", "INTEGER"),
    ("graded_at", "TEXT"),
    # Pre-open KOSPI200 night-futures revision (prediction_night). Beta and volatility
    # are written by the evening batch; the rest only once the night session has
    # closed. The pre_night_* columns keep the evening forecast exactly as published,
    # so revising the call never loses what the batch originally said.
    ("night_beta", "REAL"),
    ("volatility_pct", "REAL"),
    ("night_fut_pct", "REAL"),
    ("night_applied_at", "TEXT"),
    ("pre_night_result", "TEXT"),
    ("pre_night_change_rate", "REAL"),
    ("pre_night_predict_price", "REAL"),
)

# One row per night session, written once (insert-or-ignore) by the pre-open revision.
# It is the only record of what the night futures actually did, kept so the coefficient
# in prediction_night can be re-measured against real sessions instead of the proxy
# backtest it was set from.
_NIGHT_SCHEMA = """
CREATE TABLE IF NOT EXISTS night_futures_sessions (
    session_date TEXT PRIMARY KEY,
    night_close REAL NOT NULL,
    day_futures_close REAL NOT NULL,
    change_pct REAL NOT NULL,
    quote_time INTEGER,
    captured_at TEXT NOT NULL
)
"""

# The page's hot queries are "everything predicted for date X" (the date navigator),
# "this stock's prediction history" (the accuracy strip on a card), and "which rows are
# still waiting to be graded" (the grader, which runs at the head of every batch). All
# three scan the whole table without these.
_INDEXES = (
    "CREATE INDEX IF NOT EXISTS idx_predictions_predict_date ON stock_predictions (predict_date)",
    "CREATE INDEX IF NOT EXISTS idx_predictions_code_date ON stock_predictions (stock_code, predict_date)",
    "CREATE INDEX IF NOT EXISTS idx_predictions_market_predict ON stock_predictions (market, predict_date)",
    # has_run (the scheduler, every 5 minutes in its window) filters on collect_date.
    "CREATE INDEX IF NOT EXISTS idx_predictions_collect_market ON stock_predictions (collect_date, market)",
)

# (db column, row-dict key). One list drives the INSERT, the UPDATE-on-conflict, the
# SELECT and the row->dict mapping, so adding a field is a single edit and the four
# statements can't drift out of alignment — which they did silently the first time a
# column was added by hand.
_WRITE_FIELDS = (
    ("collect_date", "collect_date"),
    ("predict_date", "predict_date"),
    ("stock_code", "code"),
    ("stock_name", "name"),
    ("market", "market"),
    ("predict_result", "result"),
    ("base_price", "base_price"),
    ("predict_price", "predict_price"),
    ("change_rate", "change_rate"),
    ("score", "score"),
    ("confidence", "confidence"),
    ("detail", "detail"),
    ("prob_up", "prob_up"),
    ("prob_flat", "prob_flat"),
    ("prob_down", "prob_down"),
    ("flat_band", "flat_band"),
    ("reliability", "reliability"),
    ("reliability_grade", "reliability_grade"),
    ("reliability_notes", "reliability_notes"),
    ("close_change_rate", "close_change_rate"),
    ("close_summary", "close_summary"),
    ("evidence", "evidence"),
    ("market_cap", "market_cap"),
    ("night_beta", "night_beta"),
    ("volatility_pct", "volatility_pct"),
    ("night_fut_pct", "night_fut_pct"),
    ("night_applied_at", "night_applied_at"),
    ("pre_night_result", "pre_night_result"),
    ("pre_night_change_rate", "pre_night_change_rate"),
    ("pre_night_predict_price", "pre_night_predict_price"),
    ("created_at", "created_at"),
    ("updated_at", "updated_at"),
)

# Stored as JSON text. SQLite has no array type and these are read whole or not at all
# (the reliability reasons list, the evidence rows) — nothing queries inside them.
_JSON_FIELDS = frozenset({"reliability_notes", "evidence"})

# Written by the grader, never by the batch, which is why they are not in _WRITE_FIELDS.
_GRADE_COLUMNS = ("actual_price", "actual_change_rate", "actual_result", "hit", "graded_at")

_WRITE_COLUMNS = tuple(col for col, _ in _WRITE_FIELDS)
_SELECT_COLUMNS = _WRITE_COLUMNS + _GRADE_COLUMNS
_SELECT_SQL = ", ".join(_SELECT_COLUMNS)
_PLACEHOLDERS = ", ".join("?" for _ in _WRITE_COLUMNS)


def _encode(key: str, row: dict):
    value = row.get(key)
    if key in _JSON_FIELDS:
        return json.dumps(value, ensure_ascii=False) if value else None
    return value


def _write_values(row: dict) -> tuple:
    return tuple(_encode(key, row) for _, key in _WRITE_FIELDS)


def _connect():
    if TURSO_DATABASE_URL:
        return turso.connect(database=TURSO_DATABASE_URL, auth_token=TURSO_AUTH_TOKEN)
    LOCAL_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    return turso.connect(database=str(LOCAL_DB_PATH))


def _migrate(conn) -> None:
    """Adds any column this build expects that the live table doesn't have yet.

    Runs on every connection rather than behind a version flag: it's one PRAGMA on a
    table with a few thousand rows, and the alternative — a migration number kept in
    sync by hand across a local file and a Turso database — is the thing that actually
    breaks. ADD COLUMN is the only DDL used, so this can never destroy data; a column
    that already exists is simply skipped.
    """
    existing = {row[1] for row in conn.execute("PRAGMA table_info(stock_predictions)").fetchall()}
    for name, sql_type in _ADDED_COLUMNS:
        if name not in existing:
            conn.execute(f"ALTER TABLE stock_predictions ADD COLUMN {name} {sql_type}")


def _new_ready_connection():
    conn = _connect()
    conn.execute(_SCHEMA)
    conn.execute(_NIGHT_SCHEMA)
    _migrate(conn)
    for statement in _INDEXES:
        conn.execute(statement)
    conn.commit()
    return conn


# A single retry used to be enough here (see comment_store._with_connection for the
# original reasoning), but the batch's price fetch now spends much longer per stock
# retrying a stale Yahoo session (see price_fetcher.get_history_confirmed) — long
# enough that this connection, last touched by the grading pass at the start of the
# run, sits idle through the whole collection phase and comes back to a Turso Hrana
# stream the server has since dropped ("stream not found"). One reconnect attempt can
# still land on that same just-severed stream, so this gives recovery a few tries with
# a short pause between them instead of taking the whole run down over what is, from
# Turso's side, an ordinary idle-timeout reclaim rather than a real outage.
_RECONNECT_ATTEMPTS = 3
_RECONNECT_DELAY_SECONDS = 1.0


def _with_connection(fn):
    """The writer's connection: one lazily-created process-wide connection serialized
    behind `_gate`. See `_run_on` for the reconnect behaviour."""
    return _run_on("write", _gate, fn)


def _with_read_connection(fn):
    """Same as `_with_connection` for statements that only read, on one of the page's
    own connections so a long write never holds a reader up (see `_read_gates`)."""
    try:
        index = _read_free.get(timeout=_READ_WAIT_SECONDS)
    except queue.Empty:
        raise libsql_gate.StoreUnavailable(
            f"prediction_store: busy for over {_READ_WAIT_SECONDS}s"
        ) from None
    try:
        return _run_on(index, _read_gates[index], fn)
    finally:
        _read_free.put(index)


def _get_conn(slot):
    return _conns.get(slot)


def _set_conn(slot, conn) -> None:
    _conns[slot] = conn


def _run_on(slot, gate, fn):
    """Runs `fn` on the slot's connection under `gate`, reconnecting on a fresh
    connection (up to `_RECONNECT_ATTEMPTS` times) if the existing one turns
    out to be dead — an idle keep-alive socket can be dropped by the far end at any
    time, which this recovers from rather than failing the caller over a connection
    issue that a fresh connect() resolves."""
    with gate.hold():
        if _get_conn(slot) is None:
            _set_conn(slot, _new_ready_connection())
        try:
            return fn(_get_conn(slot))
        except Exception as first_exc:
            if not turso.should_retry(first_exc):
                raise
            try:
                _get_conn(slot).close()
            except Exception:
                pass
            _set_conn(slot, None)
            last_exc = first_exc
            for attempt in range(_RECONNECT_ATTEMPTS):
                if attempt:
                    time.sleep(_RECONNECT_DELAY_SECONDS)
                try:
                    _set_conn(slot, _new_ready_connection())
                    return fn(_get_conn(slot))
                except Exception as exc:
                    logger.warning(
                        "prediction_store: %s reconnect attempt %d/%d failed (%s)",
                        slot,
                        attempt + 1,
                        _RECONNECT_ATTEMPTS,
                        exc,
                    )
                    last_exc = exc
                    conn = _get_conn(slot)
                    _set_conn(slot, None)
                    try:
                        if conn is not None:
                            conn.close()
                    except Exception:
                        pass
            raise last_exc


def _decode(key: str, value):
    if key not in _JSON_FIELDS:
        return value
    if not value:
        return []
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        # A row written before the column existed, or by a build that stored something
        # else there. An empty list renders as "no evidence recorded", which is true and
        # harmless; raising would take the whole page down over one bad row.
        return []


def _row_to_prediction(row: tuple) -> dict:
    values = dict(zip(_SELECT_COLUMNS, row))
    out = {key: _decode(col, values[col]) for col, key in _WRITE_FIELDS}
    for col in _GRADE_COLUMNS:
        out[col] = values[col]
    # Rows predating the grader have no `hit` at all, which is a different state from
    # "predicted and got it wrong" — the page shows 미채점 for the first and ✗ for the
    # second, so the null has to survive the trip rather than being coerced to False.
    out["hit"] = None if values["hit"] is None else bool(values["hit"])
    return out


def upsert_predictions(rows: list[dict]) -> int:
    """Writes a batch run's rows, replacing any existing row for the same
    (collect_date, stock_code). `created_at` is preserved from the original insert on
    a re-run — only `updated_at` moves — so the row still records when that trading
    day's prediction was first published, which is the whole point of storing it.
    """
    if not rows:
        return 0

    # Everything except the keys and created_at is overwritten; the grading columns are
    # additionally cleared. A re-run that changes the call invalidates any grade already
    # attached to it — keeping the old 적중 flag beside a new prediction would score a
    # forecast against an outcome it never made.
    updates = ", ".join(
        f"{col} = excluded.{col}"
        for col in _WRITE_COLUMNS
        if col not in ("collect_date", "stock_code", "created_at")
    )
    updates += ", " + ", ".join(f"{col} = NULL" for col in _GRADE_COLUMNS)
    sql = (
        f"INSERT INTO stock_predictions ({', '.join(_WRITE_COLUMNS)}) "
        f"VALUES ({_PLACEHOLDERS}) "
        f"ON CONFLICT (collect_date, stock_code) DO UPDATE SET {updates}"
    )

    def _run(conn):
        for row in rows:
            conn.execute(sql, _write_values(row))
        conn.commit()
        return len(rows)

    return _with_connection(_run)


def _insert(conn, row: dict) -> None:
    conn.execute(
        f"INSERT INTO stock_predictions ({', '.join(_WRITE_COLUMNS)}) VALUES ({_PLACEHOLDERS})",
        _write_values(row),
    )


def delete_predictions_by_predict_date(predict_date: str, market: str) -> int:
    """Removes every row for one (예측일자, 시장) slice with no replacement — for
    clearing a run's rows outright (e.g. one known to have been built from bad upstream
    data) rather than regenerating them immediately. `replace_predictions` always pairs
    its delete with a fresh insert in the same transaction, keyed on 수집일자; this is
    the standalone half, keyed on 예측일자 instead because that's the date an admin is
    actually looking at on the page when a specific day's rows turn out to be wrong.

    Not paired with an insert — the caller decides separately whether and when to
    re-run, so a bad day can be taken down immediately without also having to be ready
    to regenerate it in the same breath.
    """

    def _run(conn):
        cur = conn.execute(
            "DELETE FROM stock_predictions WHERE predict_date = ? AND market = ?",
            (predict_date, market),
        )
        conn.commit()
        return cur.rowcount if cur.rowcount is not None and cur.rowcount >= 0 else 0

    return _with_connection(_run)


def replace_predictions(rows: list[dict]) -> int:
    """Deletes every existing row for the (수집일자, 시장) pairs this run produced, then
    inserts the new rows — a clean regenerate rather than the field-by-field overwrite
    upsert_predictions does.

    This is the manual-rerun path. It matters because the roster isn't fixed across a
    day: market-cap rank shifts intraday and the Nasdaq list is index-weight-derived,
    so a rerun can legitimately drop a name that the first run stored. upsert only
    *updates* codes present in the new batch — a dropped name's row would linger as a
    stale prediction for that session. Deleting the whole (수집일자, 시장) slice first
    guarantees the stored day reflects exactly this run's roster, nothing left over.

    Scoped to the pairs actually in `rows`, so a US rerun never touches KRX rows, and a
    market whose collection failed entirely (no rows) keeps its previous data rather
    than being wiped by a run that produced nothing for it. Delete + insert share one
    transaction, so a failure can't leave the day half-deleted.
    """
    if not rows:
        return 0

    def _run(conn):
        pairs = {(row["collect_date"], row["market"]) for row in rows}
        for collect_date, market in pairs:
            conn.execute(
                "DELETE FROM stock_predictions WHERE collect_date = ? AND market = ?",
                (collect_date, market),
            )
        for row in rows:
            _insert(conn, row)
        conn.commit()
        return len(rows)

    return _with_connection(_run)


def list_by_predict_date(predict_date: str, market: str | None = None) -> list[dict]:
    """Every prediction targeting one trading day, which is exactly what the page
    renders. Ordered by market then descending score so the strongest calls in each
    group lead."""

    def _run(conn):
        if market:
            return conn.execute(
                f"SELECT {_SELECT_SQL} FROM stock_predictions "
                "WHERE predict_date = ? AND market = ? "
                "ORDER BY market, score DESC",
                (predict_date, market),
            ).fetchall()
        return conn.execute(
            f"SELECT {_SELECT_SQL} FROM stock_predictions "
            "WHERE predict_date = ? ORDER BY market, score DESC",
            (predict_date,),
        ).fetchall()

    return [_row_to_prediction(row) for row in _with_read_connection(_run)]


def premarket_cards(sessions: dict[str, str], limit: int = 8) -> dict[str, list[dict]]:
    """Lightweight, market-cap ordered previews for the requested future sessions."""
    if not sessions:
        return {}
    fields = (
        ("stock_code", "code"), ("stock_name", "name"), ("market", "market"),
        ("predict_result", "result"), ("base_price", "base_price"), ("predict_price", "predict_price"),
        ("change_rate", "change_rate"), ("prob_up", "prob_up"),
        ("prob_flat", "prob_flat"), ("prob_down", "prob_down"),
        ("reliability", "reliability"),
    )
    columns = ", ".join(column for column, _ in fields)
    windows = " OR ".join("(market = ? AND predict_date = ?)" for _ in sessions)
    params = tuple(value for session in sessions.items() for value in session)

    def _run(conn):
        return conn.execute(
            "WITH latest AS ("
            f"SELECT {columns}, market_cap, score, hit, ROW_NUMBER() OVER ("
            "PARTITION BY market, stock_code ORDER BY collect_date DESC) AS publication "
            f"FROM stock_predictions WHERE {windows}"
            "), ranked AS ("
            f"SELECT {columns}, ROW_NUMBER() OVER (PARTITION BY market "
            "ORDER BY market_cap DESC, score DESC, stock_code) AS rank "
            "FROM latest WHERE publication = 1 AND hit IS NULL) "
            f"SELECT {columns} FROM ranked WHERE rank <= ? ORDER BY market, rank",
            (*params, limit),
        ).fetchall()

    groups: dict[str, list[dict]] = {}
    keys = [key for _, key in fields]
    for row in _with_read_connection(_run):
        item = dict(zip(keys, row))
        market = item.pop("market")
        groups.setdefault(market, []).append(item)
    return groups


def list_predict_dates(limit: int = 30) -> list[str]:
    """Distinct 예측일자 values, newest first — the date navigator's options. Only
    dates that actually have rows are offered, so a day the batch never ran for
    can't be selected into an empty page."""

    def _run(conn):
        return conn.execute(
            "SELECT DISTINCT predict_date FROM stock_predictions "
            "ORDER BY predict_date DESC LIMIT ?",
            (limit,),
        ).fetchall()

    return [row[0] for row in _with_read_connection(_run)]


def predict_date_markets(limit: int = 30) -> dict[str, list[str]]:
    """Which markets have rows on each of the most recent 예측일자, newest first.

    The two regions' batches target *different* 예측일자 most of the time — the NYSE
    close for a given session lands the next morning KST, so on a Friday evening in
    Korea the newest KR prediction targets Monday while the newest US one targets
    Friday. A page that shows one 예측일자 at a time therefore hides one region unless
    it can say where that region's rows actually are, which is what this answers.
    """

    def _run(conn):
        return conn.execute(
            "SELECT predict_date, market FROM stock_predictions "
            "GROUP BY predict_date, market ORDER BY predict_date DESC"
        ).fetchall()

    out: dict[str, list[str]] = {}
    for predict_date, market in _with_read_connection(_run):
        if predict_date not in out and len(out) >= limit:
            continue
        out.setdefault(predict_date, []).append(market)
    return out


def latest_predict_date() -> str | None:
    dates = list_predict_dates(limit=1)
    return dates[0] if dates else None


def list_by_code(code: str, limit: int = 30) -> list[dict]:
    """One stock's prediction history, newest first — backs the per-card track record."""

    def _run(conn):
        return conn.execute(
            f"SELECT {_SELECT_SQL} FROM stock_predictions "
            "WHERE stock_code = ? ORDER BY predict_date DESC LIMIT ?",
            (code, limit),
        ).fetchall()

    return [_row_to_prediction(row) for row in _with_read_connection(_run)]


def session_prediction(code: str, market: str, date: str) -> dict | None:
    def _run(conn):
        return conn.execute(
            f"SELECT {_SELECT_SQL} FROM stock_predictions "
            "WHERE stock_code = ? AND market = ? AND predict_date = ? "
            "ORDER BY collect_date DESC LIMIT 1",
            (code, market, date),
        ).fetchone()

    row = _with_read_connection(_run)
    return _row_to_prediction(row) if row else None


def list_ungraded(markets: tuple[str, ...], upto_date: str, limit: int = 1200) -> list[dict]:
    """Predictions whose target session has already traded but which nobody has scored
    yet, oldest first.

    Oldest first because a backlog (the grader's first run, or a stretch where the
    batch was down) should be worked through in order — if the limit truncates it, the
    rows left behind are the recent ones the next run will reach anyway. The limit is
    a backlog depth in sessions, so it moved with the roster: ~94 rows a session means
    1,200 is about twelve sessions of catch-up in one run, which is the headroom 400
    bought at the old ten-name roster.

    Deliberately keyed on `graded_at IS NULL` rather than on a date window: a row that
    couldn't be graded on the day (the price feed hadn't published the close yet)
    stays in this set and is picked up by a later run instead of being permanently
    skipped by a window that has moved past it.
    """
    if not markets:
        return []
    placeholders = ", ".join("?" for _ in markets)

    def _run(conn):
        return conn.execute(
            f"SELECT {_SELECT_SQL} FROM stock_predictions "
            f"WHERE market IN ({placeholders}) AND predict_date <= ? AND graded_at IS NULL "
            "ORDER BY predict_date ASC LIMIT ?",
            (*markets, upto_date, limit),
        ).fetchall()

    return [_row_to_prediction(row) for row in _with_connection(_run)]


def apply_grades(grades: list[dict]) -> int:
    """Writes the outcome of predictions whose session has closed.

    Keyed on (collect_date, stock_code) — the table's own unique key — so a grade can
    only ever land on the exact row that made the call.
    """
    if not grades:
        return 0

    def _run(conn):
        for g in grades:
            conn.execute(
                "UPDATE stock_predictions SET "
                "actual_price = ?, actual_change_rate = ?, actual_result = ?, "
                "hit = ?, graded_at = ? "
                "WHERE collect_date = ? AND stock_code = ?",
                (
                    g["actual_price"],
                    g["actual_change_rate"],
                    g["actual_result"],
                    1 if g["hit"] else 0,
                    g["graded_at"],
                    g["collect_date"],
                    g["code"],
                ),
            )
        conn.commit()
        return len(grades)

    return _with_connection(_run)


def list_night_candidates(collect_date: str, markets: tuple[str, ...]) -> list[dict]:
    """This session's rows still open for the pre-open night-futures revision: not yet
    graded and not yet revised. Both guards are in SQL, so a second trigger (the cron
    endpoint and the in-process scheduler racing) finds nothing left to do."""
    if not markets:
        return []
    placeholders = ", ".join("?" for _ in markets)

    def _run(conn):
        return conn.execute(
            f"SELECT {_SELECT_SQL} FROM stock_predictions "
            f"WHERE collect_date = ? AND market IN ({placeholders}) "
            "AND hit IS NULL AND graded_at IS NULL AND night_applied_at IS NULL",
            (collect_date, *markets),
        ).fetchall()

    return [_row_to_prediction(row) for row in _with_connection(_run)]


# Columns the night revision rewrites. The evening values of the three that define the
# call are copied into pre_night_* in the same statement (COALESCE keeps the first copy
# if this ever ran twice), so nothing the batch published is lost.
_NIGHT_REVISED = (
    ("predict_result", "result"),
    ("predict_price", "predict_price"),
    ("change_rate", "change_rate"),
    ("prob_up", "prob_up"),
    ("prob_flat", "prob_flat"),
    ("prob_down", "prob_down"),
    ("detail", "detail"),
    ("evidence", "evidence"),
    ("night_fut_pct", "night_fut_pct"),
    ("night_applied_at", "night_applied_at"),
    ("updated_at", "updated_at"),
)


def apply_night_revisions(revisions: list[dict]) -> int:
    """Writes pre-open revisions. Only touches rows that are still ungraded and
    unrevised, keyed on the table's own unique (collect_date, stock_code)."""
    if not revisions:
        return 0
    sets = ", ".join(f"{col} = ?" for col, _ in _NIGHT_REVISED)
    sql = (
        "UPDATE stock_predictions SET "
        "pre_night_result = COALESCE(pre_night_result, predict_result), "
        "pre_night_change_rate = COALESCE(pre_night_change_rate, change_rate), "
        "pre_night_predict_price = COALESCE(pre_night_predict_price, predict_price), "
        f"{sets} "
        "WHERE collect_date = ? AND stock_code = ? "
        "AND hit IS NULL AND graded_at IS NULL AND night_applied_at IS NULL"
    )

    def _run(conn):
        written = 0
        for rev in revisions:
            values = tuple(_encode(key, rev) for _, key in _NIGHT_REVISED)
            cur = conn.execute(sql, (*values, rev["collect_date"], rev["code"]))
            written += max(0, getattr(cur, "rowcount", 0) or 0)
        conn.commit()
        return written

    return _with_connection(_run)


def record_night_session(session: dict, captured_at: str) -> None:
    """Keeps the first capture of a night session; a later capture is ignored."""

    def _run(conn):
        conn.execute(
            "INSERT INTO night_futures_sessions "
            "(session_date, night_close, day_futures_close, change_pct, quote_time, captured_at) "
            "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (session_date) DO NOTHING",
            (
                session["session_date"],
                session["close"],
                session["prev_close"],
                session["change_pct"],
                session.get("quote_time"),
                captured_at,
            ),
        )
        conn.commit()

    _with_connection(_run)


def graded_history(codes: tuple[str, ...] | None = None, limit: int = 12_000) -> list[tuple]:
    """(stock_code, market, predict_date, hit) for every scored prediction, newest
    first. The windowing into 20일/60일/전체 is done in Python by
    `accuracy_summary` — three correlated subqueries per stock would be a far heavier
    way to answer a question this dataset is small enough to answer in memory.

    The limit is a global newest-first cut, so it has to be read in sessions rather
    than in rows: the roster writes ~94 graded rows a session, and the deepest window
    asked of the result is 60 sessions per stock. 12,000 is about 127 sessions of
    headroom; the 4,000 it replaced was 117 sessions at the old ten-name roster and
    would have become 42 at this one — which is under the 60-session window and would
    have quietly shortened every stock's 60일 figure without failing anything.
    """

    def _run(conn):
        if codes:
            placeholders = ", ".join("?" for _ in codes)
            return conn.execute(
                "SELECT stock_code, market, predict_date, hit FROM stock_predictions "
                f"WHERE hit IS NOT NULL AND stock_code IN ({placeholders}) "
                "ORDER BY predict_date DESC LIMIT ?",
                (*codes, limit),
            ).fetchall()
        return conn.execute(
            "SELECT stock_code, market, predict_date, hit FROM stock_predictions "
            "WHERE hit IS NOT NULL ORDER BY predict_date DESC LIMIT ?",
            (limit,),
        ).fetchall()

    return _with_read_connection(_run)


def session_scoreboard(limit: int = 20) -> list[dict]:
    """Per-session hit tallies, newest first — how each graded 예측일자 turned out.

    Grouped in SQL rather than by pulling the rows because this powers a header strip
    that renders on every page load, and the answer is a handful of integers.
    """

    def _run(conn):
        return conn.execute(
            "SELECT predict_date, COUNT(*) AS total, SUM(hit) AS hits "
            "FROM stock_predictions WHERE hit IS NOT NULL "
            "GROUP BY predict_date ORDER BY predict_date DESC LIMIT ?",
            (limit,),
        ).fetchall()

    return [
        {
            "predict_date": predict_date,
            "total": int(total or 0),
            "hit": int(hits or 0),
            "rate": round((hits or 0) / total * 100) if total else None,
        }
        for predict_date, total, hits in _with_read_connection(_run)
    ]


def session_scoreboard_by_market(limit: int = 20) -> dict[str, list[dict]]:
    """Same per-session hit tallies as `session_scoreboard`, split per market.

    `session_scoreboard` pools every market into one tally per predict_date, which
    hides which market a good or bad stretch actually belongs to — exactly what the
    page's header needs to stop doing. `limit` caps each market's own newest-first
    list independently rather than the combined row count, so a market with fewer
    graded sessions isn't starved by rows a busier market already used up.
    """

    def _run(conn):
        return conn.execute(
            "SELECT market, predict_date, COUNT(*) AS total, SUM(hit) AS hits "
            "FROM stock_predictions WHERE hit IS NOT NULL "
            "GROUP BY market, predict_date ORDER BY market, predict_date DESC"
        ).fetchall()

    by_market: dict[str, list[dict]] = {}
    for market, predict_date, total, hits in _with_read_connection(_run):
        rows = by_market.setdefault(market, [])
        if len(rows) >= limit:
            continue
        rows.append(
            {
                "predict_date": predict_date,
                "total": int(total or 0),
                "hit": int(hits or 0),
                "rate": round((hits or 0) / total * 100) if total else None,
            }
        )
    return by_market


def grading_matrix(markets: tuple[str, ...] | None, limit_dates: int = 20) -> dict:
    """Date x 종목 shape for the 채점결과 매트릭스 page: the most recent `limit_dates`
    graded 예측일자 as columns, one row per stock, each cell the call and its outcome.

    Select the session window inside the same statement so a cold request takes one
    round trip and sees a consistent snapshot. The outer query includes pending calls
    on those dates and preserves the market filter.
    """
    market_params = markets or ()
    placeholders = ", ".join("?" for _ in market_params)
    market_filter = f" AND market IN ({placeholders})" if market_params else ""

    def _rows(conn):
        return conn.execute(
            "SELECT stock_code, stock_name, market, predict_date, predict_result, "
            "predict_price, change_rate, confidence, actual_result, actual_price, "
            "actual_change_rate, hit, market_cap "
            "FROM stock_predictions WHERE predict_date IN ("
            "SELECT DISTINCT predict_date FROM stock_predictions WHERE hit IS NOT NULL"
            f"{market_filter} ORDER BY predict_date DESC LIMIT ?)"
            f"{market_filter} ORDER BY predict_date DESC",
            (*market_params, limit_dates, *market_params),
        ).fetchall()

    dates: list[str] = []
    by_code: dict[str, dict] = {}
    for (
        code,
        name,
        market,
        predict_date,
        result,
        predict_price,
        change_rate,
        confidence,
        actual_result,
        actual_price,
        actual_change_rate,
        hit,
        market_cap,
    ) in _with_read_connection(_rows):
        if not dates or dates[-1] != predict_date:
            dates.append(predict_date)
        # The first row seen for a stock carries its newest market-cap snapshot.
        entry = by_code.setdefault(
            code, {"code": code, "name": name, "market": market, "market_cap": market_cap, "cells": {}}
        )
        entry["cells"][predict_date] = {
            "result": result,
            "predict_price": predict_price,
            "change_rate": change_rate,
            "confidence": confidence,
            "actual_result": actual_result,
            "actual_price": actual_price,
            "actual_change_rate": actual_change_rate,
            "hit": None if hit is None else bool(hit),
        }

    # 코스피 → 코스닥 → 나스닥, and within each market by market-cap rank — the same
    # order the roster itself is built in (prediction_universe top-N by cap), so the
    # matrix reads top-to-bottom the way a reader already expects from the AI 예측 page.
    market_order = {MARKET_KOSPI: 0, MARKET_KOSDAQ: 1, MARKET_NASDAQ: 2}
    rows = sorted(
        by_code.values(),
        key=lambda r: (market_order.get(r["market"], 99), -(r["market_cap"] or 0), r["code"]),
    )
    for row in rows:
        row.pop("market_cap", None)
    return {"dates": dates, "rows": rows}


def has_run(collect_date: str, market: str) -> bool:
    """Whether this market's batch already produced rows for this 수집일자. The
    batch checks this before doing any scraping so a duplicate cron firing costs
    one query instead of ~34 stocks' worth of upstream fetches."""

    def _run(conn):
        return conn.execute(
            "SELECT 1 FROM stock_predictions WHERE collect_date = ? AND market = ? LIMIT 1",
            (collect_date, market),
        ).fetchone()

    return _with_read_connection(_run) is not None


def latest_run_by_market() -> dict[str, dict]:
    """Per-market snapshot of the most recent batch output, straight from the stored
    rows. This is the admin panel's source of truth for '각 배치별 실행 여부': it survives
    a process restart (unlike the in-memory run log in prediction_batch), because it
    reads what was actually written rather than what a still-running process remembers.

    For each market: its newest 수집일자, the day that run predicted, how many rows it
    saved for that 수집일자, and the last time any of those rows was written — the
    latter is the honest '최근 실행시간' since it's when the data physically landed.
    """

    def _run(conn):
        # The latest collect_date per market, then that day's row count and newest
        # write. GROUP BY market with MAX(collect_date) alone would let the COUNT/MAX
        # aggregate across *all* dates, so the count is scoped in a correlated subquery
        # to the market's own latest date.
        return conn.execute(
            """
            SELECT
                p.market,
                p.collect_date,
                MAX(p.predict_date) AS predict_date,
                COUNT(*) AS row_count,
                MAX(p.updated_at) AS last_updated
            FROM stock_predictions p
            JOIN (
                SELECT market, MAX(collect_date) AS latest
                FROM stock_predictions
                GROUP BY market
            ) latest ON latest.market = p.market AND latest.latest = p.collect_date
            GROUP BY p.market, p.collect_date
            """
        ).fetchall()

    result: dict[str, dict] = {}
    for market, collect_date, predict_date, row_count, last_updated in _with_read_connection(_run):
        result[market] = {
            "collect_date": collect_date,
            "predict_date": predict_date,
            "count": row_count,
            "updated_at": last_updated,
        }
    return result
