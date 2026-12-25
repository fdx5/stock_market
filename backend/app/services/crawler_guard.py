"""Origin-side filtering of declared crawlers. Never grants authentication.

Only a recognised product token can select a publisher's prefix list. No
request initiates DNS/HTTP work. Client addresses never leave this process.
"""
from __future__ import annotations

import ipaddress
import logging
import re
import threading
import time

import requests
from starlette.requests import Request
from starlette.responses import Response

from app.services import audience_network

log = logging.getLogger(__name__)
_GOOGLE = "https://developers.google.com/static/crawling/ipranges/"
_FEEDS = {
    "google": _GOOGLE + "common-crawlers.json",
    "google-special": _GOOGLE + "special-crawlers.json",
    "naver": "https://searchadvisor.naver.com/doc/naverbot.json",
    "bing": "https://www.bing.com/toolbox/bingbot.json",
    "oai-searchbot": "https://openai.com/searchbot.json",
    "gptbot": "https://openai.com/gptbot.json",
    "chatgpt-user": "https://openai.com/chatgpt-user.json",
}
_REFRESH = 6 * 3600
_MAX_AGE = 48 * 3600
_RETRY = 600


def _download(url):
    with requests.get(url, timeout=(3, 8), allow_redirects=False) as response:
        response.raise_for_status()
        if response.status_code != 200:
            raise ValueError("unexpected response")
        return response.json()["prefixes"]


def _networks(rows):
    # Reject a malformed or empty update as a unit, never publish a partial list.
    if not isinstance(rows, list) or not 0 < len(rows) <= 10000:
        raise ValueError("invalid prefix count")
    result = []
    for row in rows:
        prefix = row.get("ipv4Prefix") or row["ipv6Prefix"]
        network = ipaddress.ip_network(prefix)
        if not network.is_global or network.prefixlen < (8 if network.version == 4 else 16):
            raise ValueError("invalid public prefix")
        result.append(network)
    return tuple(result)


class PrefixCache:
    def __init__(self):
        self._entries = {}
        self._stop = threading.Event()
        self._worker = None

    def refresh(self):
        for name, url in _FEEDS.items():
            if self._stop.is_set():
                return
            entry = self._entries.get(name)
            if entry and time.monotonic() - entry[0] < _REFRESH:
                continue
            try:
                networks = _networks(_download(url))
            except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
                log.warning("Crawler prefixes unavailable for %s; retaining previous list", name)
            else:
                self._entries[name] = (time.monotonic(), networks)

    def _run(self):
        while not self._stop.is_set():
            self.refresh()
            self._stop.wait(_RETRY)

    def start(self):
        if self._worker and self._worker.is_alive():
            return
        self._stop.clear()
        self._worker = threading.Thread(target=self._run, name="crawler-prefixes", daemon=True)
        self._worker.start()

    def stop(self):
        self._stop.set()

    def mismatch(self, name, address):
        entry = self._entries.get(name)
        if not entry or time.monotonic() - entry[0] > _MAX_AGE:
            # A publisher outage must not remove the site from search.
            return False
        return not any(address in net for net in entry[1])


prefixes = PrefixCache()

