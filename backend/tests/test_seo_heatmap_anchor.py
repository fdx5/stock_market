from pathlib import Path


def test_ssr_internal_links_use_heatmap_anchor_text():
    src = (Path(__file__).resolve().parents[1] / "app/services/seo.py").read_text(encoding="utf-8")
    assert '"코스닥 히트맵 · 코스닥 시가총액 맵"' in src
    assert '"S&P 500 히트맵"' in src and '"나스닥 100 히트맵"' in src
