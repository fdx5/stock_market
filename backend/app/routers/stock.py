import re
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
from fastapi import APIRouter, HTTPException, Query, Response

from app.data import (
    balance_fetcher,
    board_fetcher,
    company_news_fetcher,
    company_overview_fetcher,
    news_fetcher,
    orderbook_fetcher,
    price_fetcher,
)
from app.data.stock_quote_fetcher import get_stock_quote
from app.data.universe import get_stock_name
from app.services.cache import cache
from app.services.daily_prices import build_daily_rows
from app.services.indicators import compute_indicators
from app.services.predictor import predict_next_day
from app.services.stock_valuation import get_stock_valuation
from app.utils import dataframe_to_records, chart_precision

router = APIRouter()

# Expire before the detail page's five-second poll, including normal timer jitter.
TTL_QUOTE_SECONDS = 4
# The underlying Naver page is itself 20-minutes delayed, so there's no benefit to
# polling our own cache faster than this - it just re-fetches the same ladder.
TTL_ORDERBOOK_SECONDS = 15

# /discussions bounds. Twelve codes is the widest chip row the desk band draws; the
# worker count is the etf equivalent's, and is what keeps a cold fan-out near the
# latency of one board fetch rather than the sum of twelve.
DISCUSSIONS_MAX_CODES = 12
DISCUSSIONS_POST_LIMIT = 30
DISCUSSIONS_MAX_WORKERS = 6
# Six characters starting with a digit — the same rule the frontend's StockLogo uses to
# tell a KRX code from a US ticker, and wide enough for the 신형우선주 codes (00088K,
# 0126Z0) that a digits-only test wrongly excludes.
KRX_CODE_PATTERN = re.compile(r"\d[0-9A-Z]{5}")


def _resolve_name(code: str) -> str:
    name = get_stock_name(code)
    if name is None:
        # ETF discussion boards use the same Naver endpoint as stocks, but the stock
        # universe deliberately excludes funds. Keep ETF codes resolvable here so the
        # shared board/detail/comments API can serve the ETF page too.
        from app.services.etf_market import KR_ETFS

        name = next((etf_name for etf_code, etf_name, *_ in KR_ETFS if etf_code == code), None)
    if name is None:
        # Any other KRX ETF (about 1,200 beyond the curated ranking set).
        from app.data import kr_etf_directory

        listed = kr_etf_directory.lookup(code)
        name = listed["name"] if listed else None
    if name is None:
        raise HTTPException(status_code=404, detail=f"종목 코드 '{code}'를 찾을 수 없습니다.")
    return name


def _load_history(code: str, years: int = 3) -> pd.DataFrame:
    try:
        return price_fetcher.get_history(code, years)
    except Exception as exc:  # noqa: BLE001 - surface upstream data errors as 404
        raise HTTPException(status_code=404, detail=f"시세 데이터를 가져올 수 없습니다: {exc}") from exc


@router.get("/{code}/summary")
def summary(code: str):
    name = _resolve_name(code)
    # years=3 so this shares price_fetcher's cache key with /indicators (which the
    # dashboard always requests in the same breath) instead of each cold-starting its
    # own separate history fetch for the same code - only the last two rows are used
    # here regardless of how many years came back.
    df = _load_history(code, years=3)

    last = df.iloc[-1]
    prev = df.iloc[-2] if len(df) > 1 else last
    change = float(last["close"] - prev["close"])
    change_pct = round((change / prev["close"] * 100) if prev["close"] else 0.0, 2)

    return {
        "code": code,
        "name": name,
        "date": last["date"],
        "close": float(last["close"]),
        "change": round(change, 2),
        "change_pct": change_pct,
        "volume": int(last["volume"]),
    }


@router.get("/{code}/quote")
def quote(code: str):
    """Live close/change/change_pct, refreshed far more often than /summary (which is
    built from the daily OHLCV history and only moves once that history's 6h cache
    rolls over) — meant for a short-interval poll on an already-loaded detail view."""
    _resolve_name(code)
    data = cache.get_or_set(f"stock_quote:{code}", TTL_QUOTE_SECONDS, lambda: get_stock_quote(code), allow_stale=False)
    if not data:
        raise HTTPException(status_code=502, detail="시세 데이터를 가져오지 못했습니다.")
    return data


@router.get("/{code}/valuation")
def valuation(code: str, response: Response):
    _resolve_name(code)
    response.headers["Cache-Control"] = "no-store"
    return get_stock_valuation(code)


@router.get("/{code}/orderbook")
def orderbook(code: str):
    """10-level bid/ask depth (호가), 20-minutes delayed per Naver's free feed.

    orderbook_fetcher raises rather than returning None on failure, so a background
    cache refresh that hits a transient upstream error leaves the last-known-good
    ladder in place instead of clobbering it (see cache.TTLCache). This 502 only
    fires when there is no cached value yet to fall back on - typically the very
    first request for a code, or a genuinely dead upstream.
    """
    _resolve_name(code)
    try:
        return cache.get_or_set(
            f"stock_orderbook:{code}", TTL_ORDERBOOK_SECONDS, lambda: orderbook_fetcher.get_orderbook(code)
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"호가 데이터를 가져오지 못했습니다: {exc}") from exc


