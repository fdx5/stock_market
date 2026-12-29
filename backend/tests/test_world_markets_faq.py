from app.services import seo
from app.services.world_faq import WORLD_FAQ


def test_world_faq_has_answers_and_no_advice_claim():
    assert len(WORLD_FAQ) >= 3
    assert all(q.endswith("?") and len(a) > 30 for q, a in WORLD_FAQ)


def test_world_faq_renders_html_and_jsonld():
    html = seo._faq_html(WORLD_FAQ)
    assert "자주 묻는 질문" in html and WORLD_FAQ[0][0] in html
    ld = seo._faq_ld(WORLD_FAQ)
    assert ld["@type"] == "FAQPage" and len(ld["mainEntity"]) == len(WORLD_FAQ)
