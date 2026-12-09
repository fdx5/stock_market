"""Public market snapshots for discovery, sharing and embeds. No database writes."""
from __future__ import annotations

from datetime import datetime, timezone, timedelta
from io import BytesIO
import html
import math
import re
from urllib.parse import urlencode
from email.utils import format_datetime

from app.services.cache import cache
from app.site import PRIMARY_SITE_URL as SITE

KST = timezone(timedelta(hours=9))
MARKETS = {
    "kospi": {"name": "코스피", "path": "/map", "limit": 500, "currency": "KRW"},
    "kosdaq": {"name": "코스닥", "path": "/kosdaq-map", "limit": 200, "currency": "KRW"},
    "nasdaq100": {"name": "나스닥 100", "path": "/nasdaq100-map", "limit": 103, "currency": "USD"},
}
# Index-page samples only (/nasdaq, /dow, /sp500 breadth). Kept out of MARKETS so they
# do not grow /today variants, RSS feeds or sitemap rows of their own.
INDEX_MARKETS = {
    "nasdaq": {"name": "나스닥 종합 상위 500", "path": "/nasdaq-map", "limit": 500, "currency": "USD"},
    "dow": {"name": "다우 30", "path": "/dow-map", "limit": 30, "currency": "USD"},
    "sp500": {"name": "S&P 500", "path": "/sp500-map", "limit": 503, "currency": "USD"},
}
PAGE_MARKETS = {"/today": "kospi", "/map": "kospi", "/kospi-100": "kospi",
                "/kosdaq-map": "kosdaq", "/kosdaq-100": "kosdaq", "/nasdaq100-map": "nasdaq100", "/nasdaq-100": "nasdaq100"}
PAGES = {
    "/today": ("오늘 증시 한눈에 · 코스피 코스닥 상승·하락·거래대금 | K-Stock Hub", "코스피·코스닥·나스닥 100 표본의 상승·하락 종목, 거래 집중과 업종 흐름을 실제 시세로 비교하세요. 시장 카드 공유, RSS 구독과 평일 확인 알림을 제공합니다."),
    "/share-market": ("증시 카드 공유·시장 위젯 퍼가기 | K-Stock Hub", "코스피·코스닥·나스닥 100 시장 요약 카드를 내려받고, 외부 사이트용 증시 위젯과 공유 링크를 만들어 보세요."),
}

RELATED_MARKET_LINKS = {
    "/session-planner": (("/today", "코스피 오늘 시황"), ("/today?market=kosdaq", "코스닥 오늘 시황"),
                         ("/today?market=nasdaq100", "나스닥 100 오늘 시황")),
    "/prices/usd-krw": (("/today", "코스피 오늘 시황"), ("/map", "코스피 히트맵"),
                       ("/nasdaq100-map", "나스닥 100 히트맵")),
}

RANKING_LINKS = {
    "/sector/semiconductor": (("/today", "오늘 코스피 시황"), ("/kosdaq-map", "코스닥 종목 히트맵")),
    "/ranking/trading-value": (("/today", "오늘 코스피 시황"), ("/today?market=kosdaq", "오늘 코스닥 시황")),
    "/ranking/sp500-market-cap": (("/sp500-map", "S&P 500 히트맵"), ("/world-markets", "세계 주요 지수")),
    "/ranking/us-etf": (("/etf/us", "미국 ETF 수익률 비교"), ("/prices/usd-krw", "원/달러 환율")),
}


def today_path(market: str) -> str:
    return "/today" if market == "kospi" else f"/today?market={market}"


def today_metadata(market: str) -> tuple[str, str]:
    name = MARKETS[market]["name"]
    if market == "nasdaq100":
        return (
            f"오늘 {name} 상승·하락 종목과 업종별 등락률 | KOSPIMAP",
            f"오늘 {name} 지도에 포함된 주요 종목의 상승·하락과 업종별 등락률을 확인하세요. 시장 히트맵을 열어 종목별 시세를 볼 수 있습니다.",
        )
    return (
        f"오늘 {name} 상승·하락 종목과 거래대금 순위 | KOSPIMAP",
        f"오늘 {name} 지도에 포함된 주요 종목의 상승·하락, 거래대금 순위와 업종별 등락률을 확인하세요. 시장 히트맵을 열어 종목별 시세를 볼 수 있습니다.",
    )


