from app.data import naver_price_fetcher
from app.services import scanner_cards


def test_kosdaq_leaders_use_turnover_and_skip_non_stocks(monkeypatch):
    def item(code, turnover, kind="stock"):
        return {
            "itemCode": code, "stockName": code, "stockEndType": kind,
            "closePriceRaw": "15000", "compareToPreviousClosePriceRaw": "-300",
            "fluctuationsRatio": "-1.96", "accumulatedTradingValueRaw": str(turnover),
        }
    rows = [item(f"{i:06}", i * 1_000_000) for i in range(1, 9)]
    rows.append(item("100000", 90_000_000, "etf"))
    monkeypatch.setattr(naver_price_fetcher, "_read_page", lambda *_: {"stocks": rows})
    monkeypatch.setattr(scanner_cards, "fetch_kosdaq_turnover_page", naver_price_fetcher._fetch_kosdaq_turnover_page)

    leaders = scanner_cards._leaders("kosdaq")["items"]

    assert [row["code"] for row in leaders] == [f"{i:06}" for i in range(8, 2, -1)]
    assert leaders[0]["change"] == -300
    assert leaders[0]["change_pct"] == -1.96


def test_nasdaq_turnover_uses_regular_price_with_regular_volume(monkeypatch):
    monkeypatch.setattr(scanner_cards, "get_nasdaq100_map", lambda: [
        {"code": "ABC", "name": "ABC", "close": 100, "regular_close": 50, "volume": 10},
        {"code": "DEF", "name": "DEF", "close": 60, "regular_close": 60, "volume": 10},
        {"code": "GHI", "name": "GHI", "close": 900, "volume": 0},
    ])

    result = scanner_cards._leaders("nasdaq100")

    assert result["basis"] == "turnover"
    assert [row["code"] for row in result["items"]] == ["DEF", "ABC"]
    assert result["items"][1]["close"] == 100


def test_nasdaq_fills_missing_volume_then_falls_back_to_weight(monkeypatch):
    rows = [{"code": f"T{i}", "name": f"T{i}", "close": 10.0, "regular_close": 10.0, "marcap": float(i)} for i in range(1, 9)]
    monkeypatch.setattr(scanner_cards, "get_nasdaq100_map", lambda: rows)
    monkeypatch.setattr(scanner_cards.cache, "get_or_set", lambda key, ttl, fn: fn())
    monkeypatch.setattr(scanner_cards, "_volume_quotes", lambda codes: {c: {"volume": 100 - i} for i, c in enumerate(codes)})
    filled = scanner_cards._leaders("nasdaq100")
    assert filled["basis"] == "turnover" and filled["items"][0]["code"] == "T1"

    monkeypatch.setattr(scanner_cards, "_volume_quotes", lambda codes: (_ for _ in ()).throw(RuntimeError("blocked")))
    weighted = scanner_cards._leaders("nasdaq100")
    assert weighted["basis"] == "marcap" and weighted["items"][0]["code"] == "T8"


def test_52_week_range_reads_the_provider_quote_fields(monkeypatch):
    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"totalInfos": [
                {"code": "lowPriceOf52Weeks", "value": "99,900원"},
                {"code": "highPriceOf52Weeks", "value": "380,000원"},
                {"code": "openPrice", "value": "180,000원"},
            ]}

    monkeypatch.setattr(scanner_cards.requests, "get", lambda *a, **kw: Response())

    assert scanner_cards._published_range("005930", "kr") == {"week52_low": 99_900, "week52_high": 380_000}
