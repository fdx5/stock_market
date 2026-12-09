"""US extended-hours prints from Naver's world-stock API, overnight session included.

Yahoo carries pre-market (04:00-09:30 ET) and after-hours (16:00-20:00 ET) bars but
not the night session: Blue Ocean ATS (20:00-04:00 ET, what Korean brokers sold as
"미국 주간거래") and, from 2026-12-06, the exchanges' own 23/5 night session
(Nasdaq/NYSE Arca 21:00-04:00 ET, trading for the next trade date, with an
20:00-21:00 pause in which Naver sends no `overMarketPriceInfo`; tradingSessionType
"OVERNIGHT"). Investing.com keeps updating its "폐장후" price through that window
and the site stayed on Friday's 20:00 print (2026-12-07). Naver's
`overMarketPriceInfo` names the session and is real time (`delayTime` 0), so the
stock/ETF detail page takes its extended line from here; maps and lists keep the
regular close and never call this.

Nasdaq listings are `NVDA.O`; NYSE and NYSE Arca names are mostly bare (`GME`,
`SPY`) and some `.K`. The code is resolved once through Naver's autocomplete and
cached. Every failure returns None: the caller keeps the Yahoo leg.
"""

from __future__ import annotations

import datetime as dt
import logging
import threading
import time

import requests

log = logging.getLogger(__name__)

BASIC = "https://api.stock.naver.com/stock/{code}/basic"
SEARCH = "https://ac.stock.naver.com/ac"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36"}
TIMEOUT = (3, 5)
# A Naver regular close that differs from ours by more than this is another day's.
CLOSE_TOLERANCE = 0.005

_lock = threading.Lock()
_codes: dict[str, str] = {}
# A ticker Naver doesn't list (e.g. BRK.B) is asked again only after this.
MISS_RETRY_S = 3600
_misses: dict[str, float] = {}


def session_of(kind: str | None) -> str | None:
    """Naver's tradingSessionType as this site's extended session name."""
    kind = (kind or "").upper()
    if "OVERNIGHT" in kind or "NIGHT" in kind or kind.startswith("DAY"):
        return "overnight"
    if "PRE" in kind:
        return "pre"
    if "AFTER" in kind or "POST" in kind:
        return "post"
    return None


def _timestamp(value: str | None) -> int | None:
    try:
        return int(dt.datetime.fromisoformat(value).timestamp()) if value else None
    except ValueError:
        return None


def _basic(code: str) -> dict | None:
    response = requests.get(BASIC.format(code=code), headers=UA, timeout=TIMEOUT)
    if response.status_code != 200:
        return None
    data = response.json()
    return data if isinstance(data, dict) and data.get("closePriceRaw") else None


def _resolve(ticker: str) -> str | None:
    with _lock:
        if ticker in _codes:
            return _codes[ticker]
        if time.monotonic() - _misses.get(ticker, -MISS_RETRY_S) < MISS_RETRY_S:
            return None
    code = None
    try:
        items = requests.get(SEARCH, params={"q": ticker, "target": "stock,etf"}, headers=UA,
                             timeout=TIMEOUT).json().get("items") or []
        code = next((item.get("reutersCode") for item in items
                     if item.get("nationCode") == "USA" and str(item.get("code", "")).upper() == ticker), None)
    except Exception as exc:  # noqa: BLE001 - fall through to the suffix probes
        log.info("naver world search failed for %s (%s)", ticker, type(exc).__name__)
    if not code:
        for candidate in (f"{ticker}.O", ticker, f"{ticker}.K"):
            try:
                if _basic(candidate):
                    code = candidate
                    break
            except Exception:  # noqa: BLE001
                continue
    with _lock:
        if code:
            _codes[ticker] = code
        else:
            _misses[ticker] = time.monotonic()
    return code


def extended(ticker: str, regular_close: float | None) -> dict | None:
    """The newest pre/after/overnight print against `regular_close`, or None.

    None while the regular session trades, when Naver has no print newer than its
    regular close, or when Naver's regular close is not the same day as ours."""
    ticker = ticker.strip().upper()
    if not regular_close or regular_close <= 0:
        return None
    try:
        code = _resolve(ticker)
        data = _basic(code) if code else None
    except Exception as exc:  # noqa: BLE001 - the Yahoo leg stays
        log.info("naver world quote failed for %s (%s)", ticker, type(exc).__name__)
        return None
    if not data or str(data.get("marketStatus") or "").upper() == "OPEN":
        return None
    over = data.get("overMarketPriceInfo") or {}
    session = session_of(over.get("tradingSessionType"))
    try:
        price = float(over.get("overPriceRaw") or over.get("overPrice") or 0)
        naver_close = float(data["closePriceRaw"])
    except (TypeError, ValueError):
        return None
    traded = _timestamp(over.get("localTradedAt"))
    regular_at = _timestamp(data.get("localTradedAt"))
    if not session or price <= 0 or not traded or (regular_at and traded <= regular_at):
        return None
    if abs(naver_close / regular_close - 1) > CLOSE_TOLERANCE:
        return None
    return {
        "session": session,
        "extended_price": round(price, 4),
        "extended_change": round(price - regular_close, 4),
        "extended_change_pct": round((price / regular_close - 1) * 100, 2),
        "extended_time": traded,
        "extended_source": "naver",
    }
