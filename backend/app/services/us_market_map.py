from concurrent.futures import ThreadPoolExecutor

from app.data import yahoo_bulk_quote
from app.data.exchange_fetcher import get_usd_krw
from app.data.stock_quote_fetcher import get_stock_quote
from app.data.nasdaq_composite import get_nasdaq_composite_constituents
from app.data.us_index_fetcher import (
    get_dow_constituents,
    get_nasdaq100_constituents,
    get_sp500_constituents,
    get_us_stock_quote,
    market_session,
)
from app.data.us_recent_listings import RECENT_US_LISTINGS
from app.services.cache import cache


def get_sp500_map(limit: int = 503, fresh: bool = False) -> list[dict]:
    return get_sp500_constituents(fresh=fresh)[:limit]


def get_nasdaq100_map(limit: int = 103, fresh: bool = False) -> list[dict]:
    return get_nasdaq100_constituents(fresh=fresh)[:limit]


def get_nasdaq_map(limit: int = 500, fresh: bool = False) -> list[dict]:
    """The NASDAQ Composite's 500 largest listings (see nasdaq_composite)."""
    return get_nasdaq_composite_constituents(limit, fresh=fresh)


def get_dow_map(limit: int = 30, fresh: bool = False) -> list[dict]:
    return get_dow_constituents(fresh=fresh)[:limit]


# Alphabet is one company with two listed share classes, and the index rosters weight
# each class separately. Every heatmap draws it once, as Finviz does: the GOOGL tile,
# sized by both classes together (owner's call, 2026-12-15). The rosters above keep both
# rows — lists and boards rank real listings, and GOOG is still a stock of its own.
ALPHABET_TILE = "GOOGL"
ALPHABET_CLASSES = ("GOOGL", "GOOG")


def one_alphabet_tile(items: list[dict], shown: str = ALPHABET_TILE) -> list[dict]:
    """`items` with Alphabet's two classes merged into the `shown` class's row.

    Only the weight is summed; price, change and market cap (Yahoo reports the whole
    company's on either class) stay the shown class's own. Returns the list unchanged
    when it doesn't carry both, and never edits the cached rows."""
    classes = {it["code"]: it for it in items if it.get("code") in ALPHABET_CLASSES}
    if len(classes) < 2:
        return items
    merged = {**classes[shown], "marcap": sum(it["marcap"] for it in classes.values())}
    out: list[dict] = []
    for it in items:
        if it.get("code") not in ALPHABET_CLASSES:
            out.append(it)
        elif merged is not None:
            out.append(merged)  # where the larger class stood, so weight order holds
            merged = None
    return out


# SK Hynix, standing in as a permanent Information Technology tile on both US maps — an
# explicit, always-on request, not a real index membership: it's KRX-listed, not
# NYSE/NASDAQ, so it can never appear in either scrape above on its own. Kept out of
# get_sp500_map/get_nasdaq100_map themselves (see the two wrappers below) rather than
# added there directly, since get_nasdaq100_map also backs stock_board's Nasdaq board —
# a ranked roster of real constituents, which a synthetic tile has no business joining.
#
# Reads its quote from Yahoo (SKHY, the actual US-listed ADR) rather than the KRX
# common shares (000660) a first pass used — the request was explicit that the change
# shown here should be the ADR's own, the same live/extended-hours source every real
# tile on this map already reads (yahoo_bulk_quote), not a KRW price converted after
# the fact. One name is a one-symbol call to the same batched endpoint the whole
# roster's overlay already makes; no separate fetcher needed.
SKHYNIX_TICKER = "SKHY"
SKHYNIX_KRX_CODE = "000660"
MARKETCAP_BENCHMARK_TICKER = "MU"
TTL_SKHYNIX_SECONDS = 15

# SKHY is an ADR with ten ADSs representing one ordinary share. Yahoo's
# `marketCap` for the new listing applies the ADS price to an issuer-wide share count,
# so it cannot distinguish the KRX capitalization from the separately listed ADRs.
# The Nasdaq offering/listing comprises 177.9m ADSs (17.79m underlying ordinary
# shares). The synthetic tile combines the full domestic capitalization with the
# value of those listed ADSs, as requested.
SKHYNIX_LISTED_ADS = 177_900_000

# The tile's area is (KRX market cap converted to USD + listed ADR capitalization),
# divided by each index's rough aggregate market cap to land in the same "percent of
# the index" units real constituents' weights are already in. There's no true index
# weight for a non-member, so the denominator is an order-of-magnitude estimate.
# Last re-derived 2026-09-24 from MU's live market cap over its map weight.
_SP500_TOTAL_MARKETCAP_USD = 71_000_000_000_000
_NASDAQ100_TOTAL_MARKETCAP_USD = 43_000_000_000_000

