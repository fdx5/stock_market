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


def test_night_movers_slot():
    from app.services import movers

    kst = movers.KST
    day = dt.date(2026, 12, 9)
    slots = movers.slot_times(day, "us")
    assert [f"{s:%m-%d %H%M}" for s in slots] == ["12-09 1350", "12-09 2100", "12-10 0040", "12-10 0640"]
    night = slots[0]
    assert movers.session_day(night, "us") == day
    assert movers.SOCIAL_EDITIONS["us"]["1350"] == "us_movers_night"
    assert movers.parse_slot("2026-12-09", "1350", "us") == night
    assert movers.due_slot(dt.datetime(2026, 12, 9, 14, 30, tzinfo=kst), "us") == night


def test_night_movers_rank_night_prints_only(monkeypatch):
    from app.services import movers, us_market_map

    rows = [{"code": f"S{i}", "name": f"S{i}", "close": 100, "change_pct": 1, "volume": 1000, "market_cap": 1e9,
             "session": "overnight" if i < 40 else "post", "extended_price": 100 + i % 7 - 3,
             "extended_change_pct": float(i % 7 - 3)} for i in range(100)]
    monkeypatch.setattr(us_market_map, "get_nasdaq100_map", lambda *a, **k: rows)
    monkeypatch.setattr(movers, "_get", lambda *a, **k: {})
    monkeypatch.setattr(movers, "_us_news", lambda *a: [])
    monkeypatch.setattr(movers, "_toss_news", lambda *a: [])
    monkeypatch.setattr(movers, "_line", lambda *a, **k: ([], []))
    monkeypatch.setattr(movers, "_us_index", lambda *a: {})
    data = movers.collect_us(night=True)
    assert data["session"] == "overnight"
    assert all(int(s["code"][1:]) < 40 for s in data["stocks"])
