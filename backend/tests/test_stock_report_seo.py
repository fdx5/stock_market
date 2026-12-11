"""Run the rendering functions with independent catalog fixtures, without DB imports."""
import ast
import html
import json
import re
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlencode

import pytest


@pytest.fixture
def renderer():
    source = ast.parse((Path(__file__).parents[1] / 'app/services/seo.py').read_text(encoding='utf-8'))
    catalog = {'005930': ('삼성전자', 'kr_stock'), '069500': ('KODEX 200', 'kr_etf'), 'AAPL': ('Apple', 'us_stock'), 'SPY': ('SPDR S&P 500 ETF', 'us_etf')}
    def stock_entry(path):
        code = path.split('/')[-1].upper()
        return (code, *catalog[code]) if code in catalog else ('', '', '')
    class FixtureCache:
        def get_or_set(self, _key, _ttl, build):
            return build()
    env = dict(re=re, html=html, json=json, urlencode=urlencode, SITE='https://kospimap.com', IMAGE='fixture.png', SOCIAL_CARDS={}, PAGES={'/':('Home','Home description')}, INVESTOR_HUB='/market/kospi/foreign-buying',
               STOCK_LANDING_ROUTE=re.compile(r'/stock/(\d{6})/(investor|outlook|news)'), STOCK_ROUTE=re.compile(r'/stock/([A-Za-z0-9.-]{1,16})'), INVESTOR_ROUTE=re.compile(r'/investor/([A-Za-z0-9.-]{1,16})'), KRX_CODE=re.compile(r'\d[0-9A-Z]{5}'),
               _stock_entry=stock_entry, _stock_identity=lambda path: stock_entry(path)[:2], _market_brief=lambda _path:(None,'',''), _investor_identity=lambda _path:('',''), _detail_neighbours=lambda *_args:[], _kr_etf_names=lambda:{'069500':'KODEX 200'}, kr_universe=lambda:[{'code':'005930','market':'KOSPI'}], cache=FixtureCache(),
               investor_fetcher=SimpleNamespace(cached_investor_trend=lambda code, _size: TREND if code == '005930' else []))
    funcs = [node for node in source.body if isinstance(node, ast.FunctionDef) and node.name in {'_replace_meta','render_spa_shell','is_unknown_kr_code','legacy_redirect','is_public_spa_path','_brief_description','_investor_digest','_kr_stock_numbers','_kr_rank','_moving_average','_rsi','_amount','_mover_history','_sector_section','_kr_live_quote','_live_line','_stock_faq','_faq_html','_faq_ld'}]
    env['movers'] = SimpleNamespace(history_for_stock=lambda *_a, **_k: [], for_stock=lambda _code: None)
    env['mover_themes'] = SimpleNamespace(theme=lambda *_: None, PAGE=('', ''), catalog=lambda: [], render_hub=lambda _: '')
    env['_recent_move'] = lambda _entry: ''
    env['_kr_sector_peers'] = lambda _code: ('', [])
    env['MARKET_BRIEF_ROUTE'] = re.compile(r"/market-brief/(\d{4}-\d{2}-\d{2})/([a-z0-9]+)", re.I)
    env['_brief_target'] = lambda slug: {'005930': 'samsung'}.get(slug.lower(), slug.lower())
    env['seo_content'] = SimpleNamespace(security_snapshot=lambda *_: '', market_directory=lambda *_: '',
                                         immersive_market_links=lambda *_: '', brief_archive=lambda: '')
    env['public_markets'] = SimpleNamespace(MARKETS={'kospi': {'name': 'KOSPI'}}, PAGES={}, seo_content=lambda *_args: '')
    env['market_guides'] = SimpleNamespace(GUIDES={}, PAGES={})
    env['index_landing'] = SimpleNamespace(BY_PATH={}, PAGES={})
    from app.services.discovery_catalog import RETIRED
    env['RETIRED_SERVICES'] = RETIRED
    env['hot_issues'] = SimpleNamespace(PAGE=('', ''), render_content=lambda: '', structured_data=lambda _site: {})
    exec(compile(ast.Module(body=funcs,type_ignores=[]),'seo-fixture','exec'), env)
    page_catalog = next(node.value for node in source.body if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id == 'PAGES')
    env['PAGES'].update({key.value: ast.literal_eval(value) for key, value in zip(page_catalog.keys, page_catalog.values)
                         if isinstance(key, ast.Constant) and isinstance(key.value, str) and key.value.startswith('/etf')})
    return env


