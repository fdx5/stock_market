"""Public night-futures crawl, shared for all visitors; memory only, no DB writes."""
import datetime as dt
import math
import threading
import time

import requests

from app.services import trading_calendar as calendar

SOURCE_URL = "https://kospi.donkiugi.com/"
FEED_URL = "https://kospi.donkiugi.com/api/quotes.php?action=dashboard"
BACKUP_SOURCE_URL = "https://stockhub.kr/markets"
BACKUP_FEED_URL = "https://stockhub.kr/api/markets/tomorrow-preview"
# Third source. On 2026-12-10 (December contract expiry) both feeds above kept
# serving the expired contract's 12-09 session all night; this one rolled to the
# March contract. It carries price and change against the traded contract's own
# day close, but no chart, so the chart is built from our own polls.
TERTIARY_SOURCE_URL = "https://apt2.me/global_index.jsp"
TERTIARY_FEED_URL = "https://apt2.me/apt/get_realtime_indices.jsp"
TERTIARY_CODE = "EUREX_FBK1"
TERTIARY_REFRESH_SECONDS = 15
REFRESH_SECONDS = 10
BACKUP_REFRESH_SECONDS = 60
LIVE_MAX_AGE = 180
# The crawl's prevClose is the KOSPI200 *spot* close, not the futures day-session
# close, so its change is off by the spot-futures basis (~0.3%) all night. Brokers
# quote the night session against the day futures close, so take that from Naver.
BASE_URL = "https://m.stock.naver.com/api/index/FUT/price?pageSize=5&page=1"
BASE_RETRY_SECONDS = 60
BASE_MAX_GAP = 0.03  # a quarterly roll or a wrong row must not become the baseline
KST = calendar.KST
NIGHT_START = dt.time(18)
NIGHT_END = dt.time(6)
REGULAR_CLOSE = dt.time(15, 45)
_lock = threading.Lock()
_attempted: float | None = None
_latest: dict | None = None
_failed = False
_backup_attempted: float | None = None
_backup: dict | None = None
_tertiary_attempted: float | None = None
_tertiary: dict | None = None
_tertiary_points: list[dict] = []
_bases: dict[str, float] = {}
_base_attempted: dict[str, float] = {}


def _number(value) -> float:
    if isinstance(value, bool):
        raise ValueError("Invalid quote")
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("Invalid quote")
    return value


def _day_futures_close(session_date) -> float | None:
    """Day-session KOSPI200 futures close for the night's session date, cached per date."""
    if not isinstance(session_date, str) or not session_date:
        return None
    if session_date in _bases:
        return _bases[session_date]
    now = time.monotonic()
    last = _base_attempted.get(session_date)
    if last is not None and now - last < BASE_RETRY_SECONDS:
        return None
    _base_attempted[session_date] = now
    try:
        response = requests.get(BASE_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=(3, 5))
        response.raise_for_status()
        for row in response.json():
            if row.get("localTradedAt") == session_date:
                value = _number(str(row["closePrice"]).replace(",", ""))
                if value > 0:
                    _bases.clear()  # one live session at a time
                    _bases[session_date] = value
                    return value
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
        pass
    return None


def _parse(body: dict, base: float | None = None) -> dict:
    row = body["night"]
    price, previous = _number(row["price"]), _number(row["prevClose"])
    if price <= 0 or previous <= 0:
        raise ValueError("Invalid quote")
    base_source = "source_prev_close"
    if base and abs(base / previous - 1) <= BASE_MAX_GAP:
        previous, base_source = base, "day_futures_close"
    # Use the source quote time, never the HTTP request time as a trade timestamp.
    stamp = dt.datetime.fromisoformat(row["updated"])
    stamp = stamp.replace(tzinfo=KST) if stamp.tzinfo is None else stamp.astimezone(KST)
    points = []
    for point in (row.get("points") or [])[-240:]:
        try:
            value = _number(point["v"])
            if value > 0:
                points.append({"date": dt.datetime.fromtimestamp(_number(point["t"]) / 1000, KST).isoformat(), "close": value})
        except (ValueError, TypeError, KeyError, OverflowError, OSError):
            continue
    return {"close": round(price, 4), "change": round(price - previous, 4),
            "change_pct": round((price / previous - 1) * 100, 2),
            "prev_close": round(previous, 4), "base_source": base_source,
            "quote_time": int(stamp.timestamp()), "session_date": row.get("sessionDate"),
            "source_live": row.get("live") is True, "source_stale": body.get("stale") is True,
            "points": points}


