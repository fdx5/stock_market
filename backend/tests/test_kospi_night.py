"""In-memory responses and clocks; no DB, app startup or network."""
from concurrent.futures import ThreadPoolExecutor
import copy
import datetime as dt
import time
import pytest
import requests
from app.services import kospi_night as night

@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setattr(night, "_latest", None)
    monkeypatch.setattr(night, "_attempted", None)
    monkeypatch.setattr(night, "_failed", False)
    monkeypatch.setattr(night, "_backup_attempted", None)
    monkeypatch.setattr(night, "_backup", None)
    monkeypatch.setattr(night, "_bases", {})
    monkeypatch.setattr(night, "_base_attempted", {})
    monkeypatch.setattr(night, "_tertiary_attempted", None)
    monkeypatch.setattr(night, "_tertiary", None)
    monkeypatch.setattr(night, "_tertiary_points", [])
    monkeypatch.setattr(night.calendar, "now_kst", lambda: dt.datetime(2026, 11, 6, 21, 48, tzinfo=night.KST))

def body(price=803.45, stamp="2026-11-06 21:47:18"):
    return {"stale": False, "night": {"price": price, "prevClose": 783.25,
        "updated": stamp, "live": True, "sessionDate": "2026-11-06",
        "points": [{"t": 1793969238000, "v": price}]}}

def mock_get(monkeypatch, payload, calls, day_rows=(), backup_rows=(), backup_calls=None, tertiary_rows=()):
    class Response:
        def __init__(self, data): self.data = data
        def raise_for_status(self): pass
        def json(self): return copy.deepcopy(self.data)
    def get(url, **kwargs):
        assert kwargs["timeout"] == (3, 5)
        if url == night.BASE_URL:
            return Response(list(day_rows))
        if url == night.TERTIARY_FEED_URL:
            return Response(list(tertiary_rows))
        if url == night.BACKUP_FEED_URL:
            if backup_calls is not None:
                backup_calls.append(url)
            return Response({"koreaSignals": list(backup_rows)})
        assert url == night.FEED_URL
        calls.append(url)
        time.sleep(.005)
        return Response(payload)
    monkeypatch.setattr(night.requests, "get", get)

def test_quote_baseline_and_kst_timestamp():
    parsed = night._parse(body())
    assert parsed["close"] == 803.45 and parsed["change"] == 20.2 and parsed["change_pct"] == 2.58
    assert parsed["quote_time"] == 1793969238
    assert parsed["points"][0]["close"] == 803.45

def test_visitors_share_one_crawl_and_refresh_at_ten_seconds(monkeypatch):
    calls, clock = [], [100.0]
    mock_get(monkeypatch, body(), calls)
    monkeypatch.setattr(night.time, "monotonic", lambda: clock[0])
    with ThreadPoolExecutor(max_workers=16) as pool:
        rows = list(pool.map(lambda _: night.get_quote(), range(32)))
    assert len(calls) == 1 and all(row["close"] == 803.45 for row in rows)
    clock[0] += 9.9
    night.get_quote(); assert len(calls) == 1
    clock[0] += .1
    night.get_quote(); assert len(calls) == 2

def test_failure_and_older_source_preserve_last_value_and_report_delay(monkeypatch):
    calls, clock = [], [100.0]
    mock_get(monkeypatch, body(), calls)
    monkeypatch.setattr(night.time, "monotonic", lambda: clock[0])
    night.get_quote()
    clock[0] += 10
    def fail(*args, **kwargs): raise requests.Timeout()
    monkeypatch.setattr(night.requests, "get", fail)
    quote = night.get_quote()
    assert quote["close"] == 803.45 and quote["stale"] and quote["fetch_failed"]
    clock[0] += 10
    mock_get(monkeypatch, body(790, "2026-11-06 21:40:00"), calls)
    assert night.get_quote()["close"] == 803.45


@pytest.mark.parametrize(("session", "morning", "regular_day"), [
    ("2026-11-23", "2026-11-24", "2026-11-24"),
    ("2026-11-20", "2026-11-21", "2026-11-23"),
    ("2026-10-08", "2026-10-09", "2026-10-12"),
])
def test_last_night_quote_lasts_until_next_regular_close(monkeypatch, session, morning, regular_day):
    def at(day, clock):
        return dt.datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=night.KST)

    payload = body(stamp=f"{morning} 05:59:58")
    payload["night"]["sessionDate"] = session
    mock_get(monkeypatch, payload, [])
    now = at(morning, "05:59:59")
    monkeypatch.setattr(night.calendar, "now_kst", lambda: now)
    close = at(regular_day, "15:45:00")
    expected = {"from": int(at(morning, "06:00:00").timestamp()), "until": int(close.timestamp())}

    assert night.get_quote()["session_state"] == "open"
    assert night.get_quote()["reference_window"] == expected

    now = at(morning, "06:00:00")
    quote = night.get_quote()
    assert quote["session_state"] == "closed"
    assert quote["reference_window"] == expected and quote["close"] == 803.45

    now = close - dt.timedelta(seconds=1)
    assert night.get_quote()["reference_window"] == expected

    now = close
    assert night.get_quote()["reference_window"] is None


