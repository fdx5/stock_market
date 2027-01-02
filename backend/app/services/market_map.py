import logging
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import pandas as pd

from app.data import krx_listing
from app.data.naver_price_fetcher import NAVER_PAGE_SIZE, fetch_market_cap_page
from app.data.sparkline_fetcher import get_kr_sparklines, get_us_sparklines
from app.services.market_map_quotes import get_custom_quotes, get_map_quotes
from app.data.universe import get_stock_market, get_universe
from app.services.cache import cache

logger = logging.getLogger(__name__)

# Ranks by market cap refresh on three cadences — the top of the board is what carries
# most of the map's visual weight, the tail barely matters moment-to-moment. This is
# cached per Naver page (not per request), so a cold fetch only ever touches the pages
# whose TTL actually expired — most requests hit an already-warm cache and return fast.
# Page 1 alone covers ranks ~1-48 post-ETF-filter, pages 2-3 extend that to ~120, so
# these page cutoffs comfortably bracket the requested rank tiers (1-20 / 21-50 / rest);
# each TTL is set to at least as fresh as its fastest-polling tier needs.
FIRST_TIER_PAGES = 1
FIRST_TIER_TTL_SECONDS = 10
SECOND_TIER_PAGES = 3
SECOND_TIER_TTL_SECONDS = 30
LONG_TAIL_TTL_SECONDS = 60
TTL_INDUSTRY_SECONDS = 24 * 3600

# 20일/120일 등락률 come off a year of daily bars per code (see sparkline_fetcher), the
# same slow-moving history the 100-종목 board's sparklines already use — a session's
# trailing return doesn't change until tomorrow's bar lands, so this can sit far behind
# the map's own 10s/30s price tiers without ever showing a stale number.
RETURNS_TTL_SECONDS = 15 * 60
SPARKLINE_DETAIL_TTL_SECONDS = 15 * 60

# KRX-DESC gives a fine-grained KSIC industry string (~100+ distinct values across the
# top names), too granular for a Finviz-style zoned map. Bucket into broad sectors via
# keyword match, ordered so more specific terms are checked first.
_SECTOR_KEYWORDS: list[tuple[str, list[str]]] = [
    ("배터리", ["전지"]),
    ("반도체/전자", [
        "전자", "반도체", "통신 및 방송 장비", "컴퓨터", "정밀기기", "전동기",
        "전기 변환", "절연선", "케이블", "가정용 기기", "영상 및 음향",
    ]),
    ("제약/바이오", ["의약", "의료", "바이오", "연구개발"]),
    ("자동차/조선", [
        "자동차", "선박", "보트", "운송장비", "항공기", "우주선", "무기", "총포탄", "조선",
    ]),
    ("금융", ["금융", "보험", "은행", "신탁", "저축기관", "연금"]),
    ("화학/소재", ["화학", "플라스틱", "고무", "유리", "시멘트", "요업", "비료", "농약"]),
    ("철강/금속", ["철강", "금속", "제철"]),
    ("기계/산업재", ["기계", "장비 임대"]),
    ("건설/부동산", ["건설", "부동산", "건축", "공사업", "축조"]),
    ("에너지/유틸리티", ["석유", "가스", "전기업", "증기", "발전"]),
    ("운송/물류", ["운송업", "여객", "화물", "여행사"]),
    ("IT서비스/미디어", [
        "소프트웨어", "프로그래밍", "정보매개", "포털", "호스팅", "통신업", "방송",
        "광고", "오락", "정보 서비스", "출판", "영화",
    ]),
    ("식품/음료", ["식품", "음료", "낙농", "수산물", "곡물", "사료", "담배"]),
    ("유통/소비재", ["소매업", "도매업", "의복", "가방", "가구", "가죽", "종이", "골판지", "방적"]),
    ("지주/서비스", ["회사 본부", "경영 컨설팅", "경비", "경호"]),
]


