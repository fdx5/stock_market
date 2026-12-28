"""No fixed-window returns from incomplete IPO histories or intraday bars."""
import datetime as dt

import pytest

from app.services import movers, trading_calendar

NOW = dt.datetime(2026, 12, 28, 9, 20, tzinfo=movers.KST)


def sessions(end, market="KR", count=21):
    days = []
    day = end
    while len(days) < count:
        if trading_calendar.is_trading_day(day, market):
            days.append(day.isoformat())
        day -= dt.timedelta(days=1)
    return list(reversed(days))


def stock(code="0158J0", name="제논"):
    return {"code": code, "name": name, "change_pct": 24.07, "close": 28350,
            "market": "KOSDAQ", "turnover_100m": 1257, "marcap_100m": 3940,
            "limit": "", "theme": "새내기주"}


@pytest.mark.parametrize("count", [0, 1, 2, 6, 20])
def test_partial_history_has_no_return(count):
    dates = sessions(dt.date(2026, 12, 24), count=count)
    row = stock()
    movers._finish([row], [([100.0] * count, dates)], [[]], now=NOW)
    assert row["ret_20d"] is None
    assert row["line_dates"] == dates


def test_21_closes_yield_20_intervals_and_chart_stays_20():
    dates = sessions(dt.date(2026, 12, 24))
    line = [100 + i for i in range(21)]
    row = stock()
    movers._finish([row], [(line, dates)], [[]], now=NOW)
    assert row["ret_20d"] == 20
    assert row["ret_20d_from"] == dates[0]
    assert row["ret_20d_to"] == "2026-12-24"
    assert row["line"] == line[-20:]


def test_ignore_intraday_bar_but_use_completed_close_after_close():
    dates = sessions(dt.date(2026, 12, 24)) + ["2026-12-28"]
    prices = [100 + i for i in range(21)] + [242]
    assert movers._return_window(prices, dates, "kr", NOW)[0] == 20
    assert movers._return_window(prices[1:], dates[1:], "kr", NOW) is None
    closed = NOW.replace(hour=16, minute=0)
    assert movers._return_window(prices, dates, "kr", closed) == (
        round((242 / 101 - 1) * 100, 2), dates[1], dates[-1])


@pytest.mark.parametrize("defect", ["stale", "duplicate", "gap", "weekend", "zero", "nan", "mismatch"])
def test_invalid_history_is_omitted(defect):
    dates = sessions(dt.date(2026, 12, 24))
    prices = [100.0] * 21
    if defect == "stale":
        dates = sessions(dt.date(2026, 12, 23))
    elif defect == "duplicate":
        dates[2] = dates[1]
    elif defect == "gap":
        dates = sessions(dt.date(2026, 12, 24), count=22)
        del dates[5]
    elif defect == "weekend":
        dates[-1] = "2026-12-26"
    elif defect == "zero":
        prices[0] = 0
    elif defect == "nan":
        prices[10] = float("nan")
    else:
        prices.pop()
    assert movers._return_window(prices, dates, "kr", NOW) is None


def test_us_session_uses_new_york_date():
    now = dt.datetime(2026, 12, 29, 0, 40, tzinfo=movers.KST)  # Dec 28, 10:40 ET
    dates = sessions(dt.date(2026, 12, 24), "US") + ["2026-12-28"]
    assert movers._return_window([100.0] * 22, dates, "us", now) == (0, dates[0], "2026-12-24")


@pytest.mark.parametrize("sentence", ["상장 후 20거래일 수익률은 25.82%로 잡힌다.", "상장 뒤 20거래일 수익률은 -44.82%로, 상장 초기에 크게 올랐다가 많이 내린 상태에서 반등이 나왔다."])
def test_archived_copy_corrected_without_writing_storage(monkeypatch, sentence):
    from app.services import movers_store
    row = stock()
    row.update({"reason": "28일 장 초반 24.07% 더 올랐다. " + sentence + " 하루에도 주가가 크게 오르내릴 수 있다.",
                "ret_20d": 25.82, "line": [100, 125.82], "line_dates": ["2026-12-24", "2026-12-28"],
                "news": [], "direction": "up"})
    payload = {"market": "kr", "edition": "2026-12-28", "slot_label": "09:20", "slot_name": "장 초반",
               "headline": "제논 상승", "dek": "상승", "stocks": [row]}
    k = movers.key(NOW, "kr")
    monkeypatch.setattr(movers, "_memo", {})
    monkeypatch.setattr(movers_store, "get_edition", lambda key: payload if key == k else None)
    from app.routers import movers as router
    from fastapi import Response
    data = router.by_slot("2026-12-28", "0920", Response())
    assert data["stocks"][0]["ret_20d"] is None
    assert data["stocks"][0]["change_pct"] == 24.07
    assert sentence not in movers.render_content(data, archive=True)
    assert "24.07%" in movers.render_content(data, archive=True)
    assert "하루에도 주가가 크게 오르내릴 수 있다." in data["stocks"][0]["reason"]
    assert "20거래일" not in movers._row_entries(k, payload)[0]["reason"]
    assert payload["stocks"][0]["ret_20d"] == 25.82
    assert sentence in payload["stocks"][0]["reason"]


def test_writer_null_prompt_and_fallback(monkeypatch):
    row = stock()
    movers._finish([row], [([100.0, 125.82], ["2026-12-24", "2026-12-28"])], [[]], now=NOW)
    monkeypatch.setattr(movers, "collect", lambda *args: {"market": "kr", "stocks": [row],
        "indices": [{"name": "코스피", "change_pct": -1.13}]})
    monkeypatch.setattr(movers, "social_feedback", lambda *args: "")
    monkeypatch.setattr(movers, "_now", lambda: NOW)
    def write(prompt):
        assert '"ret_20d": null' in prompt
        assert "ret_20d가 null이면" in prompt
        return {"stocks": [{"code": row["code"], "reason": "24.07% 올랐다. 상장 후 20거래일 수익률은 25.82%다."}]}, "opus"
    monkeypatch.setattr(movers, "ask_claude", write)
    data = movers.generate(NOW)
    assert data["model"] == "opus"
    assert data["stocks"][0]["reason"] == "24.07% 올랐다."
    def fail(*args):
        raise RuntimeError("model unavailable")
    monkeypatch.setattr(movers, "ask_claude", fail)
    data = movers.generate(NOW)
    assert data["model"] == "headlines"
    assert "20거래일" not in data["stocks"][0]["reason"]
    assert "24.1%" in data["stocks"][0]["reason"]


def test_keep_unrelated_calendar_date_and_verified_metric():
    reason = "12월 20일 주가가 5% 올랐다."
    assert movers._without_unverified_return(reason) == reason
    row = {"ret_20d": 10.2, "ret_20d_from": "2026-11-26", "ret_20d_to": "2026-12-24",
           "reason": "20거래일 수익률은 10.2%다."}
    assert movers._correct_stock_return(row) == row
