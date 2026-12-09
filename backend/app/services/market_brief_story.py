"""오늘의 브리핑 — the written closing story for KOSPI and KOSDAQ (12-09).

The closing brief (market_brief.py, 16:10 KST) is a set of figures with templated
sentences. This adds the part a reader comes for: why the market moved. After the
brief and the 16:00 movers edition exist, Claude Code (the same CLI, subscription
token and Opus pin as the hot issues) reads those figures, researches the day's
closing reports with WebSearch/WebFetch, and answers in SCHEMA. Sources are checked,
the story is validated, and it is stored once per (date, market) — append-only:
INSERT ... ON CONFLICT DO NOTHING, and a run log that only ever gains rows.

The API and the server-rendered page attach the story to the brief (attach()).
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import threading
import time
from pathlib import Path

from dotenv import load_dotenv

from app.services import libsql_gate, turso

load_dotenv()
log = logging.getLogger(__name__)

KST = dt.timezone(dt.timedelta(hours=9))
MARKETS = ("KOSPI", "KOSDAQ")
START = dt.time(16, 20)        # after the 16:10 brief and the 16:00 movers edition
STOP = dt.time(23, 0)          # a run takes ~2 min; the 21:35 hot-issue run waits on the shared lock
MAX_ATTEMPTS = 3
RETRY_GAP = dt.timedelta(minutes=10)
TIMEOUT = int(os.environ.get("BRIEF_STORY_TIMEOUT", "1500"))

TURSO_DATABASE_URL = os.environ.get("TURSO_DATABASE_URL")
TURSO_AUTH_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")
LOCAL_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "store" / "market_briefs.db"
_gate = libsql_gate.Gate("market_brief_story")
_conn = None
_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS market_brief_stories (
    report_date TEXT NOT NULL, market TEXT NOT NULL, payload TEXT NOT NULL, model TEXT, created_at TEXT NOT NULL,
    PRIMARY KEY (report_date, market))""",
    """CREATE TABLE IF NOT EXISTS market_brief_story_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, story_key TEXT NOT NULL, at TEXT NOT NULL, event TEXT NOT NULL, trigger TEXT, detail TEXT)""",
    "CREATE INDEX IF NOT EXISTS idx_market_brief_story_runs_key ON market_brief_story_runs (story_key, at)",
)

_SOURCE = {"type": "object", "additionalProperties": False, "required": ["publisher", "title", "url"],
           "properties": {"publisher": {"type": "string"}, "title": {"type": "string"}, "url": {"type": "string"}}}
SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["headline", "dek", "story", "drivers", "flows", "sectors", "movers", "global", "technical", "tomorrow", "watch", "sources"],
    "properties": {
        "headline": {"type": "string", "description": "기사 제목, 45자 이내, 숫자와 원인을 함께"},
        "dek": {"type": "string", "description": "부제 1~2문장, 140자 이내"},
        "story": {"type": "array", "minItems": 4, "maxItems": 7, "items": {"type": "string"},
                  "description": "본문 문단. 각 문단 2~4문장. 원인→전개→결과 순서"},
        "drivers": {"type": "array", "minItems": 2, "maxItems": 5, "items": {
            "type": "object", "additionalProperties": False, "required": ["title", "detail", "impact", "sources"],
            "properties": {"title": {"type": "string"}, "detail": {"type": "string"},
                           "impact": {"type": "string", "enum": ["상승 요인", "하락 요인", "혼재"]},
                           "sources": {"type": "array", "maxItems": 3, "items": _SOURCE}}}},
        "flows": {"type": "string", "description": "투자자별 수급 해석 2~3문장"},
        "sectors": {"type": "array", "maxItems": 4, "items": {
            "type": "object", "additionalProperties": False, "required": ["name", "view"],
            "properties": {"name": {"type": "string"}, "view": {"type": "string"}}}},
        "movers": {"type": "array", "maxItems": 6, "items": {
            "type": "object", "additionalProperties": False, "required": ["code", "name", "reason"],
            "properties": {"code": {"type": "string"}, "name": {"type": "string"}, "reason": {"type": "string"}}}},
        "global": {"type": "string", "description": "해외 증시·환율·금리·원자재 맥락 2~3문장"},
        "technical": {"type": "string", "description": "지수 위치(이동평균·52주 범위·기간 수익률) 해석 2문장"},
        "tomorrow": {"type": "array", "minItems": 2, "maxItems": 6, "items": {
            "type": "object", "additionalProperties": False, "required": ["when", "event", "why"],
            "properties": {"when": {"type": "string"}, "event": {"type": "string"}, "why": {"type": "string"}}}},
        "watch": {"type": "array", "minItems": 2, "maxItems": 3, "items": {
            "type": "object", "additionalProperties": False, "required": ["signal", "read"],
            "properties": {"signal": {"type": "string"}, "read": {"type": "string"}}},
            "description": "'이런 신호가 나오면 이렇게 읽을 수 있다' 형식의 조건부 관전 포인트(매수·매도 권유 금지)"},
        "sources": {"type": "array", "minItems": 2, "maxItems": 10, "items": _SOURCE},
    },
}

