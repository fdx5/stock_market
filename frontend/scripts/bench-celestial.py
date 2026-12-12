"""Measure submitted WebGL frames with Playwright and Chrome on a local preview.

python scripts/bench-celestial.py --port 5288 --seconds 10
The two touch viewports use the computer's GPU, not mobile hardware.
"""
import argparse
import json
from playwright.sync_api import sync_playwright


SAMPLE = """
async seconds => {
  const canvas = document.querySelector('.sky-stage canvas');
  const gl = canvas.getContext('webgl2');
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable';
  const original = gl.drawElements;
  const stamps = [];
  let last = -1;
  let frame = 0;
  // Count at most one indexed draw per animation frame. A stopped or
  // offscreen renderer must not be counted as a 60 fps animation.
  gl.drawElements = function(...args) {
    if (last !== frame) {
      last = frame;
      stamps.push(performance.now());
    }
    return original.apply(this, args);
  };
  try {
    const start = performance.now();
    await new Promise(resolve => {
      const tick = () => {
        frame++;
        if (performance.now() - start >= seconds * 1000 + 100) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const counts = Array.from({length:seconds}, (_,i) =>
      stamps.filter(s => Math.floor((s-start)/1000) === i).length);
    const dt = stamps.slice(1).map((s,i) => s-stamps[i]).sort((a,b) => a-b);
    const p = q => Number(dt[Math.ceil(q*dt.length)-1]?.toFixed(2));
    return {
      renderer, dpr: devicePixelRatio, buffer:[canvas.width,canvas.height],
      fx: document.documentElement.dataset.fx, counts,
      fps:Number((1000*dt.length/(stamps.at(-1)-stamps[0])).toFixed(2)),
      min:Math.min(...counts), p95:p(.95), p99:p(.99), max:p(1)
    };
  } finally {
    gl.drawElements = original;
  }
}
"""

def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--seconds", type=int, default=10)
    args = parser.parse_args()
    with sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
        for width, height, dpr in [(1536, 1000, 1), (390, 844, 3), (820, 1180, 2)]:
            page = browser.new_page(viewport={"width": width, "height": height},
                                    device_scale_factor=dpr, is_mobile=dpr > 1, has_touch=dpr > 1)
            page.goto(f"http://127.0.0.1:{args.port}/pulse-board", wait_until="domcontentloaded")
            page.wait_for_selector('.sky-stage canvas[style*="opacity: 1"]')
            page.wait_for_selector('.sky-grid button')
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            for view in ("board", "film", "orbit") if dpr == 1 else ("board", "film"):
                if view == "film":
                    page.keyboard.press("c")
                if view == "orbit":
                    page.locator(".pb-cinema-cam-pills button").nth(1).click()
                page.wait_for_timeout(1500)
                stats = page.evaluate(SAMPLE, args.seconds)
                print(json.dumps(dict(width=width, height=height, view=view, **stats)), flush=True)
            page.close()
        browser.close()


if __name__ == "__main__":
    run()
