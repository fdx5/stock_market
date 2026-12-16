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
      const {pointAt, rideSeconds, peakKmh, peakAltitude, routeLength, progressAt} = await import('/src/neo/waveZone/skyRail/route.ts');
      const a = window.__rail.air.eye.value.clone(), b = a.clone();
      for (const fps of [30, 60, 120]) {
        pointAt(0,a);
        let peak=0, altitude=0, total=0, error=0;
        for(let i=1;i<=rideSeconds*fps;i++){
          pointAt(progressAt(i/fps).s,b);
          const ds=a.distanceTo(b), kmh=ds*fps*3.6;
          error=Math.max(error,Math.abs(kmh-progressAt((i-.5)/fps).v*3.6));
          peak=Math.max(peak,kmh);
          altitude=Math.max(altitude,b.y);
          total+=ds;
          a.copy(b);
        }
        if (Math.abs(total-routeLength)>.1 || error>.1 || Math.round(altitude)!==peakAltitude ||
            peak>500 || Math.round(peak)!==peakKmh || peakKmh!==500) throw Error("route calibration " + fps);
      }
      return "3D distances, altitude and peak speed verified at 30/60/120 Hz";
    }"""), flush=True)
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
          for (let frame = 0; m.moving && frame < fps * 8; frame++) {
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
      return "1140 stops, restart and full lap verified";
    }"""), flush=True)

    # Sample heading at display cadence to catch jitter from rounded survey points.
    print(page.evaluate("""async () => {
      const {frameAt, pointAt, progressAt, rideSeconds} = await import('/src/neo/waveZone/skyRail/route.ts');
      const frame = window.__rail.car.leadCar.matrix.clone();
      const position = window.__rail.air.eye.value.clone(), center = position.clone();
      const forward = center.clone(), last = center.clone(), delta = center.clone(), previous = center.clone();
      let squared = 0, peak = 0;
      const frames = rideSeconds * 60;
      for (let i = 0; i <= frames; i++) {
        const {s} = progressAt(i / 60);
        frameAt(s, frame);
        position.setFromMatrixPosition(frame);
        if (position.distanceTo(pointAt(s, center)) > 1e-6 || Math.abs(frame.determinant()-1) > 1e-6)
          throw Error("Invalid car frame at " + i);
        forward.setFromMatrixColumn(frame, 2);
        delta.subVectors(forward, last);
        if (i > 1) {
          const change = delta.distanceTo(previous);
          squared += change * change;
          peak = Math.max(peak, change);
        }
        previous.copy(delta);
        last.copy(forward);
      }
      const rms = Math.sqrt(squared / (frames - 1));
      // Unit direction second differences, not angular velocity. Allow sustained turns.
      if (!(rms < .0004 && peak < .003)) throw Error("Heading jitter " + rms + ", " + peak);
      return {frames, rms, peak};
    }"""), flush=True)

    button = page.locator(".sr-dock button").last
    speed = page.locator(".sr-gauges b").last
    rail = "window.__rail"
    page.evaluate(rail + ".seek(131.8)")
    page.wait_for_function("Number(document.querySelectorAll('.sr-gauges b')[1].textContent) > 200")
    page.wait_for_timeout(500)
    button.tap()
    values = []
    for _ in range(16):
        page.wait_for_timeout(500)
        values.append(int(speed.inner_text()))
    print("km/h", values, page.evaluate("window.__railMetrics"), flush=True)
    assert values[0] > values[6] > values[-1] == 0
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
