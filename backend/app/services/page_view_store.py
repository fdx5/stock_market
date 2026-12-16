import os
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.services import device_analytics, growth_schema, libsql_gate, turso
from dotenv import load_dotenv

load_dotenv()

TURSO_DATABASE_URL = os.environ.get("TURSO_DATABASE_URL")
TURSO_AUTH_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")

# Falls back to a local libSQL (SQLite-compatible) file when no Turso credentials are
# configured, mirroring visitor_store.py / comment_store.py so page-view history
# survives backend restarts.
LOCAL_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "store" / "page_views.db"

# Bounded + breakered, so a sick Turso cannot drain the worker threadpool and
# take the whole site down with it. See services/libsql_gate.py.
_gate = libsql_gate.Gate("page_view_store")
_conn = None

_SCHEMA = """
CREATE TABLE IF NOT EXISTS page_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    event_type TEXT NOT NULL DEFAULT 'page_view',
    referrer TEXT,
    source_channel TEXT,
    source_name TEXT,
    utm_source TEXT,
    utm_medium TEXT,
    utm_campaign TEXT
    ,label TEXT
    ,stock_code TEXT
    ,stock_name TEXT
    ,object_key TEXT
    ,user_agent TEXT
    ,is_bot INTEGER NOT NULL DEFAULT 0
)
"""
_INDEX = "CREATE INDEX IF NOT EXISTS idx_page_views_created_at ON page_views (created_at)"
_EVENT_INDEX = "CREATE INDEX IF NOT EXISTS idx_page_views_event_created ON page_views (event_type, created_at)"
# Every admin-facing read carries the HUMAN predicate below, so that column leads
# the index: without it each of those queries scans the crawler rows too, and
# crawlers are the majority of the table on a busy crawl day.
_BOT_INDEX = "CREATE INDEX IF NOT EXISTS idx_page_views_human_created ON page_views (is_bot, created_at)"
# The bubbles panel used to enter through the broad human/date index and then inspect
# every human event in the seven-day window.  Put its equality predicates first so
# SQLite jumps directly to the small slice the panel can actually display.
_PATH_EVENT_INDEX = (
    "CREATE INDEX IF NOT EXISTS idx_page_views_human_path_event_created "
    # Partial index matches HUMAN verbatim. `is_bot IS NOT 1` is an inequality, so
    # making is_bot the first ordinary index column would prevent SQLite from using
    # the following path/event/date columns as a tight lookup.
    "ON page_views (path, event_type, created_at) WHERE is_bot IS NOT 1"
)
_GOAL_SCHEMA = """
CREATE TABLE IF NOT EXISTS traffic_growth_goal (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    started_at TEXT NOT NULL,
    baseline_daily_visitors REAL NOT NULL,
    target_multiplier INTEGER NOT NULL DEFAULT 100
)
"""

# One row per closed KST calendar day - a day's totals never change once that day is
# over, so growth_overview() reads this instead of re-scanning raw page_views for
# every request. Kept indefinitely (it's at most ~730 tiny rows even over the growth
# page's max range): unlike page_views itself, this table is never purged, so the
# daily trend survives raw-row retention pruning too.
_DAILY_SCHEMA = """
CREATE TABLE IF NOT EXISTS page_views_daily (
    day TEXT PRIMARY KEY,
    pageviews INTEGER NOT NULL,
    visitors INTEGER NOT NULL,
    search INTEGER NOT NULL,
    email INTEGER NOT NULL,
    social INTEGER NOT NULL,
    referral INTEGER NOT NULL,
    direct INTEGER NOT NULL,
    computed_at TEXT NOT NULL
)
"""
_DAILY_BREAKDOWN_SCHEMA = """
CREATE TABLE IF NOT EXISTS page_views_daily_breakdowns (
    day TEXT NOT NULL,
    dimension TEXT NOT NULL,
    key1 TEXT NOT NULL,
    key2 TEXT NOT NULL DEFAULT '',
    pageviews INTEGER NOT NULL,
    visitors INTEGER NOT NULL,
    PRIMARY KEY (day, dimension, key1, key2)
)
"""

# The admin trend chart's day-scale ranges (3일/7일/30일), one closed KST day at a
# time: views per path and distinct sessions, counted exactly as counts_by_bucket and
# unique_visitors_by_bucket count them (every event type, people only). Those two
# used to scan up to 30 days of raw page_views on every uncached request — longer
# than the dashboard's 25s read limit whenever Turso was slow, so the panel failed.
# A closed day never changes, so it is computed once (ensure_trend_rollups, run by
# the admin warmer) and only today is read from the raw table. The visitors row is
# written in the same commit as the day's path rows and doubles as the "day done"
# marker, so a genuinely empty day is not rescanned either.
_TREND_DAILY_SCHEMA = """
CREATE TABLE IF NOT EXISTS page_views_trend_daily (
    day TEXT NOT NULL,
    path TEXT NOT NULL,
    views INTEGER NOT NULL,
    PRIMARY KEY (day, path)
)
"""
_VISITORS_DAILY_SCHEMA = """
CREATE TABLE IF NOT EXISTS page_views_visitors_daily (
    day TEXT PRIMARY KEY,
    visitors INTEGER NOT NULL,
    computed_at TEXT NOT NULL
)
"""

KST = timezone(timedelta(hours=9))

# The trend chart only ever queries the last 30 days (see admin.py's pages_trend),
# so rows older than that are pure dead weight on the table — purged on a timer in
# main.py's startup thread to keep it bounded regardless of traffic volume, rather
# than growing forever.
RETENTION_DAYS = 730

# Every read behind the admin dashboard carries this. The panels answer "how many
# people came and what did they look at", and a JS-rendering crawler answers that
# question wrongly in the most misleading direction available: it renders each URL in
# a fresh browser context, so one crawl of N pages arrives as N first-time sessions
# rather than as one busy one.
#
# Rows written before the column existed take DEFAULT 0 from the ALTER TABLE, so they
# keep counting as people until something says otherwise — right, because they are a
# month of genuine history that no User-Agent was ever recorded for, and
# scripts/backfill_bot_page_views.py is the deliberate, reviewed way to reclassify
# them rather than a silent default here. `IS NOT 1` rather than `= 0` only so a NULL
# arriving from anywhere (a hand-written row, a future migration that omits the
# default) fails toward counting a visitor rather than silently dropping one.
HUMAN = "is_bot IS NOT 1"


