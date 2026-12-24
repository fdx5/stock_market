"""Global market-cap TOP 100 post (17:00 KST, every day) for X, Threads, Bluesky and the Naver blog.

Reads the site's /api/global-top100 list, ranks the day's biggest gainers and losers among
the world's 100 largest companies, and builds:
  * a 1600x900 card (gainers / losers / totals), drawn here with Pillow,
  * a screenshot of the live /global-top100 front panel (leader, breadth, country/sector strips),
  * three captions sized for each network.
Delivery, receipts and image hosting live in social_publish.py; the long blog article is built
in backend/app/services/naver_social_content.py from analyze() below.

Period: weekdays compare the latest session (US names = last night's close, Asian names =
today's close). Saturday looks back one week, Sunday one month, so the weekend posts are not
a copy of Friday's.
"""

import datetime as dt
import io
import json
import math
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw

try:
    import world_indices_social as world
except ModuleNotFoundError:  # Imported as scripts.global_mcap_social by the test suite.
    from scripts import world_indices_social as world

SITE = "https://kospimap.com"
KST = ZoneInfo("Asia/Seoul")
EDITION = "global_mcap"
EDITIONS = {EDITION: "1700"}
PAGE = "/global-top100"
LANG_KEY = "site_lang"  # frontend/src/i18n/LanguageContext.tsx STORAGE_KEY
BASE_TAGS = ("#글로벌시총", "#시가총액순위", "#해외주식", "#미국주식")
WEEKDAYS = "월화수목금토일"