def test_hot_issue_archive_has_its_own_content_and_metadata(renderer):
    from app.services import hot_issues

    renderer["hot_issues"] = hot_issues
    path = "/hot-issues/2026-11-24/0700"
    data = {
        "edition": "2026-11-24", "slot_label": "07:00", "slot": "2026-11-24T07:00+09:00",
        "headline": "코스피 <실적> 전망", "dek": "시장 요약",
        "stories": [{"rank": 1, "impact": "혼재", "title": "첫 기사", "summary": "핵심 요약",
                     "body": ["상세 내용"], "why_it_matters": "", "sources": [
                         {"url": "https://example.org/article", "publisher": "원문"}]}],
    }
    template = (Path(__file__).parents[2] / "frontend/index.html").read_text(encoding="utf-8")
    html_source = renderer["render_spa_shell"](template, path, {"utm_source": "x"}, hot_edition=data)
    assert '<link rel="canonical" href="https://kospimap.com' + path + '"' in html_source
    assert "코스피 &lt;실적&gt; 전망" in html_source
    assert "핵심 요약" in html_source and 'href="https://example.org/article"' in html_source
    assert '<meta property="og:type" content="article"' in html_source
    assert '/hot-issues/og/2026-11-24/0700.png' in html_source
    assert '"mainEntityOfPage": "https://kospimap.com' + path in html_source


@pytest.mark.parametrize(("path", "has_adsense"), [
    # 12-09: the 증시 전광판 carries the banner above the header, so it loads AdSense too.
    ("/pulse-board", True), ("/pulse-board/", True), ("/pulse-board-2", True),
    ("/pulse-board-ship", True), ("/world-markets", True),
])
def test_pulse_board_shell_loads_adsense(renderer, path, has_adsense):
    template = (Path(__file__).parents[2] / "frontend/index.html").read_text(encoding="utf-8")
    document = renderer["render_spa_shell"](template, path, {"v": "2"})
    assert ('id="adsense-loader"' in document) == has_adsense
    assert ("adsbygoogle.js" in document) == has_adsense
    assert 'id="root"' in document


# Newest first, as Naver returns them: 30 sessions rising 100 won a day to 72,900.
TREND = [{'date': f'2026-11-{30 - i:02d}', 'close': 72900.0 - 100 * i, 'change': 100.0,
          'individual_amount': -1.0, 'institution_amount': 0.5, 'foreign_amount': 0.5} for i in range(30)]


@pytest.mark.parametrize('code', ['005930','069500','aapl','SPY'])
def test_report_has_its_own_metadata_canonical_and_evidence_link(renderer, code):
    template = '<html><head><title>Home</title><meta name="description" content="Home"><meta property="og:title" content="Home"><meta property="og:url" content="Home"><link rel="canonical" href="Home"></head><body><div id="root"></div></body></html>'
    document = renderer['render_spa_shell'](template, f'/stock/{code}/report', {})
    assert '종목 한 장 보고서' in document
    assert f'https://kospimap.com/stock/{code.upper()}/report' in document
    assert f'href="/stock/{code.upper()}"' in document
    assert '종목 상세와 분석 원표' in document
    assert '가격 변화, 기간 수익률' in document


def test_report_preserves_existing_stock_detail_metadata(renderer):
    document = renderer['render_spa_shell']('<html><head><title>Home</title></head><body><div id="root"></div></body></html>', '/stock/005930', {})
    assert '삼성전자 주가·차트' in document
    assert '종목 한 장 보고서' not in document


def test_unknown_kr_report_codes_are_real_404_candidates(renderer):
    check = renderer['is_unknown_kr_code']
    assert check('/stock/999999/report')
    assert not check('/stock/005930/report')
    assert not check('/stock/069500/report')
    assert not check('/stock/AAPL/report')


@pytest.mark.parametrize('path,query,canonical,title', [
    ('/etf/kr', {}, '/etf/kr', '국내 ETF 마켓'),
    ('/etf/us', {}, '/etf/us', '해외 ETF 마켓'),
    ('/etf', {}, '/etf/kr', '국내 ETF 마켓'),
    ('/etf', {'region': 'US'}, '/etf/us', '해외 ETF 마켓'),
])
def test_etf_markets_and_legacy_links_share_the_correct_canonical(renderer, path, query, canonical, title):
    template = '<html><head><title>Home</title><meta name="description" content="Home"><meta property="og:title" content="Home"><meta property="og:url" content="Home"><link rel="canonical" href="Home"></head><body><div id="root"></div></body></html>'
    document = renderer['render_spa_shell'](template, path, query)
    assert f'<title>{title}' in document
    assert f'href="https://kospimap.com{canonical}"' in document
    assert 'href="/etf/kr"' in document and 'href="/etf/us"' in document