def number(value):
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError, OverflowError):
        return None


def summarize(market: str, items: list[dict], collected_at: str) -> dict:
    spec = MARKETS.get(market) or INDEX_MARKETS[market]
    rows, seen = [], set()
    for item in items:
        code = str(item.get("code") or "").strip().upper()
        price = number(item.get("close"))
        if not re.fullmatch(r"[A-Z0-9.-]{1,16}", code) or code in seen or price is None or price <= 0:
            continue
        seen.add(code)
        volume = number(item.get("volume"))
        turnover = number(item.get("turnover"))
        actual = turnover is not None and turnover >= 0
        rows.append({
            "code": code, "name": str(item.get("name") or code)[:80],
            "sector": str(item.get("sector") or "미분류")[:80], "close": price,
            "change_pct": number(item.get("change_pct")), "volume": volume if volume is not None and volume >= 0 else None,
            "turnover": turnover if actual else number(price * volume) if volume is not None and volume >= 0 else None,
            "turnover_kind": "reported" if actual else "estimate", "quote_time": number(item.get("quote_time")),
        })
    known = [row for row in rows if row["change_pct"] is not None]
    rising = sorted((row for row in known if row["change_pct"] > 0), key=lambda row: (-row["change_pct"], row["code"]))
    falling = sorted((row for row in known if row["change_pct"] < 0), key=lambda row: (row["change_pct"], row["code"]))
    sectors = {}
    for row in known:
        group = sectors.setdefault(row["sector"], [])
        group.append(row["change_pct"])
    return {
        "market": market, "name": spec["name"], "currency": spec["currency"], "map_path": spec["path"],
        "collected_at": collected_at, "count": len(rows), "known_count": len(known),
        "up": len(rising), "down": len(falling), "flat": len(known) - len(rising) - len(falling),
        "missing_change": len(rows) - len(known),
        "advance_ratio": len(rising) / len(known) * 100 if known else None,
        "average_change": sum(row["change_pct"] for row in known) / len(known) if known else None,
        "gainers": rising[:6], "losers": falling[:6],
        "turnover": sorted((row for row in rows if row["turnover"] is not None), key=lambda row: (-row["turnover"], row["code"]))[:6],
        "largest": rows[:15],
        "sectors": sorted(({"name": name, "count": len(values), "average_change": sum(values) / len(values)} for name, values in sectors.items()), key=lambda row: (-row["average_change"], row["name"]))[:8],
        "basis": ({"nasdaq100": "나스닥 100 구성 종목 중 시세가 제공된 표본. ", "nasdaq": "나스닥 상장 시가총액 상위 500종목 중 시세가 제공된 표본. ",
                   "dow": "다우 30 구성 종목 중 시세가 제공된 표본. ", "sp500": "S&P 500 구성 종목 중 시세가 제공된 표본. "}.get(market, "기존 시장 지도에 포함된 시가총액 상위 표본. ")) + "전체 시장·지수 수익률이 아니며 평균은 표본의 단순평균입니다. 집계 시각과 실제 체결 시각은 다를 수 있습니다.",
        "_rows": rows,
    }


def snapshot(market: str) -> dict:
    def build():
        from app.services import market_map, us_market_map
        loaders = {"kospi": market_map.get_kospi_map, "kosdaq": market_map.get_kosdaq_map, "nasdaq100": us_market_map.get_nasdaq100_map,
                   "nasdaq": us_market_map.get_nasdaq_map, "dow": us_market_map.get_dow_map, "sp500": us_market_map.get_sp500_map}
        items = loaders[market]((MARKETS.get(market) or INDEX_MARKETS[market])["limit"], fresh=False)
        if not items:
            raise RuntimeError("Market snapshot is not ready")
        return summarize(market, items, datetime.now(KST).isoformat(timespec="seconds"))
    return cache.get_or_set(f"public_market:v1:{market}", 60, build)