# MU's market cap only arrives on the crumbed v7 batch. When Yahoo refuses that
# handshake the tile must still render, so the last cap seen stands in for it.
_last_benchmark_marketcap_usd: float | None = None


def _fetch_skhynix_quote() -> dict | None:
    # These are independent upstreams; fetching them together keeps a cold map request
    # near the latency of one quote instead of the sum of all three timeouts.
    with ThreadPoolExecutor(max_workers=3) as pool:
        adr_future = pool.submit(
            yahoo_bulk_quote.get_quotes, [SKHYNIX_TICKER, MARKETCAP_BENCHMARK_TICKER]
        )
        krx_future = pool.submit(get_stock_quote, SKHYNIX_KRX_CODE)
        fx_future = pool.submit(get_usd_krw)
        us_quotes = adr_future.result()
        quote = us_quotes.get(SKHYNIX_TICKER)
        benchmark_quote = us_quotes.get(MARKETCAP_BENCHMARK_TICKER)
        krx_quote = krx_future.result()
        fx = fx_future.result()

    # The v7 batch needs a crumb, and a refused handshake used to drop the whole tile
    # from both maps. get_us_stock_quote falls through to the crumb-free v8 chart
    # endpoint, the same path the SKHY detail page stays live on.
    if not quote or not quote.get("close"):
        try:
            quote = get_us_stock_quote(SKHYNIX_TICKER, "SK Hynix")
        except Exception:
            quote = None

    global _last_benchmark_marketcap_usd
    benchmark_marketcap_usd = (benchmark_quote or {}).get("market_cap")
    if benchmark_marketcap_usd:
        _last_benchmark_marketcap_usd = benchmark_marketcap_usd
    else:
        benchmark_marketcap_usd = _last_benchmark_marketcap_usd

    if (
        not quote
        or not quote.get("close")
        or not krx_quote
        or not krx_quote.get("marcap")
        or not fx
        or not fx.get("rate")
    ):
        return None
    return {
        **quote,
        "krx_marcap_krw": krx_quote["marcap"],
        "usd_krw": fx["rate"],
        "benchmark_marketcap_usd": benchmark_marketcap_usd,
        "code": SKHYNIX_TICKER,
        # Plain text — the flag marking this as the one Korean name on the map is drawn
        # as an actual /img/flag/kr.svg image on the frontend instead (see
        # MarketMapPage.tsx's tileLabel/SKHY handling), not baked in here as an emoji.
        # A flag emoji depends on the viewer's OS shipping colour flag glyphs at all;
        # Windows' own fonts mostly don't, so it was rendering as bare "KR" letters
        # there rather than a flag.
        "name": "SK Hynix",
        "sector": "Information Technology",
    }


def _get_skhynix_quote() -> dict | None:
    return cache.get_or_set("skhynix_us_map_tile", TTL_SKHYNIX_SECONDS, _fetch_skhynix_quote)


def _skhynix_tile(total_marketcap_usd: float, benchmark_weight: float | None = None) -> dict | None:
    # `_get_skhynix_quote` is cached and returns the SAME dict object on every hit
    # within its TTL — mutating it (e.g. `.pop`) here would corrupt that shared cache
    # entry for every caller after the first, which is exactly what an earlier version
    # of this function did (a `.pop("marcap_usd")` that worked once per TTL window and
    # KeyError'd on every call after, taking down both map endpoints with a 500). This
    # builds a fresh dict instead and never touches the cached one.
    base = _get_skhynix_quote()
    if base is None:
        return None
    tile = {
        k: v
        for k, v in base.items()
        if k not in {"market_cap", "krx_marcap_krw", "usd_krw", "benchmark_marketcap_usd"}
    }
    domestic_marketcap_usd = base["krx_marcap_krw"] / base["usd_krw"]
    adr_marketcap_usd = base["close"] * SKHYNIX_LISTED_ADS
    # The hard-coded aggregate is only a fallback. Index totals move substantially,
    # so infer today's denominator from MU's live market cap and the same index weight
    # already used to size its tile. This keeps SKHY and MU on one comparable scale.
    if benchmark_weight and benchmark_weight > 0 and base["benchmark_marketcap_usd"]:
        total_marketcap_usd = base["benchmark_marketcap_usd"] / (benchmark_weight / 100)
    tile["marcap"] = (domestic_marketcap_usd + adr_marketcap_usd) / total_marketcap_usd * 100
    return tile


def _benchmark_weight(items: list[dict]) -> float | None:
    return next(
        (item["marcap"] for item in items if item.get("code") == MARKETCAP_BENCHMARK_TICKER),
        None,
    )


