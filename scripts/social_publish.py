"""Prepare the KOSPIMAP editions and send them from a hosted GitHub runner."""

import base64
import datetime as dt
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import time
from unicodedata import normalize
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw, ImageFont, ImageOps

try:
    import dram_price_social as dram
    import global_mcap_social as gmcap
    import movers_social as movers
    import social_learning as learning
    import weekly_market_social as weekly
    import world_indices_social as world
except ModuleNotFoundError:  # Imported as scripts.social_publish by the test suite.
    from scripts import dram_price_social as dram
    from scripts import global_mcap_social as gmcap
    from scripts import movers_social as movers
    from scripts import social_learning as learning
    from scripts import weekly_market_social as weekly
    from scripts import world_indices_social as world


SITE = "https://kospimap.com"
KST = ZoneInfo("Asia/Seoul")
ORG = "6afa7cf43c2efb7b09f70ee5"
PROFILES = {"twitter": "fdx5555", "threads": "hidenkill", "bluesky": "fdx5.bsky.social"}
MAPS = (
    ("kospi", "/map", "코스피 히트맵"),
    ("kosdaq", "/kosdaq-map", "코스닥 시가총액 맵"),
)
# hot_noon: the 12:00 hot-issue edition on KRX trading days (12-09), posted at 12:15.
SLOTS = {"morning": "0700", "hot_noon": "1200", "evening": "2200"}
HOT_NOON_AT = dt.time(12, 15)
BUFFER = "https://api.buffer.com"
ASSETS_BRANCH = "social-post-assets"


