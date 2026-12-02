import datetime as dt
import logging
import threading
import time
from collections import defaultdict
from zoneinfo import ZoneInfo

from app.data import index_fetcher, investor_fetcher, news_fetcher, stock_quote_fetcher
from app.services import market_brief_store
from app.services.market_map import get_kosdaq_map, get_kospi_map

KST = ZoneInfo("Asia/Seoul")
log = logging.getLogger(__name__)
_lock = threading.Lock()
REPORT_VERSION = 3
# Per-stock flows are published some time after the close; stock reports wait for them until here.
FLOWS_UNTIL = dt.time(18, 30)


class FlowsPending(RuntimeError):
    """Today's investor flows for this stock are not published yet; ask again later."""


def _num(value):
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _flow_money(value: float) -> str:
    """Investor flow arrives in 억원; promote values of 1조원 or more."""
    sign = "+" if value > 0 else "-" if value < 0 else ""
    amount = abs(value)
    if amount >= 10_000:
        return f"{sign}{amount / 10_000:,.1f}조원"
    return f"{sign}{amount:,.0f}억원"


def _move_verb(pct: float) -> str:
    """Direction word for a close, by magnitude. Never assume the sign."""
    if pct >= 5:
        return "급등"
    if pct > 0:
        return "상승"
    if pct <= -5:
        return "급락"
    if pct < 0:
        return "하락"
    return "보합"


def _flow_verb(amount: float) -> str:
    return "순매수" if amount > 0 else "순매도" if amount < 0 else "보합"


def _is_same_trading_day(news_date: str, day: str) -> bool:
    """finance.naver's per-item date ('YYYY.MM.DD HH:MM' or date-only) against our
    'YYYY-MM-DD' report day. Headlines were previously taken as the N most recent
    items with no date check at all, which silently back-filled the closing news
    radar with the prior session's articles whenever a stock had no fresh coverage
    yet at the 16:10 KST batch (small-cap names especially) — showing e.g. 8/19 news
    on the 8/20 report. Better to show fewer (or zero) headlines than the wrong day's."""
    return (news_date or "").strip()[:10].replace(".", "-") == day


def _flow_phrase(amount: float, actor: str) -> str:
    """e.g. '외국인의 +1,552억원 순매수' / '외국인의 -795억원 순매도'."""
    return f"{actor}의 {_flow_money(amount)} {_flow_verb(amount)}"


def _level_phrase(pct: float, up: str, down: str) -> str:
    """Pick the up-market or down-market phrasing for a price-level clause."""
    return up if pct >= 0 else down


STOCK_TARGETS = {
    "SAMSUNG": {"code": "005930", "name": "삼성전자", "market": "KOSPI", "sector": "반도체 / IT 대형주"},
    "HYNIX": {"code": "000660", "name": "SK하이닉스", "market": "KOSPI", "sector": "반도체 / HBM 주도주"},
    "HYUNDAI": {"code": "005380", "name": "현대차", "market": "KOSPI", "sector": "자동차 / 모빌리티"},
    "SKSQUARE": {"code": "402340", "name": "SK스퀘어", "market": "KOSPI", "sector": "반도체 지주 / ICT"},
    "SEMCO": {"code": "009150", "name": "삼성전기", "market": "KOSPI", "sector": "전자부품 / MLCC·FC-BGA"},
}
STOCK_ALIASES = {
    "005930": "SAMSUNG",
    "SAMSUNG": "SAMSUNG",
    "SEC": "SAMSUNG",
    "삼성전자": "SAMSUNG",
    "000660": "HYNIX",
    "HYNIX": "HYNIX",
    "SKHYNIX": "HYNIX",
    "SK하이닉스": "HYNIX",
    "005380": "HYUNDAI",
    "HYUNDAI": "HYUNDAI",
    "현대차": "HYUNDAI",
    "402340": "SKSQUARE",
    "SKSQUARE": "SKSQUARE",
    "SK스퀘어": "SKSQUARE",
    "009150": "SEMCO",
    "SEMCO": "SEMCO",
    "삼성전기": "SEMCO",
}


def normalize_target(target: str) -> str:
    cleaned = target.strip().upper()
    return STOCK_ALIASES.get(cleaned, cleaned)