def test_kr_stock_pages_carry_their_own_numbers(renderer):
    template = '<html><head><title>Home</title><meta name="description" content="Home"></head><body><div id="root"></div></body></html>'
    detail = renderer['render_spa_shell'](template, '/stock/005930', {})
    assert '72,900원' in detail and '시가총액 1위' in detail and 'KOSPI 상장' in detail
    assert '최근 10거래일 종가와 수급' in detail
    assert 'content="삼성전자(005930) 2026-11-30 종가 72,900원' in detail
    outlook = renderer['render_spa_shell'](template, '/stock/005930/outlook', {})
    assert '5일 이동평균 72,700원' in outlook and '정배열' in outlook and 'RSI(14)는 100.0' in outlook
    assert '20일 이동평균 71,950원' in outlook and '5일 이동평균' not in detail
    renderer['investor_fetcher'] = SimpleNamespace(cached_investor_trend=lambda *_: TREND[:10])
    short = renderer['render_spa_shell'](template, '/stock/005930/outlook', {})
    assert '10일 이동평균 72,450원' in short and 'RSI' not in short.split('최근 10거래일 종가와 수급')[0].split('지표는 참고')[0].split('5일 이동평균')[-1]


def test_kr_stock_without_data_keeps_the_plain_shell(renderer):
    renderer['investor_fetcher'] = SimpleNamespace(cached_investor_trend=lambda *_: (_ for _ in ()).throw(RuntimeError('down')))
    document = renderer['render_spa_shell']('<html><head><title>Home</title></head><body><div id="root"></div></body></html>', '/stock/005930', {})
    assert '삼성전자 주가·차트' in document and '최근 10거래일' not in document


def test_news_code_links_redirect_to_the_stock_page(renderer):
    move = renderer['legacy_redirect']
    assert move('/news', {'code': '005930'}) == '/stock/005930/news'
    assert move('/news', {'code': 'aapl'}) == '/stock/AAPL'
    assert move('/news', {'code': '069500'}) == '/stock/069500'
    assert move('/news', {'code': 'NOPE', 'c': 'X'}) == '/news?c=X'
    assert move('/news', {}) is None
    assert move('/stock/005930', {'code': '005930'}) is None


def test_robots_blocks_query_variants_of_canonical_pages():
    robots = (Path(__file__).parents[2] / 'frontend/public/robots.txt').read_text(encoding='utf-8')
    source = (Path(__file__).parents[1] / 'app/services/discovery_catalog.py').read_text(encoding='utf-8')
    for path in re.findall(r"\('(/[a-z-]+)',", source):
        # Either only the query variants, or (owner decision 2026-11-27) the whole page.
        assert robots.splitlines().count(f'Disallow: {path}?') + robots.splitlines().count(f'Disallow: {path}') == 2, path
    lines = robots.splitlines()
    assert all(f'Disallow: {path}?' not in lines for path in ('/news', '/desk', '/global', '/discussion-explorer'))
    assert 'Allow: /api/us-stock/*/quote$' in lines
    assert 'Allow: /api/market-brief?' in lines
    assert not {'Disallow: /stock', 'Disallow: /stock/', 'Disallow: /news', 'Disallow: /'} & set(lines)


def test_historical_brief_alias_and_tracking_canonical(renderer, monkeypatch):
    from app.services import seo_content

    renderer["seo_content"] = seo_content
    monkeypatch.setattr(seo_content.market_brief_store, "dates", lambda _: [])
    template = (Path(__file__).parents[2] / "frontend/index.html").read_text(encoding="utf-8")
    report = {
        "summary": "정규장 종가 기준 시장 요약.",
        "index": {"close": 4213.56, "change_pct": -1.2},
        "breadth": {"advance": 130, "decline": 600, "flat": 25},
        "analysis": ["종가 수급 분석. <원문>"],
        "checkpoints": ["반도체 거래대금 확인."],
        "created_at": "2026-10-14T17:00:00+09:00",
    }
    result = renderer["render_spa_shell"](template, "/market-brief/2026-10-14/kospi", {"utm_source": "test"},
                                           dated_brief=(report, "2026-10-14", "kospi"))
    assert 'href="https://kospimap.com/market-brief/2026-10-14/kospi"' in result
    assert '4,213.56 포인트' in result and '600 종목' in result
    assert '종가 수급 분석. &lt;원문&gt;' in result and '반도체 거래대금 확인.' in result
    assert "utm_source=test" not in result
    assert 'id="initial-market-brief"' in result
    assert renderer["legacy_redirect"]("/market-brief/2026-10-14/005930", {"utm_source": "test"}) == (
        "/market-brief/2026-10-14/samsung?utm_source=test"
    )


