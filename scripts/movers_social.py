"""급등·급락 이유 posts (09:30 / 12:40 / 16:15 KST trading days) for X, Threads and Bluesky.

Each post carries a screenshot of the edition's page (the ?shot=1 card) and links
back with utm_campaign=<edition>-<YYYYMMDD>, so the site can count each post's visits
and the next edition's writer can learn which openings and hashtags worked.
"""

import datetime as dt
import io
import json
import re
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from PIL import Image

SITE = "https://kospimap.com"
EDITIONS = {"movers_open": "0920", "movers_noon": "1230", "movers_close": "1600",
            "us_movers_night": "1350", "us_movers_pre": "2100", "us_movers_open": "0040", "us_movers_close": "0640"}
POST_AT = {"movers_open": (9, 30), "movers_noon": (12, 40), "movers_close": (16, 15),
           "us_movers_night": (14, 0), "us_movers_pre": (21, 10), "us_movers_open": (0, 50), "us_movers_close": (6, 50)}
NAMES = {"movers_open": "장 초반", "movers_noon": "점심", "movers_close": "장 마감",
         "us_movers_night": "야간거래", "us_movers_pre": "프리마켓", "us_movers_open": "개장 직후", "us_movers_close": "마감"}
BASE_TAGS_BY = {"kr": ("#급등주", "#특징주", "#주식"), "us": ("#미국주식", "#나스닥", "#해외주식")}


def market(edition):
    return "us" if edition.startswith("us_") else "kr"


def base(edition):
    return "/movers/us" if market(edition) == "us" else "/movers"


def headline(day, edition):
    return f"{day:%m/%d} {'나스닥100 ' if market(edition) == 'us' else ''}{NAMES[edition]} 급등·급락 이유"


def link(service, day, edition):
    slot = EDITIONS[edition]
    params = urlencode({"utm_source": "x" if service == "twitter" else service, "utm_medium": "social",
                        "utm_campaign": f"{edition}-{day:%Y%m%d}"})
    return f"{SITE}{base(edition)}/{day}/{slot}?{params}"


def _edition(day, edition):
    slot = EDITIONS[edition]
    req = Request(f"{SITE}/api{base(edition)}/{day}/{slot}", headers={"User-Agent": "KOSPIMAP-SocialPublisher/1"})
    try:
        with urlopen(req, timeout=30) as response:
            return json.loads(response.read())
    except HTTPError as error:
        if error.code == 404:
            raise RuntimeError("Today's movers edition is not published yet") from None
        raise


def screenshot(day, edition):
    from playwright.sync_api import sync_playwright

    url = f"{SITE}{base(edition)}/{day}/{EDITIONS[edition]}?shot=1"
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(user_agent="KOSPIMAP-SocialPublisher/1", viewport={"width": 640, "height": 2200}, device_scale_factor=2,
                                locale="ko-KR", timezone_id="Asia/Seoul", reduced_motion="reduce")
        # Automated views must never request real ads: AdSense counts them as invalid traffic.
        page.route("**://pagead2.googlesyndication.com/**", lambda route: route.abort())
        # GitHub runners are in the US: the site would pick English for that IP.
        page.add_init_script("try { localStorage.setItem('site_lang', 'ko') } catch (e) {}")
        page.goto(url, wait_until="networkidle", timeout=90000)
        page.locator("#mv-capture .mv-board").wait_for(timeout=60000)
        # Site chrome pinned to the viewport (tab bar, players) is not part of the card.
        page.evaluate("""() => { for (const el of document.querySelectorAll('body *')) {
          if (getComputedStyle(el).position === 'fixed' && !el.closest('#mv-capture')) el.style.display = 'none'; } }""")
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(1200)
        # Never post a card cut on the right: if anything still overflows, widen the viewport to fit it.
        wide = page.evaluate("Math.max(document.documentElement.scrollWidth, document.querySelector('#mv-capture').scrollWidth + 36)")
        if wide > 640:
            page.set_viewport_size({"width": int(wide) + 8, "height": 2200})
            page.wait_for_timeout(800)
        png = page.locator("#mv-capture").screenshot()
        browser.close()
    with Image.open(io.BytesIO(png)) as image:
        image.load()
        if image.width < 1000 or image.height < 1000:
            raise RuntimeError("Movers screenshot is unexpectedly small")
        out = io.BytesIO()
        image.convert("RGB").save(out, "PNG", optimize=True)
        if out.tell() > 975_000:
            out = io.BytesIO()
            image.convert("RGB").quantize(colors=256, dither=Image.Dither.NONE).save(out, "PNG", optimize=True)
        if out.tell() > 975_000:
            raise RuntimeError("Movers screenshot exceeds the image size budget")
        return out.getvalue()


def _pct(v):
    return f"{v:+.2f}%"


def _tag(value):
    word = re.sub(r"[^0-9A-Za-z가-힣]", "", str(value or ""))
    return f"#{word}" if 2 <= len(word) <= 20 and any(c.isalpha() for c in word) else ""


def stock_link(service, day, edition, stock):
    """The lead stock's own page (it carries the reason and every past move); the list when it has none."""
    if not re.fullmatch(r"\d{6}" if market(edition) == "kr" else r"[A-Z][A-Z.]{0,9}", stock["code"]):
        return link(service, day, edition)
    return link(service, day, edition).replace(f"{base(edition)}/{day}/{EDITIONS[edition]}", f"/stock/{stock['code'].replace('.', '-')}")