PROMPT = """당신은 한국 증시 마감 시황 기자입니다. {date} {name} 장 마감 기사를 씁니다.

아래 [데이터]는 이 사이트가 집계한 공식 수치입니다. 지수·등락률·수급·거래대금·종목 등락률 같은 숫자는
반드시 [데이터]의 값만 쓰고, 다른 숫자를 지어내거나 바꾸지 마세요.

해야 할 일:
1. WebSearch/WebFetch로 오늘({date}) {name} 마감 시황 보도와, 오늘 시장을 움직인 원인(해외 증시·연준·환율·금리·
   반도체 등 업종 뉴스·정책·실적·수급)을 조사합니다. 국내 경제지(연합뉴스, 한국경제, 매일경제, 이데일리, 머니투데이,
   서울경제 등)와 해외(로이터, 블룸버그, CNBC 등)를 교차 확인하세요. 오늘 날짜 보도만 근거로 씁니다.
2. "왜 이렇게 움직였는지"를 중심으로 기사(story)를 씁니다. 숫자 나열이 아니라 원인→전개→결과의 흐름으로,
   독자가 오늘 장을 이해하도록 구체적으로 씁니다(어떤 뉴스가, 어느 업종·종목에, 어떤 경로로 영향을 줬는지).
3. drivers에는 오늘 지수를 움직인 핵심 원인 2~5개를 근거 기사 URL과 함께 적습니다. URL은 실제로 열어 본 기사만 씁니다.
4. movers에는 [데이터]의 급등·급락·거래대금 상위 종목 중 시장 흐름을 보여 주는 종목만, 이유와 함께 적습니다
   (code는 [데이터]의 6자리 종목코드 그대로).
5. technical은 [데이터]의 이동평균(ma20·ma60), 52주 최고·최저, 기간 수익률로 지수의 위치를 설명합니다.
6. tomorrow에는 다음 거래일 전후 일정(미국 지표·연준·실적 발표·국내 일정 등)을 조사해 적습니다.
7. watch는 매수·매도 권유가 아닌 "어떤 신호가 나오면 어떻게 해석할 수 있는지"로만 씁니다.
8. 문체는 존댓말 없는 기사체(~했다, ~이다)로, 과장·확정적 전망·투자 권유 표현을 쓰지 않습니다.

[데이터] (작성 시각 {now})
{data}
"""


# ------------------------------------------------------------------ store (append-only)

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


def _run(fn):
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


def save(day: str, market: str, payload: dict, model: str, created_at: str) -> bool:
    body = json.dumps(payload, ensure_ascii=False, allow_nan=False)

    def run(conn):
        cur = conn.execute("INSERT INTO market_brief_stories (report_date, market, payload, model, created_at) VALUES (?, ?, ?, ?, ?) "
                           "ON CONFLICT(report_date, market) DO NOTHING", (day, market, body, model, created_at))
        conn.commit()
        return bool(getattr(cur, "rowcount", 1))
    return _run(run)


_memo: dict[tuple[str, str], tuple[float, dict | None]] = {}
_memo_lock = threading.Lock()


