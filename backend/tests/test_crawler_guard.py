"""Exercise the HTTP boundary without loading the application or its databases."""
import asyncio
import time

import pytest
from starlette.requests import Request
from starlette.responses import Response

from app.services import crawler_guard as guard


def request(agent=None, path="/", method="GET", extra=()):
    path, _, query = path.partition("?")
    headers = list(extra)
    if agent is not None:
        headers.append((b"user-agent", agent.encode()))
    return Request({"type": "http", "path": path, "query_string": query.encode(),
                    "headers": headers, "method": method})


@pytest.mark.parametrize("ua", [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/134.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 13; CUBOT) AppleWebKit/537.36 NAVER(inapp; search)",
    "Mozilla/5.0 (iPhone) Version/18 Safari/605 KAKAOTALK/11",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "AdsBot-Google-Mobile", "Mediapartners-Google", "Google-InspectionTool/1.0",
    "Mozilla/5.0 HeadlessChrome/130 Googlebot/2.1",
    "Mozilla/5.0 (compatible; Yahoo! Slurp; http://help.yahoo.com/help/us/ysearch/slurp)",
    "OAI-SearchBot/1.0", "GPTBot/1.2", "ChatGPT-User/1.0",
    "Daumoa/4.0", "Applebot/0.1", "DuckDuckBot/1.1", "Amazonbot/0.1", "meta-externalagent/1.1", "Pinterestbot/1.0", "ClaudeBot/1.0",
    "kakaotalk-scrap/1.0", "facebookexternalhit/1.1", "Twitterbot/1.0",
    "Slackbot-LinkExpanding 1.0", "Discordbot/2.0", "KOSPIMAP-SocialPublisher/1",
    "KOSPIMAP-ReleaseCheck/1", "Lynx/2.9",
])
def test_visitors_and_recognised_products(ua):
    assert not guard.deny(request(ua))


@pytest.mark.parametrize("ua", [
    None, "   ", "a" * 2049, "SomeDataService/2.0", "UnknownBot/1.0",
    "Mozilla/5.0 (compatible; UnlistedCrawler/2)", "Mozilla/5.0 BadSpider",
    "Mozilla/5.0 BadCollector/1.1", "Mozilla/5.0 HeadlessChrome/134",
    "Applebot/1.0 UnlistedBot/1.0", "Googlebot/2.1 bingbot/2", "Badbot-Google/2",
    "SemrushBot/1.0", "AhrefsBot/7.0", "Screaming Frog SEO Spider",
    "Go-http-client/1.1", "curl/8.4.0", "python-requests/2.32", "wget/1.0",
    "Unknown/2.0 (+https://example.org/Googlebot/1.0)",
])
def test_unlisted_crawls(ua):
    assert guard.deny(request(ua, "/api/market/map?limit=100"))
    assert guard.deny(request(ua, "/nasdaq"))


@pytest.mark.parametrize("name", sorted(guard._REFUSED))
def test_other_crawlers_are_refused(name):
    assert name not in guard._RECOGNISED and name not in guard._PUBLISHERS
    for ua in (f"{name}/1.0", f"Mozilla/5.0 (compatible; {name}/1.0; +https://example.org)",
               f"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; {name}/1.0) Chrome/134 Safari/537.36"):
        assert guard.deny(request(ua, "/map"))


def test_duplicate_agent():
    assert guard.deny(request("Mozilla/5.0", extra=[(b"user-agent", b"Googlebot")]))


@pytest.mark.parametrize("ua,feed", [
    ("Googlebot/2.1", "google"), ("AdsBot-Google", "google-special"),
    ("Yeti/1.1", "naver"), ("BingBot/2", "bing"), ("GPTBot/1", "gptbot"),
    ("OAI-SearchBot", "oai-searchbot"), ("ChatGPT-User", "chatgpt-user"),
])
def test_check_publisher_only_with_trusted_proxy_and_fresh_list(monkeypatch, ua, feed):
    monkeypatch.setenv("RENDER", "true")
    networks = guard._networks([{"ipv4Prefix": "8.8.8.0/24"}, {"ipv6Prefix": "2001:4860::/32"}])
    entries = {feed: (time.monotonic(), networks)}
    monkeypatch.setattr(guard.prefixes, "_entries", entries)

    def denied(ip, hop=b"172.64.0.1, 10.0.0.1"):
        return guard.deny(request(ua, extra=[
            (b"cf-connecting-ip", ip), (b"x-forwarded-for", hop),
        ]))

    assert not denied(b"8.8.8.8")
    assert not denied(b"::ffff:8.8.8.8")
    assert not denied(b"2001:4860::1")
    assert denied(b"1.1.1.1")
    assert not denied(b"1.1.1.1", b"172.64.0.1, 8.8.8.8")
    assert not denied(b"malformed")
    entries[feed] = (time.monotonic() - guard._MAX_AGE - 1, networks)
    assert not denied(b"1.1.1.1")


@pytest.mark.parametrize("invalid", [[], [{}], [{"ipv4Prefix": "0.0.0.0/0"}],
                                    [{"ipv4Prefix": "8.8.8.0/24"}, {"ipv6Prefix": "invalid"}]])
def test_bad_refresh_retains_last_complete_list(monkeypatch, invalid):
    cache = guard.PrefixCache()
    monkeypatch.setattr(guard, "_FEEDS", {"bing": "local"})
    monkeypatch.setattr(guard, "_download", lambda _: [{"ipv4Prefix": "8.8.8.0/24"}])
    cache.refresh()
    stamp, nets = cache._entries["bing"]
    previous = (stamp - guard._REFRESH - 1, nets)
    cache._entries["bing"] = previous
    monkeypatch.setattr(guard, "_download", lambda _: invalid)
    cache.refresh()
    assert cache._entries["bing"] == previous


def test_operations_pass_through_to_existing_routes():
    for path in guard._PUBLIC_FILES:
        assert not guard.deny(request(None, path))
    for path in guard._HANDOFFS:
        assert not guard.deny(request("curl/8", path, "POST"))
    assert not guard.deny(request(None, "/", "OPTIONS"))
    assert not guard.deny(request("curl/8", "/api/market/map?limit=500"))
    assert not guard.deny(request("python-requests/2.32.3", "/api/editorial/videos?market=kr"))
    assert guard.deny(request("curl/8", "/api/market/map?limit=500&extra=1"))
    assert guard.deny(request("UnlistedBot/1", "/api/market/map?limit=500"))
    assert guard.deny(request("curl/8", "/api/market/map?limit=500", "POST"))
    assert guard.deny(request(None, "/api/health/price-debug"))


def test_refusal_never_reaches_app_or_shared_cache():
    called = []
    events = []

    async def downstream(scope, receive, send):
        called.append(1)
        await Response(status_code=204)(scope, receive, send)

    async def emit(event):
        events.append(event)

    middleware = guard.CrawlerGuard(downstream)
    asyncio.run(middleware(request("UnknownBot").scope, None, emit))
    assert not called
    assert events[0]["status"] == 403
    assert dict(events[0]["headers"])[b"cache-control"] == b"private, no-store"
    assert events[1]["body"] == b""
    asyncio.run(middleware(request("Mozilla/5.0").scope, None, emit))
    assert called == [1]
    assert events[2]["status"] == 204
