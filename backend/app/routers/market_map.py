import datetime as dt
import os
import re
import secrets
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import Response

from app.data.futures_fetcher import TTL_FUTURES_SECONDS, get_futures
from app.data.market_ticker_fetcher import TTL_TICKER_SECONDS, get_market_ticker
from app.data.price_fetcher import get_history
from app.data.us_index_fetcher import market_session as us_market_session
from app.data.us_index_fetcher import map_with_premarket
from app.data.us_logo_fetcher import get_us_logo
from app.data.weather_fetcher import TTL_WEATHER_SECONDS, get_seoul_weather
from app.services import dram_price, map_delta
from app.services.indicators import compute_indicators
from app.services.market_map import (
    LONG_TAIL_TTL_SECONDS,
    SPARKLINE_DETAIL_TTL_SECONDS,
    CUSTOM_MAP_LIMIT,
    SECTOR_PEER_LIMIT,
    get_custom_map,
    get_kosdaq_map,
    get_kospi_map,
    get_returns_for_codes,
    get_sparklines_for_codes,
    get_sector_map,
    get_sector_name,
)
from app.services.stock_board import BOARD_LIMIT, MARKETS, get_board
from app.services.public_markets import sp500_ranking
from app.services.scanner_cards import get_scanner_leaders, get_scanner_ranges
from app.services.stock_universe_page import MARKET_KEYS as UNIVERSE_MARKETS
from app.services.stock_universe_page import PAGE_SIZE, get_page
from app.services.us_market_map import (
    US_SECTOR_PEER_LIMIT,
    get_dow_map,
    get_nasdaq100_map_with_skhynix,
    get_nasdaq_map,
    get_sp500_map,
    get_sp500_map_with_skhynix,
    get_us_sector_map,
    get_us_sector_name,
)
from app.utils import dataframe_to_records

# How long a browser may keep /us-sector-map. Fixed here: the roster cache behind it
# was lengthened to 600s (12-07) but the prices on it still move every few seconds.
US_SECTOR_TTL_SECONDS = 15

router = APIRouter()

KST = ZoneInfo("Asia/Seoul")

# Shared secret for the daily DRAM-price cron trigger — same no-default-disables-the-
# endpoint shape as PREDICTION_BATCH_TOKEN / GLOBAL_TOP100_REFRESH_TOKEN.
DRAM_PRICE_REFRESH_TOKEN = os.environ.get("DRAM_PRICE_REFRESH_TOKEN")


def _require_dram_refresh_token(authorization: str | None) -> None:
    if not DRAM_PRICE_REFRESH_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="DRAM_PRICE_REFRESH_TOKEN이 설정되지 않아 새로고침 트리거가 비활성화되어 있습니다.",
        )
    supplied = ""
    if authorization and authorization.startswith("Bearer "):
        supplied = authorization[len("Bearer ") :]
    if not supplied or not secrets.compare_digest(supplied, DRAM_PRICE_REFRESH_TOKEN):
        raise HTTPException(status_code=401, detail="토큰이 올바르지 않습니다.")

# FinanceDataReader codes for the composite indices themselves (not individual stocks) -
# these don't live in the KOSPI/KOSDAQ stock universe, so they're mapped here rather than
# resolved through the per-stock `_resolve_name`/universe lookup.
INDEX_CODES = {"KOSPI": "KS11", "KOSDAQ": "KQ11"}


@router.get("/map")
def kospi_map(response: Response, limit: int = Query(500, ge=1, le=800), fresh: bool = Query(False)):
    response.headers["Cache-Control"] = "no-store"
    items = get_kospi_map(limit, fresh=fresh)
    return {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "count": len(items),
        "items": items,
    }


@router.get("/kosdaq-map")
def kosdaq_map(response: Response, limit: int = Query(200, ge=1, le=500), fresh: bool = Query(False)):
    response.headers["Cache-Control"] = "no-store"
    items = get_kosdaq_map(limit, fresh=fresh)
    return {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "count": len(items),
        "items": items,
    }


_CUSTOM_CODE = re.compile(r"^[0-9A-Z]{6}$")