def public_payload(value: dict) -> dict:
    return {key: item for key, item in value.items() if not key.startswith("_")}


def cached_stock(code: str, max_stale_seconds: float = 0) -> tuple[dict, dict] | None:
    """Search populated snapshots only: stock HTML never launches per-symbol fetches."""
    for market in MARKETS:
        value = cache.peek(f"public_market:v1:{market}", max_stale_seconds=max_stale_seconds)
        if value:
            for row in value["_rows"]:
                if row["code"] == code:
                    return value, row
    return None


def _pct(value) -> str:
    return "미제공" if value is None else f"{value:+.2f}%"


def seo_content(path: str, stock_code: str = "", market: str = "kospi") -> str:
    if stock_code:
        found = cached_stock(stock_code)
        if not found:
            return ""
        value, row = found
        return (f'<section><h2>{html.escape(row["name"])} 최근 제공 시세</h2>'
                f'<p>현재가 {row["close"]:,.2f} {value["currency"]}, 전일 대비 {_pct(row["change_pct"])}. '
                f'화면 집계 {html.escape(value["collected_at"])}. 실제 체결 시각과 다를 수 있습니다.</p></section>')
    if path.startswith("/prices/"):
        daily = _asset_history_content(path.removeprefix("/prices/"))
        if path not in RELATED_MARKET_LINKS:
            return daily
    else:
        daily = ""
    if path in RELATED_MARKET_LINKS:
        return daily + _related_links(RELATED_MARKET_LINKS[path])
    if path in RANKING_LINKS:
        return _ranking_content(path) + _related_links(RANKING_LINKS[path])
    market = market if path == "/today" and market in MARKETS else PAGE_MARKETS.get(path)
    if not market:
        return ""
    try:
        value = snapshot(market)
    except Exception:
        return '<p>시장 요약을 준비 중입니다. 시장 지도에서 수신 상태를 확인할 수 있습니다.</p>'
    links = " · ".join(f'<a href="{today_path(key)}">{spec["name"]} 오늘 증시</a>'
                       for key, spec in MARKETS.items())
    tables = ""
    if path == "/today":
        for label, key in (("상승률 상위", "gainers"), ("하락률 상위", "losers")):
            if value[key]:
                tables += _quote_table(f'{value["name"]} {label} 종목', value[key], value["currency"])
    if path == "/today" and value["turnover"]:
        tables += _quote_table(f'{value["name"]} 거래대금 상위 종목', value["turnover"],
                               value["currency"], turnover=True)
    tables += _quote_table("시가총액 상위 종목의 최근 시세", value["largest"], value["currency"])
    sectors = ""
    if path in ("/today", *MAP_FAQ_PATHS) and value["sectors"]:
        items = "".join(f'<li>{html.escape(row["name"])} {_pct(row["average_change"])} ({row["count"]}종목)</li>'
                        for row in value["sectors"])
        sectors = f'<h3>{value["name"]} 업종별 등락률</h3><p>등락률이 있는 표본의 업종별 단순평균입니다.</p><ul>{items}</ul>'
    faq = "".join(f'<h3>{html.escape(q)}</h3><p>{html.escape(a)}</p>' for q, a in map_faq(path, value))
    if faq:
        sectors += f'<h2>자주 묻는 질문</h2>{faq}'
    return (f'<section><h2>{value["name"]} 실제 시세와 시장 분포</h2><p>시장 지도 표본 {value["count"]}종목, '
            f'등락률 확인 {value["known_count"]}종목 중 상승 {value["up"]}, 하락 {value["down"]}, 보합 {value["flat"]}. '
            f'화면 집계 {html.escape(value["collected_at"])}.</p><p>{html.escape(value["basis"])}</p>'
            f'{tables}{sectors}<p>{links} · <a href="{value["map_path"]}">시장 지도</a> · '
            '<a href="/share-market">시장 카드와 위젯 공유</a></p></section>')


