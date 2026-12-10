import pandas as pd
from fastapi.testclient import TestClient

from app.services import market_map


def _universe():
    return pd.DataFrame({"Code": ["005930", "000660", "247540", "0088M0"],
                         "Name": ["삼성전자", "SK하이닉스", "에코프로비엠", "신규상장"],
                         "Market": ["KOSPI", "KOSPI", "KOSDAQ", "KOSPI"]})


def _quote(code, marcap):
    return {"code": code, "name": "x", "close": 100.0, "change": 1.0, "change_pct": 1.0, "marcap": marcap,
            "volume": 1, "turnover": 100, "quote_time": None, "quote_received_at": 1.0}


def test_custom_map_keeps_only_the_index_and_sorts_by_cap(monkeypatch):
    monkeypatch.setattr(market_map, "get_universe", _universe)
    monkeypatch.setattr(market_map, "_get_industry_map", lambda: {})
    asked = {}

    def quotes(market, codes):
        asked["codes"] = codes
        return {"005930": _quote("005930", 10), "000660": _quote("000660", 20), "0088M0": _quote("0088M0", 0)}

    monkeypatch.setattr(market_map, "get_custom_quotes", quotes)
    items = market_map.get_custom_map("kospi", ["005930", "247540", "000660", "005930", "0088M0"])
    assert asked["codes"] == ["005930", "000660", "0088M0"]  # KOSDAQ code dropped, duplicate removed
    assert [it["code"] for it in items] == ["000660", "005930"]  # zero-cap quote skipped, cap order
    assert items[0]["name"] == "SK하이닉스" and items[0]["sector"]


def test_custom_map_route_validates_codes(monkeypatch):
    from app.main import app
    from app.routers import market_map as router
    seen = {}
    monkeypatch.setattr(router, "get_custom_map", lambda market, codes: seen.setdefault("args", (market, codes)) and [])
    client = TestClient(app)
    response = client.get("/api/market/custom-map", params={"market": "kosdaq", "codes": "247540,bad,../x,0088m0"})
    assert response.status_code == 200
    assert seen["args"] == ("kosdaq", ["247540", "0088M0"])
    assert client.get("/api/market/custom-map", params={"market": "nyse", "codes": "AAPL"}).status_code == 422