@router.get("/custom-map")
def custom_map(response: Response, market: str = Query(..., pattern="^(kospi|kosdaq)$"),
               codes: str = Query("", max_length=CUSTOM_MAP_LIMIT * 7)):
    """A visitor's own KOSPI or KOSDAQ heatmap (/my-heatmap). The selection lives in
    the visitor's browser; the server only quotes the codes it is sent."""
    response.headers["Cache-Control"] = "no-store"
    wanted = [code for code in codes.upper().split(",") if _CUSTOM_CODE.match(code)][:CUSTOM_MAP_LIMIT]
    items = get_custom_map(market, wanted)
    return {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "count": len(items),
        "items": items,
    }


@router.get("/sp500-map")
def sp500_map(response: Response, limit: int = Query(503, ge=1, le=503), fresh: bool = Query(False), ranked: bool = Query(False),
              since: int | None = Query(None, ge=0), token: str | None = Query(None, max_length=32)):
    response.headers["Cache-Control"] = "no-store"
    if ranked:
        basis, items = sp500_ranking(get_sp500_map(503, fresh=fresh))
        items = items[:limit]
        return {"generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"), "count": len(items),
                "items": items, "session": us_market_session(items), "ranking_basis": basis}
    items = get_sp500_map_with_skhynix(limit, fresh=fresh)
    items, session = map_with_premarket(items)
    return map_delta.apply(f"sp500:{limit}", {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        # Which US session is trading now. Tiles are the regular session, except in
        # the pre-market window, when they are the pre-market print (map_with_premarket).
        "session": session,
        "count": len(items),
        "items": items,
    }, since, token)


@router.get("/nasdaq100-map")
def nasdaq100_map(response: Response, limit: int = Query(103, ge=1, le=103), fresh: bool = Query(False),
                  since: int | None = Query(None, ge=0), token: str | None = Query(None, max_length=32)):
    response.headers["Cache-Control"] = "no-store"
    items = get_nasdaq100_map_with_skhynix(limit, fresh=fresh)
    items, session = map_with_premarket(items)
    return map_delta.apply(f"nasdaq100:{limit}", {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "session": session,
        "count": len(items),
        "items": items,
    }, since, token)


@router.get("/nasdaq-map")
def nasdaq_map(response: Response, limit: int = Query(500, ge=1, le=500), fresh: bool = Query(False),
               since: int | None = Query(None, ge=0), token: str | None = Query(None, max_length=32)):
    """The NASDAQ Composite's 500 largest listings. `marcap` is each name's share of
    those 500's combined market cap, in percent."""
    response.headers["Cache-Control"] = "no-store"
    items = get_nasdaq_map(limit, fresh=fresh)
    items, session = map_with_premarket(items)
    return map_delta.apply(f"nasdaq:{limit}", {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "session": session,
        "count": len(items),
        "items": items,
    }, since, token)


@router.get("/dow-map")
def dow_map(response: Response, limit: int = Query(30, ge=1, le=30), fresh: bool = Query(False),
            since: int | None = Query(None, ge=0), token: str | None = Query(None, max_length=32)):
    """The Dow Jones Industrial Average's 30 names; `marcap` is the Dow's price weight."""
    response.headers["Cache-Control"] = "no-store"
    items = get_dow_map(limit, fresh=fresh)
    items, session = map_with_premarket(items)
    return map_delta.apply(f"dow:{limit}", {
        "generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "session": session,
        "count": len(items),
        "items": items,
    }, since, token)


@router.get("/board")
def stock_board(
    market: str = Query(..., pattern="^(kospi|kosdaq|nasdaq)$"),
    limit: int = Query(BOARD_LIMIT, ge=10, le=BOARD_LIMIT),
    fresh: bool = Query(False),
    slim: bool = Query(False),
):
    """The 100-종목 card board — the ranked roster plus, per card, a sparkline, its
    52-week range and its trailing returns, and per 업종 a cap-weighted summary.
    See services/stock_board for what it's assembled from.

    `slim=true` omits the sparkline history (`points` and `spark_dates`) and is what
    the page's 10s refresh asks for; everything that actually changes during a session
    is still there."""
    if market not in MARKETS:  # pragma: no cover - the pattern above already rejects these
        raise HTTPException(status_code=404, detail=f"지원하지 않는 시장입니다: {market}")
    return get_board(market, limit, fresh=fresh, slim=slim)


