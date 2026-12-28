"""Route-aware SEO shell for the React SPA.

Search crawlers receive the same application, but not the same metadata.  Rendering
these tags on the server avoids making indexing depend on a second JavaScript pass and
prevents every stock URL from canonicalising to the generic desk page.
"""

from __future__ import annotations

import html
import json
import re
from urllib.parse import urlencode
from datetime import datetime
from email.utils import format_datetime

from app.data import investor_fetcher
from app.data.universe import get_stock_name, get_top_market_cap_all
from app.services import market_brief_store, seo_content
from app.services.cache import cache
from app.services import market_guides
from app.services import public_markets
from app.services import index_landing
from app.services import hot_issues
from app.services import mover_themes
from app.services import movers
from app.services.social_cards import SOCIAL_CARDS

from app.site import PRIMARY_SITE_URL

SITE = PRIMARY_SITE_URL
IMAGE = f"{SITE}/img/kospi-map-preview.png"
MARKET_BRIEF_ROUTE = re.compile(r"^/market-brief/(\d{4}-\d{2}-\d{2})/(kospi|kosdaq|samsung|hynix|hyundai|sksquare|semco|\d{6})$", re.I)
# Any detail page: a KRX code, a KRX ETF code or a US ticker (BRK.B has a dot).
STOCK_ROUTE = re.compile(r"^/stock/([A-Za-z0-9.\-]{1,16})$", re.I)
KRX_CODE = re.compile(r"^\d{6}$")
STOCK_LANDING_ROUTE = re.compile(r"^/stock/(\d{6})/(investor|outlook|news)$", re.I)
INVESTOR_ROUTE = re.compile(r"^/investor/(\d{6})$", re.I)


def dated_market_brief(path: str) -> tuple[dict | None, str, str]:
    match = MARKET_BRIEF_ROUTE.fullmatch(path)
    if not match:
        return None, "", ""
    day, market_slug = match.groups()
    market = _brief_target(market_slug)
    try:
        datetime.strptime(day, "%Y-%m-%d")
    except ValueError:
        return None, day, market
    from app.services import market_brief_story
    return market_brief_story.attach(market_brief_store.get(day, market.upper())), day, market


def _brief_target(slug: str) -> str:
    from app.services.market_brief import normalize_target

    return normalize_target(slug).lower()


def _market_brief(path: str) -> tuple[dict | None, str, str]:
    try:
        return dated_market_brief(path)
    except Exception:
        return None, "", ""


def _brief_description(report: dict, day: str, market: str) -> str:
    story = report.get("story") or {}
    summary = " ".join(str(story.get("dek") or report.get("summary") or "").split())
    if summary:
        return summary[:157] + ("…" if len(summary) > 157 else "")
    return f"{day} {market.upper()} 종가, 등락률, 투자자 수급과 업종 흐름을 정리한 데이터 기반 오늘 브리핑입니다."


def _kr_etf_names() -> dict[str, str]:
    """Every KRX-listed ETF, code → name. /stock/<etf code> used to answer 404 because
    only the stock universe counted as "known", so none of ~1,200 ETF pages could be
    indexed at all."""

    def build() -> dict[str, str]:
        from app.data import krx_listing

        df = krx_listing.stock_listing("ETF/KR")
        rows = {str(row["Symbol"]).strip().upper(): str(row["Name"]) for _, row in df.iterrows()}
        rows = {code: name for code, name in rows.items() if KRX_CODE.fullmatch(code)}
        if not rows:
            raise RuntimeError("ETF listing unavailable")
        return rows

    try:
        return cache.get_or_set("seo_kr_etf_names", 6 * 3600, build)
    except Exception:
        return {}


def _us_catalog() -> dict[str, tuple[str, str]]:
    """US tickers with a detail page, ticker → (name, "us_stock" | "us_etf"), in
    market-cap order for the stocks. Names are Korean where the translation cache
    already has them — a Korean reader searches 엔비디아, not Nvidia Corp."""

    def build() -> dict[str, tuple[str, str]]:
        from app.data.us_universe import get_us_universe
        from app.services.etf_market import US_ETFS

        stocks = sorted(get_us_universe(), key=lambda it: -(it.get("market_cap") or 0))
        rows: dict[str, tuple[str, str]] = {}
        for it in stocks:
            code = str(it.get("code", "")).strip().upper()
            name = str(it.get("name", "")).strip()
            if code:
                rows[code] = (name, "us_stock")
        rows.setdefault("SKHY", ("SK하이닉스 ADR", "us_stock"))
        for code, name, *_ in US_ETFS:
            rows.setdefault(code, (name, "us_etf"))
        if not rows:
            raise RuntimeError("US universe unavailable")
        return rows

    try:
        return cache.get_or_set("seo_us_catalog", 6 * 3600, build)
    except Exception:
        return {}


_LEGAL_TAIL = re.compile(
    r",?\s+(Class [A-Z]\b.*|Common Stock.*|Capital Stock.*|Ordinary Shares.*|American Depositary.*"
    r"|Inc\.?|Corp\.?|Corporation|Co\.|Ltd\.?|plc|N\.V\.)$",
    re.I,
)


def _us_display_name(name: str) -> str:
    """The name a Korean reader searches for: the translated one where the (warm)
    translation cache has it — looked up per render, so a cold cache at startup never
    pins English titles for hours — else the English name without its legal tail."""
    try:
        from app.data.us_universe import get_korean_names_ready

        korean = get_korean_names_ready().get(name)
    except Exception:
        korean = None
    if korean:
        # "애플 주식회사" → "애플": nobody searches the translated legal form.
        korean = re.sub(r"^(주식회사|\(주\))\s*|\s*(주식회사|\(주\)|코퍼레이션|인코포레이티드|보통주)$", "", korean.strip()).strip()
        # Some cached translations kept the English form ("Tesla, Inc. 보통주").
        for _ in range(3):
            korean = _LEGAL_TAIL.sub("", korean).strip()
        if korean:
            return korean
    clean = name
    for _ in range(3):
        clean = _LEGAL_TAIL.sub("", clean).strip()
    return clean or name


def _stock_entry(path: str) -> tuple[str, str, str]:
    """(code, name, kind) for a detail URL, kind being kr_stock / kr_etf / us_stock /
    us_etf; empty strings when the URL names nothing this site has a page for."""
    match = STOCK_ROUTE.fullmatch(path)
    if not match:
        return "", "", ""
    code = match.group(1).upper()
    if KRX_CODE.fullmatch(code):
        etf_name = _kr_etf_names().get(code)
        if etf_name:
            return code, etf_name, "kr_etf"
        try:
            name = get_stock_name(code) or code
        except Exception:
            name = code
        return code, name, "kr_stock"
    catalog = _us_catalog()
    normalized = code.replace(".", "-")
    listed_code = code if code in catalog else normalized
    us = catalog.get(listed_code)
    if us:
        return listed_code, _us_display_name(us[0]) if us[1] == "us_stock" else us[0], us[1]

    # The US search directory also resolves stocks outside S&P 500/Nasdaq-100.
    from app.data import us_listing_directory

    listed = us_listing_directory.lookup(normalized)
    if listed:
        return normalized, listed["name"] if listed["etf"] else _us_display_name(listed["name"]), (
            "us_etf" if listed["etf"] else "us_stock"
        )
    return "", "", ""


def _stock_identity(path: str) -> tuple[str, str]:
    code, name, _ = _stock_entry(path)
    return code, name


def _detail_neighbours(code: str, kind: str) -> list[tuple[str, str]]:
    """Adjacent names of the same kind (by market value where there is one), so every
    detail page links on to others instead of being reachable only from the sitemap."""
    if kind == "kr_stock":
        rows = [
            (str(item.get("code", "")).upper(), str(item.get("name", "")))
            for item in kr_universe()
            if KRX_CODE.fullmatch(str(item.get("code", "")).strip().upper())
        ]
    elif kind == "kr_etf":
        rows = list(_kr_etf_names().items())
    else:
        rows = [(c, _us_display_name(n) if k == "us_stock" else n) for c, (n, k) in _us_catalog().items() if k == kind]
    codes = [c for c, _ in rows]
    if code not in codes:
        return rows[:8]
    at = codes.index(code)
    start = max(0, at - 4)
    return [row for row in rows[start:at + 5] if row[0] != code][:8]


def _investor_identity(path: str) -> tuple[str, str]:
    match = INVESTOR_ROUTE.fullmatch(path)
    if not match:
        return "", ""
    code = match.group(1)
    try:
        name = get_stock_name(code) or code
    except Exception:
        name = code
    return code, name


# The whole KOSPI+KOSDAQ board, market-cap ordered. `get_top_market_cap_all` is itself
# cached for a day, so calling it per request costs a dict lookup, not a KRX fetch.
UNIVERSE_LIMIT = 10_000
INVESTOR_HUB = "/market/kospi/foreign-buying"


def kr_universe() -> list[dict]:
    try:
        return get_top_market_cap_all(UNIVERSE_LIMIT)
    except Exception:
        return []


def _investor_neighbours(code: str) -> list[tuple[str, str]]:
    """Market-cap adjacent names, so every /investor page links to other /investor
    pages instead of being a crawl dead end reachable only from the sitemap."""

    def build() -> dict:
        rows = [
            (str(item.get("code", "")), str(item.get("name", "")))
            for item in kr_universe()
            if re.fullmatch(r"\d{6}", str(item.get("code", "")).strip().upper() or "")
        ]
        if not rows:
            # Raising leaves nothing in the cache, so a KRX snapshot that is briefly
            # unavailable does not pin an empty table here for the next six hours.
            raise RuntimeError("KR universe unavailable")
        return {"rows": rows, "index": {row[0]: position for position, row in enumerate(rows)}}

    try:
        table = cache.get_or_set("seo_investor_neighbours", 6 * 3600, build)
        rows: list[tuple[str, str]] = table["rows"]
        position = table["index"].get(code)
    except Exception:
        return []
    if position is None:
        return []
    start = max(0, position - 4)
    return [row for row in rows[start:position + 5] if row[0] != code][:8]


def _investor_digest(records: list[dict]) -> dict:
    """Turn the raw rows into the handful of numbers that make each of the ~2,700
    investor pages read differently from every other one."""
    if not records:
        return {}
    latest = records[0]
    oldest = records[-1]
    close = float(latest.get("close") or 0)
    change = float(latest.get("change") or 0)
    previous = close - change
    totals = {
        key: round(sum(float(row.get(key) or 0) for row in records), 1)
        for key in ("individual_amount", "institution_amount", "foreign_amount")
    }
    first_close = float(oldest.get("close") or 0)
    streak = 0
    lead = float(records[0].get("foreign_amount") or 0)
    for row in records:
        value = float(row.get("foreign_amount") or 0)
        if value == 0 or (value > 0) != (lead > 0):
            break
        streak += 1
    return {
        "days": len(records),
        "date": str(latest.get("date") or ""),
        "close": close,
        "change": change,
        "change_pct": (change / previous * 100) if previous else 0.0,
        "period_pct": ((close - first_close) / first_close * 100) if first_close else 0.0,
        "first_date": str(oldest.get("date") or ""),
        "streak": streak,
        "streak_side": "순매수" if lead > 0 else "순매도",
        **totals,
    }


def _kr_rank(code: str) -> tuple[int, str]:
    """(market-cap rank across KOSPI+KOSDAQ, market name), or (0, "") if unknown."""

    def build() -> dict:
        table = {}
        for position, item in enumerate(kr_universe(), 1):
            item_code = str(item.get("code", "")).strip().upper()
            if KRX_CODE.fullmatch(item_code):
                table[item_code] = (position, str(item.get("market", "")))
        if not table:
            raise RuntimeError("KR universe unavailable")
        return table

    try:
        return cache.get_or_set("seo_kr_rank", 6 * 3600, build).get(code, (0, ""))
    except Exception:
        return 0, ""


def _moving_average(closes: list[float], days: int) -> float | None:
    return sum(closes[:days]) / days if len(closes) >= days else None


def _rsi(closes: list[float], days: int = 14) -> float | None:
    """Wilder RSI over the latest `days` changes; closes are newest first."""
    if len(closes) < days + 1:
        return None
    ordered = closes[: days + 1][::-1]
    moves = [after - before for before, after in zip(ordered, ordered[1:])]
    gain = sum(move for move in moves if move > 0) / days
    loss = -sum(move for move in moves if move < 0) / days
    if loss == 0:
        return 100.0
    return 100 - 100 / (1 + gain / loss)