# Code-level overrides for names the KSIC industry string misclassifies. The big
# offender is holding companies: KRX files nearly every 지주회사 under "기타 금융업"
# (other financial services), so the keyword map drops them into 금융 even though they
# are not financial businesses. Diversified conglomerate holdcos belong in 지주/서비스;
# single-industry group holdcos (에코프로, 세아제강지주 …) read far better in their
# operating sector — that's exactly the 에코프로→배터리 fix the map needed. Genuine
# financial-group holdcos (KB금융, 신한지주, 증권/보험/은행) are intentionally absent
# here so they stay in 금융. Keyed by 6-char code.
_SECTOR_OVERRIDES: dict[str, str] = {
    # Single-industry group holdcos → operating sector
    "086520": "배터리",         # 에코프로 (이차전지 소재 그룹 지주)
    "009540": "자동차/조선",     # HD한국조선해양 (조선 중간지주)
    "003030": "철강/금속",       # 세아제강지주
    "005810": "철강/금속",       # 풍산홀딩스
    "010060": "화학/소재",       # OCI홀딩스 (폴리실리콘/화학)
    "008930": "제약/바이오",     # 한미사이언스 (한미약품 지주)
    "000640": "제약/바이오",     # 동아쏘시오홀딩스
    "096760": "제약/바이오",     # JW홀딩스
    "001800": "식품/음료",       # 오리온홀딩스
    "072710": "식품/음료",       # 농심홀딩스
    "000140": "식품/음료",       # 하이트진로홀딩스
    "084690": "식품/음료",       # 대상홀딩스
    "007700": "유통/소비재",     # F&F홀딩스 (의류)
    # Diversified conglomerate / miscellaneous holdcos → 지주/서비스
    "034730": "지주/서비스",     # SK
    "402340": "지주/서비스",     # SK스퀘어
    "006120": "지주/서비스",     # SK디스커버리
    "003550": "지주/서비스",     # LG
    "006260": "지주/서비스",     # LS
    "078930": "지주/서비스",     # GS
    "001040": "지주/서비스",     # CJ
    "267250": "지주/서비스",     # HD현대
    "004990": "지주/서비스",     # 롯데지주
    "004800": "지주/서비스",     # 효성
    "002020": "지주/서비스",     # 코오롱
    "012630": "지주/서비스",     # HDC
    "027410": "지주/서비스",     # BGF
    "060980": "지주/서비스",     # HL홀딩스
    "000240": "지주/서비스",     # 한국앤컴퍼니
    "005440": "지주/서비스",     # 현대지에프홀딩스
    "009970": "지주/서비스",     # 영원무역홀딩스
    "192400": "지주/서비스",     # 쿠쿠홀딩스
    "036530": "지주/서비스",     # SNT홀딩스
    "383800": "지주/서비스",     # LX홀딩스
    "015860": "지주/서비스",     # 일진홀딩스
    "024720": "지주/서비스",     # 콜마홀딩스
    "001230": "지주/서비스",     # 동국홀딩스
    "000320": "지주/서비스",     # 노루홀딩스
    "000070": "지주/서비스",     # 삼양홀딩스
    "006040": "지주/서비스",     # 동원산업 (그룹 지주)
    "180640": "지주/서비스",     # 한진칼 (한진그룹 지주)
    "006840": "지주/서비스",     # AK홀딩스
    "000480": "지주/서비스",     # 조선내화
}


def _classify_industry(industry) -> str:
    if not industry or (isinstance(industry, float) and pd.isna(industry)):
        return "기타"
    for sector, keywords in _SECTOR_KEYWORDS:
        if any(kw in industry for kw in keywords):
            return sector
    return "기타"


