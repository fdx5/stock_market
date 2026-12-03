import pandas as pd
import pytest

from app.data import price_fetcher


@pytest.mark.parametrize("code,source,symbol", [
    ("0158S0", "naver", "NAVER:0158S0"),
    ("00088K", "naver", "NAVER:00088K"),
    ("005930", "naver", "005930"),
    ("AAPL", "yahoo", "AAPL"),
])
def test_domestic_alphanumeric_codes_never_go_to_yahoo(monkeypatch, code, source, symbol):
    calls = []

    def frame():
        return pd.DataFrame({"Open": [100], "High": [110], "Low": [90],
                             "Close": [105], "Volume": [1000]},
                            index=pd.to_datetime(["2026-11-06"]))

    def naver(actual, *args):
        calls.append(("naver", actual))
        return frame()

    def yahoo(actual, *args):
        calls.append(("yahoo", actual))
        return frame()

    def krx(actual, years):
        raise RuntimeError("Daum unavailable")  # exercise the Naver fallback route

    monkeypatch.setattr(price_fetcher.krx_regular, "daily_history", krx)
    monkeypatch.setattr(price_fetcher.fdr, "DataReader", naver)
    monkeypatch.setattr(price_fetcher, "_fetch_yahoo_direct", yahoo)
    result = price_fetcher._load_history(code, 1)
    assert calls == [(source, symbol)]
    assert result.iloc[0]["close"] == 105
    assert result.iloc[0]["date"] == "2026-11-06"


def test_domestic_codes_read_the_krx_only_daily_series_first(monkeypatch):
    krx = pd.DataFrame({"date": ["2026-12-02"], "open": [197300.0], "high": [202500.0], "low": [193100.0],
                        "close": [195500.0], "volume": [15727807]})
    monkeypatch.setattr(price_fetcher.krx_regular, "daily_history", lambda code, years: krx)
    monkeypatch.setattr(price_fetcher.fdr, "DataReader", lambda *a: pytest.fail("integrated series used"))
    assert price_fetcher._load_history("005930", 1).iloc[-1]["close"] == 195500.0
