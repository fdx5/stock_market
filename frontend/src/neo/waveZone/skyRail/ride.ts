import * as THREE from "three";
import { onPageSeenChange, pageUnseen } from "../../../pageCovered";
import type { MarketSelection, WaveIndexQuote } from "../marketWindows";
import type { SkyMode } from "../ocean";
import { air, updateAir } from "./air";
import { buildClouds } from "./clouds";
import { buildFrame } from "./frame";
import { bakeNoise2D, bakeNoise3D } from "./gpu";
import { inflate, loadLand } from "./land";
import { chapters, frameAt, gateIn, gateOut, rideSeconds, type ChapterId } from "./route";
import { RailMotion } from "./motion";
import { buildSea } from "./sea";
import { buildSky } from "./sky";
import { buildFalls } from "./falls";
import { buildTrack } from "./track";
import { buildCabin, cabinRoom } from "./cabin";
import { buildRider, type BoardMode } from "./rider";
import { buildResidence } from "./residence";
import { loadSkins } from "./surface";
import { buildCoast } from "./coast";
import { buildForest } from "./forest";
import { buildCity } from "./city";
import { buildWonders } from "./wonders";
import { buildTideKites } from "./tideKites";
import { depthKit, diveIn, diveOut, enclosure, floorDepth, lakeDepth, smooth } from "./depthKit";
import { garden } from "./grove";
import { glowfalls } from "./glowfalls";
import { lanterns } from "./lanterns";
import { reef } from "./reef";
import { turtles } from "./turtles";
import { pelagic } from "./pelagic";
import { shoals } from "./shoals";
import { grotto } from "./grotto";
import { immersion } from "./immersion";
import { buildTerrain } from "./terrain";

export type RideStage = "ground" | "sea" | "train" | "shaders" | "ready";
export type RideOptions = {
  lite: number; sky: SkyMode;
  onProgress(progress: number, stage: RideStage, file: string): void;
  onTick(info: { time: number; altitude: number; clearance: number; speed: number; chapter: ChapterId }): void;
  onStock(selection: MarketSelection | null): void;
  onCinema(guiding: boolean): void;
  onArrive(): void;
  onLost(): void;
};

