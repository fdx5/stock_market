"""What the automated SNS posts learn from: which shape of post was seen more.

The publisher (scripts/social_publish.py, GitHub Actions) writes every edition in a
shape chosen per network by scripts/social_learning.py, and records the shape and the
post's address in the edition's receipt (social-post-assets branch, receipts/<day>/).
This module closes the loop:

    sync_receipts()   receipts → social_learning_posts (one row per network post)
    collect()         reach of each post → social_learning_metrics (append-only)
        Threads   views, read from the owner's own Insights page in the logged-in
                  upload profile on the PC (Threads has no public view counts)
        Bluesky   likes, reposts, replies, quotes (public AppView API)
        X         site visits through the post's link (utm_source=x); Buffer and X
                  give no view counts
    build_model()     reward per post → per-factor statistics → social_learning_models

    reward    Threads  log(1 + views)
              Bluesky  log(1 + likes + 2·(reposts + replies + quotes))
              X        log(1 + site visits)
    Each reward is taken relative to the mean of the same network and edition kind
    (a world scoreboard and a movers post do not draw the same crowd), and each factor
    value (hook, ask, topic, tags) keeps the mean and spread of those residuals. The
    publisher samples from them (Thompson sampling), so a shape that works is used more
    and one that stops working is noticed.

Runs on the PC (backend/scripts/naver_blog_worker.py calls collect() every 3 hours),
because only there is the Threads session. The server only serves the latest model
(GET /api/social/learning/model): one row read, cached.

Every table is additive: rows are inserted and never changed or removed.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import math
import os
import re
import time
from collections import defaultdict
from pathlib import Path
from statistics import mean, pstdev

import requests
from dotenv import load_dotenv

from app.services import libsql_gate, turso

load_dotenv()
log = logging.getLogger(__name__)

TURSO_DATABASE_URL = os.environ.get("TURSO_DATABASE_URL")
TURSO_AUTH_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")
LOCAL_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "store" / "social_learning.db"

REPO = "fdx5/stock_market"
ASSETS_BRANCH = "social-post-assets"
THREADS_HANDLE = "hidenkill"
THREADS_PROFILE = os.environ.get("THREADS_PROFILE_DIR", r"H:/ai_work/threads-upload/profile")
WINDOW_DAYS = 28
MEASURE_AFTER_H = 20      # a post's reach is read once it has had most of its day
MEASURE_UNTIL_D = 8
REMEASURE_H = 20
KST = dt.timezone(dt.timedelta(hours=9))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

_gate = libsql_gate.Gate("social_learning")
_conn = None

_SCHEMA = (
    """
    CREATE TABLE IF NOT EXISTS social_learning_posts (
        post_key TEXT PRIMARY KEY,
        service TEXT NOT NULL,
        day TEXT,
        edition TEXT,
        kind TEXT,
        variant TEXT,
        link TEXT,
        ext_id TEXT,
        head TEXT,
        recorded_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_social_learning_posts_day ON social_learning_posts(day)",
    """
    CREATE TABLE IF NOT EXISTS social_learning_metrics (
        post_key TEXT NOT NULL,
        measured_at TEXT NOT NULL,
        age_hours REAL,
        views INTEGER,
        likes INTEGER,
        replies INTEGER,
        reposts INTEGER,
        quotes INTEGER,
        visits INTEGER,
        PRIMARY KEY (post_key, measured_at)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS social_learning_models (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        built_at TEXT NOT NULL,
        model TEXT NOT NULL
    )
    """,
)


# ------------------------------------------------------------------ storage

def _connect():
    if TURSO_DATABASE_URL:
        return turso.connect(database=TURSO_DATABASE_URL, auth_token=TURSO_AUTH_TOKEN)
    LOCAL_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    return turso.connect(database=str(LOCAL_DB_PATH))


def _ready():
    conn = _connect()
    for statement in _SCHEMA:
        conn.execute(statement)
    conn.commit()
    return conn


def _with(fn):
    global _conn
    with _gate.hold():
        if _conn is None:
            _conn = _ready()
        try:
            return fn(_conn)
        except Exception as exc:
            if not turso.should_retry(exc):
                raise
            try:
                _conn.close()
            except Exception:
                pass
            _conn = _ready()
            return fn(_conn)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