def _kr_stock_numbers(code: str, name: str, kind: str, records: list[dict], digest: dict) -> str:
    """The page's own figures, so ~2,700 KR stock pages stop sharing one sentence.

    Uses the same cached daily rows as /investor/<code> (close, change, investor
    net buying); nothing here is estimated, and a missing source yields no block."""
    if not digest:
        return ""
    rank, market = _kr_rank(code)
    closes = [float(row.get("close") or 0) for row in records if float(row.get("close") or 0) > 0]
    high, low = (max(closes), min(closes)) if closes else (0.0, 0.0)
    who = html.escape(name)
    lines = [
        f'{who}({code})은(는) {html.escape(market) + " 상장 종목으로 " if market else ""}'
        + (f"코스피·코스닥 시가총액 {rank:,}위입니다. " if rank else "")
        + f'{digest["date"]} 종가는 {digest["close"]:,.0f}원으로 전일 대비 {digest["change_pct"]:+.2f}% 움직였습니다.',
        f'최근 {digest["days"]}거래일({digest["first_date"]}~{digest["date"]}) 종가 기준 수익률은 '
        f'{digest["period_pct"]:+.2f}%, 이 기간 종가 범위는 {low:,.0f}~{high:,.0f}원입니다.',
        f'같은 기간 외국인 {_amount(digest["foreign_amount"])}, 기관 {_amount(digest["institution_amount"])}, '
        f'개인 {_amount(digest["individual_amount"])}을 순매매했습니다.',
    ]
    if kind == "outlook":
        # Naver's daily rows usually stop at ten sessions; use the longest window they cover.
        span = 20 if len(closes) >= 20 else 10
        ma5, ma_long, rsi = _moving_average(closes, 5), _moving_average(closes, span), _rsi(closes)
        facts = []
        if ma5 and ma_long:
            facts.append(
                f"5일 이동평균 {ma5:,.0f}원, {span}일 이동평균 {ma_long:,.0f}원으로 "
                + ("단기선이 장기선 위에 있습니다(정배열)." if ma5 > ma_long else "단기선이 장기선 아래에 있습니다(역배열).")
            )
            facts.append(f"종가는 {span}일 이동평균 대비 {(closes[0] / ma_long - 1) * 100:+.2f}% 위치입니다.")
        if rsi is not None:
            zone = "과매수 구간(70 이상)" if rsi >= 70 else "과매도 구간(30 이하)" if rsi <= 30 else "중립 구간"
            facts.append(f"RSI(14)는 {rsi:.1f}로 {zone}입니다.")
        if facts:
            lines.append(" ".join(facts) + " 지표는 참고 자료이며 매매 권유가 아닙니다.")
    rows = "".join(
        "<tr><td>{date}</td><td>{close:,.0f}원</td><td>{change:+,.0f}원</td>"
        "<td>{institution:+.1f}억</td><td>{foreign:+.1f}억</td></tr>".format(
            date=html.escape(str(row.get("date", ""))),
            close=float(row.get("close") or 0),
            change=float(row.get("change") or 0),
            institution=float(row.get("institution_amount") or 0),
            foreign=float(row.get("foreign_amount") or 0),
        )
        for row in records[:10]
    )
    table = (
        '<table style="border-collapse:collapse;max-width:760px;width:100%">'
        f'<caption style="text-align:left;margin-bottom:8px;color:#b9c9da">{who} 최근 10거래일 종가와 수급</caption>'
        '<thead><tr><th style="text-align:left;padding:4px 8px">날짜</th>'
        '<th style="text-align:right;padding:4px 8px">종가</th>'
        '<th style="text-align:right;padding:4px 8px">전일 대비</th>'
        '<th style="text-align:right;padding:4px 8px">기관</th>'
        '<th style="text-align:right;padding:4px 8px">외국인</th></tr></thead>'
        f'<tbody>{rows}</tbody></table>'
        if rows else ""
    )
    return "".join(f'<p style="max-width:760px;line-height:1.8">{line}</p>' for line in lines) + table


def _amount(value: float) -> str:
    return f"{value:+,.1f}억원"


MOVE_DAYS = 7


def _recent_move(entry: dict | None) -> str:
    """급등 / 급락 when this entry is a large, recent move with a stated reason, else ''."""
    if not entry or not entry.get("reason") or "뚜렷한 뉴스 없이" in str(entry["reason"])[:20]:
        return ""
    try:
        day = datetime.fromisoformat(str(entry["edition"])).date()
        pct = float(entry["change_pct"])
    except (TypeError, ValueError, KeyError):
        return ""
    if (datetime.now(public_markets.KST).date() - day).days > MOVE_DAYS or abs(pct) < 5:
        return ""
    return "급등" if pct > 0 else "급락"


def _mover_history(code: str, name: str, market: str = "kr") -> str:
    """Why this stock jumped or fell on the days it made the 급등·급락 editions.

    Each stored edition already explains the move with its news; this lists the stock's
    own lines from them (newest five) and links each to its dated edition, so a search for
    "<회사> 급등 이유" lands on a page that answers it. Rendering never waits on the store:
    until the index is built only the latest edition (as before) is shown."""
    try:
        entries = movers.history_for_stock(code, limit=None)
    except Exception:
        entries = []
    if not entries:
        try:
            latest = movers.for_stock(code)
        except Exception:
            latest = None
        entries = [latest] if latest else []
    if not entries:
        return ""
    # The 12:30 and 16:00 editions of one day usually explain the same move twice;
    # keep the day's latest (entries are newest first).
    by_day: dict[str, dict] = {}
    for entry in entries:
        by_day.setdefault(str(entry.get("edition")), entry)
    entries = list(by_day.values())
    who = html.escape(name)
    items = []
    for entry in entries[:5]:
        verb = "급등" if entry.get("direction") == "up" else "급락"
        pct = entry.get("change_pct")
        figure = f" {float(pct):+.2f}%" if isinstance(pct, (int, float)) else ""
        tag = f" · {html.escape(str(entry['limit']))}" if entry.get("limit") else ""
        items.append(
            f'<li><a href="{html.escape(str(entry["path"]))}">{html.escape(str(entry["edition"]))} '
            f'{html.escape(str(entry["slot_label"]))} {verb}{figure}</a>{tag}'
            f'<p style="margin:4px 0 12px;line-height:1.7">{html.escape(str(entry.get("reason") or ""))}</p></li>'
        )
    summary = ""
    if len(entries) > 1:
        ups = sum(1 for entry in entries if entry.get("direction") == "up")
        summary = (
            f'<p style="max-width:760px;line-height:1.8">{who}은(는) {html.escape(str(entries[-1]["edition"]))} 이후 '
            f'{len(entries)}거래일 급등·급락 이유 정리에 포함됐습니다(급등 {ups}일, 급락 {len(entries) - ups}일).</p>'
        )
    hub = "/movers/us" if market == "us" else "/movers"
    return (
        f'<section><h2>{who} 급등·급락 이유</h2>{summary}'
        f'<ol style="max-width:760px">{"".join(items)}</ol>'
        f'<p><a href="{hub}">오늘 급등·급락 종목 전체 보기</a></p></section>'
    )


def _kr_sector_peers(code: str) -> tuple[str, list[tuple[str, str]]]:
    """(sector, up to eight same-sector names by market value) for a KR stock.

    Uses the market map's own sector rules over the cached KRX board. The industry
    table is taken from the cache (or the bundled snapshot) and never fetched here, so
    a page render does not wait on KRX."""

    def build() -> dict:
        from app.services import market_map

        industries = cache.peek("krx_industry_map", max_stale_seconds=30 * 86400) or market_map._bundled_industry_map()
        sector_of: dict[str, str] = {}
        rows: dict[str, list[tuple[str, str]]] = {}
        for item in kr_universe():
            item_code = str(item.get("code", "")).strip().upper()
            if not KRX_CODE.fullmatch(item_code):
                continue
            sector = market_map._resolve_sector(item_code, industries)
            sector_of[item_code] = sector
            rows.setdefault(sector, []).append((item_code, str(item.get("name", ""))))
        if not sector_of:
            raise RuntimeError("KR universe unavailable")
        return {"of": sector_of, "rows": rows}

    try:
        table = cache.get_or_set("seo_kr_sector_peers", 6 * 3600, build)
    except Exception:
        return "", []
    sector = table["of"].get(code, "")
    if not sector or sector == "기타":
        return "", []
    # Other share classes of the same company (삼성전자우 for 삼성전자) share the first
    # five code digits; they are not a different company in the sector.
    return sector, [row for row in table["rows"].get(sector, []) if row[0][:5] != code[:5]][:8]


def _sector_section(code: str, name: str) -> str:
    sector, peers = _kr_sector_peers(code)
    if not peers:
        return ""
    links = "".join(f'<a href="/stock/{other}">{html.escape(other_name)} 주가</a>' for other, other_name in peers)
    return (
        f'<section><h2>같은 업종({html.escape(sector)}) 종목</h2>'
        f'<p style="max-width:760px;line-height:1.8">{html.escape(name)}은(는) {html.escape(sector)} 업종으로 분류됩니다. '
        f'같은 업종의 시가총액 상위 종목은 {", ".join(html.escape(n) for _, n in peers[:3])} 등입니다.</p>'
        f'<nav aria-label="같은 업종 종목" style="display:flex;flex-wrap:wrap;gap:12px">{links}</nav></section>'
    )


def is_unknown_kr_code(path: str) -> bool:
    """True for a six-digit code that is not listed on KOSPI or KOSDAQ.

    These answered 200 with a populated-looking shell, so Google logged every
    delisted or mistyped code — and every code it had ever crawled — as a real
    page and then filed it under soft 404. Answering 404 keeps those out of the
    index and stops them consuming the crawl budget the live pages need.

    Deliberately conservative: if the KRX universe failed to load we return False
    rather than 404 the entire KR side of the site.
    """
    match = (
        INVESTOR_ROUTE.fullmatch(path)
        or STOCK_ROUTE.fullmatch(path)
        or STOCK_LANDING_ROUTE.fullmatch(path)
        or re.fullmatch(r"/stock/([A-Za-z0-9.-]{1,16})/report", path)
    )
    if not match:
        return False

    def build() -> set[str]:
        codes = {str(item.get("code", "")).strip().upper() for item in kr_universe()}
        if not codes:
            raise RuntimeError("KR universe unavailable")
        return codes

    code = match.group(1).upper()
    if not KRX_CODE.fullmatch(code):
        # A ticker, not a KRX code: whether it has a page is _stock_entry's call.
        return False
    try:
        # Cached, so the six-digit check costs a set lookup rather than a re-sort of
        # the whole KRX board on every stock and investor page view.
        known = cache.get_or_set("seo_known_kr_codes", 6 * 3600, build)
    except Exception:
        return False
    if code in _kr_etf_names():
        return False
    return bool(known) and code not in known


def is_unknown_us_code(path: str) -> bool:
    match = STOCK_ROUTE.fullmatch(path.removesuffix("/report"))
    if not match or KRX_CODE.fullmatch(match[1]):
        return False
    code = match[1].upper()
    catalog = _us_catalog()
    if code in catalog or code.replace(".", "-") in catalog:
        return False

    from app.data import us_listing_directory

    # A partial or unavailable directory cannot prove that a ticker is unknown.
    return not us_listing_directory.lookup(code.replace(".", "-")) and bool(us_listing_directory.get_listings())


KST_SEO = __import__("zoneinfo").ZoneInfo("Asia/Seoul")


def _kr_live_quote(code: str) -> dict | None:
    """Today's price from the map snapshot already in memory (never a per-page fetch:
    crawler bursts over thousands of stock pages must not reach upstream)."""
    try:
        # The snapshot lives 60 s; its collection time is printed beside the price, so a
        # copy up to 30 minutes old is still an honest "as of" quote.
        found = public_markets.cached_stock(code, max_stale_seconds=1800)
    except Exception:
        return None
    if not found:
        return None
    value, row = found
    close, pct = row.get("close"), row.get("change_pct")
    if not close or pct is None:
        return None
    try:
        at = datetime.fromisoformat(str(value.get("collected_at"))).astimezone(KST_SEO)
    except ValueError:
        return None
    return {"close": float(close), "change_pct": float(pct), "iso": at.isoformat(timespec="minutes"),
            "stamp": f"{at.month}월 {at.day}일 {at:%H:%M}", "date": at.date().isoformat()}


def _live_line(name: str, live: dict | None) -> str:
    if not live:
        return ""
    return (f'<h2 style="margin-top:24px;font-size:22px">{html.escape(name)} 오늘 주가</h2>'
            f'<p>{html.escape(name)} 주가는 {live["stamp"]} 기준 {live["close"]:,.0f}원으로 전일 대비 '
            f'{live["change_pct"]:+.2f}% {"올랐" if live["change_pct"] > 0 else "내렸" if live["change_pct"] < 0 else "보합이었"}습니다. '
            '시세는 화면 집계 시각 기준이며 실제 체결 시각과 다를 수 있습니다.</p>')


