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
          this.at = Number(new URL(frame.src).searchParams.get("start"));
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
        loadVideoById(id) { this.id = id; this.at = 0; this.playVideo(); }
        seekTo(at) { this.at = at; }
        getCurrentTime() { return this.at; }
        pauseVideo() { this.emit(2); }
        destroy() { window.disposed = true; }
      }};
    """)
    p.goto(origin + "/christmas", wait_until="domcontentloaded")
    p.wait_for_selector(".cv-now [data-spin=true]")
    assert p.evaluate("window.played.length === 1")
    assert p.locator(".cv-frame iframe").count() == 1
    assert p.evaluate("""async () => {
      const {videoId,chapters,mixLength} = await import('/src/neo/christmas/carols.ts');
      const {NEO_GROUPS} = await import('/src/neo/navigation.ts');
      const {MOBILE_MENU_GROUPS} = await import('/src/neo/mobileMenuModel.ts');
      return mixLength === 11317 && videoId === 'XEUjTGfuCdA' && chapters.length === 17 &&
        [NEO_GROUPS,MOBILE_MENU_GROUPS].every(groups =>
          groups.find(g => g.id === 'explore').links.at(-1)[0] === '/christmas');
    }""")
    p.locator(".cv-list").click()
    assert p.locator(".cv-queue > div button").count() == 17
    assert len([path for path in requests if path.startswith("/embed/")]) == 1
    p.locator(".cv-queue > div button").nth(2).click()
    p.wait_for_function("window.carousel.at === 368")
    p.locator(".cv-list").click()
    p.locator(".cv-queue > div").hover()
    p.mouse.wheel(0, 180)
    p.wait_for_function("window.carousel.at > 368", timeout=5000)
    p.keyboard.press("Escape")
    p.locator(".cv-list").click()
    p.locator(".cv-queue > div button").last.click()
    p.wait_for_function("window.carousel.at === 2658")
    p.locator(".cv-controls button").last.click()
    p.wait_for_function("window.carousel.at === 0")
    p.evaluate("window.carousel.emit(0)")
    assert p.evaluate("window.played.at(-1) === 'XEUjTGfuCdA'")
    assert len(p.context.pages) == 1
    p.locator(".cv-play").click()
    p.wait_for_selector(".cv-now [data-spin=false]")
    p.locator(".cv-play").click()
    p.wait_for_selector(".cv-now [data-spin=true]")
    # Another tab or window in front must not stop the music (Chrome reports both as hidden).
    p.evaluate("""() => { window.setHidden = v => {
      Object.defineProperty(document, 'hidden', {configurable:true, get:() => v});
      document.dispatchEvent(new Event('visibilitychange'));
    }; window.pauses = 0; const stop = carousel.pauseVideo;
      carousel.constructor.prototype.pauseVideo = function() { window.pauses++; stop.call(this); }; }""")
    playing = lambda: p.locator(".cv-now [data-spin=true]").count() == 1
    p.evaluate("setHidden(true)")
    p.wait_for_timeout(300)
    assert playing() and p.evaluate("pauses === 0")
    # A phone pauses the media itself: it resumes when the page is back.
    p.evaluate("carousel.emit(2)")
    p.wait_for_selector(".cv-now [data-spin=false]")
    p.evaluate("setHidden(false)")
    p.wait_for_selector(".cv-now [data-spin=true]")
    p.evaluate("carousel.emit(2); setHidden(true); setHidden(false)")
    p.wait_for_selector(".cv-now [data-spin=true]")
    # The visitor's own pause stays paused.
    p.locator(".cv-play").click()
    p.evaluate("setHidden(true); setHidden(false)")
    p.wait_for_timeout(300)
    assert not playing()
    p.locator(".cv-play").click()
    p.wait_for_selector(".cv-now [data-spin=true]")
    # A playback fault reopens the stream where it was; an unavailable video does not.
    p.evaluate("carousel.at = 500")
    p.wait_for_timeout(900)
    p.evaluate("window.old = carousel; carousel.events.onError({data:5, target:carousel})")
    p.wait_for_function("carousel !== old && carousel.at === 500")
    p.wait_for_selector(".cv-now [data-spin=true]")
    # A stream stuck in buffering is reopened too.
    p.evaluate("window.old = carousel; carousel.emit(3)")
    p.wait_for_function("carousel !== old && carousel.at === 500", timeout=16000)
    p.wait_for_selector(".cv-now [data-spin=true]")
    p.evaluate("window.old = carousel; carousel.events.onError({data:150, target:carousel})")
    p.wait_for_timeout(500)
    assert p.evaluate("carousel === old")
    p.locator(".cv-play").click()
    p.wait_for_selector(".cv-now [data-spin=true]")
    p.locator(".cv-list").click()
    for width, height in [(1440,850), (768,1024), (844,390), (390,844), (320,568)]:
        p.set_viewport_size({"width":width, "height":height})
        assert p.evaluate("""() => {
          const box = sel => document.querySelector(sel).getBoundingClientRect();
          const host = document.querySelector('.cv-audio');
          const f = box('.cv-frame iframe');
          // The player is hidden from visitors (owner, 12-18) but keeps its full size to play.
          return !document.querySelector('.cv-video') && getComputedStyle(host).opacity === '0' &&
            getComputedStyle(host).pointerEvents === 'none' && f.width >= 200 &&
            ['.cv-queue','.cv-deck'].every(sel => box(sel).width > 0);
        }"""), (width, height)
    p.locator(".cv-home").click()
    p.wait_for_function("window.disposed === true")
    assert not p.locator(".cv-frame").count()
    p.add_init_script("window.blockFirstPlay = true")
    p.goto(origin + "/christmas/", wait_until="domcontentloaded")
    p.locator(".cv-now small").filter(has_text="▶").wait_for()
    assert p.evaluate("window.played.length === 0")
    p.locator(".cv-play").click()
    p.wait_for_selector(".cv-now [data-spin=true]", state="attached")
    assert p.evaluate("window.played.length === 1")
    assert p.evaluate("getComputedStyle(document.querySelector('.cv-audio')).opacity === '0'")
    browser.close()
    print("Christmas navigation, autoplay, blocked playback recovery, full queue, repeat, layout and teardown passed.")
