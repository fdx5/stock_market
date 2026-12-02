"""Theme pages (/themes, /themes/<slug>): which days a theme jumped, why, and with which stocks.

Built only from the stored KRX 급등·급락 editions (the movers history index): each edition
tags a stock with a free-text theme; the list below gathers the spellings of one theme.
A theme gets a page once enough stocks on enough days carry it."""
import html

from app.services import movers

MIN_STOCKS, MIN_DAYS = 4, 2
# slug, page name, words that put an edition's theme tag in this theme
THEMES = (
    ("robot", "로봇주", ("로봇", "휴머노이드")),
    ("power-cable", "전선·전력기기주", ("전선", "전력")),
    ("fuel-cell", "연료전지주", ("연료전지",)),
    ("security", "보안·양자보안주", ("보안", "해킹", "양자", "전자인증")),
    ("semiconductor", "반도체주", ("반도체", "SSD", "PCB", "메모리")),
    ("battery", "2차전지주", ("2차전지", "이차전지", "전해액")),
    ("cosmetics", "화장품주", ("화장품", "뷰티")),
    ("bio", "바이오·신약주", ("바이오", "임상", "신약", "ADC", "치료제", "유전")),
    ("space", "우주항공·방산주", ("우주", "스페이스X", "로켓", "위성", "방산")),
    ("casino", "카지노주", ("카지노",)),
)
BY_SLUG = {slug: (name, words) for slug, name, words in THEMES}
PAGE = ("테마주 급등 이유 모음 — 로봇·전선·보안·바이오 테마별 이력 | KOSPIMAP",
        "로봇, 전선, 보안, 바이오 등 테마별로 언제 어떤 종목이 왜 급등·급락했는지 날짜순으로 모았습니다.")


def slugs_for(tag) -> list[str]:
    return [slug for slug, _, words in THEMES if any(word in str(tag or "") for word in words)]


def theme(slug: str, wait: bool = False) -> dict | None:
    """Days newest first; one row per stock and day (the day's latest edition wins)."""
    if slug not in BY_SLUG:
        return None
    name, _ = BY_SLUG[slug]
    days: dict[str, dict[str, dict]] = {}
    for entry in movers.all_entries("kr", wait=wait):
        if slug not in slugs_for(entry.get("theme")) or not isinstance(entry.get("change_pct"), (int, float)):
            continue
        day = days.setdefault(entry["edition"], {})
        held = day.get(entry["code"])
        if held is None or entry["slot"] > held["slot"]:
            day[entry["code"]] = entry
    stocks: dict[str, dict] = {}
    for day in sorted(days, reverse=True):
        for code, entry in days[day].items():
            known = stocks.setdefault(code, {"code": code, "name": entry["name"], "days": 0, "best": entry["change_pct"]})
            known["days"] += 1
            known["best"] = max(known["best"], entry["change_pct"])
    if len(stocks) < MIN_STOCKS or len(days) < MIN_DAYS:
        return None
    rows = []
    for day in sorted(days, reverse=True):
        moved = sorted(days[day].values(), key=lambda e: -e["change_pct"])
        ups = sum(e["change_pct"] > 0 for e in moved)
        rows.append({"day": day, "up": ups, "down": len(moved) - ups, "stocks": moved})
    return {"slug": slug, "name": name, "updated": rows[0]["day"], "days": rows,
            "stocks": sorted(stocks.values(), key=lambda s: (-s["days"], -s["best"]))}


def catalog(wait: bool = False) -> list[dict]:
    out = []
    for slug, _, _ in THEMES:
        found = theme(slug, wait)
        if found:
            top = found["days"][0]
            out.append({"slug": slug, "name": found["name"], "updated": found["updated"],
                        "day_count": len(found["days"]), "stock_count": len(found["stocks"]),
                        "up": top["up"], "down": top["down"],
                        "stocks": [{k: e[k] for k in ("code", "name", "change_pct")} for e in top["stocks"][:3]]})
    return sorted(out, key=lambda t: (t["updated"], t["up"]), reverse=True)


def metadata(data: dict) -> tuple[str, str]:
    lead = data["days"][0]["stocks"][0]
    names = ", ".join(s["name"] for s in data["stocks"][:4])
    return (f"{data['name']} 급등 이유·관련주 {len(data['stocks'])}종목 이력 | KOSPIMAP",
            (f"최근 {data['updated']} {lead['name']} {lead['change_pct']:+.2f}%. {data['name']}({names} 등)가 "
             f"움직인 {len(data['days'])}일의 이유를 날짜순으로 정리했습니다.")[:160])


def render_hub(rows: list[dict]) -> str:
    esc = html.escape
    items = "".join(f'<li><a href="/themes/{t["slug"]}">{esc(t["name"])} 급등 이유</a> — 최근 {t["updated"]}, '
                    f'{t["stock_count"]}종목 {t["day_count"]}일</li>' for t in rows)
    return (f"<p>{esc(PAGE[1])}</p>" + (f"<ul>{items}</ul>" if items else "")
            + '<p><a href="/movers">오늘의 급등·급락 이유</a></p>')


def render_content(data: dict) -> str:
    esc = html.escape
    parts = [f'<p>{esc(data["name"])} 관련 종목이 급등·급락 정리에 오른 날과 이유입니다. 최근 {data["updated"]}.</p>',
             "<h2>관련 종목</h2><ul>" + "".join(
                 f'<li><a href="/stock/{esc(s["code"])}">{esc(s["name"])}</a> {s["days"]}일 · 최고 {s["best"]:+.2f}%</li>'
                 for s in data["stocks"]) + "</ul>"]
    for day in data["days"]:
        parts.append(f'<h2>{day["day"]} {esc(data["name"])} 움직임</h2>')
        for e in day["stocks"]:
            news = "".join(f'<li><a href="{esc(n["url"])}" rel="nofollow noopener">{esc(n["title"])}</a></li>'
                           for n in e.get("news") or [])
            parts.append(f'<h3><a href="/stock/{esc(e["code"])}">{esc(e["name"])}</a> {e["change_pct"]:+.2f}%</h3>'
                         f'<p>{esc(e["reason"] or "")}</p>' + (f"<ul>{news}</ul>" if news else "")
                         + f'<p><a href="{esc(e["path"])}">{day["day"]} {esc(e["slot_label"])} 정리</a></p>')
    parts.append('<p><a href="/themes">다른 테마 보기</a> · <a href="/movers">오늘의 급등·급락 이유</a></p>')
    return "".join(parts)


def sitemap() -> list[tuple[str, str]]:
    return [(f"/themes/{t['slug']}", t["updated"]) for t in catalog(wait=True)]