def _stock_faq(name: str, code: str, live: dict | None, digest: dict) -> list[tuple[str, str]]:
    """Questions people actually type ("삼성전자 주가", "삼성전자 외국인"), answered with
    this page's own numbers only — no generated forecasts."""
    out: list[tuple[str, str]] = []
    if live:
        out.append((f"{name} 오늘 주가는 얼마인가요?",
                    f"{live['stamp']} 기준 {name}({code}) 주가는 {live['close']:,.0f}원, 전일 대비 {live['change_pct']:+.2f}%입니다."))
    elif digest:
        out.append((f"{name} 최근 종가는 얼마인가요?",
                    f"{digest['date']} 종가는 {digest['close']:,.0f}원으로 전 거래일 대비 {digest['change_pct']:+.2f}%입니다."))
    if digest:
        foreign = digest["foreign_amount"]
        out.append((f"{name} 외국인은 최근 사고 있나요, 팔고 있나요?",
                    f"최근 {digest['days']}거래일({digest['first_date']}~{digest['date']}) 외국인은 {_amount(foreign)}을 "
                    f"순{'매수' if foreign > 0 else '매도'}했고, 기관은 {_amount(digest['institution_amount'])}, "
                    f"개인은 {_amount(digest['individual_amount'])}입니다."
                    + (f" 외국인은 최근 {digest['streak']}거래일 연속 {digest['streak_side']}입니다." if digest["streak"] >= 2 else "")))
        out.append((f"{name} 최근 {digest['days']}거래일 수익률은?",
                    f"{digest['first_date']}부터 {digest['date']}까지 종가 기준 {digest['period_pct']:+.2f}%입니다."))
    return out


def _faq_html(pairs: list[tuple[str, str]]) -> str:
    if not pairs:
        return ""
    body = "".join(f'<h3 style="margin:16px 0 4px;font-size:17px">{html.escape(q)}</h3>'
                   f'<p style="max-width:760px;line-height:1.8;color:#b9c9da">{html.escape(a)}</p>' for q, a in pairs)
    return f'<h2 style="margin-top:32px;font-size:22px">자주 묻는 질문</h2>{body}'


def _faq_ld(pairs: list[tuple[str, str]]) -> dict:
    return {"@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}}
                                               for q, a in pairs]}


def _investor_faq(name: str, code: str, digest: dict) -> list[tuple[str, str]]:
    if not digest:
        return [
            (
                f"{name}({code}) 투자자별 매매동향은 어디서 확인하나요?",
                f"이 페이지에서 {name}의 날짜별 개인·기관·외국인 순매수 금액과 종가를 확인할 수 있습니다. "
                "거래일 종료 후 집계되며, 휴장일과 신규 상장 직후에는 데이터가 비어 있을 수 있습니다.",
            )
        ]
    foreign = digest["foreign_amount"]
    institution = digest["institution_amount"]
    return [
        (
            f"{name} 외국인 순매수는 최근 얼마인가요?",
            f"최근 {digest['days']}거래일({digest['first_date']}~{digest['date']}) 동안 외국인은 "
            f"{_amount(foreign)}을 순{'매수' if foreign > 0 else '매도'}했습니다. "
            f"같은 기간 기관은 {_amount(institution)}, 개인은 {_amount(digest['individual_amount'])}입니다.",
        ),
        (
            f"{name} 최근 종가와 등락률은 얼마인가요?",
            f"{digest['date']} 종가는 {digest['close']:,.0f}원으로 전 거래일 대비 "
            f"{digest['change']:+,.0f}원({digest['change_pct']:+.2f}%) 변동했으며, "
            f"{digest['days']}거래일 기준 누적 등락률은 {digest['period_pct']:+.2f}%입니다.",
        ),
        (
            f"{name} 수급 데이터는 얼마나 자주 갱신되나요?",
            "거래일마다 장 종료 후 집계된 확정 수치로 갱신됩니다. 무료 공개 데이터 특성상 "
            "하루 단위 집계이며, 장중 시간대별 실시간 수급은 제공되지 않습니다. "
            "순매수 금액은 투자자별 순매수 수량에 당일 종가를 곱해 산출한 근사치입니다.",
        ),
    ]

PAGES: dict[str, tuple[str, str]] = {
    **{f"/prices/{key}": (f"{name} 시세·1년 차트·일별 가격 | K-Stock Hub", f"{name}의 최근 1년 가격 차트와 일자별 시가, 고가, 저가, 종가 및 등락률을 확인하세요.")
       for key, name in (("usd-krw", "원/달러 환율"), ("bitcoin", "비트코인"), ("ethereum", "이더리움"), ("xrp", "리플 XRP"), ("wti", "WTI 유가 선물"), ("gold", "금 선물"), ("silver", "은 선물"))},
    "/sector/semiconductor": ("반도체 관련주·등락률 | K-Stock Hub", "코스피·코스닥 반도체 관련주의 현재가, 등락률과 거래대금을 비교합니다."),
    "/ranking/trading-value": ("오늘 거래대금 순위 | K-Stock Hub", "코스피·코스닥 종목을 오늘 거래대금 기준으로 비교합니다."),
    "/market/kospi/foreign-buying": ("종목별 외국인·기관 수급 전체보기 | K-Stock Hub", "코스피·코스닥 상장 종목의 외국인·기관·개인 순매수 금액을 비교하고 종목별 투자자 매매동향 페이지로 이동하세요."),
    "/ranking/us-etf": ("미국 ETF 거래대금 순위 | K-Stock Hub", "미국 주요 ETF의 현재가, 거래대금과 기간 수익률 순위입니다."),
    "/ranking/sp500-market-cap": ("S&P 500 시가총액 순위 | K-Stock Hub", "S&P 500 구성 종목의 시가총액을 비교합니다. 시가총액 데이터가 부족한 경우 지수 편입 비중을 표시합니다."),
    "/etf/compare/069500/102110": ("KODEX 200·TIGER 200 비교 | K-Stock Hub", "대표 코스피200 ETF의 가격, 거래대금과 기간 수익률을 나란히 비교합니다."),
    "/hub": ("K-Stock Hub 태양계 시장 탐험", "K-Stock Hub의 태양계 인터페이스에서 국내외 주식 시장과 주요 서비스를 탐험하세요."),
    "/": ("코스피맵 | 코스피·코스닥 히트맵, 오늘 증시와 급등주 한눈에", "코스피·코스닥·미국 증시 시세, 시가총액 맵, 거래대금 순위, ETF와 종목토론을 한곳에서 확인하세요."),
    "/desk": ("국내 주식 시세와 오늘의 시장 현황 | K-Stock Hub", "코스피·코스닥 지수, 국내 주식 현재가, 거래대금, 외국인·기관 수급과 오늘의 주목 종목을 확인하세요."),
    "/kospi-orbit": ("코스피 궤도 · 시가총액과 주가 등락 | KOSPIMAP", "코스피 상장 종목을 시가총액 크기와 최근 등락률에 따라 3D 궤도에서 탐색하세요."),
    "/kosdaq-orbit": ("코스닥 궤도 · 성장주 시가총액과 주가 등락 | KOSPIMAP", "코스닥 상장 종목의 시가총액과 최근 등락률을 3D 궤도에서 비교하세요."),
    "/pulse-board": ("증시 전광판 | 코스피·코스닥·나스닥100 상위 100종목 시세 | K-Stock Hub", "코스피·코스닥·나스닥100 시가총액 상위 100종목의 시세와 등락을 지수 흐름에 따라 색이 바뀌는 펄스 전광판으로 확인하세요."),
    "/pulse-board-ship": ("증시 전광판(구) | 바다와 배 펄스 전광판 | K-Stock Hub", "코스피·코스닥·나스닥100 시가총액 상위 100종목의 시세를 바다와 배 장면 위에 펼친 이전 증시 전광판입니다."),
    "/wave-zone": ("Wave Zone · 밤바다 3D 라운지 | KOSPIMAP", "달빛 아래 파도를 감상하며 3D 라운지를 탐험하세요. 투명 LED 창에서 코스피·코스닥 각 200종목과 나스닥100 100종목의 등락을 확인할 수 있습니다."),
    "/wave-zone/rail": ("Wave Zone 스카이 레일 · 500km/h 미래 진공 열차 | KOSPIMAP", "에테르 터미널에서 출발해 피오르 대폭포·설산·2050 미래 도시를 최고 시속 500km로 질주하는 3D 진공 튜브 스카이 레일 체험."),
    "/exchange": ("증권 거래소 · 3D 트레이딩 플로어 | KOSPIMAP", "672평 원형 아트리움 3D 증권 거래소. 라이트 코어와 59종 실시간 전광판으로 코스피·코스닥·S&P 500, 시장 지도, 수급, 세계 증시를 보고, 4개 층 갤러리와 명화 31점도 감상하세요."),
    "/stocks": ("종목정보 | 코스피·코스닥·S&P500 종목 시세와 토론 | K-Stock Hub", "코스피·코스닥·S&P 500 종목을 시가총액순으로 보고, 종목별 시세와 차트, 종목토론과 최신 뉴스를 한 화면에서 확인하세요."),
    "/map": ("코스피맵 | 코스피 시가총액 맵과 주식 히트맵", "코스피 주요 종목의 시가총액 비중과 등락률을 업종별 주식 히트맵으로 비교하세요."),
    "/kosdaq-map": ("코스닥 시가총액 맵과 주식 히트맵 | K-Stock Hub", "코스닥 주요 종목의 시가총액 비중과 등락률을 업종별로 확인하세요."),
    "/sp500-map": ("S&P 500 시가총액 맵과 미국 주식 히트맵 | K-Stock Hub", "S&P 500 종목의 시가총액 비중과 등락률을 한눈에 비교하는 미국 주식 히트맵입니다."),
    "/nasdaq-map": ("나스닥 시가총액 맵 · 나스닥 상위 500종목 히트맵 | K-Stock Hub", "나스닥 상장 시가총액 상위 500종목의 비중과 등락률을 업종별 실시간 주식 히트맵으로 한눈에 확인하세요. 나스닥 종합지수의 흐름을 종목 단위로 읽을 수 있습니다."),
    "/dow-map": ("다우 30 맵 · 다우존스 구성 종목 히트맵 | K-Stock Hub", "다우존스 산업평균지수 30개 구성 종목의 지수 내 가격 비중과 등락률을 히트맵으로 확인하세요."),
    "/my-heatmap": ("나만의 히트맵 · 내 종목으로 만드는 주식 히트맵 | K-Stock Hub", "코스피·코스닥·S&P 500·나스닥·다우 30에서 원하는 종목만 골라 나만의 주식 히트맵을 만들고, 여러 개를 탭으로 저장해 PC와 모바일에서 함께 쓰세요."),
    "/nasdaq100-map": ("나스닥 100 시가총액 맵 | K-Stock Hub", "나스닥 100 기술주의 시가총액 비중과 등락률을 실시간 주식 히트맵으로 확인하세요."),
    "/realestate-map": ("부동산 맵 · 아파트 실거래가 히트맵 | K-Stock Hub", "국토교통부 아파트 실거래가로 시·도, 시·군·구, 읍·면·동별 가격 상위 아파트의 시세와 기간별 등락을 히트맵으로 확인하세요."),
    "/etf": ("국내·미국 ETF 순위와 거래대금 | K-Stock Hub", "국내 ETF와 미국 ETF의 현재가, 등락률, 수익률과 거래대금 순위를 검색하고 비교하세요."),
    "/etf/kr": ("국내 ETF 마켓 · 인기 순위·수익률 비교 | K-Stock Hub", "국내 상장 ETF의 거래대금 인기 순위, 현재가, 기간별 수익률과 테마별 거래 흐름을 확인하고 최대 4개 상품을 비교하세요."),
    "/etf/us": ("해외 ETF 마켓 · 미국 ETF 인기 순위·수익률 비교 | K-Stock Hub", "미국 상장 해외 ETF의 거래대금 인기 순위, 달러 시세, 기간별 수익률과 테마별 흐름을 확인하고 최대 4개 상품을 비교하세요."),
    "/kospi-100": ("코스피 시가총액·거래대금 순위 TOP 100 | K-Stock Hub", "코스피 종목의 시가총액, 거래대금, 등락률과 기간 수익률 순위를 비교하세요."),
    "/kosdaq-100": ("코스닥 시가총액·거래대금 순위 TOP 100 | K-Stock Hub", "코스닥 종목의 시가총액, 거래대금과 상승·하락률 순위를 확인하세요."),
    "/nasdaq-100": ("나스닥 종목 시세와 순위 TOP 100 | K-Stock Hub", "나스닥 주요 종목의 주가, 시가총액, 거래량과 기간별 수익률을 비교하세요."),
    "/world-markets": ("전세계 증시 | 세계 주요 지수와 국가별 증시 뉴스 | K-Stock Hub", "14개 시장의 S&P 500, 코스피, 나스닥 등 주요 지수 17개를 히트맵과 수익률 차트로 비교하세요. 환율, 미국 국채 금리, 시가총액과 국가별 증시 뉴스를 함께 확인할 수 있습니다."),
    "/global-top100": ("세계 기업 시가총액 순위 TOP 100 | K-Stock Hub", "전 세계 기업 시가총액 순위와 국가·업종별 주요 기업 정보를 확인하세요."),
    "/global": ("미국 주식 시세와 종목 분석 | K-Stock Hub", "미국 주식 현재가, 등락률, 차트, 뉴스와 종목토론을 한 화면에서 확인하세요."),
    "/discussion-explorer": ("주식·ETF 종목토론 | K-Stock Hub", "국내외 주식과 ETF의 최근 게시글과 댓글을 3D 공간에서 탐색하세요."),
    "/news": ("오늘의 국내외 증시 뉴스 | K-Stock Hub", "국내 증시와 미국 증시에 영향을 주는 주요 경제·기업 뉴스를 확인하세요."),
    "/market-brief": ("오늘 브리핑 | K-Stock Hub", "오늘 코스피·코스닥 종가, 외국인·기관 수급, 거래대금, 상승 종목 비중과 업종 흐름을 분석한 데이터 기반 오늘 브리핑입니다."),
    "/dram-price": ("D램 현물가격과 메모리 반도체 가격 추이 | K-Stock Hub", "D램 현물가격과 메모리 반도체 가격 변화를 기간별 차트로 확인하세요."),
    "/ai-prediction": ("AI 주가 예측과 종목 분석 | K-Stock Hub", "국내외 주식의 AI 예측 결과와 기술적 지표, 과거 예측 채점 결과를 확인하세요."),
    "/fight": ("기업 시가총액 비교 | K-Stock Hub", "국내외 주요 기업의 시가총액과 기업 정보를 직관적으로 비교하세요."),
    "/index/kospi": ("코스피 지수 차트와 기술적 지표 | K-Stock Hub", "코스피 지수의 기간별 차트와 이동평균, RSI 등 보조지표를 확인하세요."),
    "/index/kosdaq": ("코스닥 지수 차트와 기술적 지표 | K-Stock Hub", "코스닥 지수의 기간별 차트와 이동평균, RSI 등 보조지표를 확인하세요."),
}