def get(day: str, market: str) -> dict | None:
    key = (day, market.upper())
    with _memo_lock:
        hit = _memo.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
    row = _run(lambda c: c.execute("SELECT payload FROM market_brief_stories WHERE report_date=? AND market=?", key).fetchone())
    value = json.loads(row[0]) if row else None
    with _memo_lock:
        _memo[key] = (time.monotonic() + (3600 if value else 120), value)
        if len(_memo) > 400:
            for stale in sorted(_memo, key=lambda k: _memo[k][0])[:100]:
                _memo.pop(stale, None)
    return value


def log_run(key: str, event: str, trigger: str, detail: str = "") -> None:
    def run(conn):
        conn.execute("INSERT INTO market_brief_story_runs (story_key, at, event, trigger, detail) VALUES (?, ?, ?, ?, ?)",
                     (key, _now().isoformat(timespec="seconds"), event, trigger, detail[:900]))
        conn.commit()
    try:
        _run(run)
    except Exception:
        log.exception("brief story run log failed")


def runs_for(key: str) -> list[dict]:
    rows = _run(lambda c: c.execute("SELECT at, event, trigger, detail FROM market_brief_story_runs WHERE story_key=? ORDER BY at", (key,)).fetchall())
    return [{"at": r[0], "event": r[1], "trigger": r[2], "detail": r[3]} for r in rows]


def attach(report: dict | None) -> dict | None:
    """The brief with its written story under "story" when one exists (never fails the brief)."""
    if not report or report.get("target_type") == "stock" or str(report.get("market", "")).upper() not in MARKETS:
        return report
    try:
        story = get(str(report.get("date")), str(report.get("market")))
    except Exception:
        log.exception("brief story read failed")
        return report
    return {**report, "story": story} if story else report


# ------------------------------------------------------------------ writing

def _now() -> dt.datetime:
    return dt.datetime.now(KST)


