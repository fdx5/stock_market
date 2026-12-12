"""Offline quote fixtures for the local Vite preview. No backend is required.

python scripts/test-celestial-controls.py --port 5173
"""
import argparse
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def run(port):
    origin = f"http://127.0.0.1:{port}"
    stocks = [
        dict(code=str(100000 + i), name=f"테스트종목긴이름{i}", sector="테스트",
             marcap=1.2e12 + i, change_pct=-1.21, close=152145 + i)
        for i in range(20)
    ]

    def mock(route):
        url = route.request.url
        path = urlsplit(url).path
        if not url.startswith(origin + "/"):
            route.abort()
        elif path == "/api/investor/indices":
            route.fulfill(json={"kospi": {"close": 3254.57, "change_pct": 1.44}})
        elif path == "/api/market/map":
            route.fulfill(json={"generated_at": "2026-01-01T00:00:00Z", "items": stocks})
        elif path.startswith("/api/"):
            route.fulfill(json={})
        else:
            route.continue_()

    with sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True,
                                has_touch=True, locale="ko-KR", service_workers="block")
        errors = []
        page.route("**/*", mock)
        page.on("pageerror", lambda error: errors.append(error.name))
        page.on("console", lambda m: errors.append("Shader error") if "Shader Error" in m.text else None)
        page.goto(origin + "/pulse-board", wait_until="domcontentloaded")
        page.wait_for_selector('.sky-stage canvas[style*="opacity: 1"]')
        page.wait_for_selector(".sky-grid button")
        controls = page.locator(".sky-controls button")
        route = page.locator(".voyage-panel select")
        controls.first.tap()
        route.select_option("4")
        expect(route).to_have_value("4")
        controls.last.tap()
        page.locator(".voyage-panel.is-film button").tap()
        clock = page.locator(".voyage-panel time")
        # Seek every chapter and verify the actual playhead after rendering.
        for chapter in range(12):
            route.select_option(str(chapter))
            minute, second = divmod(chapter * 100, 60)
            expect(clock).to_contain_text(f"{minute:02d}:{second:02d}")
        for width, height in [(390, 844), (844, 390), (320, 568), (568, 320),
                              (740, 360), (820, 1180), (1024, 768)]:
            page.set_viewport_size({"width": width, "height": height})
            toggle = page.locator(".pb-cinema-mood-link")
            toggle.tap()
            expect(toggle).to_have_attribute("aria-pressed", "true")
            page.locator(".pb-cinema-spot-nav button").last.tap()
            cameras = page.locator(".pb-cinema-cam-pills button")
            cameras.nth(1).tap()
            cameras.first.tap()
            route.select_option("4")
            expect(clock).to_contain_text("06:40")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            # Tapping outside the visible area can auto-scroll in Playwright.
            # Check the actual hit target at rest as well.
            targets = page.locator(".voyage-panel :is(button,select,input), "
                                   ".pb-cinema-top button, .pb-cinema-spot button")
            blocked = targets.evaluate_all("""elements => elements.filter(el => {
              const r = el.getBoundingClientRect();
              return !el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
            }).map(el => el.className || el.tagName)""")
            assert not blocked, (width, height, blocked)
            toggle.tap()
            page.locator(".pb-cinema-controls > button").nth(1).tap()
            expect(route).to_be_hidden()
            page.locator(".pb-cinema-clean-dock button").first.tap()
            expect(route).to_be_visible()
        page.locator(".pb-cinema-top .pb-cinema-exit").tap()
        expect(page.locator(".pb-cinema-layer")).to_have_count(0)
        expect(route).to_have_value("4")
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=5173)
    run(parser.parse_args().port)