from app.services.discovery_catalog import RETIRED as RETIRED_SERVICES, SERVICES as DISCOVERY_PAGES
PAGES.update({path: (name + " | K-Stock Hub", description) for path, name, description in DISCOVERY_PAGES})
PAGES.update(market_guides.PAGES)
PAGES.update(public_markets.PAGES)
PAGES.update(index_landing.PAGES)
PAGES["/hot-issues"] = hot_issues.PAGE
PAGES["/movers"] = movers.PAGE
PAGES["/movers/us"] = movers.PAGE_US
PAGES["/themes"] = mover_themes.PAGE
PAGES.update({path: (card["title"], card["description"]) for path, card in SOCIAL_CARDS.items() if path.startswith("/community/")})


def legacy_redirect(path: str, query: dict[str, str]) -> str | None:
    """Resolve equivalent public URLs before the app loads."""
    clean = path.rstrip("/") or "/"
    rest = dict(query)
    target = ""
    if clean in RETIRED_SERVICES:
        # Retired research pages (2026-12-11): their state queries mean nothing elsewhere.
        target, rest = RETIRED_SERVICES[clean], {}
    elif clean == "/wave-zone" and path != clean:
        target = clean
    elif clean == "/news" and "code" in rest:
        code = re.sub(r"[^A-Za-z0-9.-]", "", rest.pop("code"))[:16].upper()
        target = "/news"
        if code:
            found, _, kind = _stock_entry(f"/stock/{code}")
            if kind == "kr_stock":
                if not is_unknown_kr_code(f"/stock/{found}"):
                    target = f"/stock/{found}/news"
            elif found:
                target = f"/stock/{found}"
    elif clean == "/etf":
        target = "/etf/us" if rest.get("region") == "US" else "/etf/kr"
        rest.pop("region", None)
    elif clean in {"/type2", "/pulse-board-2", "/sp500-orbit", "/market-brief/latest/kospi"}:
        target = {"/type2": "/hub", "/pulse-board-2": "/pulse-board",
                  "/sp500-orbit": "/nasdaq100-orbit", "/market-brief/latest/kospi": "/market-brief"}[clean]
    elif match := MARKET_BRIEF_ROUTE.fullmatch(clean):
        day, slug = match.groups()
        target = f"/market-brief/{day}/{_brief_target(slug)}"
    elif match := STOCK_ROUTE.fullmatch(clean.removesuffix("/report")):
        code = match[1]
        if code != code.upper() or "." in code:
            found, _, _ = _stock_entry(f"/stock/{code}")
            if found:
                target = f"/stock/{found}{'/report' if clean.endswith('/report') else ''}"
    if not target and clean != path and is_public_spa_path(clean):
        target = clean
    if not target or (target == path and rest == query):
        return None
    return target + ("?" + urlencode(rest) if rest else "")


def is_public_spa_path(path: str) -> bool:
    """The SPA routes outside the SEO catalog, plus its dynamic routes."""
    return (
        path in PAGES or path in SOCIAL_CARDS
        or path in {"/dashboard", "/desk2", "/support-success", "/drive", "/walk", "/drone-explore",
                    "/market-bubbles", "/market-bubbles2", "/battle", "/kospi-orbit", "/kosdaq-orbit",
                    "/nasdaq100-orbit", "/investors", "/investment-videos", "/space", "/wreckfang", "/ai-prediction/grading",
                    "/support", "/admin"}
        or path.startswith("/admin/")
        or re.fullmatch(
            r"/(?:walk/.+|global/treasuries/(?:2|5|10)|investors/[a-z]+|investor/[0-9]{6}|"
            r"stock/[A-Za-z0-9.-]{1,16}(?:/report)?|stock/[0-9]{6}/(?:outlook|news|investor)|"
            r"etf/compare/[A-Za-z0-9.-]+/[A-Za-z0-9.-]+|"
            r"market-brief/latest/(?:kosdaq|samsung|hynix|hyundai|sksquare|semco)|"
            r"(?:hot-issues|movers(?:/us)?)/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9]{4})", path
        ) is not None
        or MARKET_BRIEF_ROUTE.fullmatch(path) is not None
    )



def _replace_meta(document: str, selector: str, value: str) -> str:
    escaped = html.escape(value, quote=True)
    pattern = rf'(<meta\s+{selector}\s+content=")[^"]*("\s*/?>)'
    return re.sub(pattern, lambda match: match[1] + escaped + match[2], document, count=1)


