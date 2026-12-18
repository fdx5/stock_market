"""Run with Vite on localhost. Keep market data, analytics and YouTube offline."""
import os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

origin = "http://127.0.0.1:" + os.getenv("CHRISTMAS_PORT", "5188")
requests = []


def route(req):
    url = urlparse(req.request.url)
    if url.hostname == "www.youtube.com":
        requests.append(url.path)
    if url.hostname == "127.0.0.1" and not url.path.startswith("/api/"):
        req.continue_()
    elif url.path.startswith("/api/"):
        req.fulfill(json={})
    else:
        req.fulfill(body="", content_type="application/javascript")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
    p = browser.new_page(viewport={"width": 1440, "height": 850})
    p.route("**/*", route)
    p.add_init_script("""
      window.YT = {Player: class {
        constructor(frame, {events}) {
          this.events = events;
          window.carousel = this;
          window.played = [];
          this.id = frame.src.split('/embed/')[1].split('?')[0];
          queueMicrotask(() => events.onReady({target:this}));
        }
        setVolume() {}
        emit(data) { this.events.onStateChange({data, target:this}); }
        playVideo() {
          if (window.blockFirstPlay) {
            window.blockFirstPlay = false;
            this.events.onAutoplayBlocked();
            return;
          }
          window.played.push(this.id);
          this.emit(1);
        }
        loadVideoById(id) { this.id = id; this.playVideo(); }
        pauseVideo() { this.emit(2); }
        destroy() { window.disposed = true; }
      }};
    """)
    p.goto(origin + "/christmas", wait_until="domcontentloaded")
    p.wait_for_selector("[data-spin=true]")
    assert p.evaluate("window.played.length === 1")
    assert p.locator(".cv-frame iframe").count() == 1
    assert p.evaluate("""async () => {
      const {carols,totalSeconds} = await import('/src/neo/christmas/carols.ts');
      const {NEO_GROUPS} = await import('/src/neo/navigation.ts');
      const {MOBILE_MENU_GROUPS} = await import('/src/neo/mobileMenuModel.ts');
      return totalSeconds === 7200 && carols.length === 45 &&
        [NEO_GROUPS,MOBILE_MENU_GROUPS].every(groups =>
          groups.find(g => g.id === 'explore').links.at(-1)[0] === '/christmas');
    }""")
    p.locator(".cv-list").click()
    assert p.locator(".cv-queue > div button").count() == 45
    assert len([path for path in requests if path.startswith("/embed/")]) == 1
    p.locator(".cv-list").click()
    assert p.evaluate("""async () => {
      const {carols} = await import('/src/neo/christmas/carols.ts');
      for (const song of carols) {
        if (window.carousel.id !== song.id) return false;
        window.carousel.emit(0);
      }
      return window.played.length === 46 && window.played.at(-1) === carols[0].id;
    }""")
    p.locator(".cv-play").click()
    p.wait_for_selector("[data-spin=false]")
    p.locator(".cv-play").click()
    p.wait_for_selector("[data-spin=true]")
    p.locator(".cv-list").click()
    for width, height in [(1440,850), (768,1024), (844,390), (390,844), (320,568)]:
        p.set_viewport_size({"width":width, "height":height})
        assert p.evaluate("""() => {
          const box = sel => document.querySelector(sel).getBoundingClientRect();
          const f = box('.cv-frame iframe');
          return f.width >= 200 && f.height >= 200 && f.top >= 0 && f.bottom <= innerHeight &&
            ['.cv-queue','.cv-deck'].every(sel => {
              const r = box(sel);
              return r.top >= f.bottom || r.left >= f.right || r.bottom <= f.top;
            });
        }"""), (width, height)
    p.locator(".cv-home").click()
    p.wait_for_function("window.disposed === true")
    assert not p.locator(".cv-frame").count()
    p.add_init_script("window.blockFirstPlay = true")
    p.goto(origin + "/christmas/", wait_until="domcontentloaded")
    p.locator(".cv-now small").filter(has_text="▶").wait_for()
    assert p.evaluate("window.played.length === 0")
    p.locator(".cv-play").click()
    p.wait_for_selector("[data-spin=true]", state="attached")
    assert p.evaluate("window.played.length === 1")
    p.locator(".cv-video button").click()
    p.wait_for_function("window.disposed === true")
    assert not p.locator(".cv-frame").count()
    browser.close()
    print("Christmas navigation, autoplay, blocked playback recovery, full queue, repeat, layout and teardown passed.")
