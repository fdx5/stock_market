"""Our own publishers must pass the crawler guard: on 2026-12-16 it stopped every SNS and blog capture."""
import re
from pathlib import Path

import pytest
from starlette.requests import Request

from app.services import crawler_guard

ROOT = Path(__file__).resolve().parents[2]
CAPTURES = ["scripts/dram_price_social.py", "scripts/global_mcap_social.py",
            "scripts/movers_social.py", "scripts/social_publish.py"]
FETCHERS = ["backend/app/services/tistory_editorial.py", "backend/scripts/tistory_publisher.py",
            "backend/app/services/naver_social_content.py", "scripts/world_indices_social.py"]


def _denied(agent, path="/movers/us"):
    return crawler_guard.deny(Request({"type": "http", "method": "GET", "path": path, "query_string": b"",
                                       "headers": [(b"user-agent", agent.encode())], "client": ("127.0.0.1", 1)}))


@pytest.mark.parametrize("name", CAPTURES)
def test_every_capture_browser_names_itself(name):
    source = (ROOT / name).read_text(encoding="utf-8")
    opened = re.findall(r"browser\.new_(?:page|context)\(([^\n]*)", source)
    assert opened
    for arguments in opened:
        agent = re.search(r'user_agent="([^"]+)"', arguments)
        assert agent and not _denied(agent.group(1))


@pytest.mark.parametrize("name", CAPTURES)
def test_no_capture_requests_real_ads(name):
    """AdSense limited ad serving on 2026-12-24 for invalid traffic; captures had been loading live ads."""
    source = (ROOT / name).read_text(encoding="utf-8")
    opened = len(re.findall(r"browser\.new_(?:page|context)\(", source))
    assert source.count('.route("**://pagead2.googlesyndication.com/**", lambda route: route.abort())') == opened


def test_automated_browsers_pause_ads_before_the_loader():
    page = (ROOT / "frontend/index.html").read_text(encoding="utf-8")
    loader = page.index('id="adsense-loader"')
    assert 0 < page.index("navigator.webdriver") < page.index("pauseAdRequests = 1") < loader


def test_operator_devices_pause_ads_before_the_loader():
    page = (ROOT / "frontend/index.html").read_text(encoding="utf-8")
    admin = (ROOT / "frontend/src/adminApi.ts").read_text(encoding="utf-8")
    keys = re.findall(r'TOKEN_KEY = "([^"]+)"', admin)
    assert len(keys) == 2
    for key in keys:
        assert 0 < page.index(f'localStorage.getItem("{key}")') < page.index('id="adsense-loader"')


@pytest.mark.parametrize("name", CAPTURES + FETCHERS)
def test_every_publisher_request_is_admitted(name):
    source = (ROOT / name).read_text(encoding="utf-8")
    for agent in re.findall(r'"User-Agent": "([^"]+)"', source):
        assert not _denied(agent), agent


def test_anonymous_headless_browsers_stay_blocked():
    assert _denied("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/140.0.0.0 Safari/537.36")


def test_buffer_is_never_sent_to_our_site_for_an_image(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    import social_publish
    monkeypatch.setattr(social_publish, "upload_map", lambda day, name, png: "copied")
    assert social_publish.hosted_image("d", "n", b"", "https://kospimap.com/hot-issues/og/x.png") == "copied"
    assert social_publish.hosted_image("d", "n", b"") == "copied"
    assert social_publish.hosted_image("d", "n", b"", "https://raw.githubusercontent.com/x.png").endswith("x.png")