def _related_links(links: tuple[tuple[str, str], ...]) -> str:
    items = "".join(f'<li><a href="{href}">{label}</a></li>' for href, label in links)
    return f'<nav aria-label="관련 시장 데이터"><h2>관련 시장 데이터</h2><ul>{items}</ul></nav>'


def _asset_history_content(asset: str) -> str:
    from app.services.asset_prices import ASSETS, cached_asset_history

    if asset not in ASSETS:
        return ""
    history = cached_asset_history(asset)
    symbol, unit = ASSETS[asset]
    source = (
        f'<p>Yahoo Finance 일별 시세 · {html.escape(symbol)} · 단위 {html.escape(unit)}. '
        '등락률은 직전 일별 가격 기준이며 마지막 행은 조회 시점에 따라 달라질 수 있습니다.</p>'
    )
    rows = ""
    if history and history["points"]:
        cells = "".join(
            f'<tr><th scope="row"><time datetime="{html.escape(row["date"])}">{html.escape(row["date"])}</time></th>'
            f'<td>{row["close"]:,.4f}</td><td>{_pct(row["change_pct"])}</td></tr>'
            for row in reversed(history["points"][-10:])
        )
        rows = ('<table><caption>최근 10개 일별 가격</caption><thead><tr><th>일자</th><th>가격</th>'
                f'<th>등락률</th></tr></thead><tbody>{cells}</tbody></table>')
    else:
        ticker = next((item for item in (cache.peek("market_ticker", max_stale_seconds=4 * 86400) or [])
                       if item.get("symbol") == symbol), {})
        stamp, price = number(ticker.get("quote_time")), number(ticker.get("price"))
        if stamp is not None and 0 < stamp <= datetime.now(timezone.utc).timestamp() and price is not None:
            observed = datetime.fromtimestamp(stamp, KST).isoformat(timespec="minutes")
            rows = (f'<p>최근 수신 시세 {price:,.4f} {html.escape(unit)} '
                    f'(<time datetime="{observed}">{observed[:16].replace("T", " ")} KST</time>).</p>')
    return f'<section><h2>일별 가격 기준</h2>{source}{rows}</section>'


def sp500_ranking(items: list[dict]) -> tuple[str, list[dict]]:
    caps = [item for item in items if (number(item.get("market_cap")) or 0) > 0]
    # A sparse quote feed would otherwise put a handful of companies ahead of
    # every missing cap. Use the published index weights when coverage is low.
    if caps and len(caps) >= 0.8 * len(items):
        return "market_cap", sorted(caps, key=lambda item: (-float(item["market_cap"]), item["code"]))
    weights = [item for item in items if (number(item.get("marcap")) or 0) > 0]
    return "index_weight", sorted(weights, key=lambda item: (-float(item["marcap"]), item["code"]))


