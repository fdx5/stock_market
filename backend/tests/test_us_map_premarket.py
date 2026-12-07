import datetime as dt

from app.data.us_index_fetcher import in_premarket_window, map_with_premarket

UTC = dt.timezone.utc
PRE = dt.datetime(2026, 12, 8, 13, 0, tzinfo=UTC)      # Tue 08:00 New York
REGULAR = dt.datetime(2026, 12, 8, 16, 0, tzinfo=UTC)  # Tue 11:00 New York
SUNDAY = dt.datetime(2026, 12, 6, 13, 0, tzinfo=UTC)


def rows():
    return [
        {"code": "NVDA", "close": 140.0, "regular_close": 140.0, "change": -12.0, "change_pct": -7.89,
         "session": "pre", "extended_price": 143.5, "extended_change_pct": 2.5},
        {"code": "THIN", "close": 10.0, "regular_close": 10.0, "change": 1.0, "change_pct": 11.11,
         "session": "post", "extended_price": 10.2},
        {"code": "AAPL", "close": 200.0, "regular_close": 200.0, "change": 2.0, "change_pct": 1.01,
         "session": "regular", "extended_price": None},
    ]


def test_window_is_new_york_weekday_0400_to_0930():
    assert in_premarket_window(PRE)
    assert not in_premarket_window(REGULAR)
    assert not in_premarket_window(SUNDAY)
    assert not in_premarket_window(dt.datetime(2026, 12, 8, 8, 59, tzinfo=UTC))  # 03:59 NY
    assert in_premarket_window(dt.datetime(2026, 12, 8, 9, 0, tzinfo=UTC))        # 04:00 NY


def test_premarket_tiles_show_the_premarket_move_and_untraded_names_flat():
    source = rows()
    items, session = map_with_premarket(source, PRE)
    assert session == "pre"
    nvda, thin, aapl = items
    assert nvda["close"] == 143.5 and nvda["change_pct"] == 2.5 and nvda["extended_headline"] is True
    assert nvda["regular_close"] == 140.0
    assert thin["change_pct"] == 0.0 and thin["close"] == 10.0
    assert aapl["change_pct"] == 0.0
    assert source[0]["change_pct"] == -7.89  # cached rows untouched


def test_outside_the_window_or_without_prints_the_regular_session_stays():
    items, _ = map_with_premarket(rows(), REGULAR)
    assert items[0]["change_pct"] == -7.89
    no_prints = [dict(r, session="regular", extended_price=None) for r in rows()]
    items, session = map_with_premarket(no_prints, PRE)
    assert items[0]["change_pct"] == -7.89 and session == "regular"
