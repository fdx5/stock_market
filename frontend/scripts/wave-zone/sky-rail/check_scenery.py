"""Verify the deployed geometry locally in Vite with no API or third-party requests.
Run with python check_scenery.py http://127.0.0.1:5195
"""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

origin = sys.argv[1].rstrip("/")
assert urlsplit(origin).hostname in ("localhost", "127.0.0.1")
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
    page = browser.new_page(viewport=dict(width=390, height=844), device_scale_factor=3,
                            is_mobile=True, has_touch=True)
    errors = []
    page.on("pageerror", lambda err: errors.append(type(err).__name__))
    page.on("console", lambda m: errors.append("WebGL") if m.type == "error" and
            ("WebGL" in m.text or "THREE." in m.text) else None)
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin+"/") and
               not r.request.url.startswith(origin+"/api/") else r.abort())
    page.goto(origin + "/wave-zone/rail", wait_until="domcontentloaded")
    page.wait_for_function("window.__rail && document.querySelector('.sr[data-phase=riding]')", timeout=90000)
    print(page.evaluate("""() => {
      const {scene,land,hold,guide} = __rail;
      hold(true); guide();
      const get = name => scene.getObjectByName("Sky Rail "+name);
      const {sheet,position} = get("falls").geometry.attributes;
      const water = get("sea").material.uniforms.pool.value;
      const mask = get("mountains").material.uniforms.drainage.value.image;
      const spray = get("impact spray").geometry;
      if (!spray.instanceCount) throw Error("missing spray");
      const feet = new Set();
      let count=0, main=false, inland=0;
      for(let i=0;i<sheet.count;i++){
        if (i+1<sheet.count && sheet.getX(i)===sheet.getX(i+1)) continue;
        // The final row contains eleven samples across each sheet.
        const x=position.getX(i-5), y=position.getY(i-5), z=position.getZ(i-5);
        const h=Math.max(0,land.heightAt(x,z));
        if (!(y<h && h-y<3)) throw Error("detached contact");
        if (Math.hypot(x-water.x,z-water.y)<.1 && h<.1) main=true;
        if (h>.1) {
          const ix=Math.floor((x/5120+.5)*mask.width), iz=Math.floor(((z+1280)/5120+.5)*mask.height);
          if (!mask.data[iz*mask.width+ix]) throw Error("dry channel");
          inland++;
        }
        feet.add([x,z].join(":")); count++;
      }
      if (!main || !inland || feet.size<35) throw Error("incomplete waterfall coverage");
      return {count,feet:feet.size,inland,main,spray:spray.instanceCount};
    }"""))
    for w, h in [(390, 844), (844, 390)]:
        page.set_viewport_size(dict(width=w, height=h))
        for t in [20, 35, 43, 65, 76, 85, 95, 105, 110, 129, 164, 170, 194, 202]:
            page.evaluate("t=>{__rail.seek(t);__rail.guide()}", t)
            page.wait_for_timeout(820)
            print(t, page.evaluate("""t=>{
              const {width,height,fps} = __railMetrics;
              const get = name => __rail.scene.getObjectByName("Sky Rail "+name).geometry;
              for(const name of ["rock and glacier shelves","cabins","vacuum portals","guide halos"]){
                const g=get(name);
                for(const attr of Object.values(g.attributes)) {
                  if(attr.isInstancedBufferAttribute && g.instanceCount>attr.count) throw Error("instance overflow");
                }
              }
              if(t===76 && !get("rock and glacier shelves").instanceCount) throw Error("missing ice shelves");
              if (t>=170) {
                const mesh=__rail.scene.getObjectByName("Sky Rail city");
                const {form,cut}=mesh.geometry.attributes;
                const count=mesh.geometry.instanceCount, types=new Set();
                if (!count || count>form.count || count>cut.count) throw Error("city instance bounds");
                for(let i=0;i<count;i++) {
                  types.add(cut.getX(i));
                  if (Math.min(form.getX(i),form.getY(i))<5) throw Error("narrow roof");
                }
                if(types.size<3) throw Error("missing building styles");
              }
              return {width,height,fps};
            }""", t))
        # Check both swept ends of the train and return to the front view.
        for yaw in [2.45, 0.44, -1.7]:
            page.evaluate("a=>{__rail.seek(20);__rail.orbit(a,.22,23,62)}", yaw)
            page.wait_for_timeout(680)
            assert page.evaluate("""() => ["lead car","car 2","car 3"].every((name,i)=>{
              const m=__rail.scene.getObjectByName("Sky Rail "+name);
              const {position,coach}=m.geometry.attributes;
              return m.visible && coach.count===position.count && coach.getX(0)===i+1;
            })""")
        page.evaluate("__rail.look(0,.05);__rail.guide()")
        page.wait_for_timeout(360)
        assert page.evaluate("!__rail.car.leadCar.visible")
    page.evaluate("__rail.city.quotes([{label:'TEST',value:123,change:0.7}])")
    page.wait_for_function("__rail.scene.getObjectByName('Sky Rail quotes').visible")
    page.evaluate("__rail.city.quotes([])")
    page.wait_for_function("!__rail.scene.getObjectByName('Sky Rail quotes').visible")
    browser.close()
    assert not errors, errors