COUNTRY_KO = {
    "USA": "미국", "United States": "미국", "Taiwan": "대만", "China": "중국", "South Korea": "한국",
    "Japan": "일본", "Saudi Arabia": "사우디", "Netherlands": "네덜란드", "Denmark": "덴마크",
    "France": "프랑스", "Germany": "독일", "Switzerland": "스위스", "United Kingdom": "영국", "UK": "영국", "S. Korea": "한국", "S. Arabia": "사우디", "UAE": "UAE",
    "India": "인도", "Hong Kong": "홍콩", "Canada": "캐나다", "Ireland": "아일랜드", "Spain": "스페인",
    "Italy": "이탈리아", "Australia": "호주", "Brazil": "브라질", "Sweden": "스웨덴", "Belgium": "벨기에",
    "United Arab Emirates": "UAE", "Singapore": "싱가포르", "Mexico": "멕시코",
}
NAME_KO = {
    "Apple": "애플", "Microsoft": "마이크로소프트", "NVIDIA": "엔비디아", "Nvidia": "엔비디아",
    "Alphabet (Google)": "알파벳", "Alphabet": "알파벳", "Amazon": "아마존", "Meta Platforms": "메타",
    "Meta Platforms (Facebook)": "메타", "Broadcom": "브로드컴", "Tesla": "테슬라", "TSMC": "TSMC",
    "Berkshire Hathaway": "버크셔해서웨이", "Saudi Aramco": "사우디 아람코", "Eli Lilly": "일라이릴리",
    "JPMorgan Chase": "JP모건", "Walmart": "월마트", "Visa": "비자", "Oracle": "오라클",
    "Tencent": "텐센트", "Samsung": "삼성전자", "Samsung Electronics": "삼성전자", "SK Hynix": "SK하이닉스",
    "SK hynix": "SK하이닉스", "Mastercard": "마스터카드", "Netflix": "넷플릭스", "Exxon Mobil": "엑손모빌",
    "Costco": "코스트코", "Johnson & Johnson": "존슨앤드존슨", "Palantir": "팔란티어", "AMD": "AMD",
    "Home Depot": "홈디포", "Procter & Gamble": "P&G", "ASML": "ASML", "Bank of America": "뱅크오브아메리카",
    "AbbVie": "애브비", "Alibaba": "알리바바", "Novo Nordisk": "노보노디스크", "Coca-Cola": "코카콜라",
    "Micron Technology": "마이크론", "LVMH": "LVMH", "Salesforce": "세일즈포스", "Cisco": "시스코",
    "Toyota": "도요타", "Chevron": "셰브론", "UnitedHealth": "유나이티드헬스", "Nestlé": "네슬레",
    "Roche": "로슈", "Intel": "인텔", "IBM": "IBM", "SAP": "SAP", "Hermès": "에르메스",
    "Industrial and Commercial Bank of China": "중국공상은행", "ICBC": "중국공상은행",
    "Agricultural Bank of China": "중국농업은행", "China Construction Bank": "중국건설은행",
    "Bank of China": "중국은행", "PetroChina": "페트로차이나", "Kweichow Moutai": "구이저우마오타이",
    "Reliance Industries": "릴라이언스", "Morgan Stanley": "모건스탠리", "Goldman Sachs": "골드만삭스",
    "Wells Fargo": "웰스파고", "Mitsubishi UFJ Financial": "미쓰비시UFJ", "Sony": "소니",
    "Lam Research": "램리서치", "Applied Materials": "어플라이드머티어리얼즈", "Qualcomm": "퀄컴",
    "Texas Instruments": "텍사스인스트루먼트", "Arm Holdings": "ARM", "Shopify": "쇼피파이",
    "Uber": "우버", "Philip Morris": "필립모리스", "McDonald's": "맥도날드", "Pepsico": "펩시코",
    "PepsiCo": "펩시코", "Merck": "머크", "Abbott Laboratories": "애보트", "Linde": "린데",
    "Caterpillar": "캐터필러", "GE Aerospace": "GE에어로스페이스", "AT&T": "AT&T", "Verizon": "버라이즌",
    "T-Mobile US": "T모바일", "Walt Disney": "디즈니", "Xiaomi": "샤오미", "CATL": "CATL",
    "BYD": "BYD", "Siemens": "지멘스", "Shell": "셸", "AstraZeneca": "아스트라제네카", "HSBC": "HSBC",
    "Novartis": "노바티스", "Intuitive Surgical": "인튜이티브서지컬", "ServiceNow": "서비스나우",
    "Adobe": "어도비", "Intuit": "인튜이트", "American Express": "아메리칸익스프레스",
    "Royal Bank of Canada": "캐나다로열은행", "Royal Bank Of Canada": "캐나다로열은행", "Commonwealth Bank": "커먼웰스은행",
    "SpaceX": "스페이스X", "Anthropic": "앤트로픽", "CXMT": "CXMT(창신메모리)", "General Electric": "GE",
    "Palo Alto Networks": "팔로알토네트웍스", "Philip Morris International": "필립모리스", "RTX": "RTX",
    "L'Oréal": "로레알", "Amgen": "암젠", "Thermo Fisher Scientific": "써모피셔", "CrowdStrike": "크라우드스트라이크",
    "Arista Networks": "아리스타네트웍스", "Gilead Sciences": "길리어드", "China Mobile": "차이나모바일",
    "Dell": "델", "Inditex": "인디텍스", "GE Vernova": "GE버노바", "QUALCOMM": "퀄컴", "Citigroup": "씨티그룹",
    "Toronto Dominion Bank": "TD은행", "Allianz SE": "알리안츠", "TotalEnergies": "토탈에너지스",
    "BHP Group": "BHP", "International Holding Company": "IHC", "Amphenol": "암페놀",
}
SECTOR_KO = {
    "Technology": "기술", "Financial Services": "금융", "Healthcare": "헬스케어", "Consumer Defensive": "필수소비재",
    "Consumer Cyclical": "경기소비재", "Communication Services": "커뮤니케이션", "Energy": "에너지",
    "Industrials": "산업재", "Basic Materials": "소재", "Utilities": "유틸리티", "Real Estate": "부동산",
}

# Period chosen by the KST weekday of the post.
PERIODS = {"d1": ("오늘", "하루"), "w1": ("이번 주", "1주"), "m1": ("최근 한 달", "1개월")}


def period(day):
    return "w1" if day.weekday() == 5 else "m1" if day.weekday() == 6 else "d1"


