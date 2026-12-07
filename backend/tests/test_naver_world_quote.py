from types import SimpleNamespace

import pytest

from app.data import naver_world_quote as nw


def basic(session="OVERNIGHT", price="136.79", over_at="2026-12-07T03:01:58-05:00", status="CLOSE", close="138.81"):
    return {"closePriceRaw": close, "marketStatus": status, "localTradedAt": "2026-12-04T16:00:00-05:00",
            "overMarketPriceInfo": {"tradingSessionType": session, "overPriceRaw": price, "localTradedAt": over_at}}


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    nw._codes.clear(); nw._misses.clear()
    state = SimpleNamespace(calls=[], payload=basic())
    def get(url, params=None, **_):
        state.calls.append(url)
        if url == nw.SEARCH:
            return SimpleNamespace(json=lambda: {"items": [{"code": "NVDA", "reutersCode": "NVDA.O", "nationCode": "USA"}]})
        return SimpleNamespace(status_code=200, json=lambda: state.payload)
    monkeypatch.setattr(nw.requests, "get", get)
    return state


def test_overnight_print_against_our_regular_close(fresh):
    out = nw.extended("nvda", 138.81)
    assert out == {"session": "overnight", "extended_price": 136.79, "extended_change": -2.02,
                   "extended_change_pct": -1.46, "extended_time": 1796630518, "extended_source": "naver"}
    nw.extended("NVDA", 138.81)
    assert fresh.calls.count(nw.SEARCH) == 1  # the Naver code is resolved once


@pytest.mark.parametrize("kind,session", [("PRE_MARKET", "pre"), ("AFTER_MARKET", "post"), ("OVERNIGHT", "overnight"), ("?", None)])
def test_session_names(kind, session):
    assert nw.session_of(kind) == session


def test_nothing_during_the_regular_session_or_for_old_or_other_day_prints(fresh):
    fresh.payload = basic(status="OPEN")
    assert nw.extended("NVDA", 138.81) is None
    fresh.payload = basic(over_at="2026-12-04T15:59:00-05:00")  # not newer than the regular close
    assert nw.extended("NVDA", 138.81) is None
    fresh.payload = basic(close="150.57")  # Naver's regular close is another day's
    assert nw.extended("NVDA", 138.81) is None


def test_unlisted_ticker_is_not_searched_again_for_an_hour(monkeypatch):
    calls = []
    def get(url, params=None, **_):
        calls.append(url)
        if url == nw.SEARCH:
            return SimpleNamespace(json=lambda: {"items": []})
        return SimpleNamespace(status_code=404, json=lambda: {})
    monkeypatch.setattr(nw.requests, "get", get)
    assert nw.extended("BRK.B", 580) is None
    n = len(calls)
    assert nw.extended("BRK.B", 580) is None and len(calls) == n


def test_network_failure_keeps_the_yahoo_leg(monkeypatch):
    def boom(*_a, **_k):
        raise nw.requests.ConnectionError()
    monkeypatch.setattr(nw.requests, "get", boom)
    assert nw.extended("NVDA", 138.81) is None
