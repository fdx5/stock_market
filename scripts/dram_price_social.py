"""Daily DRAM spot-price post (09:00 KST, every day) for X, Threads and Bluesky.

Reads the site's own daily record (/api/market/dram-price/history, TrendForce spot prices) and builds:
  * a 1600x900 card (day-by-day chart of the two benchmark chips, previous / latest price of all items),
  * a screenshot of the live /dram-price page (full-period chart and table),
  * three captions sized for each network.
Delivery, receipts and image hosting live in social_publish.py.

TrendForce prints around 19:10 KST on working days, so at 09:00 the newest print is the evening
before. Every price is therefore labelled with its own print date, never "today". When nothing new
was printed since the last post (Sunday, Monday, holidays) the comparison widens to one week, then
one month, so the post is not a copy of the day before.
"""

import datetime as dt
from decimal import ROUND_HALF_UP, Decimal
import io
import re
from urllib.parse import urlencode

from PIL import Image, ImageDraw

try:
    import world_indices_social as world
except ModuleNotFoundError:  # Imported as scripts.dram_price_social by the test suite.
    from scripts import world_indices_social as world

SITE = "https://kospimap.com"
EDITION = "dram_price"
EDITIONS = {EDITION: "0900"}
PAGE = "/dram-price"
API = f"{SITE}/api/market/dram-price/history?days=400"
BASE_TAGS = ("#D램", "#반도체", "#삼성전자", "#SK하이닉스", "#DDR5")
WEEKDAYS = "월화수목금토일"
MAX_AGE_DAYS = 12  # the longest Taiwanese holiday; older than this means the batch is broken
CHART_PRINTS = 20
SPANS = {"d1": "직전 발표", "w1": "1주", "m1": "1개월"}


def short_name(name):
    """'DDR5 16Gb (2Gx8) 4800/5600' -> 'DDR5 16Gb'; the cheaper eTT grade keeps its mark."""
    m = re.match(r"(DDR\d\w*)\s+(\d+Gb)", name)
    base = f"{m.group(1)} {m.group(2)}" if m else name
    return f"{base} eTT" if "eTT" in name else base


def usd(v):
    # Half up: the page shows $69.625, which plain formatting would cut to $69.62.
    return f"${Decimal(str(v)).quantize(Decimal('0.01'), ROUND_HALF_UP):,}"


def pct(v):
    return f"{v:+.2f}%" if abs(v) >= 0.005 else "0.00%"


def _change(now, then):
    return (now / then - 1) * 100


def _at_or_before(points, day):
    """The last print on or before `day`, or None when the record starts later."""
    return next((p for p in reversed(points) if p["date"] <= day), None)


def fetch():
    return world._get_json(API)


def analyze(data, day):
    dates = sorted(dt.date.fromisoformat(d) for d in data.get("dates") or [])
    # Only prints that existed when the post is due: a same-evening print belongs to tomorrow's post.
    dates = [d for d in dates if d < day]
    if len(dates) < 2:
        raise RuntimeError("DRAM price history is too short")
    latest, previous = dates[-1], dates[-2]
    age = (day - latest).days
    if age > MAX_AGE_DAYS:
        raise RuntimeError(f"DRAM prices are stale (latest print {latest})")
    mode = "d1" if age <= 1 else "w1" if age == 2 else "m1"
    rows = []
    for item in data["items"]:
        points = [{"date": dt.date.fromisoformat(p["price_date"]), "price": float(p["price"])}
                  for p in item["points"] if p.get("price")]
        points = [p for p in points if p["date"] <= latest]
        if len(points) < 2 or points[-1]["date"] != latest or points[-2]["date"] != previous:
            continue  # an item TrendForce added or dropped cannot be compared day to day
        now = points[-1]["price"]
        week = _at_or_before(points, latest - dt.timedelta(days=7))
        month = _at_or_before(points, latest - dt.timedelta(days=30))
        streak, sign = 0, 0
        for a, b in zip(reversed(points[:-1]), reversed(points)):
            s = (b["price"] > a["price"]) - (b["price"] < a["price"])
            if not s or (sign and s != sign):
                break
            sign, streak = s, streak + 1
        rows.append({"name": short_name(item["item_name"]), "points": points, "now": now,
                     "prev": points[-2]["price"], "d1": _change(now, points[-2]["price"]),
                     "w1": week and _change(now, week["price"]), "m1": month and _change(now, month["price"]),
                     "w1_base": week, "m1_base": month, "streak": streak * sign})
    if len(rows) < 3:
        raise RuntimeError("Too few DRAM items have both the latest and the previous print")
    if mode != "d1" and any(r[mode] is None for r in rows):
        mode = "d1"
    for r in rows:
        r["move"] = r[mode]
        r["base"] = r["prev"] if mode == "d1" else r[f"{mode}_base"]["price"]
    base_date = previous if mode == "d1" else rows[0][f"{mode}_base"]["date"]
    # Benchmarks first (DDR5 leads the post); the eTT grades and DDR3 follow.
    ordered = sorted(rows, key=lambda r: ("eTT" in r["name"], r["name"].startswith("DDR3")))
    lead = ordered[0]
    ups = sum(r["move"] >= 0.005 for r in rows)
    downs = sum(r["move"] <= -0.005 for r in rows)
    flat = len(rows) - ups - downs
    if mode == "d1" and abs(lead["streak"]) >= 3:
        state = f"{lead['name']} {abs(lead['streak'])}거래일 연속 {'상승' if lead['streak'] > 0 else '하락'}"
    elif abs(lead["move"]) < 0.005:
        state = f"{lead['name']} 보합"
    else:
        state = f"{lead['name']} {'상승' if lead['move'] > 0 else '하락'}"
    counts = " ".join(f"{n}개 {label}" for label, n in (("상승", ups), ("하락", downs), ("보합", flat)) if n)
    return {"mode": mode, "latest": latest, "previous": previous, "base_date": base_date, "rows": rows,
            "ordered": ordered, "lead": lead, "ups": ups, "downs": downs, "flat": flat,
            "hook": f"{state} · 품목 {counts}"}