def _closing_board(items: list[dict]) -> list[dict]:
    """The board with KRX regular-session closes. The map overlays after-market prices and
    volumes once the session is over; a closing report must not count those."""
    items = [dict(x) for x in items or []]
    quotes = stock_quote_fetcher.get_stock_quotes_bulk([x["code"] for x in items], regular_only=True) if items else {}
    for item in items:
        quote = quotes.get(item["code"])
        if quote:
            item.update({k: quote[k] for k in ("close", "change", "change_pct", "marcap", "volume", "turnover")})
    return items


def _generate_stock_brief(symbol: str, force: bool = False):
    meta = STOCK_TARGETS.get(symbol)
    if not meta:
        return None
    code = meta["code"]
    name = meta["name"]
    now = dt.datetime.now(KST)

    # 1. Quote & Basic metrics
    # The closing report states the 15:30 KRX close. get_stock_quote() is NXT-aware and
    # after 15:30 returns the after-market price, which is not a close.
    quote = stock_quote_fetcher.get_regular_quote(code) or {}
    close = _num(quote.get("close"))
    if close <= 0:
        raise RuntimeError(f"{name}: no regular-session quote; a report is not written from stand-in numbers")
    kospi_items = _closing_board(get_kospi_map(500, fresh=True))
    item_in_map = next((x for x in kospi_items if x.get("code") == code), {})

    change = _num(quote.get("change"))
    change_pct = _num(quote.get("change_pct"))
    marcap = _num(quote.get("marcap"))
    volume = _num(quote.get("volume"))
    turnover = _num(quote.get("turnover"))

    foreign_ratio = item_in_map.get("foreign_ratio")
    per = item_in_map.get("per")
    roe = item_in_map.get("roe")

    # 2. Investor trends
    # Read past the 30-minute page cache: the batch is waiting for today's row to appear.
    try:
        investor_history = investor_fetcher.fetch_investor_trend(code, 10)
    except Exception:
        investor_history = []

    # The per-stock investor-flow feed only finalizes some time after the session
    # closes (often 30-60+ minutes), so right after the 16:10 KST batch fires,
    # investor_history[0] can still be dated to the previous trading session. Using
    # that lagging date as the cache key made the batch silently return a stale
    # cached report (e.g. still showing last week's close) instead of today's, with
    # no error anywhere. The KOSPI index's own trading date is available promptly
    # (proven by KOSPI/KOSDAQ generating correctly every day) and is the same
    # calendar day for every KRX-listed name, so use that as the authoritative
    # trading day instead of trusting the investor feed's timestamp.
    kospi_idx = index_fetcher.get_index("KOSPI", fresh=True) or index_fetcher.get_index("KOSPI")
    day = str((kospi_idx or {}).get("updated_at") or now.date())[:10]

    if not force:
        old = market_brief_store.get(day, symbol)
        if old and old.get("version", 1) >= REPORT_VERSION:
            return old

    # Only a row dated to this trading day may be called today's flow. Until it appears the
    # report is not written (the batch asks again); past FLOWS_UNTIL it is written without it.
    today_inv = next((r for r in investor_history if str(r.get("date"))[:10] == day), None)
    if today_inv is None and now.date().isoformat() == day and now.time() < FLOWS_UNTIL:
        raise FlowsPending(f"{name}: {day} investor flows are not out yet")
    foreign = _num(today_inv["foreign_amount"]) if today_inv else None
    institution = _num(today_inv["institution_amount"]) if today_inv else None
    individual = _num(today_inv["individual_amount"]) if today_inv else None

    investor_summary = {
        "individual_amount": individual,
        "foreign_amount": foreign,
        "institution_amount": institution,
    }

    # 3. Peer stocks comparison
    sector_filter = "자동차" if code == "005380" else "지주" if code == "402340" else "반도체"
    peer_items = [x for x in kospi_items if sector_filter in str(x.get("sector", "")) or x.get("code") in ("005930", "000660", "005380", "000270", "402340", "009150", "042700", "066570")]
    if not peer_items:
        peer_items = kospi_items[:12]

    top_up = sorted(peer_items, key=lambda x: _num(x.get("change_pct")), reverse=True)[:8]
    top_down = sorted(peer_items, key=lambda x: _num(x.get("change_pct")))[:8]
    active = sorted(peer_items, key=lambda x: _num(x.get("close")) * _num(x.get("volume")), reverse=True)[:8]

    sectors = [
        {"name": x.get("name", ""), "change_pct": round(_num(x.get("change_pct")), 2), "marcap": _num(x.get("marcap")), "count": 1}
        for x in top_up[:7]
    ]

    # 4. News Headlines
    # Fetches a wider pool than the 8 that end up in the report: same-day coverage for
    # a given stock can be thin, so filtering down to `day` before capping avoids
    # dropping to a near-empty list on a slow news day (see _is_same_trading_day).
    headlines = []
    try:
        for news in news_fetcher.get_news(code, 20):
            if not _is_same_trading_day(news.get("date", ""), day):
                continue
            title = news.get("title") or news.get("headline")
            if title and title not in {h["title"] for h in headlines}:
                headlines.append({
                    "title": title,
                    "url": news.get("url") or news.get("link"),
                    "stock": name,
                    "press": news.get("press", "언론사"),
                    "date": news.get("date", day),
                })
            if len(headlines) >= 8:
                break
    except Exception:
        pass

    # 5. Analysis: every sentence comes from a number fetched for this report.
    high, low, opened = (_num(quote.get(k)) for k in ("high", "low", "open"))
    flows = [] if today_inv is None else [("외국인", foreign), ("기관", institution), ("개인", individual)]
    buyers = [who for who, amount in flows[:2] if amount > 0]
    driver = ("외국인과 기관이 함께 순매수했습니다" if len(buyers) == 2 else f"{buyers[0]}이 순매수했습니다" if buyers
              else "외국인과 기관 모두 순매수하지 않았습니다" if flows else "")
    flow_text = ", ".join(_flow_phrase(amount, who) for who, amount in flows)
    summary = (f"{name} 종가는 {close:,.0f}원으로 전일 대비 {change_pct:+.2f}%({change:+,.0f}원) {_move_verb(change_pct)}했습니다."
               if change_pct else f"{name} 종가는 {close:,.0f}원으로 보합입니다.")
    summary += f" 수급은 {flow_text}로 집계됐습니다." if flows else " 투자자별 수급은 집계 전입니다."

    analysis = [f"정규장 종가는 {close:,.0f}원, 전일 대비 {change_pct:+.2f}%({change:+,.0f}원)입니다."
                + (f" 시가 {opened:,.0f}원에서 출발해 고가 {high:,.0f}원, 저가 {low:,.0f}원 사이에서 움직였습니다."
                   if min(high, low, opened) > 0 else "")]
    if high > low > 0:
        position = (close - low) / (high - low) * 100
        where = "고가 가까이에서" if position >= 70 else "저가 가까이에서" if position <= 30 else "범위의 중간에서"
        analysis.append(f"종가는 이날 가격 범위({high - low:,.0f}원)의 아래에서 {position:.0f}% 지점으로, {where} 마쳤습니다.")
    analysis.append(f"투자자별로는 {flow_text}입니다. {driver}. 금액은 순매수 수량에 그날 가격을 곱한 근사치입니다." if flows
                    else "투자자별 순매매는 이 보고서를 쓴 시각에 아직 공개되지 않아 넣지 않았습니다.")
    past = [r for r in investor_history if str(r.get("date"))[:10] < day]
    if len(past) >= 5:
        # Naver's daily close includes the after-market; the next row's own change is measured
        # from the official close, so that close is (next close - next change).
        base = _num(past[3].get("close")) - _num(past[3].get("change"))
        if base > 0:
            analysis.append(f"5거래일 전({str(past[4]['date'])[:10]}) 종가 {base:,.0f}원과 비교하면 {(close / base - 1) * 100:+.2f}%입니다.")
    if turnover > 0:
        analysis.append(f"거래대금은 {turnover / 1e12:,.2f}조원, 거래량은 {volume:,.0f}주입니다.")
    same = [x for x in top_up + top_down if x.get("code") != code]
    if same:
        best = max(same, key=lambda x: _num(x.get("change_pct")))
        worst = min(same, key=lambda x: _num(x.get("change_pct")))
        analysis.append(f"비교 종목 중에서는 {best.get('name')}({_num(best.get('change_pct')):+.2f}%)의 등락률이 가장 높았고 "
                        f"{worst.get('name')}({_num(worst.get('change_pct')):+.2f}%)이 가장 낮았습니다.")
    if headlines:
        analysis.append(f"이날 보도된 관련 기사 {len(headlines)}건을 아래에 모았습니다.")

    key_issues = [f"종가 {close:,.0f}원, 전일 대비 {change_pct:+.2f}%"]
    key_issues += [_flow_phrase(amount, who) for who, amount in flows[:2]]
    key_issues += [h["title"] for h in headlines[:2]]
    checkpoints = [f"이날 고가 {high:,.0f}원과 저가 {low:,.0f}원을 벗어나는지"] if high > low > 0 else []
    checkpoints += [f"{who} {_flow_verb(amount)}가 이어지는지" for who, amount in flows[:2] if amount]
    checkpoints.append("다음 거래일 거래대금이 유지되는지")

    stock_quote_dict = {
        "symbol": code,
        "name": name,
        "close": close,
        "change": change,
        "change_pct": change_pct,
        "open": _num(quote.get("open") or close),
        "high": _num(quote.get("high") or close),
        "low": _num(quote.get("low") or close),
        "volume": volume,
        "turnover": turnover,
        "marcap": marcap,
        "foreign_ratio": foreign_ratio,
        "per": per,
        "roe": roe,
        "sector": meta["sector"],
        "market_status": "CLOSE",
        "updated_at": f"{day}T18:59:00+09:00",
    }

    payload = {
        "version": REPORT_VERSION,
        "date": day,
        "market": symbol,
        "target_type": "stock",
        "code": code,
        "name": name,
        "created_at": now.isoformat(timespec="seconds"),
        "index": stock_quote_dict,
        "investor": investor_summary,
        "turnover_estimate": turnover,
        "top_up": top_up,
        "top_down": top_down,
        "active": active,
        "sectors": sectors,
        "headlines": headlines[:8],
        "summary": summary,
        "analysis": analysis,
        "key_issues": key_issues,
        "checkpoints": checkpoints,
        "disclaimer": f"오늘 브리핑은 {name}({code})의 공개 시장 데이터, 수급 및 뉴스를 자동 교차 집계한 투자 참고 자료이며 투자 권유가 아닙니다.",
    }
    market_brief_store.save(day, symbol, payload, now.isoformat())
    _announce(day, symbol)
    return payload



