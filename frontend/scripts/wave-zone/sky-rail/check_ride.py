"""Measure one uninterrupted trip on a local Vite dev server, without a backend.
Run: python check_ride.py http://127.0.0.1:5189 1024 768 2
Requires Playwright and Chrome. The touch profile uses the host GPU.
"""
import json
import math
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

origin = sys.argv[1].rstrip("/")
assert urlsplit(origin).hostname in ("localhost", "127.0.0.1")
width, height, ratio = map(int, sys.argv[2:5])
touch = ratio > 1
errors = []
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
    page = browser.new_page(viewport={"width": width, "height": height},
                            device_scale_factor=ratio, is_mobile=touch, has_touch=touch)
    page.on("pageerror", lambda error: errors.append(str(error)[:300]))
    page.on("console", lambda msg: errors.append(msg.text[:300]) if
            msg.type == "error" and ("THREE." in msg.text or "WebGL" in msg.text) else None)
    page.route("**/*", lambda route: route.continue_() if
               route.request.url.startswith(origin + "/") and
               not route.request.url.startswith(origin + "/api/") else route.abort())
    page.goto(origin + "/wave-zone/rail", wait_until="domcontentloaded")
    page.wait_for_function("window.__rail && document.querySelector('.sr[data-phase=riding]')", timeout=90000)
    page.wait_for_timeout(3500)
    print(browser.version, width, height, ratio, flush=True)
    print(page.evaluate("""() => {
      const rail = window.__rail, info = rail.renderer.info, gl = rail.renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const reset = info.reset.bind(info);
      rail.hold(true); rail.seek(0); rail.guide();
      const times = window.rideTimes = [];
      info.reset = () => {
        times.push(document.timeline.currentTime);
        reset();
      };
      rail.hold(false);
      return [debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), window.__railMetrics, info.memory];
    }"""), flush=True)
    for start in range(0, 380, 30):
        page.wait_for_timeout(min(30, 380-start)*1000)
        print(page.evaluate("""() => [rideTimes.length, document.querySelector('.sr-line time').textContent,
            __railMetrics.fps, __railMetrics.triangles, __rail.renderer.info.memory]"""), flush=True)
    page.wait_for_function("rideTimes.at(-1)-rideTimes[0]>=380000", timeout=8000)
    times = page.evaluate("rideTimes")
    assert page.locator(".sr[data-idle]").count() == 1
    assert page.locator(".sr-view").evaluate("c=>c.width>0 && c.height>0")
    browser.close()

deltas = [b-a for a,b in zip(times, times[1:]) if a-times[0]<380000]
seconds = [0]*380
for t in times:
    sec = int((t-times[0])/1000)
    if sec < 380:
        seconds[sec] += 1
ordered = sorted(deltas)
for name,start,end in [("surface",0,250), ("reef",250,290), ("cavern",290,330), ("home",330,380)]:
    group = sorted(b-a for a,b in zip(times,times[1:]) if start*1000 <= a-times[0] < end*1000)
    print(json.dumps(dict(chapter=name, mean=1000*len(group)/sum(group),
                          min_fps=min(seconds[start:end]), worst_ms=max(group),
                          p95=group[math.ceil(.95*len(group))-1],
                          p99=group[math.ceil(.99*len(group))-1])))
print(json.dumps(dict(frames=len(deltas), mean=1000*len(deltas)/sum(deltas),
                      p95=ordered[math.ceil(.95*len(deltas))-1],
                      p99=ordered[math.ceil(.99*len(deltas))-1], worst_ms=max(deltas),
                      min_fps=min(seconds), below_50=[(s,n) for s,n in enumerate(seconds) if n<50],
                      min_per_30s=[min(seconds[i:i+30]) for i in range(0,380,30)], errors=errors)))
assert not errors
