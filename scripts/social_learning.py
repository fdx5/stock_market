"""How each automated SNS post is written, learned from how earlier posts did.

Every caption the editions produce (scoreboards, movers, heatmaps, hot issues) is the
same facts in a fixed order: date line, numbers, link, six hashtags. On Threads that
drew 1-30 views a post, no replies and no link clicks (insights, 2026-12-05): the feed
pushes a post further only when the first people who see it react, and a dated list
with a link gives them nothing to react to.

So the caption is reshaped per network, and the shape is not fixed but chosen by a
small learner. A shape is a combination of independent factors:

    hook    the first line: "question", "contrast", "stake", "number", "story" (and
            "plain", the old headline-first form, still tried on X and Bluesky).
            "story" speaks as the maker of the site: the account's best posts so far
            (400-1,300 views) were first-person "I built ..." posts, its market posts 1-30.
    ask     "none", or a closing question that invites a reply
    topic   (Threads) always "Investing", the stock community (owner's decision 12-05)
    tags    (X, Bluesky) "one" hashtag or the caption's own "few"

On Threads the link never sits in the post itself: it goes in the first reply of the
thread (owner's choice, 12-05), and the post keeps one topic tag only.

Each factor is chosen by Thompson sampling over the measured reward of earlier posts
(see backend/app/services/social_learning.py, which builds the model the site serves
at /api/social/learning/model). A factor value with fewer than MIN_TRIES measured posts
is tried first. The draw is seeded by (day, edition, network), so a retried edition
gets the same shape and the receipt records exactly what was sent.

Standard library only: this runs in the GitHub Actions publisher.
"""
from __future__ import annotations

import json
import math
import random
import re
from urllib.request import Request, urlopen

MODEL_URL = "https://kospimap.com/api/social/learning/model"
MIN_TRIES = 3

FACTORS = {
    "threads": {"hook": ["question", "contrast", "stake", "number", "story"],
                "ask": ["none", "ask"],
                # Fixed (owner, 12-05): Investing is the Threads community; the others are plain tags.
                "topic": ["Investing"]},
    "twitter": {"hook": ["plain", "question", "contrast", "stake", "number", "story"],
                "ask": ["none", "ask"],
                "tags": ["few", "one"]},
    "bluesky": {"hook": ["plain", "question", "contrast", "stake", "number", "story"],
                "ask": ["none", "ask"],
                "tags": ["few", "one"]},
}

_SITE_LINK = re.compile(r"(?<![\w/@.])(?:https?://)?(?:www\.)?kospimap\.com(?:/[^\s)\]>\"'…]*)?")
_HASHTAG = re.compile(r"(?<!\S)#[^\s#]+")
# "코어위브 -12.23%", "▲ 영국 FTSE100 +0.46%", "나스닥100 26,895.39 (-2.59%)"
_FACT = re.compile(r"([A-Za-z가-힣][A-Za-z0-9가-힣&.\- ]{0,24}?)(?:\s+[\d,]+(?:\.\d+)?)?\s*\(?([+\-−]\d+(?:\.\d+)?)%")
# Words that rank or count rather than name ("1위 영국 FTSE100", "꼴찌 코스닥", "상승 1위 FTNT").
_NOT_NAME = re.compile(r"^(?:(?:상승|하락|보합|꼴찌|\d+위|\d+곳|\d+종목|중|곳|이번 ?주|이번 ?달|주간|월간|오늘|올해)\s*)+")
# Prose around an average, not something one holds ("하락했고 시총가중 평균 등락률은 +0.72%",
# "권역 평균은 미국 +0.51%로 가장 강했고 아시아 -0.20%").
_PROSE = re.compile(r"(?:^|\s)평균|시총가중|등락률|했고")
_DATE_HEAD = re.compile(r"^\d{1,2}/\d{1,2}\b")


def fetch_model(timeout=10):
    """The learned factor statistics, or {} (every factor then starts with its untried values)."""
    try:
        req = Request(MODEL_URL, headers={"User-Agent": "kospimap-social/1", "Accept": "application/json"})
        with urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read())
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _kind(edition):
    for prefix, kind in (("us_movers", "movers"), ("movers", "movers"), ("world", "world"),
                         ("global_mcap", "gmcap"), ("dram_price", "dram"), ("nasdaq_close", "heatmap"), ("midday", "heatmap"),
                         ("close", "close"), ("weekly", "weekly")):
        if edition.startswith(prefix):
            return kind
    return "hot"


