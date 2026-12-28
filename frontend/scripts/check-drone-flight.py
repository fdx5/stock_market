"""Run against a local frontend with isolated, read-only geometry fixtures.

python scripts/check-drone-flight.py --port 5173 --lat 37.50067 --lon 127.03647
Prints per-leg presented frames and memory after forced GC. Retain each run's
JSON output for comparison. A stable heap alone does not prove absence of leaks.
"""
import argparse
import bisect
import json
from urllib.parse import urlencode

from playwright.sync_api import sync_playwright


def cadence(times):
    intervals = sorted(b - a for a, b in zip(times, times[1:]))
    if not intervals or times[-1] - times[0] < 1000:
        raise RuntimeError("Insufficient rendered frames")
    return {
        "fps": round(1000 * len(intervals) / (times[-1] - times[0]), 1),
        "worst1s": min(bisect.bisect_left(times, t + 999.9) - i
                       for i, t in enumerate(times) if t <= times[-1] - 1000),
        "p95ms": round(intervals[int(.95 * len(intervals))], 1),
        "p99ms": round(intervals[int(.99 * len(intervals))], 1),
        "maxms": round(intervals[-1], 1),
    }


def memory_review(samples, after, meta):
    """Flag regressions for investigation; a threshold breach alone is not proof of a leak."""
    failures = []
    if after["worldRetained"] or after["rendererRetained"]:
        failures.append("retained-scene")
    if any(not m["worldRetained"] or not m["rendererRetained"]
           or m.get("mode") != "tidewater-webgpu" or m.get("gpuLost") for m in samples):
        failures.append("renderer-transition")
    if meta["renderer"] != "tidewater-webgpu":
        failures.append("initial-renderer")
    for m in samples:
        if m["duplicateBytes"] > m["copyBudget"]:
            failures.append("geometry-copies")
        if m["tiles"] is not None and m["tiles"] > m["tileBudget"]:
            failures.append("tile-cap")
        if m["landmarkLoads"] > m["siteBudget"] or m["landmarkUpgrades"] > 2:
            failures.append("landmark-inflight")
    if after["workers"] > 4:
        failures.append("workers-after-exit")
    if after["backingMiB"] > 64 or after["heapMiB"] > 96:
        failures.append("memory-after-exit")
    if any(m["backingMiB"]<=0 for m in [*samples,after]):
        failures.append("missing-buffer-measurement")
    # Exclude the first two returns while building detail populates.
    # Monitor both peak and trend, including equal viewpoints on later returns.
    tail = samples[3:]
    for name,tolerance in [("heapMiB",24),("backingMiB",96),("textures",24),("workers",5)]:
        values = [m[name] for m in tail if m[name] is not None]
        if len(values)>=4 and all(b>=a for a,b in zip(values,values[1:])) and values[-1]-values[0]>tolerance:
            failures.append(name+"-late-growth")
    return {"memoryChecks":sorted(set(failures)), "returns":len(samples)-1,
            "peakBackingMiB":max(m["backingMiB"] for m in samples),
            "peakHeapMiB":max(m["heapMiB"] for m in samples),
            "maxCopyMiB":round(max(m["duplicateBytes"] for m in samples)/1048576,2),
            "settledWorkers":after["workers"]}