_POST_COLUMNS = ("post_key", "service", "day", "edition", "kind", "variant", "link", "ext_id", "head", "recorded_at")


def _add_posts(rows: list[dict]) -> int:
    if not rows:
        return 0

    def run(c):
        c.executemany(
            f"INSERT INTO social_learning_posts ({', '.join(_POST_COLUMNS)}) VALUES ({', '.join('?' for _ in _POST_COLUMNS)}) "
            "ON CONFLICT(post_key) DO NOTHING",
            [tuple(r.get(k) for k in _POST_COLUMNS) for r in rows])
        c.commit()

    _with(run)
    return len(rows)


def posts_since(day: str) -> list[dict]:
    rows = _with(lambda c: c.execute(
        f"SELECT {', '.join(_POST_COLUMNS)} FROM social_learning_posts WHERE day >= ? ORDER BY day", (day,)).fetchall())
    return [dict(zip(_POST_COLUMNS, r)) for r in rows or []]


_METRIC_COLUMNS = ("post_key", "measured_at", "age_hours", "views", "likes", "replies", "reposts", "quotes", "visits")


def _add_metrics(rows: list[dict]) -> int:
    if not rows:
        return 0

    def run(c):
        c.executemany(
            f"INSERT INTO social_learning_metrics ({', '.join(_METRIC_COLUMNS)}) VALUES ({', '.join('?' for _ in _METRIC_COLUMNS)}) "
            "ON CONFLICT(post_key, measured_at) DO NOTHING",
            [tuple(r.get(k) for k in _METRIC_COLUMNS) for r in rows])
        c.commit()

    _with(run)
    return len(rows)


def latest_metrics(keys: list[str]) -> dict[str, dict]:
    """The newest measurement of each post."""
    if not keys:
        return {}
    out: dict[str, dict] = {}
    for i in range(0, len(keys), 200):
        chunk = keys[i:i + 200]
        marks = ",".join("?" for _ in chunk)
        rows = _with(lambda c: c.execute(
            f"SELECT {', '.join(_METRIC_COLUMNS)} FROM social_learning_metrics WHERE post_key IN ({marks}) "
            "ORDER BY measured_at", tuple(chunk)).fetchall())
        for r in rows or []:
            out[r[0]] = dict(zip(_METRIC_COLUMNS, r))
    return out


# ------------------------------------------------------------------ receipts

def _ext_id(service: str, link: str | None) -> str | None:
    if not link:
        return None
    m = re.search(r"/post/([A-Za-z0-9_\-]+)", link)
    if service in ("threads", "bluesky") and m:
        return m.group(1)
    m = re.search(r"/status/(\d+)", link)
    return m.group(1) if m else None


def receipt_rows(receipt: dict) -> list[dict]:
    """Network posts recorded in one receipt (receipts written before 12-06 carry none)."""
    out = []
    day, edition = receipt.get("date"), receipt.get("edition")
    for service, post in (receipt.get("posts") or {}).items():
        variant = post.get("variant") or {}
        out.append({"post_key": f"{service}:{day}:{edition}", "service": service, "day": day, "edition": edition,
                    "kind": variant.get("kind"), "variant": json.dumps(variant, ensure_ascii=False),
                    "link": post.get("link"), "ext_id": _ext_id(service, post.get("link")),
                    "head": (post.get("head") or "")[:200], "recorded_at": _now().isoformat(timespec="seconds")})
    return out