def _ranking_content(path: str) -> str:
    if path in {"/sector/semiconductor", "/ranking/trading-value"}:
        return _domestic_ranking_content(path)

    if path == "/ranking/sp500-market-cap":
        from app.data.us_index_fetcher import cached_sp500_quotes

        basis, items = sp500_ranking(cached_sp500_quotes())
        if basis == "market_cap":
            metric, label, currency = "market_cap", "시가총액 (USD)", "USD"
            caption = "S&P 500 구성 종목 시가총액 상위"
            note = "시가총액이 수신된 S&P 500 구성 종목을 미국 달러 기준으로 비교합니다."
        else:
            metric, label, currency = "marcap", "지수 편입 비중 (%)", ""
            caption = "S&P 500 지수 편입 비중 상위"
            note = "시가총액 데이터가 부족해 Slickcharts가 제공하는 S&P 500 편입 비중을 표시합니다."
    else:
        from app.services.etf_market import cached_etfs

        data = cached_etfs("US") or {}
        items = data.get("items", [])
        metric, label, currency = "turnover", "거래규모", ""
        caption = "미국 ETF 거래규모 상위"
        note = "KOSPIMAP에서 제공하는 미국 ETF 표본입니다. 제공값이 없을 때 현재가×거래량으로 거래규모를 근사합니다."
        if data.get("updated_at"):
            note += f' 화면 집계 {data["updated_at"]}.'
    ranked = []
    for item in items:
        code = str(item.get("code") or "")
        value = number(item.get(metric))
        if value is not None and value > 0 and re.fullmatch(r"[A-Z0-9.-]{1,16}", code):
            ranked.append((value, code, item))
    ranked.sort(key=lambda entry: (-entry[0], entry[1]))
    rows = []
    for value, code, item in ranked[:12]:
        unit = html.escape(currency or str(item.get("currency") or ""))
        shown = f"{value:.2f}%" if metric == "marcap" else f"{value:,.0f} {unit}"
        name = html.escape(str(item.get("name") or code))
        rows.append(f'<tr><th scope="row"><a href="/stock/{code}">{name} ({code})</a></th><td>{shown}</td></tr>')
    table = (f'<table><caption>{caption}</caption><thead><tr><th>종목</th><th>{label}</th></tr></thead>'
             f'<tbody>{"".join(rows)}</tbody></table>') if rows else ""
    return f'<section><h2>{caption}</h2><p>{html.escape(note)}</p>{table}</section>'


def _domestic_ranking_content(path: str) -> str:
    sector = path == "/sector/semiconductor"
    ranked = []
    for market in ("kospi", "kosdaq"):
        try:
            value = snapshot(market)
        except Exception:
            continue
        if sector:
            ranked.extend(row for row in value["_rows"] if row["change_pct"] is not None
                          and re.search(r"반도체|전자|semiconductor", row["sector"], re.I))
        else:
            ranked.extend(value["turnover"])
    caption = "반도체·전자 업종 등락률" if sector else "코스피·코스닥 거래규모 상위"
    note = "코스피·코스닥 시가총액 상위 지도 표본입니다."
    if not sector:
        note += " 제공 거래대금을 우선 사용하며, 추정 표시는 현재가×거래량입니다."
    ranked.sort(key=lambda row: (-(row["change_pct"] if sector else row["turnover"]), row["code"]))
    table = _quote_table(caption, ranked[:12], "KRW", turnover=not sector) if ranked else ""
    return f'<section><h2>{caption}</h2><p>{note}</p>{table}</section>'


def _price(value: float, currency: str) -> str:
    return f"{value:,.0f}원" if currency == "KRW" else f"{value:,.2f} {currency}"


MAP_FAQ_PATHS = {"/map": "코스피", "/kosdaq-map": "코스닥"}


def map_faq(path: str, value: dict | None) -> list[tuple[str, str]]:
    """Answers for "코스피 히트맵"-type searches, from the snapshot shown on the page."""
    name = MAP_FAQ_PATHS.get(path)
    if not name:
        return []
    out = [(f"{name} 히트맵은 어떻게 보나요?",
            f"사각형 하나가 {name} 종목 하나입니다. 면적은 시가총액, 색은 오늘 등락률을 뜻하며 빨간색은 상승, 파란색은 하락입니다. "
            "같은 업종 종목은 한 구역에 모여 있어 업종별 흐름을 한눈에 볼 수 있습니다."),
           (f"{name} 히트맵은 언제 갱신되나요?",
            "장중(09:00~15:30)에는 약 10초~1분 간격으로 자동 갱신되고, 장 마감 후에는 정규장 종가 기준으로 표시됩니다.")]
    if value and value.get("known_count"):
        best = (value.get("sectors") or [None])[0]
        out.insert(0, (f"오늘 {name} 시장 분위기는?",
                       f"{value['collected_at'][:16].replace('T', ' ')} 기준 {name} 시가총액 상위 {value['known_count']}종목 중 "
                       f"상승 {value['up']}, 하락 {value['down']}, 보합 {value['flat']}종목입니다."
                       + (f" 가장 강한 업종은 {best['name']}({best['average_change']:+.2f}%)입니다." if best else "")))
    return out