def _connect():
    if TURSO_DATABASE_URL:
        return turso.connect(database=TURSO_DATABASE_URL, auth_token=TURSO_AUTH_TOKEN)
    LOCAL_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    return turso.connect(database=str(LOCAL_DB_PATH))


def _new_ready_connection():
    conn = _connect()
    conn.execute(_SCHEMA)
    from app.services.support_analytics_store import SCHEMA as support_schema
    conn.execute(support_schema)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_support_dwell_time ON support_dwell(created_at)")
    columns = {row[1] for row in conn.execute("PRAGMA table_info(page_views)").fetchall()}
    migrations = {
        "event_type": "TEXT NOT NULL DEFAULT 'page_view'",
        "referrer": "TEXT",
        "source_channel": "TEXT",
        "source_name": "TEXT",
        "utm_source": "TEXT",
        "utm_medium": "TEXT",
        "utm_campaign": "TEXT",
        "label": "TEXT",
        "stock_code": "TEXT",
        "stock_name": "TEXT",
        "object_key": "TEXT",
        "user_agent": "TEXT",
        "is_bot": "INTEGER NOT NULL DEFAULT 0",
        "device_type": "TEXT",
        "device_name": "TEXT",
        "device_os": "TEXT",
        "device_browser": "TEXT",
    }
    added = [name for name in migrations if name not in columns]
    for name in added:
        conn.execute(f"ALTER TABLE page_views ADD COLUMN {name} {migrations[name]}")
    conn.execute(_INDEX)
    conn.execute(_EVENT_INDEX)
    conn.execute(_BOT_INDEX)
    conn.execute(_PATH_EVENT_INDEX)
    conn.execute(_GOAL_SCHEMA)
    conn.execute(_DAILY_SCHEMA)
    conn.execute(_DAILY_BREAKDOWN_SCHEMA)
    conn.execute(_TREND_DAILY_SCHEMA)
    conn.execute(_VISITORS_DAILY_SCHEMA)
    for sql in device_analytics.SCHEMAS:
        conn.execute(sql)
    # 100x growth control room: additive tables only (see growth_schema.py).
    for sql in growth_schema.SCHEMAS:
        conn.execute(sql)
    # page_views_daily caches one row per closed day and is never recomputed once
    # written - which is right while the definition of a day's totals is stable, and
    # wrong exactly once: the moment bot rows stop counting toward them. Dropping the
    # cache when the is_bot column first appears makes every day recompute on next
    # request under the new definition, instead of leaving the trend chart showing
    # crawler-inflated history forever beside freshly filtered days.
    if "is_bot" in added:
        conn.execute("DELETE FROM page_views_daily")
    conn.commit()
    return conn


def _with_connection(fn, wait: float | None = None):
    """Same retry-once-on-a-fresh-connection shape as visitor_store.py /
    comment_store.py — see comment_store.py's docstring for why a single
    process-wide connection (rather than one per call) is used here.

    `wait` lengthens the gate's bounded wait; only the background writer uses it."""
    global _conn
    with _gate.hold(wait):
        if _conn is None:
            _conn = _new_ready_connection()
        try:
            return fn(_conn)
        except Exception as exc:
            if not turso.should_retry(exc):
                raise
            try:
                _conn.close()
            except Exception:
                pass
            _conn = _new_ready_connection()
            return fn(_conn)


def record_page_view(
    session_id: str,
    path: str,
    created_at: str,
    event_type: str = "page_view",
    referrer: str | None = None,
    source_channel: str | None = None,
    source_name: str | None = None,
    utm_source: str | None = None,
    utm_medium: str | None = None,
    utm_campaign: str | None = None,
    label: str | None = None,
    stock_code: str | None = None,
    stock_name: str | None = None,
    object_key: str | None = None,
    user_agent: str | None = None,
    is_bot: bool = False,
    device_info: dict | None = None,
) -> None:
    """Crawler rows are written, not dropped.

    They are excluded from every figure the admin dashboard reports (see HUMAN), but
    keeping them is what makes "which crawler, how often, over which URLs" answerable
    at all — the question this column was added to answer. bot_overview() reads them.
    """
    record_page_views([(session_id, path, created_at, event_type, referrer, source_channel, source_name,
                        utm_source, utm_medium, utm_campaign, label, stock_code, stock_name, object_key,
                        user_agent, is_bot, device_info)])


_INSERT = (
    "INSERT INTO page_views (session_id, path, created_at, event_type, referrer, "
    "source_channel, source_name, utm_source, utm_medium, utm_campaign, label, stock_code, stock_name, object_key, "
    "user_agent, is_bot, device_type, device_name, device_os, device_browser) "
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
)


def record_page_views(events: list[tuple], wait: float | None = None) -> None:
    """Writes several events (record_page_view's positional arguments) in one commit.

    The background writer drains its queue into one call: one gate acquisition and one
    round trip instead of one per event, so a burst no longer queues dozens of lock
    waits behind a slow admin read.
    """
    if not events:
        return
    rows, sealed = [], set()
    today = datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    for (session_id, path, created_at, event_type, referrer, source_channel, source_name, utm_source,
         utm_medium, utm_campaign, label, stock_code, stock_name, object_key, user_agent, is_bot,
         device_info) in events:
        device = device_analytics.classify(user_agent, device_info)
        rows.append((session_id, path, created_at, event_type, referrer, source_channel,
                     source_name, utm_source, utm_medium, utm_campaign, label, stock_code, stock_name, object_key,
                     user_agent, 1 if is_bot else 0, *device))
        # A delayed visit must invalidate a sealed historical day. Keep its old
        # summary until the worker rebuilds; readers only accept completed days.
        if event_type == "page_view" and not is_bot:
            day = _to_kst_date(created_at).isoformat()
            if day < today:
                sealed.add(day)

    def _run(conn):
        conn.executemany(_INSERT, rows)
        for day in sorted(sealed):
            conn.execute("DELETE FROM device_traffic_daily WHERE day=? AND device_type='_complete'", (day,))
        conn.commit()

    _with_connection(_run, wait)