# New NASDAQ listings that neither scrape carries yet (see us_recent_listings). Unlike
# SKHY these are real US listings, so their weight is just Yahoo's own market cap over
# the same benchmark-derived index total SKHY uses, and they join the NASDAQ board too.
TTL_RECENT_LISTINGS_SECONDS = 15


def _fetch_recent_listing_quotes() -> dict:
    codes = [row["code"] for row in RECENT_US_LISTINGS]
    quotes = yahoo_bulk_quote.get_quotes(codes + [MARKETCAP_BENCHMARK_TICKER])
    benchmark_marketcap_usd = (quotes.get(MARKETCAP_BENCHMARK_TICKER) or {}).get("market_cap")
    global _last_benchmark_marketcap_usd
    if benchmark_marketcap_usd:
        _last_benchmark_marketcap_usd = benchmark_marketcap_usd
    out: dict[str, dict] = {}
    for row in RECENT_US_LISTINGS:
        quote = quotes.get(row["code"])
        # Same crumbless v8 fallback the SKHY tile and every detail page rely on.
        if not quote or not quote.get("close"):
            try:
                quote = get_us_stock_quote(row["code"], row["name"])
            except Exception:
                quote = None
        if quote and quote.get("close"):
            out[row["code"]] = quote
    return {"quotes": out, "benchmark_marketcap_usd": benchmark_marketcap_usd or _last_benchmark_marketcap_usd}


def _get_recent_listing_quotes() -> dict:
    return cache.get_or_set("us_recent_listing_tiles", TTL_RECENT_LISTINGS_SECONDS, _fetch_recent_listing_quotes)


def recent_listing_tiles(
    total_marketcap_usd: float,
    benchmark_weight: float | None = None,
    exclude: set[str] | frozenset[str] = frozenset(),
) -> list[dict]:
    """One map tile per recent listing, in the same shape as a scraped constituent.
    A quote miss drops just that tile for the request, like SKHY's; a ticker the scrape
    already carries (`exclude`) is skipped so it can never appear twice."""
    try:
        base = _get_recent_listing_quotes()
    except Exception:
        return []
    benchmark_marketcap_usd = base.get("benchmark_marketcap_usd")
    if benchmark_weight and benchmark_weight > 0 and benchmark_marketcap_usd:
        total_marketcap_usd = benchmark_marketcap_usd / (benchmark_weight / 100)
    tiles: list[dict] = []
    for row in RECENT_US_LISTINGS:
        quote = base["quotes"].get(row["code"])
        if row["code"] in exclude or not quote:
            continue
        market_cap = quote.get("market_cap") or quote.get("regular_close") or quote["close"]
        if not quote.get("market_cap"):
            market_cap = market_cap * row["shares_outstanding"]
        tiles.append(
            {
                **{k: v for k, v in quote.items() if k not in {"code", "name"}},
                "code": row["code"],
                "name": row["name"],
                "sector": row["sector"],
                "market_cap": market_cap,
                "marcap": market_cap / total_marketcap_usd * 100,
                "listed_on": row["listed_on"],
                "ipo_price": row["ipo_price"],
            }
        )
    return tiles


def _with_extra_tiles(items: list[dict], total_marketcap_usd: float) -> list[dict]:
    weight = _benchmark_weight(items)
    present = {it.get("code") for it in items}
    extra = recent_listing_tiles(total_marketcap_usd, weight, exclude=present)
    skhy = _skhynix_tile(total_marketcap_usd, weight)
    # Keep extra map tiles visible, but distinguish them from the source index
    # roster for breadth comparisons. Never annotate the shared cached rows.
    additions = extra + ([skhy] if skhy else [])
    return items + [dict(tile, map_extra=True) for tile in additions]


def get_sp500_map_with_skhynix(limit: int = 503, fresh: bool = False) -> list[dict]:
    """get_sp500_map, plus SK Hynix's tile — see the note above — and any recent NASDAQ
    listing not yet in the scrape. A quote miss (Yahoo not answering, or a crumb
    handshake failure) just omits that tile for the request rather than failing the
    whole map; it reappears once the miss clears."""
    return _with_extra_tiles(one_alphabet_tile(get_sp500_map(503, fresh=fresh))[:limit], _SP500_TOTAL_MARKETCAP_USD)


def get_nasdaq100_map_with_skhynix(limit: int = 103, fresh: bool = False) -> list[dict]:
    """See get_sp500_map_with_skhynix."""
    return _with_extra_tiles(one_alphabet_tile(get_nasdaq100_map(103, fresh=fresh))[:limit], _NASDAQ100_TOTAL_MARKETCAP_USD)