# Match product names, not a substring in a URL, a browser or a handset model.
_PUBLISHERS = {
    **dict.fromkeys(("googlebot", "googlebot-image", "googlebot-video", "googlebot-news",
                     "googleother", "googleother-image", "googleother-video", "storebot-google",
                     "google-inspectiontool", "google-cloudvertexbot"), "google"),
    **dict.fromkeys(("adsbot-google", "adsbot-google-mobile", "adsbot-google-mobile-apps",
                     "mediapartners-google", "mediapartners-google-adsense"), "google-special"),
    "yeti": "naver", "naverbot": "naver", "bingbot": "bing",
    "oai-searchbot": "oai-searchbot", "gptbot": "gptbot", "chatgpt-user": "chatgpt-user",
}
# Separate from analytics. These public search, ad, preview and monitoring
# products are recognised by name only; this is not proof of their identity.
_RECOGNISED = frozenset("""
    google-safety google-read-aloud google-site-verification feedfetcher-google
    google-extended googleweblight apis-google google-producer google-adstxt
    googleusercontent google-favicon lighthouse chrome-lighthouse pagespeed
    bingpreview microsoftpreview msnbot msnbot-media adidxbot bingadsbot
    slurp daumoa daumsearch applebot applebot-extended duckduckbot duckduckgo-favicons-bot
    amazonbot amazonadbot claudebot claude-web claude-user claude-searchbot anthropic-ai
    meta-externalagent meta-externalfetcher
    kakaotalk-scrap kakaobot kakaostory-scrap naver-scrap naverscrapbot
    facebookexternalhit facebookbot facebookcatalog facebot linkedinbot twitterbot
    slackbot slackbot-linkexpanding discordbot telegrambot whatsapp skypeuripreview
    pinterestbot redditbot line-poker linebot
    uptimerobot pingdom statuscake site24x7 newrelicpinger
    kakao kakaotalk daum naver naverapp line google gsa googleimageproxy
    microsoft ms-office microsoft-office google-docs
    kospimap-socialpublisher kospimap-social kospimap-releasecheck kstockhub-localreview
""".split())
# Owner's rule (2026-12-25): these crawlers are turned away; the rest above stay.
_REFUSED = frozenset("""
    baiduspider baiduspider-image baiduspider-render yandexbot yandeximages
    perplexitybot perplexity-user
""".split())
# Normal desktop, mobile, embedded and accessibility browsers. Unrecognised
# standalone clients do not get access just by omitting the word "bot".
_BROWSERS = frozenset("""
    mozilla opera chrome chromium safari applewebkit firefox brave edg samsungbrowser
    lynx w3m links elinks dalvik cfnetwork webkit
""".split())
_PRODUCT = re.compile(r"(?:^|[\s;(,])([a-z0-9][a-z0-9._-]*)(?=$|[/\s;),:])")
_AUTOMATION = re.compile(
    r"(?:bot(?:s|[-_.][\w.-]+|\d+|pro|agent|fetcher)?$|crawler|crawl(?:ing)?$|spider|scrap(?:er|ing|y)|"
    r"collector$|harvester|scanner$|indexer$|archiver|headless(?:chrome|shell)|phantomjs|"
    r"puppeteer|playwright|selenium|cypress|httrack|screaming.?frog|"
    r"cohere-ai|omgili|timpibot|embedly|gtmetrix|semrush|ahrefs|bytespider|dataforseo|serpstat|seokicks|sistrix|img2dataset)"
)
_CLIENTS = re.compile(
    r"^(?:curl|wget|python-requests|python-urllib|python-httpx|httpx|aiohttp|"
    r"okhttp|got|go-http-client|libwww-perl|java|axios|node-fetch|undici|apache-httpclient|"
    r"python|powershell|postmanruntime|ruby|php|scrapy)(?:[/\s]|$)"
)
# These handset names end in "bot"; they are not crawler declarations.
_DEVICES = {"cubot", "abot"}
# Existing scheduled jobs, protected writes and callbacks keep their own
# authentication, validation and rate limits. No header can opt out of auth.
_HANDOFFS = {
    "/api/prediction/run", "/api/prediction/run/status", "/api/prediction/night-revision",
    "/api/global-top100/refresh", "/api/market/dram-price/refresh", "/api/notify/kakao/run",
    "/api/editorial/videos/edition", "/api/support/buymeacoffee/webhook",
}
_WARMUP = {
    "/api/market/map": {b"limit=20", b"limit=50", b"limit=500"},
    "/api/market/kosdaq-map": {b"limit=20", b"limit=50", b"limit=200"},
    "/api/investor/indices": {b""},
    **{f"/api/stock/005930/{part}": {b""}
       for part in ("summary", "indicators", "quote", "news", "overview")},
}
_PUBLIC_FILES = {"/robots.txt", "/ads.txt", "/api/health", "/market-check.ics", "/market-feed.xml"}


def _client_address(request):
    if len(request.headers.getlist("x-forwarded-for")) != 1 or not audience_network.render_proxy_trusted(request):
        return None
    values = request.headers.getlist("cf-connecting-ip")
    if len(values) != 1:
        return None
    try:
        ip = ipaddress.ip_address(values[0].strip())
    except ValueError:
        return None
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip if ip.is_global and not audience_network.is_cloudflare_proxy(ip) else None


def deny(request):
    path = request.scope["path"]
    method = request.method
    if method == "OPTIONS" or path in _HANDOFFS or path.startswith("/api/admin/"):
        return False
    if method in ("GET", "HEAD") and path in _PUBLIC_FILES:
        return False
    headers = request.headers.getlist("user-agent")
    if len(headers) != 1 or not headers[0].strip() or len(headers[0]) > 2048:
        return True
    ua = headers[0].lower().strip()
    if _CLIENTS.match(ua):
        # Keep the repository's manual warm-up and editorial handoff working.
        query = request.scope.get("query_string", b"")
        if method == "GET" and re.fullmatch(r"curl/[\d.]+", ua):
            return query not in _WARMUP.get(path, ())
        if method == "GET" and re.fullmatch(r"python-requests/[\d.]+", ua):
            return path != "/api/editorial/videos" or query not in {b"market=kr", b"market=us"}
        return True
    products = set(_PRODUCT.findall(ua))
    if not products.isdisjoint(_REFUSED):
        return True
    publishers = {_PUBLISHERS[p] for p in products if p in _PUBLISHERS}
    if len(publishers) > 1:
        return True
    if publishers:
        address = _client_address(request)
        if address is not None and prefixes.mismatch(next(iter(publishers)), address):
            return True
    # Do not stop at the first recognised name in a mixed agent string.
    for product in products:
        if product in _PUBLISHERS or product in _RECOGNISED or product in _DEVICES:
            continue
        if _AUTOMATION.search(product):
            if product == "headlesschrome" and ("chrome-lighthouse" in products or publishers):
                continue
            return True
    if "screaming frog" in ua or "quora link preview" in ua:
        return True
    return not publishers and products.isdisjoint(_BROWSERS) and products.isdisjoint(_RECOGNISED)


class CrawlerGuard:
    """Run before rate-intensive response construction, streaming and compression."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and deny(Request(scope)):
            # Don't let a shared cache reuse a bot denial for a human visitor.
            response = Response(status_code=403, headers={"Cache-Control": "private, no-store"})
            return await response(scope, receive, send)
        return await self.app(scope, receive, send)
