from app.services import movers

DATA = {"market": "kr", "edition": "2026-12-24", "slot_label": "16:00", "slot_name": "장 마감", "headline": "h", "dek": "d",
        "generated_at": "2026-12-24T16:00:00+09:00", "stocks": [{"code": "005930", "name": "삼성전자", "direction": "up", "change_pct": 3.0,
        "close": 1000, "turnover_100m": 10, "market": "KOSPI", "news": []}]}


def _types(graph):
    return [n["@type"] for n in graph["@graph"]]


def test_kr_movers_has_faq_html_and_jsonld():
    assert "자주 묻는 질문" in movers.render_content(DATA) and "특징주" in movers.render_content(DATA)
    assert "FAQPage" in _types(movers.structured_data("https://kospimap.com", DATA))


def test_archive_and_us_have_no_faq():
    assert "FAQPage" not in _types(movers.structured_data("https://kospimap.com", DATA, archive=True))
    us = {**DATA, "market": "us"}
    assert "자주 묻는 질문" not in movers.render_content(us)
    assert "FAQPage" not in _types(movers.structured_data("https://kospimap.com", us))
