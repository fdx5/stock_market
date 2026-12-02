"""Stock closing reports: only fetched numbers, only same-day flows."""
import datetime as dt

import pytest

from app.services import market_brief as brief

QUOTE = {"code": "005930", "name": "삼성전자", "close": 193200.0, "change": 1500.0, "change_pct": 0.78, "marcap": 1e15,
         "volume": 100, "turnover": 3e12, "open": 194100.0, "high": 198700.0, "low": 189200.0}


class Clock(dt.datetime):
    at = None

    @classmethod
    def now(cls, tz=None):
        return cls.at


@pytest.fixture
def run(monkeypatch):
    saved = []
    monkeypatch.setattr(brief.stock_quote_fetcher, "get_regular_quote", lambda code: dict(QUOTE))
    monkeypatch.setattr(brief.stock_quote_fetcher, "get_stock_quotes_bulk", lambda codes, regular_only=False: {})
    monkeypatch.setattr(brief, "get_kospi_map", lambda *a, **k: [])
    monkeypatch.setattr(brief.market_brief_store, "get", lambda *a: None)
    monkeypatch.setattr(brief.market_brief_store, "save", lambda *a: saved.append(a))
    monkeypatch.setattr(brief.index_fetcher, "get_index", lambda *a, **k: {"updated_at": "2026-12-01T15:30:00+09:00"})
    monkeypatch.setattr(brief.news_fetcher, "get_news", lambda *a, **k: [])
    monkeypatch.setattr(brief.dt, "datetime", Clock)

    def go(hour, rows):
        Clock.at = Clock(2026, 12, 1, hour, 30, tzinfo=brief.KST)
        monkeypatch.setattr(brief.investor_fetcher, "fetch_investor_trend", lambda *a: rows)
        return brief.generate("SAMSUNG")
    go.saved = saved
    return go


ROW = {"close": 194800.0, "change": 3100.0, "individual_amount": -5254.6, "institution_amount": -401.3, "foreign_amount": 5976.9}


def test_yesterdays_flows_are_never_todays(run):
    with pytest.raises(brief.FlowsPending):
        run(16, [{**ROW, "date": "2026-11-30", "foreign_amount": 9823.0}])
    late = run(18, [{**ROW, "date": "2026-11-30", "foreign_amount": 9823.0}])
    assert late["investor"]["foreign_amount"] is None and "9,823" not in str(late)


def test_report_uses_the_regular_close_and_same_day_flows(run):
    report = run(16, [{**ROW, "date": "2026-12-01"}])
    assert report["index"]["close"] == 193200.0 and "5,977억" in report["summary"]
    assert "breadth" not in report and "274,500" not in str(report)


def test_no_quote_means_no_report(run, monkeypatch):
    monkeypatch.setattr(brief.stock_quote_fetcher, "get_regular_quote", lambda code: None)
    with pytest.raises(RuntimeError):
        run(16, [])