def sync_receipts(days: int = 9, today: dt.date | None = None) -> int:
    today = today or dt.datetime.now(KST).date()
    known = {r["post_key"] for r in posts_since((today - dt.timedelta(days=days)).isoformat())}
    added = 0
    for back in range(days):
        day = today - dt.timedelta(days=back)
        try:
            listing = requests.get(f"https://api.github.com/repos/{REPO}/contents/receipts/{day}",
                                   params={"ref": ASSETS_BRANCH}, timeout=15,
                                   headers={"Accept": "application/vnd.github+json", "User-Agent": "kospimap-learning"})
            if listing.status_code == 404:
                continue
            listing.raise_for_status()
        except requests.RequestException as exc:
            log.warning("receipt listing for %s unavailable: %s", day, type(exc).__name__)
            continue
        for item in listing.json():
            name = item.get("name", "")
            if not name.endswith(".json"):
                continue
            edition = name[:-5]
            if all(f"{s}:{day}:{edition}" in known for s in ("threads", "twitter", "bluesky")):
                continue
            try:
                receipt = requests.get(item["download_url"], timeout=15).json()
            except (requests.RequestException, ValueError):
                continue
            rows = [r for r in receipt_rows(receipt) if r["post_key"] not in known]
            added += _add_posts(rows)
            known.update(r["post_key"] for r in rows)
    return added


# ------------------------------------------------------------------ reach

def parse_count(text: str) -> int | None:
    """'1,234' → 1234, '1.2천' → 1200, '3.4만' → 34000, '—' → None."""
    text = (text or "").strip().replace(",", "")
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([천만KkMm]?)", text)
    if not m:
        return None
    scale = {"천": 1e3, "만": 1e4, "K": 1e3, "k": 1e3, "M": 1e6, "m": 1e6}.get(m.group(2), 1)
    return int(round(float(m.group(1)) * scale))


