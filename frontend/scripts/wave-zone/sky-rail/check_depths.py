"""Check entry links, the two glass-tube stops and cell reuse on a local Vite server.
Usage: python check_depths.py http://127.0.0.1:5197 [touch]
"""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


origin = sys.argv[1].rstrip("/")
assert urlsplit(origin).hostname in ("localhost", "127.0.0.1")
touch = "touch" in sys.argv[2:]
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
    viewport = dict(width=390, height=844) if touch else dict(width=1920, height=1080)
    page = browser.new_page(viewport=viewport, locale="ko-KR", device_scale_factor=3 if touch else 1,
                            is_mobile=touch, has_touch=touch)
    page.on("pageerror", lambda error: errors.append(str(error)[:240]))
    page.on("console", lambda msg: errors.append(msg.text[:240]) if msg.type == "error"
            and ("WebGL" in msg.text or "THREE." in msg.text) else None)
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin+"/")
               and not r.request.url.startswith(origin+"/api/") else r.abort())
    first = "cavern" if touch else "reef"
    page.goto(origin + "/wave-zone/rail?chapter=" + first, wait_until="domcontentloaded")
    page.wait_for_function("window.__rail && document.querySelector('.sr[data-phase=riding]')", timeout=90000)
    page.locator(".sr-track button[aria-current][data-stop=" + first + "]").wait_for(timeout=6000)
    print(page.evaluate("""async () => {
      const { chapters, rideSeconds, timeAtDistance, progressAt, pointAt } =
        await import('/src/neo/waveZone/skyRail/route.ts');
      const at = id => timeAtDistance(chapters.find(c=>c.id===id).s);
      if(rideSeconds!==380 || Math.abs(at('reef')-250)>.001 || Math.abs(at('cavern')-290)>.001)
        throw Error('invalid timetable');
      const point = __rail.air.eye.value.clone();
      let previous=0, low=0, dive=0, rise=0;
      for(let i=0;i<=800;i++){
        const t=250+i*.1;
        const {s,v}=progressAt(t), y=pointAt(s,point).y;
        if(y>-7) throw Error("exposed tube "+t);
        if(i>0){
          dive=Math.min(dive,(y-previous)*10/v);
          rise=Math.max(rise,(y-previous)*10/v);
        }
        low=Math.min(low,y);previous=y;
      }
      if(low>-170 || dive>-.84 || rise<.80) throw Error("missing trench");

      const {width,height} = __railMetrics;
      return {low,dive,rise,reef:at('reef'),cavern:at('cavern'),rideSeconds,width,height};
    }"""), flush=True)
    if touch:
        page.set_viewport_size(dict(width=844, height=390))
    for stop in ("reef", "cavern", "return"):
        page.mouse.move(65, 65)
        button = page.locator(".sr-track button[data-stop="+stop+"]")
        if touch:
            button.tap()
        else:
            button.click()
        page.locator(".sr-track button[aria-current][data-stop="+stop+"]").wait_for(timeout=3000)
        assert int(page.locator(".sr-altitudes b").inner_text()) > 0
    page.evaluate("__rail.hold(true)")
    # Exercise every habitat twice with identical poses. No new geometry or
    # texture allocation should be needed on the second pass.
    memories = []
    for lap in range(2):
        for t in [247,254,261,270,275,279,283,287,295,304,312,321,328,331,346]:
            page.evaluate("""async t => {
              const r=__rail;
              r.seek(t);
              if(t===275 || t===283 || t===304) r.orbit(2.46,.28,23,68);
              else { r.look(0,.06,68); r.guide(); }
              for(let i=0;i<5;i++) await new Promise(requestAnimationFrame);
              const cells = r.scene.children.filter(m=>m.name==="Sky Rail mineral vault" && m.visible);
              if(t>248 && t<332 && (!cells.length || cells.length>8)) throw Error('invalid cell count');
              if((t===275 || t===283 || t===304) && !r.car.leadCar.visible) throw Error('hidden exterior');
              if(!r.air.eye.value.toArray().every(Number.isFinite)) throw Error('invalid camera');
            }""", t)
        memories.append(page.evaluate("__rail.renderer.info.memory"))
    print("Repeated trips", memories, flush=True)
    assert memories[0] == memories[1], memories
    assert not errors, errors
    browser.close()