def request(url, *, data=None, token=None, method=None):
    headers = {"User-Agent": "KOSPIMAP-SocialPublisher/1"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if data is not None:
        headers["Content-Type"] = "application/json"
    body = json.dumps(data).encode() if data is not None else None
    req = Request(url, data=body, headers=headers, method=method)
    with urlopen(req, timeout=30) as response:
        return response.read()


def read_json(url, **kwargs):
    return json.loads(request(url, **kwargs))


class BufferStop(RuntimeError):
    """Buffer refused the whole account: every further call this run would fail the same way."""


class BufferRateLimited(BufferStop):
    """Buffer answered 429. Every later run waits out the cooldown without calling Buffer."""


class BufferAuthRejected(BufferStop):
    """Buffer answered 401/403: the key in Actions secrets expired, was revoked or lacks a permission.
    Not the edition's fault, so the try it took is given back (see deliver)."""


# Buffer's Free plan allows 150 requests / 15 min, 600 / 24 h and 1,000 per channel / 30 days
# (3,000 for our three channels, about 100 a day). One edition should cost about five calls:
# one history read for all channels, one createPost per channel, one confirming read.
BUFFER_CALLS = 0
COOLDOWN_PATH = "cooldown/buffer.json"
MIN_COOLDOWN = dt.timedelta(minutes=15)
MAX_COOLDOWN = dt.timedelta(hours=24)
MAX_ATTEMPTS = 4  # Buffer-consuming tries per edition and day; later runs stop before Buffer


def buffer(query, variables=None, partial=False):
    """One Buffer GraphQL request. With `partial`, a reply that has data is returned even when some
    of its fields failed (several aliased mutations in one request), with the errors under "_errors"."""
    global BUFFER_CALLS
    if os.getenv("BUFFER_COOLDOWN_UNTIL"):
        raise BufferRateLimited(f"Buffer is cooling down until {os.environ['BUFFER_COOLDOWN_UNTIL']}")
    token = os.getenv("BUFFER_PUBLISH_API_KEY", "").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not token:
        raise RuntimeError("BUFFER_PUBLISH_API_KEY is missing from Actions secrets")
    if not token.isascii() or any(char.isspace() for char in token):
        raise RuntimeError("BUFFER_PUBLISH_API_KEY must contain the copied key rather than a command or label")
    req = Request(BUFFER, data=json.dumps({"query": query, "variables": variables or {}}).encode(),
                  headers={"User-Agent": "KOSPIMAP-SocialPublisher/1", "Authorization": f"Bearer {token}",
                           "Content-Type": "application/json"})
    BUFFER_CALLS += 1
    try:
        with urlopen(req, timeout=30) as response:
            limits = response.headers.get_all("RateLimit") or []
            reply = json.loads(response.read())
        low = [v for v in limits if (m := re.search(r"r=(\d+)", v)) and int(m.group(1)) < 30]
        if low:  # header values carry only counts and windows
            print("::warning::Buffer quota running low: " + " | ".join(low))
    except HTTPError as error:
        if error.code == 429:
            window = ""
            try:
                body = json.loads(error.read() or b"{}")
                window = (body.get("errors") or [{}])[0].get("extensions", {}).get("window", "")
            except (ValueError, AttributeError):
                pass
            retry = error.headers.get("Retry-After", "") if error.headers else ""
            limits = " | ".join(error.headers.get_all("RateLimit") or []) if error.headers else ""
            until = start_cooldown(int(retry) if retry.isdigit() else None, window)
            raise BufferRateLimited(f"Buffer rate limit ({window or 'window?'}, Retry-After {retry or '?'}s,"
                                    f" {limits or 'no RateLimit header'}); paused until {until}") from None
        if error.code == 401:
            raise BufferAuthRejected("Buffer did not recognize the personal API key in Actions secrets"
                                     " (expired or revoked: issue a new key, then update the secret)") from None
        if error.code == 403:
            raise BufferAuthRejected("Buffer API key is missing the required account or post permission") from None
        raise
    if partial and reply.get("data"):
        return dict(reply["data"], _errors=len(reply.get("errors") or []))
    if reply.get("errors") or not reply.get("data"):
        # API errors may contain user text or authenticated request information.
        raise RuntimeError("Buffer GraphQL request failed")
    return reply["data"]


def image_size(png):
    with Image.open(io.BytesIO(png)) as image:
        if image.format != "PNG":
            raise RuntimeError("Media is not PNG")
        image.load()
        return image.size


def weighted_length(text):
    # Published strings are ordinary Korean/ASCII. Overcount extended marks to
    # stay within X's limit and use its standard shortened URL length.
    return sum(
        23 if part.startswith("https://") else
        sum(1 if ord(char) <= 0x7f else 2 for char in part)
        for part in re.split(r"(https://[^\s]+)", text)
    )


def campaign_caption(text, service, edition, day=None):
    """Tags the caption's site link. With `day` the campaign is <edition>-<YYYYMMDD> like every
    other automated post (traffic_taxonomy); without it, the older undated names."""
    path = "/map" if edition == "close" else r"/hot-issues(?:/\d{4}-\d{2}-\d{2}/(?:0700|1200|2200))?"
    campaign = f"{edition}-{day:%Y%m%d}" if day else ("market_close" if edition == "close" else "hot_issues")
    params = urlencode({"utm_source": "x" if service == "twitter" else service,
                        "utm_medium": "social",
                        "utm_campaign": campaign})
    return re.sub(rf"^{re.escape(SITE)}{path}$", lambda match: f"{match.group()}?{params}", text, flags=re.MULTILINE)


# Threads turns the first hashtag of a post into its topic, and a topic that names a
# community puts the post in that community's feed. "Investing" is the largest
# stock-related community on Threads (290k members, Korean stock posts; checked
# 2026-11-26 — "주식", "주식투자", "stocks" are plain tags, not communities), so every
# Threads caption leads its hashtags with it instead of a per-post keyword.
THREADS_TOPIC = os.environ.get("THREADS_TOPIC", "Investing").strip().lstrip("#")
_HASHTAG = re.compile(r"(?<!\S)#[^\s#]+")


def threads_topic(text):
    """The caption with #THREADS_TOPIC as its first hashtag, still within Threads' length."""
    if not THREADS_TOPIC:
        return text
    tag = f"#{THREADS_TOPIC}"
    lines = text.split("\n")
    lines = [" ".join(w for w in line.split(" ") if w.lower() != tag.lower()) if tag.lower() in line.lower() else line
             for line in lines]
    first = next((i for i, line in enumerate(lines) if _HASHTAG.search(line)), None)
    if first is None:
        lines.append(tag)
    else:
        m = _HASHTAG.search(lines[first])
        lines[first] = lines[first][:m.start()] + tag + " " + lines[first][m.start():]
    out = "\n".join(lines)
    # Over the limit: drop trailing hashtags (never the topic) until it fits.
    while not caption_fits("threads", out):
        tags = list(_HASHTAG.finditer(out))
        if len(tags) <= 1:
            return text if caption_fits("threads", text) else out
        last = tags[-1]
        out = (out[:last.start()].rstrip(" ") + out[last.end():])
    return out


# Every link to the site that leaves here carries a campaign tag. Edition captions are
# tagged where they are written; this is the last check before Buffer, and the way
# hand-written promo posts (social/promo) get the same tags.
_SITE_LINK = re.compile(r"(?<![\w/@.])(?:https?://)?(?:www\.)?kospimap\.com(?:/[^\s)\]>\"'…]*)?")


def tag_links(text, service, campaign):
    """Adds utm_source/medium/campaign to every untagged kospimap.com link in `text`."""
    source = "x" if service == "twitter" else service

    def fix(match):
        raw = match.group(0)
        parts = urlsplit(raw if raw.startswith("http") else "https://" + raw)
        query = parse_qsl(parts.query, keep_blank_values=True)
        defaults = {"utm_source": source, "utm_medium": "social", "utm_campaign": campaign}
        present = {key for key, value in query if value.strip()}
        query = [(key, value) for key, value in query if key not in defaults or value.strip()]
        query += [(key, value) for key, value in defaults.items() if key not in present]
        return urlunsplit(("https", parts.netloc, parts.path or "/", urlencode(query), parts.fragment))
    return _SITE_LINK.sub(fix, text)


def untagged_links(text):
    incomplete = []
    for match in _SITE_LINK.finditer(text):
        raw = match.group(0)
        params = dict(parse_qsl(urlsplit(raw if raw.startswith("http") else "https://" + raw).query))
        if not all(params.get(key, "").strip() for key in ("utm_source", "utm_medium", "utm_campaign")):
            incomplete.append(raw)
    return incomplete


def story_hashtag(value):
    if not isinstance(value, str):
        return ""
    label = normalize("NFKC", value).strip().lstrip("#")
    if not re.fullmatch(r"[\w .-]{2,40}", label):
        return ""
    tag = "".join(char for char in label if char.isalnum())
    return f"#{tag}" if 2 <= len(tag) <= 24 and any(char.isalpha() for char in tag) else ""


def lead_hashtags(story):
    seen = {"#코스피", "#코스닥", "#증시뉴스"}
    tags = []
    keywords = story.get("social_keywords")
    if not isinstance(keywords, list):
        keywords = []

    # Older editions only have the story title, summary and affected companies.
    context = "".join(f'{story["title"]} {story.get("summary", "")}'.casefold().split())
    companies = [entry["name"] for entry in story.get("affected", [])
                 if "".join(entry["name"].casefold().split()) in context]
    for keyword in keywords + companies:
        tag = story_hashtag(keyword)
        if tag and tag.casefold() not in seen:
            tags.append(tag)
            seen.add(tag.casefold())
        if len(tags) == 2:
            break
    if tags:
        return tags
    # A broad macro story may have no named stock. Use a short phrase from its title.
    words = [word for word in re.findall(r"[^\W_]+", story["title"])
             if any(char.isalpha() for char in word)]
    for keyword in [" ".join(words[:2]), *words]:
        tag = story_hashtag(keyword)
        if tag and tag.casefold() not in seen:
            return [tag]
    return []


def caption_fits(service, text):
    # X weighs Korean as two; Bluesky allows 300 graphemes; Threads 500 characters
    # (counted here in UTF-16 units so emoji flags stay safely inside the limit).
    if service == "twitter":
        return weighted_length(text) <= 280
    if service == "bluesky":
        return len(text) <= 300
    return len(text.encode("utf-16-le")) // 2 <= 500


def news_caption_fits(text, edition, day=None):
    return (
        weighted_length(text) <= 280
        and len(campaign_caption(text, "bluesky", edition, day)) <= 300
        and len(campaign_caption(text, "threads", edition, day).encode("utf-8")) <= 500
    )


def make_news(day, edition):
    slot = SLOTS[edition]
    clock = f"{slot[:2]}:{slot[2:]}"
    payload = read_json(f"{SITE}/api/hot-issues/{day}/{slot}")
    published = dt.datetime.fromisoformat(payload["slot"]).astimezone(KST)
    if published.date() != day or published.strftime("%H%M") != slot or not payload["stories"]:
        raise RuntimeError("Today's requested news edition is not ready")
    media = f"{SITE}/hot-issues/og/{day}/{slot}.png"
    png = request(media)
    image_size(png)
    first = f"{day:%m/%d} 오늘의 핫이슈 | {clock}판"
    headline = " ".join(payload["headline"].split())
    if not headline:
        raise RuntimeError("News headline is empty")
    lead = payload["stories"][0]  # The public edition is already sorted by rank.
    hashtags = " ".join([*lead_hashtags(lead), "#코스피", "#코스닥", "#증시뉴스"])
    footer = f"\n\n전체 기사·출처 보기\n{SITE}/hot-issues/{day}/{slot}\n{hashtags}"
    text = f"{first}\n{headline}{footer}"
    while headline and not news_caption_fits(text, edition, day):
        headline = headline[:-1].rstrip()
        text = f"{first}\n{headline}…{footer}"
    lead_title = " ".join(lead["title"].split())
    if lead_title and lead_title not in headline:
        candidate = f"{text.removesuffix(footer)}\n• {lead_title}{footer}"
        if news_caption_fits(candidate, edition, day):
            text = candidate
    return text, [(f"news-{slot}.png", png, f"{day:%m/%d} {clock} 오늘의 핫이슈 요약 카드", media)]


def market_close(day):
    # 2027 CSAT: securities session delayed by one hour (2026-11-19).
    if day == dt.date(2026, 11, 19):
        return dt.datetime.combine(day, dt.time(16, 30), KST)
    return dt.datetime.combine(day, dt.time(15, 30), KST)


def close_report(day, market):
    # An archived brief can still contain its first intraday quote. Read the
    # current public index directly and check the session before calling it close.
    quote = read_json(f"{SITE}/api/investor/indices?fresh=true")[market]
    updated = dt.datetime.fromisoformat(quote["updated_at"]).astimezone(KST)
    if (quote["symbol"] != market.upper()
            or quote["market_status"] != "CLOSE" or updated.date() != day
            or updated < market_close(day)):
        raise RuntimeError(f"{market} has no verified same-day closing quote")
    level, change = float(quote["close"]), float(quote["change_pct"])
    if not (math.isfinite(level) and level > 0 and math.isfinite(change)):
        raise RuntimeError(f"{market} returned invalid closing values")
    snapshot = read_json(f"{SITE}/market-snapshot/{market}.json")
    stamp = dt.datetime.fromisoformat(snapshot["collected_at"]).astimezone(KST)
    if stamp.date() != day or stamp < market_close(day) or not snapshot["known_count"]:
        raise RuntimeError(f"{market} has no same-day post-close breadth snapshot")
    return f"{level:,.2f} ({change:+.2f}%)", {"decline": snapshot["down"]}


MAP_FEEDS = {"kospi": ("map", 500), "kosdaq": ("kosdaq-map", 200), "nasdaq100": ("nasdaq100-map", 103)}
# Overseas maps stay in English (tickers, GICS sectors); only domestic maps read in Korean (owner, 12-18).
NASDAQ_MAP = (("nasdaq100", "/nasdaq100-map", "나스닥100 히트맵"),)
KOREAN_PAGE = ("try { localStorage.setItem('site_lang', 'ko');"
               " localStorage.setItem('kospimap.bgm.enabled.v1', 'off') } catch (e) {}")
# Heatmap editions beyond the KRX close: KST post time (the first caption line finds earlier posts).
HEATMAP_EDITIONS = {"midday": "12:00", "nasdaq_close": "07:00"}


def export_maps(maps=MAPS):
    from playwright.sync_api import expect, sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        context = browser.new_context(user_agent="KOSPIMAP-SocialPublisher/1", viewport={"width": 1920, "height": 1200},
                                      device_scale_factor=2, locale="ko-KR",
                                      timezone_id="Asia/Seoul", reduced_motion="reduce")
        # Automated views must never request real ads: AdSense counts them as invalid traffic.
        context.route("**://pagead2.googlesyndication.com/**", lambda route: route.abort())
        # GitHub runners are in the US and the site picks English for non-Korean IPs: choose Korean
        # the way the language toggle would, so sector and stock names are never captured in English.
        context.add_init_script(KOREAN_PAGE)
        # First-party map PNG export draws into its own canvas. The page's ad
        # frames, pointer, and overlays are never part of that canvas.
        for market, route, title in maps:
            page = context.new_page()
            feed, limit = MAP_FEEDS[market]
            endpoint = f"/api/market/{feed}?limit={limit}"
            with page.expect_response(lambda response: endpoint in response.url, timeout=60000) as loaded:
                page.goto(SITE + route, wait_until="domcontentloaded", timeout=60000)
            full_snapshot = loaded.value.json()
            minimum = math.ceil(limit * 0.95)
            if full_snapshot["count"] < minimum:
                raise RuntimeError(f"{market} map response is incomplete: {full_snapshot['count']} of {limit}")
            # The treemap can omit a tile when its sector has too little visible area.
            # Allow that difference while guarding against the initial partial render.
            page.wait_for_function(
                "(minimum) => document.querySelectorAll('.kospi-map-tile').length >= minimum",
                arg=minimum, timeout=60000,
            )
            download = page.get_by_role("button", name=re.compile("MAP 다운로드|Download MAP", re.I))
            expect(download).to_be_enabled(timeout=45000)
            download.click()
            image = page.locator(".kospi-map-preview-image")
            image.wait_for(timeout=60000)
            encoded = image.evaluate("""async img => {
              const response = await fetch(img.src);
              const bytes = new Uint8Array(await response.arrayBuffer());
              let raw = "";
              for (let i = 0; i < bytes.length; i += 8192) {
                raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
              }
              return btoa(raw);
            }""")
            # The map page no longer prints its fetch time (3481890); the feed the
            # page drew from carries it, so read it from that response.
            stamp = full_snapshot.get("generated_at")
            if not stamp:
                raise RuntimeError(f"{market} map update timestamp missing")
            yield market, title, base64.b64decode(encoded), dt.datetime.fromisoformat(stamp)
            page.close()


def format_map(png, title, quote, day, fetched, note=None):
    font = os.getenv("SOCIAL_FONT", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
    width, height = image_size(png)
    if width < 1800 or height < 900:
        raise RuntimeError(f"{title} export is too small ({width}×{height})")
    bg = "#121116"
    canvas = Image.new("RGB", (1920, 1200), bg)
    with Image.open(io.BytesIO(png)) as raw:
        map_image = ImageOps.contain(raw.convert("RGB"), (1888, 1070), Image.Resampling.LANCZOS)
    canvas.paste(map_image, ((1920 - map_image.width) // 2, 80 + (1070 - map_image.height) // 2))
    drawing = ImageDraw.Draw(canvas)
    for position, text, size, anchor in (
        ((22, 23), title, 37, "lt"),
        ((430, 28), quote, 30, "lt"),
        ((1897, 29), f"{day}  ·  KOSPIMAP", 27, "rt"),
        ((22, 1160), note or f"지수는 정규장 종가  ·  종목 맵은 {fetched:%H:%M} KST 조회", 22, "lt"),
    ):
        drawing.text(position, text, font=ImageFont.truetype(font, size), fill="#eeeeff", anchor=anchor)
    output = io.BytesIO()
    canvas.save(output, "PNG", optimize=True)
    if output.tell() > 975_000:
        output = io.BytesIO()
        canvas.quantize(colors=256, dither=Image.Dither.NONE).save(output, "PNG", optimize=True)
    if output.tell() > 975_000:
        raise RuntimeError(f"{title} exceeds the image size budget")
    return output.getvalue()


def make_close(day, *, preview):
    quotes = {market: close_report(day, market) for market, _, _ in MAPS}
    media = []
    for market, title, png, stamp in export_maps():
        fetched = stamp.astimezone(KST)
        if fetched.date() != day or fetched < market_close(day):
            if not preview:
                raise RuntimeError(f"{market} map was not fetched after today's close")
        content = format_map(png, title, quotes[market][0], day, fetched)
        media.append((f"{market}.png", content, f"{day:%m/%d} {title}, 장 마감 후 조회", None))
    kp, kd = quotes["kospi"], quotes["kosdaq"]
    text = (f"{day:%m/%d} 국내 증시 마감\n코스피 {kp[0]} · 코스닥 {kd[0]}\n"
            f"시총 상위 표본 하락 종목은 코스피 {kp[1]['decline']}개, 코스닥 {kd[1]['decline']}개.\n\n"
            f"{SITE}/map\n#코스피 #코스닥 #장마감")
    return text, media


def heatmap_headline(day, edition):
    return f"{day:%m/%d} 국내 증시 장중 점검 | 12시" if edition == "midday" else f"{day:%m/%d} 나스닥100 마감 히트맵"


def heatmap_link(service, day, edition, path):
    params = urlencode({"utm_source": "x" if service == "twitter" else service, "utm_medium": "social",
                        "utm_campaign": f"{edition}-{day:%Y%m%d}"})
    return f"{SITE}{path}?{params}"


def _first_fit(service, variants):
    for text in variants:
        if caption_fits(service, text):
            return text
    raise RuntimeError(f"{service} heatmap caption does not fit")


def _snapshot(market, day):
    snap = read_json(f"{SITE}/market-snapshot/{market}.json")
    stamp = dt.datetime.fromisoformat(snap["collected_at"]).astimezone(KST)
    if stamp.date() != day or not snap.get("known_count"):
        raise RuntimeError(f"{market} has no same-day breadth snapshot")
    return snap


def _names(rows, count):
    return ", ".join(f"{r['name']} {r['change_pct']:+.1f}%" for r in rows[:count])


def make_midday(day, *, preview):
    """12:00 KST: KOSPI and KOSDAQ maps mid-session, with live index levels and breadth."""
    quotes = read_json(f"{SITE}/api/investor/indices?fresh=true")
    levels = {}
    for market in ("kospi", "kosdaq"):
        q = quotes[market]
        updated = dt.datetime.fromisoformat(q["updated_at"]).astimezone(KST)
        level, change = float(q["close"]), float(q["change_pct"])
        if updated.date() != day or not (math.isfinite(level) and level > 0 and math.isfinite(change)):
            raise RuntimeError(f"{market} has no same-day intraday quote")
        levels[market] = f"{level:,.2f} ({change:+.2f}%)"
    snaps = {m: _snapshot(m, day) for m in ("kospi", "kosdaq")}
    media = []
    for market, title, png, stamp in export_maps():
        fetched = stamp.astimezone(KST)
        if fetched.date() != day and not preview:
            raise RuntimeError(f"{market} map was not fetched today")
        note = f"장중 {fetched:%H:%M} KST 조회  ·  지수와 종목 등락은 조회 시점 기준"
        media.append((f"midday-{market}.png", format_map(png, f"{title} 장중", levels[market], day, fetched, note),
                      f"{day:%m/%d} {title}, 장중 {fetched:%H:%M} 조회", None))
    kp, kd = snaps["kospi"], snaps["kosdaq"]
    first = heatmap_headline(day, "midday")
    mood = "오전장은 사는 쪽이 우세" if kp["up"] > kp["down"] else "오전장은 파는 쪽이 우세"
    lines = [f"코스피 {levels['kospi']} · 코스닥 {levels['kosdaq']}",
             f"{mood}. 코스피 상위 {kp['known_count']}종목 중 상승 {kp['up']}·하락 {kp['down']}, "
             f"코스닥 상위 {kd['known_count']}종목 중 상승 {kd['up']}·하락 {kd['down']}."]
    lead = [f"많이 오른 종목: {_names(kp['gainers'], 3)}"] if kp.get("gainers") else []
    out = {}
    for service in ("twitter", "threads", "bluesky"):
        link = heatmap_link(service, day, "midday", "/map")
        out[service] = _first_fit(service, [
            f"{first}\n" + "\n".join(lines + lead) + f"\n\n지금 시장 지도 보기 {link}\n#코스피 #코스닥 #장중시황 #주식",
            f"{first}\n" + "\n".join(lines) + f"\n{link}\n#코스피 #코스닥 #장중시황",
            f"{first}\n{lines[0]}\n{link}\n#코스피 #코스닥 #장중시황",
        ])
    return out, media


def make_nasdaq_close(day, *, preview):
    """07:00 KST: the NASDAQ-100 map after the US close, with the index close and breadth."""
    index = read_json("https://api.stock.naver.com/index/.NDX/basic")
    level, change = float(str(index["closePrice"]).replace(",", "")), float(index["fluctuationsRatio"])
    session = day - dt.timedelta(days=1)
    if str(index.get("localTradedAt") or "")[:10] != session.isoformat() and not preview:
        raise RuntimeError("NASDAQ-100 has no close for the last US session")
    snap = _snapshot("nasdaq100", day)
    quote = f"{level:,.2f} ({change:+.2f}%)"
    media = []
    for market, title, png, stamp in export_maps(NASDAQ_MAP):
        fetched = stamp.astimezone(KST)
        note = f"지수는 미국 {session:%m/%d} 정규장 종가  ·  종목 맵은 {fetched:%H:%M} KST 조회(시간외 변동이 반영될 수 있음)"
        media.append(("nasdaq100.png", format_map(png, title, quote, day, fetched, note),
                      f"{day:%m/%d} 나스닥100 히트맵, 미국 {session:%m/%d} 마감 후 조회", None))
    first = heatmap_headline(day, "nasdaq_close")
    ends = [f"상승 1위 {g['code']} {g['change_pct']:+.1f}%" for g in snap.get("gainers", [])[:1]] \
        + [f"하락 1위 {b['code']} {b['change_pct']:+.1f}%" for b in snap.get("losers", [])[:1]]
    lines = [f"나스닥100 {quote}, 미국 {session:%m/%d} 마감",
             f"100종목 중 상승 {snap['up']} · 하락 {snap['down']}." + (f" {' · '.join(ends)}" if ends else "")]
    out = {}
    for service in ("twitter", "threads", "bluesky"):
        link = heatmap_link(service, day, "nasdaq_close", "/nasdaq100-map")
        out[service] = _first_fit(service, [
            f"{first}\n" + "\n".join(lines) + f"\n\n종목별 등락 한눈에 보기 {link}\n#나스닥 #나스닥100 #미국증시 #미국주식",
            f"{first}\n" + "\n".join(lines) + f"\n{link}\n#나스닥 #미국증시",
            f"{first}\n{lines[0]}\n{link}\n#나스닥 #미국증시",
        ])
    return out, media


def hosted_image(day, name, png, url=None):
    """A URL Buffer can download. Our own site refuses unlisted clients, Buffer's fetcher
    included (crawler_guard), so a site image is copied to the assets branch first."""
    return upload_map(day, name, png) if not url or url.startswith(SITE) else url


def upload_map(day, name, png):
    repo = os.environ["GITHUB_REPOSITORY"]
    token = os.environ["GITHUB_TOKEN"]
    git_api = f"https://api.github.com/repos/{repo}"
    try:
        request(f"{git_api}/git/ref/heads/{ASSETS_BRANCH}", token=token)
    except HTTPError as error:
        if error.code != 404:
            raise
        # An orphan root avoids attaching application history to the asset branch.
        tree = read_json(f"{git_api}/git/trees", token=token, data={"tree": [
            {"path": ".gitattributes", "mode": "100644", "type": "blob", "content": "*.png binary\n"},
        ]})
        commit = read_json(f"{git_api}/git/commits", token=token,
                           data={"tree": tree["sha"], "message": "Initialize public social media assets"})
        request(f"{git_api}/git/refs", token=token,
                data={"ref": f"refs/heads/{ASSETS_BRANCH}", "sha": commit["sha"]})
    digest = hashlib.sha256(png).hexdigest()
    path = f"{day}/{digest[:20]}-{name}"
    url = f"https://raw.githubusercontent.com/{repo}/{ASSETS_BRANCH}/{path}"
    try:
        request(f"{git_api}/contents/{path}?ref={ASSETS_BRANCH}", token=token)
    except HTTPError as error:
        if error.code != 404:
            raise
        request(f"{git_api}/contents/{path}", token=token, method="PUT",
                data={"message": f"Add {day} social asset {name}", "branch": ASSETS_BRANCH,
                      "content": base64.b64encode(png).decode()})
    for _ in range(6):
        try:
            public = request(url)
            if hashlib.sha256(public).hexdigest() != digest or image_size(public) != image_size(png):
                raise RuntimeError("Public heatmap failed integrity or dimension check")
            return url
        except HTTPError as error:
            if error.code != 404:
                raise
            time.sleep(5)
    raise RuntimeError("The public image URL did not become available")


def _asset_api(path):
    return f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/contents/{path}"


def read_asset(path):
    """A small JSON file on the assets branch, read through the API (raw URLs are cached)."""
    try:
        meta = read_json(_asset_api(path) + f"?ref={ASSETS_BRANCH}", token=os.environ["GITHUB_TOKEN"])
    except HTTPError as error:
        if error.code == 404:
            return None, None
        raise
    return json.loads(base64.b64decode(meta["content"])), meta["sha"]


def write_asset(path, record, message):
    _, sha = read_asset(path)
    data = {"message": message, "branch": ASSETS_BRANCH,
            "content": base64.b64encode(json.dumps(record, ensure_ascii=False).encode()).decode()}
    if sha:
        data["sha"] = sha
    request(_asset_api(path), token=os.environ["GITHUB_TOKEN"], method="PUT", data=data)


def start_cooldown(retry_after, window):
    """Pause every run (and the server's trigger) until Buffer's window has room again."""
    now = dt.datetime.now(KST)
    previous, _ = (None, None)
    try:
        previous, _ = read_asset(COOLDOWN_PATH)
    except (OSError, KeyError, ValueError):
        pass
    streak = (previous or {}).get("streak", 0) + 1 if previous and previous.get("until", "") > (
        now - dt.timedelta(hours=6)).isoformat() else 1
    wait = dt.timedelta(seconds=retry_after) if retry_after else MIN_COOLDOWN * (2 ** (streak - 1))
    wait = min(max(wait, MIN_COOLDOWN), MAX_COOLDOWN)
    until = (now + wait).isoformat(timespec="seconds")
    os.environ["BUFFER_COOLDOWN_UNTIL"] = until
    try:
        write_asset(COOLDOWN_PATH, {"until": until, "window": window, "streak": streak,
                                    "set_at": now.isoformat(timespec="seconds")}, "Buffer rate limit cooldown")
    except (OSError, KeyError) as error:
        print(f"::warning::cooldown not recorded ({type(error).__name__})")
    return until


def active_cooldown(now=None):
    now = now or dt.datetime.now(KST)
    record, _ = read_asset(COOLDOWN_PATH)
    if record and record.get("until", "") > now.isoformat():
        return record
    return None


def take_attempt(day, receipt, count=True):
    """Count a Buffer-consuming try; refuse once an edition has used up its tries today.
    With count=False it only checks, so a source that is not ready yet uses no try."""
    path = f"attempts/{day}/{receipt}.json"
    record, _ = read_asset(path)
    tries = (record or {}).get("tries", 0)
    if tries >= MAX_ATTEMPTS:
        raise RuntimeError(f"{receipt}: {tries} Buffer attempts already used; left for a manual check")
    if not count:
        return tries
    write_asset(path, {"tries": tries + 1, "at": dt.datetime.now(KST).isoformat(timespec="seconds")},
                f"Attempt {day} {receipt}")
    return tries


def give_back_attempt(day, receipt, tries):
    """Undo a try that a rejected key spent: once the key is replaced the edition goes out by itself."""
    try:
        write_asset(f"attempts/{day}/{receipt}.json",
                    {"tries": tries, "at": dt.datetime.now(KST).isoformat(timespec="seconds")},
                    f"Give back attempt {day} {receipt} (Buffer key rejected)")
    except (OSError, RuntimeError) as error:
        print(f"::warning::{receipt}: could not give back the attempt ({type(error).__name__})")


def key_expiry_notice(today):
    """BUFFER_KEY_EXPIRES (repo variable, YYYY-MM-DD): Buffer personal keys expire. Warn three weeks
    ahead in every run, and refuse to call Buffer after the date so no edition spends a try."""
    value = os.getenv("BUFFER_KEY_EXPIRES", "").strip()
    if not value:
        return None
    expires = dt.date.fromisoformat(value)
    left = (expires - today).days
    if left < 0:
        return f"Buffer API key expired on {expires}: issue a new key, update the secret and BUFFER_KEY_EXPIRES"
    if left <= 21:
        print(f"::warning::Buffer API key expires on {expires} ({left} days): issue a new key before then")
    return None


_PROFILES = None
CHANNELS_PATH = "buffer/channels.json"
CHANNELS_TTL = dt.timedelta(hours=20)


def connected_profiles():
    """Channel ids, read from Buffer at most about once a day."""
    global _PROFILES
    if _PROFILES is not None:
        return dict(_PROFILES)
    now = dt.datetime.now(KST)
    try:
        cached, _ = read_asset(CHANNELS_PATH)
    except (OSError, KeyError, ValueError):
        cached = None
    if cached and cached.get("at", "") > (now - CHANNELS_TTL).isoformat() and cached.get("profiles"):
        _PROFILES = cached["profiles"]
        return dict(_PROFILES)
    _PROFILES = fetch_profiles()
    try:
        write_asset(CHANNELS_PATH, {"at": now.isoformat(timespec="seconds"), "profiles": _PROFILES},
                    "Cache Buffer channel ids")
    except (OSError, KeyError) as error:
        print(f"::warning::channel ids not cached ({type(error).__name__})")
    return dict(_PROFILES)


def fetch_profiles():
    data = buffer(f'''{{ channels(input: {{organizationId: "{ORG}"}}) {{
        id name service isDisconnected isLocked
    }} }}''')
    profiles = {}
    for channel in data["channels"]:
        service = channel["service"]
        name = channel["name"].lower().lstrip("@")
        if (name == PROFILES.get(service) and not channel["isDisconnected"] and not channel["isLocked"]):
            profiles[service] = channel["id"]
    return profiles


def channel_posts(channels):
    """Recent posts of several channels in one Buffer request: {channel_id: [node, ...]}."""
    channels = list(channels)
    try:
        posts = buffer(f'''{{ posts(first: {30 * len(channels)}, input: {{organizationId: "{ORG}",
            filter: {{channelIds: {json.dumps(channels)}, status: [scheduled, sending, sent, error]}}
        }}) {{ edges {{ node {{ id text status externalLink channelId }} }} }} }}''')
    except BufferStop:
        raise
    except RuntimeError:
        # Schema refused the combined read: fall back to one read per channel.
        return {c: [e["node"] for e in buffer(_posts_query(c))["posts"]["edges"]] for c in channels}
    out = {c: [] for c in channels}
    for edge in posts["posts"]["edges"]:
        out.setdefault(edge["node"].get("channelId"), []).append(edge["node"])
    return out


def _posts_query(channel):
    return f'''{{ posts(first: 30, input: {{organizationId: "{ORG}",
        filter: {{channelIds: [ {json.dumps(channel)} ], status: [scheduled, sending, sent, error]}}
    }}) {{ edges {{ node {{ id text status externalLink }} }} }} }}'''


def post_status(channel, headline, marker=None, signature=None, posts=None):
    """The post already carrying this headline, or this edition's campaign tag (a movers post's
    first line names that day's stock, so it can differ between two tries of one edition).
    A learned hook line (social_learning) can sit above the headline, and a Threads post keeps
    its link in the reply, so the headline or the caption's own first line (`signature`) is
    looked for in the first three lines."""
    nodes = posts if posts is not None else [e["node"] for e in buffer(_posts_query(channel))["posts"]["edges"]]
    def head(node):
        return [line.strip() for line in (node["text"] or "").splitlines()[:3]]
    matching = [node for node in nodes
                if headline in head(node) or (signature and signature in head(node))
                or (marker and re.search(re.escape(marker) + r"(?!\d)", node["text"] or ""))]
    return next((post for post in matching if post["status"] == "sent"), None) or next(iter(matching), None)


def publish(channel, text, assets, reply=None):
    """One post; with `reply`, a two-post Threads thread whose second post carries the link."""
    if untagged_links(text) or (reply and untagged_links(reply)):
        raise RuntimeError("Site link is missing a complete UTM tag; post was not sent")
    query = "mutation($input: CreatePostInput!) {\n  " + CREATE_POST % "input" + "\n}"
    answer = buffer(query, {"input": _post_input(channel, text, assets, reply)})["createPost"]
    if answer["__typename"] != "PostActionSuccess":
        raise RuntimeError("Buffer rejected the post")


CREATE_POST = """createPost(input: $%s) {
        __typename
        ... on PostActionSuccess { post { id status } }
      }"""
# Until then the PC posts through Buffer's web composer (threads-upload/sns_web.py) without an API
# receipt, so only the channel history shows such a post.
WEB_FALLBACK_UNTIL = dt.datetime(2026, 12, 16, 15, 0, tzinfo=KST)


def publish_many(posts):
    """Several posts in ONE Buffer request (aliased createPost mutations): {key: accepted}.
    `posts` maps a key to (channel, text, assets, reply). If Buffer refuses the combined request
    before running it, each post is sent on its own instead."""
    for _, text, _, reply in posts.values():
        if untagged_links(text) or (reply and untagged_links(reply)):
            raise RuntimeError("Site link is missing a complete UTM tag; post was not sent")
    if len(posts) < 2:
        return {key: _publish_one(*args) for key, args in posts.items()}
    keys = list(posts)
    variables = {f"i{n}": _post_input(*posts[key]) for n, key in enumerate(keys)}
    query = ("mutation(" + ", ".join(f"$i{n}: CreatePostInput!" for n in range(len(keys))) + ") {\n"
             + "\n".join(f"  p{n}: " + CREATE_POST % f"i{n}" for n in range(len(keys))) + "\n}")
    try:
        data = buffer(query, variables, partial=True)
    except BufferStop:
        raise
    except RuntimeError:  # refused as a whole, nothing ran: one request per post
        return {key: _publish_one(*args) for key, args in posts.items()}
    return {key: ((data.get(f"p{n}") or {}).get("__typename") == "PostActionSuccess")
            for n, key in enumerate(keys)}


def _post_input(channel, text, assets, reply=None):
    post = {"text": text, "channelId": channel, "schedulingType": "automatic", "mode": "shareNow", "assets": assets}
    if reply:
        post["metadata"] = {"threads": {"thread": [{"text": text, "assets": assets}, {"text": reply, "assets": []}]}}
    return post


def _publish_one(channel, text, assets, reply=None):
    try:
        publish(channel, text, assets, reply)
        return True
    except BufferStop:
        raise
    except RuntimeError:
        return False


def deliver(day, edition, prepared=None, receipt=None):
    receipt = receipt or edition
    if completed_delivery(day, receipt):
        print(f"{day} {edition}: all three channels already published")
        return
    take_attempt(day, receipt, count=False)
    # Build the content before touching Buffer: a source that is not ready yet costs no quota.
    text, media = prepared if prepared is not None else prepare(day, edition, preview=False)
    tries = take_attempt(day, receipt)
    try:
        _deliver(day, edition, receipt, text, media, tries == 0)
    except BufferAuthRejected:
        give_back_attempt(day, receipt, tries)
        raise


def _deliver(day, edition, receipt, text, media, first_try):
    profiles = connected_profiles()
    if not profiles:
        raise RuntimeError("No configured Buffer profiles are connected")
    if edition == "close":
        headline = f"{day:%m/%d} 국내 증시 마감"
    elif edition == weekly.EDITION:
        headline = weekly.headline(day)
    elif edition in world.EDITIONS:
        headline = world.headline(day, edition)
    elif edition in gmcap.EDITIONS:
        headline = gmcap.headline(day, edition)
    elif edition in dram.EDITIONS:
        headline = dram.headline(day, edition)
    elif edition in movers.EDITIONS:
        headline = movers.headline(day, edition)
    elif edition in HEATMAP_EDITIONS:
        headline = heatmap_headline(day, edition)
    else:
        slot = SLOTS[edition]
        headline = f"{day:%m/%d} 오늘의 핫이슈 | {slot[:2]}:{slot[2:]}판"
    marker = f"utm_campaign={edition}-{day:%Y%m%d}" if edition in movers.EDITIONS else None
    # A first try cannot find its own post: skip the read unless the PC web fallback may have posted.
    if first_try and dt.datetime.now(KST) >= WEB_FALLBACK_UNTIL:
        history = {}
    else:
        history = channel_posts(profiles.values())  # one read for every channel

    def first_line(service):
        return (text[service] if isinstance(text, dict) else text).strip().split("\n", 1)[0].strip()

    existing = {service: post_status(channel, headline, marker, first_line(service), posts=history.get(channel, []))
                for service, channel in profiles.items()}
    shapes = {}
    pending = {service: channel for service, channel in profiles.items() if not existing[service]}
    if pending:
        assets = [{"image": {"url": hosted_image(day, name, png, url), "metadata": {"altText": alt}}}
                  for name, png, alt, url in media]
        model = learning.fetch_model()
        batch, fallback = {}, {}
        for service, channel in pending.items():
            try:
                if isinstance(text, dict):  # Per-network captions already carry their links.
                    caption = text[service]
                    if not caption_fits(service, caption):
                        raise RuntimeError(f"{service} caption exceeds its post length")
                else:
                    caption = campaign_caption(text, service, edition, day)
                    if len(caption) > 300 or weighted_length(caption) > 280:
                        caption = campaign_caption(text, service, edition)  # undated tag is shorter
                    if len(caption) > 300 or weighted_length(caption) > 280:
                        raise RuntimeError("Tagged caption exceeds the cross-platform post length")
                tagged = tag_links(caption, service, f"{edition}-{day:%Y%m%d}")
                if caption_fits(service, tagged) and (service != "twitter" or weighted_length(tagged) <= 280):
                    caption = tagged
                variant = learning.choose(service, edition, day, model)
                root, reply, variant = learning.shape(caption, service, variant, caption_fits, headline)
                if root is None:  # nothing shorter fits: the old form
                    root, reply, variant = (threads_topic(caption) if service == "threads" else caption), None, {"legacy": 1}
                shapes[service] = variant
                batch[service] = (channel, root, assets, reply)
                fallback[service] = (channel, threads_topic(caption), assets, None) if reply else None
            except BufferStop:
                raise
            except (OSError, RuntimeError) as error:
                print(f"::warning::{service} delivery request needs verification ({type(error).__name__})")
        # Every channel's post in one request; only a refused thread costs another call.
        for service, accepted in (publish_many(batch) if batch else {}).items():
            if accepted:
                continue
            if fallback[service]:  # Buffer refused the thread: one post, link inline, rather than none.
                shapes[service] = dict(shapes[service], thread="refused")
                if _publish_one(*fallback[service]):
                    continue
            print(f"::warning::{service} delivery request needs verification (RuntimeError)")
    # Publishing continues asynchronously after Buffer accepts a request: confirm with one read of
    # all channels together, a second only if something is still sending.
    found = existing
    for wait in ((40, 45) if pending else ()):
        time.sleep(wait)
        history = channel_posts(profiles.values())
        found = {service: post_status(channel, headline, marker, first_line(service), posts=history.get(channel, []))
                 for service, channel in profiles.items()}
        if all(post and post["status"] != "sending" for post in found.values()):
            break
    incomplete, posts = [], {}
    for service in PROFILES:
        post = found.get(service)
        if post and post["status"] == "sent":
            print(f"{service}: published {post.get('externalLink') or post['id']}")
            posts[service] = {"link": post.get("externalLink"), "id": post["id"],
                              "head": "\n".join((post.get("text") or "").splitlines()[:2])[:200],
                              "variant": shapes.get(service)}
        else:
            status = post["status"] if post else ("missing" if service in profiles else "disconnected")
            incomplete.append(f"{service}: {status}")
    if incomplete:
        raise RuntimeError("Unconfirmed delivery: " + ", ".join(incomplete))
    record_delivery(day, receipt, posts)


# ---------------------------------------------------------------- promo queue
#
# Hand-written posts (a new feature, a drone film, an event) go through the same pipeline
# as the editions: put a file in social/promo/ and the scheduled run posts it at its time
# to every connected network, every site link tagged
#   utm_source=<network>&utm_medium=social&utm_campaign=promo_<campaign>-<YYYYMMDD>
# so its visits show up per post in the admin '유입 출처(UTM)' tab.
#
#   social/promo/2026-11-27-godeok-drone.md
#   ---
#   publish_at: 2026-11-27 19:00        # KST; posted within 6 hours after
#   campaign: drone_godeok              # [a-z0-9_]
#   networks: threads, x, bluesky       # optional; a network the text does not fit is skipped
#   images: social/promo/img/godeok.png # optional, PNG, comma separated
#   video: https://host/clip.mp4        # optional, one public https .mp4 (no redirect); instead of images
#   threads_topic: Investing            # optional; "none" keeps the text's own first hashtag
#   ---
#   고덕동 주변을 실시간 3D로 ... kospimap.com/drone-explore
PROMO_DIR = Path(__file__).resolve().parents[1] / "social" / "promo"
PROMO_WINDOW = dt.timedelta(hours=6)


def read_promo(path):
    raw = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    match = re.match(r"---\n(.*?)\n---\n(.*)", raw, re.S)
    if not match:
        raise ValueError(f"{path.name}: front matter missing")
    meta = {}
    for line in match.group(1).splitlines():
        if ":" in line and not line.lstrip().startswith("#"):
            key, value = line.split(":", 1)
            meta[key.strip()] = value.split("  #")[0].strip()
    text = match.group(2).strip()
    at = dt.datetime.strptime(meta["publish_at"], "%Y-%m-%d %H:%M").replace(tzinfo=KST)
    campaign = meta.get("campaign", "").strip().lower()
    if not re.fullmatch(r"[a-z0-9_]{2,40}", campaign):
        raise ValueError(f"{path.name}: campaign must be 2-40 of [a-z0-9_]")
    if not text:
        raise ValueError(f"{path.name}: empty text")
    networks = [n.strip().lower().replace("x", "twitter") if n.strip().lower() == "x" else n.strip().lower()
                for n in meta.get("networks", "threads, twitter, bluesky").split(",") if n.strip()]
    images = [Path(__file__).resolve().parents[1] / s.strip() for s in meta.get("images", "").split(",") if s.strip()]
    video = meta.get("video", "").strip()
    if video and not re.fullmatch(r"https://[^\s?#]+\.mp4", video):
        raise ValueError(f"{path.name}: video must be an https .mp4 URL")
    if video and images:
        raise ValueError(f"{path.name}: use either images or video")
    return {"slug": path.stem, "video": video, "at": at, "campaign": campaign, "text": text, "networks": networks,
            "images": images, "threads_topic": meta.get("threads_topic", THREADS_TOPIC)}


def promo_caption(promo, service):
    caption = tag_links(promo["text"], service, f"promo_{promo['campaign']}-{promo['at']:%Y%m%d}")
    if service == "threads":
        topic = promo["threads_topic"]
        if topic.lower() != "none":
            global THREADS_TOPIC
            saved, THREADS_TOPIC = THREADS_TOPIC, topic.lstrip("#")
            try:
                caption = threads_topic(caption)
            finally:
                THREADS_TOPIC = saved
    return caption


def due_promos(now):
    if not PROMO_DIR.exists():
        return []
    out = []
    for path in sorted(PROMO_DIR.glob("*.md")):
        try:
            promo = read_promo(path)
        except (ValueError, KeyError) as error:
            print(f"::warning::promo {path.name} skipped: {error}")
            continue
        if promo["at"] <= now < promo["at"] + PROMO_WINDOW:
            out.append(promo)
    return out


def deliver_promo(promo):
    day, receipt = promo["at"].date(), f"promo-{promo['slug']}"
    if completed_delivery(day, receipt):
        return
    profiles = {s: c for s, c in connected_profiles().items() if s in promo["networks"]}
    headline = promo["text"].splitlines()[0]
    assets = []
    for image in promo["images"]:
        png = image.read_bytes()
        assets.append({"image": {"url": upload_map(day, image.name, png), "metadata": {"altText": headline[:120]}}})
    if promo["video"]:
        assets = [{"video": {"url": promo["video"]}}]
    take_attempt(day, receipt)
    history = channel_posts(profiles.values())
    posted = 0
    for service, channel in profiles.items():
        caption = promo_caption(promo, service)
        if not caption_fits(service, caption) or (service == "twitter" and weighted_length(caption) > 280):
            print(f"::warning::promo {promo['slug']}: too long for {service}, skipped")
            continue
        if not post_status(channel, headline, posts=history.get(channel, [])):
            publish(channel, caption, assets)
        posted += 1
    if posted:
        time.sleep(20)
        history = channel_posts(profiles.values())
        if all(post_status(channel, headline, posts=history.get(channel, []))
               for service, channel in profiles.items()
               if caption_fits(service, promo_caption(promo, service))):
            record_delivery(day, receipt)


def receipt_path(day, edition):
    return f"receipts/{day}/{edition}.json"


def completed_delivery(day, edition):
    repo = os.environ["GITHUB_REPOSITORY"]
    path = receipt_path(day, edition)
    try:
        receipt = read_json(f"https://raw.githubusercontent.com/{repo}/{ASSETS_BRANCH}/{path}")
    except HTTPError as error:
        if error.code == 404:
            return False
        raise
    return receipt.get("date") == str(day) and receipt.get("edition") == edition and receipt.get("published") is True


def record_delivery(day, edition, posts=None):
    # The append-only receipt is written only after Buffer confirms all channels.
    # Later scheduler checks use it without consuming Buffer's monthly API quota.
    repo = os.environ["GITHUB_REPOSITORY"]
    path = receipt_path(day, edition)
    record = {"date": str(day), "edition": edition, "published": True,
              "verified_at": dt.datetime.now(KST).isoformat()}
    if posts:  # which post on each network, in which learned shape (social_learning)
        record["posts"] = posts
    content = json.dumps(record, ensure_ascii=False).encode()
    request(f"https://api.github.com/repos/{repo}/contents/{path}",
            token=os.environ["GITHUB_TOKEN"], method="PUT",
            data={"message": f"Confirm {day} {edition} social publication",
                  "branch": ASSETS_BRANCH, "content": base64.b64encode(content).decode()})


def prepare(day, edition, *, preview):
    if edition == weekly.EDITION:
        return weekly.make(day, caption_fits, read_json)
    if edition in world.EDITIONS:
        return world.make(day, edition, caption_fits)
    if edition in gmcap.EDITIONS:
        return gmcap.make(day, caption_fits)
    if edition in dram.EDITIONS:
        return dram.make(day, caption_fits)
    if edition in movers.EDITIONS:
        return movers.make(day, edition, caption_fits)
    if edition == "midday":
        return make_midday(day, preview=preview)
    if edition == "nasdaq_close":
        return make_nasdaq_close(day, preview=preview)
    text, media = make_close(day, preview=preview) if edition == "close" else make_news(day, edition)
    if len(text) > 300 or weighted_length(text) > 280:
        raise RuntimeError("Caption exceeds the cross-platform post length")
    return text, media


def due_editions(now):
    # Use what is due now even when GitHub starts a scheduled run hours late.
    day = now.date()
    if now.time() >= dt.time(22, 15):
        due = [(day, "evening")]
    elif now.time() >= dt.time(7, 15):
        due = [(day, "morning")]
    else:
        due = [(day - dt.timedelta(days=1), "evening")]
    # 오늘의 핫이슈 점심 판: 12:15 KST on KRX sessions, within 3 hours.
    noon = dt.datetime.combine(day, HOT_NOON_AT, KST)
    if noon <= now < noon + dt.timedelta(hours=3):
        import exchange_calendars

        if exchange_calendars.get_calendar("XKRX").is_session(day.isoformat()):
            due.append((day, "hot_noon"))
    if day.weekday() == 5 and now.time() >= weekly.POST_AT:
        due.insert(0, (day, weekly.EDITION))
    # Global index scoreboards: 08:00 and 17:00 KST, every day, within 4 hours.
    for edition, slot in world.EDITIONS.items():
        start = dt.datetime.combine(day, dt.time(int(slot[:2]), int(slot[2:])), KST)
        if start <= now < start + dt.timedelta(hours=4):
            due.append((day, edition))
    # Global market-cap TOP 100 at 17:00 KST and DRAM spot prices at 09:00, every day, within 4 hours.
    for edition, slot in {**gmcap.EDITIONS, **dram.EDITIONS}.items():
        start = dt.datetime.combine(day, dt.time(int(slot[:2]), int(slot[2:])), KST)
        if start <= now < start + dt.timedelta(hours=4):
            due.append((day, edition))
    # Heatmaps: 12:00 KST mid-session on KRX days; 07:00 KST after a NYSE session (the US date before).
    for edition, hhmm in HEATMAP_EDITIONS.items():
        start = dt.datetime.combine(day, dt.time(int(hhmm[:2]), int(hhmm[3:])), KST)
        if start <= now < start + dt.timedelta(hours=3):
            import exchange_calendars

            us = edition == "nasdaq_close"
            session = day - dt.timedelta(days=1) if us else day
            if exchange_calendars.get_calendar("XNYS" if us else "XKRX").is_session(session.isoformat()):
                due.append((day, edition))
    # Movers editions. KR: 09:30 / 12:40 / 16:15 KST on KRX sessions. US (NASDAQ-100): 21:10 / 00:50 / 06:50 KST
    # on NYSE sessions (the session is the US date 12 hours earlier). Closing editions get a longer window.
    for edition, (h, m) in movers.POST_AT.items():
        start = dt.datetime.combine(day, dt.time(h, m), KST)
        window = dt.timedelta(hours=6 if edition == "movers_close" else 4 if edition == "us_movers_close" else 3)
        if not start <= now < start + window:
            continue
        import exchange_calendars

        us = movers.market(edition) == "us"
        session = (start - dt.timedelta(hours=12)).date() if us else day
        if exchange_calendars.get_calendar("XNYS" if us else "XKRX").is_session(session.isoformat()):
            due.append((day, edition))
    ready = max(dt.datetime.combine(day, dt.time(16), KST),
                market_close(day) + dt.timedelta(minutes=10))
    if now >= ready:
        import exchange_calendars

        if exchange_calendars.get_calendar("XKRX").is_session(day.isoformat()):
            due.append((day, "close"))
    return due


def main():
    mode = os.getenv("WORKFLOW_MODE")
    if mode == "preview" or (not mode and os.getenv("PREVIEW_DATE")):
        day = dt.date.fromisoformat(os.environ["PREVIEW_DATE"])
        text, assets = prepare(day, os.environ["PREVIEW_EDITION"], preview=True)
        path = Path("social-preview")
        path.mkdir(exist_ok=True)
        if isinstance(text, dict):
            text = "\n\n".join(f"[{service}]\n{caption}" for service, caption in text.items())
        (path / "caption.txt").write_text(text, encoding="utf-8")
        for name, png, _, _ in assets:
            (path / name).write_bytes(png)
        print("Prepared preview; no social API calls were made.")
        return
    now = dt.datetime.now(KST)
    expired = key_expiry_notice(now.date())
    if expired and mode != "verify":
        raise BufferAuthRejected(expired)
    if mode != "verify":
        cooldown = active_cooldown(now)
        if cooldown:
            # A 429 earlier paused Buffer for everyone; this run would only extend the block.
            print(f"::warning::Buffer is cooling down until {cooldown['until']} ({cooldown.get('window') or '?'});"
                  " nothing sent this run")
            return
    if mode == "publish-prepared":
        path = os.environ["PREPARED_PATH"]
        if not re.fullmatch(r"prepared/\d{4}-\d{2}-\d{2}/[a-f0-9]{20}\.json", path):
            raise RuntimeError("Invalid verified publication plan path")
        repo = os.environ["GITHUB_REPOSITORY"]
        prefix = f"https://raw.githubusercontent.com/{repo}/{ASSETS_BRANCH}/"
        plan = read_json(prefix + path)
        if plan["date"] != str(now.date()):
            raise RuntimeError("The verified publication plan is not for today")
        for edition, entry in plan["editions"].items():
            if edition not in {"morning", "evening", "close"}:
                raise RuntimeError("Unknown prepared edition")
            ready = market_close(now.date()) if edition == "close" else dt.datetime.combine(
                now.date(), dt.time(7, 15) if edition == "morning" else dt.time(22, 15), KST)
            if now < ready or weighted_length(entry["text"]) > 280 or len(entry["text"]) > 300:
                raise RuntimeError("Prepared edition is not ready or exceeds the text limit")
            media = []
            for asset in entry["assets"]:
                url = asset["url"]
                if not url.startswith(prefix) and not url.startswith(SITE + "/hot-issues/og/" + str(now.date()) + "/"):
                    raise RuntimeError("Prepared media must use verified first-party URLs")
                png = request(url)
                size = image_size(png)
                if edition == "close" and size != (1920, 1200):
                    raise RuntimeError("Prepared heatmap must be 1920×1200")
                media.append((asset["name"], png, asset["alt"], url))
            if len(media) != (2 if edition == "close" else 1):
                raise RuntimeError("Prepared edition has an incorrect image count")
            deliver(now.date(), edition, prepared=(entry["text"], media))
        return
    if mode == "verify":
        profiles = fetch_profiles()
        if profiles.keys() != PROFILES.keys():
            raise RuntimeError("Buffer profiles missing: " + ", ".join(PROFILES.keys() - profiles.keys()))
        channel_posts(profiles.values())
        for service in profiles:
            print(f"{service}: connected; recent posting history can be read")
        return
    if mode == "publish-update":
        # One manual re-post of a world scoreboard after a data fix, under its own receipt.
        edition = os.environ["PREVIEW_EDITION"]
        if edition not in world.EDITIONS:
            raise RuntimeError("Only world scoreboards can be re-posted")
        world.UPDATE_STAMP = now.strftime("%H%M")
        deliver(now.date(), edition, receipt=f"{edition}-update-{world.UPDATE_STAMP}")
        return
    if mode == "publish-current":
        edition = os.environ["PREVIEW_EDITION"]
        if edition == weekly.EDITION:
            if now.weekday() != 5 or now.time() < dt.time(8):
                raise RuntimeError("The weekly edition can run after Saturday 08:00 KST.")
            deliver(now.date(), edition)
            return
        early = now + dt.timedelta(hours=1) if edition in world.EDITIONS or edition in gmcap.EDITIONS else now
        if (now.date(), edition) not in due_editions(now) + due_editions(early):
            raise RuntimeError("This edition is outside its current KST publication window")
        deliver(now.date(), edition)
        return
    start = os.getenv("SOCIAL_PUBLISH_START")
    if not start or now.date() < dt.date.fromisoformat(start):
        print("Cloud publishing is awaiting cutover.")
        return
    failures = []
    jobs = [(lambda d=day, e=edition: deliver(d, e), f"{day} {edition}")
            for day, edition in due_editions(now) if day >= dt.date.fromisoformat(start)]
    jobs += [(lambda p=promo: deliver_promo(p), f"promo {promo['slug']}") for promo in due_promos(now)]
    for job, name in jobs:
        try:
            job()
        except BufferRateLimited as error:
            # Every further call would be refused too and only push the window back.
            print(f"::warning::{name}: {error}; remaining editions wait for the next run")
            break
        except BufferAuthRejected as error:
            # Same answer for every edition; their tries are kept for after the key is replaced.
            failures.append(f"{name}: Buffer key rejected")
            print(f"::error::{name}: {error}")
            break
        except (OSError, RuntimeError, KeyError, ValueError) as error:
            failures.append(f"{name}: {type(error).__name__}")
            print(f"::error::{name}: {error}")
    print(f"Buffer API calls this run: {BUFFER_CALLS}")
    if failures:
        raise RuntimeError("Publication requires retry: " + ", ".join(failures))


if __name__ == "__main__":
    main()