def render_spa_shell(template: str, path: str, query: dict[str, str], *, hot_edition: dict | None = None,
                     movers_edition: dict | None = None,
                     dated_brief: tuple[dict | None, str, str] | None = None,
                     indexable: bool = True, stock_catalog: dict | None = None) -> str:
    canonical_path = "/hub" if path == "/type2" else path.rstrip("/") or "/"
    if canonical_path == "/walk" or canonical_path.startswith("/walk/"):
        from app.services.walk_share import expand_walk_query
        query = expand_walk_query(query)
    if canonical_path == "/etf":
        canonical_path = "/etf/us" if query.get("region") == "US" else "/etf/kr"
    brief, brief_day, brief_market = dated_brief if dated_brief is not None else _market_brief(canonical_path)
    if brief_day:
        canonical_path = f"/market-brief/{brief_day}/{brief_market}"
    stock_report = re.fullmatch(r"/stock/([A-Za-z0-9.-]{1,16})/report", canonical_path)
    stock_code, stock_name, stock_kind = _stock_entry(f"/stock/{stock_report.group(1)}" if stock_report else canonical_path)
    if stock_code:
        # /stock/aapl and /stock/AAPL are one page; say which is canonical.
        canonical_path = f"/stock/{stock_code}{'/report' if stock_report else ''}"
    stock_landing = STOCK_LANDING_ROUTE.fullmatch(canonical_path)
    stock_landing_kind = ""
    if stock_landing:
        stock_code = stock_landing.group(1)
        stock_landing_kind = stock_landing.group(2).lower()
        _, stock_name = _stock_identity(f"/stock/{stock_code}")
        stock_kind = "kr_stock"
    investor_code, investor_name = _investor_identity(canonical_path)
    page_lookup = "/market-brief" if brief_day else canonical_path
    title, description = PAGES.get(page_lookup, PAGES["/"])
    social = SOCIAL_CARDS.get(page_lookup)
    if social:
        title, description = social["title"], social["description"]
    foreign_rankings = None
    if canonical_path == INVESTOR_HUB:
        from app.services import foreign_buying_landing, investor_summary

        foreign_rankings = investor_summary.cached_rankings()
        meta = foreign_buying_landing.metadata(foreign_rankings)
        if meta:
            title, description = meta
        else:
            title = "외국인 순매수 종목 — 오늘 외국인·기관 순매수 상위 | K-Stock Hub"
    if stock_catalog:
        catalog_title = seo_content.stock_catalog_title(stock_catalog)
        title = f"{catalog_title} | KOSPIMAP"
        description = f"{catalog_title}에서 종목코드와 이름을 확인하고 시세·차트로 이동하세요."
    page_image = social.get("cdnRoot", SITE) + social["image"] if social else IMAGE
    image_alt = social["alt"] if social else ""
    hot_data = hot_edition
    if canonical_path == "/hot-issues":
        try:
            hot_data = hot_issues.current()
        except Exception:
            hot_data = {}
    if hot_data is not None:
        from app.services import hot_issues_og
        page_image = SITE + hot_issues_og.image_path(hot_data if hot_data.get("stories") else None)
        if hot_data.get("headline"):
            image_alt = f"오늘의 핫이슈 {hot_data['edition']} {hot_data['slot_label']}판 — {hot_data['headline']}"
            if hot_edition:
                title, description = hot_issues.edition_metadata(hot_edition)
            else:
                description = f"[{hot_data['slot_label']}판] {hot_data['headline']} — {description}"
    theme_data = None
    theme_route = re.fullmatch(r"/themes/([a-z-]{1,40})", canonical_path)
    if theme_route:
        theme_data = mover_themes.theme(theme_route[1])
        title, description = mover_themes.metadata(theme_data) if theme_data else mover_themes.PAGE
        indexable = indexable and bool(theme_data)
    movers_data = movers_edition
    if canonical_path in ("/movers", "/movers/us"):
        try:
            movers_data = movers.current(market="us" if canonical_path == "/movers/us" else "kr")
        except Exception:
            movers_data = {}
    if movers_data is not None:
        if movers_edition:
            title, description = movers.edition_metadata(movers_edition)
            page_image = SITE + movers.og_path(movers_edition)
        else:
            page_image = f"{SITE}{canonical_path}/og/latest.png"
            if movers_data.get("headline"):
                description = f"[{movers_data['slot_label']} {movers_data['slot_name']}] {movers_data['headline']} — {description}"[:300]
                edition_day = str(movers_data.get("edition") or "")
                if len(edition_day) == 10:
                    # "오늘의 급등주" is searched by date every morning: the date in the title
                    # tells the searcher (and the engine) this list is today's.
                    when = f"{int(edition_day[5:7])}월 {int(edition_day[8:10])}일 {movers_data.get('slot_name', '')}".strip()
                    title = (f"오늘의 나스닥100 급등주·급락주 이유 ({when}) — 미국 주식 특징주 | KOSPIMAP"
                             if canonical_path == "/movers/us"
                             else f"오늘의 급등주·급락주 이유 ({when}) — 상한가·특징주 총정리 | KOSPIMAP")
        if movers_data.get("headline"):
            image_alt = f"급등·급락 이유 {movers_data['edition']} {movers_data['slot_label']} — {movers_data['headline']}"
    if canonical_path in index_landing.BY_PATH:
        # The level itself leads the snippet: it is what the searcher came for.
        try:
            lead = index_landing.headline(index_landing.payload(index_landing.BY_PATH[canonical_path]))
        except Exception:
            lead = ""
        if lead:
            description = f"{lead} — {description}"
        landing_market = index_landing.LANDINGS[index_landing.BY_PATH[canonical_path]]["market"]
        page_image = f"{SITE}/market-card/{landing_market}.png"
        image_alt = f"{index_landing.LANDINGS[index_landing.BY_PATH[canonical_path]]['name']} 시장 상승·하락 분포 카드"
    is_walk = canonical_path == "/walk" or canonical_path.startswith("/walk/")
    if is_walk:
        # Link-preview crawlers do not run the apartment chooser. Keep the public
        # apartment identity in the URL so sharing never needs a map/DB warm-up.
        raw_name = query.get("name") or query.get("place") or ":".join(query.get("id", "").split(":")[3:])
        walk_name = " ".join("".join(ch for ch in raw_name if ch.isprintable() and ch not in '<>"\\').split())[:80]
        title = f"{walk_name + ' | ' if walk_name else ''}룸투어(임장) | KOSPIMAP"
        description = f"{walk_name + '의 ' if walk_name else '아파트 '}평형과 원본 도면을 확인하고, 가구가 배치된 실내를 3D로 둘러보세요."
        page_image = f"{SITE}/img/social/walk-roomtour-v1.png"
        image_alt = "KOSPIMAP 룸투어(임장) 안내용 아파트 거실 이미지"
    if brief:
        subject = str(brief.get("name") or {"kospi": "코스피", "kosdaq": "코스닥"}.get(brief_market, brief_market.upper()))
        headline = " ".join(str((brief.get("story") or {}).get("headline") or "").split())
        title = f"{headline} — {brief_day} {subject} 장 마감 브리핑 | K-Stock Hub" if headline else f"{brief_day} {subject} 장 마감 브리핑 | K-Stock Hub"
        description = _brief_description(brief, brief_day, brief_market)
        if brief_market in {"kospi", "kosdaq"}:
            page_image = f"{SITE}/market-brief/og/{brief_day}/{brief_market}.png"
    elif stock_code:
        if stock_report:
            title = f"{stock_name}({stock_code}) 종목 한 장 보고서 | K-Stock Hub"
            description = f"{stock_name}({stock_code}) 가격 변화, 기간 수익률, 거래량, 기술 지표와 업종 비교 근거를 한 장 보고서로 확인하세요."
        elif stock_landing_kind == "investor":
            title = f"{stock_name} 외국인·기관 수급 | K-Stock Hub"
            description = f"{stock_name}({stock_code})의 날짜별 외국인·기관·개인 순매수와 주가 흐름을 확인하세요."
        elif stock_landing_kind == "outlook":
            title = f"{stock_name} 주가 전망·기술적 분석 | K-Stock Hub"
            description = f"{stock_name}({stock_code})의 RSI, MACD, 이동평균과 데이터 기반 다음 거래일 전망을 확인하세요."
        elif stock_landing_kind == "news":
            title = f"{stock_name} 관련 뉴스·주가 | K-Stock Hub"
            description = f"{stock_name}({stock_code}) 주가와 최신 관련 뉴스를 날짜순으로 확인하세요."
        elif stock_kind == "kr_etf":
            title = f"{stock_name} ETF 시세·차트·수익률 ({stock_code}) | K-Stock Hub"
            description = f"{stock_name}({stock_code}) ETF의 현재가, 등락률, 거래량, 기간별 수익률과 차트, 기술적 지표, 종목토론을 한 페이지에서 확인하세요."
        elif stock_kind == "us_stock":
            title = f"{stock_name}({stock_code}) 주가·차트 — 미국 주식 | K-Stock Hub"
            description = f"미국 주식 {stock_name}({stock_code})의 현재가와 프리마켓·애프터마켓 시세, 차트, 기술적 지표, 관련 뉴스와 종목토론을 원화 환산과 함께 확인하세요."
        elif stock_kind == "us_etf":
            title = f"{stock_name}({stock_code}) 시세·차트 — 미국 ETF | K-Stock Hub"
            description = f"미국 ETF {stock_name}({stock_code})의 현재가, 등락률, 차트, 기술적 지표와 종목토론을 확인하세요."
        else:
            title = f"{stock_name} 주가·차트·외국인 기관 수급 | K-Stock Hub"
            description = f"{stock_name}({stock_code}) 주가, 등락률, 거래량, 차트, 기술적 지표, 외국인·기관 수급과 최신 뉴스를 한 페이지에서 확인하세요."

    # A shared 3D view link (/realestate-map?complex=…&3d=1): the preview names the
    # complex. Its id ends with the complex name ("11680:청담동:106-7:에테르노청담").
    if canonical_path == "/realestate-map" and query.get("3d") == "1" and query.get("complex"):
        # The complex's own name and 동 (many ids are "<구 code>:<serial>", no name in them).
        from . import realestate_map
        label = realestate_map.complex_label(query["complex"][:200])
        clean = lambda v: "".join(ch for ch in v if ch.isprintable() and ch not in '<>"').strip()
        complex_name = clean(label[0])[:60] if label else ""
        area = clean(label[1])[:20] if label else ""
        # (never a code: a complex that can't be looked up is just "아파트 단지")
        shown = complex_name or "아파트 단지"
        page_image = f"{SITE}/img/realestate-3d-og.jpg"
        image_alt = f"{shown} 3D 웹뷰"
        title = f"{shown} 3D 단지뷰 | K-Stock Hub"
        description = (
            f"{area + ' ' if area else ''}{shown} — 실측 건물 윤곽·지형으로 만든 3D 단지뷰로 둘러보세요. "
            "시간대에 따른 햇빛과 그림자, 비·눈 날씨까지 바꿔 볼 수 있습니다."
        )

    code = re.sub(r"[^A-Za-z0-9.-]", "", query.get("code", ""))[:16]
    supplied_name = re.sub(r"[<>\r\n]", "", query.get("name", "")).strip()[:80]
    display_name = supplied_name or code
    canonical_query: dict[str, str] = {}
    public_market = query.get("market", "kospi")
    if public_market not in public_markets.MARKETS:
        public_market = "kospi"
    if canonical_path in public_markets.PAGES:
        if public_market != "kospi":
            canonical_query["market"] = public_market
        page_image = f"{SITE}/market-card/{public_market}.png"
        image_alt = f"{public_markets.MARKETS[public_market]['name']} 시장 표본 분포와 집계 시각"
        if canonical_path == "/today":
            title, description = public_markets.today_metadata(public_market)
    stock_share_query: dict[str, str] = {}
    if code and canonical_path in {"/desk", "/global", "/discussion-explorer"}:
        stock_share_query["code"] = code
        if display_name:
            stock_share_query["name"] = display_name
            market_word = "미국 주식" if canonical_path == "/global" else "주식"
            title = f"{display_name} {market_word} 시세·차트·수급 | K-Stock Hub"
            description = f"{display_name}({code})의 현재가, 등락률, 차트, 투자자 수급과 최신 종목 정보를 확인하세요."
        if canonical_path != "/discussion-explorer":
            selected, _, kind = _stock_entry(f"/stock/{code}")
            if selected and (kind != "kr_stock" or not is_unknown_kr_code(f"/stock/{selected}")):
                canonical_path = f"/stock/{selected}"
    investor_records: list[dict] = []
    investor_digest: dict = {}
    kr_records: list[dict] = []
    kr_digest: dict = {}
    kr_live: dict | None = None
    if stock_code and stock_kind == "kr_stock" and not stock_report:
        try:
            kr_records = investor_fetcher.cached_investor_trend(stock_code, 30)
        except Exception:
            kr_records = []
        kr_digest = _investor_digest(kr_records)
        if not stock_landing_kind:
            kr_live = _kr_live_quote(stock_code)
            title = f"{stock_name} 주가·차트 — 오늘 시세·외국인 기관 수급 | K-Stock Hub"
            if kr_live and not kr_digest:
                description = (f"{stock_name}({stock_code}) 현재가 {kr_live['close']:,.0f}원({kr_live['change_pct']:+.2f}%, "
                               f"{kr_live['stamp']} 기준). 차트, 기술적 지표, 외국인·기관 수급과 최신 뉴스를 확인하세요.")
        if kr_digest and not stock_landing_kind:
            lead = (
                f"{stock_name}({stock_code}) 현재가 {kr_live['close']:,.0f}원({kr_live['change_pct']:+.2f}%, "
                f"{kr_live['stamp']} 기준). "
                if kr_live
                else f"{stock_name}({stock_code}) {kr_digest['date']} 종가 {kr_digest['close']:,.0f}원"
                f"({kr_digest['change_pct']:+.2f}%). "
            )
            description = (
                lead
                + f"최근 {kr_digest['days']}거래일 {kr_digest['period_pct']:+.2f}%, "
                f"외국인 {kr_digest['foreign_amount']:+,.0f}억·기관 {kr_digest['institution_amount']:+,.0f}억 순매매. "
                "차트, 기술적 지표, 수급과 뉴스를 확인하세요."
            )
    if stock_kind in {"kr_stock", "us_stock"} and stock_code and not stock_report and not stock_landing_kind:
        # "<회사> 급등 이유" is what people search on the day: say it in the title while it is recent.
        try:
            recent = movers.history_for_stock(stock_code, limit=1)
            moved = recent[0] if recent else movers.for_stock(stock_code)
        except Exception:
            moved = None
        label = _recent_move(moved)
        if label:
            when = f"{int(moved['edition'][5:7])}/{int(moved['edition'][8:10])}"
            title = f"{stock_name} {label} 이유({when})·주가·차트 | K-Stock Hub"
            reason = " ".join(str(moved["reason"]).split())
            # The first sentence usually says what the company does; the searcher wants the cause.
            intro, _, rest = reason.partition("다. ")
            if rest and not re.search("상승|하락|올랐|내렸|급등|급락|강세|약세|상한가|하한가", intro):
                reason = rest
            description = f"{moved['edition']} {stock_name} {float(moved['change_pct']):+.2f}% {label} 이유: {reason}"
            if len(description) > 158:
                description = description[:157] + "…"
    if investor_code:
        try:
            investor_records = investor_fetcher.cached_investor_trend(investor_code, 30)
        except Exception:
            investor_records = []
        investor_digest = _investor_digest(investor_records)
        title = f"{investor_name} 외국인·기관 매매동향 ({investor_code}) | K-Stock Hub"
        if investor_digest:
            # Every one of these pages used to ship the same sentence with a different
            # name substituted in — ~2,700 descriptions Google could only read as one
            # template. Quoting the page's actual numbers makes each one unique and
            # gives the snippet something worth clicking.
            description = (
                f"{investor_name}({investor_code}) 최근 {investor_digest['days']}거래일 외국인 "
                f"{investor_digest['foreign_amount']:+,.0f}억, 기관 {investor_digest['institution_amount']:+,.0f}억, "
                f"개인 {investor_digest['individual_amount']:+,.0f}억. "
                f"{investor_digest['date']} 종가 {investor_digest['close']:,.0f}원"
                f"({investor_digest['change_pct']:+.2f}%). 날짜별 투자자 순매수 추이."
            )
        else:
            description = (
                f"{investor_name}({investor_code})의 날짜별 개인·기관·외국인 순매수 금액(억원)과 "
                "종가 추이를 확인하세요."
            )

    canonical = f"{SITE}{canonical_path}"
    if canonical_query:
        canonical += "?" + urlencode(canonical_query)
    # What a shared link previews as: the page itself. A shared 3D view keeps its complex
    # and view in og:url (a crawler following og:url to the bare map page would preview
    # the map instead); the canonical stays the page, for search engines.
    share_url = canonical
    if stock_share_query and canonical_path == "/discussion-explorer":
        share_url += "?" + urlencode(stock_share_query)
    if is_walk:
        # og:url must keep the destination apartment; otherwise Kakao can merge
        # different flats into the generic /walk card. Exclude return paths and
        # browser-only state from the public share identity.
        from app.services.walk_share import compact_walk_query
        keep = compact_walk_query(query)
        share_url = f"{SITE}{canonical_path}" + ("?" + urlencode(keep) if keep else "")
    if canonical_path == "/realestate-map" and query.get("3d") == "1" and query.get("complex"):
        keep = {k: query[k] for k in ("sido", "sgg", "dong", "complex", "3d", "hour", "weather") if query.get(k)}
        share_url = f"{SITE}{canonical_path}?{urlencode(keep)}"

    if canonical_path == "/pulse-board":
        # The board's preview changed (celestial whale card); messengers had cached the old one
        # under the bare address, so shares are keyed to a fresh one.
        share_url = f"{SITE}/pulse-board?v=3"

    document = re.sub(r"<title>.*?</title>", lambda _: f"<title>{html.escape(title)}</title>", template, count=1, flags=re.S)
    document = _replace_meta(document, 'name="description"', description)
    if (not indexable or (brief_day and not brief) or canonical_path in {"/desk2", "/support-success"}
            or canonical_path.startswith(("/admin", "/market-brief/latest/"))):
        document = _replace_meta(document, 'name="robots"', "noindex,follow")
    if page_lookup == "/market-brief":
        document = _replace_meta(
            document,
            'name="keywords"',
            "오늘 증시 마감, 코스피 장 마감, 코스닥 장 마감, 국내 증시 분석, 외국인 기관 수급, 주식 시황, 오늘 브리핑",
        )
    document = _replace_meta(document, 'property="og:title"', title)
    document = _replace_meta(document, 'property="og:description"', description)
    document = _replace_meta(document, 'property="og:url"', share_url)
    document = _replace_meta(document, 'property="og:type"', "article" if brief or hot_edition or movers_edition or canonical_path in market_guides.GUIDES else "website")
    document = _replace_meta(document, 'property="og:image"', page_image)
    document = _replace_meta(document, 'property="og:image:secure_url"', page_image)
    document = _replace_meta(document, 'property="og:image:type"', "image/jpeg" if page_image.lower().endswith((".jpg", ".jpeg")) else "image/png")
    document = _replace_meta(document, 'property="og:image:alt"', image_alt or (f"{brief_day} {brief_market.upper()} 오늘 브리핑 핵심 지표" if brief else "K-Stock Hub 시장 데이터"))
    if social and social.get("width") and social.get("height") and not is_walk:
        document = _replace_meta(document, 'property="og:image:width"', str(social["width"]))
        document = _replace_meta(document, 'property="og:image:height"', str(social["height"]))
    if is_walk:
        document = _replace_meta(document, 'property="og:image:width"', "1729")
        document = _replace_meta(document, 'property="og:image:height"', "910")
    document = _replace_meta(document, 'name="twitter:title"', title)
    document = _replace_meta(document, 'name="twitter:description"', description)
    document = _replace_meta(document, 'name="twitter:image"', page_image)
    document = _replace_meta(document, 'name="twitter:image:alt"', image_alt or (f"{brief_day} {brief_market.upper()} 오늘 브리핑 핵심 지표" if brief else "K-Stock Hub 시장 데이터"))
    document = re.sub(
        r'(<link\s+rel="canonical"\s+href=")[^"]*("\s*/?>)',
        rf"\g<1>{html.escape(canonical, quote=True)}\g<2>",
        document,
        count=1,
    )

    structured: dict = {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": title,
        "description": description,
        "url": canonical,
        "image": page_image,
        "isPartOf": {"@type": "WebSite", "name": "K-Stock Hub", "url": SITE},
        "inLanguage": "ko-KR",
    }
    if brief:
        published = str(brief.get("created_at") or "")
        structured = {
            "@context": "https://schema.org",
            "@type": "Article",
            "headline": title.removesuffix(" | K-Stock Hub"),
            "description": description,
            "image": [page_image],
            **({"datePublished": published} if published else {}),
            "mainEntityOfPage": {"@type": "WebPage", "@id": canonical},
            "author": {"@type": "Organization", "name": "K-Stock Hub", "url": SITE},
            "publisher": {"@type": "Organization", "name": "K-Stock Hub", "url": SITE},
            "inLanguage": "ko-KR",
        }
    elif stock_code:
        structured = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "WebPage",
                    "name": title,
                    "description": description,
                    "url": canonical,
                    "isPartOf": {"@type": "WebSite", "name": "K-Stock Hub", "url": SITE},
                    "about": {
                        "@type": "InvestmentFund" if stock_kind in {"kr_etf", "us_etf"} else "Corporation",
                        "name": stock_name,
                        "identifier": stock_code,
                    },
                    "inLanguage": "ko-KR",
                },
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": [
                        {"@type": "ListItem", "position": 1, "name": "K-Stock Hub", "item": SITE},
                        {
                            "@type": "ListItem",
                            "position": 2,
                            "name": {"kr_etf": "국내 ETF", "us_etf": "미국 ETF", "us_stock": "해외 주식"}.get(stock_kind, "국내 주식"),
                            "item": f"{SITE}{ {'kr_etf': '/etf/kr', 'us_etf': '/etf/us', 'us_stock': '/global'}.get(stock_kind, '/desk') }",
                        },
                        {"@type": "ListItem", "position": 3, "name": stock_name, "item": canonical},
                    ],
                },
            ],
        }
        if stock_kind == "kr_stock" and not stock_report and not stock_landing_kind:
            page = structured["@graph"][0]
            modified = (kr_live or {}).get("iso") or (kr_digest or {}).get("date")
            if modified:
                page["dateModified"] = modified
            faq = _stock_faq(stock_name, stock_code, kr_live, kr_digest)
            if faq:
                structured["@graph"].append(_faq_ld(faq))
    elif investor_code:
        structured = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "WebPage",
                    "name": title,
                    "description": description,
                    "url": canonical,
                    "isPartOf": {"@type": "WebSite", "name": "K-Stock Hub", "url": SITE},
                    "about": {"@type": "Corporation", "name": investor_name, "identifier": investor_code},
                    "inLanguage": "ko-KR",
                },
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": [
                        {"@type": "ListItem", "position": 1, "name": "K-Stock Hub", "item": SITE},
                        {"@type": "ListItem", "position": 2, "name": "국내 주식", "item": f"{SITE}/desk"},
                        {"@type": "ListItem", "position": 3, "name": "외국인·기관 수급", "item": f"{SITE}{INVESTOR_HUB}"},
                        {"@type": "ListItem", "position": 4, "name": investor_name, "item": canonical},
                    ],
                },
                {
                    "@type": "Dataset",
                    "name": f"{investor_name}({investor_code}) 투자자별 순매수 추이",
                    "description": description,
                    "url": canonical,
                    "creator": {"@type": "Organization", "name": "K-Stock Hub", "url": SITE},
                    "temporalCoverage": (
                        f"{investor_digest['first_date']}/{investor_digest['date']}"
                        if investor_digest
                        else ""
                    ),
                    "variableMeasured": ["종가", "개인 순매수", "기관 순매수", "외국인 순매수"],
                    "isAccessibleForFree": True,
                    "inLanguage": "ko-KR",
                },
                {
                    "@type": "FAQPage",
                    "mainEntity": [
                        {
                            "@type": "Question",
                            "name": question,
                            "acceptedAnswer": {"@type": "Answer", "text": answer},
                        }
                        for question, answer in _investor_faq(investor_name, investor_code, investor_digest)
                    ],
                },
            ],
        }
    if canonical_path in market_guides.PAGES:
        structured = market_guides.structured_data(canonical_path, SITE)
    if canonical_path in index_landing.BY_PATH:
        structured = index_landing.structured_data(canonical_path, SITE)
    if hot_data is not None:
        structured = hot_issues.structured_data(SITE, hot_data, archive=hot_edition is not None)
    if movers_data is not None:
        structured = movers.structured_data(SITE, movers_data, archive=movers_edition is not None)
    if canonical_path == INVESTOR_HUB:
        from app.services import foreign_buying_landing

        structured = foreign_buying_landing.structured_data(SITE, foreign_rankings, title, description)
    if canonical_path == "/world-markets":
        from app.services.world_faq import WORLD_FAQ
        structured = {"@context": "https://schema.org", "@graph": [
            {k: v for k, v in structured.items() if k != "@context"}, _faq_ld(WORLD_FAQ)]}
    if canonical_path in getattr(public_markets, "MAP_FAQ_PATHS", {}):
        snapshot_value = cache.peek(f"public_market:v1:{public_markets.PAGE_MARKETS[canonical_path]}", max_stale_seconds=3600)
        faq = public_markets.map_faq(canonical_path, snapshot_value)
        structured = {"@context": "https://schema.org", "@graph": [
            {k: v for k, v in structured.items() if k != "@context"}
            | ({"dateModified": snapshot_value["collected_at"]} if snapshot_value else {}),
            _faq_ld(faq)]}
    script = '<script id="route-structured-data" type="application/ld+json">' + json.dumps(structured, ensure_ascii=False).replace("</", "<\\/") + "</script>"
    if brief:
        seed = json.dumps({"day": brief_day, "market": brief_market.upper(), "report": brief}, ensure_ascii=False).replace("</", "<\\/")
        script += f'<script id="initial-market-brief" type="application/json">{seed}</script>'
    if stock_catalog:
        seed = json.dumps(stock_catalog, ensure_ascii=False).replace("</", "<\\/")
        script += f'<script id="stock-catalog-data" type="application/json">{seed}</script>'
    document = document.replace("</head>", f"{script}\n  </head>", 1)

    # Naver's Yeti can render JavaScript, but its official SPA guidance still
    # recommends server-rendering the important content. React replaces this
    # lightweight shell as soon as it mounts; crawlers and slow connections get
    # a meaningful heading, summary, and crawlable internal links immediately.
    links = [
        ("/movers", "오늘 급등주·급락주 이유 · 특징주 상한가"), ("/world-markets", "전세계 증시 · 세계 증시 순위"), ("/themes", "테마주 급등 이유"), ("/hot-issues", "오늘의 핫이슈"), ("/kospi", "코스피 지수"), ("/kosdaq", "코스닥 지수"), ("/nasdaq", "나스닥 지수"),
        ("/stocks", "국내외 종목 검색"), ("/desk", "국내 주식 시세"), ("/map", "코스피맵 · 코스피 시가총액 맵"),
        ("/kosdaq-map", "코스닥 히트맵 · 코스닥 시가총액 맵"), ("/etf/kr", "국내 ETF"), ("/etf/us", "해외 ETF"),
        ("/sp500-map", "S&P 500 히트맵"), ("/nasdaq-map", "나스닥 히트맵"), ("/nasdaq100-map", "나스닥 100 히트맵"), ("/dow-map", "다우 30 히트맵"),
        ("/realestate-map", "부동산 맵"),
        ("/news", "증시 뉴스"), ("/market-brief", "오늘 브리핑"),
        ("/pulse-board", "증시 전광판"), ("/exchange", "3D 증권 거래소"),
        ("/guides", "주식 시장 읽는 법"), ("/today", "오늘 증시 한눈에"), ("/share-market", "시장 카드·퍼가기"),
        ("/ranking/trading-value", "국내 주식 거래대금 순위"), ("/sector/semiconductor", "반도체 관련주"),
        ("/ranking/us-etf", "미국 ETF 거래대금 순위"), ("/ranking/sp500-market-cap", "S&P 500 시가총액 순위"),
        ("/prices/usd-krw", "원/달러 환율"), ("/prices/bitcoin", "비트코인 시세"),
        ("/discussion-explorer", "종목토론"),
        (INVESTOR_HUB, "외국인·기관 수급 종목"),
        ("/stock/005930", "삼성전자 주가"), ("/stock/000660", "SK하이닉스 주가"),
        ("/stock/373220", "LG에너지솔루션 주가"), ("/stock/207940", "삼성바이오로직스 주가"),
        ("/stock/005380", "현대차 주가"), ("/stock/035420", "NAVER 주가"),
    ]
    nav = "".join(f'<a href="{href}">{html.escape(label)}</a>' for href, label in links)
    report_content = ""
    security_snapshot = ""
    if stock_catalog:
        report_content = seo_content.render_stock_catalog(stock_catalog)
    elif brief:
        report_content = seo_content.closing_brief(brief, brief_day, brief_market)
    elif canonical_path == "/market-brief":
        report_content = seo_content.brief_archive()
    elif canonical_path in {"/stocks", "/etf/kr", "/etf/us", "/global", "/dram-price"}:
        report_content = seo_content.market_directory(canonical_path, kr_universe)
    elif canonical_path in {"/kospi-orbit", "/kosdaq-orbit", "/pulse-board"}:
        report_content = seo_content.immersive_market_links(canonical_path)
    elif stock_report and stock_code:
        report_content = (
            f'<p>{html.escape(description)}</p>'
            '<p>수신 시세와 일별 종가 지표의 기준을 구분하며, 누락된 수치는 추정하지 않습니다.</p>'
            f'<nav aria-label="보고서 분석 근거"><a href="/stock/{stock_code}">종목 상세와 분석 원표</a></nav>'
        )
    elif stock_code and stock_kind != "kr_stock":
        is_us = stock_kind.startswith("us")
        asset = "ETF" if stock_kind.endswith("etf") else "STOCK"
        intro = (
            f'<p>{html.escape(stock_name)}({stock_code})의 현재가와 기간별 차트, 거래량, '
            + ("프리마켓·애프터마켓 시세, " if stock_kind == "us_stock" else "")
            + '이동평균·RSI·MACD 등 기술적 지표, 관련 뉴스와 종목토론을 제공합니다.'
            + (" 원화 환산 가격과 원화 기준 수익률도 함께 볼 수 있습니다." if is_us else "")
            + '</p>'
        )
        neighbours = "".join(
            f'<a href="/stock/{html.escape(other)}">{html.escape(other_name)} 시세</a>'
            for other, other_name in _detail_neighbours(stock_code, stock_kind)
        )
        hub = {"kr_etf": ("/etf/kr", "국내 ETF 순위"), "us_etf": ("/etf/us", "미국 ETF 순위"), "us_stock": ("/global", "해외 증시")}[stock_kind]
        security_snapshot = seo_content.security_snapshot(stock_code, stock_name, stock_kind)
        report_content = (
            f'{intro}{_mover_history(stock_code, stock_name, "us") if stock_kind == "us_stock" else ""}{security_snapshot}'
            '<nav aria-label="종목 관련 정보" style="display:flex;flex-wrap:wrap;gap:12px">'
            f'<a rel="nofollow" href="/discussion-explorer?code={html.escape(stock_code)}&amp;name={html.escape(stock_name, quote=True)}'
            f'&amp;market={"US" if is_us else "KR"}&amp;asset={asset}">{html.escape(stock_name)} 종목토론</a>'
            f'<a href="{hub[0]}">{hub[1]}</a>'
            + ('<a href="/sp500-map">S&amp;P 500 맵</a>' if stock_kind == "us_stock" else "")
            + '</nav>'
            + (
                '<nav aria-label="비슷한 종목" style="display:flex;flex-wrap:wrap;gap:12px">'
                f'{neighbours}</nav>'
                if neighbours
                else ""
            )
        )
    elif stock_code:
        # /stock/<code>, /outlook and /news used to emit byte-identical bodies, so the
        # only thing separating them was a <title> the client then overwrote with the
        # generic desk copy. Each landing page states what is actually on it.
        intro = {
            "outlook": (
                f'<p>{html.escape(stock_name)}({stock_code})의 RSI(14), MACD, 이동평균선 배열과 '
                '거래량 추이를 바탕으로 한 다음 거래일 전망 지표입니다. 투자 판단의 참고 자료이며 '
                '매매 권유가 아닙니다.</p>'
            ),
            "news": (
                f'<p>{html.escape(stock_name)}({stock_code}) 관련 최신 뉴스를 날짜순으로 모았습니다. '
                '기사 제목과 함께 당일 주가·등락률을 나란히 확인할 수 있습니다.</p>'
            ),
        }.get(
            stock_landing_kind,
            f'<p>{html.escape(stock_name)}({stock_code}) 현재가와 기간별 차트, 거래량, 기술적 지표, '
            '외국인·기관 매매동향 및 관련 뉴스를 제공합니다.</p>',
        )
        siblings = "".join(
            f'<a href="{href}">{html.escape(label)}</a>'
            for href, label in (
                (f"/stock/{stock_code}", f"{stock_name} 주가·차트"),
                (f"/investor/{stock_code}", f"{stock_name} 외국인·기관 수급"),
                (f"/stock/{stock_code}/outlook", f"{stock_name} 주가 전망"),
                (f"/stock/{stock_code}/news", f"{stock_name} 관련 뉴스"),
            )
            if href != canonical_path
        )
        neighbours = "".join(
            f'<a href="/stock/{other}">{html.escape(other_name)} 주가</a>'
            for other, other_name in _detail_neighbours(stock_code, "kr_stock")
        )
        stock_faq = [] if stock_landing_kind else _stock_faq(stock_name, stock_code, kr_live, kr_digest)
        report_content = (
            f'{intro}{_live_line(stock_name, kr_live)}{_mover_history(stock_code, stock_name)}'
            + _kr_stock_numbers(stock_code, stock_name, stock_landing_kind, kr_records, kr_digest)
            + _faq_html(stock_faq)
            + ("" if stock_landing_kind else _sector_section(stock_code, stock_name))
            + '<nav aria-label="종목 관련 분석" style="display:flex;flex-wrap:wrap;gap:12px">'
            f'{siblings}'
            f'<a rel="nofollow" href="/discussion-explorer?code={stock_code}&amp;name={html.escape(stock_name, quote=True)}">{html.escape(stock_name)} 종목토론</a>'
            '<a href="/market-brief">오늘 브리핑</a></nav>'
            + (
                '<nav aria-label="비슷한 시가총액 종목" style="display:flex;flex-wrap:wrap;gap:12px">'
                f'{neighbours}</nav>'
                if neighbours and not stock_landing_kind
                else ""
            )
        )
    elif investor_code:
        records = investor_records
        rows = "".join(
            "<tr><td>{date}</td><td>{close:,.0f}원</td><td>{individual:+.1f}억</td>"
            "<td>{institution:+.1f}억</td><td>{foreign:+.1f}억</td></tr>".format(
                date=html.escape(str(record.get("date", ""))),
                close=float(record.get("close") or 0),
                individual=float(record.get("individual_amount") or 0),
                institution=float(record.get("institution_amount") or 0),
                foreign=float(record.get("foreign_amount") or 0),
            )
            for record in records[:20]
        )
        if rows:
            table = (
                '<table style="border-collapse:collapse;max-width:760px;width:100%">'
                '<caption style="text-align:left;margin-bottom:8px;color:#b9c9da">'
                '최근 개인·기관·외국인 순매수(억원)</caption>'
                '<thead><tr><th style="text-align:left;padding:4px 8px">날짜</th>'
                '<th style="text-align:right;padding:4px 8px">종가</th>'
                '<th style="text-align:right;padding:4px 8px">개인</th>'
                '<th style="text-align:right;padding:4px 8px">기관</th>'
                '<th style="text-align:right;padding:4px 8px">외국인</th></tr></thead>'
                f'<tbody>{rows}</tbody></table>'
            )
        else:
            table = "<p>투자자 매매동향 데이터를 아직 준비 중입니다.</p>"
        summary = ""
        if investor_digest:
            summary = (
                f'<p>{html.escape(investor_name)}은(는) {investor_digest["first_date"]}부터 '
                f'{investor_digest["date"]}까지 {investor_digest["days"]}거래일 동안 외국인이 '
                f'{_amount(investor_digest["foreign_amount"])}, 기관이 '
                f'{_amount(investor_digest["institution_amount"])}, 개인이 '
                f'{_amount(investor_digest["individual_amount"])}을 순매매했습니다. '
                f'같은 기간 주가는 {investor_digest["period_pct"]:+.2f}% 변동해 '
                f'{investor_digest["date"]} {investor_digest["close"]:,.0f}원'
                f'({investor_digest["change_pct"]:+.2f}%)에 마감했습니다.'
                + (
                    f' 외국인은 최근 {investor_digest["streak"]}거래일 연속 '
                    f'{investor_digest["streak_side"]} 중입니다.'
                    if investor_digest["streak"] >= 2
                    else ""
                )
                + "</p>"
            )
        faq_pairs = _investor_faq(investor_name, investor_code, investor_digest)
        faq_html = "".join(
            f'<h3 style="margin:16px 0 4px;font-size:17px">{html.escape(question)}</h3>'
            f'<p style="max-width:760px;line-height:1.8;color:#b9c9da">{html.escape(answer)}</p>'
            for question, answer in faq_pairs
        )
        neighbours = "".join(
            f'<a href="/investor/{other_code}">{html.escape(other_name)} 수급</a>'
            for other_code, other_name in _investor_neighbours(investor_code)
        )
        report_content = (
            f'<p>{html.escape(investor_name)}({investor_code})의 날짜별 개인·기관·외국인 순매수 금액(억원)과 '
            '종가 추이입니다. 매수(+)는 순매수, 매도(-)는 순매도를 의미합니다.</p>'
            f'{summary}'
            f'{table}'
            f'<h2 style="margin-top:32px;font-size:22px">자주 묻는 질문</h2>{faq_html}'
            '<nav aria-label="관련 정보" style="display:flex;flex-wrap:wrap;gap:12px">'
            f'<a href="/stock/{investor_code}">{html.escape(investor_name)} 주가·차트</a>'
            f'<a href="/stock/{investor_code}/outlook">{html.escape(investor_name)} 주가 전망</a>'
            f'<a href="/stock/{investor_code}/news">{html.escape(investor_name)} 관련 뉴스</a>'
            f'<a rel="nofollow" href="/discussion-explorer?code={investor_code}&amp;name={html.escape(investor_name, quote=True)}">{html.escape(investor_name)} 종목토론</a>'
            f'<a href="{INVESTOR_HUB}">외국인·기관 수급 종목 전체</a>'
            '<a href="/desk">국내 주식 시세</a></nav>'
            + (
                '<nav aria-label="비슷한 시가총액 종목의 수급" style="display:flex;flex-wrap:wrap;gap:12px">'
                f'{neighbours}</nav>'
                if neighbours
                else ""
            )
        )
    elif canonical_path == INVESTOR_HUB:
        # The ~2,700 /investor pages were previously reachable only from their own
        # stock page and the sitemap. This hub gives them a single crawlable parent,
        # and every SEO shell links to it, so each one now sits two clicks from home.
        entries = "".join(
            f'<a href="/investor/{html.escape(str(item["code"]))}">'
            f'{html.escape(str(item["name"]))} 외국인·기관 수급</a>'
            for item in kr_universe()
            if re.fullmatch(r"\d{6}", str(item.get("code", "")).strip().upper() or "")
        )
        from app.services import foreign_buying_landing

        report_content = foreign_buying_landing.render_content(
            foreign_rankings,
            '<h2 style="margin-top:32px;font-size:22px">종목별 투자자 매매동향</h2>'
            '<p>코스피·코스닥 상장 종목의 날짜별 개인·기관·외국인 순매수 금액(억원)과 종가 추이를 '
            '종목별로 확인할 수 있습니다. 시가총액 순으로 정렬했습니다.</p>'
            '<nav aria-label="종목별 투자자 매매동향" style="display:flex;flex-wrap:wrap;gap:10px 16px;'
            f'max-width:1100px;line-height:2">{entries}</nav>',
        )
    if canonical_path in market_guides.PAGES:
        report_content = market_guides.render_content(canonical_path)
    if canonical_path in index_landing.BY_PATH:
        report_content = index_landing.render_content(canonical_path)
    if hot_data is not None:
        report_content = hot_issues.render_content(hot_data, archive=hot_edition is not None)
    if theme_data:
        report_content = mover_themes.render_content(theme_data)
    elif canonical_path == "/themes":
        report_content = mover_themes.render_hub(mover_themes.catalog())
    if movers_data is not None:
        report_content = movers.render_content(movers_data, archive=movers_edition is not None)
    if canonical_path == "/world-markets":
        # Rendering must not wait on quote feeds: use the estimate already cached.
        from app.routers.world_markets import build_catalog
        from app.services.world_faq import WORLD_FAQ
        from app.services.cache import cache as shared_cache
        try:
            world = build_catalog(shared_cache.peek("world_markets:caps") or {})
        except Exception:
            world = None
        if world:
            report_content = "<h2>시가총액 순 주요 지수</h2><ol>" + "".join(
                f"<li>{html.escape(m['name'])} · {html.escape(', '.join(name for _, name in m['indices']))} · "
                f"{m['cap']:.2f}조 달러 ({html.escape(m['cap_as_of'] or m['base_date'] or world['period'])} "
                f"{'추정' if m['cap_estimated'] else '집계'})</li>"
                for m in world["markets"]) + "</ol>"
        report_content += _faq_html(WORLD_FAQ)
    if canonical_path == "/share-market":
        report_content = '<p>실제 시장의 상승·하락 분포 카드를 내려받아 링크와 함께 공유하세요. iframe을 허용하는 사이트에는 시장 위젯을 넣을 수 있습니다.</p><p><a href="/today">오늘 증시 한눈에</a> · <a href="/market-feed.xml">장마감 브리핑 RSS 구독</a> · <a href="/market-check.ics">평일 16:30 확인 알림</a></p>'
    if not security_snapshot:
        report_content += public_markets.seo_content(canonical_path, stock_code if not stock_report else "", public_market)
    # The <h1> repeated the site name on every page ("… | K-Stock Hub"), which is
    # boilerplate in the one place Google most wants the page's own subject.
    heading = re.sub(r"\s*\|\s*(K-Stock Hub|KOSPIMAP|코스피맵)$", "", title)
    shell = (
        '<section data-seo-shell="true" style="min-height:100vh;padding:48px 6%;'
        'background:#0b070e;color:#f8f6f1;font-family:sans-serif">'
        f'<h1 style="font-size:32px">{html.escape(heading)}</h1>'
        f'<p style="max-width:760px;line-height:1.8;color:#b9c9da">{html.escape(description)}</p>'
        f'{report_content}'
        f'<nav aria-label="주요 서비스" style="display:flex;flex-wrap:wrap;gap:16px">{nav}</nav>'
        '</section>'
    )
    asset = f' data-seo-stock-code="{stock_code}" data-seo-stock-kind="{stock_kind}"' if stock_code else ""
    return document.replace('<div id="root"></div>', f'<div id="root" data-server-seo="true"{asset}>{shell}</div>', 1)


