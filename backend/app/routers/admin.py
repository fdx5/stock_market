from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel

from app.services import (
    activity_log,
    audience_analytics,
    audience_live,
    device_analytics,
    dram_price,
    hub_event_store,
    kakao_notify,
    mail_config_store,
    mail_subscription_store,
    naver_publish_store,
    naver_publisher,
    naver_session_store,
    page_view_store,
    prediction_batch,
    prediction_mail,
    prediction_store,
    stock_search_store,
    visitor_store,
)
from app.services.admin_auth import require_admin
from app.services.admin_query_cache import ttl_cache
from app.services.visitor_tracker import tracker
from app.services import admin_auth

router = APIRouter()


class LoginPayload(BaseModel):
    username: str
    password: str


@router.post("/login")
def login(payload: LoginPayload):
    try:
        result = admin_auth.login(payload.username, payload.password)
    except admin_auth.AccountLockedError:
        raise HTTPException(
            status_code=423,
            detail="로그인 5회 실패로 계정이 잠겼습니다. 비밀번호를 변경할 때까지 로그인할 수 없습니다.",
        )
    if result is None:
        raise HTTPException(status_code=401, detail="아이디 또는 비밀번호가 올바르지 않습니다.")
    token, expires_at = result
    return {"token": token, "expires_at": expires_at}


# The last good value of each summary figure. The figures are separate queries on the
# shared database; when one of them times out the rest still answer, and it shows its
# last value (named in "stale") instead of failing the whole summary.
_summary_last: dict = {}


@router.get("/summary", dependencies=[Depends(require_admin)])
def summary():
    # Only the live presence figure is fresh per request (in memory / a 15s-cached
    # count); the 24h page_views scans behind the rest are cached for minutes.
    return {"online_now": tracker.current_count(), **_summary_db()}


@ttl_cache(285)
def _summary_db():
    since_24h = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    # Every figure above `bots` counts people only (page_view_store.HUMAN). `bots` is
    # the same 24 hours seen from the other side, reported rather than dropped: a crawl
    # surge is worth knowing about, and its agent breakdown is what names the crawler.
    parts = {
        "total_visits": visitor_store.total_count,
        "views_last_24h": lambda: page_view_store.count_today(since_24h),
        "top_pages": lambda: page_view_store.counts_by_page(since_24h, 5),
        "bots": lambda: page_view_store.bot_overview(since_24h),
    }
    fallback = {"total_visits": 0, "views_last_24h": 0, "top_pages": [], "bots": {"pageviews": 0, "sessions": 0, "agents": []}}
    out: dict = {}
    stale: list[str] = []
    for name, fn in parts.items():
        try:
            out[name] = fn()
            _summary_last[name] = out[name]
        except Exception:  # noqa: BLE001 — this figure only
            out[name] = _summary_last.get(name, fallback[name])
            stale.append(name)
    if len(stale) == len(parts) and not _summary_last:
        raise HTTPException(status_code=503, detail="요약 지표를 계산하지 못했습니다 (DB 응답 없음)")
    out["stale"] = stale
    return out


# (timedelta, granularity) per range — anything an hour scale or finer buckets by
# minute so the chart stays continuous even over a short window; day-scale ranges
# bucket by day so a month of points doesn't mean a month of per-minute rows.
_RANGE_CONFIG: dict[str, tuple[timedelta, str]] = {
    "1h": (timedelta(hours=1), "minute"),
    "3h": (timedelta(hours=3), "minute"),
    "6h": (timedelta(hours=6), "minute"),
    "12h": (timedelta(hours=12), "minute"),
    "24h": (timedelta(hours=24), "minute"),
    "3d": (timedelta(days=3), "day"),
    "7d": (timedelta(days=7), "day"),
    "30d": (timedelta(days=30), "day"),
}


