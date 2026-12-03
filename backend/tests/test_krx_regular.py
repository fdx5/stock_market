"""In-memory fixtures only: no network, app startup or saved data."""
import pandas as pd

from app.data import krx_regular


def test_corporate_actions_are_back_adjusted_like_the_naver_chart():
    # 5:1 split on day 3: reference 103,400 against a raw prior close of 517,000.
    raw = pd.DataFrame({"date": ["d1", "d2", "d3", "d4"], "open": [500000.0, 517000.0, 105000.0, 108000.0],
                        "high": [520000.0, 520000.0, 110000.0, 109000.0], "low": [490000.0, 510000.0, 100000.0, 106000.0],
                        "close": [510000.0, 517000.0, 108100.0, 106000.0], "volume": [100, 100, 600, 500],
                        "base": [505000.0, 510000.0, 103400.0, 108100.0]})
    out = krx_regular._adjusted(raw)
    assert out["close"].tolist() == [102000.0, 103400.0, 108100.0, 106000.0]
    assert out["volume"].tolist() == [500, 500, 600, 500]


def test_regular_closes_prefer_what_naver_showed_before_16(monkeypatch):
    monkeypatch.setattr(krx_regular, "_closes", {})
    monkeypatch.setattr(krx_regular, "_daum_quotes", lambda codes: [
        {"symbolCode": "A000660", "date": "2026-12-03", "regularTradePrice": 1337000.0}])
    krx_regular.remember("2026-12-03", "005930", 201000.0)
    assert krx_regular.regular_closes("2026-12-03", ["005930", "000660"]) == {"005930": 201000.0, "000660": 1337000.0}


def test_a_daum_outage_backs_off_and_returns_only_confirmed_closes(monkeypatch):
    monkeypatch.setattr(krx_regular, "_closes", {})
    monkeypatch.setattr(krx_regular, "_failed_at", 0.0)
    calls = []
    def down(codes):
        calls.append(codes)
        raise OSError("down")
    monkeypatch.setattr(krx_regular, "_daum_quotes", down)
    assert krx_regular.regular_closes("2026-12-03", ["005930"]) == {}
    assert krx_regular.regular_closes("2026-12-03", ["005930"]) == {}
    assert len(calls) == 1