def headline(day, edition=EDITION):
    return f"{day:%m/%d} 09:00 D램 현물가격"


def link(service, day):
    params = urlencode({"utm_source": "x" if service == "twitter" else service,
                        "utm_medium": "social", "utm_campaign": f"{EDITION}-{day:%Y%m%d}"})
    return f"{SITE}{PAGE}?{params}"


def basis(a):
    """Which two prints are compared. social_learning reads the '1주' / '1개월' from this line."""
    if a["mode"] == "d1":
        return f"당일 {a['latest']:%m/%d} vs 전 거래일 {a['base_date']:%m/%d}"
    return f"최신 {a['latest']:%m/%d} 가격, {SPANS[a['mode']]} 전 {a['base_date']:%m/%d} 대비"


def _line(r):
    if abs(r["move"]) < 0.005:
        return f"{r['name']} 보합 ({usd(r['now'])})"
    return f"{r['name']} {r['move']:+.2f}% ({usd(r['base'])}→{usd(r['now'])})"


def _trend(a):
    r = a["lead"]
    parts = [f"{label} {pct(r[key])}" for key, label in (("w1", "1주"), ("m1", "1개월"))
             if r[key] is not None and key != a["mode"]]
    return f"흐름: {r['name']} " + ", ".join(parts) if parts else ""


def captions(day, a, fits):
    first = headline(day)
    lines = [_line(r) for r in a["ordered"]]
    trend = _trend(a)
    out = {}

    def pick(service, variants):
        for text in variants:
            if fits(service, text):
                out[service] = text
                return
        raise RuntimeError(f"DRAM price caption does not fit: {service}")

    def compact(service, n, tags):
        return (f"{first}\n{a['hook']}\n{basis(a)}\n" + "\n".join(lines[:n])
                + f"\n날짜별 차트 {link(service, day)}\n" + " ".join(BASE_TAGS[:tags]))

    # Two chips, not every one that fits: social_learning adds a hook line on top, and the
    # card carries the full table.
    pick("twitter", (compact("twitter", n, t) for n in (2, 1) for t in (2, 1)))
    pick("bluesky", (compact("bluesky", n, t) for n in (2, 1) for t in (2, 1)))
    pick("threads", (f"{first}\n{a['hook']}\n{basis(a)}\n\n" + "\n".join(lines[:n])
                     + (f"\n\n{trend}" if trend and with_trend else "")
                     + f"\n자료: TrendForce 현물 평균가(달러)\n\n날짜별 차트 보기 {link('threads', day)}\n{' '.join(BASE_TAGS)}"
                     for n, with_trend in ((len(lines), True), (len(lines), False), (4, True), (3, False))))
    return out


# ---------------------------------------------------------------- card

W, H = 1600, 900
TEXT, MUTED, GRID = (236, 241, 255), (150, 164, 196), (28, 36, 58)
SERIES = ((0, 234, 255), (255, 196, 84))  # DDR5 / DDR4 benchmark lines


