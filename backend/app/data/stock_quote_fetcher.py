from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

import requests

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Referer": "https://finance.naver.com/",
}

# Keeps each batched request's URL (comma-joined codes) a reasonable size.
BULK_CHUNK_SIZE = 50


def _parse_signed(text: str) -> float:
    cleaned = text.replace(",", "").replace("%", "").strip()
    return float(cleaned) if cleaned else 0.0


def _quote_from_data(data: dict, *, regular_only: bool = False) -> dict:
    """Korea's NXT alternative exchange keeps trading before 09:00 and after 15:30,
    which moves market cap outside the regular KRX session — but that continued
    trading only shows up in `overMarketPriceInfo`, not in the regular
    closePrice/marketValueFull fields (which freeze at the 15:30 close). Whenever the
    regular session isn't open, we prefer NXT's price over the frozen regular-session
    figure — including once the NXT after-market session itself has closed for the
    day (overMarketStatus flips to "CLOSE" at 20:00), so the display keeps showing
    that final NXT price through the evening instead of reverting to the stale 15:30
    close. It only stops applying once the regular session reopens the next morning."""
    close_price = float(data["closePriceRaw"])
    change = float(data["compareToPreviousClosePriceRaw"])
    change_pct = float(data["fluctuationsRatioRaw"])
    marcap = float(data["marketValueFullRaw"])
    shares = marcap / close_price if close_price else 0.0

    volume = int(data.get("accumulatedTradingVolumeRaw") or 0)
    turnover = int(data.get("accumulatedTradingValueRaw") or 0)
    traded_at = data.get("localTradedAt")
    quote_source = "naver_regular"

    over = None if regular_only else data.get("overMarketPriceInfo")
    # A name NXT does not trade that day still carries an over-market block, with
    # overPrice "0" and a "+100%" change Naver derives from that zero. Taking it would
    # print a 0-won price at the top of every gainers list, so an NXT quote with no
    # price is ignored and the regular-session close stands.
    if over and data.get("marketStatus") != "OPEN" and _parse_signed(over.get("overPrice") or "0") > 0:
        over_price = _parse_signed(over["overPrice"])
        change = _parse_signed(over["compareToPreviousClosePrice"])
        change_pct = _parse_signed(over["fluctuationsRatio"])
        close_price = over_price
        marcap = shares * over_price
        # Naver carries a separate accumulated tape for NXT. Pairing the NXT price
        # above with the regular KRX volume below produced a fictitious turnover — and
        # before 09:00 the regular fields are empty, so every pre-market name had zero
        # volume. Once we choose the over-market quote, all session-dependent fields
        # must come from that same object.
        volume = int(over.get("accumulatedTradingVolumeRaw") or 0)
        turnover = int(over.get("accumulatedTradingValueRaw") or 0)
        traded_at = over.get("localTradedAt") or traded_at
        quote_source = "naver_nxt"

    try:
        quote_time = datetime.fromisoformat(traded_at).timestamp() if traded_at else None
    except (TypeError, ValueError):
        quote_time = None

    return {
        "code": data["itemCode"],
        "name": data["stockName"],
        "close": close_price,
        "change": change,
        "change_pct": change_pct,
        "marcap": marcap,
        "volume": volume,
        "turnover": turnover,
        "quote_time": quote_time,
        "quote_source": quote_source,
        "open": float(data.get("openPriceRaw") or 0),
        "high": float(data.get("highPriceRaw") or 0),
        "low": float(data.get("lowPriceRaw") or 0),
    }


def get_stock_quote(code: str) -> dict | None:
    """Live, NXT-aware price + market cap for one stock."""
    url = f"https://polling.finance.naver.com/api/realtime/domestic/stock/{code}"
    try:
        resp = requests.get(url, headers=HEADERS, timeout=4)
        resp.raise_for_status()
        return _quote_from_data(resp.json()["datas"][0])
    except Exception:
        return None


def get_regular_quote(code: str) -> dict | None:
    """The KRX regular-session quote only (the 15:30 close once the session is over)."""
    url = f"https://polling.finance.naver.com/api/realtime/domestic/stock/{code}"
    try:
        resp = requests.get(url, headers=HEADERS, timeout=4)
        resp.raise_for_status()
        return _quote_from_data(resp.json()["datas"][0], regular_only=True)
    except Exception:
        return None


def _fetch_quotes_chunk(codes: list[str], regular_only: bool = False) -> dict[str, dict]:
    url = f"https://polling.finance.naver.com/api/realtime/domestic/stock/{','.join(codes)}"
    resp = requests.get(url, headers=HEADERS, timeout=4)
    resp.raise_for_status()
    datas = resp.json().get("datas", [])
    quotes = {}
    for data in datas:
        try:
            quotes[data["itemCode"]] = _quote_from_data(data, regular_only=regular_only)
        except (KeyError, TypeError, ValueError):
            # One halted/malformed row must not discard the other 49 live prices.
            continue
    return quotes


def get_stock_quotes_bulk(codes: list[str], regular_only: bool = False) -> dict[str, dict]:
    """Live, NXT-aware quotes for many codes in one batch of requests, keyed by code.
    Used to overlay real-time price/change/marcap onto listings (KOSPI MAP, the
    dashboard's top-50 table) whose ranking data otherwise comes from a scrape that
    freezes at the 15:30 regular-session close. A failed chunk is dropped rather than
    failing the whole batch — callers should treat this as a best-effort overlay."""
    unique_codes = list(dict.fromkeys(codes))
    chunks = [unique_codes[i : i + BULK_CHUNK_SIZE] for i in range(0, len(unique_codes), BULK_CHUNK_SIZE)]
    if not chunks:
        return {}

    quotes: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=min(8, len(chunks))) as pool:
        futures = {pool.submit(_fetch_quotes_chunk, chunk, regular_only): chunk for chunk in chunks}
        failed_chunks: list[list[str]] = []
        for future in as_completed(futures):
            try:
                quotes.update(future.result())
            except Exception:
                failed_chunks.append(futures[future])

    # One immediate retry is enough to recover a transient chunk timeout without
    # multiplying normal traffic. Partial success is still useful to a top-ten rank;
    # total failure raises so TTLCache keeps the last known-good quote set instead of
    # replacing it with an empty dictionary for the full cache window.
    for chunk in failed_chunks:
        try:
            quotes.update(_fetch_quotes_chunk(chunk, regular_only))
        except Exception:
            continue
    if unique_codes and not quotes:
        raise RuntimeError("Naver bulk quote returned no rows")
    return quotes