def _text(value, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _slim(row: dict) -> dict:
    return {k: row.get(k) for k in ("code", "name", "close", "change_pct", "sector", "turnover") if row.get(k) is not None}


def gather(report: dict) -> dict:
    """What the writer is told: the brief's figures, the 16:00 movers edition and the index's position."""
    market = report["market"]
    data: dict = {
        "지수": {k: report["index"].get(k) for k in ("name", "close", "change", "change_pct")},
        "투자자별_순매수_억원": {k: report["investor"].get(k) for k in ("individual_amount", "foreign_amount", "institution_amount")},
        "상승하락_종목수": report.get("breadth"),
        "추정_거래대금_조원": round(float(report.get("turnover_estimate") or 0) / 1e12, 1),
        "업종_시총가중_등락률": [{"name": s["name"], "change_pct": s["change_pct"]} for s in report.get("sectors") or []],
        "상승률_상위": [_slim(x) for x in (report.get("top_up") or [])[:8]],
        "하락률_상위": [_slim(x) for x in (report.get("top_down") or [])[:8]],
        "거래대금_상위": [_slim(x) for x in (report.get("active") or [])[:8]],
        "관련_기사_제목": [h.get("title") for h in report.get("headlines") or []][:8],
    }
    try:
        from app.services import index_landing
        landing = index_landing.payload(market.lower())
        stats = landing.get("stats") or {}
        data["지수_위치"] = {k: (round(v, 2) if isinstance(v, (int, float)) else v) for k, v in stats.items()}
    except Exception as exc:
        data["지수_위치"] = {"error": type(exc).__name__}
    try:
        from app.services import movers
        slot = movers.parse_slot(report["date"], "1600", "kr")
        edition = movers.edition(slot, "kr") if slot else None
        if edition:
            data["급등락_이유_16시판"] = {
                "headline": edition.get("headline"), "dek": edition.get("dek"),
                "themes": edition.get("themes"),
                "stocks": [{"code": s.get("code"), "name": s.get("name"), "market": s.get("market"), "change_pct": s.get("change_pct"),
                            "theme": s.get("theme"), "reason": _text(s.get("reason"), 240)} for s in edition.get("stocks") or []][:12],
            }
    except Exception as exc:
        data["급등락_이유_16시판"] = {"error": type(exc).__name__}
    try:
        from app.data.market_ticker_fetcher import get_market_ticker
        data["해외·환율·원자재"] = [{"label": i["label"], "price": i["price"], "change_pct": i["change_pct"]} for i in get_market_ticker()]
    except Exception as exc:
        data["해외·환율·원자재"] = {"error": type(exc).__name__}
    return data


def build_prompt(report: dict) -> str:
    name = "코스피" if report["market"] == "KOSPI" else "코스닥"
    return PROMPT.format(date=report["date"], name=name, now=_now().strftime("%Y-%m-%d %H:%M KST"),
                         data=json.dumps(gather(report), ensure_ascii=False, indent=1))


def _sources(items, keep) -> list[dict]:
    out, seen = [], set()
    for s in items or []:
        if not isinstance(s, dict):
            continue
        url = str(s.get("url") or "").strip()
        if not url.startswith(("https://", "http://")) or url in seen or not keep(url):
            continue
        seen.add(url)
        out.append({"publisher": _text(s.get("publisher"), 40), "title": _text(s.get("title"), 160), "url": url[:500]})
    return out


def clean(raw: dict, report: dict, keep=lambda url: True) -> dict:
    """The publishable story, or ValueError. `keep` checks a source URL (reachability on the server)."""
    codes = {str(x.get("code")) for key in ("top_up", "top_down", "active") for x in report.get(key) or []}
    try:
        from app.services import movers
        slot = movers.parse_slot(report["date"], "1600", "kr")
        edition = movers.edition(slot, "kr") if slot else None
        codes |= {str(s.get("code")) for s in (edition or {}).get("stocks") or []}
    except Exception:
        pass
    story = [_text(p, 900) for p in raw.get("story") or [] if _text(p, 900)]
    drivers = []
    for d in raw.get("drivers") or []:
        if not isinstance(d, dict) or not _text(d.get("title"), 80):
            continue
        sources = _sources(d.get("sources"), keep)
        if not sources:
            continue
        impact = d.get("impact") if d.get("impact") in ("상승 요인", "하락 요인", "혼재") else "혼재"
        drivers.append({"title": _text(d.get("title"), 80), "detail": _text(d.get("detail"), 600), "impact": impact, "sources": sources})
    sources = _sources(raw.get("sources"), keep)
    for d in drivers:
        for s in d["sources"]:
            if s["url"] not in {x["url"] for x in sources}:
                sources.append(s)
    out = {
        "headline": _text(raw.get("headline"), 80), "dek": _text(raw.get("dek"), 240), "story": story[:7], "drivers": drivers[:5],
        "flows": _text(raw.get("flows"), 500),
        "sectors": [{"name": _text(s.get("name"), 30), "view": _text(s.get("view"), 300)} for s in raw.get("sectors") or [] if isinstance(s, dict) and _text(s.get("name"), 30)][:4],
        "movers": [{"code": str(m.get("code")), "name": _text(m.get("name"), 30), "reason": _text(m.get("reason"), 300)}
                   for m in raw.get("movers") or [] if isinstance(m, dict) and str(m.get("code")) in codes and _text(m.get("reason"), 300)][:6],
        "global": _text(raw.get("global"), 500), "technical": _text(raw.get("technical"), 400),
        "tomorrow": [{"when": _text(t.get("when"), 30), "event": _text(t.get("event"), 120), "why": _text(t.get("why"), 240)}
                     for t in raw.get("tomorrow") or [] if isinstance(t, dict) and _text(t.get("event"), 120)][:6],
        "watch": [{"signal": _text(w.get("signal"), 160), "read": _text(w.get("read"), 300)}
                  for w in raw.get("watch") or [] if isinstance(w, dict) and _text(w.get("signal"), 160)][:3],
        "sources": sources[:12],
    }
    if not out["headline"] or len(out["story"]) < 3 or not out["drivers"] or len(out["sources"]) < 2:
        raise ValueError(f"story not publishable (story={len(out['story'])}, drivers={len(out['drivers'])}, sources={len(out['sources'])})")
    return out


def generate(report: dict) -> tuple[dict, dict]:
    from app.services import hot_issue_writer as w
    raw, usage = ask(build_prompt(report))
    story = clean(raw, report, keep=w._reachable)
    story["generated_at"] = _now().isoformat(timespec="seconds")
    story["model"] = usage.get("model", "")
    return story, usage


def ask(prompt: str) -> tuple[dict, dict]:
    """hot_issue_writer.ask_claude with this job's schema (same CLI, token rules and Opus pin)."""
    import shutil
    import subprocess
    import tempfile
    from app.services.ai_analyst import _redact
    from app.services.hot_issue_writer import _cli_env
    exe = shutil.which(os.environ.get("CLAUDE_CLI", "claude"))
    if not exe:
        raise RuntimeError("claude CLI를 찾을 수 없습니다")
    cmd = [exe, "-p", "--model", os.environ.get("BRIEF_STORY_MODEL", os.environ.get("HOT_ISSUES_MODEL", "opus")),
           "--output-format", "json", "--json-schema", json.dumps(SCHEMA, ensure_ascii=False),
           "--tools", "WebSearch,WebFetch", "--no-session-persistence", "--allowedTools", "WebSearch", "WebFetch"]
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="brief-story-") as cwd:
        proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True, encoding="utf-8",
                              timeout=TIMEOUT, cwd=cwd, env=_cli_env())
    if proc.returncode != 0:
        raise RuntimeError(_redact(f"claude exited {proc.returncode}: {(proc.stderr or proc.stdout)[-400:]}"))
    result = json.loads(proc.stdout)
    if result.get("is_error") or not isinstance(result.get("structured_output"), dict):
        raise RuntimeError(_redact(f"no structured output: {str(result.get('result'))[:300]}"))
    usage = {"seconds": round(time.monotonic() - started), "turns": result.get("num_turns"),
             "cost_usd": result.get("total_cost_usd"), "model": next(iter(result.get("modelUsage") or {}), "")}
    return result["structured_output"], usage


