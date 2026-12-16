import hashlib
import json
import logging
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.staticfiles import NotModifiedResponse

from app.services import asset_cdn, crawler_guard
from app.services.libsql_gate import StoreUnavailable
from app.services.turso import TursoError
from app.routers import discovery
from app.routers import community
from app.routers import hot_issues as hot_issues_router
from app.routers import movers as movers_router
from app.routers import editorial as editorial_router
from app.services import editorial as editorial_service

from app.data.global_discussion_fetcher import warm_nasdaq_symbols
from app.data.universe import get_top_market_cap, get_top_market_cap_all, warm_english_names
from app.data.us_universe import warm_us_korean_names
from app.routers import (
    activity,
    treasuries,
    admin,
    admin_comments,
    support_analytics,
    support_payments,
    social_learning,
    system_atlas,
    admin_db,
    battle,
    etf,
    fight,
    geo,
    global_dashboard,
    world_markets,
    global_top100,
    investor,
    market_map,
    asset_prices,
    market_brief,
    monitor,
    notify,
    prediction,
    realestate,
    search,
    stock,
    support,
    translate,
    us_stock,
    visitors,
)
from app.services import (
    api_pulse,
    system_telemetry,
    dram_price,
    global_top100_rank_store,
    hub_event_store,
    kakao_notify,
    notify_stats_store,
    page_view_store,
    prediction_batch,
    market_brief as market_brief_service,
    market_brief_og,
    naver_publisher,
    stock_search_store,
)
from app.services import global_top100 as global_top100_service
from app.services.investor_summary import get_investor_summary, get_weekly_foreign_top
from app.services.seo_content import CATALOG_ROOT, CATALOG_ROUTE
from app.services.seo import (
    build_etf_sitemap,
    build_pages_sitemap,
    build_rss,
    build_sitemap_index,
    build_stocks_sitemap,
    build_us_sitemap,
    dated_market_brief,
    is_public_spa_path,
    is_unknown_kr_code,
    is_unknown_us_code,
    legacy_redirect,
    render_spa_shell,
    stock_catalog_page,
    unavailable_page,
)
from app.services.market_map import get_kosdaq_map, get_kospi_map
from app.services.stock_board import warm_boards
from app.services.us_market_map import get_nasdaq100_map, get_sp500_map

app = FastAPI(title="KOSPI 종목 예측")
system_telemetry.install()


# The public domain is reverse-proxied to this Render origin. Redirecting an
# origin Host back to the public URL feeds that proxy into itself, while the
# direct health check still looks healthy. Serve origin requests here; public
# URL canonicalisation remains in the SEO tags and at the public edge.

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.exception_handler(TursoError)
async def _database_unreachable_handler(request: Request, exc: TursoError) -> JSONResponse:
    # A query on the shared database that timed out even after its retry (turso.py).
    # It used to escape as "Exception in ASGI application" and a 500 with a traceback
    # per occurrence; it is one warning naming the route, and a 503 the pages already
    # treat as "no data right now".
    logging.getLogger("app.database").warning("database unreachable on %s %s: %s", request.method, request.url.path, str(exc)[:160])
    return JSONResponse(status_code=503, content={"detail": "데이터베이스가 잠시 응답하지 않습니다. 잠시 후 다시 시도해 주세요."})


@app.exception_handler(StoreUnavailable)
async def _store_unavailable_handler(request: Request, exc: StoreUnavailable) -> JSONResponse:
    # No router actually caught this anywhere (grepped: zero call sites), so a gated
    # store's own breaker doing exactly what it is documented to do - short-circuit
    # while its DB is in trouble - was surfacing as an unhandled 500 on every route
    # that touches that store, instead of the clean "no data right now" the gate module
    # promises its callers. One handler here covers every store, not just the one that
    # happened to trip first.
    return JSONResponse(status_code=503, content={"detail": str(exc)})


# Validate the uncompressed representation so gzip's per-response timestamp cannot
# invalidate an otherwise identical JSON response.
from app.services.http_cache import validate_public_json
from app.services.response_bandwidth import ResponseBandwidthMiddleware
app.add_middleware(support.SupportBodyLimit)
app.middleware("http")(validate_public_json)

# The monitor's own polling, which must not be recorded — it fires once a second per
# open viewer, and feeding that back into the buffer it is reading would drown the real
# traffic in the act of watching for it.
_PULSE_EXCLUDED_PREFIX = ("/api/admin/monitor", "/api/admin/atlas")


@app.middleware("http")
async def _record_api_pulse(request: Request, call_next):
    """Times every API request into services/api_pulse, the live signal behind the admin
    monitor's neuron view.

    Kept to an append onto a bounded deque so it costs the request essentially nothing,
    and wrapped so that a failure in the recording can never affect the response — an
    observability side-channel that can break the thing it observes is worse than no
    side-channel. The route *template* is read from the matched route rather than the
    raw path, so `/api/stock/005930/quote` and every other code report as one endpoint.
    """
    path = request.url.path
    if not path.startswith("/api") or path.startswith(_PULSE_EXCLUDED_PREFIX):
        return await call_next(request)

    started = time.perf_counter()
    observation_token = system_telemetry.begin_request(request.scope)
    try:
        response = await call_next(request)
    except Exception:
        route = request.scope.get("route")
        try:
            api_pulse.record(route=getattr(route, "path", path), method=request.method,
                             status=500, duration_ms=(time.perf_counter() - started) * 1000,
                             trace_id=system_telemetry.request_id())
        except Exception:
            pass
        system_telemetry.end_request(observation_token)
        raise
    try:
        route = request.scope.get("route")
        api_pulse.record(
            route=getattr(route, "path", path),
            method=request.method,
            status=response.status_code,
            duration_ms=(time.perf_counter() - started) * 1000,
            trace_id=system_telemetry.request_id(),
        )
    except Exception:  # noqa: BLE001 - never let monitoring break the response
        pass
    finally:
        system_telemetry.end_request(observation_token)
    return response