def threads_views(max_posts: int = 120) -> dict[str, int | None]:
    """{post code: views} from the owner's Insights list, in the logged-in upload profile.
    None where Insights shows "—" (no count yet, or withheld): not the same as 0 views."""
    from playwright.sync_api import sync_playwright

    out: dict[str, int | None] = {}
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(THREADS_PROFILE, channel="chrome", headless=True,
                                                   viewport={"width": 1400, "height": 1000}, locale="ko-KR")
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.goto("https://www.threads.com/insights", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_selector('a[href*="/insights/post/"]', timeout=30000)
            stale = 0
            while len(out) < max_posts and stale < 3:
                found = page.eval_on_selector_all('a[href*="/insights/post/"]', """els => els.map(e => [
                    e.getAttribute('href'), e.innerText])""")
                before = len(out)
                for href, text in found:
                    m = re.search(r"/insights/post/([A-Za-z0-9_\-]+)", href or "")
                    lines = [line.strip() for line in (text or "").split("\n") if line.strip()]
                    if not m or "조회수" not in lines:
                        continue
                    i = lines.index("조회수")
                    out[m.group(1)] = parse_count(lines[i - 1]) if i else None
                stale = stale + 1 if len(out) == before else 0
                page.mouse.move(330, 600)
                page.mouse.wheel(0, 2500)
                page.wait_for_timeout(1500)
        finally:
            ctx.close()
    return out


def bluesky_metrics(rows: list[dict]) -> dict[str, dict]:
    """{post_key: {...}} from the public AppView, for posts whose link names the author."""
    uris = {}
    dids: dict[str, str] = {}
    for r in rows:
        m = re.search(r"bsky\.app/profile/([^/]+)/post/([A-Za-z0-9]+)", r.get("link") or "")
        if not m:
            continue
        actor = m.group(1)
        if not actor.startswith("did:") and actor not in dids:
            try:
                dids[actor] = requests.get("https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle",
                                           params={"handle": actor}, timeout=15).json()["did"]
            except (requests.RequestException, KeyError, ValueError):
                continue
        did = actor if actor.startswith("did:") else dids.get(actor)
        if did:
            uris[f"at://{did}/app.bsky.feed.post/{m.group(2)}"] = r["post_key"]
    out = {}
    keys = list(uris)
    for i in range(0, len(keys), 25):
        try:
            data = requests.get("https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts",
                                params=[("uris", u) for u in keys[i:i + 25]], timeout=20).json()
        except (requests.RequestException, ValueError):
            continue
        for post in data.get("posts") or []:
            key = uris.get(post.get("uri"))
            if key:
                out[key] = {"likes": post.get("likeCount") or 0, "reposts": post.get("repostCount") or 0,
                            "replies": post.get("replyCount") or 0, "quotes": post.get("quoteCount") or 0}
    return out


def site_visits(since_iso: str) -> dict[tuple[str, str], int]:
    """{(utm_source, utm_campaign): human page views} for social links."""
    from app.services import page_view_store

    def read(conn):
        return conn.execute(
            "SELECT utm_source, utm_campaign, COUNT(*) FROM page_views "
            f"WHERE created_at >= ? AND {page_view_store.HUMAN} AND event_type = 'page_view' "
            "AND utm_medium = 'social' AND utm_source IN ('x', 'threads', 'bluesky') AND utm_campaign IS NOT NULL "
            "GROUP BY utm_source, utm_campaign", (since_iso,)).fetchall()

    return {(s, c): int(n or 0) for s, c, n in page_view_store._with_connection(read)}


def _age_hours(row: dict, now: dt.datetime) -> float | None:
    try:
        day = dt.date.fromisoformat(row["day"])
    except (TypeError, ValueError):
        return None
    # Receipts carry the day only; the edition slots run 07:00-00:50 KST, so noon is a fair middle.
    start = dt.datetime.combine(day, dt.time(12), KST)
    return (now - start).total_seconds() / 3600


def collect(*, threads: bool = True, visits: bool = True, now: dt.datetime | None = None) -> dict:
    """One measuring pass over posts between MEASURE_AFTER_H hours and MEASURE_UNTIL_D days old."""
    now = now or _now()
    result = {"receipts": 0, "threads": 0, "bluesky": 0, "x": 0}
    try:
        result["receipts"] = sync_receipts()
    except Exception:
        log.exception("receipt sync failed")
    since = (now.astimezone(KST).date() - dt.timedelta(days=MEASURE_UNTIL_D)).isoformat()
    rows = [r for r in posts_since(since) if (_age_hours(r, now) or 0) >= MEASURE_AFTER_H]
    last = latest_metrics([r["post_key"] for r in rows])
    due = [r for r in rows if r["post_key"] not in last
           or (now - dt.datetime.fromisoformat(last[r["post_key"]]["measured_at"])).total_seconds() >= REMEASURE_H * 3600]
    stamp = now.isoformat(timespec="seconds")
    records: list[dict] = []

    by_service = defaultdict(list)
    for r in due:
        by_service[r["service"]].append(r)
    camp = {}
    if visits and due:
        try:
            camp = site_visits((now - dt.timedelta(days=MEASURE_UNTIL_D + 1)).isoformat())
        except Exception:
            log.exception("site visits unavailable")

    def visits_of(r):
        source = "x" if r["service"] == "twitter" else r["service"]
        return camp.get((source, f"{r['edition']}-{r['day'].replace('-', '')}")) if camp else None

    if threads and by_service.get("threads"):
        try:
            views = threads_views()
            result["threads_seen"] = len(views)
            for r in by_service["threads"]:
                if views.get(r.get("ext_id")) is not None:
                    records.append({"post_key": r["post_key"], "measured_at": stamp, "age_hours": _age_hours(r, now),
                                    "views": views[r["ext_id"]], "visits": visits_of(r)})
                    result["threads"] += 1
        except Exception as exc:
            log.warning("Threads insights unavailable: %s", type(exc).__name__)
            result["threads_error"] = type(exc).__name__
    if by_service.get("bluesky"):
        try:
            for key, m in bluesky_metrics(by_service["bluesky"]).items():
                r = next(x for x in by_service["bluesky"] if x["post_key"] == key)
                records.append(dict(m, post_key=key, measured_at=stamp, age_hours=_age_hours(r, now), visits=visits_of(r)))
                result["bluesky"] += 1
        except Exception:
            log.exception("Bluesky metrics unavailable")
    if camp:
        for r in by_service.get("twitter", []):
            records.append({"post_key": r["post_key"], "measured_at": stamp, "age_hours": _age_hours(r, now),
                            "visits": visits_of(r) or 0})
            result["x"] += 1
    _add_metrics(records)
    try:
        result["model"] = build_model(now=now)["posts"]
    except Exception:
        log.exception("model build failed")
    return result


# ------------------------------------------------------------------ model

def reward(service: str, m: dict) -> float | None:
    if service == "threads":
        return None if m.get("views") is None else math.log1p(m["views"])
    if service == "bluesky":
        if m.get("likes") is None:
            return None
        return math.log1p(m["likes"] + 2 * ((m.get("reposts") or 0) + (m.get("replies") or 0) + (m.get("quotes") or 0)))
    if service == "twitter":
        return None if m.get("visits") is None else math.log1p(m["visits"])
    return None


def effective(variant: dict) -> dict:
    """The factor values that were really sent (a trimmed factor counts as its plain value)."""
    out = {k: v for k, v in variant.items() if k not in ("kind", "v", "trimmed", "thread", "legacy")}
    trimmed = variant.get("trimmed")
    if trimmed in ("no_hook", "plain", "original") and "hook" in out:
        out["hook"] = "plain"
    if trimmed in ("no_ask", "plain", "original") and "ask" in out:
        out["ask"] = "none"
    if trimmed == "original" and "tags" in out:
        out["tags"] = "few"
    return out


def compute_model(posts: list[dict], metrics: dict[str, dict]) -> dict:
    scored = []
    for p in posts:
        m = metrics.get(p["post_key"])
        if not m:
            continue
        try:
            variant = json.loads(p.get("variant") or "{}")
        except ValueError:
            variant = {}
        if not variant or variant.get("legacy"):
            continue
        r = reward(p["service"], m)
        if r is not None:
            scored.append((p, variant, r, m))
    groups = defaultdict(list)
    for p, variant, r, _ in scored:
        groups[(p["service"], variant.get("kind") or "?")].append(r)
    service_mean = defaultdict(list)
    for (service, _), values in groups.items():
        service_mean[service].extend(values)
    model = {"built_at": _now().isoformat(timespec="seconds"), "posts": len(scored), "services": {}}
    factor_values = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    examples = defaultdict(list)
    for p, variant, r, m in scored:
        group = groups[(p["service"], variant.get("kind") or "?")]
        base = mean(group) if len(group) >= 3 else mean(service_mean[p["service"]])
        residual = r - base
        for name, value in effective(variant).items():
            factor_values[p["service"]][name][str(value)].append(residual)
        examples[p["service"]].append((residual, p.get("head") or "", m.get("views"), m.get("visits")))
    for service, factors in factor_values.items():
        out = {}
        for name, values in factors.items():
            out[name] = {value: {"n": len(rs), "mean": round(mean(rs), 4),
                                 "sd": round(max(pstdev(rs) if len(rs) > 1 else 1.0, 0.25), 4)}
                         for value, rs in values.items()}
        ranked = sorted(examples[service], key=lambda e: e[0], reverse=True)
        model["services"][service] = {
            "factors": out,
            "posts": len(examples[service]),
            "mean_reward": round(mean(service_mean[service]), 4) if service_mean[service] else None,
            "best": [{"head": h, "views": v, "visits": s} for _, h, v, s in ranked[:3]],
            "worst": [{"head": h, "views": v, "visits": s} for _, h, v, s in ranked[-3:]],
        }
    return model


def build_model(now: dt.datetime | None = None) -> dict:
    now = now or _now()
    since = (now.astimezone(KST).date() - dt.timedelta(days=WINDOW_DAYS)).isoformat()
    posts = posts_since(since)
    model = compute_model(posts, latest_metrics([p["post_key"] for p in posts]))

    def run(c):
        c.execute("INSERT INTO social_learning_models (built_at, model) VALUES (?, ?)",
                  (model["built_at"], json.dumps(model, ensure_ascii=False)))
        c.commit()

    _with(run)
    global _cached
    _cached = (time.time(), model)
    return model


_cached: tuple[float, dict] | None = None
CACHE_SECONDS = 600


def latest_model() -> dict:
    """The newest stored model (one row), cached for CACHE_SECONDS."""
    global _cached
    if _cached and time.time() - _cached[0] < CACHE_SECONDS:
        return _cached[1]
    row = _with(lambda c: c.execute(
        "SELECT model FROM social_learning_models ORDER BY id DESC LIMIT 1").fetchone())
    model = json.loads(row[0]) if row else {"services": {}, "posts": 0}
    _cached = (time.time(), model)
    return model