def ko_name(item):
    import unicodedata

    name = item["name"]
    return NAME_KO.get(name) or NAME_KO.get(unicodedata.normalize("NFC", name)) or name


def ko_country(item):
    return COUNTRY_KO.get(item.get("country") or "", item.get("country") or "")


def money(usd):
    """$5.22조 / $3,210억 — the site's own notation (1조 = 1 trillion)."""
    if abs(usd) >= 1e12:
        return f"${usd / 1e12:,.2f}조"
    return f"${usd / 1e8:,.0f}억"


def pct(v):
    return f"{v:+.2f}%"


def _get_json(url):
    req = Request(url, headers={"User-Agent": "Mozilla/5.0 (KOSPIMAP-Social/1)"})
    with urlopen(req, timeout=60) as resp:
        return json.loads(resp.read())


def fetch(now=None):
    data = _get_json(f"{SITE}/api/global-top100")
    items = [i for i in data.get("items") or [] if i.get("market_cap_usd")]
    if len(items) < 90:
        raise RuntimeError(f"global top100 list is incomplete ({len(items)} items)")
    stamp = data.get("live_updated_at") or data.get("updated_at")
    if stamp:
        age = (now or dt.datetime.now(dt.timezone.utc)) - dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        if age > dt.timedelta(hours=36):
            raise RuntimeError("global top100 quotes are stale")
    return items, stamp


def _move(item, key):
    if key == "d1":
        value = item.get("change_pct")
        if value is None:
            value = (item.get("returns") or {}).get("d1")
    else:
        value = (item.get("returns") or {}).get(key)
    return None if value is None or not math.isfinite(value) else float(value)


def _verb(v):
    return world._verb(v)


def analyze(items, day):
    key = period(day)
    when, span = PERIODS[key]
    rows = [(i, _move(i, key)) for i in items]
    rows = [(i, m) for i, m in rows if m is not None]
    if len(rows) < 80:
        raise RuntimeError("too few companies have a price move for this period")
    total = sum(i["market_cap_usd"] for i in items)
    moved_cap = sum(i["market_cap_usd"] for i, _ in rows)
    weighted = sum(i["market_cap_usd"] * m for i, m in rows) / moved_cap
    # Cap added or lost over the period: cap_now - cap_now / (1 + move).
    delta = sum(i["market_cap_usd"] - i["market_cap_usd"] / (1 + m / 100) for i, m in rows)
    ranked = sorted(rows, key=lambda r: r[1], reverse=True)
    gainers = [r for r in ranked if r[1] > 0][:5]
    losers = [r for r in reversed(ranked) if r[1] < 0][:5]
    ups = sum(m > 0 for _, m in rows)
    downs = sum(m < 0 for _, m in rows)
    leader = min(items, key=lambda i: i["rank"])
    second = sorted(items, key=lambda i: i["rank"])[1]

    def group(field, label):
        out = {}
        for i, m in rows:
            k = label(i) or "기타"
            g = out.setdefault(k, {"cap": 0.0, "w": 0.0, "n": 0})
            g["cap"] += i["market_cap_usd"]
            g["w"] += i["market_cap_usd"] * m
            g["n"] += 1
        res = [{"name": k, "cap": g["cap"], "share": g["cap"] / moved_cap * 100, "move": g["w"] / g["cap"], "n": g["n"]}
               for k, g in out.items()]
        return sorted(res, key=lambda g: g["cap"], reverse=True)

    countries = group("country", ko_country)
    sectors = group("sector", lambda i: SECTOR_KO.get(i.get("sector") or "", i.get("sector")))
    climbers = sorted([i for i in items if (i.get("rank_change") or 0) > 0], key=lambda i: -i["rank_change"])[:3]
    fallers = sorted([i for i in items if (i.get("rank_change") or 0) < 0], key=lambda i: i["rank_change"])[:3]

    best, worst = ranked[0], ranked[-1]
    lead = best if abs(best[1]) >= abs(worst[1]) else worst
    if ups >= len(rows) * 0.75:
        hook = f"세계 100대 기업 {ups}곳 상승, 시총 {money(abs(delta))} 불어나"
    elif downs >= len(rows) * 0.75:
        hook = f"세계 100대 기업 {downs}곳 하락, 시총 {money(abs(delta))} 증발"
    elif abs(lead[1]) >= 5:
        hook = f"{ko_name(lead[0])} {pct(lead[1])} {_verb(lead[1])}, 세계 시총 {lead[0]['rank']}위"
    else:
        hook = f"{ko_name(best[0])} {pct(best[1])} vs {ko_name(worst[0])} {pct(worst[1])}"
    if key != "d1":
        hook = f"{when} {hook}"

    summary = [
        f"세계 시가총액 상위 100개 기업의 시총 합계는 {money(total)}입니다.",
        f"{span} 기준 {ups}곳 상승, {downs}곳 하락했고 시총가중 평균 등락률은 {pct(weighted)}입니다.",
        f"100대 기업 시가총액은 {span} 동안 약 {money(abs(delta))} {'늘었습니다' if delta >= 0 else '줄었습니다'}.",
    ]
    gap = leader["market_cap_usd"] - second["market_cap_usd"]
    summary.append(f"1위는 {ko_name(leader)}({money(leader['market_cap_usd'])})로 2위 {ko_name(second)}보다 {money(gap)} 앞섭니다.")

    tags = []
    for i, _ in (gainers[:1] + losers[:1]):
        t = "#" + "".join(ch for ch in ko_name(i) if ch.isalnum())
        if len(t) > 1 and t not in tags:
            tags.append(t)
    return {"key": key, "when": when, "span": span, "hook": hook, "summary": summary,
            "total": total, "weighted": weighted, "delta": delta, "ups": ups, "downs": downs, "count": len(rows),
            "gainers": gainers, "losers": losers, "leader": leader, "second": second,
            "countries": countries, "sectors": sectors, "climbers": climbers, "fallers": fallers, "tags": tags[:2]}


