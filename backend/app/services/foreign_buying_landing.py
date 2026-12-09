"""Server HTML for "외국인 순매수 종목" (/market/kospi/foreign-buying).

People search "외국인 순매수 종목", "외국인 순매수 상위" every trading day. The page used to
answer with a bare list of 2,700 links; it now leads with the day's ranking (net foreign
buying and selling among the 100 largest KOSPI/KOSDAQ names), the five-day ranking and
an FAQ, all from rankings already in memory (investor_summary.cached_rankings)."""

from __future__ import annotations

import html

PATH = "/market/kospi/foreign-buying"
TOP = 15


def _eok(value: float) -> str:
    sign = "+" if value > 0 else "-" if value < 0 else ""
    value = abs(value)
    return f"{sign}{value / 10000:,.2f}조원" if value >= 10000 else f"{sign}{value:,.0f}억원"


def _day(rankings: dict) -> str:
    dates = sorted({str(row.get("date") or "") for row in rankings.get("daily") or []} - {""})
    return dates[-1] if dates else ""


def _md(day: str) -> str:
    return f"{int(day[5:7])}월 {int(day[8:10])}일" if len(day) == 10 else ""


def _sides(rankings: dict) -> tuple[list[dict], list[dict]]:
    day = _day(rankings)
    rows = [row for row in rankings.get("daily") or [] if str(row.get("date")) == day]
    buy = sorted((r for r in rows if (r.get("foreign_amount") or 0) > 0), key=lambda r: -r["foreign_amount"])[:TOP]
    sell = sorted((r for r in rows if (r.get("foreign_amount") or 0) < 0), key=lambda r: r["foreign_amount"])[:TOP]
    return buy, sell


def metadata(rankings: dict | None) -> tuple[str, str] | None:
    if not rankings:
        return None
    day = _day(rankings)
    buy, sell = _sides(rankings)
    if not day or not buy:
        return None
    names = "·".join(str(r["name"]) for r in buy[:3])
    title = f"외국인 순매수 종목 순위 ({_md(day)}) — 오늘 외국인·기관 순매수 상위 | K-Stock Hub"
    description = (
        f"{_md(day)} 외국인 순매수 상위는 {names}. "
        + (f"순매도 1위는 {sell[0]['name']}({_eok(sell[0]['foreign_amount'])}). " if sell else "")
        + "코스피·코스닥 시가총액 상위 100종목의 외국인·기관·개인 순매수와 최근 5거래일 외국인 순매수 순위를 확인하세요."
    )
    return title, description[:300]


def _table(caption: str, rows: list[dict], weekly: bool = False) -> str:
    if not rows:
        return ""
    head = ("<th>순위</th><th>종목</th><th>외국인(5일)</th><th>매수일</th><th>5일 등락</th>" if weekly
            else "<th>순위</th><th>종목</th><th>외국인</th><th>기관</th><th>개인</th>")
    body = ""
    for i, row in enumerate(rows, 1):
        name = html.escape(str(row["name"]))
        code = html.escape(str(row["code"]))
        link = f'<a href="/investor/{code}">{name}</a> <a href="/stock/{code}">주가</a>'
        if weekly:
            cells = (f"<td>{_eok(row['amount'])}</td><td>{row.get('foreign_buy_days', 0)}일</td>"
                     f"<td>{float(row.get('weekly_change_pct') or 0):+.2f}%</td>")
        else:
            cells = (f"<td>{_eok(row['foreign_amount'])}</td><td>{_eok(row.get('institution_amount') or 0)}</td>"
                     f"<td>{_eok(row.get('individual_amount') or 0)}</td>")
        body += f"<tr><td>{i}</td><td>{link}</td>{cells}</tr>"
    return (f'<table style="border-collapse:collapse;max-width:860px;width:100%;margin:12px 0 28px">'
            f'<caption style="text-align:left;margin-bottom:8px;color:#b9c9da">{html.escape(caption)}</caption>'
            f"<thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>")