def generate(market: str, force: bool = False):
    target = normalize_target(market)
    if target in STOCK_TARGETS:
        return _generate_stock_brief(target, force)

    market = target
    now = dt.datetime.now(KST)
    index = index_fetcher.get_index(market, fresh=True) or index_fetcher.get_index(market) or {}
    day = str(index.get("updated_at") or now.date())[:10]
    if not force:
        old = market_brief_store.get(day, market)
        if old and old.get("version", 1) >= REPORT_VERSION:
            return old

    items = _closing_board(get_kospi_map(500, fresh=True) if market == "KOSPI" else get_kosdaq_map(200, fresh=True))
    advance = sum(_num(x.get("change_pct")) > 0 for x in items)
    decline = sum(_num(x.get("change_pct")) < 0 for x in items)
    flat = len(items) - advance - decline
    breadth = advance / max(1, advance + decline) * 100
    turnover = sum(_num(x.get("close")) * _num(x.get("volume")) for x in items)
    top_up = sorted(items, key=lambda x: _num(x.get("change_pct")), reverse=True)[:8]
    top_down = sorted(items, key=lambda x: _num(x.get("change_pct")))[:8]
    active = sorted(items, key=lambda x: _num(x.get("close")) * _num(x.get("volume")), reverse=True)[:8]
    top3_share = sum(_num(x.get("close")) * _num(x.get("volume")) for x in active[:3]) / max(1, turnover) * 100

    sectors = defaultdict(lambda: {"cap": 0.0, "weighted": 0.0, "count": 0})
    for item in items:
        row = sectors[str(item.get("sector") or "기타")]
        cap = _num(item.get("marcap"))
        row["cap"] += cap
        row["weighted"] += cap * _num(item.get("change_pct"))
        row["count"] += 1
    sector_rows = [{"name": name, "change_pct": round(v["weighted"] / v["cap"], 2) if v["cap"] else 0,
                    "marcap": v["cap"], "count": v["count"]} for name, v in sectors.items()]
    sector_rows.sort(key=lambda x: x["change_pct"], reverse=True)

    investor = index_fetcher.get_market_investor_summary(market, fresh=True) or index_fetcher.get_market_investor_summary(market) or {}
    foreign = _num(investor.get("foreign_amount"))
    institution = _num(investor.get("institution_amount"))
    individual = _num(investor.get("individual_amount"))
    headlines = []
    for stock in active[:4]:
        try:
            for news in news_fetcher.get_news(stock["code"], 6):
                if not _is_same_trading_day(news.get("date", ""), day):
                    continue
                title = news.get("title") or news.get("headline")
                if title and title not in {h["title"] for h in headlines}:
                    headlines.append({"title": title, "url": news.get("url") or news.get("link"), "stock": stock["name"]})
        except Exception:
            pass

    pct = _num(index.get("change_pct"))
    tone = "강세" if pct >= 1 else "상승" if pct > 0 else "약세" if pct <= -1 else "하락" if pct < 0 else "보합"
    driver = "외국인과 기관의 동반 순매수" if foreign > 0 and institution > 0 else "외국인 순매수" if foreign > 0 else "기관 순매수" if institution > 0 else "외국인·기관 동반 순매도"
    best_sector = sector_rows[0] if sector_rows else {"name": "주요 업종", "change_pct": 0}
    weak_sector = sector_rows[-1] if sector_rows else {"name": "주요 업종", "change_pct": 0}
    leader_names = ", ".join(x.get("name", "") for x in active[:3])
    analysis = [
        f"지수는 {index.get('close', 0):,.2f}로 마감해 전일 대비 {index.get('change', 0):+,.2f}포인트({pct:+.2f}%) 움직였습니다. 종가 방향은 {tone}로 분류되며 장중 가격보다 종가에서 확인된 방향성을 우선 평가했습니다.",
        f"시장 내부에서는 상승 {advance}개, 하락 {decline}개, 보합 {flat}개를 기록했습니다. 상승 종목 비중 {breadth:.1f}%는 지수 움직임이 일부 대형주에 국한됐는지, 다수 종목으로 확산됐는지를 판단하는 핵심 지표입니다.",
        f"수급은 외국인 {_flow_money(foreign)}, 기관 {_flow_money(institution)}, 개인 {_flow_money(individual)}으로 집계됐습니다. 이날 방향을 만든 주체는 {driver}이며 다음 거래일에도 같은 주체의 연속성이 유지되는지가 중요합니다.",
        f"전체 추정 거래대금은 {turnover / 1e12:,.1f}조원입니다. 거래대금 상위 3개 종목 집중도는 {top3_share:.1f}%로, 수치가 높을수록 지수 상승과 체감 수익률 사이의 괴리가 커질 가능성이 있습니다.",
        f"업종별로는 {best_sector['name']}({best_sector['change_pct']:+.2f}%)가 가장 강했고 {weak_sector['name']}({weak_sector['change_pct']:+.2f}%)가 상대적으로 부진했습니다. 주도 업종의 강세가 인접 업종으로 번지는지 확인해야 추세의 지속성을 평가할 수 있습니다.",
        f"거래대금 기준 시장의 중심 종목은 {leader_names}입니다. 단순 등락률보다 실제 자금이 집중된 종목을 우선 추적했으며, 이들의 거래대금 유지 여부가 단기 시장 심리의 선행 신호가 될 수 있습니다.",
        f"뉴스 레이더에는 거래대금 상위 종목과 연결된 기사 {len(headlines[:8])}건을 선별했습니다. 다음 거래일에는 외국인 수급, 상승 종목 비중, 주도 업종의 거래대금 확산과 야간 글로벌 변수의 방향을 함께 점검할 필요가 있습니다.",
    ]
    key_issues = [
        f"수급: 외국인 {_flow_money(foreign)}, 기관 {_flow_money(institution)}, 개인 {_flow_money(individual)}",
        f"상승 종목 비중 {breadth:.1f}% (상승 {advance} · 하락 {decline})",
        f"업종 최고 {best_sector['name']} {best_sector['change_pct']:+.2f}%, 최저 {weak_sector['name']} {weak_sector['change_pct']:+.2f}%",
        f"거래대금 상위: {leader_names}",
    ]
    checkpoints = [
        f"외국인 {_flow_verb(foreign)}({_flow_money(foreign)})가 이어지는지" if foreign else "외국인 수급의 방향",
        f"{best_sector['name']} 업종의 움직임이 다른 업종으로 이어지는지",
        "뉴욕 증시와 금리·환율의 밤사이 움직임",
    ]
    payload = {"version": REPORT_VERSION, "date": day, "market": market, "target_type": "market", "created_at": now.isoformat(timespec="seconds"),
               "index": index, "investor": investor, "breadth": {"advance": advance, "decline": decline, "flat": flat, "advance_ratio": round(breadth, 1)},
               "turnover_estimate": turnover, "top_up": top_up, "top_down": top_down, "active": active,
               "sectors": sector_rows[:10], "headlines": headlines[:8],
               "summary": f"{market}는 {pct:+.2f}% {tone} 마감했습니다. 상승 종목 비중은 {breadth:.1f}%였으며 수급의 핵심은 {driver}였습니다.",
               "analysis": analysis,
               "key_issues": key_issues,
               "checkpoints": checkpoints,
               "disclaimer": "오늘 브리핑은 공개 시장 데이터를 자동 집계한 투자 참고 자료이며 투자 권유가 아닙니다. 가격과 수급은 제공처 사정에 따라 지연·정정될 수 있습니다."}
    market_brief_store.save(day, market, payload, now.isoformat())
    _announce(day, market)
    return payload


