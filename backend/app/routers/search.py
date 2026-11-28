from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Query

from app.data import kr_etf_directory, us_listing_directory
from app.data.universe import get_stock_market, search_stocks
from app.data.us_company_korean_names import KOREAN_NAMES
from app.data.us_universe import get_us_stock_item, search_us_stocks
from app.schemas import StockSearchResult
from app.services import stock_search_store
from app.services.cache import cache
from app.services.etf_market import search_etfs
from app.services.us_market_map import get_nasdaq100_map

router = APIRouter()

# The same rolling window the admin dashboard ranks stocks over, so "popular now"
# means the same thing on both surfaces.
POPULAR_WINDOW = timedelta(hours=24)
# A visitor-facing ranking doesn't need to move on every single view, and this is a
# GROUP BY over the whole retention window — one query per minute, shared by everyone.
TTL_POPULAR_SECONDS = 600  # GROUP BY over 24h of searches on Turso; a 10-minute ranking is fresh enough


@router.get("/search", response_model=list[StockSearchResult])
def search(q: str = Query(..., min_length=1), limit: int = 30, include_etf: bool = False,
           scope: str | None = Query(None, pattern="^(kospi|kosdaq|nasdaq100)$")):
    if scope in ("kospi", "kosdaq"):
        return search_stocks(q, limit=limit, market=scope.upper())
    if scope == "nasdaq100":
        needle = q.strip().casefold()
        matches = []
        for row in get_nasdaq100_map() if needle else []:
            code, name = row["code"], row["name"]
            if any(needle in field.casefold() for field in (code, name, KOREAN_NAMES.get(code, ""))):
                matches.append({"code": code, "name": name, "market": "US"})
        return sorted(matches, key=lambda row: (row["code"].casefold() != needle,
                                               not row["code"].casefold().startswith(needle)))[:limit]
    # ETF matches lead when present so an exact code such as SPY or 069500 cannot be
    # crowded out by a large stock result set. The asset marker lets /stock/:code
    # select the ETF-specific detail case after the user chooses the result.
    etf_results = search_etfs(q, limit=limit) if include_etf else []
    remaining = limit - len(etf_results)
    kr_results = search_stocks(q, limit=remaining) if remaining > 0 else []
    remaining -= len(kr_results)
    if include_etf and remaining > 0:
        # Every other KRX ETF (about 1,200), after the curated funds and KR stocks.
        curated_kr = {r["code"] for r in etf_results if r["market"] == "KR"}
        kr_etfs = [
            {"code": row["code"], "name": row["name"], "market": "KR", "asset_type": "ETF"}
            for row in kr_etf_directory.search(q, remaining + len(curated_kr))
            if row["code"] not in curated_kr
        ][:remaining]
        kr_results += kr_etfs
        remaining -= len(kr_etfs)
    us_results = search_us_stocks(q, limit=remaining) if remaining > 0 else []
    # The full US listing also carries the curated ETFs; keep the curated entry once.
    curated = {(r["code"], r["market"]) for r in etf_results}
    us_results = [r for r in us_results if (r["code"], r["market"]) not in curated]
    results = etf_results + kr_results + us_results
    # A typed ticker (ADI, TC) must lead even when longer names merely contain it.
    exact = q.strip().upper()
    norm = exact.replace(".", "-")
    if not any(r["code"].upper().replace(".", "-") == norm for r in results):
        # Short tickers (MP, MIC) can be crowded out of the limit by name matches.
        listed = us_listing_directory.lookup(norm)
        if listed:
            hit = {"code": listed["code"], "name": listed["name"], "market": "US"}
            if listed["etf"]:
                hit["asset_type"] = "ETF"
            results = [hit, *results[: max(0, limit - 1)]]
    return sorted(results, key=lambda r: r["code"].upper().replace("-", ".") != exact.replace("-", "."))


def _resolve_market(code: str) -> str:
    """The search log mixes KR codes with US tickers (the /global page records views
    through the same tracker), and the client routes on this field — a US ticker
    labelled KOSPI would send the visitor to a KR detail view that can't resolve it.
    The code shape is the tiebreaker for anything neither universe knows yet: KR
    codes are always six digits, US tickers never are."""
    kr_market = get_stock_market(code)
    if kr_market:
        return kr_market
    if get_us_stock_item(code):
        return "US"
    return "KOSPI" if code.isdigit() and len(code) == 6 else "US"


# One pool, deep enough that filtering it by market still fills a strip.
#
# The ranking is overwhelmingly KR — this is a KR-first site and the log reflects
# that — so a US-only view taken from the top 20 is usually empty. Ranking 200 and
# filtering afterwards is what lets the global page show a US strip at all, and it
# costs nothing extra: the query is the same GROUP BY over the same window, and one
# cached pool now serves every (limit, market) combination the clients ask for
# instead of one cache entry per limit.
POPULAR_POOL = 200


def _load_popular_pool() -> list[dict]:
    since = (datetime.now(timezone.utc) - POPULAR_WINDOW).isoformat()
    return [
        {**row, "market": _resolve_market(row["code"])}
        for row in stock_search_store.top_searches(since, POPULAR_POOL)
    ]


@router.get("/search/popular")
def popular(
    limit: int = Query(8, ge=1, le=20),
    market: str | None = Query(
        None,
        description='Restrict to one side: "US" for US tickers, "KR" for KOSPI/KOSDAQ. '
        "Omitted returns the combined ranking, which is what the KR surfaces want.",
    ),
):
    """Most-viewed stocks across all visitors in the last 24h — the data behind the
    "실시간 인기 종목" strips, from the same table the admin ranking uses."""
    pool = cache.get_or_set("popular_searches:pool", TTL_POPULAR_SECONDS, _load_popular_pool)

    wanted = (market or "").strip().upper()
    if wanted == "US":
        pool = [row for row in pool if row["market"] == "US"]
    elif wanted == "KR":
        pool = [row for row in pool if row["market"] != "US"]

    return {"items": pool[:limit]}
