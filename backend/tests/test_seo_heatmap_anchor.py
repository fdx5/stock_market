from pathlib import Path


def test_ssr_internal_links_use_heatmap_anchor_text():
    src = (Path(__file__).resolve().parents[1] / "app/services/seo.py").read_text(encoding="utf-8")
    assert '"코스닥 히트맵 · 코스닥 시가총액 맵"' in src
    assert '"S&P 500 히트맵"' in src and '"나스닥 100 히트맵"' in src


def test_ssr_nav_anchors_carry_search_terms():
    from pathlib import Path

    src = (Path(__file__).resolve().parents[1] / "app" / "services" / "seo.py").read_text(encoding="utf-8")
    assert '"오늘 급등주·급락주 이유 · 특징주 상한가"' in src
    assert '"전세계 증시 · 세계 증시 순위"' in src