export async function boardRail(canvas: HTMLCanvasElement, options: RideOptions, signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("aborted", "AbortError");
  const mobile = matchMedia("(pointer:coarse)").matches, { lite } = options;
  const maxDpr = lite >= 2 ? 1 : lite ? 1.2 : mobile ? 1.65 : 2;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance" });
  if (!renderer.extensions.has("EXT_color_buffer_float") && !renderer.extensions.has("EXT_color_buffer_half_float")) { renderer.dispose(); throw Error("HDR targets unavailable"); }
  renderer.extensions.has("OES_texture_float_linear");
  renderer.autoClear = false;
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // our own last pass encodes
  const cleanup: (() => void)[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    renderer.setAnimationLoop(null);
    for (const f of cleanup.reverse()) f();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  const manager = new THREE.LoadingManager();
  let stage: RideStage = "ground", shown = .02;
  const report = (p: number, file = "") => { shown = Math.max(shown, p); options.onProgress(shown, stage, file); };
  manager.onProgress = (url, loaded, total) => report(.04 + .74 * loaded / Math.max(total, 34), url.split("?")[0].split("/").pop() ?? "");

  try {
    const pause = () => new Promise<void>(r => setTimeout(r));
    const noise = bakeNoise2D(renderer); air.noiseMap.value = noise.texture; cleanup.push(() => { noise.dispose(); if (air.noiseMap.value === noise.texture) air.noiseMap.value = null; });
    const billows = bakeNoise3D(renderer, mobile ? 64 : 96); cleanup.push(() => billows.dispose());
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(70, 1, .9, 42000);
    // Overlap sky decode with terrain I/O, and keep cleanup valid if either
    // task fails or the visitor leaves during loading.
    const [skyResult, landResult] = await Promise.allSettled([
      buildSky(scene, mobile, manager, signal),
      loadLand(renderer, manager, signal, mobile),
    ]);
    if (skyResult.status === "fulfilled") cleanup.push(skyResult.value.dispose);
    if (landResult.status === "fulfilled") cleanup.push(landResult.value.dispose);
    if (skyResult.status === "rejected") throw skyResult.reason;
    if (landResult.status === "rejected") throw landResult.reason;
    const sky = skyResult.value, land = landResult.value;
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    // Fetch the forest while ground textures and waterfall geometry are in flight.
    // Keep a rejected request handled even if an earlier stage is cancelled.
    const woods = inflate("trees.bin", 0, signal).then(raw => ({ raw }), error => ({ error }));
    const terrain = await buildTerrain(scene, land, mobile, manager, signal); cleanup.push(terrain.dispose);
    const falls = await buildFalls(scene, land, mobile, signal); cleanup.push(falls.dispose);
    terrain.drainage.value = falls.drainage;
    stage = "sea"; report(.5);
    const sea = buildSea(scene, renderer, land, air.probe, mobile, falls.plunge); cleanup.push(sea.dispose);
    const track = buildTrack(scene, mobile); cleanup.push(track.dispose);
    const trees = await woods;
    if ("error" in trees) throw trees.error;
    const forest = await buildForest(scene, land, mobile, signal, trees.raw); cleanup.push(forest.dispose);
    const coast = buildCoast(scene, land, mobile); cleanup.push(coast.dispose);
    const city = buildCity(scene, land, mobile); cleanup.push(city.dispose);
    const kites = buildTideKites(scene, mobile); cleanup.push(kites.dispose);
    const wonders = buildWonders(scene, land, mobile, forest.atlas); cleanup.push(wonders.dispose);
    const skins = import.meta.env.DEV && location.search.includes("noskin") ? undefined : await loadSkins(renderer, mobile, manager, signal); if (skins) cleanup.push(skins.dispose);
    const residence = buildResidence(scene, mobile, skins); cleanup.push(residence.dispose);
    stage = "train"; report(.78);
    const car = buildCabin(scene, land, mobile); cleanup.push(car.dispose);
    const clouds = buildClouds(billows.texture, mobile); cleanup.push(clouds.dispose);
    const frame = buildFrame(renderer, mobile, lite); cleanup.push(frame.dispose);
    // Share rolling stock on layer 1 and the glass guideway on 2.
    // The city, mountains and cloud ray march stay on layer 0.
    const kit = depthKit(scene, land, mobile); cleanup.push(kit.dispose);
    const water = immersion(kit,frame.world); cleanup.push(water.dispose);
    grotto(kit); reef(kit); shoals(kit); pelagic(kit); turtles(kit); lanterns(kit); glowfalls(kit); garden(kit);
    await pause();

    // --- the rider ---
    const cabin = new THREE.Matrix4(), seat = new THREE.PerspectiveCamera(70, 1, .03, 60);
    const rider = buildRider(canvas, seat, car.scene, renderer, cabinRoom, options); cleanup.push(rider.dispose);
    const motion = new RailMotion();
    let active = true, arrived = false, chapter: ChapterId = "depart", skyMode = options.sky;
    let width = 0, height = 0, previous = 0, clock = 40, fov = 70, manual = 0, fade = 0, fadeTo = 1;
    const free = { on: false, position: new THREE.Vector3(), yaw: 0, pitch: 0 };
    const frustum = new THREE.Frustum(), product = new THREE.Matrix4();

    const fit = () => {
      const box = canvas.getBoundingClientRect(); if (!box.width || !box.height) return;
      // Supersample fine fins, glass edges and mineral veins on 1x
      // desktop panels. Never decrease the native rendering scale.
      const fine = mobile || lite ? 1 : Math.min(1.25, Math.sqrt(2400 * 1350 / (box.width * box.height)));
      const ratio = Math.min(Math.max(devicePixelRatio, fine), maxDpr);
      const w = Math.round(box.width * ratio), h = Math.round(box.height * ratio);
      if (width === w && height === h) return;
      width = w; height = h;
      renderer.setSize(width, height, false); frame.resize(width, height); clouds.resize(width, height);
      camera.aspect = seat.aspect = box.width / box.height;
    };
    const resize = new ResizeObserver(fit);
    resize.observe(canvas); cleanup.push(() => resize.disconnect());

    const mark = (id: ChapterId) => chapters.find(c => c.id === id)!.s;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let boltAt = -9, boltNext = 0;
    const draw = (dt: number) => {
      renderer.info.reset();
      const { time, speed: v, distance: s } = motion;
      const margin = Math.min(s-diveIn,diveOut-s);
      frameAt(s, cabin);
      clock += dt; air.clock.value = clock; fade += Math.sign(fadeTo - fade) * Math.min(Math.abs(fadeTo - fade), dt * 1.6); frame.tone.fade.value = fade;
      const lens = rider.update(dt, clock, time, s, v, cabin, wonders.whaleAt); fov = manual || lens;
      camera.fov = seat.fov = fov; seat.updateProjectionMatrix(); seat.updateMatrixWorld();
      if (free.on) { camera.position.copy(free.position); camera.rotation.set(free.pitch, free.yaw, 0, "YXZ"); camera.updateMatrixWorld(); }
      else if (rider.exterior) { rider.applyExterior(cabin, camera, smooth(margin,-84,0)); }
      else {
        camera.matrixWorld.multiplyMatrices(cabin, seat.matrixWorld);
        camera.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale); camera.updateMatrixWorld();
      }
      // Cross the real water surface at the viewer's eye, even in orbit.
      const below = !free.on && margin > -65 && camera.position.y < 0;
      camera.layers.set(below ? 1 : 0);
      camera.far = below ? 275 : 42000;
      camera.updateProjectionMatrix();
      air.eye.value.copy(camera.position);
      updateAir(s, skyMode);
      const near = Math.min(Math.abs(s - gateIn), Math.abs(s - gateOut));
      // Subtle translucent dimensional prism shimmer (never a blinding white screen cut!)
      air.flash.value = free.on ? 0 : Math.max(0, 1 - near / 75) ** 2.2 * .055;
      // Storm inside the cloud deck: distant sheet lightning stays inside the cloud banks.
      const altitude = camera.position.y;
      const storm = !calm && s > mark("summit") + 600 && s < mark("clouds") + 500 && altitude > 240 && altitude < 540;
      if (storm && clock > boltNext) { boltAt = clock; boltNext = clock + 5.8 + Math.random() * 4.6; clouds.bolt.set(camera.position.x + (Math.random() - .5) * 700, 300 + Math.random() * 150, camera.position.z + (Math.random() - .5) * 700, 0); }
      const since = clock - boltAt;
      clouds.bolt.w = !calm && since > 0 && since < 1.2 ? .065*Math.sin(Math.PI*since/1.2)**2 : 0;
      product.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(product);
      if (below) {
        const vault = enclosure(s);
        air.fill.value.set(.036,.23-.15*vault,.39-.19*vault);
        air.keyLight.value.set(.45,.93-.44*vault,1.2);
        air.horizon.value.set(.012,.155-.12*vault,.24-.13*vault);
        air.fogDensity.value=.0012;
        kit.update(s,height,fov);
        track.update(s,v,camera,height,frustum);
        car.update(s,v,cabin,height,fov);
        frame.tone.warp.value=0;
        renderer.setRenderTarget(frame.world); renderer.clear(true,true,false); renderer.render(scene,camera);
        water.draw(renderer,camera,frame.main);
        // Attenuate transparent objects at their own distance, keeping the
        // depth of the solid landscape for occlusion, then reset for the cab.
        camera.layers.set(2);
        renderer.render(scene,camera);
        renderer.clearDepth();
      } else {
        city.update(height, fov, time); city.show(air.cosmic.value < .92);
        if (air.cosmic.value < .92) city.select(frustum);
        const within = (a: number, b: number, soft: number) => Math.max(0, Math.min(1, (s - a) / soft, (b - s) / soft));
        kites.update(time, s);
        wonders.update(s, time, v, cabin, camera, height, { snow: .8 * within(mark("summit") - 300, mark("clouds") + 320, 260), dust: within(gateIn - 140, gateOut + 140, 110), ember: .26 * within(gateOut + 10, mark("harbour") + 280, 180) });
        forest.select(camera); coast.update(clock, height, fov, frustum); track.update(s, v, camera, height, frustum);
        // Slight peripheral shading at speed. No radial blur.
        frame.tone.warp.value = free.on || calm ? 0 : THREE.MathUtils.damp(frame.tone.warp.value, THREE.MathUtils.smoothstep(v, 48, 83), 4, dt);
        car.update(s, v, cabin, height, fov); sky.update(renderer, camera); sea.update(clock); sea.select(camera.position, frustum); terrain.select(camera.position, frustum);
        renderer.setRenderTarget(frame.world); renderer.clear(true, true, false); renderer.render(scene, camera);
        clouds.render(renderer, camera, frame.depthTexture);
        frame.composite(camera, clouds);
      }
      if (!free.on && !rider.exterior) { renderer.setRenderTarget(frame.main); renderer.render(car.scene, seat); }
      frame.present();
      return { s, v };
    };

    const deltas = new Float32Array(120); let cursor = 0, filled = 0, told = 0, slowAvg = 16.7, level = 0, stepAt = 0;
    const metrics = { fps: 0, p95: 0, calls: 0, triangles: 0, width: 0, height: 0 };
    (window as unknown as { __railMetrics?: typeof metrics }).__railMetrics = metrics;
    const tick = (now: number) => {
      if (!width || !active) return;
      const ms = previous ? now - previous : 16.7; previous = now;
      const dt = Math.min(.1, ms / 1000);
      if (motion.advance(ms / 1000) && !arrived) { arrived = true; options.onArrive(); }
      const { s, v } = draw(dt);
      deltas[cursor] = ms; cursor = (cursor + 1) % 120; filled = Math.min(120, filled + 1);
      // Keeping 60 fps on tablets and phones: adjust distant vegetation only. Keep the selected output size.
      if (mobile && motion.moving && ms < 250) {
        slowAvg += (ms - slowAvg) * .03;
        if (now - stepAt > 2500 && slowAvg > 18.2 && level < 2) {
          level++; stepAt = now; slowAvg = 16.7;
          forest.setDensity(level === 1 ? .72 : .48);
        }
      }
      if (now - told > 200) {
        told = now;
        const sorted = Array.from(deltas.subarray(0, filled)).sort((a, b) => a - b);
        metrics.fps = Math.round(1e4 * filled / sorted.reduce((a, b) => a + b, 0)) / 10; metrics.p95 = sorted[Math.floor(filled * .95)];
        metrics.calls = renderer.info.render.calls; metrics.triangles = renderer.info.render.triangles; metrics.width = width; metrics.height = height;
        for (const c of chapters) if (c.s <= s + 1) chapter = c.id;
        // Read the train floor, never the orbit camera or the rider's eye.
        const altitude = cabin.elements[13];
        const surface = s>=diveIn && s<=diveOut
          ? altitude - Math.min(floorDepth(s),enclosure(s)>.5?lakeDepth(s,altitude):Infinity)
          : Math.max(0, land.heightAt(cabin.elements[12], cabin.elements[14]));
        options.onTick({ time: motion.time, altitude, clearance: Math.max(0, altitude - surface), speed: v, chapter });
      }
    };
    let lost = false;
    const visibility = () => { previous = 0; renderer.setAnimationLoop(!active || pageUnseen() || lost ? null : tick); };
    cleanup.push(onPageSeenChange(visibility));
    const onLost = (e: Event) => { e.preventDefault(); lost = true; visibility(); options.onLost(); };
    canvas.addEventListener("webglcontextlost", onLost); cleanup.push(() => canvas.removeEventListener("webglcontextlost", onLost));

    stage = "shaders"; report(.82);
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    // Pre-compile EVERY shader and object in one single upfront pass (even initially hidden objects) so ZERO hitches occur mid-ride!
    residence.showBoard(rider.windows.texture, true);
    car.setExterior(true);
    city.show(true);
    camera.layers.enable(1); camera.layers.enable(2);
    await Promise.race([Promise.all([renderer.compileAsync(scene, camera), renderer.compileAsync(car.scene, seat)]), new Promise(r => setTimeout(r, 12000))]);
    car.setExterior(false);
    // Exercise the actual offscreen targets and full-screen passes before
    // starting the clock. compileAsync alone misses the clouds and bloom.
    fit();
    if (!signal.aborted && width) {
      for (const at of [262,283,304,316,323,0]) {
        motion.seek(at,true); draw(0); await pause();
        if (signal.aborted) throw new DOMException("aborted","AbortError");
      }
      rider.settle(); clouds.cut();
    }
    report(.96);
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    visibility();
    stage = "ready"; report(1);

    const api = {
      start() { previous = 0; motion.seek(0, false); fadeTo = 1; },
      /** Instant seamless chapter jump — zero fade-to-black loading screen! */
      seek(t: number) { motion.seek(THREE.MathUtils.clamp(t, 0, rideSeconds - 1)); arrived = false; clouds.cut(); rider.settle(); },
      leave() { fadeTo = 0; },
      setActive(on: boolean) {
        active = on;
        if (on) { fade = 0; fadeTo = 1; previous = 0; }
        visibility();
      },
      setBoard(v: BoardMode) { rider.setBoard(v); }, moveBoard() { rider.moveBoard(); },
      setIndices(v: WaveIndexQuote[]) { rider.setIndices(v); city.quotes(v.map(q => ({ ...q, us: !/^KOS/.test(q.label) }))); },
      setCinema: rider.setCinema, setStick: rider.setStick, setSeated: rider.setSeated,
      setExterior(on: boolean) { rider.setExterior(on); car.setExterior(on); },
      setPaused(v: boolean) { motion.setPaused(v); },
      setSky(v: SkyMode) { skyMode = v; },
      dispose,
    };
    if (import.meta.env.DEV) (window as unknown as { __rail?: object }).__rail = {
      renderer, scene, land, air, car, city,
      seek(t: number) { motion.seek(t); clouds.cut(); }, hold(v: boolean) { motion.seek(motion.time, v); },
      rider, look(yaw: number, pitch: number, f = fov) { rider.setExterior(false); car.setExterior(false); rider.look(yaw, pitch); manual = f; },
      orbit(yaw: number, pitch: number, dist = 23, f = 68) { free.on = false; car.setExterior(true); rider.orbit(yaw, pitch, dist); manual = f; },
      guide() { rider.settle(); rider.setCinema(true); manual = 0; },
      stand(x: number, y: number, z: number) { rider.stand(x, y, z); },
      fly(x: number, y: number, z: number, yaw: number, pitch: number, s?: number) { free.on = true; free.position.set(x, y, z); free.yaw = yaw; free.pitch = pitch; if (s !== undefined) motion.seek(s); clouds.cut(); },
      land2() { free.on = false; },
    };
    return api;
  } catch (error) {
    dispose();
    throw error;
  }
}
export type Ride = Awaited<ReturnType<typeof boardRail>>;