def bubble_stats(since_iso: str) -> dict:
    """Persistent interaction totals for the market-bubbles page."""
    def _run(conn):
        totals = conn.execute(
            "SELECT object_key, COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE created_at >= ? AND {HUMAN} AND path='/market-bubbles' AND event_type='click' "
            "AND object_key LIKE 'bubble:%' GROUP BY object_key ORDER BY COUNT(*) DESC",
            (since_iso,),
        ).fetchall()
        stocks = conn.execute(
            "SELECT stock_code, MAX(stock_name), COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE created_at >= ? AND {HUMAN} AND path='/market-bubbles' AND event_type='click' "
            "AND stock_code IS NOT NULL GROUP BY stock_code ORDER BY COUNT(*) DESC LIMIT 100",
            (since_iso,),
        ).fetchall()
        return totals, stocks

    totals, stocks = _with_connection(_run)
    actions: dict[str, dict] = {}
    markets: dict[str, int] = {}
    for key, count, sessions in totals:
        parts = (key or "").split(":")
        if len(parts) < 4:
            continue
        action, market = parts[1], parts[2]
        row = actions.setdefault(action, {"action": action, "count": 0, "sessions": 0})
        row["count"] += count
        row["sessions"] += sessions
        markets[market] = markets.get(market, 0) + count
    return {
        "actions": sorted(actions.values(), key=lambda row: row["count"], reverse=True),
        "markets": [{"market": key, "count": value} for key, value in sorted(markets.items(), key=lambda row: row[1], reverse=True)],
        "stocks": [{"code": code, "name": name or code, "count": count, "sessions": sessions} for code, name, count, sessions in stocks],
    }


def research_stats(since_iso: str, selected_path: str = "") -> dict:
    """SELECT-only analytics over existing events; no new schema or cleanup."""
    from app.services.discovery_catalog import SERVICES
    catalog = {path: name for path, name, _ in SERVICES}
    paths = [selected_path] if selected_path in catalog else list(catalog)
    where = f"created_at >= ? AND {HUMAN} AND path IN ({','.join('?' for _ in paths)})"
    params = (since_iso, *paths)
    def read(conn):
        pages = conn.execute(
            "SELECT path, SUM(CASE WHEN event_type='page_view' THEN 1 ELSE 0 END), "
            "COUNT(DISTINCT CASE WHEN event_type='page_view' THEN session_id END), "
            "SUM(CASE WHEN event_type='click' AND object_key LIKE 'research:%' THEN 1 ELSE 0 END) "
            f"FROM page_views WHERE {where} GROUP BY path", params).fetchall()
        actions = conn.execute(f"SELECT path,object_key,COUNT(*),COUNT(DISTINCT session_id) FROM page_views WHERE {where} "
            "AND event_type='click' AND object_key LIKE 'research:%' GROUP BY path,object_key ORDER BY COUNT(*) DESC LIMIT 600", params).fetchall()
        trend = conn.execute("SELECT strftime('%Y-%m-%d',created_at,'+9 hours'), "
            "SUM(CASE WHEN event_type='page_view' THEN 1 ELSE 0 END), "
            "SUM(CASE WHEN event_type='click' AND object_key LIKE 'research:%' THEN 1 ELSE 0 END) "
            f"FROM page_views WHERE {where} GROUP BY 1 ORDER BY 1", params).fetchall()
        recent = conn.execute(f"SELECT created_at,path,object_key,stock_code,stock_name FROM page_views WHERE {where} "
            "AND event_type='click' AND object_key LIKE 'research:%' ORDER BY created_at DESC LIMIT 80", params).fetchall()
        return pages, actions, trend, recent
    rows, actions, trend, recent = _with_connection(read)
    known = {path: {"path": path, "name": catalog[path], "views": int(views or 0), "sessions": sessions, "actions": int(actions or 0)} for path, views, sessions, actions in rows}
    pages = [known.get(path, {"path": path, "name": catalog[path], "views": 0, "sessions": 0, "actions": 0}) for path in paths]
    return {"since": since_iso, "pages": sorted(pages, key=lambda row: (-row['views'], row['name'])),
        "actions": [{"path": path, "action": key.removeprefix('research:'), "count": count, "sessions": sessions} for path, key, count, sessions in actions],
        "trend": [{"day": day, "views": int(views or 0), "actions": int(actions or 0)} for day, views, actions in trend],
        "recent": [{"at": at, "path": path, "action": key.removeprefix('research:'), "code": code, "name": name} for at, path, key, code, name in recent]}


def hot_issue_stats(since_iso: str) -> dict:
    """SELECT-only: views of /hot-issues, where readers came in from and what they opened."""
    where = f"created_at >= ? AND {HUMAN}"
    def read(conn):
        views = conn.execute(
            "SELECT COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE {where} AND event_type='page_view' AND path='/hot-issues'", (since_iso,)).fetchone()
        actions = conn.execute(
            "SELECT object_key, COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE {where} AND event_type='click' AND object_key LIKE 'hotissue:%' GROUP BY object_key ORDER BY COUNT(*) DESC LIMIT 200",
            (since_iso,)).fetchall()
        trend = conn.execute(
            "SELECT strftime('%Y-%m-%d',created_at,'+9 hours'), "
            "SUM(CASE WHEN event_type='page_view' AND path='/hot-issues' THEN 1 ELSE 0 END), "
            "COUNT(DISTINCT CASE WHEN event_type='page_view' AND path='/hot-issues' THEN session_id END), "
            "SUM(CASE WHEN event_type='click' AND object_key LIKE 'hotissue:%' THEN 1 ELSE 0 END) "
            f"FROM page_views WHERE {where} AND (path='/hot-issues' OR object_key LIKE 'hotissue:%') GROUP BY 1 ORDER BY 1",
            (since_iso,)).fetchall()
        recent = conn.execute(
            "SELECT created_at, path, object_key, label FROM page_views "
            f"WHERE {where} AND ((event_type='page_view' AND path='/hot-issues') OR (event_type='click' AND object_key LIKE 'hotissue:%')) "
            "ORDER BY created_at DESC LIMIT 80", (since_iso,)).fetchall()
        return views, actions, trend, recent
    views, actions, trend, recent = _with_connection(read)
    return {"since": since_iso, "views": int(views[0] or 0), "sessions": int(views[1] or 0),
            "actions": [{"action": key.removeprefix("hotissue:"), "count": count, "sessions": sessions} for key, count, sessions in actions],
            "trend": [{"day": day, "views": int(v or 0), "sessions": int(s or 0), "actions": int(a or 0)} for day, v, s, a in trend],
            "recent": [{"at": at, "path": path, "action": (key or "view").removeprefix("hotissue:"), "label": label} for at, path, key, label in recent]}


