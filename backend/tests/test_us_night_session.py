"""Nasdaq / NYSE Arca 23/5 night session (from 2026-12-06 21:00 ET)."""

import datetime as dt

from app.data import yahoo_quote
from app.services.trading_calendar import ET, us_session_at


def at(y, m, d, hh, mm=0):
    return dt.datetime(y, m, d, hh, mm, tzinfo=ET)


def test_session_clock():
    assert us_session_at(at(2026, 12, 6, 20, 59)) == "closed"  # Sunday before launch
    assert us_session_at(at(2026, 12, 6, 21, 0)) == "overnight"  # launch
    assert us_session_at(at(2026, 12, 7, 3, 59)) == "overnight"
    assert us_session_at(at(2026, 12, 7, 4, 0)) == "pre"
    assert us_session_at(at(2026, 12, 7, 9, 30)) == "regular"
    assert us_session_at(at(2026, 12, 7, 16, 0)) == "post"
    assert us_session_at(at(2026, 12, 7, 20, 30)) == "pause"
    assert us_session_at(at(2026, 12, 8, 21, 0)) == "overnight"
    assert us_session_at(at(2026, 12, 11, 20, 30)) == "closed"  # Friday evening
    assert us_session_at(at(2026, 12, 11, 21, 30)) == "closed"
    assert us_session_at(at(2026, 12, 12, 2, 0)) == "closed"  # Saturday
    assert us_session_at(at(2026, 12, 5, 21, 0)) == "closed"  # Saturday before launch
    assert us_session_at(at(2026, 11, 30, 22, 0)) == "closed"  # before 23/5 existed


def test_session_clock_holiday():
    # Christmas Friday 2026-12-25: closed from Thursday 20:00, no night on the holiday
    # itself (Saturday follows); trading resumes Sunday 21:00 for Monday.
    assert us_session_at(at(2026, 12, 24, 20, 30)) == "closed"
    assert us_session_at(at(2026, 12, 24, 22, 0)) == "closed"
    assert us_session_at(at(2026, 12, 25, 10, 0)) == "closed"
    assert us_session_at(at(2026, 12, 27, 21, 0)) == "overnight"


def chart(full, bar_ts, bar_price, regular=129.86, regular_ts=1796763600):
    return {
        "meta": {"regularMarketPrice": regular, "previousClose": 130.87, "regularMarketTime": regular_ts,
                 "instrumentType": "EQUITY", "fulldayPrice": full,
                 "currentTradingPeriod": {"pre": {"start": 0, "end": 1}}},
        "timestamp": [regular_ts, bar_ts],
        "indicators": {"quote": [{"close": [regular, bar_price]}]},
    }


def test_night_print_from_fullday(monkeypatch):
    night = int(at(2026, 12, 8, 22, 0).timestamp())
    monkeypatch.setattr(yahoo_quote.time, "time", lambda: night)
    q = yahoo_quote.extract_quote(chart(130.27, 1796783998, 130.0016))
    assert q["session"] == "overnight" and q["extended_price"] == 130.27
    assert q["price"] == 129.86  # the headline stays the regular close
    # No night trade yet: the post-market print stays.
    q = yahoo_quote.extract_quote(chart(130.0016, 1796783998, 130.0016))
    assert q["session"] == "post" and q["extended_price"] == 130.0016


def test_no_night_outside_the_window(monkeypatch):
    after = int(at(2026, 12, 8, 18, 0).timestamp())
    monkeypatch.setattr(yahoo_quote.time, "time", lambda: after)
    q = yahoo_quote.extract_quote(chart(130.27, 1796773000, 130.0016))
    assert q["session"] == "post" and q["extended_price"] == 130.0016


def test_map_header_names_the_night_session():
    from app.data.us_index_fetcher import market_session

    rows = [{"session": "post"}, {"session": "post"}, {"session": "overnight"}]
    assert market_session(rows, now=at(2026, 12, 8, 22, 0)) == "overnight"
    assert market_session(rows, now=at(2026, 12, 8, 18, 0)) == "post"
    assert market_session(rows, us_clock=False, now=at(2026, 12, 8, 22, 0)) == "post"