def test_quote_from_outside_its_night_session_has_no_reference_window(monkeypatch):
    payload = body(stamp="2026-11-09 05:59:58")
    mock_get(monkeypatch, payload, [])
    now = dt.datetime(2026, 11, 9, 9, tzinfo=night.KST)
    monkeypatch.setattr(night.calendar, "now_kst", lambda: now)
    assert night.get_quote()["reference_window"] is None

def backup_row(stamp, point_price=840.05):
    return {"symbol": "KS200", "session": "night", "price": "840.05", "change": "+19.55",
            "sparkPoints": [{"t": int(stamp.timestamp() * 1000), "v": point_price}]}


def test_successful_primary_http_response_with_old_session_uses_backup_at_dawn(monkeypatch):
    close = dt.datetime(2026, 12, 2, 6, tzinfo=night.KST)
    monkeypatch.setattr(night.calendar, "now_kst", lambda: close + dt.timedelta(minutes=45))
    primary = body(813.9, "2026-12-01 06:00:00")
    primary["night"].update(sessionDate="2026-11-30", live=False)
    mock_get(monkeypatch, primary, [], backup_rows=[backup_row(close)])

    quote = night.get_quote()

    assert quote["close"] == 840.05 and quote["change_pct"] == 2.38
    assert quote["session_date"] == "2026-12-01" and quote["quote_time"] == int(close.timestamp())
    assert quote["session_state"] == "closed" and not quote["stale"]
    assert quote["source_url"] == night.BACKUP_SOURCE_URL and quote["base_source"] == "source_prev_close"
    assert quote["reference_window"] == {"from": int(close.timestamp()),
                                        "until": int(close.replace(hour=15, minute=45).timestamp())}


def test_frozen_primary_uses_delayed_backup_during_night_and_throttles_requests(monkeypatch):
    now = dt.datetime(2026, 11, 6, 22, tzinfo=night.KST)
    clock, backup_calls = [100.0], []
    mock_get(monkeypatch, body(), [], backup_rows=[backup_row(now - dt.timedelta(minutes=2))], backup_calls=backup_calls)
    monkeypatch.setattr(night.calendar, "now_kst", lambda: now)
    monkeypatch.setattr(night.time, "monotonic", lambda: clock[0])

    quote = night.get_quote()
    assert quote["close"] == 840.05 and quote["session_state"] == "open" and quote["stale"]
    clock[0] += night.REFRESH_SECONDS
    assert night.get_quote()["close"] == 840.05 and len(backup_calls) == 1

    mock_get(monkeypatch, body(841.1, "2026-11-06 21:59:00"), [], backup_calls=backup_calls)
    clock[0] += night.BACKUP_REFRESH_SECONDS
    recovered = night.get_quote()
    assert recovered["close"] == 841.1 and recovered["source_url"] == night.SOURCE_URL
    assert not recovered["stale"] and len(backup_calls) == 1


@pytest.mark.parametrize(("day_offset", "point_price"), [(1, 840.05), (-1, 840.05), (0, 839.75)])
def test_backup_requires_price_confirmation_inside_the_expected_session(monkeypatch, day_offset, point_price):
    close = dt.datetime(2026, 12, 2, 6, tzinfo=night.KST)
    monkeypatch.setattr(night.calendar, "now_kst", lambda: close + dt.timedelta(minutes=45))
    primary = body(813.9, "2026-12-01 06:00:00")
    primary["night"].update(sessionDate="2026-11-30", live=False)
    mock_get(monkeypatch, primary, [], backup_rows=[backup_row(close + dt.timedelta(days=day_offset), point_price)])

    quote = night.get_quote()

    assert quote["close"] == 813.9 and quote["reference_window"] is None and quote["stale"]


@pytest.mark.parametrize("price", [None, 0, -1, float("nan"), float("inf"), True])
def test_invalid_quotes_are_not_published(monkeypatch, price):
    mock_get(monkeypatch, body(price), [])
    quote = night.get_quote()
    assert quote["close"] is None and quote["stale"]