_social_cache: dict[str, tuple[float, list[dict]]] = {}


def social_campaign_views(since_iso: str) -> list[dict]:
    """SELECT-only: visits that arrived from the automated SNS posts, per campaign and network.

    Held for 20 minutes: the SNS batch and the movers writer ask a few times a day,
    and each ask would otherwise re-read the human rows of the whole window.
    """
    import time as _time
    hit = _social_cache.get(since_iso[:13])
    if hit and hit[0] > _time.monotonic():
        return hit[1]
    def read(conn):
        return conn.execute(
            "SELECT utm_campaign, utm_source, COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE created_at >= ? AND {HUMAN} AND event_type='page_view' "
            "AND utm_source IN ('x','threads','bluesky') AND utm_campaign IS NOT NULL "
            "GROUP BY utm_campaign, utm_source", (since_iso,)).fetchall()
    rows = [{"campaign": c, "source": s, "views": int(v or 0), "visitors": int(u or 0)} for c, s, v, u in _with_connection(read)]
    _social_cache[since_iso[:13]] = (_time.monotonic() + 1200, rows)
    return rows


def exchange_stats(since_iso: str) -> dict:
    """SELECT-only: visits of the 3D /exchange floor and what visitors did there (object_key exchange:*)."""
    where = f"created_at >= ? AND {HUMAN}"
    view = "event_type='page_view' AND path='/exchange'"
    act = "event_type='click' AND object_key LIKE 'exchange:%'"
    def read(conn):
        views = conn.execute(f"SELECT COUNT(*), COUNT(DISTINCT session_id) FROM page_views WHERE {where} AND {view}", (since_iso,)).fetchone()
        actions = conn.execute(
            "SELECT object_key, COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE {where} AND {act} GROUP BY object_key ORDER BY COUNT(*) DESC LIMIT 200", (since_iso,)).fetchall()
        trend = conn.execute(
            "SELECT strftime('%Y-%m-%d',created_at,'+9 hours'), "
            f"SUM(CASE WHEN {view} THEN 1 ELSE 0 END), COUNT(DISTINCT CASE WHEN {view} THEN session_id END), "
            f"SUM(CASE WHEN {act} THEN 1 ELSE 0 END) "
            f"FROM page_views WHERE {where} AND (path='/exchange' OR object_key LIKE 'exchange:%') GROUP BY 1 ORDER BY 1",
            (since_iso,)).fetchall()
        recent = conn.execute(
            "SELECT created_at, path, object_key, label FROM page_views "
            f"WHERE {where} AND (({view}) OR ({act})) ORDER BY created_at DESC LIMIT 80", (since_iso,)).fetchall()
        return views, actions, trend, recent
    views, actions, trend, recent = _with_connection(read)
    return {"since": since_iso, "views": int(views[0] or 0), "sessions": int(views[1] or 0),
            "actions": [{"action": key.removeprefix("exchange:"), "count": count, "sessions": sessions} for key, count, sessions in actions],
            "trend": [{"day": day, "views": int(v or 0), "sessions": int(s or 0), "actions": int(a or 0)} for day, v, s, a in trend],
            "recent": [{"at": at, "path": path, "action": (key or "view").removeprefix("exchange:"), "label": label} for at, path, key, label in recent]}


# Routes that carry a code in the path. Grouping them is what makes the admin's page
# ranking readable: /stock/005930 and /stock/000660 are one page with a few thousand
# possible URLs, and counted apart the 종목 상세 page never appears in a top-5 at all —
# every row is a single stock with a handful of views. Domestic and overseas stocks count
# as one page (owner's choice, 2026-12-17); report/news/outlook/investor stay their own
# pages, each over all stocks. useActivityTracking.routeTemplate is the client-side twin.
_ROUTE_TEMPLATE_SQL = (
    "CASE "
    "WHEN path LIKE '/stock/%/%' THEN '/stock/{code}/' || substr(path, 8 + instr(substr(path, 8), '/')) "
    "WHEN path LIKE '/stock/%' THEN '/stock/{code}' "
    "WHEN path LIKE '/hot-issues/%/%' THEN '/hot-issues/{edition}' "
    "WHEN path LIKE '/movers/us/%/%' THEN '/movers/us/{edition}' "
    "WHEN path LIKE '/movers/%/%' THEN '/movers/{edition}' "
    "WHEN path LIKE '/investor/%' THEN '/investor/{code}' "
    "WHEN path LIKE '/index/%' THEN '/index/{symbol}' "
    "WHEN path LIKE '/market-brief/%' THEN '/market-brief/{day}' "
    "WHEN path LIKE '/etf/compare/%' THEN '/etf/compare/{codes}' "
    "ELSE path END"
)


def counts_by_page(since_iso: str, limit: int | None = None) -> list[dict]:
    """Total views per route since `since_iso`, most-viewed first — per-code paths are
    folded into their route template (see _ROUTE_TEMPLATE_SQL)."""

    def _run(conn):
        sql = (
            f"SELECT {_ROUTE_TEMPLATE_SQL} AS route, COUNT(*) FROM page_views "
            f"WHERE created_at >= ? AND {HUMAN} "
            "GROUP BY route ORDER BY COUNT(*) DESC"
        )
        params: tuple = (since_iso,)
        if limit is not None:
            sql += " LIMIT ?"
            params += (limit,)
        return conn.execute(sql, params).fetchall()

    rows = _with_connection(_run)
    return [{"path": path, "count": count} for path, count in rows]