def _quote_table(caption: str, rows: list[dict], currency: str, *, turnover: bool = False) -> str:
    columns = ['<th>종목</th>', '<th>가격</th>', '<th>등락률</th>', '<th>업종</th>']
    if turnover:
        columns.append('<th>거래대금</th>')
    body = []
    for row in rows:
        cells = [
            f'<th scope="row"><a href="/stock/{row["code"]}">{html.escape(row["name"])}</a></th>',
            f'<td>{_price(row["close"], currency)}</td>',
            f'<td>{_pct(row["change_pct"])}</td>',
            f'<td>{html.escape(row["sector"])}</td>',
        ]
        if turnover:
            note = " (추정)" if row["turnover_kind"] == "estimate" else ""
            cells.append(f'<td>{_price(row["turnover"], currency)}{note}</td>')
        body.append(f'<tr>{"".join(cells)}</tr>')
    return (f'<table><caption>{html.escape(caption)}</caption><thead><tr>{"".join(columns)}</tr></thead>'
            f'<tbody>{"".join(body)}</tbody></table>')


def widget_html(market: str, value: dict | None) -> str:
    spec = MARKETS[market]
    target = f'{SITE}/today?{urlencode({"market": market, "utm_source": "market_widget", "utm_medium": "referral", "utm_campaign": "free_distribution"})}'
    if value:
        rows = "".join(f'<tr><th scope="row"><a target="_blank" rel="noopener" href="{SITE}/stock/{row["code"]}?utm_source=market_widget&amp;utm_medium=referral&amp;utm_campaign=free_distribution">{html.escape(row["name"])}</a></th><td>{row["close"]:,.2f}</td><td>{_pct(row["change_pct"])}</td></tr>' for row in value["largest"][:5])
        body = f'<p>표본 {value["count"]}종목 · 상승 {value["up"]} / 하락 {value["down"]}</p><table><thead><tr><th>종목</th><th>{spec["currency"]}</th><th>등락률</th></tr></thead><tbody>{rows}</tbody></table><small>화면 집계 {html.escape(value["collected_at"])} · 체결 시각과 다를 수 있음</small>'
    else:
        body = '<p>시장 데이터를 준비 중입니다. 전체 시장에서 확인하세요.</p>'
    return (f'<!doctype html><html lang="ko" data-design="neo" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,follow"><title>{spec["name"]} 시장 위젯</title><link rel="stylesheet" href="/public-market-widget.css"></head>'
            f'<body><section class="ng-panel public-market-widget"><span class="ng-kicker">KOSPIMAP / MARKET SNAPSHOT</span><h2>{spec["name"]} 시장 요약</h2>{body}<a class="widget-cta" href="{html.escape(target, quote=True)}" target="_blank" rel="noopener">KOSPIMAP에서 전체 시장 보기 ↗</a><small>표본의 가격 정보 · 투자 참고용</small></section></body></html>')