def _resolve_sector(code: str, industry_by_code: dict[str, str]) -> str:
    """Sector for one stock: manual override first, then KSIC keyword match, then a
    preferred-share fallback. Preferred shares (우선주) carry no industry string of their
    own so they'd otherwise all land in 기타; the common share shares the first five code
    digits and ends in 0 (삼성전자우 005935 → 삼성전자 005930, 현대차2우B 005387 →
    현대차 005380), so inherit its sector."""
    override = _SECTOR_OVERRIDES.get(code)
    if override:
        return override
    sector = _classify_industry(industry_by_code.get(code))
    if sector == "기타" and len(code) == 6 and not code.endswith("0"):
        common = code[:5] + "0"
        return _SECTOR_OVERRIDES.get(common) or _classify_industry(industry_by_code.get(common))
    return sector


def _naver_page_ttl(page: int) -> int:
    if page <= FIRST_TIER_PAGES:
        return FIRST_TIER_TTL_SECONDS
    if page <= SECOND_TIER_PAGES:
        return SECOND_TIER_TTL_SECONDS
    return LONG_TAIL_TTL_SECONDS


def _get_naver_page(market: str, sosok: int, page: int, fresh: bool = False) -> list[dict]:
    ttl = _naver_page_ttl(page)
    return cache.get_or_set(
        f"{market}_naver_page:{page}", ttl, lambda: fetch_market_cap_page(page, sosok), allow_stale=not fresh
    )


def _get_price_snapshot(market: str, sosok: int, pages: int, fresh: bool = False) -> list[dict]:
    results: dict[int, list[dict]] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {
            pool.submit(_get_naver_page, market, sosok, page, fresh): page for page in range(1, pages + 1)
        }
        for future in as_completed(futures):
            page = futures[future]
            try:
                results[page] = future.result()
            except Exception:  # noqa: BLE001 - one bad page shouldn't sink the whole map
                results[page] = []

    ordered: list[dict] = []
    for page in range(1, pages + 1):
        ordered.extend(results.get(page, []))
    return ordered


def _bundled_industry_map() -> dict[str, str]:
    path = Path(__file__).resolve().parents[1] / "data" / "krx_industry_snapshot.json"
    return json.loads(path.read_text(encoding="utf-8"))["industries"]


def _load_industry_map() -> dict[str, str]:
    desc = krx_listing.stock_listing("KRX-DESC")[["Code", "Industry"]]
    valid = desc.dropna(subset=["Code", "Industry"])
    live = {str(code).strip().zfill(6): industry.strip()
            for code, industry in zip(valid["Code"], valid["Industry"])
            if isinstance(industry, str) and industry.strip()}
    if not live:
        raise ValueError("KRX industry snapshot has no valid classifications")
    return {**_bundled_industry_map(), **live}


def _get_industry_map() -> dict[str, str]:
    """Use live classifications, last good cache, or the bundled verified snapshot.

    A failed fetch is not cached, so subsequent requests can recover immediately.
    Cold starts during an upstream outage must retain the sector grouping too.
    """
    try:
        return cache.get_or_set("krx_industry_map", TTL_INDUSTRY_SECONDS, _load_industry_map)
    except Exception as exc:  # noqa: BLE001 - degraded sectors beat no map
        logger.warning("market_map: industry map unavailable (%s); using bundled classifications", exc)
        return _bundled_industry_map()


def _load_etf_codes() -> set[str]:
    # The Naver market-cap listing mixes ETFs/ETNs into the KOSPI ranking; a Finviz-style
    # company map should only show operating companies, so cross-reference and exclude them.
    etf = krx_listing.stock_listing("ETF/KR")
    return set(etf["Symbol"].astype(str))


def _get_etf_codes() -> set[str]:
    """As `_get_industry_map`: an unreadable ETF list leaves ETFs mixed into the ranking
    rather than taking the map down. Same no-caching-the-failure reasoning."""
    try:
        return cache.get_or_set("etf_codes", TTL_INDUSTRY_SECONDS, _load_etf_codes)
    except Exception as exc:  # noqa: BLE001 - an unfiltered map beats no map
        logger.warning("market_map: ETF list unavailable (%s); ETFs stay in the ranking", exc)
        return set()


