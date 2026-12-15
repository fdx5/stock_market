"""Check the actual forest dataset, cancellation, orientation and draw budgets.
Run with a Vite dev server. python check_woodland.py http://127.0.0.1:5194
"""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

origin = sys.argv[1].rstrip("/")
assert urlsplit(origin).hostname in ("127.0.0.1", "localhost")
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
    page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True,
                            has_touch=True, device_scale_factor=3)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)[:200]))
    page.on("console", lambda m: errors.append(m.text[:300]) if
            m.type == "error" and ("WebGL" in m.text or "THREE." in m.text) else None)
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/")
               and not r.request.url.startswith(origin + "/api/") else r.abort())
    page.goto(origin + "/wave-zone/rail", wait_until="domcontentloaded")
    page.wait_for_function("window.__rail && document.querySelector('.sr[data-phase=riding]')", timeout=90000)
    print(page.evaluate("""async () => {
      const {indexWoodland} = await import('/src/neo/waveZone/skyRail/forest.ts');
      const {inflate} = await import('/src/neo/waveZone/skyRail/land.ts');
      const ctrl = new AbortController(), {land} = __rail;
      __rail.hold(true);
      const raw = await inflate('trees.bin', 0, ctrl.signal);
      const start = performance.now();
      const {count,list,all,next} = await indexWoodland(raw, land, ctrl.signal);
      const ms = performance.now()-start;
      const seen = new Set();
      for(const {first,box} of list) {
        for(let i=first;i!==-1;i=next[i]){
          if(i<0 || i>=count || seen.has(i)) throw Error("cell overlap");
          const x=all[i*4], y=all[i*4+1], z=all[i*4+2], h=all[i*4+3];
          if (Math.abs(x-box.center.x)>40.01 || Math.abs(z-box.center.z)>40.01 ||
              !Number.isFinite(y+h) || h<=0 || Math.abs(land.heightAt(x,z)-.68-y)>.1)
            throw Error("invalid tree");
          seen.add(i);
        }
      }
      if(seen.size*5 !== raw.length) throw Error("missing tree");
      ctrl.abort();
      let stopped = false, invalid = false;
      try { await indexWoodland(raw, land, ctrl.signal) } catch(e) { stopped = e.name === 'AbortError' }
      try { await indexWoodland(raw.subarray(0, 9), land, new AbortController().signal) }
      catch(e) { invalid = e.message.includes('Incomplete') }
      if(!stopped || !invalid) throw Error("invalid load accepted");
      return {count,blocks:list.length,ms,stopped,invalid};
    }"""))
    for w, h in [(390, 844), (844, 390)]:
        page.set_viewport_size(dict(width=w, height=h))
        for second in [16, 42, 56, 132, 152, 225]:
            page.evaluate("s=>{__rail.seek(s);__rail.guide()}", second)
            page.wait_for_timeout(800)
            print(second, page.evaluate("""() => {
              const seen = new Set();
              for(const mesh of __rail.scene.children.filter(m=>m.name.startsWith('Sky Rail woodland'))){
                const geo = mesh.geometry, a = geo.attributes.place;
                if(geo.instanceCount > a.count) throw Error("pool overflow");
                for(let i=0; i<geo.instanceCount; i++){
                  const key=a.getX(i)+','+a.getZ(i);
                  if(seen.has(key)) throw Error("duplicate tree");
                  seen.add(key);
                }
              }
              const {fps, width, height, triangles}=__railMetrics;
              return {fps,width,height,triangles,trees:seen.size};
            }"""))
    browser.close()
    assert not errors, errors
