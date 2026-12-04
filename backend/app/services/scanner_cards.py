"""Public leaders and published 52-week ranges for the Command Home scanner."""
import math
from concurrent.futures import ThreadPoolExecutor

import requests

from app.data import korea_fundamentals_fetcher as naver
from app.data import yahoo_bulk_quote
from app.data.naver_price_fetcher import fetch_kosdaq_turnover_page
from app.services.cache import cache
from app.services.us_market_map import get_dow_map, get_nasdaq100_map, get_nasdaq_map

# US scanner markets and the roster each ranks. The Composite is ranked over its
# 100 largest names: turnover beyond them never reaches the top six.
# Looked up at call time, so the module-level names stay the single point to patch.
_US_ROSTERS = {"nasdaq100": lambda: get_nasdaq100_map(), "nasdaq": lambda: get_nasdaq_map(100), "dow": lambda: get_dow_map()}

FIELDS = ("code", "name", "close", "change", "change_pct", "marcap", "market_cap")


def _nasdaq_turnover(row: dict) -> float:
    # The feed supplies regular-session volume, even when close is an extended quote.
    price, volume = row.get("regular_close") or row.get("close"), row.get("volume")
    if not price or not volume or not math.isfinite(price) or not math.isfinite(volume) or price <= 0 or volume <= 0:
        return 0
    return price * volume


def _volume_quotes(codes: list[str]) -> dict[str, dict]:
    return yahoo_bulk_quote.get_quotes(codes)


def _us_ranked(market: str) -> tuple[str, list[tuple[float, dict]]]:
    rows = _US_ROSTERS[market]()
    ranked = [(_nasdaq_turnover(row), row) for row in rows]
    if any(turnover > 0 for turnover, _ in ranked):
        return "turnover", ranked
    # The chart fallback carries no volume; fill it from the bulk quote feed.
    try:
        quotes = cache.get_or_set(f"scanner_leaders:{market}:volumes", 600,
                                  lambda: _volume_quotes([row["code"] for row in rows]))
    except Exception:
        quotes = {}
    merged = []
    for row in rows:
        quote = quotes.get(row["code"]) or {}
        merged.append({**row, "volume": row.get("volume") or quote.get("volume"),
                       "regular_close": row.get("regular_close") or quote.get("regular_close")})
    ranked = [(_nasdaq_turnover(row), row) for row in merged]
    if any(turnover > 0 for turnover, _ in ranked):
        return "turnover", ranked
    # Last resort: the index weight, labelled as such by the caller.
    return "marcap", [(float(row.get("marcap") or 0), row) for row in rows]


def _leaders(market: str) -> dict:
    basis = "turnover"
    if market == "kosdaq":
        rows = fetch_kosdaq_turnover_page()
        ranked = [(row["turnover"], row) for row in rows]
    else:
        basis, ranked = _us_ranked(market)

    seen: set[str] = set()
    items = []
    for turnover, row in sorted(ranked, key=lambda pair: (-pair[0], pair[1]["code"])):
        if not math.isfinite(turnover) or turnover <= 0 or row["code"] in seen:
            continue
        seen.add(row["code"])
        items.append({field: row.get(field) for field in FIELDS})
        if len(items) == 6:
            break
    if not items:
        raise ValueError("market turnover unavailable")
    return {"basis": basis, "items": items}


def get_scanner_leaders(market: str) -> dict:
    return cache.get_or_set(f"scanner_leaders:{market}", 45, lambda: _leaders(market))


def _published_range(code: str, market: str) -> dict:
    """Read the quote provider's published values, including after-hours highs/lows."""
    if market == "kr":
        response = requests.get(naver.INTEGRATION_URL.format(code=code), headers=naver.HEADERS, timeout=(3, 5))
        response.raise_for_status()
        fields = {row.get("code"): row.get("value") for row in response.json().get("totalInfos", [])}
        low = naver._number(fields.get("lowPriceOf52Weeks"))
        high = naver._number(fields.get("highPriceOf52Weeks"))
    else:
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{code.replace('.', '-')}"
        response = requests.get(url, params={"range": "1d", "interval": "1d"},
                                headers={"User-Agent": naver.HEADERS["User-Agent"]}, timeout=(3, 5))
        response.raise_for_status()
        meta = response.json()["chart"]["result"][0]["meta"]
        low, high = meta.get("fiftyTwoWeekLow"), meta.get("fiftyTwoWeekHigh")
    if not all(isinstance(value, (int, float)) and math.isfinite(value) and value > 0 for value in (low, high)) or low > high:
        raise ValueError("incomplete 52-week range")
    return {"week52_low": low, "week52_high": high}


def get_scanner_ranges(codes: list[str], market: str) -> dict[str, dict]:
    def load(code: str) -> dict | None:
        try:
            return cache.get_or_set(f"scanner_range:{market}:{code}", 300, lambda: _published_range(code, market))
        except (requests.RequestException, KeyError, IndexError, TypeError, ValueError):
            return None

    with ThreadPoolExecutor(max_workers=6) as pool:
        return {code: value for code, value in zip(codes, pool.map(load, codes)) if value is not None}