def unavailable_page(*, temporary: bool = False) -> str:
    heading = "페이지를 잠시 불러올 수 없습니다" if temporary else "페이지를 찾을 수 없습니다"
    message = "잠시 후 다시 시도해 주세요." if temporary else "입력한 주소와 종목 코드를 확인하거나 종목 검색에서 다시 찾아보세요."
    return (
        '<!doctype html><html lang="ko">'
        f'<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<meta name="robots" content="noindex"><title>{heading} | KOSPIMAP</title></head>'
        f'<body style="background:#0b070e;color:#f8f6f1;font:16px system-ui;margin:8vh 6%">'
        f'<main><h1>{heading}</h1><p>{message}</p><p><a style="color:#b6f8ff" href="/stocks">종목 검색</a>'
        ' · <a style="color:#b6f8ff" href="/">코스피맵 홈</a></p></main></body></html>'
    )



# One section per kind of page, so Search Console reports coverage separately for
# Korean stocks, ETFs and US stocks. /investor/<code> is deliberately not listed any
# more: the stock detail page is the one URL per company Google should index.
SITEMAP_SECTIONS = ("pages", "stocks", "etf", "us")


def _urlset(urls: list[tuple[str, str, str, str]]) -> str:
    rows = []
    for loc, priority, frequency, lastmod in urls:
        escaped_loc = html.escape(loc, quote=False)
        lastmod_tag = f"<lastmod>{lastmod}</lastmod>" if lastmod else ""
        rows.append(
            f"  <url><loc>{escaped_loc}</loc>{lastmod_tag}"
            f"<changefreq>{frequency}</changefreq><priority>{priority}</priority></url>"
        )
    return '<?xml version="1.0" encoding="UTF-8"?>\n' \
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(rows) + "\n</urlset>\n"