def headline(day, edition=EDITION):
    return f"{day:%m/%d} 17:00 글로벌 시총 TOP100"


def link(service, day):
    params = urlencode({"utm_source": "x" if service == "twitter" else service,
                        "utm_medium": "social", "utm_campaign": f"{EDITION}-{day:%Y%m%d}"})
    return f"{SITE}{PAGE}?{params}"


def _line(item, move, arrow=True):
    mark = ("▲" if move > 0 else "▼" if move < 0 else "■") + " " if arrow else ""
    return f"{mark}{ko_name(item)} {pct(move)}"


def captions(day, a, fits):
    first = headline(day)
    tags = " ".join([*BASE_TAGS, *a["tags"]])
    out = {}
    stat = f"합계 {money(a['total'])} · 평균 {pct(a['weighted'])} · 상승 {a['ups']} 하락 {a['downs']}"

    ups = [_line(i, m) for i, m in a["gainers"]]
    downs = [_line(i, m) for i, m in a["losers"]]
    for n in (3, 2, 1):
        for tag_count in (len(BASE_TAGS) + len(a["tags"]), 3, 2):
            all_tags = [*BASE_TAGS[:2], *a["tags"], *BASE_TAGS[2:]][:tag_count]
            text = (f"{first}\n{a['hook']}\n상승 " + " ".join(u.split(' ', 1)[1] for u in ups[:n])
                    + "\n하락 " + " ".join(d.split(' ', 1)[1] for d in downs[:n])
                    + f"\n세계 시총 순위 {link('twitter', day)}\n" + " ".join(all_tags))
            if fits("twitter", text):
                out["twitter"] = text
                break
        if "twitter" in out:
            break

    full = " ".join(a["summary"])
    for body, n in ((full, 5), (full, 3), (" ".join(a["summary"][:2]), 3)):
        text = (f"{first}\n{a['hook']}\n\n{body}\n\n{a['when']} 많이 오른 기업\n" + "\n".join(ups[:n])
                + f"\n\n{a['when']} 많이 내린 기업\n" + "\n".join(downs[:n])
                + f"\n\n세계 시총 TOP100 실시간 보기 {link('threads', day)}\n{tags}")
        if fits("threads", text):
            out["threads"] = text
            break

    for text in (
        f"{first}\n{a['hook']}\n{stat}\n상승 " + " ".join(u.split(' ', 1)[1] for u in ups[:2])
        + "\n하락 " + " ".join(d.split(' ', 1)[1] for d in downs[:2]) + f"\n{link('bluesky', day)}\n{' '.join(BASE_TAGS[:2])}",
        f"{first}\n{a['hook']}\n{stat}\n{link('bluesky', day)}\n{' '.join(BASE_TAGS[:2])}",
        f"{first}\n{a['hook']}\n{link('bluesky', day)}",
    ):
        if fits("bluesky", text):
            out["bluesky"] = text
            break
    missing = {"twitter", "threads", "bluesky"} - out.keys()
    if missing:
        raise RuntimeError("Global market-cap captions do not fit: " + ", ".join(sorted(missing)))
    return out