def test_ticker_reads_minute_bars_and_pre_session_baseline(monkeypatch):
    from app.data import market_ticker_fetcher as ticker
    params = []
    class Response:
        def raise_for_status(self): pass
        def json(self): return {"chart": {"result": [{"meta": {"regularMarketPrice": 100, "previousClose": 90,
            "regularMarketTime": 100, "instrumentType": "EQUITY", "currentTradingPeriod": {"pre": {"start": 150, "end": 250}}},
            "timestamp": [200], "indicators": {"quote": [{"close": [110]}]}}]}}
    def get(*args, **kwargs): params.append(kwargs["params"]); return Response()
    monkeypatch.setattr(ticker.requests, "get", get)
    monkeypatch.setattr(ticker, "_fetch_closes", lambda *args: [100] * 12)
    result = ticker._fetch_one({"symbol": "SOXL", "label": "SOXL"})
    assert params[0]["interval"] == "1m" and params[0]["includePrePost"] == "true"
    # Headline = the regular session (2026-12-07); the pre-market print rides apart.
    assert result["price"] == 100 and result["change_pct"] == 11.11 and result["session"] == "pre"
    assert result["regular_close"] == 100 and result["regular_change_pct"] == 11.11 and not result["extended_headline"]
    assert result["extended_price"] == 110 and result["extended_change_pct"] == 10


def test_night_change_uses_day_futures_close_not_spot(monkeypatch):
    # Source prevClose 783.25 is the KOSPI200 spot close; the futures closed at 780.85.
    rows = [{"localTradedAt": "2026-11-06", "closePrice": "780.85"},
            {"localTradedAt": "2026-11-05", "closePrice": "837.25"}]
    mock_get(monkeypatch, body(), [], rows)
    quote = night.get_quote()
    assert quote["prev_close"] == 780.85 and quote["base_source"] == "day_futures_close"
    assert quote["change"] == 22.6 and quote["change_pct"] == 2.89

@pytest.mark.parametrize("rows", [[], [{"localTradedAt": "2026-11-05", "closePrice": "780.85"}],
                                  [{"localTradedAt": "2026-11-06", "closePrice": "700.00"}]])
def test_missing_or_implausible_day_close_keeps_source_baseline(monkeypatch, rows):
    mock_get(monkeypatch, body(), [], rows)
    quote = night.get_quote()
    assert quote["prev_close"] == 783.25 and quote["base_source"] == "source_prev_close"


def test_expired_contract_in_both_feeds_uses_rolled_tertiary_source(monkeypatch):
    """2026-12-10 expiry night: primary and backup kept the 12-09 session; the third feed had the new contract."""
    now = dt.datetime(2026, 12, 10, 21, 3, 30, tzinfo=night.KST)
    monkeypatch.setattr(night.calendar, "now_kst", lambda: now)
    old = {"stale": False, "night": {"price": 829.85, "prevClose": 808.73, "updated": "2026-12-10 06:00:00",
           "live": False, "sessionDate": "2026-12-09", "points": [{"t": 1796850000000, "v": 829.85}]}}
    tertiary = [{"code": "KOSPI", "current": 5351.09, "change": 90.21, "updated_at": "2026-12-10 21:03:08.0"},
                {"code": night.TERTIARY_CODE, "current": 817.7, "change": -1.35, "updated_at": "2026-12-10 21:03:08.0"}]
    mock_get(monkeypatch, old, [], tertiary_rows=tertiary)
    quote = night.get_quote()
    assert quote["close"] == 817.7 and quote["prev_close"] == 819.05 and quote["change_pct"] == -0.16
    assert quote["session_date"] == "2026-12-10" and quote["session_state"] == "open" and not quote["stale"]
    assert quote["source_url"] == night.TERTIARY_SOURCE_URL and quote["points"][-1]["close"] == 817.7


def test_tertiary_source_is_ignored_outside_the_night_session(monkeypatch):
    now = dt.datetime(2026, 12, 10, 16, 0, tzinfo=night.KST)
    monkeypatch.setattr(night.calendar, "now_kst", lambda: now)
    tertiary = [{"code": night.TERTIARY_CODE, "current": 817.7, "change": -1.35, "updated_at": "2026-12-10 16:00:00.0"}]
    mock_get(monkeypatch, body(), [], tertiary_rows=tertiary)
    assert night.get_quote().get("source_url") != night.TERTIARY_SOURCE_URL