@router.get("/pages/trend", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def pages_trend(range: str = Query("24h", pattern="^(1h|3h|6h|12h|24h|3d|7d|30d)$")):
    delta, granularity = _RANGE_CONFIG[range]
    if granularity == "day":
        # Closed days from the nightly rollup, only today from raw rows — see
        # page_view_store.daily_trend. A 30-day raw scan here outran the dashboard's
        # read limit whenever the database was slow.
        points, _ = page_view_store.daily_trend(delta.days)
        return {"range": range, "points": points}
    since = datetime.now(timezone.utc) - delta
    points = page_view_store.counts_by_bucket(since.isoformat(), granularity)
    return {"range": range, "points": points}


@router.get("/pages/visitor-trend", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def pages_visitor_trend(range: str = Query("24h", pattern="^(1h|3h|6h|12h|24h|3d|7d|30d)$")):
    """Same range/bucketing as /pages/trend (the admin dashboard's trend panel can
    toggle between the two without changing any of its other query controls), one
    distinct-session count per bucket instead of a per-page breakdown."""
    delta, granularity = _RANGE_CONFIG[range]
    if granularity == "day":
        _, points = page_view_store.daily_trend(delta.days)
        return {"range": range, "points": points}
    since = datetime.now(timezone.utc) - delta
    points = page_view_store.unique_visitors_by_bucket(since.isoformat(), granularity)
    return {"range": range, "points": points}


# Both ranking panels (unlike the trend chart) always aggregate over a fixed
# 1-week window regardless of the chart's own selected range — a ranking that
# reshuffled every time someone flipped the chart to "1시간" would be more
# confusing than useful.
_RANKING_WINDOW = timedelta(days=7)


@router.get("/traffic/devices", dependencies=[Depends(require_admin)])
@ttl_cache(285)  # reads all of today's page_views
def traffic_devices(days: int = Query(30, ge=1, le=730)):
    return device_analytics.overview(days)


@router.get("/traffic/audience", dependencies=[Depends(require_admin)])
@ttl_cache(285)  # a 30-90 day GROUP BY over audience rows; the panel polls every 30s
def traffic_audience(days: int = Query(30, ge=1, le=90), country: str = Query("", pattern="^([A-Z]{2}|unknown)?$")):
    return audience_analytics.overview(days, country=country)


@router.get("/traffic/audience/live", dependencies=[Depends(require_admin)])
@ttl_cache(60)  # scans 24h of location rows; the map polled every 10s
def traffic_audience_live(country: str = Query("", pattern="^([A-Z]{2}|unknown)?$")):
    return audience_live.overview(country=country)


@router.get("/traffic/audience/regions", dependencies=[Depends(require_admin)])
@ttl_cache(285)  # a 30-90 day GROUP BY; the map polled every 10s
def traffic_audience_regions(days: int = Query(30, ge=1, le=90), country: str = Query("", pattern="^([A-Z]{2}|unknown)?$")):
    return audience_live.region_history(days, country=country)


# The admin ranking lists scroll past their top ten now, so these ceilings are
# what actually bounds them. Both are well past the real cardinality: the app
# has a couple of dozen distinct routes, and a stock ranking is filtered client
# side to searches with double-digit counts before it is drawn.
@router.get("/pages/top", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def pages_top(limit: int = Query(7, ge=1, le=200)):
    # Closed days from the daily rollup, only today from raw rows: a 7-day raw scan
    # of page_views per refresh was one of the dashboard's heaviest reads.
    items = page_view_store.counts_by_page_days(_RANKING_WINDOW.days, limit)
    return {"items": items}


@router.get("/research/stats", dependencies=[Depends(require_admin)])
@ttl_cache(285)  # days of raw page_views x4 queries; 30s was a scan every poll
def research_stats(days: int = Query(7, ge=1, le=30), path: str = Query("", max_length=100)):
    from app.services.discovery_catalog import SERVICES
    if path and path not in {item[0] for item in SERVICES}:
        raise HTTPException(422, "알 수 없는 신규 서비스 경로입니다.")
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    return {"days": days, "path": path, **page_view_store.research_stats(since, path)}


@router.get("/my-invest/stats", dependencies=[Depends(require_admin)])
def investment_stats(days: int = Query(7, ge=1, le=90)):
    from app.services import investment_history
    return investment_history.stats(days)


@router.get("/my-heatmap/stats", dependencies=[Depends(require_admin)])
def my_heatmap_stats(days: int = Query(7, ge=1, le=90)):
    from app.services import my_heatmap_store
    return my_heatmap_store.admin_stats(days)


@router.get("/exchange/stats", dependencies=[Depends(require_admin)])
@ttl_cache(285)  # days of raw page_views x4 queries
def exchange_stats(days: int = Query(7, ge=1, le=30)):
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    return {"days": days, **page_view_store.exchange_stats(since)}


@router.get("/hot-issues/stats", dependencies=[Depends(require_admin)])
@ttl_cache(285)  # days of raw page_views x4 queries; 30s was a scan every poll
def hot_issue_stats(days: int = Query(7, ge=1, le=30)):
    from app.services import hot_issues
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    from app.services import hot_issue_store
    try:
        runs = hot_issue_store.recent_runs((datetime.now(hot_issues.KST) - timedelta(days=min(days, 14))).isoformat(timespec="seconds"))
    except Exception as exc:
        runs = [{"slot": "", "at": "", "event": "log_unavailable", "trigger": "", "detail": type(exc).__name__}]
    return {"days": days, **page_view_store.hot_issue_stats(since), "editions": hot_issues.log(min(days, 14)), "runs": runs}


@router.post("/hot-issues/run", dependencies=[Depends(require_admin)])
def hot_issue_run(background: BackgroundTasks):
    """Write the slot that is due now (or the latest missed one) without waiting for the scheduler."""
    from app.services import hot_issues, hot_issue_writer
    slot = hot_issue_writer.due_slot() or hot_issues.current_slot()
    background.add_task(hot_issue_writer.run_slot, slot, "admin")
    return {"slot": slot.isoformat(timespec="minutes"), "queued": True}


@router.post("/market-brief/story/{day}/{market}", dependencies=[Depends(require_admin)])
def market_brief_story_run(day: str, market: str, background: BackgroundTasks):
    """Write that day's KOSPI/KOSDAQ closing story now (append-only: an existing story is kept)."""
    from app.services import market_brief_story
    market = market.upper()
    if market not in market_brief_story.MARKETS:
        raise HTTPException(status_code=404, detail="KOSPI 또는 KOSDAQ만 작성합니다")
    background.add_task(market_brief_story.run, day, market, "admin")
    return {"key": f"{day}:{market}", "queued": True}


@router.get("/market-brief/story/{day}/{market}/runs", dependencies=[Depends(require_admin)])
def market_brief_story_runs(day: str, market: str):
    from app.services import market_brief_story
    return {"runs": market_brief_story.runs_for(f"{day}:{market.upper()}")}


@router.get("/growth/overview", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def growth_overview(
    days: int = Query(5, ge=1, le=730),
    start_date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
):
    now = datetime.now(timezone.utc)
    if (start_date is None) != (end_date is None):
        raise HTTPException(status_code=400, detail="시작일과 종료일을 모두 입력해 주세요.")
    if start_date and end_date:
        try:
            kst = timezone(timedelta(hours=9))
            start = datetime.strptime(start_date, "%Y-%m-%d").replace(tzinfo=kst)
            end = datetime.strptime(end_date, "%Y-%m-%d").replace(tzinfo=kst)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="올바른 날짜를 입력해 주세요.") from exc
        if start > end:
            raise HTTPException(status_code=400, detail="시작일은 종료일보다 늦을 수 없습니다.")
        if end.date() > (now + timedelta(hours=9)).date():
            raise HTTPException(status_code=400, detail="종료일은 오늘보다 늦을 수 없습니다.")
        days = (end.date() - start.date()).days + 1
        if days > 730:
            raise HTTPException(status_code=400, detail="최대 730일까지 조회할 수 있습니다.")
        data = page_view_store.growth_overview(
            start.astimezone(timezone.utc).isoformat(),
            (end + timedelta(days=1)).astimezone(timezone.utc).isoformat(),
        )
    else:
        kst = timezone(timedelta(hours=9))
        today_start = datetime.combine(now.astimezone(kst).date(), datetime.min.time(), tzinfo=kst)
        data = page_view_store.growth_overview(
            (today_start - timedelta(days=days - 1)).astimezone(timezone.utc).isoformat()
        )
    goal = page_view_store.growth_goal(now.isoformat())
    today_kst = (now + timedelta(hours=9)).date().isoformat()
    today = next((row for row in reversed(data["daily"]) if row["date"] == today_kst), None)
    visitors = today["visitors"] if today else 0
    baseline = max(1.0, float(goal["baseline_daily_visitors"]))
    multiplier = visitors / baseline
    target = int(goal["target_multiplier"])
    for row in data["daily"]:
        row["multiplier"] = round(row["visitors"] / baseline, 2)
        row["achievement_pct"] = round(min(100, row["visitors"] / (baseline * target) * 100), 2)
    return {**data, "days": days, "goal": goal, "today": today or {"date": today_kst, "visitors": 0, "pageviews": 0},
            "current_multiplier": round(multiplier, 2), "achievement_pct": round(min(100, multiplier / target * 100), 2)}


def _growth_range(days: int, start_date: str | None, end_date: str | None) -> tuple[str, str]:
    today = (datetime.now(timezone.utc) + timedelta(hours=9)).date()
    if (start_date is None) != (end_date is None):
        raise HTTPException(status_code=400, detail="시작일과 종료일을 모두 입력해 주세요.")
    if start_date and end_date:
        try:
            start = datetime.strptime(start_date, "%Y-%m-%d").date()
            end = datetime.strptime(end_date, "%Y-%m-%d").date()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="올바른 날짜를 입력해 주세요.") from exc
        if start > end:
            raise HTTPException(status_code=400, detail="시작일은 종료일보다 늦을 수 없습니다.")
        if end > today:
            raise HTTPException(status_code=400, detail="종료일은 오늘보다 늦을 수 없습니다.")
        if (end - start).days + 1 > 730:
            raise HTTPException(status_code=400, detail="최대 730일까지 조회할 수 있습니다.")
        return start.isoformat(), end.isoformat()
    return (today - timedelta(days=days - 1)).isoformat(), today.isoformat()


@router.get("/growth/control", dependencies=[Depends(require_admin)])
def growth_control_overview(
    days: int = Query(30, ge=1, le=730),
    start_date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
):
    """방문자 100배 성장 관제실: verified daily ledger, drivers, automation, trust, insights."""
    from app.services import growth_control
    start, end = _growth_range(days, start_date, end_date)
    return growth_control.cached_overview(start, end)


class GrowthGoalPayload(BaseModel):
    baseline: float
    method: str
    baseline_from: str | None = None
    baseline_to: str | None = None
    target_multiplier: int = 100
    target_date: str | None = None
    note: str | None = None
    checkpoints: list[dict] | None = None   # [{"multiplier": 20, "date": "2026-11-30"}]


@router.post("/growth/goal", dependencies=[Depends(require_admin)])
def growth_goal_version(payload: GrowthGoalPayload):
    """Append a goal version (the previous ones stay as history)."""
    from app.services import growth_control
    if not 0 < payload.baseline < 10_000_000:
        raise HTTPException(status_code=400, detail="기준선은 0보다 커야 합니다.")
    if not 2 <= payload.target_multiplier <= 10_000:
        raise HTTPException(status_code=400, detail="목표 배수가 올바르지 않습니다.")
    for value in (payload.baseline_from, payload.baseline_to, payload.target_date):
        if value is not None and not _is_day(value):
            raise HTTPException(status_code=400, detail="날짜 형식은 YYYY-MM-DD 입니다.")
    checkpoints = []
    for cp in (payload.checkpoints or [])[:6]:
        try:
            mult, day = float(cp.get("multiplier")), str(cp.get("date"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="중간 목표 형식이 올바르지 않습니다.")
        if not (1 < mult <= 10_000 and _is_day(day)):
            raise HTTPException(status_code=400, detail="중간 목표 형식이 올바르지 않습니다.")
        checkpoints.append((mult, day))
    goal = growth_control.add_goal_version(
        payload.baseline, payload.method[:40], payload.baseline_from, payload.baseline_to,
        payload.target_multiplier, payload.target_date, (payload.note or "")[:300] or None, checkpoints)
    growth_control.invalidate()
    return goal


class GrowthActionPayload(BaseModel):
    day: str
    category: str
    title: str
    detail: str | None = None
    focus_channel: str | None = None
    focus_path: str | None = None


@router.post("/growth/actions", dependencies=[Depends(require_admin)])
def growth_action(payload: GrowthActionPayload):
    """Append an action note (조치·실험 기록); its before/after impact is computed on read."""
    from app.services import growth_control
    if not _is_day(payload.day):
        raise HTTPException(status_code=400, detail="날짜 형식은 YYYY-MM-DD 입니다.")
    if payload.category not in growth_control.ACTION_CATEGORIES:
        raise HTTPException(status_code=400, detail="분류가 올바르지 않습니다.")
    title = payload.title.strip()
    if not 1 <= len(title) <= 120:
        raise HTTPException(status_code=400, detail="제목은 1~120자입니다.")
    channel = payload.focus_channel if payload.focus_channel in growth_control.CHANNELS else None
    growth_control.add_action(payload.day, payload.category, title, (payload.detail or "").strip()[:1000] or None,
                              channel, (payload.focus_path or "").strip()[:200] or None)
    growth_control.invalidate()
    return {"ok": True}


class GrowthInsightMarkPayload(BaseModel):
    key: str
    status: str
    title: str | None = None
    note: str | None = None


@router.post("/growth/insights/mark", dependencies=[Depends(require_admin)])
def growth_insight_mark(payload: GrowthInsightMarkPayload):
    """Marks a '지금 할 일' item done, or reopens it (append-only; newest mark wins)."""
    from app.services import growth_control
    key = payload.key.strip()
    if not 3 <= len(key) <= 300 or "|" not in key or payload.status not in ("done", "open"):
        raise HTTPException(status_code=400, detail="항목 키 또는 상태가 올바르지 않습니다.")
    growth_control.mark_insight(key, payload.status, payload.title, (payload.note or "").strip() or None)
    return {"ok": True}


def _is_day(value: str) -> bool:
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except ValueError:
        return False


@router.get("/stocks/top", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def stocks_top(limit: int = Query(10, ge=1, le=500)):
    since = (datetime.now(timezone.utc) - _RANKING_WINDOW).isoformat()
    items = stock_search_store.top_searches(since, limit)
    return {"items": items}


@router.get("/bubbles/stats", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def bubbles_stats():
    since = (datetime.now(timezone.utc) - _RANKING_WINDOW).isoformat()
    return page_view_store.bubble_stats(since)


# ── the entrance page's own behaviour ──
#
# Kept apart from the page and stock endpoints above on purpose. Those answer
# "where did people go" and "what did they look up"; these answer "what did
# people DO once they were on the front page", which is a different question
# with different units — objects touched rather than paths visited, and seconds
# stayed rather than arrivals counted. Mixing them would make both harder to
# read and would put dwell seconds into counts that mean views.


@router.get("/hub/summary", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def hub_summary(range: str = Query("24h", pattern="^(1h|3h|6h|12h|24h|3d|7d|30d)$")):
    """The tiles: how many sessions, how long they stayed, how much they touched.

    `avg_seconds` and `median_seconds` are both returned because they disagree
    here and the disagreement matters — a few visitors leave the orbit running
    and pull the mean well above a typical stay."""
    delta, _ = _RANGE_CONFIG[range]
    since = (datetime.now(timezone.utc) - delta).isoformat()
    totals = hub_event_store.action_totals(since)
    dwell = hub_event_store.dwell_stats(since)
    sessions = hub_event_store.session_count(since)
    clicks = totals.get("object_click", 0)
    return {
        "range": range,
        "sessions": sessions,
        "totals": totals,
        "dwell": dwell,
        # Touches per session. The single number that says whether the page is
        # something people use or something they look at once and leave.
        "clicks_per_session": (clicks / sessions) if sessions else 0.0,
        # Of the sessions that reached the page, how many turned the music on.
        "bgm_sessions": totals.get("bgm", 0),
    }


@router.get("/hub/trend", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def hub_trend(range: str = Query("24h", pattern="^(1h|3h|6h|12h|24h|3d|7d|30d)$")):
    """Entrance-page events per action per bucket — the same ranges and the same
    KST bucketing the page trend uses, so one set of range buttons drives both."""
    delta, granularity = _RANGE_CONFIG[range]
    since = datetime.now(timezone.utc) - delta
    return {"range": range, "points": hub_event_store.counts_by_bucket(since.isoformat(), granularity)}


@router.get("/hub/objects/top", dependencies=[Depends(require_admin)])
@ttl_cache(285)
def hub_objects_top(
    limit: int = Query(200, ge=1, le=500),
    action: str | None = Query(None, pattern="^(object_click|control|bgm|focus|exit)$"),
):
    """The 메인 반응 순위. Fixed 7-day window like the other two rankings, so
    flipping the chart's range never reshuffles a ranking underneath it.

    `action` narrows it to one kind of interaction; left off, every object the
    page can report is ranked together."""
    since = (datetime.now(timezone.utc) - _RANKING_WINDOW).isoformat()
    return {"items": hub_event_store.top_objects(since, limit, action)}


@router.get("/hub/session/{session_id}", dependencies=[Depends(require_admin)])
def hub_session(session_id: str, limit: int = Query(200, ge=1, le=500)):
    """One visitor's trail through the page, oldest first — what the live log's
    session row expands into."""
    return {"session_id": session_id, "events": hub_event_store.session_detail(session_id, limit)}


@router.get("/live/tail", dependencies=[Depends(require_admin)])
def live_tail(limit: int = Query(100, ge=1, le=500)):
    return {"events": activity_log.recent_events(limit)}


@router.get("/live/sessions", dependencies=[Depends(require_admin)])
def live_sessions():
    return {"sessions": activity_log.active_sessions()}


@router.get("/prediction/status", dependencies=[Depends(require_admin)])
def prediction_status():
    """Batch health for the admin panel: what's running, each region's last outcome,
    and the DB-derived per-market snapshot."""
    return prediction_batch.get_status()


@router.get("/notify/kakao/visitors/status", dependencies=[Depends(require_admin)])
def kakao_notify_visitors_status():
    """'사이트 방문자 현황' card: whether the Kakao integration has a stored token yet,
    and how the last send (by any of the three triggers — cron, in-process fallback,
    or this panel's own button) went. `last_run` is None only if the process hasn't
    run it even once since it last restarted. `token` carries the stored token's two
    expiry timestamps (no token material) so a refresh token nearing its ~2-month end
    is visible here before it takes the notifications down."""
    return {
        "configured": kakao_notify.is_configured(),
        "last_run": kakao_notify.get_last_visitor_run(),
        "token": kakao_notify.describe_token(),
    }


@router.post("/notify/kakao/visitors/run", dependencies=[Depends(require_admin)])
def kakao_notify_visitors_run():
    """Manual send from the '사이트 방문자 현황' card's '지금 발송' button. Always
    force=True — a deliberate click should always actually send, bypassing the
    _MIN_INTERVAL guard that only exists to stop the hourly cron and the in-process
    fallback from double-sending within the same hour. Runs inline (unlike the
    prediction batch's background+poll dance) because a Kakao send takes a couple
    seconds, not minutes."""
    return kakao_notify.run_visitor_stats(force=True, triggered_by="admin")


@router.get("/notify/kakao/prediction/status", dependencies=[Depends(require_admin)])
def kakao_notify_prediction_status():
    """'AI 예측 배치 실행결과' card: per-region (KR/US) last-send outcome. A region is
    absent from `last_runs` if no send (scheduled or manual) has completed for it
    since this process last restarted. `token` is the same expiry view as the visitor
    card's — one integration, one token."""
    return {
        "configured": kakao_notify.is_configured(),
        "last_runs": kakao_notify.get_last_prediction_runs(),
        "token": kakao_notify.describe_token(),
    }


@router.post("/notify/kakao/prediction/run", dependencies=[Depends(require_admin)])
def kakao_notify_prediction_run(region: str = Query(..., pattern=r"^(KR|US)$")):
    """Manual send from the '지금 발송' button in the same card, for one region.
    Describes that region's last batch outcome rather than re-running the batch — this
    button resends the notification for whatever already happened.

    Goes through prediction_batch.last_run_or_snapshot rather than reading
    get_status()['last_runs'] directly: that dict only remembers runs *this process*
    performed, so after any restart (every deploy, and each region only runs about once
    a day) it is empty and this button answered 404 for both regions even though the
    batch results were sitting in the database. The 404 now means what it says — no
    stored rows for the region at all."""
    summary = prediction_batch.last_run_or_snapshot(region)
    if summary is None:
        raise HTTPException(
            status_code=404,
            detail=f"{region} 배치 실행 이력이 없습니다. 배치를 먼저 실행해 주세요.",
        )
    return kakao_notify.send_prediction_result(region, summary, triggered_by="admin")


@router.get("/mail/status", dependencies=[Depends(require_admin)])
def mail_status():
    """'예측 메일 발송' card: one row per subscribed account, plus today's send count.

    Addresses arrive masked and stay masked — the panel keys its rows on the mask and
    sends it back to trigger a send, so the clear address never reaches the browser at
    all. See mail_subscription_store.mask.
    """
    summary = mail_subscription_store.today_summary()
    # Which accounts carry their own Resend key, keyed by the same opaque handle the
    # rows use. Masked — the panel shows that a key exists and which one, never a
    # usable value.
    keys = {
        mail_subscription_store.account_id(addr): masked
        for addr, masked in mail_config_store.account_keys_masked().items()
    }
    accounts = [
        {
            **target,
            **summary.get(target["id"], {"sent_today": 0, "last_sent_at": None}),
            "resend_key": keys.get(target["id"]),
        }
        for target in mail_subscription_store.list_targets()
    ]
    return {
        "configured": prediction_mail.is_configured(),
        # Which transport is live — "resend" or "smtp". The two fail in different ways
        # and this is the only screen that can say which one is in play.
        "backend": prediction_mail.backend_name(),
        # Whether SMTP is standing behind the API transport. It matters to whoever
        # reads this screen because it decides what happens to a second subscriber:
        # an unverified Resend sender reaches only the Resend account's own address,
        # and with this false every other account's mail simply fails.
        "smtp_fallback": (
            prediction_mail.backend_name() == "resend" and prediction_mail.smtp_configured()
        ),
        # Presence-only view of the mail settings this process can see. Returned
        # always, not just on failure, so the panel can explain "발송 설정 필요"
        # instead of only stating it. Never carries a value.
        "diagnosis": prediction_mail.config_diagnosis(),
        "accounts": accounts,
        "today": mail_subscription_store.seoul_today(),
    }


class MailAccountKeyPayload(BaseModel):
    # MailAccount.id — the opaque handle, so the browser never has to hold the address.
    account: str
    # Empty clears it and the account falls back to the shared key.
    value: str = ""


@router.put("/mail/account-key", dependencies=[Depends(require_admin)])
def mail_account_key(payload: MailAccountKeyPayload):
    """Registers one subscriber's own Resend key.

    Necessary because an unverified Resend sender reaches only the address its own
    account was registered with: with one shared key, whichever subscriber does not own
    that account is refused. A key per recipient is the only arrangement short of
    domain verification that delivers to all of them.
    """
    target = next(
        (
            addr
            for addr in mail_subscription_store.resolve_targets(active_only=False)
            if mail_subscription_store.account_id(addr) == payload.account.strip().lower()
        ),
        None,
    )
    if target is None:
        raise HTTPException(status_code=404, detail="해당 계정을 찾을 수 없습니다.")
    result = mail_config_store.set_account_key(target, payload.value)
    return {**result, "account": payload.account}


class MailConfigPayload(BaseModel):
    name: str
    # Empty means "stop overriding this setting" — the row is deleted and the
    # environment takes over again. See mail_config_store.set_value.
    value: str = ""


@router.get("/mail/config", dependencies=[Depends(require_admin)])
def mail_config():
    """The mail settings and where each one comes from.

    Secrets come back masked (`re_…cR6`), which is enough to confirm *which* key is in
    play without the panel ever holding a usable one. There is deliberately no endpoint
    that reads a secret back in the clear: a value typed in here is write-only from the
    browser's point of view, and an operator who has lost the key reissues it at the
    provider rather than reading it out of this app.
    """
    return {
        "settings": mail_config_store.describe(),
        "backend": prediction_mail.backend_name(),
        "smtp_fallback": (
            prediction_mail.backend_name() == "resend" and prediction_mail.smtp_configured()
        ),
    }


@router.put("/mail/config", dependencies=[Depends(require_admin)])
def mail_config_set(payload: MailConfigPayload):
    """Writes one setting to the table, taking effect on the next send.

    One at a time rather than a whole-form PUT: a form submit carrying every field
    would have to send back the masked secrets it was given, and the first operator to
    save after only editing the sender would overwrite the Resend key with `re_…cR6`.
    """
    try:
        result = mail_config_store.set_value(payload.name, payload.value)
    except mail_config_store.UnknownSetting as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    # No audit entry here on purpose: activity_log is the visitor tail, keyed by
    # session and path, and an admin config change is neither. mail_config_store
    # already logs the setting name (never the value) at info level, which is where an
    # operator looking for "when did this key change" will find it.
    return {**result, "settings": mail_config_store.describe()}


@router.get("/mail/history", dependencies=[Depends(require_admin)])
def mail_history(limit: int = Query(60, ge=1, le=300)):
    """발송이력, newest first. Failed attempts are included on purpose — an empty list
    and a list of failures mean very different things to whoever is debugging why a
    mail never arrived."""
    return {"items": mail_subscription_store.recent_sends(limit=limit)}


@router.post("/mail/send", dependencies=[Depends(require_admin)])
def mail_send(
    account: str | None = Query(None, description="계정 id (mail/status의 accounts[].id). 생략 시 전체"),
    date: str | None = Query(None, pattern=r"^\d{8}$"),
):
    """The 수기 발송 button.

    Manual by definition, so it bypasses the once-a-day cap the scheduled batch
    observes — an operator pressing this a second time means it. Runs inline rather
    than in the background: a handful of mails is a few seconds, and the panel's whole
    value is showing what actually happened rather than 'accepted'.
    """
    if not prediction_mail.is_configured():
        raise HTTPException(
            status_code=503,
            detail="메일 발송이 설정되지 않았습니다. PREDICTION_MAIL_USER / PREDICTION_MAIL_PASSWORD 를 등록해 주세요.",
        )
    return prediction_mail.send_subscriptions(
        predict_date=date, manual=True, only_account=account
    )


@router.post("/prediction/run", dependencies=[Depends(require_admin)])
def prediction_run(background: BackgroundTasks, region: str = Query(..., pattern=r"^(KR|US)$")):
    """Admin-triggered manual re-run. Authenticated by the admin session, NOT the
    PREDICTION_BATCH_TOKEN cron secret — so the dashboard can trigger a batch without
    that secret ever reaching the browser.

    Always force=True (a manual re-run means 'regenerate this session', deleting and
    recreating the day's rows — see prediction_batch/prediction_store). Runs in the
    background because a full region takes minutes; the panel polls /prediction/status
    to watch it. Refuses if that region is already in flight so a double-click can't
    stack two runs.
    """
    if prediction_batch.is_running(region):
        raise HTTPException(status_code=409, detail=f"{region} 배치가 이미 실행 중입니다.")
    background.add_task(prediction_batch.run_batch, region, True, "admin")
    return {"region": region, "status": "accepted"}


@router.get("/dram-price/status", dependencies=[Depends(require_admin)])
def dram_price_status():
    """DRAM 현물가격 배치 health for the admin panel: in-flight state, this process's
    last outcome, and the DB-derived latest stored date/item count (restart-proof)."""
    return dram_price.get_status()


@router.post("/dram-price/run", dependencies=[Depends(require_admin)])
def dram_price_run(background: BackgroundTasks):
    """Admin-triggered manual re-run. Authenticated by the admin session, NOT the
    DRAM_PRICE_REFRESH_TOKEN cron secret — so the dashboard can trigger a batch without
    that secret ever reaching the browser. Runs in the background (a scrape+DB write
    takes a couple seconds, not minutes, but the shape mirrors /prediction/run so the
    panel's polling logic is identical); refuses if a run is already in flight."""
    if dram_price.is_running():
        raise HTTPException(status_code=409, detail="DRAM 현물가격 배치가 이미 실행 중입니다.")
    background.add_task(dram_price.run_batch, "admin")
    return {"status": "accepted"}


@router.get("/notify/kakao/dram-price/status", dependencies=[Depends(require_admin)])
def kakao_notify_dram_price_status():
    """'D램 현물가격 배치 실행결과' card: last-send outcome, regardless of which
    trigger (the ~10분 지연 auto-send after a batch run, or this panel's own button)
    produced it. `token` is the same expiry view the other Kakao cards use."""
    return {
        "configured": kakao_notify.is_configured(),
        "last_run": kakao_notify.get_last_dram_run(),
        "token": kakao_notify.describe_token(),
    }


@router.post("/notify/kakao/dram-price/run", dependencies=[Depends(require_admin)])
def kakao_notify_dram_price_run():
    """Manual send from the '지금 발송' button in the same card. Resends the last
    recorded batch outcome rather than re-running the batch."""
    summary = dram_price.get_status()["last_run"]
    if summary is None:
        raise HTTPException(
            status_code=404, detail="DRAM 현물가격 배치 실행 이력이 없습니다. 배치를 먼저 실행해 주세요."
        )
    return kakao_notify.send_dram_result(summary, triggered_by="admin")


@router.delete("/prediction", dependencies=[Depends(require_admin)])
def prediction_delete(
    predict_date: str = Query(..., pattern=r"^\d{8}$"),
    market: str = Query(..., pattern=r"^(KOSPI|KOSDAQ|NASDAQ)$"),
):
    """Takes down one (예측일자, 시장) slice with no replacement — for a day already
    known to be wrong (bad upstream data, a bug since fixed) that shouldn't keep
    showing on the page while nobody has decided yet whether/when to regenerate it.
    Deliberately separate from `/prediction/run`, which always deletes *and*
    regenerates in the same call — sometimes the right next step is just "make the bad
    rows go away" without also kicking off a multi-minute rerun in the same breath.
    """
    deleted = prediction_store.delete_predictions_by_predict_date(predict_date, market)
    return {"predict_date": predict_date, "market": market, "deleted": deleted}


@router.get("/ops/timeline", dependencies=[Depends(require_admin)])
def ops_timeline(day: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$")):
    """운영·배치 timetable: every scheduled job of one KST day, by service, with what happened."""
    import datetime as _dt
    from app.services import ops_timeline as timeline
    return timeline.build(_dt.date.fromisoformat(day) if day else None)


@router.get("/tistory/status", dependencies=[Depends(require_admin)])
def tistory_status(day: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$")):
    import datetime as _dt
    from app.services import tistory_editorial

    try:
        selected = _dt.date.fromisoformat(day) if day else None
    except ValueError as exc:
        raise HTTPException(422, "유효한 날짜를 입력해 주세요.") from exc
    return tistory_editorial.status(selected)


@router.get("/tistory/draft/{draft_key}", dependencies=[Depends(require_admin)])
def tistory_draft(draft_key: str):
    from app.services import tistory_editorial

    draft = tistory_editorial.get_draft(draft_key)
    if draft is None:
        raise HTTPException(404, "준비된 티스토리 원고가 없습니다.")
    return draft


@router.get("/naver-blog/status", dependencies=[Depends(require_admin)])
def naver_blog_status():
    """Is the blog auto-publisher actually able to run right now?

    Exists because the alternative was finding out at 16:20. Everything this feature
    needs — the derived encryption key, the seeded cookies, the ledger — lives on the
    server side, and until now nothing exposed whether the deployed instance could
    decrypt the session it was expected to publish with. A silent "not_configured" looks
    identical to "the batch has not run yet".

    Reports the session's shape, never its contents: no cookie value is returned.
    """
    session = naver_session_store.get()
    recent = naver_publish_store.recent(20)
    return {
        "configured": naver_publisher.is_configured(),
        "key_source": naver_session_store.key_source(),
        # If a session row exists but "session" below is null while these two differ,
        # the login is fine and the key is not: this instance's TURSO_AUTH_TOKEN is not
        # the one the session was sealed with. That is the failure the fingerprint
        # exists to make visible, because decryption failing looks the same as never
        # having logged in.
        "key_fingerprint": naver_session_store.key_fingerprint(),
        "stored_key_fingerprint": naver_session_store.stored_key_fingerprint(),
        "charts_enabled": naver_publisher.CHARTS_ENABLED,
        "publish_delay_seconds": naver_publisher.PUBLISH_DELAY_SECONDS,
        "session": None
        if not session
        else {
            "blog_id": session["blog_id"],
            "cookie_count": len(session["cookies"]),
            "cookie_names": sorted(
                c.get("name", "") for c in session["cookies"] if str(c.get("name", "")).startswith("NID")
            ),
            "seeded_at": session["seeded_at"],
            "refreshed_at": session["refreshed_at"],
            "last_ok_at": session["last_ok_at"],
        },
        "last_run": naver_publisher.get_last_run(),
        "recent_posts": recent,
    }



@router.get("/naver-blog/social", dependencies=[Depends(require_admin)])
def naver_blog_social(days: int = Query(7, ge=1, le=30)):
    """Naver blog twins of the SNS editions: recent posts, attempts, performance and what
    the tuning loop has learned. Read-only; publishing happens on the owner's PC."""
    import datetime as _dt
    from collections import defaultdict
    from zoneinfo import ZoneInfo
    from app.services import naver_social_content, naver_social_perf, naver_social_store, naver_social_tuning

    kst = ZoneInfo("Asia/Seoul")
    today = _dt.datetime.now(kst).date()
    since = (today - _dt.timedelta(days=days)).isoformat()
    posts = [p for p in naver_social_store.recent(200) if p["day"] >= since]
    perf = defaultdict(list)
    for row in naver_social_store.perf_since(since):
        perf[row["post_key"]].append(row)
    for post in posts:
        rows = perf.get(post["post_key"], [])
        post["visits"] = max((r.get("visits") or 0) for r in rows) if rows else None
        post["search_rank"] = min((r["search_rank"] for r in rows if r.get("search_rank")), default=None)
        post["likes"] = max((r.get("likes") or 0) for r in rows) if rows else None
        post["kind"] = naver_social_content.EDITIONS.get(post["edition"], ("",) * 6)[5]
    try:
        inflow = naver_social_perf.blog_inflow_by_day((today - _dt.timedelta(days=max(days, 14))).isoformat())
    except Exception:
        inflow = []
    try:
        live = naver_social_perf.campaign_visits((today - _dt.timedelta(days=days)).isoformat())
    except Exception:
        live = {}
    for post in posts:
        if post.get("campaign") in live:
            post["visits_live"] = live[post["campaign"]]["visits"]
    arms = {kind: naver_social_tuning.arm_stats(kind) for kind in ("hot", "heatmap", "world", "movers")}
    return {
        "worker": naver_social_store.worker_status(),
        "posts": posts,
        "runs": naver_social_store.runs_for_days([(today - _dt.timedelta(days=i)).isoformat() for i in range(2)], 60),
        "inflow": inflow,
        "baseline_sessions_per_day": 0.37,  # 2026-10-27 ~ 11-26, before this feature
        "target_sessions_per_day": 37,
        "arms": arms,
        "categories": naver_social_content.CATEGORY_NAMES,
    }


# ── system health + keeping the dashboard's aggregates warm ────────────────────


@router.get("/health", dependencies=[Depends(require_admin)])
def health():
    """The server itself: recent warnings and errors, store load, a timed database
    round trip, background threads, memory, uptime and the 부동산 collectors."""
    from app.services import system_health

    return system_health.snapshot()


@router.get("/db/reads", dependencies=[Depends(require_admin)])
def db_reads(limit: int = Query(40, ge=1, le=400)):
    """Turso rows_read (the billed quantity) per statement since this process started."""
    from app.services import turso

    return turso.read_stats(limit)


_warm_started = False
WARM_WHILE_ADMIN_IDLE_SECONDS = 15 * 60


def start_warmer() -> None:
    """Computes the dashboard's aggregates in the background — once shortly after
    startup and then every few minutes — so an admin opening the page is answered from
    a value already computed (admin_query_cache serves it while it refreshes)."""
    global _warm_started
    if _warm_started:
        return
    _warm_started = True
    import logging
    import threading
    import time

    log = logging.getLogger(__name__)

    def warm_once() -> None:
        from app.services import growth_control
        growth_control.start_rollup_worker()
        jobs = [
            # The batch first: every closed day the day-scale trend ranges read.
            # Idempotent, and a no-op once the month is rolled up.
            page_view_store.ensure_trend_rollups,
            lambda: traffic_devices(30),
            summary,
            lambda: pages_trend("3h"),
            lambda: pages_visitor_trend("3h"),
            lambda: hub_trend("3h"),
            lambda: hub_summary("3h"),
            lambda: pages_trend("24h"),
            lambda: pages_visitor_trend("24h"),
            # Every range the chart's buttons offer, so the first press of 3일/7일/30일
            # is answered from the cache rather than waiting on the database.
            *[
                job
                for r in ("3d", "7d", "30d")
                for job in (
                    lambda r=r: pages_trend(r),
                    lambda r=r: pages_visitor_trend(r),
                    lambda r=r: hub_trend(r),
                    lambda r=r: hub_summary(r),
                )
            ],
            lambda: pages_top(200),
            lambda: stocks_top(500),
            lambda: hub_objects_top(300, None),
            bubbles_stats,
        ]
        for job in jobs:
            try:
                job()
            except Exception as exc:  # noqa: BLE001
                log.warning("admin warm: %s", exc)
            time.sleep(1)

    def loop() -> None:
        # Only while someone is using the dashboard. Every job here scans days of
        # page_views / hub_events, and Turso bills each scanned row: warming them every
        # few minutes around the clock read far more than the dashboard itself ever did.
        # After an idle stretch the first panels are answered from the last (stale)
        # values while admin_query_cache refreshes them, so nothing waits.
        time.sleep(90)  # after the site's own startup work
        last = -1e9
        while True:
            if admin_auth.admin_recently_active(WARM_WHILE_ADMIN_IDLE_SECONDS) and time.monotonic() - last >= 240:
                last = time.monotonic()
                warm_once()
            time.sleep(30)

    threading.Thread(target=loop, name="admin-warmer", daemon=True).start()