def measure(page, cycles=6):
    cdp = page.context.new_cdp_session(page)
    page.wait_for_function("() => window.__drone?.world && window.__holoNative?.frameNo > 0", timeout=100000)
    page.wait_for_timeout(36000)
    page.evaluate("""() => {
      let last=0;
      window.samples=[];
      window.gpuFailure=false;
      window.watchFlight=[new WeakRef(__drone.world),new WeakRef(__holoNative)];
      function observe(t){
        const f=window.__holoNative?.frameNo;
        if(!f || document.querySelector('.re-holo-stage')?.dataset.renderer!=='tidewater-webgpu')window.gpuFailure=true;
        if(f>last){last=f; samples.push(t)}
        if(f)requestAnimationFrame(observe);
      }
      requestAnimationFrame(observe);
    }""")

    def memory():
        cdp.send("HeapProfiler.collectGarbage")
        heap = cdp.send("Runtime.getHeapUsage")
        counts = page.evaluate("""() => {
          const [world,renderer]=watchFlight.map(o=>o.deref());
          const hq=world?.o?.hq;
          const sites=Array.from(world?.landmarks?.loaded?.values()??[]);
          let duplicateBytes=0,photoShells=0;
          for(const tile of world?.tiles.values()??[])duplicateBytes+=tile.batch?.mesh?.userData.copyBytes??0;
          const photo=m=>!!m?.userData?.surveyPhoto;
          for(const mesh of renderer?.meshes?.keys()??[]){
            const mat=mesh.material;
            if(Array.isArray(mat)?mat.some(photo):photo(mat))photoShells++;
          }
          return {worldRetained:!!world,rendererRetained:!!renderer,tiles:world?.tiles.size,
            mode:document.querySelector('.re-holo-stage')?.dataset.renderer??null,
            gpuLost:!!window.gpuFailure,duplicateBytes,photoShells,
            copyBudget:(hq?48:16)*1048576,tileBudget:hq?68:36,siteBudget:hq?2:1,
            landmarkLoads:sites.filter(e=>e.state==='loading').length,
            landmarkUpgrades:world?.landmarks?.asking??0,
            landmarks:sites.length,atlases:sites.filter(e=>e.atlasReady).length,
            signs:world?.businessSigns.stats(),meshes:renderer?.meshes.size,textures:renderer?.textures.size,
            pending:world && [...world.tiles.values()].filter(t=>!!t.admitted).length};
        }""")
        counts["workers"] = len(page.workers)
        counts["heapMiB"] = round(heap["usedSize"] / 1048576, 1)
        counts["backingMiB"] = round(heap.get("backingStorageSize", 0) / 1048576, 1)
        return counts

    def leg(x, yaw, moving):
        page.evaluate("""([x,a,m])=>{
          const d=__drone,f=d.flight;
          f.place(x,0,d.world.groundAt(x,0),m?65:82,a);
          f.tilt=m?-.32:-.35;
          if(m){f.setAutoSpeed(72);f.setAutopilot(true)}
          window.samples=[];
        }""", [x, yaw, moving])
        page.wait_for_timeout(15000 if moving else 10500)
        return cadence(page.evaluate("()=>samples"))

    meta = page.evaluate("""()=>{const n=__holoNative;return {
      canvas:[n.canvas.width,n.canvas.height],quality:n.quality.name,
      viewport:[innerWidth,innerHeight],pixelRatio:n.canvas.width/innerWidth,
      renderer:document.querySelector('.re-holo-stage').dataset.renderer
    }}""")
    print(json.dumps({**meta, "chrome": page.context.browser.version}), flush=True)
    legs = [leg(0, 1.55, True), leg(-270, 1.55 + 3.141592653589793, True)]
    print(json.dumps({"out": legs[0], "back": legs[1]}), flush=True)
    measurements = []
    for i in range(cycles + 1):
        if i:
            legs.extend([leg(-820, 1.55, False), leg(0, 1.55, False)])
        measurements.append(memory())
        print(json.dumps({"return": i, "memory": measurements[-1], "segments": legs[-2:]}), flush=True)
    page.keyboard.press("Escape")
    page.wait_for_timeout(3800)
    print(json.dumps({"exit": memory()}), flush=True)
    page.wait_for_timeout(10000)
    after = memory()
    review = memory_review(measurements, after, meta)
    print(json.dumps({"settled": after, **review}), flush=True)
    return (min(leg["worst1s"] for leg in legs) >= 50
            and not review["memoryChecks"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--lat", type=float, required=True)
    parser.add_argument("--lon", type=float, required=True)
    parser.add_argument("--cycles", type=int, default=6, help="820 m return trips after cruise")
    args = parser.parse_args()
    if args.cycles < 2:
        parser.error("at least two return trips are required")
    query = urlencode(dict(lat=args.lat, lon=args.lon, dronedebug=1, weather="clear", hour=12, ads="off"))
    with sync_playwright() as engine:
        browser = engine.chromium.launch(channel="chrome", args=["--enable-gpu", "--mute-audio"])
        tab = browser.new_page(viewport={"width": 1200, "height": 800}, service_workers="block")
        tab.route("**/*", lambda route: route.continue_() if route.request.method in
                  ("GET", "HEAD", "OPTIONS") else route.abort())
        errors = []
        # Escape opens the property map. Separate errors on the destination
        # from flight errors, without logging URLs, API payloads or stacks.
        def record_error(_):
            path = tab.url.split("?", 1)[0].rstrip("/")
            errors.append("flight" if path.endswith("/drone-explore") else
                          "map" if path.endswith("/realestate-map") else "other")

        tab.on("pageerror", record_error)
        tab.goto(f"http://127.0.0.1:{args.port}/drone-explore?{query}", wait_until="domcontentloaded")
        passed = measure(tab, args.cycles)
        print(json.dumps({"pageErrors": len(errors),
                          "errorsByPage": {key: errors.count(key) for key in sorted(set(errors))}}))
        browser.close()
        if not passed or errors:
            raise SystemExit(1)
