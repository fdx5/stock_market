from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from zoneinfo import ZoneInfo

import requests

from app.data import krx_regular

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Referer": "https://finance.naver.com/",
}

KST = ZoneInfo("Asia/Seoul")

# Keeps each batched request's URL (comma-joined codes) a reasonable size.
BULK_CHUNK_SIZE = 50


def _parse_signed(text: str) -> float:
    cleaned = text.replace(",", "").replace("%", "").strip()
    return float(cleaned) if cleaned else 0.0


def _nxt_session(over: dict) -> str:
    kind = str(over.get("tradingSessionType") or "").upper()
    if kind:
        return "pre" if kind.startswith("PRE") else "post"
    stamp = str(over.get("localTradedAt") or "")
    hour = int(stamp[11:13]) if stamp[11:13].isdigit() else datetime.now(KST).hour
    return "pre" if hour < 12 else "post"


def _after_hours_day(data: dict) -> str | None:
    """The trade date whose 15:30 close the row no longer shows, or None.

    From 16:00 the KRX after-hours single-price session (시간외 단일가) moves Naver's
    `closePrice`. A print stamped 15:30-16:00 is still the closing price (the 15:40
    closing-price session trades at it), so it is remembered as that day's close."""
    stamp = str(data.get("localTradedAt") or "")
    day, clock = stamp[:10], stamp[11:16]
    if len(day) != 10 or not clock:
        return None
    if "15:30" <= clock < "16:00":
        try:
            krx_regular.remember(day, data["itemCode"], float(data["closePriceRaw"]))
        except (KeyError, TypeError, ValueError):
            pass
        return None
    return day if clock >= "16:00" or data.get("marketSessionType") == "afterMarket" else None


def _parse_rows(datas: list[dict], *, regular_only: bool = False) -> dict[str, dict]:
    """Naver rows as quotes, with the official KRX close restored after 16:00."""
    after = {d.get("itemCode"): _after_hours_day(d) for d in datas}
    wanted: dict[str, list[str]] = {}
    for code, day in after.items():
        if code and day:
            wanted.setdefault(day, []).append(code)
    official: dict[str, float] = {}
    for day, codes in wanted.items():
        official.update(krx_regular.regular_closes(day, codes))
    quotes = {}
    for data in datas:
        try:
            code = data["itemCode"]
            quotes[code] = _quote_from_data(data, regular_only=regular_only, official_close=official.get(code))
        except (KeyError, TypeError, ValueError):
            # One halted/malformed row must not discard the other 49 live prices.
            continue
    return quotes


