from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

from app.data import yahoo_quote
from app.services.cache import cache

# Shared single-flight cache bounds upstream requests across all visitors.
# Expire just before the 5s browser poll, accounting for request latency.
TTL_TICKER_SECONDS = 4

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
}

# Yahoo Finance's unofficial chart API, keyed by its own ticker symbols — the only
# no-auth source that covers FX, commodities futures, and crypto uniformly.
SYMBOLS = [
    {"symbol": "CL=F", "label": "WTI Crude"},
    {"symbol": "KRW=X", "label": "USD/KRW"},
    # Cross rates the macro strip cycles through next to USD/KRW. JPY is quoted per
    # 100 yen (Korean convention) — Yahoo reports it per 1 yen, so scale price and
    # every derived number by 100. These, USD/KRW above, and the two metals at the
    # bottom of the list ride the ticker payload for the macro strip only —
    # MarketTickerBar filters them back out of the scrolling belt.
    {"symbol": "JPYKRW=X", "label": "JPY/KRW", "scale": 100},
    {"symbol": "EURKRW=X", "label": "EUR/KRW"},
    {"symbol": "GBPKRW=X", "label": "GBP/KRW"},
    # The three US benchmarks the way the news quotes them: Dow, S&P 500 and the
    # NASDAQ Composite ("나스닥"). The Nasdaq-100 stays for its futures and maps.
    {"symbol": "^DJI", "label": "Dow Jones"},
    {"symbol": "^GSPC", "label": "S&P 500"},
    {"symbol": "^IXIC", "label": "Nasdaq"},
    {"symbol": "^NDX", "label": "Nasdaq 100"},
    {"symbol": "YM=F", "label": "Dow Futures", "currency": "pt"},
    {"symbol": "ES=F", "label": "S&P 500 Futures", "currency": "pt"},
    {"symbol": "NQ=F", "label": "Nasdaq 100 Futures", "currency": "pt"},
    {"symbol": "NVDA", "label": "NVIDIA"},
    # SK Hynix's US ADR migrated off "SKHYV" on 2026-07-10 — that symbol's Yahoo
    # quote froze at its last trade instead of erroring, so the ticker card kept
    # rendering with a stale price/flat 0.00% and an empty chart instead of failing
    # loudly. "SKHY" is the actively-quoted successor.
    {"symbol": "SKHY", "label": "SK Hynix"},
    {"symbol": "MU", "label": "Micron Technology"},
    {"symbol": "AVGO", "label": "Broadcom"},
    {"symbol": "INTC", "label": "Intel"},
    {"symbol": "AMD", "label": "AMD"},
    {"symbol": "AAPL", "label": "Apple"},
    {"symbol": "GOOGL", "label": "Alphabet (Google)"},
    {"symbol": "MSFT", "label": "Microsoft"},
    {"symbol": "META", "label": "Meta"},
    {"symbol": "TSLA", "label": "Tesla"},
    {"symbol": "SPCX", "label": "SpaceX"},
    # Listed on NASDAQ 2026-11-19 (IPO $83).
    {"symbol": "ANT", "label": "Anthropic"},
    {"symbol": "BTC-USD", "label": "Bitcoin"},
    {"symbol": "ETH-USD", "label": "Ethereum"},
    {"symbol": "XRP-USD", "label": "Ripple"},
    {"symbol": "GC=F", "label": "Gold"},
    {"symbol": "SI=F", "label": "Silver"},
]


# A sparkline needs a shape, not just a couple of dots. Early in a pre-market
# session "1d" holds only the handful of bars printed since 04:00 ET, so anything
# under this count gets refetched over a wider window.
MIN_SPARKLINE_POINTS = 12


def _fetch_closes(symbol: str, range_: str) -> list[float]:
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    params = {"interval": "15m", "range": range_, **yahoo_quote.BASE_PARAMS}
    resp = requests.get(url, headers=HEADERS, params=params, timeout=4)
    resp.raise_for_status()
    result = resp.json()["chart"]["result"][0]
    closes = result.get("indicators", {}).get("quote", [{}])[0].get("close") or []
    return [round(float(c), 4) for c in closes if c is not None]