def choose(service, edition, day, model=None):
    """{factor: value} for one post. Deterministic for (service, edition, day, model)."""
    factors = FACTORS.get(service)
    if not factors:
        return {}
    rng = random.Random(f"{day}:{edition}:{service}")
    stats = ((model or {}).get("services") or {}).get(service, {}).get("factors", {})
    picked = {}
    for name, values in factors.items():
        seen = stats.get(name, {})
        untried = [v for v in values if (seen.get(v) or {}).get("n", 0) < MIN_TRIES]
        if untried:
            # Rotate through untried values, offset per factor so combinations vary.
            index = (_ordinal(day) + len(name) * 7 + sum(map(ord, edition))) % len(untried)
            picked[name] = untried[index]
            continue
        best, best_draw = values[0], -math.inf
        for value in values:
            s = seen[value]
            draw = rng.gauss(float(s.get("mean", 0.0)), float(s.get("sd", 1.0)) / math.sqrt(s["n"] + 1))
            if draw > best_draw:
                best, best_draw = value, draw
        picked[name] = best
    picked["kind"] = _kind(edition)
    picked["v"] = 1
    return picked


def _ordinal(day):
    try:
        return day.toordinal()
    except AttributeError:
        return sum(map(ord, str(day)))


def _pct(raw):
    return float(raw.replace("−", "-"))


def facts(text):
    """(name, pct) pairs in reading order, without duplicates of a name."""
    out, seen = [], set()
    for line in text.split("\n"):
        if _SITE_LINK.search(line) or line.lstrip().startswith("#"):
            continue
        for m in _FACT.finditer(line.replace("▲", " ").replace("▼", " ").replace("·", ",")):
            name = re.sub(r"\s+", " ", m.group(1)).strip(" -.")
            name = re.split(r"[.,:]\s*", name)[-1]
            name = _NOT_NAME.sub("", name).strip(" -.")
            name = re.sub(r"^(코스피|코스닥)[은는]$", r"\1", name)
            if len(name) < 2 or _PROSE.search(name) or name in seen or re.fullmatch(r"[\d .,\-]+", name):
                continue
            seen.add(name)
            out.append((name, _pct(m.group(2))))
    return out


def _fmt(p):
    return f"{p:+.2f}%".replace("+-", "-")


def _period(text):
    """'이번 주' on weekly scoreboards (Saturday/Sunday editions), else '오늘'."""
    return "이번 주" if re.search(r"이번 ?주|주간", text) else "오늘"


def _dram_facts(text):
    """The per-chip lines only ("DDR5 16Gb -1.52% ($54.83→$54.00)"), not the 1-week/1-month trend."""
    return facts("\n".join(line for line in text.split("\n") if line.startswith("DDR")))


def _dram_hook(text, hook):
    """Chip prices are not a stock one holds, and the compared span is a print, a week or a month."""
    found = _dram_facts(text)
    if hook == "plain" or not found:
        return None
    m = re.search(r"(1주|1개월) 전 \d", text)
    span = f"{m.group(1)} 새 " if m else ""
    name, lead = found[0]  # unchanged chips read "보합" and are not facts
    if hook == "question":
        end = "어디까지 내려갈까요?" if lead < 0 else "어디까지 오를까요?"
        return f"{name} 현물가 {span}{_fmt(lead)}, {end}"
    if hook == "contrast":
        up, down = max(found, key=lambda f: f[1]), min(found, key=lambda f: f[1])
        if up[1] - down[1] >= 0.3:
            return f"같은 D램인데 {span}{down[0]} {_fmt(down[1])}, {up[0]} {_fmt(up[1])}"
        return f"D램 가격이 {span}함께 움직였습니다. {name} {_fmt(lead)}"
    if hook == "stake":
        return f"삼성전자·SK하이닉스를 본다면 D램 가격부터. {name} {span}{_fmt(lead)}"
    if hook == "number":
        return f"{span}{_fmt(lead)}. D램 현물가 {name}"
    if hook == "story":
        return f"직접 만든 D램 가격 차트로 봤더니, {name} {span}{_fmt(lead)}"
    return None


def hook_line(text, hook, kind=None):
    """The new first line, or None when this caption has no fact to build it from."""
    if kind == "dram":
        return _dram_hook(text, hook)
    found = facts(text)
    when = _period(text)
    if hook == "plain" or not found:
        return None
    lead_name, lead = found[0]
    up = max(found, key=lambda f: f[1])
    down = min(found, key=lambda f: f[1])
    if hook == "question":
        return (f"{lead_name} {_fmt(lead)}, 왜 이렇게 움직였을까요?" if lead >= 0
                else f"{lead_name} {_fmt(lead)}, 어디까지 빠질까요?")
    if hook == "contrast":
        if up[1] > 0 > down[1] and up[0] != down[0]:
            span = "주" if when == "이번 주" else "날"
            return f"{down[0]} {_fmt(down[1])} 빠진 {span}, {up[0]} {_fmt(up[1])}. 같은 {span} 정반대"
        return f"{lead_name} {_fmt(lead)}, 다들 같은 방향이었을까요?"
    if hook == "stake":
        return f"{lead_name} {_fmt(lead)}. 들고 있다면 {when} 꼭 볼 내용"
    if hook == "number":
        return f"{_fmt(lead)}. {when} {lead_name}"
    if hook == "story":
        return f"직접 만든 시장 지도로 {when}을 봤더니, {lead_name} {_fmt(lead)}"
    return None


