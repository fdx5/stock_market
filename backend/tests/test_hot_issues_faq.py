from app.services import hot_issues

STORY = {"rank": 1, "impact": "호재", "title": "t", "summary": "s", "body": ["b"], "why_it_matters": "w", "sources": []}
DATA = {"edition": "2026-12-24", "slot_label": "07:00", "slot": "2026-12-24T07:00:00+09:00", "headline": "h", "dek": "d",
        "stories": [STORY], "takeaways": []}


def _types(graph):
    return [n["@type"] for n in graph["@graph"]]


def test_latest_hot_issues_has_faq():
    assert "자주 묻는 질문" in hot_issues.render_content(DATA)
    assert "FAQPage" in _types(hot_issues.structured_data("https://kospimap.com", DATA))


def test_archive_has_no_faq():
    assert "자주 묻는 질문" not in hot_issues.render_content(DATA, archive=True)
    assert "FAQPage" not in _types(hot_issues.structured_data("https://kospimap.com", DATA, archive=True))