def _chart(draw, box, r, color):
    """One item's last CHART_PRINTS daily prints: every print is a dot, dated along the axis."""
    font, mix = world._font, world._mix
    x0, y0, x1, y1 = box
    points = r["points"][-CHART_PRINTS:]
    draw.rounded_rectangle(box, radius=18, fill=(12, 17, 31), outline=(34, 44, 72), width=2)
    draw.text((x0 + 24, y0 + 16), r["name"], font=font(30), fill=mix(color, (255, 255, 255), 0.2))
    label_w = draw.textlength(r["name"], font=font(30))
    draw.text((x0 + 40 + label_w, y0 + 24), f"최근 {len(points)}회 발표", font=font(20, bold=False), fill=MUTED)
    now = f"{usd(r['now'])}  {pct(r['d1'])}"
    draw.text((x1 - 24, y0 + 14), now, font=font(32), anchor="ra",
              fill=mix(world._tone(round(r["d1"], 2)), (255, 255, 255), 0.25))
    left, right, top, bottom = x0 + 88, x1 - 40, y0 + 84, y1 - 46
    low, high = min(p["price"] for p in points), max(p["price"] for p in points)
    pad = max((high - low) * 0.12, high * 0.004)
    low, high = low - pad, high + pad
    xs = [left + (right - left) * i / max(len(points) - 1, 1) for i in range(len(points))]
    ys = [bottom - (bottom - top) * (p["price"] - low) / (high - low) for p in points]
    for i in range(4):
        y = bottom - (bottom - top) * i / 3
        draw.line((left, y, right, y), fill=GRID, width=1)
        draw.text((left - 12, y), usd(low + (high - low) * i / 3), font=font(17, bold=False), fill=MUTED, anchor="rm")
    draw.polygon([(left, bottom), *zip(xs, ys), (right, bottom)], fill=mix((12, 17, 31), color, 0.14))
    draw.line(list(zip(xs, ys)), fill=color, width=5, joint="curve")
    for i, (x, y, p) in enumerate(zip(xs, ys, points)):
        last = i == len(points) - 1
        radius = 9 if last else 4
        draw.ellipse((x - radius, y - radius, x + radius, y + radius),
                     fill=(255, 255, 255) if last else color, outline=color, width=3)
        if (len(points) - 1 - i) % 3 == 0:  # counted back from the newest so it is always dated
            draw.text((x, bottom + 14), f"{p['date']:%m/%d}", font=font(18, bold=last),
                      fill=TEXT if last else MUTED, anchor="ma")


