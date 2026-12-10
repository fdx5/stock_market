"""나만의 히트맵(/my-heatmap) 방문과 저장 기록.

The heatmaps themselves live in the visitor's localStorage; this keeps the
owner-facing evidence: who came to the page (one row per page entry, with how
the visit was classified and *why*), and what each anonymous device saved.

Privacy: the only identifiers are two random UUIDs minted by the browser — the
tab session (session.ts) and a per-device "owner" id kept next to the heatmap
library. No IP, account, name or contact detail is received or stored. The
User-Agent is kept as classification evidence, as page_views already does.

Append-only on purpose. A save adds a snapshot row only when the heatmap's
content changed; a heatmap removed in the browser gets a `delete` row rather
than its history being erased, so the admin view can show both "what devices
hold now" and how they got there.

Tables share page_view_store's database (Turso in production) and connection
gate; their CREATE statements are additive.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from app.services import bot_detector, device_analytics, page_view_store, traffic_taxonomy

KST = timezone(timedelta(hours=9))

INDICES = {"kospi": "kr", "kosdaq": "kr", "sp500": "us", "nasdaq": "us", "nasdaq100": "us", "dow": "us"}
INDEX_LABELS = {"kospi": "코스피", "kosdaq": "코스닥", "sp500": "S&P 500", "nasdaq": "나스닥",
                "nasdaq100": "나스닥 100", "dow": "다우 30"}

# How a visit was told apart, strongest signal first. Every row stores the class
# AND the evidence that produced it, so a count on the admin page can always be
# traced back to the rows (and the rule) behind it.
CLASS_LABELS = {
    "human": "사람(일반 브라우저)",
    "automation": "자동화 브라우저",
    "declared_bot": "선언된 봇·크롤러",
    "suspected": "자동화 의심",
}
ARRIVAL_LABELS = {
    "external": "외부에서 바로 진입",
    "internal": "사이트 내 이동",
    "direct": "직접 입력·북마크",
    "reload": "새로고침·재방문 탭",
}
SIGNAL_LABELS = {
    "no_agent": "User-Agent 없음", "non_browser_format": "브라우저 형식이 아닌 UA",
    "outdated_chrome": "구형 Chrome(<100)", "outdated_firefox": "구형 Firefox(<90)",
    "outdated_safari": "구형 Safari(<13)", "server_linux": "서버형 Linux 데스크톱 UA",
}

_SCHEMAS = (
    """CREATE TABLE IF NOT EXISTS my_heatmap_visits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        session_id TEXT NOT NULL,
        owner_id TEXT,
        traffic_class TEXT NOT NULL,
        class_evidence TEXT NOT NULL,
        arrival TEXT NOT NULL,
        from_path TEXT,
        referrer_host TEXT,
        source_kind TEXT,
        source_platform TEXT,
        source_program TEXT,
        source_evidence TEXT,
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        landing_path TEXT,
        device_type TEXT,
        device_os TEXT,
        device_browser TEXT,
        user_agent TEXT,
        heatmaps_held INTEGER NOT NULL DEFAULT 0
    )""",
    "CREATE INDEX IF NOT EXISTS idx_my_heatmap_visits_created ON my_heatmap_visits (created_at)",
    """CREATE TABLE IF NOT EXISTS my_heatmap_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        heatmap_id TEXT NOT NULL,
        action TEXT NOT NULL,
        index_key TEXT NOT NULL,
        name TEXT NOT NULL,
        codes TEXT NOT NULL,
        stock_count INTEGER NOT NULL,
        digest TEXT NOT NULL,
        traffic_class TEXT NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_my_heatmap_snap_owner ON my_heatmap_snapshots (owner_id, heatmap_id, id)",
    "CREATE INDEX IF NOT EXISTS idx_my_heatmap_snap_created ON my_heatmap_snapshots (created_at)",
)

_ready_conn = None
_ready_lock = threading.Lock()