from app.routers import public_markets
app.include_router(public_markets.router)
app.include_router(search.router, prefix="/api")
app.include_router(editorial_router.router, prefix="/api/editorial")
app.include_router(discovery.router, prefix="/api/discovery")
app.include_router(community.router, prefix="/api/community")


@app.on_event("startup")
def _meter_outbound_bytes() -> None:
    # Render bills service-initiated traffic as one total; this names the hosts.
    from app.services import connection_reuse, egress_meter

    # Reuse TCP/TLS connections across the bare requests.get/post calls: their
    # per-call handshakes were most of the bytes Render bills as service-initiated.
    connection_reuse.install()
    egress_meter.install()


@app.on_event("startup")
def _start_editorial_editions():
    editorial_service.start_scheduler()


@app.on_event("shutdown")
def _stop_editorial_editions():
    editorial_service.stop_scheduler()

app.include_router(stock.router, prefix="/api/stock")
app.include_router(us_stock.router, prefix="/api/us-stock")
app.include_router(market_map.router, prefix="/api/market")
from app.routers import my_heatmap as my_heatmap_router
app.include_router(my_heatmap_router.router, prefix="/api/my-heatmap")
app.include_router(asset_prices.router, prefix="/api/market/assets")
app.include_router(market_brief.router, prefix="/api/market-brief")
app.include_router(visitors.router, prefix="/api/visitors")
app.include_router(investor.router, prefix="/api/investor")
app.include_router(battle.router, prefix="/api/battle")
app.include_router(etf.router, prefix="/api/etfs")
app.include_router(fight.router, prefix="/api/fight")
app.include_router(world_markets.router, prefix="/api/world-markets")
app.include_router(global_dashboard.router, prefix="/api/global")
app.include_router(treasuries.router, prefix="/api/global")


@app.on_event("startup")
def initialize_audience_collection():
    from app.services import audience_analytics, audience_live
    audience_analytics.initialize()
    audience_live.initialize()
    # One transient startup DB failure used to disable collection until the next
    # deployment. Retry only additive initialization in a bounded startup worker.
    if audience_analytics.configured() and not (audience_analytics.ready() and audience_live.ready()):
        def retry_audience_startup():
            for delay in (5, 15, 30, 60, 120):
                time.sleep(delay)
                if not audience_analytics.ready():
                    audience_analytics.initialize()
                if not audience_live.ready():
                    audience_live.initialize()
                if audience_analytics.ready() and audience_live.ready():
                    return
        threading.Thread(target=retry_audience_startup, name="audience-startup-retry", daemon=True).start()
app.include_router(prediction.router, prefix="/api/prediction")
app.include_router(translate.router, prefix="/api")
app.include_router(hot_issues_router.router, prefix="/api/hot-issues")
app.include_router(movers_router.router, prefix="/api/movers")
app.include_router(geo.router, prefix="/api")
app.include_router(activity.router, prefix="/api/activity")
from app.routers import audience_diagnostics
app.include_router(audience_diagnostics.router, prefix="/api/activity")
app.include_router(admin.router, prefix="/api/admin")
app.include_router(admin_comments.router, prefix="/api/admin")
app.include_router(support_analytics.router, prefix="/api/admin")
app.include_router(admin_db.router, prefix="/api/admin")
app.include_router(system_atlas.router, prefix="/api/admin")
app.include_router(monitor.router, prefix="/api/admin/monitor")
app.include_router(notify.router, prefix="/api/notify")
app.include_router(global_top100.router, prefix="/api/global-top100")
app.include_router(realestate.router, prefix="/api/realestate")
app.include_router(support.router, prefix="/api/support")
app.include_router(support_payments.router, prefix="/api/support")
app.include_router(social_learning.router, prefix="/api/social/learning")


@app.on_event("startup")
def _keep_recent_warnings() -> None:
    # Warnings and errors from anywhere in the process, for the admin dashboard's
    # 개요 — first, so what the other startup hooks log is caught too.
    from app.services import system_health

    system_health.install()


@app.on_event("startup")
async def _widen_request_threadpool() -> None:
    # Every sync route shares AnyIO's default 40-thread limiter, and only the async
    # health check runs outside it. More headroom keeps pages and market APIs
    # answering while a few slow upstream calls finish under their own timeouts.
    import anyio.to_thread
    anyio.to_thread.current_default_thread_limiter().total_tokens = 100


@app.on_event("startup")
def _warm_admin_dashboard() -> None:
    from app.routers import admin as admin_router
    from app.services import device_analytics

    device_analytics.start_worker()
    admin_router.start_warmer()


@app.on_event("startup")
def _warm_us_listing_directory() -> None:
    # Full US stock/ETF list for search; fetched once so the first search doesn't wait.
    from app.data import kr_etf_directory, us_listing_directory

    threading.Thread(target=us_listing_directory.get_listings, name="us-listings-warm", daemon=True).start()
    threading.Thread(target=kr_etf_directory.get_listings, name="kr-etf-warm", daemon=True).start()