def test_etf_type_and_share_url_are_preserved_on_first_html(renderer):
    template = (Path(__file__).parents[2] / "frontend/index.html").read_text(encoding="utf-8")
    document = renderer["render_spa_shell"](template, "/stock/069500", {})
    assert 'data-seo-stock-code="069500" data-seo-stock-kind="kr_etf"' in document
    discussion = renderer["render_spa_shell"](template, "/discussion-explorer", {"code": "005930", "name": "Samsung"})
    assert 'rel="canonical" href="https://kospimap.com/discussion-explorer"' in discussion
    assert 'property="og:url" content="https://kospimap.com/discussion-explorer?code=005930&amp;name=Samsung"' in discussion
    assert renderer["legacy_redirect"]("/stock/aapl", {"utm_source": "test"}) == "/stock/AAPL?utm_source=test"
    assert not renderer["is_public_spa_path"]("/random-typo")
    assert renderer["is_public_spa_path"]("/global/treasuries/10")


def test_catalog_links_to_the_same_tickers_as_the_sitemap(renderer):
    from app.services import seo_content

    kr_stocks = [{"code": str(i).zfill(6), "name": f"Test {i}", "market": "KOSPI"} for i in range(1, 122)]
    kr_etfs = {"001000": "Test ETF"}
    us_listings = {"ABC": ("ABC & Co", "us_stock"), "EFT": ("Fund", "us_etf")}
    build = lambda path: seo_content.build_stock_catalog(path, kr_stocks, kr_etfs, us_listings)
    hub = build("/stocks/catalog")
    assert hub["groups"] == {"kospi": 121, "kr-etf": 1, "us": 1, "us-etf": 1}
    assert 'href="/stocks/catalog/kospi/2">121–121' in seo_content.render_stock_catalog(hub)
    page = build("/stocks/catalog/kospi/2")
    assert page["items"] == [("000121", "Test 121")]
    assert build("/stocks/catalog/kospi/3") is None
    assert 'href="/stock/ABC">ABC &amp; Co' in seo_content.render_stock_catalog(build("/stocks/catalog/us/1"))

    renderer["seo_content"] = seo_content
    template = (Path(__file__).parents[2] / "frontend/index.html").read_text(encoding="utf-8")
    result = renderer["render_spa_shell"](template, "/stocks/catalog/kospi/2", {}, stock_catalog=page)
    assert 'rel="canonical" href="https://kospimap.com/stocks/catalog/kospi/2"' in result
    assert 'href="/stock/000121"' in result and 'id="stock-catalog-data"' in result


MOVES = [{'code': '005930', 'edition': '2026-11-27', 'slot_label': '16:00', 'path': '/movers/2026-11-27/1600',
          'change_pct': 4.73, 'direction': 'up', 'limit': '', 'reason': '휴머노이드 <공개> 기대'},
         {'code': '005930', 'edition': '2026-11-26', 'slot_label': '09:20', 'path': '/movers/2026-11-26/0920',
          'change_pct': -3.1, 'direction': 'down', 'limit': '', 'reason': '차익 실현'}]


def test_kr_stock_page_lists_past_move_reasons_and_same_sector_names(renderer):
    renderer['movers'] = SimpleNamespace(history_for_stock=lambda *_a, **_k: MOVES, for_stock=lambda _code: None)
    renderer['_kr_sector_peers'] = lambda _code: ('반도체/전자', [('000660', 'SK하이닉스'), ('009150', '삼성전기')])
    template = '<html><head><title>Home</title></head><body><div id="root"></div></body></html>'
    detail = renderer['render_spa_shell'](template, '/stock/005930', {})
    assert '<h2>삼성전자 급등·급락 이유</h2>' in detail
    assert 'href="/movers/2026-11-27/1600">2026-11-27 16:00 급등 +4.73%' in detail and '급락 -3.10%' in detail
    assert '휴머노이드 &lt;공개&gt; 기대' in detail and '2거래일 급등·급락 이유 정리에 포함됐습니다(급등 1일, 급락 1일)' in detail
    assert '같은 업종(반도체/전자) 종목' in detail and 'href="/stock/000660">SK하이닉스 주가' in detail
    outlook = renderer['render_spa_shell'](template, '/stock/005930/outlook', {})
    assert '급등·급락 이유' in outlook and '같은 업종' not in outlook


def test_stock_page_falls_back_to_the_latest_move_until_the_history_is_indexed(renderer):
    renderer['movers'] = SimpleNamespace(history_for_stock=lambda *_a, **_k: [], for_stock=lambda _code: MOVES[0])
    detail = renderer['render_spa_shell']('<html><head><title>Home</title></head><body><div id="root"></div></body></html>', '/stock/005930', {})
    assert '2026-11-27 16:00 급등 +4.73%' in detail and '포함됐습니다' not in detail


def test_retired_research_pages_move_to_a_live_page(renderer):
    move = renderer['legacy_redirect']
    assert move('/stock-screener', {}) == '/kospi-100'
    assert move('/session-planner/', {}) == '/world-markets'
    assert move('/crypto-inside', {'market': 'kospi', 'code': '005930'}) == '/prices/bitcoin'
    assert move('/decision-brief', {}) is None