@router.get("/{code}/balance")
def balance(code: str):
    """Daily 공매도 수급 for one stock, newest first, each row carrying its own move
    against the previous session.

    The deltas are computed here rather than in the browser so "전일 대비" has exactly
    one definition: the previous *row*, i.e. the previous session the source actually
    published — not "yesterday", which over a weekend or a holiday would be a day with
    no figure at all.

    Never 502s the way /orderbook does. An empty list is a normal answer here: the
    upstream publishes once a session and a stock can genuinely have no 공매도 activity,
    and the caller renders nothing at all in that case rather than an error.
    """
    _resolve_name(code)
    rows = balance_fetcher.get_balance_history(code)

    # Display order and units both come from the fetcher, which is the module that knows
    # what it fetched. A key present in the rows but missing from SERIES_UNITS still
    # ships, appended after the known ones: getting that filter backwards once already
    # dropped a whole series that was being fetched correctly — the rows arrived, every
    # figure came out null.
    units = balance_fetcher.SERIES_UNITS
    present = {key for row in rows for key, value in row.items() if key != "date" and value is not None}
    series = [key for key in units if key in present] + sorted(present - set(units))
    items = []
    for index, row in enumerate(rows):
        # rows are newest-first, so the previous session is the NEXT element.
        previous = rows[index + 1] if index + 1 < len(rows) else None
        entry: dict = {"date": row["date"]}
        for key in series:
            unit = units.get(key, "")
            value = row.get(key)
            prior = previous.get(key) if previous else None
            # A literal 0 today (as opposed to a missing "-" reading, which the fetcher
            # already turns into None) makes the move against a real prior figure read as
            # a total wipeout — e.g. short volume 1,200 -> 0 shows as a "-100%" swing that
            # implies the day's activity vanished rather than just landing at zero. Since
            # this move is not a comparable rate of change, both columns stay blank rather
            # than reporting a number that overstates what actually happened.
            change = round(value - prior, 2) if value not in (None, 0) and prior is not None else None
            if unit == "%":
                # The move on a ratio is already in percentage points; a rate of change
                # *of* that rate is a number nobody reads, so the column stays a dash.
                change_pct = None
            else:
                # A percentage off a zero base is undefined, not infinite — the row
                # shows the absolute move and a dash for the rate.
                change_pct = round(change / prior * 100, 2) if change is not None and prior else None
            entry[key] = {"value": value, "change": change, "change_pct": change_pct}
        items.append(entry)

    return {
        "code": code,
        "series": series,
        "units": {key: units.get(key, "") for key in series},
        "count": len(items),
        "items": items,
    }


@router.get("/{code}/history")
def history(code: str, years: int = Query(3, ge=1, le=10)):
    name = _resolve_name(code)
    df = _load_history(code, years)
    return {"code": code, "name": name, "points": dataframe_to_records(df)}


@router.get("/{code}/daily")
def daily(code: str, offset: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=100)):
    """One page of the 일별 시세 table, newest session first.

    years=3 keeps this on the same cache key /summary and /indicators already warm,
    so the panel's first page is served without an upstream call — and 3 years of
    sessions is far more than the table can page through in practice.
    """
    name = _resolve_name(code)
    df = _load_history(code, years=3)
    return {"code": code, "name": name, **build_daily_rows(df, offset, limit)}


@router.get("/{code}/indicators")
def indicators(code: str, years: int = Query(3, ge=1, le=10)):
    name = _resolve_name(code)
    df = _load_history(code, years)
    indicator_df = compute_indicators(df)
    points = dataframe_to_records(indicator_df)
    latest = points[-1] if points else {}
    # The chart series only; `latest` keeps full precision for the summary figures.
    points = chart_precision(points)
    return {"code": code, "name": name, "points": points, "latest": latest}


@router.get("/{code}/predict")
def predict(code: str):
    name = _resolve_name(code)
    df = _load_history(code, years=3)
    indicator_df = compute_indicators(df)
    try:
        result = predict_next_day(indicator_df)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    result["code"] = code
    result["name"] = name
    return result


@router.get("/{code}/overview")
def overview(code: str):
    name = _resolve_name(code)
    info = company_overview_fetcher.get_company_info(code)
    return {"code": code, "name": name, **info}


@router.get("/{code}/news")
def news(code: str):
    name = _resolve_name(code)
    items = news_fetcher.get_news(code)
    return {"code": code, "name": name, "items": items}


