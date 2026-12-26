"""Index landing pages render from one payload without network access."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.services import index_landing


def fixture_payload(key):
    spec = index_landing.LANDINGS[key]
    return {
        "key": key, "path": spec["path"], "name": spec["name"], "en": spec["en"], "title": spec["title"],
        "description": spec["description"], "map": spec["map"], "map_label": spec["map_label"], "partner_name": spec.get("partner_name"),
        "live": {"close": 5342.73, "change": -32.63, "change_pct": -0.61, "status": "CLOSE", "as_of": "2026-11-12T20:15:00+09:00"},
        "stats": {"high_52w": 9385.59, "low_52w": 3833.35, "return_1w": -0.76, "return_1m": -11.09, "return_3m": -15.19, "return_ytd": 26.78, "ma20": 5560.42, "ma60": 6355.77},
        "history": [{"date": "2026-11-11", "open": None, "high": None, "low": None, "close": 5375.36}, {"date": "2026-11-12", "open": None, "high": None, "low": None, "close": 5342.73}],
        "chart": [], "investor": {"individual_amount": -2689.0, "foreign_amount": 4123.0, "institution_amount": -6624.0},
        "breadth": {"count": 2, "up": 1, "down": 1, "flat": 0, "currency": "KRW", "collected_at": "",
                    "gainers": [{"code": "005930", "name": "삼성전자", "close": 206500.0, "change_pct": 0.24, "sector": "반도체"}],
                    "losers": [], "largest": [], "sectors": []},
        "faq": [{"q": q, "a": a} for q, a in spec["faq"]], "generated_at": "",
    }


def test_rendered_content_carries_level_history_movers_and_faq(monkeypatch):
    monkeypatch.setattr(index_landing, "payload", fixture_payload)
    content = index_landing.render_content("/kospi")
    assert "5,342.73" in content and "-0.61%" in content
    assert "2026-11-12" in content and "52주 최고 9,385.59" in content
    assert 'href="/stock/005930"' in content and "외국인 +4,123" in content
    assert "코스피 거래 시간은 언제인가요?" in content
    assert 'href="/map"' in content and 'href="/kosdaq"' in content and 'href="/nasdaq"' in content
    assert index_landing.headline(fixture_payload("kospi")) == "코스피 5,342.73 (-0.61%)"
    flat = fixture_payload("kospi")
    flat["live"] = {**flat["live"], "change_pct": 0.0}
    assert index_landing.headline(flat) == "코스피 5,342.73"


def test_structured_data_matches_visible_faq():
    data = index_landing.structured_data("/nasdaq", "https://kospimap.com")
    types = [node["@type"] for node in data["@graph"]]
    assert types == ["WebPage", "BreadcrumbList", "FAQPage"]
    faq = data["@graph"][2]["mainEntity"]
    assert [item["name"] for item in faq] == [q for q, _ in index_landing.LANDINGS["nasdaq"]["faq"]]
    json.dumps(data, ensure_ascii=False)


def test_unknown_path_renders_nothing():
    assert index_landing.render_content("/nope") == ""
    assert index_landing.structured_data("/nope", "https://kospimap.com") is None


def test_zero_live_change_falls_back_to_daily_history(monkeypatch):
    rows = [{"date": "2026-12-01", "open": None, "high": None, "low": None, "close": 5284.0},
            {"date": "2026-12-02", "open": None, "high": None, "low": None, "close": 5348.86}]
    monkeypatch.setattr(index_landing, "_live", lambda spec: {"close": 5348.86, "change": 0.0, "change_pct": 0.0, "status": "CLOSE", "as_of": "2026-12-02T16:00:00+09:00"})
    monkeypatch.setattr(index_landing, "_history", lambda spec: [dict(r) for r in rows])
    data = index_landing._build("nasdaq")
    assert data["live"]["change_pct"] > 1.0


def test_zero_live_change_with_preopen_placeholder_bar(monkeypatch):
    rows = [{"date": "2026-12-02", "open": None, "high": None, "low": None, "close": 5348.86},
            {"date": "2026-12-03", "open": None, "high": None, "low": None, "close": 5518.27},
            {"date": "2026-12-04", "open": None, "high": None, "low": None, "close": 5518.27}]
    monkeypatch.setattr(index_landing, "_live", lambda spec: {"close": 5518.27, "change": 0.0, "change_pct": 0.0, "status": "CLOSE", "as_of": "2026-12-03T16:00:00+09:00"})
    monkeypatch.setattr(index_landing, "_history", lambda spec: [dict(r) for r in rows])
    data = index_landing._build("nasdaq")
    assert 3.0 < data["live"]["change_pct"] < 3.3


def test_kospi_kosdaq_faq_covers_year_end_closing_day():
    from app.services.index_landing import LANDINGS
    for key in ("kospi", "kosdaq"):
        faqs = LANDINGS[key]["faq"]
        assert any("폐장일" in q and "12월 30일" in a for q, a in faqs)


def test_kospi_kosdaq_faq_covers_year_end_ex_dividend_day():
    from app.services.index_landing import LANDINGS
    for key in ("kospi", "kosdaq"):
        faqs = LANDINGS[key]["faq"]
        assert any("배당락일" in q and "12월 29일" in a for q, a in faqs)


def test_kospi_kosdaq_faq_covers_christmas_holiday():
    from app.services.index_landing import LANDINGS
    for key in ("kospi", "kosdaq"):
        faqs = LANDINGS[key]["faq"]
        assert any("크리스마스" in q and "12월 28일" in a for q, a in faqs)


def test_nasdaq_faq_covers_us_year_end_holidays():
    from app.services.index_landing import LANDINGS
    faqs = LANDINGS["nasdaq"]["faq"]
    assert any("휴장" in q and "12월 25일" in a and "조기 마감" in a for q, a in faqs)


def test_kospi_kosdaq_faq_covers_price_limit_and_circuit_breaker():
    from app.services.index_landing import LANDINGS
    for key in ("kospi", "kosdaq"):
        faqs = LANDINGS[key]["faq"]
        assert any("상한가" in q and "서킷브레이커" in a and "30%" in a for q, a in faqs)


def test_domestic_sidecar_thresholds_are_market_specific():
    kospi = next(a for q, a in index_landing.LANDINGS["kospi"]["faq"] if "상한가" in q)
    kosdaq = next(a for q, a in index_landing.LANDINGS["kosdaq"]["faq"] if "상한가" in q)
    assert "코스피200" in kospi and "5% 이상" in kospi
    assert "코스닥150" in kosdaq and "6% 이상" in kosdaq and "3% 이상" in kosdaq
    assert "같은 방향" in kosdaq and "동시에 1분간" in kosdaq
    assert "5% 이상" not in kosdaq
    for answer in (kospi, kosdaq):
        assert "기준가격 대비 ±30%" in answer and "1단계 서킷브레이커" in answer
        assert "해당 방향의 프로그램매매 호가 효력을 5분간 정지" in answer


def test_domestic_year_end_faq_scopes_dividends_and_opening_time(monkeypatch):
    monkeypatch.setattr(index_landing, "payload", fixture_payload)
    for key in ("kospi", "kosdaq"):
        faqs = index_landing.LANDINGS[key]["faq"]
        dividend = next(a for q, a in faqs if "배당락일" in q)
        year_end = next(a for q, a in faqs if "폐장일" in q)
        assert "12월 31일을 결산배당 기준일로 정한 상장사" in dividend
        assert "12월 28일" in dividend and "12월 29일" in dividend
        assert "기업의 KIND 또는 DART 공시" in dividend
        assert "자동으로 낮아지는 것은 아닙니다" in dividend
        assert "12월 30일" in year_end and "1월 4일" in year_end
        assert "오전 10시" in year_end and "오후 3시 30분" in year_end
        content = index_landing.render_content(f"/{key}")
        data = index_landing.structured_data(f"/{key}", "https://kospimap.com")
        structured = {x["name"]: x["acceptedAnswer"]["text"] for x in data["@graph"][2]["mainEntity"]}
        assert structured == dict(faqs)
        for question, answer in faqs:
            assert question in content and answer in content
