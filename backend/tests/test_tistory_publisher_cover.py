import importlib.util
from pathlib import Path
from types import SimpleNamespace

import requests

spec = importlib.util.spec_from_file_location("tistory_publisher", Path(__file__).parents[1] / "scripts" / "tistory_publisher.py")
tp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tp)

LINK = '<a href="https://kospimap.com/{path}?utm_source=tistory&amp;utm_campaign=ts_x">KOSPIMAP에서 보기</a>'


def body(path):
    return f'<p>첫 문단</p>\n<p><a href="https://kospimap.com/stock/005930?utm_source=tistory">삼성전자</a></p>\n<p>{LINK.format(path=path)}</p>'


def test_draft_with_an_image_is_untouched():
    html = '<p>a</p><p><img src="https://x/y.png"></p>'
    assert tp.with_cover(html) == html


def test_brief_gets_its_own_page_og_image_after_the_first_paragraph(monkeypatch):
    seen = []
    def get(url, **_):
        seen.append(url)
        return SimpleNamespace(text='<meta property="og:image" content="https://kospimap.com/market-brief/og/2026-12-07/kospi.png">')
    monkeypatch.setattr(requests, "get", get)
    out = tp.with_cover(body("market-brief/2026-12-07/kospi"))
    assert seen == ["https://kospimap.com/market-brief/2026-12-07/kospi"]  # the post's own page, not the stock link
    assert out.startswith('<p>첫 문단</p>\n<p><img src="https://kospimap.com/market-brief/og/2026-12-07/kospi.png"')


def test_movers_use_the_edition_card(monkeypatch):
    monkeypatch.setattr(requests, "head", lambda url, **_: SimpleNamespace(status_code=200))
    monkeypatch.setattr(requests, "get", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no page fetch")))
    out = tp.with_cover(body("movers/us/2026-12-07/0640"))
    assert '<img src="https://kospimap.com/movers/us/og/2026-12-07/0640.png"' in out


def test_lookup_failure_keeps_the_draft(monkeypatch):
    def boom(*_a, **_k):
        raise requests.ConnectionError()
    monkeypatch.setattr(requests, "get", boom)
    html = body("market-brief/2026-12-07/samsung")
    assert tp.with_cover(html) == html