@router.get("/news-article")
def news_article(link: str = Query(..., min_length=1, max_length=2000)):
    """The body of one news article, for reading it inside the 종목정보 panel.

    Both sources this page draws on publish in Korean — finance.naver's per-code tab
    and Naver news search — so there is no translation step here, unlike the /fight
    popup's equivalent, which reads English wire copy and has to translate it.

    Returns `paragraphs: null` rather than an error when extraction fails, which is a
    real and ordinary outcome: some outlets serve a paywall or a script-built page that
    Readability cannot make an article out of. The panel then offers the headline and
    an external link, which is all it could honestly show.

    NOTE: `link` is client-supplied and is the one URL in this app a server-side fetch
    takes from a caller. fetch_article_content applies the SSRF guard (scheme, resolved
    address, and every redirect hop) — see its docstring; nothing here may bypass it.

    The literal path is one segment where every /{code}/... route in this file is two,
    so declaration order does not matter here — but a future single-segment route under
    /{code} would collide with this one and would have to be declared after it.
    """
    return {"paragraphs": company_news_fetcher.fetch_article_content(link)}


@router.get("/discussions")
def discussions(
    codes: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(DISCUSSIONS_POST_LIMIT, ge=1, le=DISCUSSIONS_POST_LIMIT),
):
    """The latest board posts for several stocks at once — what the desk's 오늘의 종목
    토론 band is built from.

    Same shape and the same reason as /etfs/discussions: the band shows one chip per
    issue stock and has to have every chip's posts in hand before the first chip is
    clicked, and doing that as one browser request per code is eight round trips for
    eight small responses. board_fetcher's own three-minute per-code cache still
    controls upstream traffic; this only collapses the fan-out.

    A code that has no board, or whose fetch fails, comes back with an empty `posts`
    rather than failing the whole response — one quiet stock must not empty the band.
    Codes that aren't KRX codes are rejected outright: `code` reaches an upstream URL,
    and the only codes this endpoint is for are six-character KRX ones.

    Single-segment path, so it is declared after /news-article and before the
    /{code}/... routes for the same reason that one documents.
    """
    wanted: list[str] = []
    for raw in codes.split(","):
        code = raw.strip().upper()
        if code and code not in wanted:
            wanted.append(code)
    if not wanted:
        return {"items": {}}
    if len(wanted) > DISCUSSIONS_MAX_CODES:
        raise HTTPException(
            status_code=400,
            detail=f"한 번에 최대 {DISCUSSIONS_MAX_CODES}개 종목까지 조회할 수 있습니다.",
        )
    if any(not KRX_CODE_PATTERN.fullmatch(code) for code in wanted):
        raise HTTPException(status_code=400, detail="KRX 종목 코드만 조회할 수 있습니다.")

    def load(code: str) -> list[dict]:
        # Naver's classic board exposes fewer than 30 real post rows per page, so a
        # one-page slice can never honour the desk's 30-item request. Read successive
        # cached pages until the requested count is filled, deduplicating by nid at a
        # page boundary in case a newly written post shifted the listing meanwhile.
        posts: list[dict] = []
        seen: set[str] = set()
        page = 1
        while len(posts) < limit and page <= 3:
            rows = board_fetcher.get_board_posts(code, page)
            if not rows:
                break
            for post in rows:
                nid = str(post.get("nid") or "")
                if not nid or nid in seen:
                    continue
                seen.add(nid)
                posts.append(post)
                if len(posts) >= limit:
                    break
            page += 1
        return posts

    with ThreadPoolExecutor(max_workers=DISCUSSIONS_MAX_WORKERS) as pool:
        rows = list(pool.map(load, wanted))
    return {
        "items": {
            code: {"name": get_stock_name(code) or code, "posts": posts}
            for code, posts in zip(wanted, rows)
        }
    }


@router.get("/{code}/board")
def board(code: str, page: int = 1, fresh: bool = Query(False)):
    name = _resolve_name(code)
    posts = board_fetcher.get_board_posts(code, page, fresh=fresh)
    return {"code": code, "name": name, "page": page, "items": posts}


@router.get("/{code}/board/stream")
def board_stream(
    code: str,
    limit: int = Query(50, ge=1, le=50),
    offset: str | None = Query(None, max_length=64),
    fresh: bool = Query(False),
):
    name = _resolve_name(code)
    data = board_fetcher.get_board_stream(code, limit=limit, offset=offset, fresh=fresh)
    return {"code": code, "name": name, **data}


@router.get("/{code}/board/{nid}")
def board_detail(code: str, nid: str):
    _resolve_name(code)
    detail = board_fetcher.get_board_detail(nid)
    if detail is None:
        raise HTTPException(status_code=404, detail="게시글을 찾을 수 없습니다.")
    return detail


@router.get("/{code}/board/{nid}/comments")
def board_comments(code: str, nid: str):
    _resolve_name(code)
    comments = board_fetcher.get_board_comments(nid)
    return {"nid": nid, "items": comments, "count": len(comments)}