def counts_by_page_days(days: int, limit: int | None = None) -> list[dict]:
    """counts_by_page over the last `days` KST days including today: closed days from
    page_views_trend_daily (rolled up once per day), today from raw rows. Same route
    folding as counts_by_page; reads a few hundred rollup rows instead of a week of
    raw events."""
    today = datetime.now(KST).date()
    closed = _closed_days(days - 1, today)

    def _run(conn):
        # Read-only: a closed day the nightly rollup has not reached yet is counted
        # from its raw rows here rather than written (ensure_trend_rollups owns that).
        rows: list[tuple] = []
        for day in _missing_trend_days(conn, closed):
            start, end = _kst_day_bounds(day)
            rows += conn.execute(
                f"SELECT {_ROUTE_TEMPLATE_SQL} AS route, COUNT(*) FROM page_views "
                f"WHERE created_at >= ? AND created_at < ? AND {HUMAN} GROUP BY route",
                (start, end),
            ).fetchall()
        if closed:
            rows += conn.execute(
                f"SELECT {_ROUTE_TEMPLATE_SQL} AS route, SUM(views) FROM page_views_trend_daily "
                "WHERE day >= ? AND day <= ? GROUP BY route",
                (closed[0], closed[-1]),
            ).fetchall()
        start_iso, _ = _kst_day_bounds(today.isoformat())
        rows += conn.execute(
            f"SELECT {_ROUTE_TEMPLATE_SQL} AS route, COUNT(*) FROM page_views "
            f"WHERE created_at >= ? AND {HUMAN} GROUP BY route",
            (start_iso,),
        ).fetchall()
        return rows

    totals: dict[str, int] = {}
    for route, count in _with_connection(_run):
        totals[route] = totals.get(route, 0) + int(count or 0)
    items = sorted(totals.items(), key=lambda kv: kv[1], reverse=True)
    if limit is not None:
        items = items[:limit]
    return [{"path": path, "count": count} for path, count in items if count]


_BUCKET_FORMAT = {"minute": "%Y-%m-%dT%H:%M", "day": "%Y-%m-%d"}


def counts_by_bucket(since_iso: str, granularity: str) -> list[dict]:
    """Views per page per time bucket since `since_iso`, bucketed in KST (UTC+9) —
    `created_at` is stored in UTC, but the admin dashboard is read in Korea, so the
    bucket keys are shifted here rather than left as raw UTC (which read 9 hours
    behind Korean wall-clock time). `granularity` is "minute" or "day"."""

    fmt = _BUCKET_FORMAT[granularity]

    def _run(conn):
        return conn.execute(
            f"SELECT strftime('{fmt}', created_at, '+9 hours') AS bucket, path, COUNT(*) "
            f"FROM page_views WHERE created_at >= ? AND {HUMAN} GROUP BY bucket, path ORDER BY bucket",
            (since_iso,),
        ).fetchall()

    rows = _with_connection(_run)
    return [{"bucket": bucket, "path": path, "count": count} for bucket, path, count in rows]


def unique_visitors_by_bucket(since_iso: str, granularity: str) -> list[dict]:
    """Distinct sessions per time bucket since `since_iso` — the same table and KST
    bucketing counts_by_bucket uses, just COUNT(DISTINCT session_id) instead of
    COUNT(*) per (bucket, path): a page-view trend answers "how much traffic", this
    answers "how many people", and a visitor loading three pages in one bucket should
    only count once for the second question."""

    fmt = _BUCKET_FORMAT[granularity]

    def _run(conn):
        return conn.execute(
            f"SELECT strftime('{fmt}', created_at, '+9 hours') AS bucket, COUNT(DISTINCT session_id) "
            f"FROM page_views WHERE created_at >= ? AND {HUMAN} GROUP BY bucket ORDER BY bucket",
            (since_iso,),
        ).fetchall()

    rows = _with_connection(_run)
    return [{"bucket": bucket, "count": count} for bucket, count in rows]


def _trend_day_raw(conn, start_iso: str, end_iso: str) -> tuple[list[tuple[str, int]], int]:
    """Views per path and distinct sessions in [start, end) from the raw table."""
    paths = conn.execute(
        f"SELECT path, COUNT(*) FROM page_views WHERE created_at >= ? AND created_at < ? AND {HUMAN} GROUP BY path",
        (start_iso, end_iso),
    ).fetchall()
    visitors = conn.execute(
        f"SELECT COUNT(DISTINCT session_id) FROM page_views WHERE created_at >= ? AND created_at < ? AND {HUMAN}",
        (start_iso, end_iso),
    ).fetchone()
    return [(path, count or 0) for path, count in paths], (visitors[0] if visitors else 0) or 0


