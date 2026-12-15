"""Verify manual braking and resuming with Chrome on an isolated Vite server.
Usage: python check_stop.py http://127.0.0.1:5189
"""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

origin = sys.argv[1].rstrip("/")
assert urlsplit(origin).hostname in ("localhost", "127.0.0.1")
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
    page = browser.new_page(viewport={"width": 390, "height": 844},
                            device_scale_factor=3, is_mobile=True, has_touch=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)[:180]))
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/")
               and not r.request.url.startswith(origin + "/api/") else r.abort())
    page.goto(origin + "/wave-zone/rail", wait_until="domcontentloaded")
    page.wait_for_function("window.__rail && document.querySelector('.sr[data-phase=riding]')", timeout=90000)

    # Exercise transitions along the entire route, independent of device refresh rate.
    print(page.evaluate("""async () => {
      const { RailMotion } = await import('/src/neo/waveZone/skyRail/motion.ts');
      const { progressAt, rideSeconds } = await import('/src/neo/waveZone/skyRail/route.ts');
      const m = new RailMotion();
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      for (let start = .5; start < rideSeconds; start += 1) {
        let end = 0;
        for (const fps of [24, 60, 120]) {
          m.seek(start, false);
          m.setPaused(true);
          for (let frame = 0; m.moving && frame < fps * 6; frame++) {
            const {speed, time, distance} = m;
            m.advance(1/fps);
            check(m.speed <= speed && m.speed >= 0, "brake speed " + start);
            check(m.time >= time && m.distance >= distance, "reversal " + start);
          }
          check(!m.moving && m.speed === 0, "incomplete stop " + start);
          check(Math.abs(progressAt(m.time).s - m.distance) < .001, "route drift " + start);
          check(!end || Math.abs(end-m.distance) < .001, "refresh dependence " + start);
          end = m.distance;
          m.advance(10);
          check(m.distance === end, "parked drift");
          m.setPaused(false);
          m.advance(.016);
          check(m.speed < .1, "abrupt start " + start);
        }
      }
      m.seek(0, false);
      check(!m.advance(rideSeconds-1) && m.advance(1) && m.time===0, "lap timing");
      return "900 stops, restart and full lap verified";
    }"""), flush=True)

    button = page.locator(".sr-dock button").last
    speed = page.locator(".sr-gauges b").last
    rail = "window.__rail"
    page.evaluate(rail + ".seek(142)")
    page.wait_for_function("Number(document.querySelectorAll('.sr-gauges b')[1].textContent) > 200")
    page.wait_for_timeout(500)
    button.tap()
    values = []
    for _ in range(12):
        page.wait_for_timeout(500)
        values.append(int(speed.inner_text()))
    print("km/h", values, page.evaluate("window.__railMetrics"), flush=True)
    assert values[0] > values[4] > values[-1] == 0
    assert values == sorted(values, reverse=True)
    pos = rail + ".car.leadCar.matrix.elements.slice(12,15)"
    stopped = page.evaluate(pos)
    page.wait_for_timeout(700)
    assert page.evaluate(pos) == stopped
    button.tap()
    page.wait_for_timeout(1800)
    launch = int(speed.inner_text())
    assert 0 < launch < values[0] and page.evaluate(pos) != stopped
    button.tap()
    page.wait_for_timeout(1100)
    braking = int(speed.inner_text())
    assert 0 < braking < launch
    button.tap()
    page.wait_for_timeout(600)
    assert 0 < int(speed.inner_text()) < values[0]
    page.wait_for_timeout(4100)
    assert int(speed.inner_text()) > braking
    assert not errors, errors
    browser.close()