@app.on_event("startup")
def _warm_market_maps() -> None:
    # Pre-fetches both maps' Naver pages on boot so the first visitor after a deploy
    # doesn't pay the cold multi-page scrape (every page's cache starts empty then).
    # The frontend polls each map at three separate `limit` tiers (20 / 50 / full - see
    # tier1Limit/tier2Limit/fullLimit in KospiMapPage.tsx and KosdaqMapPage.tsx), and
    # each tier is cached under its own key (`realtime_quotes:{market}:{limit}`), so all
    # three need warming with the exact same limits - not just the full one, and not an
    # approximation - or the first visitor still pays a cold synchronous fetch for
    # whichever tier they hit first.
    for limit in (20, 50, 500):
        threading.Thread(target=lambda limit=limit: get_kospi_map(limit), daemon=True).start()
    for limit in (20, 50, 200):
        threading.Thread(target=lambda limit=limit: get_kosdaq_map(limit), daemon=True).start()
    # The S&P500/Nasdaq100 maps cache one full-list scrape per market (not per-limit
    # like the KRX maps above), so warming the full limit alone is enough to make
    # every frontend tier (20/50/full) hit a warm cache.
    threading.Thread(target=lambda: get_sp500_map(503), daemon=True).start()
    threading.Thread(target=lambda: get_nasdaq100_map(103), daemon=True).start()
    # The three 100-종목 card boards ride on the snapshots above, but each also needs a
    # year of daily bars per symbol for its sparklines — the one part of a board
    # request that can touch the network. Warmed here so the first visitor after a
    # deploy doesn't pay for 300 history fetches inline. Runs after (not alongside) the
    # roster warms above, since it reads them.
    threading.Thread(target=warm_boards, daemon=True).start()


@app.on_event("startup")
def _warm_investor_summary() -> None:
    threading.Thread(target=get_investor_summary, daemon=True).start()
    threading.Thread(target=get_weekly_foreign_top, daemon=True).start()


@app.on_event("startup")
def _warm_dashboard_default_stock() -> None:
    # The dashboard defaults to Samsung Electronics (005930, see DEFAULT_STOCK_CODE
    # in Dashboard.tsx) whenever it's landed on with no `?code=` in the URL - by far
    # the most common first request. Unlike the map endpoints above, these per-stock
    # routes and /investor/indices aren't warmed anywhere else, so a cold cache after
    # a restart means the first such visitor pays for all these scrapes synchronously
    # (summary/indicators share one history fetch; quote/news/overview/indices are
    # each their own). Calling the router functions directly (rather than duplicating
    # their cache keys here) keeps this in sync with however they cache internally.
    code = "005930"
    for fn, args in (
        (stock.summary, (code,)),
        (stock.indicators, (code, 3)),
        (stock.quote, (code,)),
        (stock.news, (code,)),
        (stock.overview, (code,)),
        (investor.indices, (False,)),
    ):
        threading.Thread(target=lambda fn=fn, args=args: fn(*args), daemon=True).start()


@app.on_event("startup")
def _warm_english_names() -> None:
    # English-name search matching needs ~2,700 names translated up front; kick that
    # off at boot so it's ready well before most real searches, instead of the first
    # search after a cold cache silently falling back to Korean-only matching.
    threading.Thread(target=warm_english_names, daemon=True).start()


@app.on_event("startup")
def _warm_us_korean_names() -> None:
    # Mirrors _warm_english_names for the reverse direction: S&P500/Nasdaq100 names
    # translated to Korean up front so "애플"-style search works without the first
    # such search paying for the translate batch.
    threading.Thread(target=warm_us_korean_names, daemon=True).start()


@app.on_event("startup")
def _warm_nasdaq_symbols() -> None:
    # The /global page's discussion board resolves each ticker's Nasdaq (.O) vs
    # other (.K) Naver suffix against this ~4,000-row listing on every request — a
    # multi-second FinanceDataReader fetch cold, warmed here so the first visitor's
    # discussion-board load after a deploy isn't the one who pays for it.
    threading.Thread(target=warm_nasdaq_symbols, daemon=True).start()


def _admin_retention_loop() -> None:
    while True:
        try:
            # Materialize yesterday before any retention work. Growth-dashboard reads
            # never COUNT historical page_views; they consume these daily aggregates.
            page_view_store.aggregate_closed_days()
        except Exception:
            pass
        try:
            page_cutoff = (datetime.now(timezone.utc) - timedelta(days=page_view_store.RETENTION_DAYS)).isoformat()
            from app.services import device_analytics
            if not device_analytics.retention_safe(page_cutoff):
                raise RuntimeError("Device aggregates pending; retain source logs for the next batch")
            page_view_store.purge_older_than(page_cutoff)
        except Exception:
            # A failed purge just means one more day's worth of rows lingers —
            # not worth taking the process down over; the next run retries it.
            pass
        try:
            search_cutoff = (
                datetime.now(timezone.utc) - timedelta(days=stock_search_store.RETENTION_DAYS)
            ).isoformat()
            stock_search_store.purge_older_than(search_cutoff)
        except Exception:
            pass
        try:
            hub_cutoff = (
                datetime.now(timezone.utc) - timedelta(days=hub_event_store.RETENTION_DAYS)
            ).isoformat()
            hub_event_store.purge_older_than(hub_cutoff)
        except Exception:
            pass
        try:
            notify_cutoff = (
                datetime.now(timezone.utc) - timedelta(days=notify_stats_store.RETENTION_DAYS)
            ).isoformat()
            notify_stats_store.purge_older_than(notify_cutoff)
        except Exception:
            pass
        try:
            top100_cutoff = (
                datetime.now(timezone.utc) - timedelta(days=global_top100_rank_store.RETENTION_DAYS)
            ).strftime("%Y-%m-%d")
            global_top100_rank_store.purge_older_than(top100_cutoff)
        except Exception:
            pass
        time.sleep(24 * 3600)


@app.on_event("startup")
def _start_admin_retention() -> None:
    # Keeps the admin dashboard's backing tables (page views, stock searches)
    # bounded to ~30 days of rows regardless of traffic, instead of growing
    # without limit — neither ever gets queried further back than that anyway
    # (see admin.py's pages_trend / stocks_top).
    threading.Thread(target=_admin_retention_loop, daemon=True).start()