def _store_trend_day(conn, day: str) -> None:
    start_iso, end_iso = _kst_day_bounds(day)
    paths, visitors = _trend_day_raw(conn, start_iso, end_iso)
    conn.execute("DELETE FROM page_views_trend_daily WHERE day = ?", (day,))
    if paths:
        conn.executemany(
            "INSERT INTO page_views_trend_daily (day, path, views) VALUES (?, ?, ?)",
            [(day, path, count) for path, count in paths],
        )
    conn.execute(
        "INSERT OR REPLACE INTO page_views_visitors_daily (day, visitors, computed_at) VALUES (?, ?, ?)",
        (day, visitors, datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()


def _missing_trend_days(conn, days: list[str]) -> list[str]:
    if not days:
        return []
    have = {
        row[0]
        for row in conn.execute(
            "SELECT day FROM page_views_visitors_daily WHERE day >= ? AND day <= ?", (min(days), max(days))
        ).fetchall()
    }
    return [day for day in days if day not in have]


def _closed_days(count: int, today) -> list[str]:
    return [(today - timedelta(days=i)).isoformat() for i in range(count, 0, -1)]


def ensure_trend_rollups(days: int = 31) -> int:
    """Roll up every closed KST day of the last `days` that has not been yet — the
    batch behind daily_trend. One day per connection hold, so a slow database costs
    this background job time rather than blocking the site's writes behind a month
    of scans. Returns how many days were computed."""
    today = datetime.now(KST).date()
    missing = _with_connection(lambda conn: _missing_trend_days(conn, _closed_days(days, today)))
    for day in missing:
        _with_connection(lambda conn, day=day: _store_trend_day(conn, day))
    return len(missing)


def daily_trend(days: int) -> tuple[list[dict], list[dict]]:
    """(views per path per day, distinct sessions per day) for the last `days` KST
    days including today — the admin chart draws exactly that many day buckets.

    Closed days come from the rollup; a closed day the batch has not reached yet is
    rolled up here (one bounded day, not the whole window). Only today touches raw
    page_views, and only today's rows."""
    today = datetime.now(KST).date()
    closed = _closed_days(days - 1, today)

    def _run(conn):
        for day in _missing_trend_days(conn, closed):
            _store_trend_day(conn, day)
        views: list[tuple] = []
        visitors: list[tuple] = []
        if closed:
            views = conn.execute(
                "SELECT day, path, views FROM page_views_trend_daily WHERE day >= ? AND day <= ? ORDER BY day",
                (closed[0], closed[-1]),
            ).fetchall()
            visitors = conn.execute(
                "SELECT day, visitors FROM page_views_visitors_daily WHERE day >= ? AND day <= ? ORDER BY day",
                (closed[0], closed[-1]),
            ).fetchall()
        start_iso, end_iso = _kst_day_bounds(today.isoformat())
        today_paths, today_visitors = _trend_day_raw(conn, start_iso, end_iso)
        views = list(views) + [(today.isoformat(), path, count) for path, count in today_paths]
        visitors = list(visitors) + [(today.isoformat(), today_visitors)]
        return views, visitors

    views, visitors = _with_connection(_run)
    return (
        [{"bucket": day, "path": path, "count": count} for day, path, count in views if count],
        [{"bucket": day, "count": count} for day, count in visitors],
    )


def count_today(since_iso: str) -> int:
    def _run(conn):
        return conn.execute(
            f"SELECT COUNT(*) FROM page_views WHERE created_at >= ? AND {HUMAN}", (since_iso,)
        ).fetchone()[0]

    return _with_connection(_run)


def bot_overview(since_iso: str, limit: int = 15) -> dict:
    """The other side of HUMAN: what the crawlers did, kept visible rather than hidden.

    Filtering bots out of the visitor numbers without showing them anywhere would
    trade one wrong picture for a blind spot - a crawl surge is worth knowing about
    (it is how this column came to exist), and the agent breakdown is what names the
    crawler. `agents` groups by the stored User-Agent; a row whose agent is NULL is
    one written before this instrumentation existed, or a beacon that sent no
    User-Agent header at all.
    """

    def _run(conn):
        totals = conn.execute(
            "SELECT COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            "WHERE created_at >= ? AND is_bot = 1",
            (since_iso,),
        ).fetchone()
        agents = conn.execute(
            "SELECT user_agent, COUNT(*), COUNT(DISTINCT session_id), MAX(created_at) "
            "FROM page_views WHERE created_at >= ? AND is_bot = 1 "
            "GROUP BY user_agent ORDER BY 2 DESC LIMIT ?",
            (since_iso, limit),
        ).fetchall()
        return totals, agents

    totals, agents = _with_connection(_run)
    return {
        "pageviews": (totals[0] if totals else 0) or 0,
        "sessions": (totals[1] if totals else 0) or 0,
        "agents": [
            {"user_agent": row[0] or "(미기록)", "pageviews": row[1], "sessions": row[2], "last_seen": row[3]}
            for row in agents
        ],
    }


def purge_older_than(cutoff_iso: str) -> int:
    def _run(conn):
        cursor = conn.execute("DELETE FROM page_views WHERE created_at < ?", (cutoff_iso,))
        conn.commit()
        return cursor.rowcount or 0

    return _with_connection(_run)


def _kst_day_bounds(day: str) -> tuple[str, str]:
    """UTC-ISO [start, end) for one KST calendar day ('YYYY-MM-DD')."""
    start = datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=KST)
    return start.astimezone(timezone.utc).isoformat(), (start + timedelta(days=1)).astimezone(timezone.utc).isoformat()


def _to_kst_date(iso_str: str):
    parsed = datetime.fromisoformat(iso_str)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(KST).date()


def _compute_daily_row(conn, day: str) -> dict:
    """One day's totals via a raw-table scan bounded to just that day."""
    start_iso, end_iso = _kst_day_bounds(day)
    row = conn.execute(
        "SELECT COUNT(*), COUNT(DISTINCT session_id), "
        "SUM(CASE WHEN source_channel='search' THEN 1 ELSE 0 END), "
        "SUM(CASE WHEN source_channel='email' THEN 1 ELSE 0 END), "
        "SUM(CASE WHEN source_channel='social' THEN 1 ELSE 0 END), "
        "SUM(CASE WHEN source_channel='referral' THEN 1 ELSE 0 END), "
        "SUM(CASE WHEN source_channel='direct' OR source_channel IS NULL THEN 1 ELSE 0 END) "
        f"FROM page_views WHERE created_at >= ? AND created_at < ? AND event_type = 'page_view' AND {HUMAN}",
        (start_iso, end_iso),
    ).fetchone()
    return {
        "date": day, "pageviews": row[0] or 0, "visitors": row[1] or 0,
        "search": row[2] or 0, "email": row[3] or 0, "social": row[4] or 0,
        "referral": row[5] or 0, "direct": row[6] or 0,
    }


def _cache_daily_row(conn, row: dict) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO page_views_daily "
        "(day, pageviews, visitors, search, email, social, referral, direct, computed_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (row["date"], row["pageviews"], row["visitors"], row["search"], row["email"],
         row["social"], row["referral"], row["direct"], datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()


def _compute_daily_breakdowns(conn, day: str) -> list[tuple]:
    """Build the compact acquisition dimensions for one KST day."""
    start_iso, end_iso = _kst_day_bounds(day)
    where = f"created_at >= ? AND created_at < ? AND event_type='page_view' AND {HUMAN}"
    params = (start_iso, end_iso)
    specs = (
        ("channel", "COALESCE(source_channel, 'direct')", "''", ""),
        ("page", "path", "''", ""),
        ("search_source", "COALESCE(source_name, 'unknown')", "''", "AND source_channel='search'"),
        ("campaign", "COALESCE(utm_campaign, '(unknown)')", "COALESCE(utm_source, source_name, 'unknown')",
         "AND (utm_campaign IS NOT NULL OR source_channel='email')"),
    )
    result: list[tuple] = []
    for dimension, key1, key2, extra in specs:
        rows = conn.execute(
            f"SELECT {key1}, {key2}, COUNT(*), COUNT(DISTINCT session_id) "
            f"FROM page_views WHERE {where} {extra} GROUP BY 1, 2",
            params,
        ).fetchall()
        result.extend(
            (day, dimension, row[0] or "unknown", row[1] or "", row[2] or 0, row[3] or 0)
            for row in rows
        )
    return result


def _ensure_daily_breakdowns(conn, day: str) -> None:
    if conn.execute(
        "SELECT 1 FROM page_views_daily_breakdowns WHERE day=? LIMIT 1", (day,)
    ).fetchone():
        return
    rows = _compute_daily_breakdowns(conn, day)
    # The marker also memoizes a genuinely empty day; without it that day would scan
    # the raw table again on every historical request.
    rows.append((day, "_complete", "_complete", "", 0, 0))
    conn.executemany(
        "INSERT OR REPLACE INTO page_views_daily_breakdowns "
        "(day, dimension, key1, key2, pageviews, visitors) VALUES (?, ?, ?, ?, ?, ?)",
        rows,
    )
    conn.commit()


def _growth_breakdowns(conn, since_date, until_date_exclusive, today):
    """Past days come only from aggregates; only today may touch raw page_views."""
    closed_end = min(today, until_date_exclusive)
    totals: dict[tuple[str, str, str], list[int]] = {}
    if since_date < closed_end:
        rows = conn.execute(
            "SELECT dimension, key1, key2, SUM(pageviews), SUM(visitors) "
            "FROM page_views_daily_breakdowns WHERE day >= ? AND day < ? GROUP BY 1, 2, 3",
            (since_date.isoformat(), closed_end.isoformat()),
        ).fetchall()
        for dimension, key1, key2, pageviews, visitors in rows:
            totals[(dimension, key1, key2)] = [pageviews or 0, visitors or 0]

    if since_date <= today < until_date_exclusive:
        for _, dimension, key1, key2, pageviews, visitors in _compute_daily_breakdowns(conn, today.isoformat()):
            values = totals.setdefault((dimension, key1, key2), [0, 0])
            values[0] += pageviews
            values[1] += visitors

    def dimension_rows(name: str):
        return [(key1, key2, values[0], values[1])
                for (dimension, key1, key2), values in totals.items() if dimension == name]

    return tuple(dimension_rows(name) for name in ("channel", "page", "search_source", "campaign"))


def _aggregated_daily_rows(conn, since_date, until_date_exclusive, today) -> list[dict]:
    """Dashboard read path: closed days are SELECTed only from page_views_daily."""
    closed_end = min(today, until_date_exclusive)
    result: dict[str, dict] = {}
    if since_date < closed_end:
        rows = conn.execute(
            "SELECT day, pageviews, visitors, search, email, social, referral, direct "
            "FROM page_views_daily WHERE day >= ? AND day < ? ORDER BY day",
            (since_date.isoformat(), closed_end.isoformat()),
        ).fetchall()
        for row in rows:
            result[row[0]] = {
                "date": row[0], "pageviews": row[1], "visitors": row[2], "search": row[3] or 0,
                "email": row[4] or 0, "social": row[5] or 0, "referral": row[6] or 0,
                "direct": row[7] or 0,
            }
    if since_date <= today < until_date_exclusive:
        result[today.isoformat()] = _compute_daily_row(conn, today.isoformat())
    return [result[key] for key in sorted(result)]


def aggregate_closed_days() -> int:
    """Maintenance job that materializes every completed KST day exactly once."""
    today = datetime.now(timezone.utc).astimezone(KST).date()

    def _run(conn):
        bounds = conn.execute(
            f"SELECT MIN(created_at), MAX(created_at) FROM page_views WHERE event_type='page_view' AND {HUMAN}"
        ).fetchone()
        if not bounds or not bounds[0]:
            return 0
        day = _to_kst_date(bounds[0])
        completed = 0
        while day < today:
            day_str = day.isoformat()
            if not conn.execute("SELECT 1 FROM page_views_daily WHERE day=?", (day_str,)).fetchone():
                _cache_daily_row(conn, _compute_daily_row(conn, day_str))
            before = conn.execute(
                "SELECT 1 FROM page_views_daily_breakdowns WHERE day=? LIMIT 1", (day_str,)
            ).fetchone()
            _ensure_daily_breakdowns(conn, day_str)
            if not before:
                completed += 1
            day += timedelta(days=1)
        return completed

    return _with_connection(_run)


def _daily_rows(conn, since_date, until_date_exclusive, today) -> list[dict]:
    """The trend series for [since_date, until_date_exclusive) in KST days.

    Closed days (before `today`) are read from page_views_daily in one query, and
    only whichever of those are missing (first time that day is ever requested) fall
    back to a single-day raw scan - cached immediately after, so every day is scanned
    at most once, ever. Today is still accumulating and is always computed live,
    never cached.
    """
    closed_end = min(today, until_date_exclusive)
    result: dict[str, dict] = {}

    if since_date < closed_end:
        cached = conn.execute(
            "SELECT day, pageviews, visitors, search, email, social, referral, direct "
            "FROM page_views_daily WHERE day >= ? AND day < ? ORDER BY day",
            (since_date.isoformat(), closed_end.isoformat()),
        ).fetchall()
        for r in cached:
            result[r[0]] = {"date": r[0], "pageviews": r[1], "visitors": r[2], "search": r[3] or 0,
                             "email": r[4] or 0, "social": r[5] or 0, "referral": r[6] or 0, "direct": r[7] or 0}

        d = since_date
        while d < closed_end:
            day_str = d.isoformat()
            if day_str not in result:
                row = _compute_daily_row(conn, day_str)
                _cache_daily_row(conn, row)
                result[day_str] = row
            d += timedelta(days=1)

    if since_date <= today < until_date_exclusive:
        result[today.isoformat()] = _compute_daily_row(conn, today.isoformat())

    return [result[k] for k in sorted(result)]


def _growth_overview_raw_legacy(since_iso: str, until_iso: str | None = None) -> dict:
    """Acquisition and growth metrics based only on real navigations.

    The day-by-day trend (`daily`) is requested on every load - twice per load, once
    more for the admin panel's period-over-period comparison - so it is the one piece
    sourced from page_views_daily instead of re-scanning raw page_views for the whole
    range each time (see _daily_rows). The four breakdown queries below are only ever
    meaningful as a total over the whole selected range, not per day, so they still
    scan page_views directly.
    """
    where = f"created_at >= ? AND event_type = 'page_view' AND {HUMAN}"
    params: tuple[str, ...] = (since_iso,)
    if until_iso is not None:
        where += " AND created_at < ?"
        params = (since_iso, until_iso)

    since_date = _to_kst_date(since_iso)
    today = datetime.now(timezone.utc).astimezone(KST).date()
    until_date_exclusive = _to_kst_date(until_iso) if until_iso is not None else today + timedelta(days=1)

    def _run(conn):
        daily = _aggregated_daily_rows(conn, since_date, until_date_exclusive, today)
        channels = conn.execute(
            "SELECT COALESCE(source_channel, 'direct'), COUNT(*), COUNT(DISTINCT session_id) "
            f"FROM page_views WHERE {where} GROUP BY 1 ORDER BY 2 DESC", params
        ).fetchall()
        pages = conn.execute(
            "SELECT path, COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE {where} GROUP BY path ORDER BY 3 DESC, 2 DESC LIMIT 50", params
        ).fetchall()
        sources = conn.execute(
            "SELECT COALESCE(source_name, 'unknown'), COUNT(*), COUNT(DISTINCT session_id) "
            f"FROM page_views WHERE {where} AND source_channel='search' GROUP BY 1 ORDER BY 2 DESC", params
        ).fetchall()
        campaigns = conn.execute(
            "SELECT COALESCE(utm_campaign, '(미지정)'), COALESCE(utm_source, source_name, 'unknown'), "
            "COUNT(*), COUNT(DISTINCT session_id) FROM page_views "
            f"WHERE {where} AND (utm_campaign IS NOT NULL OR source_channel='email') "
            "GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 30", params
        ).fetchall()
        return daily, channels, pages, sources, campaigns

    daily, channels, pages, sources, campaigns = _with_connection(_run)
    return {
        "daily": daily,
        "channels": [{"channel": r[0], "pageviews": r[1], "visitors": r[2]} for r in channels],
        "pages": [{"path": r[0], "pageviews": r[1], "visitors": r[2]} for r in pages],
        "search_sources": [{"source": r[0], "pageviews": r[1], "visitors": r[2]} for r in sources],
        "campaigns": [{"campaign": r[0], "source": r[1], "pageviews": r[2], "visitors": r[3]} for r in campaigns],
    }


def growth_overview(since_iso: str, until_iso: str | None = None) -> dict:
    """Serve closed KST days exclusively from daily aggregate tables.

    The current day remains live and may group raw page_views. Historical requests do
    not touch raw rows after their aggregate has been materialized once.
    """
    since_date = _to_kst_date(since_iso)
    today = datetime.now(timezone.utc).astimezone(KST).date()
    until_date_exclusive = _to_kst_date(until_iso) if until_iso is not None else today + timedelta(days=1)

    def _run(conn):
        daily = _aggregated_daily_rows(conn, since_date, until_date_exclusive, today)
        channels, pages, sources, campaigns = _growth_breakdowns(
            conn, since_date, until_date_exclusive, today
        )
        channels.sort(key=lambda row: row[2], reverse=True)
        pages.sort(key=lambda row: (row[3], row[2]), reverse=True)
        sources.sort(key=lambda row: row[2], reverse=True)
        campaigns.sort(key=lambda row: row[2], reverse=True)
        return daily, channels, pages, sources, campaigns

    daily, channels, pages, sources, campaigns = _with_connection(_run)
    return {
        "daily": daily,
        "channels": [{"channel": r[0], "pageviews": r[2], "visitors": r[3]} for r in channels],
        "pages": [{"path": r[0], "pageviews": r[2], "visitors": r[3]} for r in pages[:50]],
        "search_sources": [{"source": r[0], "pageviews": r[2], "visitors": r[3]} for r in sources],
        "campaigns": [{"campaign": r[0], "source": r[1], "pageviews": r[2], "visitors": r[3]}
                      for r in campaigns[:30]],
    }


def growth_goal(now_iso: str) -> dict:
    """Create the shared 100x goal once, then keep its baseline stable."""
    def _run(conn):
        row = conn.execute(
            "SELECT started_at, baseline_daily_visitors, target_multiplier FROM traffic_growth_goal WHERE id=1"
        ).fetchone()
        if row is None:
            # A non-zero baseline keeps the target meaningful on a brand-new install.
            today = now_iso[:10]
            count = conn.execute(
                f"SELECT COUNT(DISTINCT session_id) FROM page_views WHERE event_type='page_view' AND {HUMAN} "
                "AND strftime('%Y-%m-%d', created_at, '+9 hours')=?", (today,)
            ).fetchone()[0]
            baseline = float(max(1, count))
            conn.execute(
                "INSERT INTO traffic_growth_goal (id, started_at, baseline_daily_visitors, target_multiplier) VALUES (1, ?, ?, 100)",
                (now_iso, baseline),
            )
            conn.commit()
            return {"started_at": now_iso, "baseline_daily_visitors": baseline, "target_multiplier": 100}
        return {"started_at": row[0], "baseline_daily_visitors": row[1], "target_multiplier": row[2]}
    return _with_connection(_run)
