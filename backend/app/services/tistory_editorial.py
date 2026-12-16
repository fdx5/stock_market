"""Prepare Tistory articles and verify public publication through its RSS feed."""
from __future__ import annotations

import datetime as dt
import logging
import os
import re
import threading
import time
from dataclasses import dataclass
from html import escape
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree

import requests
from bs4 import BeautifulSoup

from app.services import libsql_gate, market_brief_store, naver_document_model as model
from app.services import naver_social_content as content, naver_social_publisher as schedule, trading_calendar, turso
from app.services.naver_blog_exporter import TARGET_CONFIG

BLOG = "https://kospi-map.tistory.com"
INTRO_SOURCE = "https://m.blog.naver.com/kospi-predictor/224493125897"
INTRO_TITLE = "코스피맵(KOSPIMAP) 소개 | 국내·미국 증시를 한 화면에 모은 시장 관제실"
API_NOTICE = "https://cs.daum.net/notice/5108?selectedCategoryId=60782"
START_DAY = dt.date(2026, 11, 27)
KST = schedule.KST
LOCAL_DB_PATH = Path(__file__).resolve().parents[1] / "data" / "store" / "tistory_editorial.db"
ASSET_API = "https://api.github.com/repos/fdx5/stock_market/contents"
ASSET_RAW = "https://raw.githubusercontent.com/fdx5/stock_market/social-post-assets"
log = logging.getLogger(__name__)
_gate = libsql_gate.Gate("tistory_editorial")
_connection = None
_tick_lock = threading.Lock()
_asset_cache: dict[dt.date, tuple[float, set[str]]] = {}
_last_tick: str | None = None
_feed_checked_at: str | None = None
_feed_ok: bool | None = None
_last_errors: dict[str, str] = {}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS tistory_editorial_drafts (
    draft_key TEXT PRIMARY KEY,
    source_day TEXT NOT NULL,
    edition TEXT NOT NULL,
    campaign TEXT UNIQUE NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    html TEXT NOT NULL,
    prepared_at TEXT NOT NULL,
    published_url TEXT,
    verified_at TEXT
)
"""

CATEGORIES = {
    content.CAT_HOT: "오늘의 핫이슈",
    content.CAT_MAPS: "코스닥,코스닥,나스닥",
    content.CAT_BRIEF: "오늘의 브리핑",
    content.CAT_MOVERS: "급등,급락의 이유",
    content.CAT_WORLD: "글로벌 증시",
}
BRIEFS = {f"brief_{entry['market'].lower()}": entry for entry in TARGET_CONFIG}
ARCHIVES = {
    "close": ("kospi.png", "kosdaq.png"),
    "midday": ("midday-kospi.png", "midday-kosdaq.png"),
    "nasdaq_close": ("nasdaq100.png",),
    "world_morning": ("world-0800.png",),
    "world_evening": ("world-1700.png",),
}
_CAMPAIGN = re.compile(r"\butm_campaign=(ts_[a-z0-9_]+)(?![a-z0-9_])")


@dataclass(frozen=True)
class Slot:
    day: dt.date
    edition: str
    at: str
    label: str
    category: str

    @property
    def key(self) -> str:
        return "intro" if self.edition == "intro" else f"{self.day}:{self.edition}"

    @property
    def campaign(self) -> str:
        return "ts_intro" if self.edition == "intro" else f"ts_{self.edition}_{self.day:%Y%m%d}"

    @property
    def due_at(self) -> dt.datetime:
        return dt.datetime.combine(self.day, dt.time.fromisoformat(self.at), tzinfo=KST)


INTRO = Slot(START_DAY, "intro", "00:00", "KOSPIMAP 소개", "kospimap 소개")

# Owner decision 2026-11-28: Tistory publishes at most ~15 posts a day, so these Naver
# editions are not mirrored there. A trading day is then exactly 15 posts
# (8 editions + 7 closing briefs).
# global_mcap: added 11-29; us_movers_night, hot_noon: added 12-09. Tistory is already at its ~15
# posts/day ceiling on trading days.
SKIPPED_EDITIONS = frozenset(("movers_noon", "midday", "us_movers_pre", "world_morning", "us_movers_open", "global_mcap",
                              "us_movers_night", "hot_noon"))


# Tistory tags become /tag/<name> pages and feed Daum/Google search; at most 10 per post.
MAX_TAGS = 10
BASE_TAGS = {
    "close": ("코스피", "코스닥", "코스피히트맵", "장마감시황", "국내증시", "주식시황"),
    "midday": ("코스피", "코스닥", "코스피히트맵", "장중시황", "국내증시"),
    "nasdaq_close": ("나스닥", "나스닥100", "미국증시", "나스닥히트맵", "뉴욕증시", "미국주식"),
    "world_morning": ("세계증시", "글로벌증시", "해외증시", "미국증시", "증시순위"),
    "world_evening": ("세계증시", "글로벌증시", "해외증시", "미국증시", "증시순위"),
    "morning": ("오늘의핫이슈", "증시뉴스", "주식뉴스", "코스피", "코스닥"),
    "evening": ("오늘의핫이슈", "증시뉴스", "주식뉴스", "코스피", "코스닥"),
    "movers_open": ("급등주", "급락주", "급등이유", "특징주", "국내증시"),
    "movers_noon": ("급등주", "급락주", "급등이유", "특징주", "국내증시"),
    "movers_close": ("급등주", "급락주", "급등이유", "특징주", "국내증시"),
    "us_movers_close": ("미국주식", "미국급등주", "나스닥100", "급등이유", "미국증시"),
    "us_movers_open": ("미국주식", "미국급등주", "나스닥100", "급등이유", "미국증시"),
    "us_movers_pre": ("미국주식", "미국급등주", "나스닥100", "프리마켓", "미국증시"),
    "us_movers_night": ("미국주식", "미국급등주", "나스닥100", "야간거래", "미국증시"),
}


def _tags(slot: "Slot", extra: list[str] | tuple[str, ...] = ()) -> list[str]:
    if slot.edition == "intro":
        return content.clean_tags(["코스피맵", "KOSPIMAP", "코스피", "코스닥", "나스닥", "주식시황", "히트맵"], MAX_TAGS)
    if slot.edition in BRIEFS:
        base = [*BRIEFS[slot.edition]["keywords"][:6], "장마감브리핑"]
    else:
        base = list(BASE_TAGS.get(slot.edition, ("주식시황", "국내증시")))
    dated = f"{slot.day.month}월{slot.day.day}일증시"
    # The Naver post's tags open with generic words; keep only the day's names (stocks,
    # themes) from them so the cap does not cut those off.
    generic = {tag for group in BASE_TAGS.values() for tag in group} | {"주식", "주식시황", "증시", "해외주식", "뉴욕증시"}
    names = [t for t in content.clean_tags(list(extra), 30) if t not in generic and not re.search(r"\d+월\d+일", t)]
    return content.clean_tags([*base[:4], *names[:4], dated, *base[4:], *names[4:], "코스피맵"], MAX_TAGS)


def tags(draft: dict) -> list[str]:
    """Tags for a prepared draft. Drafts saved before 2026-12-05 have none stored."""
    stored = [t for t in (draft.get("tags") or "").split(",") if t]
    if stored:
        return stored[:MAX_TAGS]
    key = draft.get("key") or ""
    if key == "intro":
        return _tags(INTRO)
    day, _, edition = key.partition(":")
    try:
        slot = Slot(dt.date.fromisoformat(day), edition, "00:00", "", draft.get("category") or "")
    except ValueError:
        return []
    return _tags(slot)


def plan(day: dt.date) -> list[Slot]:
    if day < START_DAY:
        return []
    slots = [Slot(day, edition, at, label, CATEGORIES[category])
             for edition, (at, _, category, _, _, label) in content.EDITIONS.items()
             if schedule.applies(day, edition) and edition not in SKIPPED_EDITIONS]
    if trading_calendar.is_trading_day(day, "KR"):
        slots.extend(Slot(day, edition, "16:20", f"{meta['name']} 장마감 브리핑", CATEGORIES[content.CAT_BRIEF])
                     for edition, meta in BRIEFS.items())
    return [INTRO, *sorted(slots, key=lambda slot: slot.at)]


def _ready_connection():
    url = os.environ.get("TURSO_DATABASE_URL")
    if url:
        connection = turso.connect(database=url, auth_token=os.environ.get("TURSO_AUTH_TOKEN"))
    else:
        LOCAL_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        connection = turso.connect(database=str(LOCAL_DB_PATH))
    connection.execute(_SCHEMA)
    connection.execute("CREATE INDEX IF NOT EXISTS idx_tistory_editorial_day ON tistory_editorial_drafts(source_day)")
    # Added 2026-12-05 (additive only): search tags for the Tistory tag field.
    columns = {row[1] for row in connection.execute("PRAGMA table_info(tistory_editorial_drafts)").fetchall()}
    if "tags" not in columns:
        connection.execute("ALTER TABLE tistory_editorial_drafts ADD COLUMN tags TEXT")
    # Added 2026-12-06 (additive only): which learned title shape the draft used.
    if "variant" not in columns:
        connection.execute("ALTER TABLE tistory_editorial_drafts ADD COLUMN variant TEXT")
    connection.commit()
    return connection


def _db(operation):
    global _connection
    with _gate.hold():
        if _connection is None:
            _connection = _ready_connection()
        try:
            return operation(_connection)
        except Exception as exc:
            if not turso.should_retry(exc):
                raise
            _connection.close()
            _connection = _ready_connection()
            return operation(_connection)


def _now() -> str:
    return dt.datetime.now(KST).isoformat(timespec="seconds")


def _index(days: list[dt.date]) -> dict[str, dict]:
    marks = ", ".join("?" for _ in days)
    names = ("key", "title", "prepared_at", "published_url", "verified_at")
    rows = _db(lambda db: db.execute(
        f"SELECT draft_key, title, prepared_at, published_url, verified_at FROM tistory_editorial_drafts "
        f"WHERE draft_key = 'intro' OR source_day IN ({marks})", tuple(str(day) for day in days)).fetchall())
    return {row[0]: dict(zip(names, row)) for row in rows}


def get_draft(key: str) -> dict | None:
    names = ("key", "category", "title", "html", "prepared_at", "published_url", "tags")
    row = _db(lambda db: db.execute(
        "SELECT draft_key, category, title, html, prepared_at, published_url, tags FROM tistory_editorial_drafts WHERE draft_key = ?",
        (key,)).fetchone())
    return dict(zip(names, row)) if row else None


def pending(since: dt.date) -> list[dict]:
    """Prepared drafts from `since` on that are not yet public, oldest due first.

    Used by the local PC publisher (scripts/tistory_publisher.py)."""
    names = ("key", "source_day", "edition", "campaign", "category", "title", "html", "tags")
    rows = _db(lambda db: db.execute(
        "SELECT draft_key, source_day, edition, campaign, category, title, html, tags FROM tistory_editorial_drafts "
        "WHERE published_url IS NULL AND (draft_key = 'intro' OR source_day >= ?)", (str(since),)).fetchall())
    drafts = [dict(zip(names, row)) for row in rows if row[2] not in SKIPPED_EDITIONS]
    due = {slot.key: slot.due_at for day in {dt.date.fromisoformat(d["source_day"]) for d in drafts}
           for slot in plan(day)}
    far = dt.datetime.max.replace(tzinfo=KST)
    return sorted((d for d in drafts if d["key"] in due), key=lambda d: (due.get(d["key"], far), d["key"]))


def mark_published(key: str, url: str) -> None:
    """Fills the empty published_url of one draft; never overwrites a recorded one."""
    _db(lambda db: (db.execute(
        "UPDATE tistory_editorial_drafts SET published_url = ?, verified_at = ? WHERE draft_key = ? AND published_url IS NULL",
        (url, _now(), key)), db.commit()))


def _save(slot: Slot, title: str, html: str, tag_list: list[str] | None = None, variant: str | None = None) -> None:
    def insert(db):
        db.execute(
            "INSERT INTO tistory_editorial_drafts (draft_key, source_day, edition, campaign, category, title, html, prepared_at, tags, variant) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(draft_key) DO NOTHING",
            (slot.key, str(slot.day), slot.edition, slot.campaign, slot.category, title, html, _now(),
             ",".join(tag_list or []) or None, variant))
        db.commit()
    _db(insert)


def _public(url: str) -> requests.Response:
    response = requests.get(url, timeout=(3, 8), allow_redirects=False,
                            headers={"User-Agent": "KOSPIMAP-SocialPublisher/1"})
    if response.status_code != 200:
        response.raise_for_status()
        raise ValueError("unexpected public source response")
    return response


def _link(url: str, slot: Slot) -> str | None:
    value = urlsplit(url)
    if value.scheme not in ("http", "https") or not value.hostname or value.username or value.password:
        return None
    if value.hostname != "kospimap.com":
        return url
    original = [(name, item) for name, item in parse_qsl(value.query) if not name.startswith("utm_")]
    campaign = [("utm_source", "tistory"), ("utm_medium", "blog"), ("utm_campaign", slot.campaign)]
    return urlunsplit(("https", "kospimap.com", value.path, urlencode(original + campaign), value.fragment))


def _anchor(label: str, url: str, slot: Slot) -> str:
    link = _link(url, slot)
    return f'<a href="{escape(link, quote=True)}">{label}</a>' if link else label


def _image(url: str, label: str) -> str:
    return f'<p><img src="{escape(url, quote=True)}" alt="{escape(label, quote=True)}"></p>'


def _components(parts: list[dict], slot: Slot, images: dict[str, str] | None = None) -> str:
    result = []
    for part in parts:
        image_key = part.get(model.IMAGE_MARKER)
        if image_key:
            if images and image_key in images:
                result.append(_image(images[image_key], slot.label))
            continue
        for line in part.get("value") or []:
            fragments = []
            for node in line.get("nodes") or []:
                text = escape(node.get("value") or "")
                if node.get("style", {}).get("bold"):
                    text = f"<strong>{text}</strong>"
                link = (node.get("link") or {}).get("url")
                fragments.append(_anchor(text, link, slot) if link else text)
            result.append(f"<p>{''.join(fragments) or '<br>'}</p>")
    return "\n".join(result)


def _intro(slot: Slot) -> str:
    soup = BeautifulSoup(_public(INTRO_SOURCE).content, "html.parser")
    body = soup.select_one(".se-main-container")
    if body is None:
        raise content.NotReady("introduction body not available")
    output = []
    for item in body.select("p.se-text-paragraph, img.se-image-resource"):
        if item.name == "img":
            url = item.get("src") or ""
            parts = urlsplit(url)
            if parts.scheme == "https" and (parts.hostname or "").endswith(".pstatic.net"):
                output.append(_image(url, item.get("alt") or "KOSPIMAP 화면"))
        else:
            fragments = []
            for node in item.find_all(string=True):
                text = escape(str(node))
                anchor = node.find_parent("a", href=True)
                fragments.append(_anchor(text, anchor["href"], slot) if anchor else text)
            line = "".join(fragments).strip()
            if line:
                output.append(f"<p>{line}</p>")
    if not output or len(body.get_text(strip=True)) < 500:
        raise content.NotReady("introduction body incomplete")
    return "\n".join(output)


def _assets(day: dt.date) -> set[str]:
    cached = _asset_cache.get(day)
    if cached and cached[0] > time.monotonic():
        return cached[1]
    try:
        data = _public(f"{ASSET_API}/{day}?ref=social-post-assets").json()
    except requests.HTTPError as exc:
        if exc.response is None or exc.response.status_code != 404:
            raise
        data = []
    if not isinstance(data, list):
        raise ValueError("unexpected archive index")
    names = {entry["name"] for entry in data if entry.get("type") == "file"}
    for cached_day in tuple(_asset_cache):
        if cached_day != day and abs((cached_day - day).days) > 2:
            _asset_cache.pop(cached_day)
    _asset_cache[day] = (time.monotonic() + 300, names)
    return names


def _archived(day: dt.date, suffix: str) -> str | None:
    pattern = re.compile(rf"[a-f0-9]{{20}}-{re.escape(suffix)}")
    names = sorted(name for name in _assets(day) if pattern.fullmatch(name))
    # If there are two versions, the source only guarantees date and edition.
    return f"{ASSET_RAW}/{day}/{names[0]}" if len(names) == 1 else None


def _archive_article(slot: Slot) -> tuple[str, str, str]:
    edition, day = slot.edition, slot.day
    images = [_archived(day, suffix) for suffix in ARCHIVES[edition]]
    if not all(images):
        raise content.NotReady("dated chart not available")
    path = "/world-markets" if edition.startswith("world_") else "/nasdaq100-map" if edition == "nasdaq_close" else "/map"
    title = f"{day:%Y-%m-%d} {slot.label}"
    # Tistory uses the opening text as the search snippet, so it leads with the topic.
    header = (f"<p>{day.year}년 {day.month}월 {day.day}일 {slot.label}입니다. "
              f"{slot.at} 한국시간 기준 시세와 순위를 아래 자료로 정리했습니다.</p>")
    charts = "\n".join(_image(url, slot.label) for url in images if url)
    return title, f"{header}\n{charts}\n<p>{escape(content.DISCLAIMER)}</p>", path


# ---------------------------------------------------------------- learned titles
# Hot-issue and movers posts can be titled in the three shapes the Naver twins use
# (naver_social_content.TITLE_ARMS). Which one brings readers on Tistory is learned the
# way naver_social_tuning learns it, from this blog's own results:
#     reward(post) = log(1 + site visits through the post's links)   (utm_source=tistory)
# Tistory shows view counts only in the owner's session, which the server does not keep.
# Shapes with fewer than TITLE_MIN_SAMPLES measured posts are tried first, then the best
# is used and another one TITLE_EXPLORE of the time.
TITLE_MIN_SAMPLES = 2
TITLE_EXPLORE = 0.25
TITLE_WINDOW_DAYS = 28
TITLE_MEASURE_AFTER_DAYS = 2
_title_cache: tuple[float, dict] | None = None


def _title_stats() -> dict[str, dict]:
    """{shape: {"n", "mean"}} for published drafts old enough to be measured (6 h cache)."""
    global _title_cache
    if _title_cache and time.time() - _title_cache[0] < 6 * 3600:
        return _title_cache[1]
    import math
    from app.services import page_view_store

    today = dt.datetime.now(KST).date()
    since = today - dt.timedelta(days=TITLE_WINDOW_DAYS)
    until = today - dt.timedelta(days=TITLE_MEASURE_AFTER_DAYS)
    drafts = _db(lambda db: db.execute(
        "SELECT campaign, variant FROM tistory_editorial_drafts WHERE variant IS NOT NULL AND published_url IS NOT NULL "
        "AND source_day >= ? AND source_day <= ?", (str(since), str(until))).fetchall())
    stats: dict[str, dict] = {}
    if drafts:
        visits = dict(page_view_store._with_connection(lambda conn: conn.execute(
            "SELECT utm_campaign, COUNT(*) FROM page_views WHERE created_at >= ? "
            f"AND {page_view_store.HUMAN} AND event_type = 'page_view' AND utm_source = 'tistory' "
            "AND utm_campaign IS NOT NULL GROUP BY utm_campaign", (since.isoformat(),)).fetchall()))
        for campaign, variant in drafts:
            s = stats.setdefault(variant[0], {"n": 0, "total": 0.0})
            s["n"] += 1
            s["total"] += math.log1p(int(visits.get(campaign) or 0))
    stats = {k: {"n": v["n"], "mean": round(v["total"] / v["n"], 4)} for k, v in stats.items()}
    _title_cache = (time.time(), stats)
    return stats


def title_variant(slot: Slot) -> str:
    import hashlib

    arms = list(content.TITLE_ARMS)
    try:
        stats = _title_stats()
    except Exception:
        log.exception("Tistory title stats unavailable; rotating shapes")
        stats = {}
    fresh = [a for a in arms if stats.get(a, {}).get("n", 0) < TITLE_MIN_SAMPLES]
    if fresh:
        arm = fresh[(slot.day.toordinal() + sum(map(ord, slot.edition))) % len(fresh)]
    else:
        ranked = sorted(arms, key=lambda a: stats[a]["mean"], reverse=True)
        roll = int(hashlib.sha256(slot.key.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
        arm = ranked[1 + int(roll * 1000) % (len(ranked) - 1)] if roll < TITLE_EXPLORE else ranked[0]
    return f"{arm}-tight"


_chosen: dict[str, str] = {}  # slot key -> title shape of the draft compose() just built


def compose(slot: Slot) -> tuple[str, str, list[str]]:
    title, html, tag_list, variant = compose_with_variant(slot)
    if variant:
        _chosen[slot.key] = variant
    return title, html, tag_list


def compose_with_variant(slot: Slot) -> tuple[str, str, list[str], str | None]:
    edition, day = slot.edition, slot.day
    extra: list[str] = []
    variant = None
    if edition == "intro":
        title, html, path = INTRO_TITLE, _intro(slot), "/"
    elif edition in BRIEFS:
        meta = BRIEFS[edition]
        market = meta["market"]
        brief = market_brief_store.get(str(day), market)
        if not brief or brief.get("date") != str(day):
            raise content.NotReady("dated market brief not available")
        title = model.build_title(brief, meta)
        html = _components(model.build_body_components(brief, meta, site_url=content.SITE), slot)
        path = f"/market-brief/{day}/{market.lower()}"
    elif edition in ARCHIVES:
        title, html, path = _archive_article(slot)
    elif content.EDITIONS[edition][4] == "hot":
        variant = title_variant(slot)
        post = content.build_hot(day, edition, variant, include_image=False)
        clock = content.HOT_SLOTS[edition]
        path = f"/hot-issues/{day}/{clock}"
        title, html = post.title, _components(post.body, slot, {"cover": f"{content.SITE}/hot-issues/og/{day}/{clock}.png"})
        extra = post.tags
    else:
        variant = title_variant(slot)
        post = content.build_movers(day, edition, variant, include_image=False)
        import movers_social

        clock = movers_social.EDITIONS[edition]
        path = f"{movers_social.base(edition)}/{day}/{clock}"
        try:
            figure = _archived(day, f"movers-{clock}.png")
        except (requests.RequestException, ValueError):
            figure = None
        title, html = post.title, _components(post.body, slot, {"movers": figure} if figure else None)
        extra = post.tags
    return title, f'{html}\n<p>{_anchor("KOSPIMAP에서 보기", content.SITE + path, slot)}</p>', _tags(slot, extra), variant


def _feed_links(data: bytes) -> dict[str, str]:
    channel = ElementTree.fromstring(data).find("channel")
    if channel is None:
        raise ValueError("Tistory RSS channel missing")
    results: dict[str, set[str]] = {}
    for item in channel.findall("item"):
        url = (item.findtext("link") or "").strip()
        value = urlsplit(url)
        if value.scheme not in ("http", "https") or value.netloc != "kospi-map.tistory.com" or value.path in ("", "/", "/rss"):
            continue
        html = " ".join((item.findtext("description") or "", item.findtext("{http://purl.org/rss/1.0/modules/content/}encoded") or ""))
        found = set(_CAMPAIGN.findall(html))
        if len(found) == 1:
            results.setdefault(found.pop(), set()).add(url)
    return {campaign: urls.pop() for campaign, urls in results.items() if len(urls) == 1}


def _record_public(links: dict[str, str], checked_at: str) -> None:
    if not links:
        return

    def update(db):
        db.executemany(
            "UPDATE tistory_editorial_drafts SET published_url = ?, verified_at = ? "
            "WHERE campaign = ? AND published_url IS NULL",
            [(url, checked_at, campaign) for campaign, url in links.items()])
        db.commit()
    _db(update)


def tick(now: dt.datetime | None = None) -> bool:
    global _last_tick, _feed_checked_at, _feed_ok, _last_errors
    if not _tick_lock.acquire(blocking=False):
        return False
    try:
        now = now or dt.datetime.now(KST)
        days = [now.date() - dt.timedelta(days=1), now.date()]
        slots = {slot.key: slot for day in days for slot in plan(day)}
        existing = _index(days)
        recent_errors = {}
        for slot in slots.values():
            if slot.key in existing or now < slot.due_at:
                continue
            try:
                title, html, tag_list = compose(slot)
                _save(slot, title, html, tag_list, _chosen.pop(slot.key, None))
            except content.NotReady:
                continue
            except Exception as exc:
                recent_errors[slot.key] = type(exc).__name__
                log.warning("Tistory draft preparation failed for %s (%s)", slot.key, type(exc).__name__)
        _last_errors = recent_errors
        try:
            _record_public(_feed_links(_public(f"{BLOG}/rss").content), _now())
            _feed_ok = True
        except (requests.RequestException, ElementTree.ParseError, ValueError) as exc:
            _feed_ok = False
            log.warning("Tistory public feed check failed (%s)", type(exc).__name__)
        _feed_checked_at = _last_tick = _now()
        return True
    finally:
        _tick_lock.release()


def status(day: dt.date | None = None, *, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(KST)
    day = day or now.date()
    existing = _index([day])
    jobs = []
    for slot in plan(day):
        row = existing.get(slot.key, {})
        if row.get("published_url"):
            state = "published"
        elif row:
            state = "ready"
        elif now < slot.due_at:
            state = "scheduled"
        elif slot.key in _last_errors:
            state = "error"
        else:
            state = "waiting"
        jobs.append({"key": slot.key, "at": slot.at, "label": slot.label, "category": slot.category,
                     "state": state, "title": row.get("title"), "prepared_at": row.get("prepared_at"),
                     "published_url": row.get("published_url"), "verified_at": row.get("verified_at")})
    return {"day": str(day), "blog": BLOG, "editor": f"{BLOG}/manage/newpost", "api_notice": API_NOTICE,
            "publish_mode": "api_retired", "last_tick": _last_tick, "feed_checked_at": _feed_checked_at,
            "feed_ok": _feed_ok, "jobs": jobs}


def _loop() -> None:
    time.sleep(45)
    while True:
        try:
            tick()
        except Exception:
            log.exception("Tistory editorial tick failed")
        time.sleep(300)


def start_scheduler() -> None:
    threading.Thread(target=_loop, daemon=True, name="tistory-editorial").start()
