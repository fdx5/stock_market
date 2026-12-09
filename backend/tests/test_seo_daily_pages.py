"""SEO for daily-searched pages: foreign-buying ranking, stock FAQ helpers."""

from app.services import foreign_buying_landing as fb

RANKINGS = {
    "daily": [
        {"code": "005930", "name": "삼성전자", "date": "2026-12-08", "foreign_amount": 2061.3, "institution_amount": -106.1, "individual_amount": -1900.0},
        {"code": "000660", "name": "SK하이닉스", "date": "2026-12-08", "foreign_amount": -5305.4, "institution_amount": -968.6, "individual_amount": 6200.0},
        {"code": "068270", "name": "셀트리온", "date": "2026-12-08", "foreign_amount": 312.0, "institution_amount": 10.0, "individual_amount": -300.0},
        {"code": "999999", "name": "옛날", "date": "2026-12-05", "foreign_amount": 99999.0, "institution_amount": 0, "individual_amount": 0},
    ],
    "weekly_buy": [{"code": "068270", "name": "셀트리온", "amount": 1152.2, "foreign_buy_days": 5, "weekly_change_pct": -1.35}],
    "weekly_sell": [{"code": "000660", "name": "SK하이닉스", "amount": -20000.0, "foreign_buy_days": 1, "weekly_change_pct": 3.0}],
}


def test_metadata_names_the_day_and_leaders():
    title, description = fb.metadata(RANKINGS)
    assert "12월 8일" in title and "외국인 순매수" in title
    assert description.startswith("12월 8일 외국인 순매수 상위는 삼성전자·셀트리온")
    assert "SK하이닉스(-5,305억원)" in description
    assert "옛날" not in description  # another day's row never ranks


def test_content_and_structured_data():
    body = fb.render_content(RANKINGS, "<nav>links</nav>")
    assert body.index("삼성전자") < body.index("셀트리온") and "+2,061억원" in body
    assert "최근 5거래일 외국인 순매수 상위" in body and "<nav>links</nav>" in body
    ld = fb.structured_data("https://kospimap.com", RANKINGS, "t", "d")
    kinds = [node["@type"] for node in ld["@graph"]]
    assert kinds == ["WebPage", "BreadcrumbList", "ItemList", "FAQPage"]
    assert ld["@graph"][2]["itemListElement"][0]["url"].endswith("/investor/005930")


def test_cold_cache_still_renders():
    assert fb.metadata(None) is None
    assert "자주 묻는 질문" in fb.render_content(None, "")
    assert [n["@type"] for n in fb.structured_data("https://kospimap.com", None, "t", "d")["@graph"]][-1] == "FAQPage"