@router.get("/scanner-leaders")
def scanner_leaders(market: str = Query(..., pattern="^(kosdaq|nasdaq100|nasdaq|dow)$")):
    try:
        return get_scanner_leaders(market)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="거래대금 순위를 가져오지 못했습니다.") from exc


@router.get("/scanner-ranges")
def scanner_ranges(
    codes: str = Query(..., min_length=1, max_length=155),
    market: str = Query("kr", pattern="^(kr|us)$"),
):
    requested = list(dict.fromkeys(code.strip().upper() for code in codes.split(",") if code.strip()))
    pattern = r"\d[A-Z0-9]{5}" if market == "kr" else r"[A-Z][A-Z0-9.-]{0,11}"
    if not 1 <= len(requested) <= 12 or any(re.fullmatch(pattern, code) is None for code in requested):
        raise HTTPException(status_code=400, detail="최대 12개 종목의 52주 범위를 조회할 수 있습니다.")
    return {"items": get_scanner_ranges(requested, market)}


@router.get("/stock-list")
def stock_list(
    response: Response,
    market: str = Query("kospi", pattern="^(kospi|kosdaq|kr_etf|sp500|us_etf)$"),
    page: int = Query(1, ge=1),
    size: int = Query(PAGE_SIZE, ge=10, le=100),
    sector: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=40),
    sort: str = Query("default", pattern="^(default|change_asc|change_desc)$"),
    fresh: bool = Query(False),
):
    """One page of a market's 시가총액 ranking, for the 종목정보 page's left rail.

    Sliced out of the same cached snapshots the treemaps read, so paging costs nothing
    upstream; see services/stock_universe_page for why the three markets are normalised
    into one row shape here rather than in the client.

    `sector` and `q` narrow the whole roster before it is paged, so both the rows and the
    page count reflect them. Omit `sector` (or send the ALL_SECTORS sentinel) for
    everything. `q` matches name, Korean name or code, and understands 초성 — ㅅㅅㅈㅈ
    finds 삼성전자.

    The response always carries the full `sectors` list, computed before either filter,
    so the client's dropdown is populated by the same request that fills its list and
    does not shrink as the list is narrowed.

    `no-store` because the page re-reads this every 10 seconds for live prices — a
    cached response would hand it back its own previous prices.
    """
    response.headers["Cache-Control"] = "no-store"
    if market not in UNIVERSE_MARKETS:  # pragma: no cover - the pattern already rejects these
        raise HTTPException(status_code=404, detail=f"지원하지 않는 시장입니다: {market}")
    return get_page(market, page=page, size=size, sector=sector, query=q, sort=sort, fresh=fresh)


@router.get("/returns")
def market_returns(response: Response, codes: str = Query(..., min_length=1), market: str = Query("kr", pattern="^(kr|us)$")):
    """20일/120일 등락률 for a comma-separated list of KRX codes. The 수급·순위 board's
    ranking tabs call this for just the codes they render — see get_returns_for_codes.
    """
    response.headers["Cache-Control"] = "no-store"
    code_list = [c.strip() for c in codes.split(",") if c.strip()]
    if not code_list:
        return {"items": {}}
    if len(code_list) > 100:
        raise HTTPException(status_code=400, detail="한 번에 최대 100개 종목까지 조회할 수 있습니다.")
    return {"items": get_returns_for_codes(code_list, market=market)}


@router.get("/sparklines")
def market_sparklines(response: Response, codes: str = Query(..., min_length=1), market: str = Query("kr", pattern="^(kr|us)$")):
    """On-demand mini charts for one hovered KRX sector, never a full-map batch."""
    response.headers["Cache-Control"] = f"public, max-age={SPARKLINE_DETAIL_TTL_SECONDS}"
    code_list = [c.strip() for c in codes.split(",") if c.strip()]
    if not code_list:
        return {"items": {}}
    invalid_kr = market == "kr" and any(not c.isdigit() or len(c) != 6 for c in code_list)
    invalid_us = market == "us" and any(not c.replace(".", "").replace("-", "").isalnum() or len(c) > 12 for c in code_list)
    if len(code_list) > 30 or invalid_kr or invalid_us:
        raise HTTPException(status_code=400, detail="한 번에 최대 30개 KRX 종목까지 조회할 수 있습니다.")
    return {"items": get_sparklines_for_codes(code_list, market=market)}