def _with(fn, wait: float | None = None):
    def run(conn):
        global _ready_conn
        if _ready_conn is not conn:
            with _ready_lock:
                for sql in _SCHEMAS:
                    conn.execute(sql)
                conn.commit()
                _ready_conn = conn
        return fn(conn)
    return page_view_store._with_connection(run, wait)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _host(url: str | None) -> str:
    try:
        return (urlsplit(url or "").hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def _self_host(host: str) -> bool:
    return any(token in host for token in ("kospimap.com", "onrender.com", "localhost", "127.0.0.1"))


def classify_client(user_agent: str | None, automated: bool) -> tuple[str, list[str]]:
    """(class, evidence) — the rule and the observed values that decided it."""
    if automated:
        return "automation", ["navigator.webdriver=true (브라우저가 자동화 제어 중이라고 스스로 표시)"]
    if bot_detector.is_bot(user_agent):
        family = bot_detector.family(user_agent)
        return "declared_bot", [f"UA 봇 토큰: {bot_detector.short_agent(user_agent)}",
                                f"봇 계열: {bot_detector.FAMILY_LABELS.get(family, family)}"]
    signals = bot_detector.disguise_signals(user_agent)
    if signals:
        return "suspected", [f"위장 신호: {SIGNAL_LABELS.get(s, s)}" for s in signals]
    return "human", [f"일반 브라우저 UA: {bot_detector.short_agent(user_agent)}", "webdriver 표시 없음",
                     "봇 토큰·위장 신호 없음"]


def classify_arrival(referrer: str | None, from_path: str | None, navigation: str | None,
                     attribution: dict) -> dict:
    """How this page entry happened, and the session's original traffic source."""
    ref_host = _host(referrer)
    if from_path:
        arrival, why = "internal", f"SPA 이동: {from_path} → /my-heatmap"
    elif navigation in ("reload", "back_forward"):
        arrival, why = "reload", f"브라우저 탐색 유형={navigation}"
    elif ref_host and _self_host(ref_host):
        arrival, why = "internal", f"referrer가 사이트 자신({ref_host})"
    elif ref_host:
        arrival, why = "external", f"외부 referrer: {ref_host}"
    elif attribution.get("utm_source"):
        arrival, why = "external", f"referrer 없음, utm_source={attribution.get('utm_source')}"
    else:
        arrival, why = "direct", "referrer·utm 없음(주소 입력·북마크·앱 내 열기)"
    kind, platform, program = traffic_taxonomy.classify(
        attribution.get("utm_source") or "", attribution.get("utm_medium") or "", attribution.get("utm_campaign") or "",
        _host(attribution.get("referrer")), attribution.get("source_channel") or "", attribution.get("source_name") or "")
    parts = []
    if attribution.get("utm_source"):
        parts.append("utm=" + "/".join(x for x in (attribution.get("utm_source"), attribution.get("utm_medium"),
                                                   attribution.get("utm_campaign")) if x))
    if attribution.get("referrer"):
        parts.append("첫 referrer=" + (_host(attribution.get("referrer")) or "?"))
    parts.append("첫 페이지=" + (attribution.get("landing_path") or "?"))
    return {"arrival": arrival, "arrival_evidence": why, "referrer_host": ref_host or None,
            "source_kind": kind, "source_platform": platform, "source_program": program or None,
            "source_evidence": " · ".join(parts)}


def record_visit(*, session_id: str, owner_id: str | None, user_agent: str | None, automated: bool,
                 referrer: str | None, from_path: str | None, navigation: str | None, attribution: dict,
                 device_info: dict | None, heatmaps_held: int) -> dict:
    traffic_class, evidence = classify_client(user_agent, automated)
    arrival = classify_arrival(referrer, from_path, navigation, attribution)
    device_type, _name, device_os, device_browser = device_analytics.classify(user_agent, device_info)
    row = (_now(), session_id, owner_id, traffic_class, json.dumps(evidence + [arrival["arrival_evidence"]], ensure_ascii=False),
           arrival["arrival"], from_path, arrival["referrer_host"], arrival["source_kind"], arrival["source_platform"],
           arrival["source_program"], arrival["source_evidence"], attribution.get("utm_source") or None,
           attribution.get("utm_medium") or None, attribution.get("utm_campaign") or None,
           attribution.get("landing_path") or None, device_type, device_os, device_browser,
           (user_agent or "")[:400] or None, max(0, min(int(heatmaps_held or 0), 999)))

    def run(conn):
        conn.execute(
            "INSERT INTO my_heatmap_visits (created_at, session_id, owner_id, traffic_class, class_evidence, arrival, "
            "from_path, referrer_host, source_kind, source_platform, source_program, source_evidence, utm_source, "
            "utm_medium, utm_campaign, landing_path, device_type, device_os, device_browser, user_agent, heatmaps_held) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
        conn.commit()
    _with(run, wait=10)
    return {"traffic_class": traffic_class, "arrival": arrival["arrival"]}


def _digest(index_key: str, name: str, codes: list[str]) -> str:
    return hashlib.sha256(json.dumps([index_key, name, codes], ensure_ascii=False).encode()).hexdigest()[:24]


def sync_library(*, owner_id: str, session_id: str, heatmaps: list[dict], traffic_class: str) -> dict:
    """Appends a snapshot for every heatmap whose content changed since this device's
    last stored version, and a `delete` row for every heatmap it no longer holds."""
    now = _now()

    def run(conn):
        latest = {hid: (action, digest, idx, name) for hid, action, digest, idx, name in conn.execute(
            "SELECT s.heatmap_id, s.action, s.digest, s.index_key, s.name FROM my_heatmap_snapshots s "
            "JOIN (SELECT heatmap_id, MAX(id) AS id FROM my_heatmap_snapshots WHERE owner_id=? GROUP BY heatmap_id) m "
            "ON s.id = m.id", (owner_id,)).fetchall()}
        rows, seen = [], set()
        for h in heatmaps:
            seen.add(h["id"])
            digest = _digest(h["index"], h["name"], h["codes"])
            prev = latest.get(h["id"])
            if prev and prev[0] != "delete" and prev[1] == digest:
                continue
            action = "create" if not prev or prev[0] == "delete" else "update"
            rows.append((now, owner_id, session_id, h["id"], action, h["index"], h["name"], ",".join(h["codes"]),
                         len(h["codes"]), digest, traffic_class))
        for hid, (action, _digest_, idx, name) in latest.items():
            if hid not in seen and action != "delete":
                rows.append((now, owner_id, session_id, hid, "delete", idx, name, "", 0, "deleted", traffic_class))
        if rows:
            conn.executemany(
                "INSERT INTO my_heatmap_snapshots (created_at, owner_id, session_id, heatmap_id, action, index_key, name, "
                "codes, stock_count, digest, traffic_class) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
            conn.commit()
        return len(rows)
    return {"stored": _with(run, wait=10)}


# ── admin reads ───────────────────────────────────────────────────────────────

_cache: dict[tuple, tuple[float, dict]] = {}


def admin_stats(days: int) -> dict:
    key = ("stats", days)
    hit = _cache.get(key)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    human = "traffic_class='human'"

    def read(conn):
        v = {}
        v["classes"] = conn.execute(
            "SELECT traffic_class, COUNT(*), COUNT(DISTINCT session_id), COUNT(DISTINCT owner_id) "
            "FROM my_heatmap_visits WHERE created_at >= ? GROUP BY 1", (since,)).fetchall()
        v["arrivals"] = conn.execute(
            f"SELECT arrival, COUNT(*), COUNT(DISTINCT session_id) FROM my_heatmap_visits "
            f"WHERE created_at >= ? AND {human} GROUP BY 1 ORDER BY 2 DESC", (since,)).fetchall()
        v["sources"] = conn.execute(
            f"SELECT source_kind, source_platform, COUNT(*), COUNT(DISTINCT session_id) FROM my_heatmap_visits "
            f"WHERE created_at >= ? AND {human} GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 40", (since,)).fetchall()
        v["from_paths"] = conn.execute(
            f"SELECT from_path, COUNT(*) FROM my_heatmap_visits WHERE created_at >= ? AND {human} "
            "AND arrival='internal' AND from_path IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 15", (since,)).fetchall()
        v["devices"] = conn.execute(
            f"SELECT device_type, COUNT(DISTINCT session_id) FROM my_heatmap_visits WHERE created_at >= ? AND {human} "
            "GROUP BY 1 ORDER BY 2 DESC", (since,)).fetchall()
        v["trend"] = conn.execute(
            "SELECT strftime('%Y-%m-%d', created_at, '+9 hours'), "
            "SUM(CASE WHEN traffic_class='human' THEN 1 ELSE 0 END), "
            "COUNT(DISTINCT CASE WHEN traffic_class='human' THEN session_id END), "
            "COUNT(DISTINCT CASE WHEN traffic_class='human' THEN owner_id END), "
            "SUM(CASE WHEN traffic_class<>'human' THEN 1 ELSE 0 END) "
            "FROM my_heatmap_visits WHERE created_at >= ? GROUP BY 1 ORDER BY 1", (since,)).fetchall()
        v["save_trend"] = conn.execute(
            "SELECT strftime('%Y-%m-%d', created_at, '+9 hours'), action, COUNT(*), COUNT(DISTINCT owner_id) "
            f"FROM my_heatmap_snapshots WHERE created_at >= ? AND {human} GROUP BY 1, 2", (since,)).fetchall()
        # What devices hold right now: the latest row of every (owner, heatmap), all time.
        v["current"] = conn.execute(
            "SELECT s.owner_id, s.heatmap_id, s.index_key, s.name, s.codes, s.stock_count, s.created_at, s.traffic_class "
            "FROM my_heatmap_snapshots s JOIN (SELECT owner_id, heatmap_id, MAX(id) AS id FROM my_heatmap_snapshots "
            "GROUP BY owner_id, heatmap_id) m ON s.id = m.id WHERE s.action <> 'delete' "
            "ORDER BY s.created_at DESC LIMIT 2000").fetchall()
        v["deleted"] = conn.execute(
            f"SELECT COUNT(*) FROM my_heatmap_snapshots WHERE created_at >= ? AND action='delete' AND {human}",
            (since,)).fetchone()
        v["recent"] = conn.execute(
            "SELECT created_at, session_id, owner_id, traffic_class, class_evidence, arrival, from_path, referrer_host, "
            "source_kind, source_platform, source_program, source_evidence, device_type, device_os, device_browser, "
            "user_agent, heatmaps_held FROM my_heatmap_visits WHERE created_at >= ? ORDER BY id DESC LIMIT 300",
            (since,)).fetchall()
        v["changes"] = conn.execute(
            "SELECT created_at, owner_id, heatmap_id, action, index_key, name, stock_count, traffic_class "
            "FROM my_heatmap_snapshots WHERE created_at >= ? ORDER BY id DESC LIMIT 200", (since,)).fetchall()
        return v

    v = _with(read)
    names = _stock_names()

    current = [r for r in v["current"] if r[7] == "human"]
    by_index: dict[str, dict] = {}
    stock_hold: dict[tuple[str, str], set] = {}
    owners = set()
    for owner, _hid, idx, _name, codes, count, _at, _cls in current:
        owners.add(owner)
        b = by_index.setdefault(idx, {"index": idx, "label": INDEX_LABELS.get(idx, idx), "heatmaps": 0, "owners": set(), "stocks": 0})
        b["heatmaps"] += 1
        b["owners"].add(owner)
        b["stocks"] += count
        for code in filter(None, codes.split(",")):
            stock_hold.setdefault((INDICES.get(idx, "kr"), code), set()).add(owner)
    top_stocks = sorted(stock_hold.items(), key=lambda kv: -len(kv[1]))[:50]
    classes = {cls: {"class": cls, "label": CLASS_LABELS.get(cls, cls), "views": n, "sessions": s, "devices": o}
               for cls, n, s, o in v["classes"]}
    result = {
        "days": days, "since": since, "generated_at": _now(),
        "rules": {
            "class": [
                "1) navigator.webdriver=true → 자동화 브라우저",
                "2) User-Agent에 봇 토큰(bot_detector 목록) → 선언된 봇·크롤러",
                "3) 위장 신호(UA 형식·구형 엔진·서버 Linux) → 자동화 의심",
                "4) 그 외 → 사람. 요약 수치는 사람만 셉니다.",
            ],
            "arrival": [
                "사이트 내 이동: 앱 안에서 다른 페이지 → 나만의 히트맵(직전 경로 기록)",
                "새로고침·재방문 탭: Navigation Timing 유형 reload/back_forward",
                "외부에서 바로 진입: 외부 referrer 또는 utm 태그",
                "직접 입력·북마크: referrer·utm 모두 없음",
                "세션 유입 경로는 세션 첫 페이지의 utm·referrer를 traffic_taxonomy로 분류",
            ],
        },
        "classes": [classes.get(c, {"class": c, "label": CLASS_LABELS[c], "views": 0, "sessions": 0, "devices": 0})
                    for c in CLASS_LABELS],
        "arrivals": [{"arrival": a, "label": ARRIVAL_LABELS.get(a, a), "views": n, "sessions": s} for a, n, s in v["arrivals"]],
        "sources": [{"kind": k, "platform": p, "views": n, "sessions": s} for k, p, n, s in v["sources"]],
        "from_paths": [{"path": p, "views": n} for p, n in v["from_paths"]],
        "devices": [{"device": d or "미확인", "sessions": n} for d, n in v["devices"]],
        "trend": [{"day": d, "views": int(a or 0), "sessions": int(b or 0), "devices": int(c or 0), "non_human": int(e or 0)}
                  for d, a, b, c, e in v["trend"]],
        "save_trend": [{"day": d, "action": a, "count": n, "devices": o} for d, a, n, o in v["save_trend"]],
        "holdings": {"devices": len(owners), "heatmaps": len(current), "stocks": sum(r[5] for r in current),
                     "deleted_in_period": int(v["deleted"][0] or 0)},
        "by_index": sorted(({**b, "owners": len(b["owners"])} for b in by_index.values()), key=lambda b: -b["heatmaps"]),
        "top_stocks": [{"market": m, "code": c, "name": names.get(c, c), "devices": len(o)} for (m, c), o in top_stocks],
        "heatmaps": [{"owner": o[:8], "heatmap_id": h, "index": i, "index_label": INDEX_LABELS.get(i, i), "name": n,
                      "codes": [{"code": c, "name": names.get(c, c)} for c in filter(None, codes.split(","))],
                      "stock_count": cnt, "updated_at": at} for o, h, i, n, codes, cnt, at, _c in current[:300]],
        "changes": [{"at": at, "owner": o[:8], "heatmap_id": h, "action": a, "index_label": INDEX_LABELS.get(i, i),
                     "name": n, "stock_count": cnt, "class": c} for at, o, h, a, i, n, cnt, c in v["changes"]],
        "recent": [{"at": r[0], "session": r[1][:8], "owner": (r[2] or "")[:8] or None, "class": r[3],
                    "class_label": CLASS_LABELS.get(r[3], r[3]), "evidence": json.loads(r[4] or "[]"),
                    "arrival": r[5], "arrival_label": ARRIVAL_LABELS.get(r[5], r[5]), "from_path": r[6],
                    "referrer_host": r[7], "source_kind": r[8], "source_platform": r[9], "source_program": r[10],
                    "source_evidence": r[11], "device": " · ".join(x for x in (r[12], r[13], r[14]) if x),
                    "user_agent": r[15], "heatmaps_held": r[16]} for r in v["recent"]],
    }
    _cache[key] = (time.monotonic() + 60, result)
    return result


_names_cache: tuple[float, dict] = (0.0, {})


def _stock_names() -> dict:
    global _names_cache
    if _names_cache[0] > time.monotonic():
        return _names_cache[1]
    names: dict[str, str] = {}
    try:
        from app.data.universe import get_universe
        df = get_universe()
        names.update({str(c): str(n) for c, n in zip(df["Code"], df["Name"])})
    except Exception:
        pass
    try:
        from app.data.us_universe import get_us_universe
        for item in get_us_universe():
            names.setdefault(str(item["code"]), str(item.get("name") or item["code"]))
    except Exception:
        pass
    _names_cache = (time.monotonic() + 3600, names)
    return names