def _fetch_one(entry: dict) -> dict | None:
    symbol = entry["symbol"]
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    try:
        # Read the latest minute in pre/post trading rather than a 15-minute bar.
        params = {"interval": "1m", "range": "1d", **yahoo_quote.BASE_PARAMS}
        resp = requests.get(url, headers=HEADERS, params=params, timeout=4)
        resp.raise_for_status()
        result = resp.json()["chart"]["result"][0]
        meta = result["meta"]
        # Extended hours included: the US equities on this belt (NVDA, AAPL, TSLA, ...)
        # otherwise froze at the previous close for the whole Korean evening. The
        # FX/futures/crypto entries are unaffected — they have no pre/post session, so
        # extract_quote returns them on the regular path.
        quote = yahoo_quote.extract_quote(result)
        if quote is None:
            return None
        # Some FX crosses (notably JPY/KRW) are shown on a scaled basis — apply it
        # uniformly to price, previous close, and every sparkline point so the change
        # amount stays consistent with the displayed price (change_pct is unaffected).
        scale = entry.get("scale", 1)
        price, prev_close = quote["price"] * scale, quote["previous_close"] * scale

        closes = result.get("indicators", {}).get("quote", [{}])[0].get("close") or []
        points = [round(float(c) * scale, 4) for c in closes if c is not None]

        # Two cases land here. Futures (GC=F, SI=F, CL=F, ...) report an empty "1d"
        # series whenever today's session hasn't traded yet (e.g. the weekend gap
        # before Globex reopens) — unlike equities/FX, Yahoo doesn't fall back to the
        # last completed session for them. And a US equity a few minutes into
        # pre-market has only those few minutes in "1d". Either way, widen the window
        # so the card gets a real trend line instead of a stub.
        if len(points) < MIN_SPARKLINE_POINTS:
            try:
                points = [round(c * scale, 4) for c in _fetch_closes(symbol, "5d")[-96:]]
            except Exception:
                pass

        regular_price, extended_headline = price, False
        if quote.get("extended_price") and quote["session"] in ("pre", "post"):
            # Outside US regular hours the belt shows the price trading now (2026-12-04):
            # pre-market against the last close, after-hours against the close before it.
            if quote["session"] == "pre":
                prev_close = price
            price, extended_headline = quote["extended_price"] * scale, True
        change = float(price) - float(prev_close)
        change_pct = (change / prev_close * 100) if prev_close else 0.0
        return {
            "extended_headline": extended_headline,
            "regular_close": round(float(regular_price), 4),
            "regular_change_pct": round((regular_price / (quote["previous_close"] * scale) - 1) * 100, 2) if quote["previous_close"] else None,
            "symbol": symbol,
            "label": entry["label"],
            "price": round(float(price), 4),
            "change": round(change, 4),
            "change_pct": round(change_pct, 2),
            "points": points,
            "currency": entry.get("currency") or meta.get("currency") or "USD",
            "quote_time": quote.get("quote_time"),
            **yahoo_quote.extended_fields(quote["price"], quote.get("extended_price"), quote["session"],
                                          quote.get("extended_time"), scale),
        }
    except Exception:
        return None


def _fetch_all() -> list[dict]:
    results: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=len(SYMBOLS)) as executor:
        futures = {executor.submit(_fetch_one, entry): entry for entry in SYMBOLS}
        for future in as_completed(futures):
            data = future.result()
            if data:
                results[data["symbol"]] = data

    # Keep the declared order regardless of which request finished first, so the
    # ticker's left-to-right sequence stays stable across refreshes.
    if not results:
        raise RuntimeError("No market ticker quotes received")
    return [results[entry["symbol"]] for entry in SYMBOLS if entry["symbol"] in results]


def get_market_ticker() -> list[dict]:
    # Deliver the refresh in this response instead of returning an expired value
    # and making the browser wait for another poll. Single-flighted per key, so
    # concurrent visitors share one upstream fetch without blocking other keys.
    return cache.get_or_set("market_ticker", TTL_TICKER_SECONDS, _fetch_all, allow_stale=False)