# ---------------------------------------------------------------- card

W, H = 1600, 900


def render(day, a):
    CYAN, BG = world.CYAN, world.BG
    font, fit, mix, tone = world._font, world._fit, world._mix, world._tone
    canvas = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(canvas)
    lead = tone(a["weighted"], True)
    for r in range(520, 0, -20):
        draw.ellipse((W - 380 - r, -260 - r // 2, W - 380 + r, -260 + r), fill=mix(BG, lead, 0.16 * (1 - r / 520)))
    for x in range(0, W, 40):
        draw.line((x, 0, x, H), fill=(13, 19, 34))
    for y in range(0, H, 40):
        draw.line((0, y, W, y), fill=(13, 19, 34))

    label = "GLOBAL MARKET CAP TOP 100" + ("" if a["key"] == "d1" else f"  ·  {a['span']}")
    draw.text((48, 34), label, font=font(26), fill=CYAN)
    draw.text((W - 48, 34), f"{day:%Y.%m.%d}({WEEKDAYS[day.weekday()]}) 17:00 KST", font=font(28),
              fill=(220, 230, 255), anchor="ra")
    draw.text((48, 78), a["hook"], font=fit(draw, a["hook"], 60, W - 96), fill=mix(lead, (255, 255, 255), 0.15))
    sub = (f"100대 기업 합계 {money(a['total'])}  ·  시총가중 {pct(a['weighted'])}  ·  "
           f"상승 {a['ups']}  하락 {a['downs']}  ·  시총 {'+' if a['delta'] >= 0 else '-'}{money(abs(a['delta']))}")
    draw.text((50, 158), sub, font=fit(draw, sub, 28, W - 100, bold=False), fill=(170, 182, 212))

    top, left, gap = 214, 40, 28
    cw = (W - 2 * left - gap) // 2
    # The whole card is painted the American way (green rise, red fall), like the
    # /global-top100 page, whatever the listing (owner, 12-11).
    for col, (title, rows) in enumerate(((f"{a['when']} 많이 오른 기업", a["gainers"]),
                                         (f"{a['when']} 많이 내린 기업", a["losers"]))):
        x = left + col * (cw + gap)
        color = tone(1 if col == 0 else -1, True)
        draw.text((x + 4, top), title, font=font(32), fill=mix(color, (255, 255, 255), 0.2))
        rh = 100
        for n, (item, move) in enumerate(rows):
            color = tone(move, True)
            y = top + 52 + n * (rh + 8)
            draw.rounded_rectangle((x, y, x + cw, y + rh), radius=16,
                                   fill=mix((14, 19, 34), color, 0.10 + 0.25 * (1 - n / 5)),
                                   outline=mix(color, (255, 255, 255), 0.1), width=2)
            draw.text((x + 22, y + 14), f"{item['rank']}위", font=font(26), fill=(200, 210, 235))
            name = ko_name(item)
            draw.text((x + 124, y + 8), name, font=fit(draw, name, 36, cw - 414), fill=(244, 247, 255))
            meta = f"{ko_country(item)} · {item.get('symbol', '')} · 시총 {money(item['market_cap_usd'])}"
            draw.text((x + 124, y + 58), meta, font=fit(draw, meta, 22, cw - 414, bold=False), fill=(150, 164, 196))
            txt = ("▲ " if move > 0 else "▼ ") + pct(move)
            draw.text((x + cw - 22, y + rh / 2), txt, font=font(46), fill=mix(color, (255, 255, 255), 0.18), anchor="rm")
        if not rows:
            draw.text((x + 4, top + 80), "해당 종목 없음", font=font(28, bold=False), fill=(150, 164, 196))

    draw.text((48, H - 44), "세계 시가총액 TOP100 실시간 ▶ kospimap.com/global-top100", font=font(28), fill=CYAN)
    basis = ("미국 기업은 전날 밤 종가, 아시아 기업은 오늘 종가 기준" if a["key"] == "d1"
             else f"최근 {a['span']} 등락률 · 게시 시점 시세")
    draw.text((W - 48, H - 40), basis, font=font(20, bold=False), fill=(120, 132, 160), anchor="ra")
    return _png(canvas)


def _png(image):
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    if out.tell() > 975_000:
        out = io.BytesIO()
        image.quantize(colors=256, dither=Image.Dither.NONE).save(out, "PNG", optimize=True)
    if out.tell() > 975_000:
        raise RuntimeError("Global market-cap image exceeds the image size budget")
    return out.getvalue()


def screenshot():
    """The live /global-top100 front panel: leader, breadth bar, best/worst, country and sector strips."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            page = browser.new_page(user_agent="KOSPIMAP-SocialPublisher/1", viewport={"width": 1440, "height": 1400}, device_scale_factor=2,
                                    locale="ko-KR", timezone_id="Asia/Seoul", reduced_motion="reduce",
                                    color_scheme="dark")
            # Automated views must never request real ads: AdSense counts them as invalid traffic.
            page.route("**://pagead2.googlesyndication.com/**", lambda route: route.abort())
            # The site picks English for non-Korean IPs (GitHub runners are in the US) unless a
            # language was chosen before; choose Korean the way the toggle would.
            page.add_init_script(f"try {{ localStorage.setItem({json.dumps(LANG_KEY)}, 'ko') }} catch (e) {{}}")
            page.goto(f"{SITE}{PAGE}", wait_until="domcontentloaded", timeout=90000)
            panel = page.locator("section.gc-front")
            panel.locator(".gc-head").wait_for(timeout=90000)
            page.wait_for_timeout(2500)
            page.evaluate("""() => { for (const el of document.querySelectorAll('body *')) {
              const pos = getComputedStyle(el).position;
              if ((pos === 'fixed' || pos === 'sticky') && !el.closest('section.gc-front')) el.style.visibility = 'hidden'; } }""")
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(800)
            png = panel.screenshot()
        finally:
            browser.close()
    with Image.open(io.BytesIO(png)) as image:
        image.load()
        if image.width < 900 or image.height < 400:
            raise RuntimeError("Global market-cap screenshot is unexpectedly small")
        return _png(image.convert("RGB"))


def alt_text(day, a):
    return (f"{day:%m/%d} 세계 시가총액 상위 100대 기업 {a['span']} 등락: 상승 "
            + ", ".join(f"{ko_name(i)} {pct(m)}" for i, m in a["gainers"]) + " / 하락 "
            + ", ".join(f"{ko_name(i)} {pct(m)}" for i, m in a["losers"]))


def make(day, fits):
    items, _ = fetch()
    a = analyze(items, day)
    texts = captions(day, a, fits)
    media = [(f"global-mcap-{day:%Y%m%d}.png", render(day, a), alt_text(day, a), None)]
    try:
        media.append((f"global-mcap-page-{day:%Y%m%d}.png", screenshot(),
                      f"{day:%m/%d} KOSPIMAP 세계 시가총액 TOP100 화면: 1위 기업, 상승·하락 비율, 국가·업종별 시가총액", None))
    except Exception as error:  # The card alone still carries the post.
        print(f"::warning::global market-cap screenshot skipped ({type(error).__name__})")
    return texts, media