@router.get("/sector-map")
def sector_map(
    response: Response,
    code: str = Query(..., min_length=6, max_length=6),
    limit: int = Query(SECTOR_PEER_LIMIT, ge=1, le=120),
):
    """Peers sharing the given stock's sector, sized and colored like the full market
    map — the dashboard draws these into the space left beside its chart column.

    Cached by the browser for LONG_TAIL_TTL_SECONDS: it's filtered from the full KOSPI/
    KOSDAQ map snapshot (see get_sector_map), which never refreshes faster than that
    tier regardless of this endpoint's own poll cadence, so a shorter client cache would
    buy nothing. Unlike /map's own `generated_at` (rendered on screen as a ticking "as
    of" clock - see MarketMapPage/StockBoardPage), this one is never displayed, so
    letting the browser reuse a response for a while has no visible effect at all.
    """
    response.headers["Cache-Control"] = f"public, max-age={LONG_TAIL_TTL_SECONDS}"
    result = get_sector_map(code, limit)
    return {"generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"), **result}


@router.get("/sector")
def sector(code: str = Query(..., min_length=6, max_length=6)):
    """Just the sector name for one stock — see get_sector_name's docstring. The
    dashboard's DRAM price panel calls this (not /sector-map) purely to decide whether
    it applies to the selected stock."""
    return get_sector_name(code)


@router.get("/us-sector")
def us_sector(code: str = Query(..., min_length=1, max_length=10)):
    """Just the GICS sector name for one US ticker — see get_us_sector_name's
    docstring. /global's DRAM price panel calls this (not /us-sector-map) purely to
    decide whether it applies to the selected ticker."""
    return get_us_sector_name(code)


@router.get("/us-sector-map")
def us_sector_map(
    response: Response,
    code: str = Query(..., min_length=1, max_length=10),
    limit: int = Query(US_SECTOR_PEER_LIMIT, ge=1, le=120),
):
    """S&P 500 peers sharing the given US ticker's GICS sector, sized by index weight
    and colored by change — /global draws these into the space beside its chart column,
    the way /sector-map serves the KR dashboard. Tickers, unlike the 6-digit KR codes
    above, vary in length (from `V` to `GOOGL`), hence the wider bounds.

    See /sector-map's docstring for why this is safe to let the browser cache: its
    `generated_at` is likewise never rendered, and the underlying S&P constituents
    browser keeps it no longer than US_SECTOR_TTL_SECONDS, so prices stay as fresh as before.
    """
    response.headers["Cache-Control"] = f"public, max-age={US_SECTOR_TTL_SECONDS}"
    result = get_us_sector_map(code, limit)
    return {"generated_at": dt.datetime.now(KST).isoformat(timespec="seconds"), **result}


@router.get("/us-logo/{ticker}")
def us_logo(ticker: str):
    """One US company logo, proxied from companiesmarketcap so it arrives same-origin.

    Only the map pages' PNG export uses this — the tiles on screen load the same image
    straight from that host, which costs this app nothing. The export can't: the logo
    host sends no CORS header, and a cross-origin image taints the canvas the map is
    redrawn into, which makes the toBlob() behind the download throw. See
    data/us_logo_fetcher for the full story and what this does and doesn't cost.
    """
    logo = get_us_logo(ticker)
    if logo is None:
        raise HTTPException(status_code=404, detail=f"로고를 찾을 수 없습니다: {ticker}")
    content, media_type = logo
    return Response(
        content=content,
        media_type=media_type,
        # A company's logo at a fixed URL is about as immutable as this app serves — and
        # every byte saved here is one not spent on the next export click.
        headers={"Cache-Control": "public, max-age=1209600, immutable"},
    )