def get_nasdaq100_map_with_listings(limit: int = 103, fresh: bool = False) -> list[dict]:
    """The Nasdaq-100 roster plus recent NASDAQ listings, without SKHY — for the NASDAQ
    board, which ranks real NASDAQ names and has no place for a synthetic KRX tile."""
    items = get_nasdaq100_map(limit, fresh=fresh)
    present = {it.get("code") for it in items}
    return items + recent_listing_tiles(_NASDAQ100_TOTAL_MARKETCAP_USD, _benchmark_weight(items), exclude=present)


def _recent_listing_sector(ticker: str) -> str | None:
    return next((row["sector"] for row in RECENT_US_LISTINGS if row["code"] == ticker), None)


US_SECTOR_PEER_LIMIT = 40


def _find_sector(items: list[dict], ticker: str) -> str | None:
    return next((it["sector"] for it in items if it["code"] == ticker), None)


def get_us_sector_name(code: str) -> dict:
    """Just the GICS sector name for one US ticker — cheap compared to
    get_us_sector_map, which also sorts/filters the full cohort. Used by /global
    purely to decide whether a sector-specific panel (e.g. the DRAM price panel for
    Information Technology) applies to the selected ticker, without paying for that
    cohort build on every stock view. Reads the same cached constituent snapshots
    get_us_sector_map does, so it costs no extra upstream request either."""
    ticker = code.strip().upper()
    sector = _find_sector(get_sp500_constituents(), ticker)
    if sector is None:
        sector = _find_sector(get_nasdaq100_constituents(), ticker)
    if sector is None and ticker == SKHYNIX_TICKER:
        sector = "Information Technology"
    if sector is None:
        sector = _recent_listing_sector(ticker)
    return {"code": ticker, "sector": sector}


def get_us_sector_map(code: str, limit: int = US_SECTOR_PEER_LIMIT) -> dict:
    """The S&P 500 sector cohort around one US ticker — what /global draws beside its
    chart column, mirroring what market_map.get_sector_map does for the KR dashboard.

    Built by filtering the cached constituent snapshot rather than by its own fetch:
    that single slickcharts request already carries every name's GICS sector, index
    weight and delayed change, and main.py warms it at startup, so the common case
    costs no upstream request at all and every tile here shows the same number
    /sp500-map would for that stock.

    A ticker outside the S&P 500 (a Nasdaq-100-only name) still resolves its sector
    from the Nasdaq-100 snapshot and still gets the S&P cohort back; it just won't be
    among the tiles — the same bargain get_sector_map makes for a small cap below its
    market's ranked window.

    SKHY gets the same standing membership here it has on the two full maps (see
    _skhynix_tile above): neither `ranked` nor the Nasdaq-100 snapshot will ever
    resolve its sector on their own (it's KRX-listed, not a real constituent of
    either), so it's recognized as Information Technology directly — both so its
    own /global page gets a proper cohort (itself included) instead of an empty
    one, and so every OTHER Information Technology stock's cohort gains it as a
    peer, same as the request asked for.
    """
    ticker = code.strip().upper()
    # On GOOG's own page its tile stays GOOG, so the page can mark the stock it is about.
    ranked = one_alphabet_tile(get_sp500_constituents(), ticker if ticker in ALPHABET_CLASSES else ALPHABET_TILE)

    sector = _find_sector(ranked, ticker)
    if sector is None:
        # Only paid for on a miss, which is the minority of /global entries.
        sector = _find_sector(get_nasdaq100_constituents(), ticker)
    if sector is None and ticker == SKHYNIX_TICKER:
        sector = "Information Technology"
    if sector is None:
        sector = _recent_listing_sector(ticker)

    peers = (
        sorted((it for it in ranked if it["sector"] == sector), key=lambda it: it["marcap"], reverse=True)[:limit]
        if sector is not None
        else []
    )
    if sector is not None:
        present = {it["code"] for it in ranked}
        listings = [
            tile
            for tile in recent_listing_tiles(_SP500_TOTAL_MARKETCAP_USD, _benchmark_weight(ranked), exclude=present)
            if tile["sector"] == sector
        ]
        if listings:
            peers = sorted(peers + listings, key=lambda it: it["marcap"], reverse=True)
    if sector == "Information Technology":
        extra = _skhynix_tile(_SP500_TOTAL_MARKETCAP_USD, _benchmark_weight(ranked))
        if extra:
            peers = peers + [extra]

    total_weight = sum(it["marcap"] for it in peers)
    weighted_change = sum(it["change_pct"] * it["marcap"] for it in peers)

    return {
        "code": ticker,
        "index": "S&P500",
        "sector": sector,
        "session": market_session(peers),
        "avg_change_pct": weighted_change / total_weight if total_weight > 0 else 0.0,
        "count": len(peers),
        "items": peers,
    }