def _get_krx_snapshot(market: str, industry_by_code: dict[str, str], etf_codes: set[str]) -> list[dict]:
    """Build a domestic price roster from the KRX listing snapshot.

    Naver's old market-cap HTML page now redirects to the new stock.naver.com app,
    whose server response contains no ``table.type_2`` rows.  Keep the KRX snapshot as
    a source-level fallback so a presentation change at Naver cannot turn every
    domestic market into an empty list.  The quote overlay below still supplies the
    live price when it is available.
    """
    listing_market = "KOSPI" if market == "kospi" else "KOSDAQ"
    df = krx_listing.stock_listing(listing_market)
    if df.empty:
        return []
    market_id = "STK" if market == "kospi" else "KSQ"
    rows: list[dict] = []
    for raw in df.to_dict("records"):
        code = str(raw.get("Code") or "").strip()
        if not code or code in etf_codes or str(raw.get("MarketId") or "") != market_id:
            continue
        def number(name: str, default: float = 0.0) -> float:
            try:
                value = float(raw.get(name))
                return value if pd.notna(value) else default
            except (TypeError, ValueError):
                return default
        rows.append({
            "code": code,
            "name": str(raw.get("Name") or ""),
            "close": number("Close"),
            "change": number("Changes"),
            "change_pct": number("ChagesRatio"),
            "marcap": number("Marcap"),
            "volume": number("Volume"),
            "sector": _resolve_sector(code, industry_by_code),
        })
    rows.sort(key=lambda item: item["marcap"], reverse=True)
    return rows


MAX_NAVER_PAGES = 45  # safety cap; the KOSPI board (incl. ETFs) tops out around here