def ask_line(text, kind=None):
    if kind == "dram":
        found = _dram_facts(text)
        if found and found[0][1] < 0:
            return "메모리 가격, 언제쯤 돌아설까요? 생각 남겨 주세요"
        return "메모리 가격, 더 오를까요? 생각 남겨 주세요"
    found = facts(text)
    if not found:
        return "여러분은 어떻게 보세요? 생각 남겨 주세요"
    if found[0][1] < 0:
        return "내일은 반등할까요, 더 빠질까요? 생각 남겨 주세요"
    return "더 갈까요, 여기서 쉬어갈까요? 생각 남겨 주세요"


def _split_links(text):
    """(body without site links or their call-to-action lines, [(cta, link)])."""
    lines = text.split("\n")
    keep, links = [], []
    for line in lines:
        m = _SITE_LINK.search(line)
        if not m:
            keep.append(line)
            continue
        cta = (line[:m.start()] + line[m.end():]).strip()
        if not cta and keep and keep[-1].strip().endswith("보기"):
            cta = keep.pop().strip()
        links.append((cta or "자세히 보기", m.group(0)))
    body = "\n".join(keep)
    return re.sub(r"\n{3,}", "\n\n", body).strip(), links


def _hashtags(text):
    return [m.group(0) for m in _HASHTAG.finditer(text)]


def _strip_tags(text):
    lines = []
    for line in text.split("\n"):
        stripped = _HASHTAG.sub("", line).strip()
        if stripped or not _HASHTAG.search(line):
            lines.append(stripped if _HASHTAG.search(line) else line)
    return "\n".join(lines).strip()


def _with_hook(body, hook, lead=None):
    """Hook on top. A short line that only stated the hook's own fact ("코스피 -5.01% 폭락",
    "엑스게이트 +22.63%, 왜 올랐나") is dropped, so the post does not say it twice."""
    if not hook:
        return body
    if lead:
        lines = body.split("\n")
        for i, line in enumerate(lines[:3]):
            if lead[0] in line and f"{abs(lead[1]):.2f}" in line and len(line) <= 40:
                del lines[i]
                break
        body = "\n".join(lines)
    return f"{hook}\n{body}"


def _lead(text):
    found = facts(text)
    return found[0] if found else None


def shape(text, service, variant, fits, headline=None):
    """The caption for one network in the chosen shape: (root, reply, variant).

    On Threads `reply` is the first reply of a two-post thread and carries the link;
    elsewhere it is None. `fits(service, text)` is the network's length check: a factor
    that does not fit is dropped, and the returned variant records it under "trimmed",
    so the learner credits only what was really sent. A hook that has no fact to stand
    on (hot-issue captions) is recorded as "plain".
    On Threads the edition's `headline` is kept within the first three lines: the post
    has no link to recognise it by, and the publisher finds an already-sent post by it.
    """
    variant = dict(variant)
    lead = _lead(text)
    if service == "threads":
        body, links = _split_links(text)
        body = _strip_tags(body)
        hook = hook_line(text, variant.get("hook", "question"), variant.get("kind"))
        if not hook:
            variant["hook"] = "plain"
        if headline and headline not in [line.strip() for line in body.split("\n")[:2]]:
            body = f"{headline}\n{body}"
        topic = "#" + variant.get("topic", "Investing").lstrip("#")
        reply = "\n".join(f"{cta}\n{link}" for cta, link in links) if links else None
        for attempt in ("full", "no_ask", "no_hook"):
            if attempt == "no_hook" and not hook:
                break
            parts = [_with_hook(body, None if attempt == "no_hook" else hook, lead)]
            if variant.get("ask") == "ask" and attempt == "full":
                parts.append(ask_line(text, variant.get("kind")))
            parts.append(topic)
            root = "\n\n".join(parts)
            if fits("threads", root):
                if attempt != "full" and (attempt == "no_hook" or variant.get("ask") == "ask"):
                    variant["trimmed"] = attempt
                return root, reply, variant
        return None, None, variant
    hook = hook_line(text, variant.get("hook", "plain"), variant.get("kind"))
    if not hook:
        variant["hook"] = "plain"
    tags = _hashtags(text)
    body = _strip_tags(text)
    tag_line = (tags[0] if variant.get("tags") == "one" else " ".join(tags)) if tags else ""
    ask = ask_line(text, variant.get("kind")) if variant.get("ask") == "ask" else None

    def compose(with_hook, with_ask):
        out = _with_hook(body, hook, lead) if with_hook else body
        if with_ask:
            out += "\n\n" + ask
        return out + ("\n" + tag_line if tag_line else "")

    for with_hook, with_ask, trimmed in ((True, True, None), (True, False, "no_ask"),
                                         (False, True, "no_hook"), (False, False, "plain")):
        if (with_hook and not hook) or (with_ask and not ask):
            continue
        caption = compose(with_hook, with_ask)
        if fits(service, caption):
            if trimmed and ((trimmed in ("no_hook", "plain") and hook) or (trimmed in ("no_ask", "plain") and ask)):
                variant["trimmed"] = trimmed
            return caption, None, variant
    return text, None, dict(variant, trimmed="original")