def card_png(value: dict) -> bytes:
    from PIL import Image, ImageDraw, ImageFont
    from pathlib import Path
    def font(size):
        for path in ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "C:/Windows/Fonts/malgun.ttf"):
            if Path(path).is_file():
                return ImageFont.truetype(path, size)
        return ImageFont.load_default()
    canvas = Image.new("RGB", (1200, 630), "#0b070e")
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle((28, 28, 1172, 602), radius=18, fill="#19111e", outline="#735683", width=2)
    draw.text((65, 55), "KOSPIMAP / MARKET SNAPSHOT", font=font(22), fill="#bf85ff")
    draw.text((65, 105), f'{value["name"]} 오늘 시장 한눈에', font=font(44), fill="#f8f6f1")
    draw.text((65, 185), f'표본 {value["count"]}종목 · 등락률 확인 {value["known_count"]}종목', font=font(23), fill="#b6a5c0")
    # US markets follow the American colours (green rise, red fall); Korean ones the Korean.
    us = value.get("currency") == "USD"
    up_color, down_color = ("#3ddc84", "#ff6c83") if us else ("#ff6c83", "#64aaff")
    for x, label, amount, color in ((65, "상승", value["up"], up_color), (420, "하락", value["down"], down_color), (775, "보합", value["flat"], "#baafc1")):
        draw.text((x, 245), label, font=font(24), fill="#b6a5c0")
        draw.text((x, 285), str(amount), font=font(72), fill=color)
    leaders = value["gainers"][:3]
    leader_text = "표본 상승 상위: " + " · ".join(f'{row["name"][:12]} {_pct(row["change_pct"])}' for row in leaders)
    while draw.textlength(leader_text, font=font(21)) > 1060:
        leader_text = leader_text[:-2].rstrip(" …") + "…"
    draw.text((65, 400), leader_text, font=font(21), fill="#f8f6f1")
    draw.text((65, 465), "집계 " + value["collected_at"], font=font(20), fill="#b6a5c0")
    draw.text((65, 510), "표본 분포이며 지수 수익률이 아닙니다 · 실제 체결 시각과 다를 수 있음", font=font(18), fill="#b6a5c0")
    draw.text((65, 553), "kospimap.com/today", font=font(22), fill="#bf85ff")
    stream = BytesIO()
    canvas.save(stream, format="PNG", optimize=True)
    return stream.getvalue()


def calendar_lines(lines: list[str]) -> str:
    """RFC 5545 folding preserves UTF-8 characters and the 75-octet limit."""
    folded = []
    for line in lines:
        part = ""
        for char in line:
            if len((part + char).encode("utf-8")) > 75:
                folded.append(part)
                part = " "
            part += char
        folded.append(part)
    return "\r\n".join(folded)


def brief_feed(records: list[dict]) -> str:
    """Only already-published briefs; stable GUIDs, no invented publication times."""
    items, seen, dates = [], set(), []
    for item in records:
        day, market = str(item.get("date", "")), str(item.get("market", "")).lower()
        if market not in {"kospi", "kosdaq"} or (day, market) in seen:
            continue
        try:
            if datetime.strptime(day, "%Y-%m-%d").strftime("%Y-%m-%d") != day:
                continue
        except ValueError:
            continue
        seen.add((day, market))
        published = ""
        try:
            stamp = datetime.fromisoformat(str(item.get("created_at", "")).replace("Z", "+00:00"))
            stamp = stamp.replace(tzinfo=KST) if stamp.tzinfo is None else stamp
            dates.append(stamp)
            published = f"<pubDate>{format_datetime(stamp)}</pubDate>"
        except ValueError:
            pass
        url = f"{SITE}/market-brief/{day}/{market}"
        link = url + "?utm_source=market_feed&amp;utm_medium=referral&amp;utm_campaign=repeat_visit"
        title = f"{day} {MARKETS[market]['name']} 장마감 브리핑"
        items.append(f'<item><title>{html.escape(title)}</title><link>{link}</link><guid isPermaLink="true">{url}</guid><description>종가, 수급과 거래 흐름을 날짜별 브리핑에서 확인하세요.</description>{published}</item>')
    built = f"<lastBuildDate>{format_datetime(max(dates))}</lastBuildDate>" if dates else ""
    return ('<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>'
            f'<title>KOSPIMAP 장마감 브리핑</title><link>{SITE}/market-brief</link>'
            f'<description>발행된 코스피·코스닥 브리핑을 받아보세요.</description><language>ko-KR</language>{built}'
            f'{"".join(items)}</channel></rss>')