def _get_market_map(market: str, sosok: int, limit: int, fresh: bool = False) -> list[dict]:
    industry_by_code = _get_industry_map()
    etf_codes = _get_etf_codes()

    # ETFs make up roughly a third of the ranked rows, so start with headroom and grow
    # the page count if the post-filter count still falls short of `limit`.
    pages = min(MAX_NAVER_PAGES, max(1, -(-(limit * 2) // NAVER_PAGE_SIZE)))
    items: list[dict] = []
    while True:
        snapshot = _get_price_snapshot(market, sosok, pages, fresh)
        items = [
            {**row, "sector": _resolve_sector(row["code"], industry_by_code)}
            for row in snapshot
            if row["marcap"] > 0 and row["code"] not in etf_codes
        ]
        if len(items) >= limit or pages >= MAX_NAVER_PAGES:
            break
        pages = min(pages + 10, MAX_NAVER_PAGES)

    if not items and market in {"kospi", "kosdaq"}:
        logger.warning("market_map: Naver returned no %s rows; using KRX listing snapshot", market)
        items = _get_krx_snapshot(market, industry_by_code, etf_codes)[:limit]

    items.sort(key=lambda it: it["marcap"], reverse=True)
    items = items[:limit]

    # The Naver page scrape above is a periodic snapshot, so overlay the live KRX
    # price/change/marcap on top of it — the same data source the
    # battle page already uses for Samsung/SK Hynix, just batched across every listed
    # code here. Quote tiers are shared across request limits and refreshed on expiry;
    # only the slow roster pages above use stale-while-revalidate.
    quotes = get_map_quotes(market, [it["code"] for it in items])
    for it in items:
        quote = quotes.get(it["code"])
        if quote:
            it["close"] = quote["close"]
            it["change"] = quote["change"]
            it["change_pct"] = quote["change_pct"]
            it["marcap"] = quote["marcap"]
            # The KRX regular session always (stock_quote_fetcher); an NXT or KRX
            # after-hours print rides beside it in the extended fields.
            for field in ("integrated_turnover", "regular_trade_date", "regular_turnover", "regular_quote_time", "session", "regular_close", "regular_change_pct", "extended_price", "extended_change",
                          "extended_change_pct", "extended_time", "extended_venue", "extended_headline"):
                it[field] = quote.get(field)
            it["volume"] = quote["volume"]
            it["turnover"] = quote["turnover"]
            it["quote_time"] = quote.get("quote_time")
            it["quote_received_at"] = quote.get("quote_received_at")
            it["quote_source"] = quote.get("quote_source")

    return items


def get_sector_name(code: str) -> dict:
    """Just the sector name for one stock — cheap compared to get_sector_map, which
    also filters the full ranked KOSPI/KOSDAQ snapshot into a cohort. Used by the
    dashboard purely to decide whether a sector-specific panel (e.g. the DRAM price
    panel for 반도체/전자) applies to the selected stock, without paying for that
    cohort build on every stock view."""
    market = get_stock_market(code) or "KOSPI"
    sector = _resolve_sector(code, _get_industry_map())
    return {"code": code, "market": market, "sector": sector}


CUSTOM_MAP_LIMIT = 200
_CUSTOM_FIELDS = ("close", "change", "change_pct", "marcap", "volume", "turnover", "quote_time", "quote_received_at",
                  "quote_source", "session", "regular_close", "regular_change_pct", "extended_price", "extended_change",
                  "extended_change_pct", "extended_time", "extended_venue", "extended_headline")


def get_custom_map(market: str, codes: list[str]) -> list[dict]:
    """Map tiles for a visitor-chosen set of KOSPI or KOSDAQ stocks, in the same shape
    as get_kospi_map's items. Codes outside that market's listing are dropped, so a
    heatmap built on one index can only hold that index's stocks."""
    df = get_universe()
    df = df[df["Market"] == market.upper()]
    names = dict(zip(df["Code"].astype(str), df["Name"].astype(str)))
    codes = [code for code in dict.fromkeys(codes) if code in names][:CUSTOM_MAP_LIMIT]
    if not codes:
        return []
    industry_by_code = _get_industry_map()
    quotes = get_custom_quotes(market, codes)
    items = []
    for code in codes:
        quote = quotes.get(code)
        if not quote or not quote.get("marcap"):
            continue
        item = {"code": code, "name": names[code], "sector": _resolve_sector(code, industry_by_code)}
        item.update({field: quote.get(field) for field in _CUSTOM_FIELDS})
        items.append(item)
    items.sort(key=lambda it: it["marcap"], reverse=True)
    return items


def get_kospi_map(limit: int = 500, fresh: bool = False) -> list[dict]:
    return _get_market_map("kospi", 0, limit, fresh)


def get_kosdaq_map(limit: int = 200, fresh: bool = False) -> list[dict]:
    return _get_market_map("kosdaq", 1, limit, fresh)


SECTOR_PEER_LIMIT = 40


def get_sector_map(code: str, limit: int = SECTOR_PEER_LIMIT) -> dict:
    """The sector cohort around one stock — what the dashboard draws beside the chart.

    Deliberately built by filtering the full market map rather than by its own scrape:
    those snapshots are already cached per Naver page and already carry live NXT-aware
    quotes, and the keep-alive workflow warms exactly these two limits (KOSPI 500 /
    KOSDAQ 200) every 10 minutes. So the common case costs no upstream request at all,
    and every tile here shows the same number the full map would for that stock.

    A stock outside its market's ranked window (a small cap below KOSPI's top 500) still
    resolves a sector and still gets its cohort back; it just won't be among the tiles.
    The caller decides what to do about that — there's no per-stock quote fetch here to
    force it in, which would cost a round trip on exactly the page that can least
    afford one.
    """
    market = get_stock_market(code) or "KOSPI"
    ranked = get_kospi_map() if market == "KOSPI" else get_kosdaq_map()

    sector = _resolve_sector(code, _get_industry_map())
    peers = [it for it in ranked if it["sector"] == sector][:limit]

    total_marcap = sum(it["marcap"] for it in peers)
    weighted_change = sum(it["change_pct"] * it["marcap"] for it in peers)

    return {
        "code": code,
        "market": market,
        "sector": sector,
        "avg_change_pct": weighted_change / total_marcap if total_marcap > 0 else 0.0,
        "count": len(peers),
        "items": peers,
    }


def get_returns_for_codes(codes: list[str], market: str = "kr") -> dict[str, dict]:
    """20일/120일 등락률 for the given codes — the 수급·순위 board's ranking tables call
    this for just the rows they render (50 코스피/코스닥 시총 rows, or 20 급등/급락 rows),
    never the wider screened universe those tables are drawn from.

    Cached per code (not per request) so the KOSPI/KOSDAQ/급등/급락 tabs, which share
    most of their codes, only ever pay for a symbol's year-of-daily-bars fetch once per
    RETURNS_TTL_SECONDS regardless of how many tabs asked for it.
    """
    codes = list(dict.fromkeys(codes))  # de-dupe, keep first-seen order
    # v2 adds the 240-session return used by the map's one-year filter. v3 adds the
    # 5-session (~1주/7일) return for the map period rail's "7일" option.
    cache_key = lambda code: f"{market}_returns_v3:{code}"
    missing = [c for c in codes if cache.peek(cache_key(c)) is None]
    if missing:
        fetched = get_us_sparklines(missing) if market == "us" else get_kr_sparklines(missing)
        for code in missing:
            series = fetched.get(code)
            value = (
                {
                    "w1": series.returns.get("w1"),
                    "d20": series.returns.get("d20"),
                    "d60": series.returns.get("d60"),
                    "d120": series.returns.get("d120"),
                    "d240": series.returns.get("d240"),
                }
                if series is not None
                else {"w1": None, "d20": None, "d60": None, "d120": None, "d240": None}
            )
            cache.get_or_set(cache_key(code), RETURNS_TTL_SECONDS, lambda value=value: value)
    return {c: cache.peek(cache_key(c)) for c in codes if cache.peek(cache_key(c)) is not None}


def get_sparklines_for_codes(codes: list[str], market: str = "kr") -> dict[str, dict]:
    """Compact chart series for the sector-hover layer.

    This deliberately uses the same one-year Naver daily series as trailing returns
    and keeps only an in-memory TTL entry. No statistics table or batch job is added;
    a sector pays for its charts only after somebody actually hovers it.
    """
    codes = list(dict.fromkeys(codes))[:30]
    detail_key = lambda code: f"{market}_spark_detail_v3:{code}"
    missing = [c for c in codes if cache.peek(detail_key(c)) is None]
    if missing:
        fetched = get_us_sparklines(missing) if market == "us" else get_kr_sparklines(missing)
        for code in missing:
            series = fetched.get(code)
            value = (
                {
                    "points": series.points,
                    "dates": series.dates,
                    "returns": {
                        "w1": series.returns.get("w1"),
                        "d20": series.returns.get("d20"),
                        "d60": series.returns.get("d60"),
                        "d120": series.returns.get("d120"),
                        "d240": series.returns.get("d240"),
                    },
                }
                if series is not None
                else {"points": [], "dates": [], "returns": {"w1": None, "d20": None, "d60": None, "d120": None, "d240": None}}
            )
            cache.get_or_set(
                detail_key(code),
                SPARKLINE_DETAIL_TTL_SECONDS,
                lambda value=value: value,
            )
            # A later period-filter request can reuse the exact same calculation.
            cache.get_or_set(
                f"{market}_returns_v3:{code}",
                RETURNS_TTL_SECONDS,
                lambda returns=value["returns"]: returns,
            )
    return {
        code: cache.peek(detail_key(code))
        for code in codes
        if cache.peek(detail_key(code)) is not None
    }