NO_NEWS = re.compile(r"뉴스 없이|공시 없이|확인되지 않|직접 관련이 없|설명하는 공시")
NUMBERS = re.compile(r"거래대금|시가총액|거래일 수익률|ret_20d|확인이? ?(?:할 )?필요|유의해야|주의해야|확인해야")


def cause(stock):
    """The sentences that say why: neither what the company does, nor figures, nor warnings."""
    parts = [p.strip() for p in re.split(r"(?<=다\.)\s+", " ".join(str(stock.get("reason") or "").split())) if p.strip()]
    if parts and not re.search(r"상승|하락|올랐|내렸|급등|급락|강세|약세|상한가|하한가", parts[0]):
        parts = parts[1:]
    # "이날 5.67% 상승했다." alone only repeats the first line.
    return [p for p in parts if not NUMBERS.search(p) and not re.fullmatch(r"(?:이날|오늘)?\s*[-+]?[\d.]+% ?\S+다\.", p)]


def lead_stock(stocks):
    """The most-traded of the day's biggest moves that has a stated reason."""
    ups = [s for s in stocks if s["direction"] == "up"]
    downs = [s for s in stocks if s["direction"] == "down"]
    led = downs if downs and (not ups or abs(downs[0]["change_pct"]) > abs(ups[0]["change_pct"])) else ups
    pool = [s for s in led[:6] if cause(s) and not NO_NEWS.search(str(s.get("reason")))] \
        or [s for s in stocks if cause(s) and not NO_NEWS.search(str(s.get("reason")))] or led or stocks
    return max(pool, key=lambda s: s.get("turnover_100m") or 0)


def captions(day, edition, data, fits):
    """One stock and why it moved, then the other names; the link opens that stock's page."""
    lead = lead_stock(data["stocks"])
    up = lead["direction"] == "up"
    first = f"{lead['name']} {_pct(lead['change_pct'])}, 왜 {'올랐나' if up else '내렸나'}"
    why = cause(lead) or [" ".join(str(data.get("social_hook") or data["headline"]).split())]
    others = [s for s in data["stocks"] if s["code"] != lead["code"]]
    others = sorted((s for s in others if s["direction"] == lead["direction"]), key=lambda s: -abs(s["change_pct"]))[:4] \
        + sorted((s for s in others if s["direction"] != lead["direction"]), key=lambda s: -abs(s["change_pct"]))[:2]
    BASE_TAGS = BASE_TAGS_BY[market(edition)]
    dynamic = []
    for value in [lead["name"], lead.get("theme"), *(data.get("hashtags") or []), *(t["name"] for t in data.get("themes") or [])]:
        tag = _tag(value)
        if tag and tag not in dynamic and tag not in BASE_TAGS:
            dynamic.append(tag)
    stamp = f"{day:%m/%d} {'나스닥100 ' if market(edition) == 'us' else ''}{NAMES[edition]}"

    def names(count):
        return " · ".join(f"{s['name']} {_pct(s['change_pct'])}" for s in others[:count])

    def text(service, body, count, n_tags):
        rest = f"\n\n{stamp} 함께 움직인 종목\n{names(count)}" if count and others else ""
        call = "차트와 이유 더 보기" if service != "bluesky" else "이유 더 보기"
        return (f"{first}\n{body}{rest}\n\n{call} {stock_link(service, day, edition, lead)}\n"
                + " ".join([*BASE_TAGS[:3 if service == 'threads' else 1], *dynamic[:n_tags]]))

    out = {}
    for service, plans in {
        "threads": ((3, 6, 3), (2, 6, 3), (2, 4, 3), (2, 2, 2), (1, 4, 3), (1, 2, 2), (1, 0, 2)),
        "bluesky": ((2, 2, 2), (2, 0, 2), (1, 2, 2), (1, 0, 2), (1, 0, 1)),
        "twitter": ((1, 2, 2), (1, 0, 2), (1, 0, 1)),
    }.items():
        for n_body, count, n_tags in plans:
            made = text(service, " ".join(why[:n_body]), count, n_tags)
            if fits(service, made):
                out[service] = made
                break
        else:  # A single long sentence: cut it at a word.
            words = why[0].split(" ")
            while len(words) > 4:
                words.pop()
                made = text(service, " ".join(words) + "…", 0, 1)
                if fits(service, made):
                    out[service] = made
                    break
    missing = {"twitter", "threads", "bluesky"} - out.keys()
    if missing:
        raise RuntimeError("Movers captions do not fit: " + ", ".join(sorted(missing)))
    return out


def make(day, edition, fits):
    data = _edition(day, edition)
    if not data.get("stocks"):
        raise RuntimeError("Movers edition has no stocks")
    texts = captions(day, edition, data, fits)
    png = screenshot(day, edition)
    top = ", ".join(f"{s['name']} {_pct(s['change_pct'])}" for s in data["stocks"][:5])
    alt = f"{day:%m/%d} {NAMES[edition]} 급등·급락 종목: {data['headline']}. {top}"
    return texts, [(f"movers-{EDITIONS[edition]}.png", png, alt[:900], None)]
