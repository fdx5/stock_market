"""Measure the development /market-bubbles scene with local board snapshots.

python scripts/bench-bubbles.py --port 5316 --fixtures path/to/snapshots
Expects a board-{market}.json snapshot. No backend is needed. Touch viewports use the host GPU.
"""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


SAMPLE = """async ({seconds, touch, uncapped}) => {
  const e = window.__bubble;
  const canvas = e.canvas;
  const gl = canvas.getContext('webgl2');
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable';
  // With VSync off, force a real GPU round trip. Without this the browser
  // can discard frames and report just the command submission rate.
  const pixel = new Uint8Array(4);
  // Drain commands already queued by the uncapped warm-up before timing.
  const sync = () => gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const beforeSync = performance.now();
  if (uncapped) sync();
  const warmupSyncMs = performance.now() - beforeSync;
  const original = e.events.onFrame;
  const drag = e.drag;
  if (!drag) throw Error('pointer missed the leading bubble');
  const bounds = e.stage.getBoundingClientRect();
  const stamps = [];
  let last = e.splashes.cursor, contacts = 0, heldFrames = 0;
  const start = performance.now();
  try {
    // Timestamp after WebGL submission, including frames spent in the input path.
    e.events.onFrame = () => {
      original?.();
      if (uncapped) sync();
      const now = performance.now();
      const t = (now - start) / 1000;
      stamps.push(now);
      if (last !== e.splashes.cursor) contacts++;
      last = e.splashes.cursor;
      if (e.fluid.held) heldFrames++;
      const x = bounds.left + bounds.width * (.53 + .44 * Math.sin(3.4*t));
      const y = bounds.top + bounds.height * (.48 + .39 * Math.sin(5.2*t));
      e.stage.dispatchEvent(new PointerEvent('pointermove', {
        pointerType: touch ? 'touch' : 'mouse', pointerId: drag.id, buttons: 1,
        isPrimary:true, clientX:x, clientY:y, bubbles:true
      }));
    };
    await new Promise(resolve => setTimeout(resolve, seconds*1000+80));
  } finally {
    e.events.onFrame = original;
  }
  const counts = Array.from({length: seconds}, (_,i) =>
      stamps.filter(s => Math.floor((s-start)/1000) === i).length);
  const dt = stamps.slice(1).map((s,i) => s-stamps[i]).sort((a,b) => a-b);
  if (!contacts || heldFrames < .9 * stamps.length || gl.isContextLost())
    throw Error('no continuous collision workload');
  const p = q => Number(dt[Math.ceil(q*dt.length)-1].toFixed(2));
  return {
    renderer, dpr:devicePixelRatio, buffer:[canvas.width,canvas.height],
    tier:e.tier, contacts, counts, warmupSyncMs,
    fps:Number((1000*dt.length/(stamps.at(-1)-stamps[0])).toFixed(2)),
    min:Math.min(...counts), p95:p(.95), p99:p(.99), max:p(1)
  };
}"""


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--market", choices=["kospi", "kosdaq", "nasdaq"], default="kospi")
    parser.add_argument("--require-logos", action="store_true", help="require all 20 logos with external requests blocked")
    parser.add_argument("--seconds", type=int, default=10)
    parser.add_argument("--fixtures", type=Path, required=True)
    parser.add_argument("--uncapped", action="store_true", help="separate throughput check without VSync")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    board = (args.fixtures / f"board-{args.market}.json").read_bytes()

    def local(route):
        url = urlsplit(route.request.url)
        if not route.request.url.startswith(origin + "/"):
            return route.abort()
        if url.path == "/api/market/board":
            return route.fulfill(body=board, content_type="application/json")
        if url.path.startswith("/api/") or route.request.method != "GET":
            return route.fulfill(status=204)
        return route.continue_()

    flags = ["--mute-audio", "--enable-gpu"]
    if args.uncapped:
        flags += ["--disable-frame-rate-limit", "--disable-gpu-vsync"]
    with sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome", args=flags)
        for w, h, dpr in [(1440, 900, 1), (390, 844, 3), (820, 1180, 2), (844, 390, 3)]:
            touch = dpr > 1
            page = browser.new_page(viewport=dict(width=w, height=h), has_touch=touch,
                                    is_mobile=touch, device_scale_factor=dpr, locale="ko-KR")
            page.route("**/*", local)
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.on("console", lambda msg: errors.append(msg.text)
                    if msg.type == "error" and "WebGL" in msg.text else None)
            page.goto(origin + f"/market-bubbles?market={args.market}", wait_until="domcontentloaded")
            page.wait_for_function("window.__bubble?.orbs.length === 20")
            page.wait_for_timeout(2600)
            if args.require_logos:
                page.wait_for_function("""window.__bubble.orbs.every(o =>
                  o.logoTex?.image instanceof HTMLImageElement && o.logoTex.image.naturalWidth > 0)""")
            point = page.evaluate("""() => {
              const e=window.__bubble, a=e.screenAnchor(0), rect=e.stage.getBoundingClientRect();
              return {x:a.x+rect.left, y:a.y+rect.top};
            }""")
            if touch:
                cdp = page.context.new_cdp_session(page)
                cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [point]})
            else:
                page.mouse.move(**point)
                page.mouse.down()
            page.wait_for_function("window.__bubble.drag", timeout=2000)
            metrics = page.evaluate(SAMPLE, dict(seconds=args.seconds, touch=touch, uncapped=args.uncapped))
            if touch:
                cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            else:
                page.mouse.up()
            page.wait_for_timeout(450)
            assert page.evaluate("!window.__bubble.fluid.held && !document.querySelector('.ob-scrim')")
            assert not errors, errors
            assert page.evaluate("""() => {
              const c = window.__bubble.canvas;
              return Math.abs(c.width - c.clientWidth * devicePixelRatio) < 1 &&
                     Math.abs(c.height - c.clientHeight * devicePixelRatio) < 1;
            }""")
            print(json.dumps(dict(market=args.market, width=w, height=h, uncapped=args.uncapped, **metrics)), flush=True)
            page.close()
        browser.close()


if __name__ == "__main__":
    run()