def faq(rankings: dict | None) -> list[tuple[str, str]]:
    out = [("외국인 순매수 종목은 어떻게 집계하나요?",
            "코스피·코스닥 시가총액 상위 100종목의 거래소 투자자별 매매동향(장 마감 후 확정치)에서 외국인 순매수 금액을 "
            "큰 순서로 정렬했습니다. 장중에는 직전 거래일 확정치가 표시됩니다.")]
    if rankings:
        day = _day(rankings)
        buy, sell = _sides(rankings)
        if buy:
            out.insert(0, (f"{_md(day)} 외국인 순매수 1위 종목은?",
                           f"{_md(day)} 외국인이 가장 많이 순매수한 종목은 {buy[0]['name']}({_eok(buy[0]['foreign_amount'])})입니다."
                           + (f" 가장 많이 순매도한 종목은 {sell[0]['name']}({_eok(sell[0]['foreign_amount'])})입니다." if sell else "")))
        weekly = rankings.get("weekly_buy") or []
        if weekly:
            out.insert(1, ("최근 5거래일 외국인이 가장 많이 산 종목은?",
                           f"최근 5거래일 외국인 순매수 1위는 {weekly[0]['name']}({_eok(weekly[0]['amount'])}, "
                           f"5일 중 {weekly[0].get('foreign_buy_days', 0)}일 순매수)입니다."))
    return out


def render_content(rankings: dict | None, links: str) -> str:
    parts = []
    if rankings:
        day = _day(rankings)
        buy, sell = _sides(rankings)
        if buy or sell:
            parts.append(f'<h2 style="margin-top:28px;font-size:22px">{_md(day)} 외국인 순매수 상위 종목</h2>')
            parts.append(_table(f"{day} 외국인 순매수 상위 {len(buy)}종목 (시가총액 상위 100종목 기준)", buy))
            parts.append(f'<h2 style="font-size:22px">{_md(day)} 외국인 순매도 상위 종목</h2>')
            parts.append(_table(f"{day} 외국인 순매도 상위 {len(sell)}종목", sell))
        if rankings.get("weekly_buy"):
            parts.append('<h2 style="font-size:22px">최근 5거래일 외국인 순매수 상위</h2>')
            parts.append(_table("최근 5거래일 외국인 순매수 합계 상위", rankings["weekly_buy"][:TOP], weekly=True))
            parts.append('<h2 style="font-size:22px">최근 5거래일 외국인 순매도 상위</h2>')
            parts.append(_table("최근 5거래일 외국인 순매도 합계 상위", rankings["weekly_sell"][:TOP], weekly=True))
    pairs = faq(rankings)
    parts.append('<h2 style="margin-top:32px;font-size:22px">자주 묻는 질문</h2>' + "".join(
        f'<h3 style="margin:16px 0 4px;font-size:17px">{html.escape(q)}</h3>'
        f'<p style="max-width:760px;line-height:1.8;color:#b9c9da">{html.escape(a)}</p>' for q, a in pairs))
    parts.append('<p><a href="/kospi">코스피 지수와 투자자별 순매수</a> · <a href="/kosdaq">코스닥 지수</a> · '
                 '<a href="/movers">오늘의 급등주</a> · <a href="/map">코스피 히트맵</a></p>')
    parts.append(links)
    return "".join(parts)


def structured_data(site: str, rankings: dict | None, title: str, description: str) -> dict:
    url = f"{site}{PATH}"
    graph: list[dict] = [
        {"@type": "WebPage", "name": title, "description": description, "url": url, "inLanguage": "ko-KR",
         "isPartOf": {"@type": "WebSite", "name": "K-Stock Hub", "url": site}},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "K-Stock Hub", "item": site},
            {"@type": "ListItem", "position": 2, "name": "국내 주식", "item": f"{site}/desk"},
            {"@type": "ListItem", "position": 3, "name": "외국인 순매수 종목", "item": url}]},
    ]
    if rankings:
        day = _day(rankings)
        buy, _ = _sides(rankings)
        if day:
            graph[0]["dateModified"] = day
        if buy:
            graph.append({"@type": "ItemList", "name": f"{day} 외국인 순매수 상위 종목",
                          "itemListElement": [{"@type": "ListItem", "position": i, "name": r["name"],
                                               "url": f"{site}/investor/{r['code']}"} for i, r in enumerate(buy, 1)]})
    graph.append({"@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq(rankings)]})
    return {"@context": "https://schema.org", "@graph": graph}