def _announce(day: str, market: str) -> None:
    """Tell Bing/Naver (IndexNow) the brief page exists; never fails the brief."""
    try:
        from app.services import indexnow
        indexnow.notify([f"/market-brief/{day}/{str(market).lower()}", "/market-brief"], min_gap_hours=20)
    except Exception:
        pass


STOCK_KEYS = ("SAMSUNG", "HYNIX", "HYUNDAI", "SKSQUARE", "SEMCO")


def run_all(force=False, keys=("KOSPI", "KOSDAQ", *STOCK_KEYS)):
    # Each target is generated independently: a dict-literal version of this used to
    # let one failing generate() call (a transient fetch error, etc.) raise out of the
    # whole batch, which discarded results already saved for earlier keys AND skipped
    # the naver_blog_exporter/naver_publisher chaining below (schedule_publish_after_brief
    # never runs when run_all() itself raises) - so one bad target silently cancelled
    # that day's blog publishing too, not just its own report.
    with _lock:
        results = {}
        for key in keys:
            try:
                results[key] = generate(key, force)
            except FlowsPending as exc:
                log.info("market brief waits: %s", exc)
                results[key] = None
            except Exception:
                log.exception("market brief generate failed for %s", key)
                results[key] = None
        return results



def _loop():
    done = ""
    waiting: list[str] = []
    while True:
        now = dt.datetime.now(KST)
        key = now.date().isoformat()
        if waiting and done == key:
            got = run_all(keys=tuple(waiting))
            waiting = [k for k in waiting if got.get(k) is None] if now.time() < dt.time(20, 0) else []
        if now.weekday() < 5 and now.time() >= dt.time(16, 10) and done != key:
            try:
                results = run_all()
                done = key
                waiting = [k for k in STOCK_KEYS if results.get(k) is None]

                # Briefs are keyed by TRADING date, not by today's calendar date: the
                # index path takes it from Naver's localTradedAt and the stock path from
                # the latest investor-trend row. On a market holiday this loop still
                # fires (the weekday check does not know about holidays) and generate()
                # returns the previous session's stored report — so anything downstream
                # that assumes "today" looks for rows that were never written. Read the
                # date off the payload instead.
                report_date = (results.get("KOSPI") or {}).get("date") or key

                from app.services.naver_blog_exporter import schedule_blog_export_after_brief
                schedule_blog_export_after_brief()

                # +10분 뒤 네이버 블로그 자동 발행 (app/services/naver_publisher.py).
                #
                # Only when the market actually traded today. `weekday() < 5` does not
                # know about public holidays — 2026-08-17 (광복절 대체공휴일) is a Monday,
                # the loop fires, and generate() hands back the previous session's report
                # dated 2026-08-14. Chaining the publisher on that asks it to publish a
                # date whose posts already went out.
                #
                # The publish ledger refuses the duplicate, so this is defence in depth
                # rather than the only guard — but it is the cheap one, and it is the one
                # that still holds if the ledger is ever reset or restored from a backup.
                if report_date == key:
                    from app.services.naver_publisher import schedule_publish_after_brief
                    schedule_publish_after_brief(report_date)
                else:
                    log.info(
                        "market closed today (%s); latest report is %s - skipping blog publish",
                        key, report_date,
                    )
            except Exception:
                log.exception("market brief batch failed")
        time.sleep(300)


def start_scheduler():
    threading.Thread(target=_loop, daemon=True, name="market-brief-batch").start()