def _valid_codes(kr_stocks: list[dict]) -> list[str]:
    # Only a bare six-digit code has a page behind it: STOCK_ROUTE/INVESTOR_ROUTE
    # above and App.tsx both match exactly `\d{6}`, so anything else renders the
    # generic shell rather than a stock page. Stripping non-digits (what this used
    # to do) turned KRX's 신형우선주 codes — "00680K", "00088K", "01200K" and ten
    # others in the top 1,000 by market cap — into five-digit codes like "00680",
    # which is neither the real code nor a routable one: 26 sitemap URLs answering
    # 200 with the generic title, i.e. thin content spending crawl budget. Such a
    # code has no landing page to offer, so it belongs out of the sitemap entirely.
    codes = []
    for stock in kr_stocks:
        code = str(stock.get("code", "")).strip().upper()
        if re.fullmatch(r"\d{6}", code):
            codes.append(code)
    return codes


def stock_catalog_page(path: str) -> dict | None:
    return seo_content.build_stock_catalog(path, kr_universe(), _kr_etf_names(), _us_catalog())


def build_sitemap_index() -> str:
    """Split by section so Search Console reports coverage per section.

    With one flat sitemap, "3,000 of 5,000 not indexed" was a single unreadable
    number; per-section submission shows immediately whether it is the investor
    pages or the stock landing pages that Google is declining.
    """
    entries = "".join(
        f"  <sitemap><loc>{SITE}/sitemap-{section}.xml</loc></sitemap>\n"
        for section in SITEMAP_SECTIONS
    )
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            f"{entries}</sitemapindex>\n")