def _seconds_until_next_hour() -> float:
    now = datetime.now(timezone.utc)
    next_hour = (now + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
    return (next_hour - now).total_seconds()


def _kakao_notify_loop() -> None:
    # Waits for the next hour boundary before its first run, rather than firing the
    # instant the process comes up. Every deploy/restart empties visitor_tracker's
    # in-memory session set, so an immediate run here would read (and could actually
    # send) "현재 접속자: 0명" even while real visitors are online — it just takes a
    # restart landing right before this loop's tick for the notification to capture
    # that momentary empty state. Waiting for the aligned hour gives the tracker
    # comfortably long — usually most of an hour — to refill from real heartbeats
    # first, the same way the GitHub Actions cron (which runs on its own clock,
    # independent of this process's restarts) naturally does.
    time.sleep(_seconds_until_next_hour())
    while True:
        try:
            kakao_notify.run_visitor_stats(triggered_by="in_process")
        except Exception:
            # A missed hour just means the next tick (or the GitHub Actions cron
            # covering the same job) tries again — not worth taking the process down
            # over a single failed KakaoTalk send.
            pass
        time.sleep(3600)


@app.on_event("startup")
def _start_kakao_notify_scheduler() -> None:
    # Secondary trigger for the hourly KakaoTalk visitor-stats notification, same
    # dual-trigger shape as _start_prediction_scheduler: GitHub Actions cron (see
    # .github/workflows/kakao-notify.yml) is primary, this thread covers the window
    # where Render's free-tier instance is asleep when that cron fires. kakao_notify's
    # own _MIN_INTERVAL guard is what stops both triggers landing in the same hour
    # from sending the admin two messages back to back.
    threading.Thread(target=_kakao_notify_loop, daemon=True).start()


def _seconds_until_kst_hour(target_kst_hour: int) -> float:
    now = datetime.now(timezone.utc)
    kst_now = now + timedelta(hours=9)
    target_kst = kst_now.replace(hour=target_kst_hour, minute=0, second=0, microsecond=0)
    if target_kst <= kst_now:
        target_kst += timedelta(days=1)
    return (target_kst - kst_now).total_seconds()


def _global_top100_refresh_loop() -> None:
    # Secondary trigger for the nightly 글로벌 시가총액 TOP 100 full-snapshot rebuild —
    # same dual-trigger shape as _kakao_notify_loop: GitHub Actions cron (see
    # .github/workflows/global-top100-refresh.yml) is primary, this thread covers the
    # window where Render's free-tier instance is asleep when that cron fires. Steady-
    # state cadence is ~04:00 KST, off-peak for both KR and US markets.
    #
    # Unlike _kakao_notify_loop, this one fires once immediately on startup before
    # settling into that schedule — every deploy/restart empties the in-memory cache
    # the full snapshot lives in, and that rebuild now takes minutes (100 Yahoo calls
    # plus a per-company Wikidata CEO-photo lookup), so starting it the moment the
    # process comes up minimizes the window where get_top100() has nothing to serve
    # yet. force_refresh_full() itself is idempotent (just overwrites today's
    # rank_store row), so an immediate run plus the cron/nightly tick landing close
    # together is harmless, just redundant work.
    # Memory first from the saved copy, so the page has its last good data within a
    # second of startup while the rebuild below takes its minutes.
    try:
        global_top100_service.load_persisted()
    except Exception:
        pass
    # Until one build succeeds, keep trying every ten minutes rather than leaving a
    # process with no saved copy empty until 04:00.
    while True:
        try:
            global_top100_service.force_refresh_full()
            break
        except Exception:
            logging.getLogger(__name__).warning("global_top100: startup build failed; retrying in 10 min", exc_info=True)
            time.sleep(600)
    time.sleep(_seconds_until_kst_hour(4))
    while True:
        try:
            global_top100_service.force_refresh_full()
        except Exception:
            # A missed night just means the page serves yesterday's snapshot (or the
            # GitHub Actions cron covering the same job succeeds instead) until the
            # next tick — not worth taking the process down over.
            pass
        time.sleep(24 * 3600)


def _global_top100_live_warm_loop() -> None:
    # The only writer of the page's live prices: a visitor's request only ever reads
    # them (see services/global_top100.refresh_live for the crumb-then-chart order).
    while True:
        try:
            global_top100_service.refresh_live()
        except Exception:
            pass
        time.sleep(20)


@app.on_event("startup")
def _start_global_top100_schedulers() -> None:
    threading.Thread(target=_global_top100_refresh_loop, daemon=True).start()
    threading.Thread(target=_global_top100_live_warm_loop, daemon=True).start()


@app.on_event("startup")
def _start_prediction_scheduler() -> None:
    # Secondary trigger for the AI 종목예측 batch. GitHub Actions cron is the primary
    # one (it survives restarts and leaves a log), but GitHub disables scheduled
    # workflows after 60 days with no commits — the same caveat keep-alive.yml already
    # carries — so this thread covers the window where cron has gone quiet. Both paths
    # call the same run_batch, which is idempotent per (수집일자, market), so whichever
    # fires first does the work and the other one no-ops.
    threading.Thread(target=prediction_batch.start_scheduler, daemon=True).start()


@app.on_event("startup")
def _start_dram_price_scheduler() -> None:
    # Secondary trigger for the daily D램 현물가격 batch. GitHub Actions cron (see
    # .github/workflows/dram-price-refresh.yml) is primary; this thread (see
    # dram_price.start_scheduler, ~20:00 KST) covers the window where Render's
    # free-tier instance is asleep when that cron fires. Both paths call the same
    # idempotent run_batch, so whichever fires first does the work.
    dram_price.start_scheduler()

@app.on_event("startup")
def _start_realestate_collector() -> None:
    # 부동산 맵의 국토부 실거래가 수집기. No-ops until MOLIT_API_KEY is set; the map
    # endpoint then reports configured=false and the page says what is missing.
    from app.services import realestate_map, realestate_store, realestate_summary

    # With the 부동산 data moved to a database of its own, its first start copies the
    # rows over; the collectors below wait for that before touching the API.
    realestate_store.start_migration()
    realestate_map.start_collector()
    # The region map's country-wide colours take a couple of minutes to summarise;
    # start the page's default period now rather than on the first visitor.
    if realestate_map.is_configured():
        realestate_summary.warm("3m")
        # Every 시·도 map, built ahead and kept fresh, so a large 시·도 opens at once.
        realestate_map.start_map_warmer()


@app.on_event("startup")
def _start_market_brief_scheduler() -> None:
    market_brief_service.start_scheduler()


@app.on_event("startup")
def _start_market_brief_story_writer() -> None:
    # 오늘의 브리핑 마감 기사 (KOSPI·KOSDAQ, 16:20~23:00 KST on trading days).
    from app.services import market_brief_story
    market_brief_story.start_scheduler()


@app.on_event("startup")
def _start_hot_issue_writer() -> None:
    # 오늘의 핫이슈: writes the 07:00 / 13:00 / 22:00 KST editions (hot_issue_writer).
    from app.services import hot_issue_writer
    hot_issue_writer.start_scheduler()


@app.on_event("startup")
def _start_movers_writer() -> None:
    # 급등·급락 이유: 09:20 / 12:30 / 16:00 KST on trading days (movers).
    from app.services import movers
    movers.start_scheduler()


@app.on_event("startup")
def _start_social_publish_trigger() -> None:
    from app.services import social_publish_scheduler
    social_publish_scheduler.start_scheduler()


@app.on_event("startup")
def _start_indexnow() -> None:
    # Bing/Naver instant indexing for new editions and the daily pages (app/services/indexnow.py).
    from app.services import indexnow
    indexnow.start_scheduler()


@app.on_event("startup")
def _start_naver_session_keepalive() -> None:
    # Not a batch — this only walks blog.naver.com every few hours so Naver keeps
    # rotating the stored session cookies. The publish batch itself runs once per
    # weekday off market_brief's chain, and a session touched that rarely from a
    # datacenter IP is a session that expires early. No-ops when NAVER_SESSION_KEY
    # is unset, which is also how the whole feature stays off until it is seeded.
    naver_publisher.start_keepalive_scheduler()
    # Blog twins of the SNS editions + briefs, published from the server (PC is the backup).
    from app.services import naver_social_publisher
    naver_social_publisher.start_server_scheduler()


@app.on_event("startup")
def _start_tistory_editorial() -> None:
    from app.services import tistory_editorial

    tistory_editorial.start_scheduler()


@app.get("/0ea2d0c3462664f25b0c41624bd76ef0.txt", include_in_schema=False)
def indexnow_key():
    # IndexNow ownership proof (app/services/indexnow.py); public by design.
    from app.services import indexnow
    return Response(content=indexnow.KEY, media_type="text/plain")


@app.get("/api/health")
async def health():
    """Is this process alive? Nothing more.

    `async def` on purpose, and it matters more than it looks. A sync path
    operation runs in FastAPI's worker threadpool, which is the same bounded
    pool that serves static files and every other sync endpoint — so when
    enough requests are stuck on a slow dependency, the health check queues
    behind them and times out even though the process is perfectly alive.
    Render reads that as a dead service and restarts it, the restart re-runs
    the startup warmers against the same struggling dependency, and a few
    minutes of upstream trouble becomes a restart loop that 502s the whole
    site. Answering from the event loop instead means this endpoint reports on
    the process, not on the busiest thing the process happens to be doing.

    It must therefore stay free of blocking work — no database, no disk, no
    outbound calls. RENDER_GIT_COMMIT is set by Render at runtime for a
    git-connected service; surfacing it is the one reliable way to answer "is
    my latest push actually live yet" from outside the dashboard.
    """
    return {"status": "ok", "commit": os.environ.get("RENDER_GIT_COMMIT")}


@app.get("/api/health/price-debug")
def price_debug(code: str = "GOOGL"):
    """Temporary: exposes exactly what this running container computes and receives
    for one ticker's price fetch, bypassing every cache. A US ticker's fetch has
    repeatedly come back a session short specifically in production despite the
    identical code returning correctly everywhere else it's been run — this answers
    "what is different about *this* container's environment" directly instead of by
    further guessing. Remove once that's actually understood; it's not something a
    long-lived endpoint should be, even though it only ever reveals public stock
    prices.
    """
    from app.data import price_fetcher

    now_utc = datetime.now(timezone.utc)
    end = now_utc.date() + timedelta(days=1)
    start = end - timedelta(days=int(2 * 365.25) + 10)

    def _try(host: str) -> dict:
        import requests

        start_ts = int(datetime(start.year, start.month, start.day, tzinfo=timezone.utc).timestamp())
        end_ts = int(datetime(end.year, end.month, end.day, tzinfo=timezone.utc).timestamp()) + 86400
        url = (
            f"https://{host}/v8/finance/chart/{code}"
            f"?period1={start_ts}&period2={end_ts}&interval=1d&includeAdjustedClose=true"
        )
        try:
            resp = requests.get(url, headers={"user-agent": "Mozilla/5.0 AppleWebKit/537.36"}, timeout=20)
            resp.raise_for_status()
            result = resp.json()["chart"]["result"][0]
            timestamps = result["timestamp"]
            closes = result["indicators"]["quote"][0]["close"]
            sample = [
                {"date": datetime.fromtimestamp(t, tz=timezone.utc).date().isoformat(), "close": c}
                for t, c in zip(timestamps[-5:], closes[-5:])
            ]
            # meta carries Yahoo's own top-line "what is the current/previous price"
            # fields, computed on a different path than the per-day quote array — worth
            # seeing whether it agrees with the array when the array's tail is null.
            meta = {
                k: result.get("meta", {}).get(k)
                for k in (
                    "regularMarketPrice",
                    "regularMarketTime",
                    "chartPreviousClose",
                    "previousClose",
                    "regularMarketDayHigh",
                    "regularMarketDayLow",
                )
            }
            return {"sample_tail": sample, "meta": meta, "error": None}
        except Exception as exc:  # noqa: BLE001 - this is a diagnostic, report don't hide
            return {"sample_tail": [], "meta": None, "error": f"{type(exc).__name__}: {exc}"}

    # Both Yahoo chart hosts, side by side — checking whether one host's response
    # disagrees with the other's is exactly what tells us if this is a single
    # backend/cache node behind one host lagging, versus something true of Yahoo's
    # data for this ticker across the board.
    return {
        "now_utc": now_utc.isoformat(),
        "computed_start": start.isoformat(),
        "computed_end": end.isoformat(),
        "code": code,
        "query2": _try("query2.finance.yahoo.com"),
        "query1": _try("query1.finance.yahoo.com"),
    }


# Populated by the Docker build (frontend build output copied here). Absent during
# local backend-only dev, where the Vite dev server serves the frontend instead.
STATIC_DIR = Path(__file__).resolve().parent / "static"

if STATIC_DIR.exists():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    # Vite hashes /assets filenames per build, so those can be cached forever. Everything
    # else under static/ (video, img, favicons) keeps its filename across deploys, so it
    # only gets a week-long cache instead of "immutable" to avoid serving stale content.
    ASSETS_CACHE_CONTROL = "public, max-age=31536000, immutable"
    STATIC_CACHE_CONTROL = "public, max-age=604800"

    @app.middleware("http")
    async def add_static_cache_headers(request, call_next):
        response = await call_next(request)
        path = request.url.path
        if path.startswith(("/admin", "/api/")):
            # robots.txt prevents crawling, while X-Robots-Tag also prevents an
            # externally linked admin/API URL from appearing as a URL-only result.
            response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        if path.rstrip('/') == '/support-success':
            response.headers['X-Robots-Tag'] = 'noindex, follow'
        if response.status_code == 302 and response.headers.get("location", "").startswith("https://fdx5.github.io/"):
            # (a redirect to the published copy: kept an hour, so a changed file's own copy is
            # served again soon after its next deploy)
            pass
        elif path.startswith("/assets/"):
            response.headers["Cache-Control"] = ASSETS_CACHE_CONTROL
        elif path.startswith("/img/discussion-pillars-") or (
            path.startswith("/img/sky/") and path.endswith("-jwst-4k.webp")
        ):
            # Versioned, compressed backgrounds change filename whenever their pixels
            # change, so browsers/CDNs can safely retain them for a year. In particular,
            # the large JWST orbit backdrops should only be downloaded once per device.
            response.headers["Cache-Control"] = ASSETS_CACHE_CONTROL
        elif path.startswith(("/video/", "/img/", "/favicon", "/apple-touch-icon")) or (
            # Per-track spectrum envelopes (up to ~1.6MB each), named by track id and
            # never rewritten; they had no cache header and were refetched per visit.
            path.startswith("/bgm/") and path.endswith(".json")
        ):
            response.headers["Cache-Control"] = STATIC_CACHE_CONTROL
        elif response.headers.get("content-type", "").startswith("text/html"):
            # Never retain the SPA shell. Revalidation alone was insufficient at some
            # browser/CDN layers during deploys: a stale shell could still reference
            # entry chunks removed by the new image and white-screen before React ran.
            # Hashed /assets remain immutable; only HTML gets the strict no-store policy.
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response

    # Starlette's own StaticFiles (which backs the /assets mount above) answers a
    # conditional request with 304 and an empty body; a bare FileResponse does not —
    # it sets an ETag and a Last-Modified but then sends the whole file anyway, even
    # when the client just told us it already has exactly that version. Everything
    # this hand-rolled handler serves was therefore paid for in full on every
    # revalidation: the SPA shell on every single page load (it is deliberately
    # `no-cache`, i.e. revalidate always), and all ~8 MB of /img and /video every
    # time a returning visitor came back after STATIC_CACHE_CONTROL's week expired.
    # Borrowing StaticFiles' own comparison keeps the ETag/If-Modified-Since
    # semantics identical to the mounted half of the site rather than reimplementing
    # them slightly differently here.
    _conditional = StaticFiles(directory=STATIC_DIR)
    # the large media served from GitHub Pages (outbound bandwidth): checked against the
    # published copies in the background; until then, and for any file that differs, served here
    asset_cdn.start(STATIC_DIR)
    _build_id = re.sub(r"[^A-Za-z0-9._-]", "", os.environ.get("RENDER_GIT_COMMIT", "dev"))[:16] or "dev"
    _spa_template = (STATIC_DIR / "index.html").read_text(encoding="utf-8").replace("__KSTOCK_BUILD_ID__", _build_id)

    SITEMAP_HEADERS = {"Cache-Control": "public, max-age=3600"}

    @app.api_route("/sitemap.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def dynamic_sitemap():
        return Response(content=build_sitemap_index(), media_type="application/xml", headers=SITEMAP_HEADERS)

    @app.api_route("/sitemap-pages.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def pages_sitemap():
        return Response(content=build_pages_sitemap(), media_type="application/xml", headers=SITEMAP_HEADERS)

    @app.api_route("/sitemap-stocks.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def stocks_sitemap():
        # Cover the searchable large/mid-cap universe, not only the same 100 names
        # shown in the ranking UI. The universe is cached for a day, so the wider
        # sitemap does not add per-request upstream traffic.
        xml = build_stocks_sitemap(get_top_market_cap_all(10000))
        return Response(content=xml, media_type="application/xml", headers=SITEMAP_HEADERS)

    @app.api_route("/sitemap-etf.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def etf_sitemap():
        return Response(content=build_etf_sitemap(), media_type="application/xml", headers=SITEMAP_HEADERS)

    @app.api_route("/sitemap-us.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def us_sitemap():
        return Response(content=build_us_sitemap(), media_type="application/xml", headers=SITEMAP_HEADERS)

    @app.api_route("/sitemap-investor.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def investor_sitemap():
        # Withdrawn: /investor/<code> is no longer offered for indexing (see
        # SITEMAP_SECTIONS). 410 tells Search Console the file is gone on purpose,
        # rather than a 404 it keeps retrying as an error.
        return Response(status_code=410)

    @app.get("/stock/{code}/investor", include_in_schema=False)
    def legacy_stock_investor(code: str):
        # /stock/<code>/investor and /investor/<code> mounted the same React component
        # and rendered the same server shell, so Google saw ~1,000 duplicate pairs and
        # dropped one side of each. Consolidating onto /investor/<code> also hands that
        # URL whatever ranking signals the /stock/ variant had accumulated.
        if re.fullmatch(r"\d{6}", code):
            return RedirectResponse(f"/investor/{code}", status_code=301)
        return HTMLResponse(unavailable_page(), status_code=404)

    @app.api_route("/rss.xml", methods=["GET", "HEAD"], include_in_schema=False)
    def discovery_rss():
        xml = build_rss(get_top_market_cap(30))
        return Response(content=xml, media_type="application/rss+xml", headers={"Cache-Control": "public, max-age=3600"})

    @app.api_route("/hot-issues/og/latest.png", methods=["GET", "HEAD"], include_in_schema=False)
    def hot_issues_share_latest():
        from app.services import hot_issues, hot_issues_og
        current = hot_issues.current()
        return Response(content=hot_issues_og.render(current if current.get("stories") else None), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=300"})

    @app.api_route("/hot-issues/og/{day}/{hhmm}.png", methods=["GET", "HEAD"], include_in_schema=False)
    def hot_issues_share_image(day: str, hhmm: str):
        from app.services import hot_issues, hot_issues_og
        slot = hot_issues.parse_slot(day, hhmm)
        edition = hot_issues.edition(slot) if slot else None
        if not edition:
            raise HTTPException(status_code=404, detail="Edition image not found")
        return Response(content=hot_issues_og.render(edition), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=86400, immutable"})

    @app.api_route("/hot-issues/{day}/{hhmm}", methods=["GET", "HEAD"], include_in_schema=False)
    def hot_issues_archive(day: str, hhmm: str):
        from app.services import hot_issues

        slot = hot_issues.parse_slot(day, hhmm)
        if slot is None or day != slot.date().isoformat() or slot > datetime.now(hot_issues.KST):
            raise HTTPException(status_code=404, detail="Edition not found")
        edition = hot_issues.edition(slot)
        if edition is None:
            raise HTTPException(status_code=404, detail="Edition not found")
        return HTMLResponse(render_spa_shell(_spa_template, hot_issues.edition_path(edition), {}, hot_edition=edition))

    @app.api_route("/movers/us/og/latest.png", methods=["GET", "HEAD"], include_in_schema=False)
    def us_movers_share_latest():
        from app.services import movers, movers_og
        data = movers.current(market="us")
        return Response(content=movers_og.render(data if data.get("stocks") else None, "us"), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=300"})

    @app.api_route("/movers/us/og/{day}/{hhmm}.png", methods=["GET", "HEAD"], include_in_schema=False)
    def us_movers_share_image(day: str, hhmm: str):
        from app.services import movers, movers_og
        slot = movers.parse_slot(day, hhmm, "us")
        data = movers.edition(slot, "us") if slot else None
        if not data:
            raise HTTPException(status_code=404, detail="Edition image not found")
        return Response(content=movers_og.render(data, "us"), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=86400, immutable"})

    @app.api_route("/themes/{slug}", methods=["GET", "HEAD"], include_in_schema=False)
    def mover_theme_page(slug: str):
        from app.services import mover_themes, movers
        # Until the index is first built nothing is known yet: serve the app and let it load.
        if slug not in mover_themes.BY_SLUG or (mover_themes.theme(slug) is None and movers.history_ready()):
            return HTMLResponse(unavailable_page(), status_code=404)
        return HTMLResponse(render_spa_shell(_spa_template, f"/themes/{slug}", {}))

    @app.api_route("/movers/us/{day}/{hhmm}", methods=["GET", "HEAD"], include_in_schema=False)
    def us_movers_archive(day: str, hhmm: str):
        from app.services import movers
        slot = movers.parse_slot(day, hhmm, "us")
        data = movers.edition(slot, "us") if slot else None
        if data is None:
            raise HTTPException(status_code=404, detail="Edition not found")
        return HTMLResponse(render_spa_shell(_spa_template, movers.edition_path(data), {}, movers_edition=data))

    @app.api_route("/movers/og/latest.png", methods=["GET", "HEAD"], include_in_schema=False)
    def movers_share_latest():
        from app.services import movers, movers_og
        data = movers.current()
        return Response(content=movers_og.render(data if data.get("stocks") else None), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=300"})

    @app.api_route("/movers/og/{day}/{hhmm}.png", methods=["GET", "HEAD"], include_in_schema=False)
    def movers_share_image(day: str, hhmm: str):
        from app.services import movers, movers_og
        slot = movers.parse_slot(day, hhmm)
        data = movers.edition(slot) if slot else None
        if not data:
            raise HTTPException(status_code=404, detail="Edition image not found")
        return Response(content=movers_og.render(data), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=86400, immutable"})

    @app.api_route("/movers/{day}/{hhmm}", methods=["GET", "HEAD"], include_in_schema=False)
    def movers_archive(day: str, hhmm: str):
        from app.services import movers
        slot = movers.parse_slot(day, hhmm)
        data = movers.edition(slot) if slot else None
        if data is None:
            raise HTTPException(status_code=404, detail="Edition not found")
        return HTMLResponse(render_spa_shell(_spa_template, movers.edition_path(data), {}, movers_edition=data))

    _OG_RENDER_SLOTS = threading.BoundedSemaphore(2)

    @app.get("/market-brief/og/{day}/{market}.png", include_in_schema=False)
    def market_brief_share_image(day: str, market: str):
        try:
            datetime.strptime(day, "%Y-%m-%d")
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="Report image not found") from exc
        normalized_market = market.upper()
        if normalized_market not in {"KOSPI", "KOSDAQ"}:
            raise HTTPException(status_code=404, detail="Report image not found")
        # PIL rendering is CPU-bound; crawlers request many past dates at once (incident
        # 2026-11-27). At most two render together; the rest get a quick retryable 503.
        if not _OG_RENDER_SLOTS.acquire(timeout=5):
            return Response(status_code=503, headers={"Retry-After": "60"})
        try:
            payload = market_brief_og.render(day, normalized_market)
        finally:
            _OG_RENDER_SLOTS.release()
        if payload is None:
            raise HTTPException(status_code=404, detail="Report image not found")
        return Response(
            content=payload,
            media_type="image/png",
            headers={"Cache-Control": "public, max-age=86400, stale-while-revalidate=604800"},
        )

    # HEAD too: link-preview crawlers (KakaoTalk's among them) check og:image with a HEAD
    # first, and a 405 there drops the thumbnail. Starlette sends headers only for HEAD.
    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
    def spa_fallback(full_path: str, request: Request):
        # Resolved and containment-checked before serving — unlike the /assets mount
        # above (Starlette's own StaticFiles, which already guards against this), this
        # is a hand-rolled file lookup, and a full_path like "../requirements.txt"
        # would otherwise resolve outside STATIC_DIR and let a request read arbitrary
        # files from the container's filesystem (source code, dependency list, etc.).
        candidate = (STATIC_DIR / full_path).resolve()
        if full_path and candidate.is_relative_to(STATIC_DIR) and candidate.is_file():
            cdn = asset_cdn.redirect_for(candidate.relative_to(STATIC_DIR).as_posix())
            if cdn:
                return RedirectResponse(cdn, status_code=302, headers={"Cache-Control": asset_cdn.REDIRECT_CACHE_CONTROL})
            target = candidate
        else:
            query = {key: value for key, value in request.query_params.items()}
            path = "/" + full_path
            moved = legacy_redirect(path, query)
            if moved:
                return RedirectResponse(moved, status_code=301)
            catalog_path = path.rstrip("/")
            if catalog_path == CATALOG_ROOT or CATALOG_ROUTE.fullmatch(catalog_path):
                if catalog_path != path:
                    return RedirectResponse(request.url.replace(path=catalog_path), status_code=301)
                try:
                    catalog = stock_catalog_page(catalog_path)
                except RuntimeError:
                    return HTMLResponse(unavailable_page(temporary=True), status_code=503, headers={"Retry-After": "300"})
                if catalog is None:
                    return HTMLResponse(unavailable_page(), status_code=404)
                return HTMLResponse(render_spa_shell(_spa_template, path, query, stock_catalog=catalog))
            if not is_public_spa_path(path) or is_unknown_us_code(path):
                return HTMLResponse(unavailable_page(), status_code=404)
            if is_unknown_kr_code(path):
                # Older quotes can still be browsed at historical ticker URLs.
                shell = render_spa_shell(_spa_template, path, query, indexable=False)
                return HTMLResponse(shell, status_code=404)
            try:
                brief = dated_market_brief(path)
            except Exception:
                return HTMLResponse(unavailable_page(temporary=True), status_code=503, headers={"Retry-After": "300"})
            if brief[1] and brief[0] is None:
                # Today's report can still be published later.
                if brief[1] != datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat():
                    return HTMLResponse(unavailable_page(), status_code=404)
            return HTMLResponse(render_spa_shell(_spa_template, path, query, dated_brief=brief))

        # stat_result is passed in so FileResponse fills in etag/last-modified during
        # construction instead of lazily while streaming the body — they have to
        # exist before we can decide whether to send a body at all.
        response = FileResponse(target, stat_result=target.stat())
        if _conditional.is_not_modified(response.headers, request.headers):
            return NotModifiedResponse(response.headers)
        return response

# Validation sees JSON, and counters see the compressed wire body.
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(ResponseBandwidthMiddleware)

# Refuse unwanted crawls before resolving routes or constructing responses.
# Leave local development and browser automation independent of public IP feeds.
if os.environ.get("RENDER", "").lower() == "true":
    app.add_middleware(crawler_guard.CrawlerGuard)

    @app.on_event("startup")
    async def _start_crawler_prefix_refresh() -> None:
        crawler_guard.prefixes.start()

    @app.on_event("shutdown")
    async def _stop_crawler_prefix_refresh() -> None:
        crawler_guard.prefixes.stop()