def render(day, a):
    font, fit, mix, tone = world._font, world._fit, world._mix, world._tone
    canvas = Image.new("RGB", (W, H), world.BG)
    draw = ImageDraw.Draw(canvas)
    lead_color = tone(round(a["lead"]["move"], 2))
    for r in range(520, 0, -20):
        draw.ellipse((W - 380 - r, -260 - r // 2, W - 380 + r, -260 + r),
                     fill=mix(world.BG, lead_color, 0.16 * (1 - r / 520)))
    draw.text((48, 32), "DRAM SPOT PRICE  ·  D램 현물가격", font=font(26), fill=world.CYAN)
    draw.text((W - 48, 32), f"{day:%Y.%m.%d}({WEEKDAYS[day.weekday()]}) 09:00 KST", font=font(26),
              fill=(220, 230, 255), anchor="ra")
    draw.text((48, 74), a["hook"], font=fit(draw, a["hook"], 56, W - 96), fill=mix(lead_color, (255, 255, 255), 0.35))
    sub = basis(a) + "  ·  달러, 현물 평균가"
    draw.text((50, 150), sub, font=font(26, bold=False), fill=(170, 182, 212))

    benchmarks = [a["lead"], next((r for r in a["ordered"][1:] if r["name"][:4] != a["lead"]["name"][:4]), a["ordered"][1])]
    for i, (r, color) in enumerate(zip(benchmarks, SERIES)):
        y = 204 + i * 318
        _chart(draw, (40, y, 800, y + 302), r, color)

    # Table: the two compared prints side by side, then the wider moves.
    x0, x1, top = 824, W - 40, 204
    draw.rounded_rectangle((x0, top, x1, top + 620), radius=18, fill=(12, 17, 31), outline=(34, 44, 72), width=2)
    other = [k for k in ("d1", "w1", "m1") if k != a["mode"]]
    if a["mode"] == "d1":
        heads = [f"{a['base_date']:%m/%d}", f"{a['latest']:%m/%d}", "등락", "1주", "1개월"]
    else:
        heads = [f"{a['base_date']:%m/%d}", f"{a['latest']:%m/%d}", SPANS[a["mode"]],
                 *("직전" if k == "d1" else SPANS[k] for k in other)]
    cols = [x0 + 298, x0 + 406, x0 + 520, x0 + 618, x1 - 18]
    draw.text((x0 + 22, top + 22), "품목", font=font(22), fill=MUTED)
    for i, (x, text) in enumerate(zip(cols, heads)):
        draw.text((x, top + 22), text, font=font(22), fill=TEXT if i == 1 else MUTED, anchor="ra")
    rh = (620 - 66) / len(a["ordered"])
    for n, r in enumerate(a["ordered"]):
        y = top + 62 + n * rh
        mid = y + rh / 2
        draw.line((x0 + 16, y, x1 - 16, y), fill=GRID, width=1)
        draw.text((x0 + 22, mid), r["name"], font=fit(draw, r["name"], 25, 182), fill=TEXT, anchor="lm")
        draw.text((cols[0], mid), usd(r["base"]), font=font(23, bold=False), fill=MUTED, anchor="rm")
        draw.text((cols[1], mid), usd(r["now"]), font=font(26), fill=(255, 255, 255), anchor="rm")
        for x, value, size in ((cols[2], r["move"], 25), (cols[3], r[other[0]], 21), (cols[4], r[other[1]], 21)):
            if value is None:
                draw.text((x, mid), "-", font=font(size), fill=MUTED, anchor="rm")
                continue
            draw.text((x, mid), pct(value), font=font(size), anchor="rm",
                      fill=mix(tone(round(value, 2)), (255, 255, 255), 0.25))

    draw.text((48, H - 46), "날짜별 전체 차트 ▶ kospimap.com/dram-price", font=font(26), fill=world.CYAN)
    draw.text((W - 48, H - 42), "자료: TrendForce · eTT는 검사를 줄인 저가 등급", font=font(20, bold=False),
              fill=(130, 142, 170), anchor="ra")
    return _png(canvas)


def _png(image):
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    if out.tell() > 975_000:
        out = io.BytesIO()
        image.quantize(colors=256, dither=Image.Dither.NONE).save(out, "PNG", optimize=True)
    if out.tell() > 975_000:
        raise RuntimeError("DRAM price image exceeds the image size budget")
    return out.getvalue()


def screenshot():
    """The live /dram-price page: the dated chart of every item and the table under it."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--mute-audio"])
        try:
            page = browser.new_page(user_agent="KOSPIMAP-SocialPublisher/1", viewport={"width": 1280, "height": 1400}, device_scale_factor=2,
                                    locale="ko-KR", timezone_id="Asia/Seoul", reduced_motion="reduce",
                                    color_scheme="dark")
            # Automated views must never request real ads: AdSense counts them as invalid traffic.
            page.route("**://pagead2.googlesyndication.com/**", lambda route: route.abort())
            # GitHub runners are in the US: pick Korean the way the toggle would.
            page.add_init_script("try { localStorage.setItem('site_lang', 'ko');"
                                 " localStorage.setItem('kospimap.bgm.enabled.v1', 'off') } catch (e) {}")
            page.goto(f"{SITE}{PAGE}", wait_until="domcontentloaded", timeout=90000)
            page.locator(".dram-hist-chart canvas").first.wait_for(timeout=90000)
            page.locator(".dram-hist-table tbody tr").first.wait_for(timeout=30000)
            page.wait_for_timeout(2500)
            page.evaluate("""() => { for (const el of document.querySelectorAll('body *')) {
              const pos = getComputedStyle(el).position;
              if ((pos === 'fixed' || pos === 'sticky') && !el.querySelector('.dram-hist-card')) el.style.visibility = 'hidden'; } }""")
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(600)
            png = page.locator(".main-col:has(.dram-hist-chart)").screenshot()
        finally:
            browser.close()
    with Image.open(io.BytesIO(png)) as image:
        image.load()
        if image.width < 1200 or image.height < 1200:
            raise RuntimeError("DRAM price screenshot is unexpectedly small")
        return _png(_titled(image.convert("RGB")))


def _titled(image):
    """The page crop has no site name or title of its own; put both on top."""
    band, pad = 128, 24
    out = Image.new("RGB", (image.width + 2 * pad, image.height + band + pad), world.BG)
    out.paste(image, (pad, band))
    draw = ImageDraw.Draw(out)
    draw.text((pad + 12, band / 2), "D램 현물가격 날짜별 차트", font=world._font(50), fill=TEXT, anchor="lm")
    draw.text((out.width - pad - 12, band / 2), "kospimap.com/dram-price", font=world._font(36),
              fill=world.CYAN, anchor="rm")
    return out


def alt_text(a):
    return (f"D램 현물가격 {basis(a)}: "
            + ", ".join(f"{r['name']} {usd(r['now'])} ({pct(r['move'])})" for r in a["ordered"]))


def make(day, fits):
    a = analyze(fetch(), day)
    texts = captions(day, a, fits)
    media = [(f"dram-price-{day:%Y%m%d}.png", render(day, a), alt_text(a), None)]
    try:
        media.append((f"dram-price-page-{day:%Y%m%d}.png", screenshot(),
                      "KOSPIMAP D램 현물가격 화면: 7개 품목의 날짜별 가격 차트와 기간 요약 표", None))
    except Exception as error:  # The card alone still carries the post.
        print(f"::warning::DRAM price screenshot skipped ({type(error).__name__})")
    return texts, media