def _night_bounds(start_day: dt.date) -> tuple[dt.datetime, dt.datetime]:
    return (dt.datetime.combine(start_day, NIGHT_START, KST),
            dt.datetime.combine(start_day + dt.timedelta(days=1), NIGHT_END, KST))


def _expected_session(now: dt.datetime) -> dt.date:
    start_day = now.date()
    if now.time() < NIGHT_START:
        start_day -= dt.timedelta(days=1)
    while not calendar.is_trading_day(start_day, "KR"):
        start_day -= dt.timedelta(days=1)
    return start_day


def _quote_session(quote: dict, now: dt.datetime) -> dt.date | None:
    session_date = quote.get("session_date")
    stamp = quote.get("quote_time")
    if not isinstance(session_date, str) or stamp is None:
        return None
    try:
        start_day = dt.date.fromisoformat(session_date)
    except ValueError:
        return None
    if not calendar.is_trading_day(start_day, "KR"):
        return None

    start, end = _night_bounds(start_day)
    return start_day if start.timestamp() <= stamp <= min(end.timestamp(), now.timestamp()) else None


def _reference_window(session: dt.date | None, now: dt.datetime) -> dict[str, int] | None:
    """Keep the last print from this night session through the next regular close."""
    if session is None:
        return None

    _, end = _night_bounds(session)
    next_day = calendar.next_trading_day(session, "KR")
    regular_close = dt.datetime.combine(next_day, REGULAR_CLOSE, KST)
    return {"from": int(end.timestamp()), "until": int(regular_close.timestamp())} if now < regular_close else None


def _read_feed(url: str) -> dict:
    response = requests.get(url, headers={"User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache"}, timeout=(3, 5))
    response.raise_for_status()
    return response.json()


def _backup_quote(now: dt.datetime, session: dt.date, night_open: bool) -> dict | None:
    global _backup_attempted, _backup
    clock = time.monotonic()
    if _backup_attempted is None or clock - _backup_attempted >= BACKUP_REFRESH_SECONDS:
        _backup_attempted = clock
        try:
            row = next(row for row in _read_feed(BACKUP_FEED_URL)["koreaSignals"]
                       if row.get("symbol") == "KS200" and row.get("session") == "night")
            price = _number(row["price"])
            start, end = _night_bounds(session)
            points = [point for point in row["sparkPoints"]
                      if start.timestamp() * 1000 <= _number(point["t"]) <= min(end, now).timestamp() * 1000]
            points.sort(key=lambda point: _number(point["t"]))
            if not points or abs(_number(points[-1]["v"]) - price) > 0.005:
                raise ValueError("Backup price has no matching timestamp in the expected session")
            stamp = dt.datetime.fromtimestamp(_number(points[-1]["t"]) / 1000, KST)
            # The backup publishes chart samples and a change against its own baseline.
            # Keep that provenance so the forecasting job can require a primary close.
            quote = _parse({"night": {
                "price": price, "prevClose": price - _number(row["change"]),
                "updated": stamp.isoformat(), "sessionDate": session.isoformat(),
                "points": points,
            }})
            if _backup is None or quote["quote_time"] >= _backup["quote_time"]:
                _backup = {**quote, "source_url": BACKUP_SOURCE_URL}
        except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError, StopIteration, OverflowError, OSError):
            pass
    if _backup and _quote_session(_backup, now) == session:
        return {**_backup, "source_live": night_open, "source_stale": night_open}
    return None