def _quote_from_data(data: dict, *, regular_only: bool = False, official_close: float | None = None) -> dict:
    """One Naver realtime row as the site's quote shape.

    Site convention (2026-12-03, as on Naver, Yahoo and Google): `close`/`change`/
    `change_pct`/volume/market cap are always the KRX regular session — the 15:30 close
    once it is over — against the previous KRX close. Korea's NXT alternative exchange
    keeps trading 08:00-08:50 and 15:30-20:00; that print is carried apart as
    `extended_*` (venue NXT), measured against the KRX close shown as the headline.
    Until 2026-12-03 the NXT print replaced the headline after 15:30, so a stock that
    closed +1.19% on KRX read as a faller on this site all evening.
    """
    close_price = float(data["closePriceRaw"])
    change = float(data["compareToPreviousClosePriceRaw"])
    change_pct = float(data["fluctuationsRatioRaw"])
    marcap = float(data["marketValueFullRaw"])
    single_price = None
    if official_close and close_price and official_close != close_price:
        # After 16:00 the feed shows the KRX after-hours single price; restore the
        # official close and keep that print as an extended one if NXT has none.
        previous = close_price - change
        single_price = close_price
        marcap = marcap / close_price * official_close
        close_price = official_close
        change = official_close - previous
        change_pct = round((official_close / previous - 1) * 100, 2) if previous else 0.0
    volume = int(data.get("accumulatedTradingVolumeRaw") or 0)
    turnover = int(data.get("accumulatedTradingValueRaw") or 0)
    traded_at = data.get("localTradedAt")
    # A matching after-hours price does not make the 20:00 print a KRX
    # session timestamp. Keep the date alone when the time isn't known.
    clock = str(traded_at or "")[11:16]
    regular_print = not single_price and "09:00" <= clock <= "15:30" and data.get("marketSessionType") != "afterMarket"
    regular_turnover = turnover if regular_print else None
    regular_quote_time = _timestamp(traded_at) if regular_print else None
    regular_trade_date = str(traded_at)[:10] if clock >= "09:00" and _timestamp(traded_at) else None

    # Size the map by daily KRX + NXT value, independent of the price
    # toggle. The NXT leg alone would underweight dual-listed names.
    combined = (data.get("integratedPriceInfo") or {}).get("accumulatedTradingValueRaw")
    if combined in ("", None) and not data.get("overMarketPriceInfo"):
        combined = turnover
    try:
        integrated_turnover = int(combined) if combined else None
    except (TypeError, ValueError):
        integrated_turnover = None

    extended = {"session": "regular", "extended_price": None, "extended_change": None,
                "extended_change_pct": None, "extended_time": None, "extended_venue": None,
                "extended_volume": None}
    over = None if regular_only else data.get("overMarketPriceInfo")
    # A name NXT does not trade that day still carries an over-market block with
    # overPrice "0". Only NXT's pre (08:00-08:50) and after (15:30-20:00) markets are
    # extended sessions; its main market runs beside KRX.
    kind = str((over or {}).get("tradingSessionType") or "").upper()
    in_extended = kind in ("PRE_MARKET", "AFTER_MARKET") or (not kind and data.get("marketStatus") != "OPEN")
    # Overnight (about 07:00-08:00) NXT's block is reset to PREOPEN with the new day's
    # base price, which is the KRX close, while the row still carries the previous
    # evening's last print (NXT 20:00). That base is not a trade: keep the last print
    # (2026-12-07 owner report: the site showed the KRX close instead of NXT's).
    row_after_hours = data.get("marketSessionType") == "afterMarket" or str(traded_at or "")[11:16] >= "16:00"
    if over and row_after_hours and str(over.get("overMarketStatus") or "").upper() == "PREOPEN" and not kind:
        over = None
    if over and in_extended and _parse_signed(over.get("overPrice") or "0") > 0 and close_price > 0:
        over_price = _parse_signed(over["overPrice"])
        extended = {
            "session": _nxt_session(over),
            "extended_price": over_price,
            "extended_change": over_price - close_price,
            "extended_change_pct": round((over_price / close_price - 1) * 100, 2),
            "extended_time": _timestamp(over.get("localTradedAt")),
            "extended_venue": "NXT",
            "extended_volume": int(over.get("accumulatedTradingVolumeRaw") or 0),
        }

    if extended["extended_price"] is None and single_price and not regular_only:
        extended = {
            "session": "post",
            "extended_price": single_price,
            "extended_change": single_price - close_price,
            "extended_change_pct": round((single_price / close_price - 1) * 100, 2),
            "extended_time": _timestamp(traded_at),
            # KRX's after-hours single price ends at 18:00; a later print is NXT's.
            "extended_venue": "NXT" if str(traded_at or "")[11:16] >= "18:00" else "KRX",
            "extended_volume": None,
        }

    # Outside KRX hours the headline is the price trading now (owner's call, 2026-12-04):
    # NXT pre (08:00-08:50) / after (15:30-20:00), or the KRX after-hours single price,
    # against the previous day's KRX close — the whole day's move, as NXT and Naver
    # count it. Before 09:00 Naver resets the regular row to that close with a 0 change,
    # so without this every map read flat. The KRX session itself stays in
    # `regular_close`/`regular_change_pct`, and `extended_*` keeps the leg against it.
    regular_close, regular_change_pct = close_price, change_pct
    quote_source, extended_headline = "naver_regular", False
    # Naver keeps marketStatus "OPEN" through the after-hours sessions, so only a
    # pre-market block seen while KRX is already open (a stale 08:50 print) is skipped.
    stale_pre = extended["session"] == "pre" and data.get("marketStatus") == "OPEN"
    if extended["extended_price"] is not None and not stale_pre:
        live = extended["extended_price"]
        previous = close_price - change
        if close_price:
            marcap = marcap / close_price * live
        close_price, change = live, live - previous
        change_pct = round((live / previous - 1) * 100, 2) if previous else 0.0
        if extended["extended_venue"] == "NXT" and over:
            volume = extended["extended_volume"] or 0
            turnover = int((over or {}).get("accumulatedTradingValueRaw") or 0)
            traded_at = (over or {}).get("localTradedAt") or traded_at
        quote_source, extended_headline = ("naver_nxt" if extended["extended_venue"] == "NXT" else "krx_single"), True

    return {
        "code": data["itemCode"],
        "name": data["stockName"],
        "close": close_price,
        "change": change,
        "change_pct": change_pct,
        "previous_close": close_price - change,
        "marcap": marcap,
        "volume": volume,
        "turnover": turnover,
        "regular_turnover": regular_turnover,
        "integrated_turnover": integrated_turnover,
        "regular_trade_date": regular_trade_date,
        "regular_quote_time": regular_quote_time,
        "quote_time": _timestamp(traded_at),
        "quote_source": quote_source,
        "regular_close": regular_close,
        "regular_change_pct": regular_change_pct,
        "extended_headline": extended_headline,
        **extended,
        "open": float(data.get("openPriceRaw") or 0),
        "high": float(data.get("highPriceRaw") or 0),
        "low": float(data.get("lowPriceRaw") or 0),
    }


def _timestamp(value) -> float | None:
    try:
        return datetime.fromisoformat(value).timestamp() if value else None
    except (TypeError, ValueError):
        return None


def get_stock_quote(code: str) -> dict | None:
    """Live KRX price + market cap for one stock, with the NXT print beside it."""
    url = f"https://polling.finance.naver.com/api/realtime/domestic/stock/{code}"
    try:
        resp = requests.get(url, headers=HEADERS, timeout=4)
        resp.raise_for_status()
        return next(iter(_parse_rows(resp.json()["datas"][:1]).values()), None)
    except Exception:
        return None


def get_regular_quote(code: str) -> dict | None:
    """The KRX regular-session quote only (the 15:30 close once the session is over)."""
    url = f"https://polling.finance.naver.com/api/realtime/domestic/stock/{code}"
    try:
        resp = requests.get(url, headers=HEADERS, timeout=4)
        resp.raise_for_status()
        return next(iter(_parse_rows(resp.json()["datas"][:1], regular_only=True).values()), None)
    except Exception:
        return None


def _fetch_quotes_chunk(codes: list[str], regular_only: bool = False) -> dict[str, dict]:
    url = f"https://polling.finance.naver.com/api/realtime/domestic/stock/{','.join(codes)}"
    resp = requests.get(url, headers=HEADERS, timeout=4)
    resp.raise_for_status()
    return _parse_rows(resp.json().get("datas", []), regular_only=regular_only)


def get_stock_quotes_bulk(codes: list[str], regular_only: bool = False) -> dict[str, dict]:
    """Live KRX quotes (NXT print beside each) for many codes in one batch of requests, keyed by code.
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
