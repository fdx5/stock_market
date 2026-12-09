"""Shared reading of Yahoo Finance's chart payload, including extended hours.

Yahoo's `meta.regularMarketPrice` is the last *regular session* print and nothing
else — during pre- or post-market it keeps reporting the previous close while the
stock is visibly trading elsewhere. Reading only that field is why US names on this
site sat at yesterday's close all through the Korean evening, when Seoul users are
most likely to be looking at them.

There is no `preMarketPrice` in this endpoint's meta (verified against the live
response), so the extended-hours print has to come from the series itself, which
requires `includePrePost=true` on the request. Both callers therefore share the
query params here as well as the parsing.
"""

import datetime as dt
import math
import time

# `includePrePost` is what makes the 04:00-09:30 and 16:00-20:00 ET bars appear in
# the series at all; without it the arrays stop at the regular close.
BASE_PARAMS = {"includePrePost": "true"}


def _last_traded(result: dict) -> tuple[int, float] | None:
    """(timestamp, close) of the most recent bar that actually printed. Yahoo pads
    the series with nulls for minutes with no trades — common in thin pre-market —
    so the last element is frequently not the last price."""
    timestamps = result.get("timestamp") or []
    quote = (result.get("indicators", {}).get("quote") or [{}])[0]
    closes = quote.get("close") or []
    for ts, close in reversed(list(zip(timestamps, closes))):
        try:
            if close is not None and math.isfinite(float(close)) and float(close) > 0:
                return int(ts), float(close)
        except (TypeError, ValueError, OverflowError):
            continue
    return None


def _session_of(ts: int, meta: dict) -> str:
    """Whether `ts` fell in the pre-market window of the period Yahoo currently
    reports. Anything later than the regular close that isn't pre-market is
    post-market — which also gives the right answer over a weekend, when the newest
    bar is Friday's post-market print and `currentTradingPeriod` has already rolled
    forward to Monday."""
    period = meta.get("currentTradingPeriod") or {}
    pre = period.get("pre") or {}
    pre_start, pre_end = pre.get("start"), pre.get("end")
    if pre_start is not None and pre_end is not None and pre_start <= ts < pre_end:
        return "pre"
    return "post"


def extract_quote(result: dict) -> dict | None:
    """price / previous_close / regular_close / session for one chart result, or None
    if the payload can't be read.

    Site convention (2026-12-03, same as Yahoo/Google/Naver): `price` is always the
    regular session's own last print and `previous_close` the regular close before it,
    so the headline price and change never mix sessions. An extended-hours print newer
    than the regular close is carried apart as `extended_price` (with `session` saying
    which window it came from), measured against `regular_close`.

    During pre-market `regularMarketPrice` is the last regular close and `previousClose`
    has NOT rolled forward yet — it still names the close before that one — so
    regular-vs-previous is exactly the last regular session's move, which is what a
    reader sees as the headline until the new session opens.
    """
    meta = result.get("meta") or {}
    regular_price = meta.get("regularMarketPrice")
    previous_close = meta.get("previousClose") or meta.get("chartPreviousClose")
    if regular_price is None or previous_close is None:
        return None

    regular_price = float(regular_price)
    previous_close = float(previous_close)
    if not all(math.isfinite(value) and value > 0 for value in (regular_price, previous_close)):
        return None
    regular_time = meta.get("regularMarketTime")
    latest = _last_traded(result)
    quote = {
        "price": regular_price,
        "previous_close": previous_close,
        "regular_close": regular_price,
        "session": "regular",
        "quote_time": regular_time,
        "extended_price": None,
        "extended_time": None,
    }

    # Only a print *newer* than the regular close is an extended-hours print. This
    # is also what keeps 24h instruments (FX, crypto, futures) on the regular path:
    # their newest bar is the regular-session bar, so they never take this branch.
    if latest is not None and regular_time is not None and latest[0] > int(regular_time):
        ts, price = latest
        if not math.isfinite(price) or price <= 0:
            return None
        if meta.get("instrumentType") in (None, "EQUITY", "ETF"):
            quote.update(session=_session_of(ts, meta), extended_price=price, extended_time=ts)
        else:
            # A 24h instrument's newest bar is its live price, not an extended session.
            quote.update(price=price, regular_close=price, quote_time=ts)
    if meta.get("instrumentType") in (None, "EQUITY", "ETF"):
        _overnight(quote, meta)
    return quote


def _overnight(quote: dict, meta: dict, now: int | None = None) -> None:
    """The 23/5 night session (21:00-04:00 ET, from 2026-12-06) as the extended leg.

    Yahoo's chart has no night bars: its newest bar stays the 19:59 post-market print,
    but `meta.fulldayPrice` follows the night trades. While the exchange clock says the
    night session is on and that price differs from the last regular/post print, it is
    the night print. A name with no night trade yet keeps its post-market print."""
    from app.services.trading_calendar import us_session_at

    full = meta.get("fulldayPrice")
    try:
        full = float(full)
    except (TypeError, ValueError):
        return
    if not math.isfinite(full) or full <= 0:
        return
    at = now or int(time.time())
    if us_session_at(dt.datetime.fromtimestamp(at, dt.timezone.utc)) != "overnight":
        return
    last = quote.get("extended_price") or quote["regular_close"]
    if abs(full - last) < 1e-9:
        return
    quote.update(session="overnight", extended_price=full, extended_time=at)


def extended_fields(regular: float, extended: float | None, session: str, at=None, scale: float = 1) -> dict:
    """The extended-hours leg every quote payload carries beside its regular price.

    `extended_change(_pct)` is measured against the regular close shown as the
    headline, the way Yahoo/Google print "After hours +0.4%". `session` is "regular"
    whenever there is no newer extended print."""
    if not extended or not regular:
        return {"session": "regular", "extended_price": None, "extended_change": None,
                "extended_change_pct": None, "extended_time": None}
    return {"session": session, "extended_price": round(extended * scale, 4),
            "extended_change": round((extended - regular) * scale, 4),
            "extended_change_pct": round((extended / regular - 1) * 100, 2), "extended_time": at}


def live_headline(quote: dict) -> dict:
    """US quotes keep the regular session as the headline (2026-12-07, owner's call).

    Maps, lists and every price card show the regular close against the previous
    regular close, the way Finviz/Investing do. A pre/post print stays apart in
    `extended_*` (measured against that regular close) and is drawn as its own line on
    the stock/ETF detail page. Between 2026-12-04 and 12-07 the extended print replaced
    the headline; `extended_headline` is kept, always False, for the clients reading it."""
    quote["extended_headline"] = False
    return quote


def as_stock_quote(quote: dict) -> dict:
    """The chart and batch paths use identical price/change/session fields.

    `close`/`change`/`change_pct` are the regular session versus the previous regular
    close, always. `extended_*` is the pre/post print versus that regular close, or
    None when there is none newer than the regular close."""
    price, previous = quote["price"], quote["previous_close"]
    extended = quote.get("extended_price")
    session = quote["session"]
    change_pct = round((price / previous - 1) * 100, 2)
    return live_headline({
        "close": round(price, 4),
        "change": round(price - previous, 4),
        "change_pct": change_pct,
        "previous_close": round(previous, 4),
        "regular_close": round(price, 4),
        "regular_change_pct": change_pct,
        **extended_fields(price, extended, session, quote.get("extended_time")),
        "quote_time": quote.get("quote_time"),
        "quote_source": "yahoo_chart",
    })