@router.get("/ticker")
def ticker(response: Response, tail: int | None = Query(None, ge=1, le=64)):
    """Neither field this returns is ever shown with a timestamp (see MarketTickerBar),
    so a browser reusing a response for TTL_TICKER_SECONDS - the fastest this can
    possibly change server-side anyway - is free: the 5s client poll (useMarketTicker)
    already outruns that TTL, so roughly half its requests become cache hits with
    identical bytes to what a real fetch would have returned."""
    response.headers["Cache-Control"] = f"public, max-age={TTL_TICKER_SECONDS}"
    items = get_market_ticker()
    if tail is None:
        return {"items": items}
    return {"items": [ticker_tail_item(item, tail) for item in items]}


def ticker_tail_item(item: dict, tail: int) -> dict:
    """The sparkline is ~9,600 one-minute points across the belt and only its last minute
    or two moves between 10s polls. With ?tail=N the client receives just the last N points
    plus the full series' length, first value and left-to-right sum, rebuilds the series
    from the one it already holds and checks it against those - any mismatch makes it fetch
    the full payload, so what is drawn never differs from the full response."""
    points = item.get("points") or []
    total = 0.0
    for value in points:
        total += value
    return {**item, "points": points[-tail:], "points_len": len(points),
            "points_first": points[0] if points else None, "points_sum": total}


@router.get("/weather")
def weather(response: Response):
    """Current Seoul weather for the dashboard header calendar. No timestamp in the
    payload or on screen, and weather itself doesn't move fast - safe to let the
    browser reuse a response for the same TTL_WEATHER_SECONDS the server cache uses."""
    response.headers["Cache-Control"] = f"public, max-age={TTL_WEATHER_SECONDS}"
    return get_seoul_weather()


@router.get("/futures")
def futures(response: Response):
    """The 선물가격 board — one live price per commodity contract, refreshed every
    TTL_FUTURES_SECONDS. See data/futures_fetcher for the roster and why the prices come
    from Yahoo rather than from the page the roster was transcribed from.

    Same reasoning as /ticker: the panel polls at exactly the TTL, so letting the browser
    reuse a response for that long turns roughly half the polls into cache hits carrying
    the bytes a real fetch would have returned anyway."""
    response.headers["Cache-Control"] = f"public, max-age={TTL_FUTURES_SECONDS}"
    return get_futures()


@router.get("/dram-price")
def dram_price_latest(response: Response):
    """The dashboard's D램 현물가격 panel (반도체/전자 종목 상세 상단) — whatever the
    daily batch last recorded, read straight from SQLite with no upstream scrape on
    the request path. See services/dram_price.py / dram_price_store.py."""
    response.headers["Cache-Control"] = "no-store"
    return dram_price.get_latest()


@router.get("/dram-price/history")
def dram_price_history(response: Response, days: int = Query(400, ge=2, le=2000)):
    """Every item's daily series for the D램 현물가격 이력 page.

    `no-store` for the same reason as the snapshot above: the batch can land at any
    hour, and a cached response would show a chart that silently omits today.
    """
    response.headers["Cache-Control"] = "no-store"
    return dram_price.get_history_all(days)


@router.post("/dram-price/refresh")
def dram_price_refresh(authorization: str | None = Header(None)):
    """Daily batch trigger (see .github/workflows/dram-price-refresh.yml) plus
    dram_price.start_scheduler's in-process fallback: scrapes TrendForce's current
    spot-price table and records it under today's price_date. Idempotent per date."""
    _require_dram_refresh_token(authorization)
    return dram_price.run_batch(triggered_by="cron")


@router.get("/index-landing/{key}")
def index_landing_page(key: str, response: Response):
    from app.services import index_landing
    if key not in index_landing.LANDINGS:
        raise HTTPException(status_code=404, detail="지원하지 않는 지수입니다")
    response.headers["Cache-Control"] = "public, max-age=30"
    return index_landing.payload(key)


@router.get("/index/{symbol}/history")
def index_history(symbol: str, years: int = Query(3, ge=1, le=10)):
    code = INDEX_CODES.get(symbol.upper())
    if code is None:
        raise HTTPException(status_code=404, detail=f"지원하지 않는 지수입니다: {symbol}")
    try:
        df = get_history(code, years)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=f"지수 데이터를 가져올 수 없습니다: {exc}") from exc
    indicator_df = compute_indicators(df)
    points = dataframe_to_records(indicator_df)
    latest = points[-1] if points else {}
    return {"symbol": symbol.upper(), "points": points, "latest": latest}