def _tertiary_quote(now: dt.datetime, session: dt.date, night_open: bool) -> dict | None:
    """Live print from the third source, only while the night session is open: its
    timestamp is the poll time, so outside the session it cannot be trusted as a trade."""
    global _tertiary_attempted, _tertiary, _tertiary_points
    if not night_open:
        return None
    clock = time.monotonic()
    if _tertiary_attempted is None or clock - _tertiary_attempted >= TERTIARY_REFRESH_SECONDS:
        _tertiary_attempted = clock
        try:
            response = requests.get(TERTIARY_FEED_URL, headers={
                "User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache", "Referer": TERTIARY_SOURCE_URL}, timeout=(3, 5))
            response.raise_for_status()
            row = next(row for row in response.json() if row.get("code") == TERTIARY_CODE)
            price, change = _number(row["current"]), _number(row["change"])
            stamp = dt.datetime.strptime(str(row["updated_at"])[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST)
            start, end = _night_bounds(session)
            if not (start <= stamp <= min(end, now + dt.timedelta(minutes=2))):
                raise ValueError("Tertiary quote outside the expected session")
            stamp = min(stamp, now)  # a source clock slightly ahead of ours is not a future trade
            if _tertiary_points and _tertiary_points[0]["date"] < start.isoformat():
                _tertiary_points = []
            point = {"date": stamp.isoformat(), "close": round(price, 4)}
            if not _tertiary_points or _tertiary_points[-1]["date"] < point["date"]:
                _tertiary_points = (_tertiary_points + [point])[-1500:]
            quote = _parse({"night": {"price": price, "prevClose": price - change, "updated": stamp.isoformat(),
                                      "sessionDate": session.isoformat(), "live": True, "points": []}})
            _tertiary = {**quote, "base_source": "source_day_close", "points": list(_tertiary_points),
                         "source_url": TERTIARY_SOURCE_URL}
        except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError, StopIteration, OverflowError):
            pass
    if _tertiary and _quote_session(_tertiary, now) == session \
            and now.timestamp() - _tertiary["quote_time"] <= LIVE_MAX_AGE:
        return dict(_tertiary)
    return None


def get_quote() -> dict:
    global _attempted, _latest, _failed
    # One server-wide crawl per 10 seconds, including failures. Concurrent visitors
    # join the same request; a hung source has a bounded timeout and no retry storm.
    with _lock:
        now = time.monotonic()
        now_kst = calendar.now_kst()
        expected = _expected_session(now_kst)
        start, end = _night_bounds(expected)
        night_open = start <= now_kst < end
        if _attempted is None or now - _attempted >= REFRESH_SECONDS:
            _attempted = now
            primary = None
            try:
                payload = _read_feed(FEED_URL)
                quote = _parse(payload, _day_futures_close(payload["night"].get("sessionDate")))
                now_kst = calendar.now_kst()
                if _quote_session(quote, now_kst) is not None:
                    primary = {**quote, "source_url": SOURCE_URL}
            except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError, OverflowError):
                pass

            expected = _expected_session(now_kst)
            start, end = _night_bounds(expected)
            night_open = start <= now_kst < end
            primary_current = (primary is not None and primary["session_date"] == expected.isoformat()
                               and not primary["source_stale"])
            if primary_current and night_open:
                primary_current = primary["source_live"] and now_kst.timestamp() - primary["quote_time"] <= LIVE_MAX_AGE
            elif primary_current:
                primary_current = (not primary["source_live"]
                                   and primary["quote_time"] >= (end - dt.timedelta(hours=1)).timestamp())
            backup = None if primary_current else _backup_quote(now_kst, expected, night_open)
            backup_current = backup is not None and (
                not night_open or now_kst.timestamp() - backup["quote_time"] <= LIVE_MAX_AGE)
            tertiary = None if primary_current or backup_current else _tertiary_quote(now_kst, expected, night_open)
            candidate = primary
            if backup and (primary is None or backup["quote_time"] > primary["quote_time"]):
                candidate = backup
            if tertiary and (candidate is None or tertiary["quote_time"] >= candidate["quote_time"]
                             or candidate["session_date"] != expected.isoformat()):
                candidate = tertiary
            _failed = not primary_current and backup is None and tertiary is None
            if candidate is not None:
                if _latest is None or candidate["quote_time"] >= _latest["quote_time"]:
                    _latest = candidate
                else:
                    _failed = True
        quote = dict(_latest) if _latest else {"close": None, "change": None, "change_pct": None, "quote_time": None, "points": []}
        session = _quote_session(quote, now_kst)
        age = now_kst.timestamp() - quote["quote_time"] if quote["quote_time"] else None
        stale = (_failed or session != expected or bool(quote.get("source_stale"))
                 or (night_open and (age is None or age > LIVE_MAX_AGE or not quote.get("source_live"))))
        return {**quote, "stale": stale, "fetch_failed": _failed,
                "session_state": "open" if night_open and session == expected else "closed",
                "reference_window": _reference_window(session, now_kst),
                "source": "코스피 야간선물", "source_url": quote.get("source_url", SOURCE_URL),
                "refresh_seconds": REFRESH_SECONDS, "checked_at": now_kst.isoformat()}