def build_pages_sitemap() -> str:
    # Owner decision 2026-11-27: these market tool pages are kept out of crawling
    # (robots.txt Disallow) to save server CPU/bandwidth, so they leave the sitemap too.
    crawl_blocked = frozenset(('/markets', '/market-inside', '/stock-context', '/etf-overlap', '/etf-tradeoffs', '/dividend-reality', '/currency-lens', '/rate-paths', '/commodity-impact', '/macro-context', '/yield-curve-lab', '/bond-tradeoffs', '/crypto-inside', '/crypto-liquidity', '/derivatives-context', '/stock-screener', '/stock-tradeoffs', '/earnings-gap', '/decision-brief', '/signal-crosscheck', '/theme-evidence', '/fundamental-gap'))
    urls: list[tuple[str, str, str, str]] = []
    priorities = {"/": "1.0", "/hot-issues": "1.0", "/kospi": "1.0", "/kosdaq": "1.0", "/nasdaq": "1.0", "/movers": "1.0", "/map": "1.0",
                  INVESTOR_HUB: "0.9", "/desk": "0.9", "/kosdaq-map": "0.9", "/market-brief": "0.9", "/etf/kr": "0.8", "/etf/us": "0.8"}
    # Pages whose numbers change every trading day carry that day as lastmod, so crawlers
    # see them as fresh instead of guessing from an empty field.
    try:
        today = _last_session("kr")
    except Exception:  # a holiday-table or clock failure leaves lastmod empty, as before
        today = ""
    for path in PAGES:
        if path == "/etf" or path in crawl_blocked:
            continue
        is_guide = path in market_guides.PAGES
        urls.append((f"{SITE}{path}", priorities.get(path, "0.7"), "monthly" if is_guide else "daily",
                     market_guides.CATALOG["updated"] if is_guide else today if path in priorities else ""))
    for market in public_markets.MARKETS:
        if market != "kospi":
            urls.append((f"{SITE}{public_markets.today_path(market)}", "0.7", "daily", ""))

    try:
        brief_dates = market_brief_store.dates(1000)
    except Exception:
        brief_dates = []
    try:
        hot_archive = hot_issues.sitemap_editions()
    except Exception:
        hot_archive = []
    urls.extend((f"{SITE}{path}", "0.7", "never", lastmod) for path, lastmod in hot_archive)
    try:
        urls.extend((f"{SITE}{path}", "0.7", "never", lastmod) for path, lastmod in movers.sitemap_editions())
        urls.extend((f"{SITE}{path}", "0.8", "daily", lastmod) for path, lastmod in mover_themes.sitemap())
    except Exception:
        pass
    seen_briefs = set()
    for item in brief_dates:
        day = str(item.get("date") or "")
        market = str(item.get("market") or "").lower()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or market not in {"kospi", "kosdaq"}:
            continue
        if (day, market) in seen_briefs:
            continue
        seen_briefs.add((day, market))
        published = str(item.get("created_at") or "")[:10]
        lastmod = published if re.fullmatch(r"\d{4}-\d{2}-\d{2}", published) else ""
        urls.append((f"{SITE}/market-brief/{day}/{market}", "0.8", "never", lastmod))

    return _urlset(urls)


def build_stocks_sitemap(kr_stocks: list[dict]) -> str:
    """Every listed KOSPI/KOSDAQ company's detail page, /stock/<code>, and nothing
    else: one canonical URL per company. The /outlook and /news sub-pages and the
    /investor pages stay reachable by link but are not offered for indexing, so the
    crawl budget goes to the page that answers "<회사> 주가"."""
    etfs = _kr_etf_names()
    lastmod = _last_session("kr")
    urls: list[tuple[str, str, str, str]] = []
    for rank, code in enumerate(c for c in dict.fromkeys(_valid_codes(kr_stocks)) if c not in etfs):
        urls.append((f"{SITE}/stock/{code}", "0.8" if rank < 300 else "0.6", "daily", lastmod))
    return _urlset(urls)


def _last_session(market: str, now: datetime | None = None) -> str:
    """The latest trading day on or before today in the market's own time zone.

    Quote pages change with every session and only then, so this is the date their
    content last changed — the one lastmod value crawlers take at face value."""
    from datetime import timedelta
    from zoneinfo import ZoneInfo

    zone = ZoneInfo("America/New_York" if market == "us" else "Asia/Seoul")
    local = now.astimezone(zone) if now else datetime.now(zone)
    day = local.date()
    if (local.hour, local.minute) < ((9, 30) if market == "us" else (9, 0)):
        day -= timedelta(days=1)  # today's session has not opened yet
    for _ in range(10):
        if movers.is_trading_day(day, market):
            return day.isoformat()
        day -= timedelta(days=1)
    return ""


def build_etf_sitemap() -> str:
    """Every KRX-listed ETF and the US ETFs the site covers, as /stock/<code>."""
    kr_day, us_day = _last_session("kr"), _last_session("us")
    urls = [(f"{SITE}/stock/{code}", "0.6", "daily", kr_day) for code in _kr_etf_names()]
    urls += [(f"{SITE}/stock/{code}", "0.6", "daily", us_day) for code, (_, kind) in _us_catalog().items() if kind == "us_etf"]
    return _urlset(urls)


def build_us_sitemap() -> str:
    """The S&P 500 and NASDAQ 100 (plus SK hynix's ADR), as /stock/<ticker>."""
    us_day = _last_session("us")
    urls = [
        (f"{SITE}/stock/{code}", "0.8" if rank < 100 else "0.6", "daily", us_day)
        for rank, code in enumerate(c for c, (_, kind) in _us_catalog().items() if kind == "us_stock")
    ]
    return _urlset(urls)



def build_rss(kr_stocks: list[dict]) -> str:
    """Compact discovery feed for Naver Search Advisor and feed readers."""
    items: list[str] = []
    publications = []
    try:
        brief_dates = market_brief_store.dates(30)
    except Exception:
        brief_dates = []
    for item in brief_dates:
        day = str(item.get("date") or "")
        market = str(item.get("market") or "").upper()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or market not in {"KOSPI", "KOSDAQ"}:
            continue
        url = f"{SITE}/market-brief/{day}/{market.lower()}"
        title = f"{day} {market} 오늘 브리핑"
        pub_tag = ""
        try:
            published = datetime.fromisoformat(str(item.get("created_at") or ""))
            if published.tzinfo is None:
                published = published.replace(tzinfo=public_markets.KST)
            publications.append(published)
            pub_tag = f"<pubDate>{format_datetime(published)}</pubDate>"
        except ValueError:
            pass
        description = f"{day} {market} 종가, 외국인·기관 수급과 거래 흐름을 발행된 브리핑에서 확인하세요."
        items.append(f"<item><title>{html.escape(title)}</title><link>{html.escape(url)}</link>"
                     f"<guid isPermaLink=\"true\">{html.escape(url)}</guid><description>{html.escape(description)}</description>"
                     f"{pub_tag}</item>")
    def add(url: str, title: str, description: str, stamp: str) -> None:
        pub = ""
        try:
            published = datetime.fromisoformat(stamp)
            if published.tzinfo is None:
                published = published.replace(tzinfo=public_markets.KST)
            publications.append(published)
            pub = f"<pubDate>{format_datetime(published)}</pubDate>"
        except ValueError:
            pass
        items.append(f"<item><title>{html.escape(title)}</title><link>{html.escape(url)}</link>"
                     f'<guid isPermaLink="true">{html.escape(url)}</guid><description>{html.escape(description)}</description>{pub}</item>')

    try:
        for row in movers.edition_headlines():
            names = ", ".join(f"{e['name']} {e['change_pct']:+.2f}%" for e in row["stocks"][:3])
            market = "나스닥100 " if row["market"] == "us" else ""
            add(f"{SITE}{row['path']}", f"{row['edition']} {market}{row['slot_name']} 급등·급락 이유: {names}",
                " ".join(str(row["stocks"][0].get("reason") or "").split())[:200], row["slot"])
    except Exception:
        pass
    try:
        for path, stamp in hot_issues.sitemap_editions()[:10]:
            _, _, day, hhmm = path.split("/")
            slot = hot_issues.parse_slot(day, hhmm)
            data = hot_issues.edition(slot) if slot else None
            if data:
                add(f"{SITE}{path}", *hot_issues.edition_metadata(data), stamp)
    except Exception:
        pass
    featured = [(path, *PAGES[path]) for path in ("/", "/desk", "/market-brief", "/map", "/kosdaq-map", "/etf/kr", "/etf/us", "/news")]
    for path, title, description in featured:
        url = f"{SITE}{path}"
        items.append(f"<item><title>{html.escape(title)}</title><link>{html.escape(url)}</link>"
                     f"<guid isPermaLink=\"true\">{html.escape(url)}</guid><description>{html.escape(description)}</description>"
                     "</item>")
    for stock in kr_stocks[:30]:
        # Same reason build_sitemap validates rather than strips: /desk only promotes a
        # code to the stock page when it is exactly six digits (App.tsx), and stripping
        # the letter off a 신형우선주 code produced a five-digit code that matches
        # nothing at all.
        code = str(stock.get("code", "")).strip().upper()
        name = str(stock.get("name", "")).strip()[:80]
        if not re.fullmatch(r"\d{6}", code) or not name:
            continue
        url = f"{SITE}/stock/{code}"
        title = f"{name} 주가·차트·투자자 동향"
        items.append(f"<item><title>{html.escape(title)}</title><link>{html.escape(url)}</link>"
                     f"<guid isPermaLink=\"true\">{html.escape(url)}</guid>"
                     f"<description>{html.escape(name)}({code})의 현재가와 시장 정보를 확인하세요.</description></item>")
    built = f"<lastBuildDate>{format_datetime(max(publications))}</lastBuildDate>" if publications else ""
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>'
            f'<title>K-Stock Hub 증시 정보</title><link>{SITE}</link>'
            '<description>국내외 주식 시세, 시가총액 맵, ETF와 시장 정보</description><language>ko-KR</language>'
            f'{built}{"".join(items)}</channel></rss>\n')