def run(day: str, market: str, trigger: str) -> str:
    """Write (day, market)'s story if the brief is there and the story is not. Returns the outcome."""
    from app.services import hot_issue_writer, market_brief_store
    key = f"{day}:{market}"
    # One Claude run at a time on the server: share the hot-issue writer's lock.
    if not hot_issue_writer._lock.acquire(blocking=False):
        return "busy"
    try:
        if get(day, market):
            return "exists"
        report = market_brief_store.get(day, market)
        if not report or report.get("date") != day:
            return "no-brief"
        log_run(key, "started", trigger)
        try:
            story, usage = generate(report)
        except Exception as exc:
            detail = f"{type(exc).__name__}: {exc}"[:900]
            log_run(key, "failed", trigger, detail)
            log.warning("brief story %s failed: %s", key, detail)
            return "failed"
        created = save(day, market, story, story["model"], story["generated_at"])
        with _memo_lock:
            _memo.pop((day, market), None)
        log_run(key, "published" if created else "exists", trigger,
                json.dumps({**usage, "drivers": len(story["drivers"]), "sources": len(story["sources"])}, ensure_ascii=False))
        try:
            from app.services import indexnow
            indexnow.notify([f"/market-brief/{day}/{market.lower()}"], min_gap_hours=0)
        except Exception:
            pass
        return "published" if created else "exists"
    finally:
        hot_issue_writer._lock.release()


_done: set[str] = set()


def _should_try(day: str, market: str, now: dt.datetime) -> bool:
    key = f"{day}:{market}"
    if key in _done:
        return False
    if get(day, market):
        _done.add(key)
        return False
    runs = runs_for(key)
    if sum(1 for r in runs if r["event"] == "started") >= MAX_ATTEMPTS:
        return False
    last = max((r["at"] for r in runs), default="")
    return not last or now - dt.datetime.fromisoformat(last) >= RETRY_GAP


def tick(now: dt.datetime | None = None) -> None:
    from app.services.trading_calendar import is_trading_day
    now = now or _now()
    if not is_trading_day(now.date(), "KR") or not START <= now.time() < STOP:
        return
    day = now.date().isoformat()
    for market in MARKETS:
        if _should_try(day, market, now):
            outcome = run(day, market, "schedule")
            if outcome == "busy":
                return


def _loop() -> None:
    time.sleep(120)
    while True:
        try:
            tick()
        except Exception:
            log.exception("brief story scheduler tick failed")
        time.sleep(60)


def start_scheduler() -> None:
    if os.environ.get("BRIEF_STORY_SCHEDULER", "1") == "0":
        return
    threading.Thread(target=_loop, daemon=True, name="brief-story-writer").start()
