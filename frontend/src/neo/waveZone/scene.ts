import * as THREE from "three";
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { onPageSeenChange, pageUnseen } from "../../pageCovered";
import { courtFloorHeight, insideResidence, seaDrop, seaPush, seaScale, windowFace } from "./roomDimensions";
import { floorReflection } from "./floorReflection";
import { contactShade } from "./contactShade";
import { buildInterior, furnitureBounds, seatedEye } from "./interior";
import { buildOcean } from "./ocean";
import { buildMarketPanorama, ringCenter } from "./marketPanorama";
import type { PanoramaMarket } from "./marketWindows";
import { buildMediaAtrium } from "./mediaAtrium";
import type { TideEvent } from "./tideSignals";
import { buildCoastalGarden } from "./coastalGarden";
import { buildRailGate, railGatePoint } from "./railGate";
import { buildHeadland } from "./headland";
import { buildMarketWindows, panelCenter, panelHeight, panelWidth, panelZ, windowControlsAnchor, type MarketSelection } from "./marketWindows";

const STAND_EYE = 2.22;
// Keep the panoramic LED board fitted cleanly inside the center glass bay (between mullions and under
// the crossbar) identically whether standing or seated on the sofa.
const LED_WINDOW_SCALE = .64;

export type WaveLoadStage = "init" | "ocean" | "assets" | "shaders" | "ready";
export type WaveLoadFile = {
  name: string;
  kind: "3D" | "TEX";
  done: boolean;
};
export type WaveLoadProgress = {
  progress: number;
  stage: WaveLoadStage;
  loaded: number;
  total: number;
  files: WaveLoadFile[];
};

export function enterRoom(
  canvas: HTMLCanvasElement,
  status: (s: string) => void,
  lost: () => void,
  select: (stock: MarketSelection | null) => void,
  controls: HTMLDivElement,
  onPanorama: (visible: boolean) => void,
  onMarket: (name: PanoramaMarket) => void,
  onWest: (west: boolean) => void,
  onZoomChange?: (zoom: number) => void,
  newsOverlay?: HTMLDivElement | null,
  onLoadProgress?: (info: WaveLoadProgress) => void,
  onTide?: (event: TideEvent) => void,
  lite = 0,
  /** Near or away from the Sky Rail gate, or a click on it. */
  onGate?: (event: "near" | "away" | "board") => void,
) {
  const mobile = matchMedia("(pointer:coarse)").matches;
  // lite 1: this device lost the GPU context at full quality; drop the canvas multisample
  // buffers and the top level of >1K textures. lite 2: lost it again; >512 textures and
  // a 1.3 pixel ratio. Each step is taken only after the one before failed here.
  const maxDpr = lite >= 2 ? Math.min(1.3, mobile ? 1.6 : 2) : mobile ? 1.6 : 2.0;
  const halveAbove = lite >= 2 ? 512 : 1024;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lite, alpha: false, powerPreference: "high-performance" });
  renderer.info.autoReset = false;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  // Static shadow-map caching: crisp 2048px soft shadows baked once + on GLB load = 0ms per-frame shadow cost!
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const markShadowDirty = () => { renderer.shadowMap.needsUpdate = true; };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1c30);

  const camera = new THREE.PerspectiveCamera(78, 1, 0.04, 4000);
  camera.rotation.order = "YXZ";
  function arrive(west: boolean) {
    if (west) {
      camera.position.set(-16.8, STAND_EYE, -3.15);
      camera.lookAt(ringCenter);
    } else {
      camera.position.set(1.22, STAND_EYE, 5.32);
      camera.lookAt(0, panelCenter(LED_WINDOW_SCALE) - .4, panelZ);
    }
    camera.updateMatrixWorld();
  }
  arrive(false);
  const returnPoint = camera.position.clone();
  const returnRotation = camera.rotation.clone();

  const skylight = new THREE.HemisphereLight(0x99bfed, 0x785441, .39);
  const moonFill = skylight.color.clone(), duskFill = new THREE.Color(0xffb99d);
  const tealFill = new THREE.Color(0x71d5ef), violetFill = new THREE.Color(0xb49bff);
  scene.add(skylight);
  const nightLight = new THREE.Color(0x9ecbff), sunsetLight = new THREE.Color(0xffbf9a);
  const moon = new THREE.DirectionalLight(0x9ecbff, 0.62);
  moon.position.set(12, 8.8, -24);
  moon.castShadow = true;
  moon.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  moon.shadow.camera.near = 2;
  moon.shadow.camera.far = 72;
  moon.shadow.camera.left = -28;
  moon.shadow.camera.right = 18;
  moon.shadow.camera.top = 18;
  moon.shadow.camera.bottom = -16;
  moon.shadow.bias = -0.00055;
  moon.shadow.normalBias = 0.028;
  moon.shadow.radius = 3.2;
  scene.add(moon);

  // Track real Three.js texture + GLB loading progress and first GPU warmup frames for the entry loader.
  const loadingManager = new THREE.LoadingManager();
  let assetsDone = false, readyEmitted = false, warmupFrames = 0;
  // Visit both side galleries too. Linking programs alone does not prepare
  // instanced geometry, reflection passes and the first draw of each finish.
  const warmupYaw = [Math.PI, -Math.PI/2, Math.PI/2, 0];
  let lastProgress = 0, loadedCount = 0, totalCount = 0;
  const activeFiles = new Map<string, WaveLoadFile>();
  const doneFiles: WaveLoadFile[] = [];
  const shortAssetName = (raw: string) => {
    const clean = raw.split("?")[0].split("#")[0];
    const parts = clean.split("/");
    return parts[parts.length - 1] || raw;
  };
  const fileKind = (name: string): WaveLoadFile["kind"] => (/\.glb$/i.test(name) ? "3D" : "TEX");
  const snapshotFiles = (): WaveLoadFile[] => {
    // Show active (in-flight) files first (3D GLBs prioritized), then most recently completed files (max 4 rows).
    const active = Array.from(activeFiles.values()).sort((a, b) => (a.kind === "3D" ? -1 : 0) - (b.kind === "3D" ? -1 : 0));
    const list: WaveLoadFile[] = [];
    const seen = new Set<string>();
    for (const item of active) {
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      list.push(item);
      if (list.length >= 4) return list;
    }
    for (let i = doneFiles.length - 1; i >= 0 && list.length < 4; i--) {
      const item = doneFiles[i];
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      list.push(item);
    }
    return list;
  };
  const emitLoad = (progress: number, stage: WaveLoadStage) => {
    const next = Math.max(lastProgress, Math.min(1, progress));
    lastProgress = next;
    onLoadProgress?.({ progress: next, stage, loaded: loadedCount, total: totalCount, files: snapshotFiles() });
  };
  loadingManager.onStart = (url, loaded, total) => {
    loadedCount = loaded;
    totalCount = total;
    const name = shortAssetName(url);
    activeFiles.set(url, { name, kind: fileKind(name), done: false });
    emitLoad(lastProgress, lastProgress < 0.2 ? "ocean" : "assets");
  };
  loadingManager.onProgress = (url, loaded, total) => {
    loadedCount = loaded;
    totalCount = total;
    const name = shortAssetName(url);
    activeFiles.delete(url);
    doneFiles.push({ name, kind: fileKind(name), done: true });
    const ratio = total > 0 ? loaded / total : 0;
    const stage: WaveLoadStage = ratio < 0.45 ? "ocean" : ratio < 0.95 ? "assets" : "shaders";
    emitLoad(0.18 + ratio * 0.72, stage);
  };
  loadingManager.onLoad = () => {
    activeFiles.clear();
    assetsDone = true;
    emitLoad(0.92, "shaders");
  };
  const loadSafetyTimer = window.setTimeout(() => {
    if (!assetsDone) {
      assetsDone = true;
      emitLoad(0.94, "shaders");
    }
  }, 15000);
  emitLoad(0.10, "init");

  const ocean = buildOcean(scene, renderer, mobile, loadingManager);
  // Ocean-side shaders place vertices in world space themselves; they read the drop as a define.
  scene.traverse((object) => {
    const material = (object as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
    if (material && (material as THREE.ShaderMaterial).isShaderMaterial
        && (material.vertexShader.includes("SEA_DROP") || material.fragmentShader.includes("SEA_DROP"))) {
      material.defines = { ...material.defines, SEA_DROP: seaDrop.toFixed(2), SEA_PUSH: seaPush.toFixed(2), SEA_SCALE: seaScale.toFixed(3) };
      material.needsUpdate = true;
    }
  });
  const gardenGround = new THREE.Group();
  gardenGround.position.set(0, -seaDrop, -seaPush);
  gardenGround.scale.setScalar(seaScale);
  scene.add(gardenGround);
  const garden = buildCoastalGarden(gardenGround as unknown as THREE.Scene, markShadowDirty, loadingManager);
  const headlandClock = { value: 0 };
  const headland = buildHeadland(scene, -.96 * seaScale - seaDrop, headlandClock,
    garden.rock, ocean.resources.mood, ocean.resources.field, loadingManager);
  ocean.resources.ridge.value = headland.profile;
  const interior = buildInterior(scene, renderer, camera, markShadowDirty, loadingManager);
  const disposeReflection = floorReflection(scene, renderer, interior.floorRoughness);
  const windows = buildMarketWindows(scene, status, "KOSPI", renderer);
  windows.setDisplayScale(LED_WINDOW_SCALE);
  const gate = buildRailGate(scene, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  let atGate = false, paused = false;
  const atrium = buildMediaAtrium(scene, mobile, onTide);
  const panorama = buildMarketPanorama(scene, windows.texture, Math.min(12, renderer.capabilities.getMaxAnisotropy()), onMarket);
  let viewing = false, west = false, stockOpen = false;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let playing = !calm;
  emitLoad(0.18, "ocean");

  // 60fps-tuned HDR Post-processing: hardware 4x MSAA + silky mipmap Bloom + ACES Filmic + subtle Vignette
  let composer: EffectComposer | null = null;
  let useComposer = false;
  if (renderer.extensions.has("EXT_color_buffer_float")) {
    try {
      const comp = new EffectComposer(renderer, {
        frameBufferType: THREE.HalfFloatType,
        multisampling: mobile ? 0 : 4,
      });
      comp.addPass(new RenderPass(scene, camera));
      const bloom = new BloomEffect({
        mipmapBlur: true,
        luminanceThreshold: 0.96,
        luminanceSmoothing: 0.36,
        intensity: 0.54,
        radius: 0.74,
      });
      const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
      const vignette = new VignetteEffect({ offset: 0.36, darkness: 0.38 });
      comp.addPass(new EffectPass(camera, contactShade(camera), bloom, tone, vignette));

      composer = comp;
      useComposer = true;
      renderer.toneMapping = THREE.NoToneMapping;
    } catch (err) {
      console.warn("Wave Zone postprocessing fallback", err);
    }
  }

  // Queue the room and ocean programs while network requests are still in
  // flight. The final compile below also picks up asynchronous GLB materials.
  if (renderer.extensions.has("KHR_parallel_shader_compile")) {
    const target = renderer.getRenderTarget();
    if (composer) renderer.setRenderTarget(composer.inputBuffer);
    try { renderer.compile(scene, camera); }
    finally { renderer.setRenderTarget(target); }
  }

  // Prime materials outside the entry view while the loading overlay is up. Match the
  // composer's linear framebuffer so the first turn can reuse the same shader variants.
  // The work is spread over frames: compiling every program, then uploading ~470 MB of
  // textures with their mipmaps and the first shadowed frame all in one submission is
  // what made iPad Safari (Metal) drop the WebGL context before the room appeared.
  let preparedViews = false;
  let uploads: THREE.Texture[] | null = null;
  // Estimated bytes uploaded per frame under the loader; one texture always goes.
  const uploadBudget = mobile ? 24 << 20 : 96 << 20;
  const textureBytes = (t: THREE.Texture) => {
    const img = t.image as { width?: number; height?: number } | undefined;
    return (img?.width || 1) * (img?.height || 1) * 4 * (t.generateMipmaps ? 4 / 3 : 1);
  };
  const halve = (t: THREE.Texture) => {
    // Lite only: large textures drop their top level (what a smaller GPU can hold).
    const img = t.image as (HTMLImageElement | ImageBitmap | HTMLCanvasElement) & { width: number; height: number };
    const isImage = (typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement)
      || (typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap);
    if (!isImage || Math.max(img.width, img.height) <= halveAbove) return;
    const c = document.createElement("canvas");
    c.width = Math.max(1, img.width >> 1); c.height = Math.max(1, img.height >> 1);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, c.width, c.height);
    if (typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap) img.close();
    t.image = c;
    t.needsUpdate = true;
  };
  function prepareViews() {
    const target = renderer.getRenderTarget();
    if (useComposer && composer) renderer.setRenderTarget(composer.inputBuffer);
    try {
      if (!uploads) {
        renderer.compile(scene, camera);
        // compile() links programs but does not upload the material maps on the
        // rear gallery or garden until the camera first turns toward them.
        const textures = new Set<THREE.Texture>();
        const add = (value: unknown) => {
          if (value instanceof THREE.Texture && value.image && !value.isRenderTargetTexture
              && !(value as THREE.VideoTexture).isVideoTexture) textures.add(value);
        };
        scene.traverse(object => {
          if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
          for (const material of ([] as THREE.Material[]).concat(object.material)) {
            for (const map of Object.values(material)) add(map);
            const uniforms = (material as THREE.ShaderMaterial).uniforms;
            if (uniforms) for (const u of Object.values(uniforms)) add(u?.value);
          }
        });
        uploads = [...textures];
        return;
      }
      let spent = 0;
      while (uploads.length && (spent === 0 || spent < uploadBudget)) {
        const map = uploads.pop()!;
        if (lite) halve(map);
        spent += textureBytes(map);
        renderer.initTexture(map);
      }
    } finally {
      renderer.setRenderTarget(target);
    }
    if (!uploads.length) preparedViews = true;
  }

  const projectedControls = new THREE.Vector3(), cameraSpace = new THREE.Vector3();
  const ledWorldCorners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const placeLedCorners = (scale: number) => {
    const hw = panelWidth * scale * .5, hh = panelHeight * scale * .5, cy = panelCenter(scale);
    ledWorldCorners[0].set(-hw, cy + hh, panelZ);
    ledWorldCorners[1].set( hw, cy + hh, panelZ);
    ledWorldCorners[2].set( hw, cy - hh, panelZ);
    ledWorldCorners[3].set(-hw, cy - hh, panelZ);
  };
  placeLedCorners(LED_WINDOW_SCALE);
  const ledCam = new THREE.Vector3(), ledProj = new THREE.Vector3();
  const ledPts = new Float64Array(8);
  let cssWidth = 0, cssHeight = 0, lastAnchor = "", lastNewsTransform = "";
  const dock = controls.parentElement?.querySelector<HTMLElement>(".wz-dock");
  const events = new AbortController();
  const { signal } = events;
  const pressed = new Set<string>();
  let scenic = false, seated = false, stickX = 0, stickY = 0;
  let zoom = 1, targetZoom = 1, reportedZoom = 1;
  const seatedCenterRot = new THREE.Euler(0, 0, 0, "YXZ");
  // The sofa is 4.7 m from the glass. Fit the entire LED before applying user zoom.
  let ledShown = false, fitX = 0, fitY = 0, lensRise = 0;
  const frameCorner = new THREE.Vector3();

  const baseFov = () => {
    if (scenic) return camera.aspect < .85 ? 84 : 66;
    const aspect = Math.max(.35, camera.aspect);
    if (seated && fitY > 0) {
      // Leave space for the top instruments and both rows of market controls.
      const available = Math.max(.54, 1 - (cssHeight < 540 ? 146 : 218) / cssHeight);
      const half = Math.max(fitY / available, 1.07 * fitX / aspect);
      return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(half)), 40, 102);
    }
    const angle = 2 * Math.atan((seated ? .95 : .66) / aspect);
    return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(angle), seated ? 82 : 76, 102);
  };
  const setFov = () => {
    camera.fov = THREE.MathUtils.clamp(baseFov() / zoom, 18, 102);
    camera.updateProjectionMatrix();
    // Off-axis projection keeps the LED's verticals parallel from the low sofa.
    // Raycasting, news corners and the floor mirror all use the same matrix.
    if (seated && fitY > 0) {
      camera.projectionMatrix.elements[9] = lensRise * camera.projectionMatrix.elements[5] - .055;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
  };
  const reportZoom = (next: number) => {
    const rounded = Math.round(next * 10) / 10;
    if (rounded !== reportedZoom) {
      reportedZoom = rounded;
      onZoomChange?.(rounded);
    }
  };
  const setTargetZoom = (next: number) => {
    targetZoom = THREE.MathUtils.clamp(next, 1, 3.8);
    reportZoom(targetZoom);
  };

  const movement = ["KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  let walk = 0, strafe = 0, turnRate = 0;
  const clear = () => { pressed.clear(); stickX = stickY = walk = strafe = turnRate = 0; };
  canvas.addEventListener("keydown", e => {
    if (movement.includes(e.code)) { e.preventDefault(); pressed.add(e.code); }
  }, { signal });
  canvas.addEventListener("blur", clear, { signal });
  window.addEventListener("keyup", e => pressed.delete(e.code), { signal });
  window.addEventListener("blur", clear, { signal });

  // Multi-pointer tracking supports desktop drag-pan AND mobile 2-finger pinch-to-zoom + pan!
  const pointers = new Map<number, { x: number; y: number }>();
  let primaryId = -1, travel = 0, wasPinch = false, lastPinchDist = 0;
  const look = (dx: number, dy: number) => {
    if (viewing) { panorama.look(dx, dy, cssHeight); return; }
    const sens = 0.006 / (seated ? Math.max(1, zoom) : 1);
    camera.rotation.y -= dx * sens;
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - dy * sens, -1.35, 1.35);
    if (seated) {
      camera.rotation.y = THREE.MathUtils.clamp(camera.rotation.y, -1.05, 1.05);
      camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x, -0.35, 1.08);
    }
  };

  const atriumHit = (x: number, y: number) => west && panorama.hitsExhibit(camera, x, y);
  function setViewing(next: boolean) {
    if (viewing === next) return;
    clear();
    pointers.clear();
    primaryId = -1;
    viewing = next;
    ocean.setActive(!viewing && !pageUnseen());
    if (next) { panorama.setNear(true); panorama.open(); }
    canvas.style.cursor = "";
    select(null);
    onPanorama(next);
    canvas.focus({ preventScroll: true });
  }

  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.focus({ preventScroll: true });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (pointers.size === 1) {
      primaryId = e.pointerId;
      travel = 0;
      wasPinch = false;
    } else if (pointers.size === 2) {
      wasPinch = true;
      const [a, b] = Array.from(pointers.values());
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  }, { signal });

  canvas.addEventListener("pointermove", e => {
    const prev = pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === "mouse" && pointers.size === 0) {
        const box = canvas.getBoundingClientRect();
        if (box.width && box.height) {
          const nx = 2 * (e.clientX - box.left) / box.width - 1;
          const ny = 1 - 2 * (e.clientY - box.top) / box.height;
          const hit = viewing ? panorama.pick(nx, ny) : atriumHit(nx, ny) || windows.hover(camera, nx, ny) || gate.hit(camera, nx, ny);
          canvas.style.cursor = hit ? "pointer" : "";
        }
      }
      return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    prev.x = e.clientX; prev.y = e.clientY;
    if (pointers.size >= 2 && (seated || viewing)) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist > 8 && dist > 8) {
        if (viewing) {
          const box = canvas.getBoundingClientRect();
          panorama.magnify(dist / lastPinchDist, box.width ? (a.x + b.x - 2 * box.left) / box.width - 1 : 0,
            box.height ? 1 - (a.y + b.y - 2 * box.top) / box.height : 0);
        }
        else setTargetZoom(targetZoom * (dist / lastPinchDist));
      }
      lastPinchDist = dist;
      look(dx * .5, dy * .5);
      return;
    }
    if (e.pointerId !== primaryId || wasPinch) return;
    travel += Math.hypot(dx, dy);
    if (travel > 6) look(dx, dy);
  }, { signal });
  canvas.addEventListener("pointerleave", () => {
    windows.clearHover();
    canvas.style.cursor = "";
  }, { signal });

  const releasePointer = (e: PointerEvent, allowClick: boolean) => {
    const wasPrimary = e.pointerId === primaryId;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinchDist = 0;
    if (pointers.size === 1) {
      primaryId = pointers.keys().next().value!;
    } else if (pointers.size === 0) {
      primaryId = -1;
    }
    if (!allowClick || !wasPrimary || wasPinch || travel > 6) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const x = 2 * (e.clientX - box.left) / box.width - 1;
    const y = 1 - 2 * (e.clientY - box.top) / box.height;
    if (!viewing && atriumHit(x, y)) { setViewing(true); return; }
    const stock = viewing ? panorama.pick(x, y) : windows.pick(camera, x, y);
    if (!stock && !viewing && gate.hit(camera, x, y)) onGate?.("board");
    else select(stock);
  };
  canvas.addEventListener("pointerup", e => releasePointer(e, true), { signal });
  canvas.addEventListener("pointercancel", e => releasePointer(e, false), { signal });
  canvas.addEventListener("lostpointercapture", e => releasePointer(e, false), { signal });

  // Mouse wheel / trackpad zoom toward cursor when seated on the sofa!
  canvas.addEventListener("wheel", e => {
    if (viewing) {
      e.preventDefault();
      // Like a web heatmap: the tile under the cursor stays under it while zooming.
      const box = canvas.getBoundingClientRect();
      panorama.magnify(Math.exp(-THREE.MathUtils.clamp(e.deltaY, -250, 250) * .002),
        box.width ? 2 * (e.clientX - box.left) / box.width - 1 : 0, box.height ? 1 - 2 * (e.clientY - box.top) / box.height : 0);
      return;
    }
    if (!seated) return;
    e.preventDefault();
    const prevZoom = targetZoom;
    const factor = Math.exp(-e.deltaY * 0.00145);
    setTargetZoom(targetZoom * factor);
    const box = canvas.getBoundingClientRect();
    if (box.width && box.height && targetZoom > prevZoom) {
      // Gently steer view toward cursor position when zooming in on a stock tile
      const nx = 2 * (e.clientX - box.left) / box.width - 1;
      const ny = 1 - 2 * (e.clientY - box.top) / box.height;
      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      const steer = Math.min(.28, (targetZoom - prevZoom) / targetZoom);
      camera.rotation.y = THREE.MathUtils.clamp(camera.rotation.y - nx * fovRad * .42 * camera.aspect * steer, -1.05, 1.05);
      camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x + ny * fovRad * .42 * steer, -0.35, 1.08);
    } else if (targetZoom <= 1.02) {
      camera.rotation.y = THREE.MathUtils.lerp(camera.rotation.y, seatedCenterRot.y, .35);
      camera.rotation.x = THREE.MathUtils.lerp(camera.rotation.x, seatedCenterRot.x, .35);
    }
  }, { passive: false, signal });

  // Double-click while seated smoothly resets zoom back to full panoramic view
  canvas.addEventListener("dblclick", () => {
    if (viewing) { panorama.resetZoom(); return; }
    if (!seated) return;
    setTargetZoom(1);
    camera.rotation.copy(seatedCenterRot);
  }, { signal });

  const resize = new ResizeObserver(() => {
    const { width, height } = canvas.getBoundingClientRect();
    if (!height || !width) return;
    cssWidth = width;
    cssHeight = height;
    const pr = Math.min(window.devicePixelRatio, maxDpr);
    if (renderer.getPixelRatio() !== pr) renderer.setPixelRatio(pr);
    renderer.setSize(width, height, false);
    if (composer) composer.setSize(width, height, false);
    panorama.resize(width, height);
    camera.aspect = width / height;
    if (seated && ledShown && !scenic) aimSeated();
    else setFov();
  });
  resize.observe(canvas);

  const canStand = (x: number, z: number) =>
    insideResidence(x,z) && !furnitureBounds.some(([left, right, front, back]) =>
      x > left - .2 && x < right + .2 && z > front - .2 && z < back + .2);

  let elapsed = 0, previous = 0;
  // Lightweight rolling 60-frame performance telemetry (zero heap allocations per frame)
  const frameDeltas = new Float32Array(120);
  let frameCursor = 0, frameCount = 0, lastMetricsPush = 0;
  const metrics = {
    fps: 0,
    avgFrameMs: 0,
    p95FrameMs: 0,
    minFps: 0,
    calls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    dpr: renderer.getPixelRatio(),
  };
  (window as unknown as { __waveZoneMetrics?: typeof metrics }).__waveZoneMetrics = metrics;

  function updateMetrics(now: number) {
    if (now - lastMetricsPush > 250 && frameCount >= 8) {
      lastMetricsPush = now;
      let sum = 0;
      const sample = Array.from(frameDeltas.subarray(0, frameCount)).sort((a, b) => a - b);
      for (let i = 0; i < sample.length; i++) sum += sample[i];
      const avg = sum / sample.length;
      const p95 = sample[Math.min(sample.length - 1, Math.floor(sample.length * 0.95))];
      metrics.avgFrameMs = Math.round(avg * 100) / 100;
      metrics.p95FrameMs = Math.round(p95 * 100) / 100;
      metrics.fps = Math.round((1000 / Math.max(1, avg)) * 10) / 10;
      metrics.minFps = Math.round((1000 / Math.max(1, p95)) * 10) / 10;
      metrics.calls = renderer.info.render.calls;
      metrics.triangles = renderer.info.render.triangles;
      metrics.geometries = renderer.info.memory.geometries;
      metrics.textures = renderer.info.memory.textures;
      metrics.dpr = renderer.getPixelRatio();
    }
  }

  function render(now: number) {
    // The opaque entry screen covers the room until its assets settle. Drawing
    // partial batches here would upload and shadow the same room repeatedly.
    if (!assetsDone || !cssWidth || !cssHeight) return;
    renderer.info.reset();
    const rawMs = previous ? now - previous : 16.67;
    const timeScale = import.meta.env.DEV ? (window as unknown as { __waveZoneTimeScale?: number }).__waveZoneTimeScale ?? 1 : 1;
    const dt = previous ? Math.min(.05, rawMs * .001) * timeScale : 0;
    previous = now;
    elapsed += dt;
    if (dt > 0) {
      frameDeltas[frameCursor] = rawMs;
      frameCursor = (frameCursor + 1) % frameDeltas.length;
      if (frameCount < frameDeltas.length) frameCount++;
    }

    const forward = +pressed.has("KeyW") + +pressed.has("ArrowUp") - +pressed.has("KeyS") - +pressed.has("ArrowDown") - stickY;
    const side = +pressed.has("KeyD") + +pressed.has("ArrowRight") - +pressed.has("KeyA") - +pressed.has("ArrowLeft") + stickX;
    if (viewing) {
      if (!stockOpen && (side || forward)) panorama.look(-side * dt * cssHeight, forward * dt * cssHeight * .45, cssHeight);
      panorama.draw(renderer, dt, playing && !stockOpen && !pointers.size, now);
      updateMetrics(now);
      return;
    }
    // Ease the controls before collision checks, including joystick release.
    const length = Math.max(1, Math.hypot(forward, side));
    const response = calm ? 1 : 1 - Math.exp(-dt * 16);
    walk += (forward / length - walk) * response;
    strafe += (side / length - strafe) * response;
    turnRate += (+pressed.has("KeyQ") - +pressed.has("KeyE") - turnRate) * response;
    if (!seated && Math.abs(walk) + Math.abs(strafe) > .001) {
      const step = 5.4 * dt;
      const c = Math.cos(camera.rotation.y), s = Math.sin(camera.rotation.y);
      const p = camera.position;
      const x = p.x + step * (strafe * c - walk * s);
      const z = p.z - step * (strafe * s + walk * c);
      if (canStand(x, p.z)) p.x = x;
      if (canStand(p.x, z)) p.z = z;
    }
    if (!seated) {
      const targetEye = STAND_EYE + courtFloorHeight(camera.position.x, camera.position.z);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, targetEye, 16, dt);
    }
    if (Math.abs(turnRate) > .001) camera.rotation.y += turnRate * dt * 3.3;
    if (Math.abs(targetZoom - zoom) > 0.001) {
      zoom = THREE.MathUtils.damp(zoom, targetZoom, 13, dt);
      if (Math.abs(targetZoom - zoom) <= 0.001) zoom = targetZoom;
      setFov();
    }
    const inWest = camera.position.x < -12.75;
    if (west !== inWest) { west = inWest; panorama.setNear(west); onWest(west); }
    if (!preparedViews) {
      prepareViews();
      // The loader still covers the room; draw nothing until every map is resident.
      if (!preparedViews) return;
    }
    ocean(elapsed);
    // Carry the changing sky onto the room's upward-facing surfaces,
    // without adding lights or invalidating the cached shadow map.
    const mood = ocean.resources.mood;
    moon.color.copy(nightLight).lerp(sunsetLight, mood.y);
    const tint = calm ? .5 : .5 + .5 * Math.sin(.17 * elapsed);
    skylight.color.copy(tealFill).lerp(violetFill, tint).lerp(moonFill, 1 - mood.x).lerp(duskFill, mood.y);
    headlandClock.value = elapsed;
    interior.update(elapsed, scenic);
    windows.update(elapsed);
    const close = gate.update(elapsed, camera) && !seated;
    if (close !== atGate) { atGate = close; onGate?.(close ? "near" : "away"); }
    atrium.update(elapsed, dt, camera.position, camera, cssHeight * renderer.getPixelRatio());

    // Render one view per frame behind the loader, ending on the entry view.
    const entryYaw = camera.rotation.y;
    const offset = warmupYaw[warmupFrames] ?? 0;
    if (offset) camera.rotation.y += offset;
    if (useComposer && composer) {
      renderer.toneMapping = THREE.NoToneMapping;
      composer.render(dt);
    } else {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.render(scene, camera);
    }
    if (offset) {
      camera.rotation.y = entryYaw;
      camera.updateMatrixWorld();
    }

    if (!readyEmitted && assetsDone) {
      warmupFrames++;
      if (warmupFrames < warmupYaw.length) emitLoad(.95 + .01*warmupFrames, "shaders");
      if (warmupFrames >= warmupYaw.length) {
        readyEmitted = true;
        clearTimeout(loadSafetyTimer);
        emitLoad(1, "ready");
      }
    }

    updateMetrics(now);

    if (controls.hidden && (!newsOverlay || newsOverlay.hidden)) { lastNewsTransform = ""; return; }
    cameraSpace.copy(windowControlsAnchor).applyMatrix4(camera.matrixWorldInverse);
    projectedControls.copy(windowControlsAnchor).project(camera);
    const visible = cameraSpace.z < 0 && Math.abs(projectedControls.x) < .99 && Math.abs(projectedControls.y) < .93;
    const inset = Math.min(Math.max(137, (controls.offsetWidth || 340) * .5 + 8), cssWidth / 2);
    const x = THREE.MathUtils.clamp((.5 + projectedControls.x * .5) * cssWidth, inset, cssWidth - inset);
    const rawY = (.5 - projectedControls.y * .5) * cssHeight;
    const dockTop = dock?.offsetTop ?? cssHeight;
    // The panel's top edge meets the LED's bottom edge, so the buttons read as part of the screen.
    const y = Math.min(rawY - 1, dockTop - controls.offsetHeight - 8);
    const transform = visible ? `translate3d(${Math.round(x)}px,${Math.round(y)}px,0) translateX(-50%)` : "";
    if (transform !== lastAnchor) {
      lastAnchor = transform;
      controls.style.visibility = visible ? "visible" : "hidden";
      controls.style.transform = transform;
    }

    if (newsOverlay && !newsOverlay.hidden) {
      if (newsOverlay.dataset.focused === "true") {
        if (lastNewsTransform !== "focused") {
          lastNewsTransform = "focused";
          newsOverlay.style.transform = "";
          newsOverlay.style.visibility = "visible";
        }
      } else if (cssWidth > 0 && cssHeight > 0) {
        let inFront = true;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < 4; i++) {
          ledCam.copy(ledWorldCorners[i]).applyMatrix4(camera.matrixWorldInverse);
          if (ledCam.z >= -0.25) { inFront = false; break; }
          ledProj.copy(ledWorldCorners[i]).project(camera);
          const sx = (0.5 + ledProj.x * 0.5) * cssWidth;
          const sy = (0.5 - ledProj.y * 0.5) * cssHeight;
          ledPts[i * 2] = sx;
          ledPts[i * 2 + 1] = sy;
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
        }
        const onScreen = inFront && maxX > 0 && minX < cssWidth && maxY > 0 && minY < cssHeight;
        let nextNews = "";
        if (onScreen) {
          const x0 = ledPts[0], y0 = ledPts[1];
          const x1 = ledPts[2], y1 = ledPts[3];
          const x2 = ledPts[4], y2 = ledPts[5];
          const x3 = ledPts[6], y3 = ledPts[7];
          const area2 = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) + (x2 - x0) * (y3 - y0) - (y2 - y0) * (x3 - x0);
          const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
          const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
          const denom = dx1 * dy2 - dx2 * dy1;
          const nw = newsOverlay.offsetWidth || 1280;
          const nh = newsOverlay.offsetHeight || 675;
          if (area2 > 400 && Math.abs(denom) > 1e-4) {
            const g = (dx3 * dy2 - dx2 * dy3) / denom;
            const h = (dx1 * dy3 - dx3 * dy1) / denom;
            const a = (x1 - x0 + g * x1) / nw;
            const b = (x3 - x0 + h * x3) / nh;
            const c = x0;
            const d = (y1 - y0 + g * y1) / nw;
            const e = (y3 - y0 + h * y3) / nh;
            const f = y0;
            const gW = g / nw;
            const hH = h / nh;
            nextNews = `matrix3d(${a.toFixed(6)},${d.toFixed(6)},0,${gW.toFixed(8)},${b.toFixed(6)},${e.toFixed(6)},0,${hH.toFixed(8)},0,0,1,0,${c.toFixed(2)},${f.toFixed(2)},0,1)`;
          }
        }
        if (nextNews !== lastNewsTransform) {
          lastNewsTransform = nextNews;
          newsOverlay.style.visibility = nextNews ? "visible" : "hidden";
          newsOverlay.style.transform = nextNews;
        }
      }
    } else if (lastNewsTransform) {
      lastNewsTransform = "";
    }
  }

  const visibility = () => {
    clear(); previous = 0;
    ocean.setActive(!viewing && !pageUnseen() && !contextLost && !paused);
    renderer.setAnimationLoop(pageUnseen() || contextLost || paused ? null : render);
  };
  let contextLost = false;
  const removeVisibilityListener = onPageSeenChange(visibility);
  canvas.addEventListener("webglcontextlost", e => {
    e.preventDefault();
    contextLost = true;
    visibility();
    lost();
  }, { signal });
  visibility();

  function aimSeated() {
    camera.position.copy(seatedEye);
    // Reserve the full horizontal extent at default zoom, including portrait.
    const scale = Math.min(LED_WINDOW_SCALE, .61 * camera.aspect);
    windows.setDisplayScale(scale);
    placeLedCorners(scale);
    if (scenic) {
      camera.position.set(0, 2.36, windowFace + .46);
      camera.lookAt(camera.aspect < .85 ? 13 : 0, 1.1, -60);
      fitX = fitY = 0;
    } else if (ledShown) {
      // Aim a little below the board's middle so the surf line under it stays in the frame.
      camera.rotation.set(0, 0, 0);
      lensRise = (panelCenter(scale) - camera.position.y) / (camera.position.z - panelZ);
      camera.updateMatrixWorld(true);
      fitX = fitY = 0;
      for (const c of ledWorldCorners) {
        frameCorner.copy(c).applyMatrix4(camera.matrixWorldInverse);
        const depth = Math.max(.1, -frameCorner.z);
        fitX = Math.max(fitX, Math.abs(frameCorner.x) / depth);
        fitY = Math.max(fitY, Math.abs(frameCorner.y / depth - lensRise));
      }
    } else {
      // Seated: look out over the glass and down onto the breaking surf and the bay.
      camera.lookAt(-14, -9, windowFace - 80);
      fitX = fitY = 0;
    }
    seatedCenterRot.copy(camera.rotation);
    setFov();
  }

  return {
    setViewing,
    setPlaying(value: boolean) { playing = value; },
    setStockOpen(value: boolean) { stockOpen = value; },
    faceMarket: panorama.face,
    zoomPanorama(ratio: number) { if (ratio === 1) panorama.resetZoom(); else panorama.magnify(ratio); },
    /** Stops drawing the room while the Sky Rail is out. */
    setPaused(value: boolean) { if (paused !== value) { paused = value; visibility(); } },
    /** Walks the visitor to the Sky Rail gate, facing it, or back out of it facing the room. */
    toGate(leaving = false) {
      clear(); camera.position.set(railGatePoint.x - 2.3, STAND_EYE, railGatePoint.z);
      if (leaving) camera.lookAt(0, panelCenter(LED_WINDOW_SCALE) - .4, panelZ); else camera.lookAt(railGatePoint);
      camera.updateMatrixWorld(); canvas.focus({ preventScroll: true });
    },
    visitOtherRoom() { clear(); arrive(!west); canvas.focus({ preventScroll: true }); },
    setLed: windows.setEnabled,
    setLedFrame(on: boolean) {
      if (ledShown === on) return;
      ledShown = on;
      if (seated) { zoom = 1; setTargetZoom(1); aimSeated(); }
    },
    setMarket: windows.setMarket,
    setIndices: windows.setIndices,
    setStick(x: number, y: number) { stickX = x; stickY = y; },
    setSky: ocean.setSky,
    setSeated(value: boolean, oceanView = false) {
      if (seated === value && scenic === oceanView) return;
      const wasSeated = seated;
      scenic = oceanView;
      seated = value;
      zoom = 1;
      setTargetZoom(1);
      setFov();
      clear();
      if (seated) {
        if (!wasSeated) { returnPoint.copy(camera.position); returnRotation.copy(camera.rotation); }
        aimSeated();
      } else {
        camera.position.copy(returnPoint); camera.rotation.copy(returnRotation);
        windows.setDisplayScale(LED_WINDOW_SCALE); placeLedCorners(LED_WINDOW_SCALE); fitX = fitY = 0; setFov();
      }
    },
    resetZoom() {
      if (!seated) return;
      setTargetZoom(1);
      camera.rotation.copy(seatedCenterRot);
    },
    dispose() {
      clearTimeout(loadSafetyTimer);
      loadingManager.onStart = () => {};
      loadingManager.onProgress = () => {};
      loadingManager.onLoad = () => {};
      delete (window as unknown as { __waveZoneMetrics?: typeof metrics }).__waveZoneMetrics;
      renderer.setAnimationLoop(null);
      events.abort();
      removeVisibilityListener();
      resize.disconnect();
      windows.dispose();
      panorama.dispose();
      atrium.dispose();
      gate.dispose();
      disposeReflection();
      interior.dispose();
      garden.dispose();
      headland.dispose();
      if (composer) composer.dispose();
      const materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>(), geometries = new Set<THREE.BufferGeometry>();
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) geometries.add(mesh.geometry);
        if (mesh.material) for (const m of ([] as THREE.Material[]).concat(mesh.material)) materials.add(m);
        if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
      });
      for (const m of materials) {
        for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
        m.dispose();
      }
      if (scene.environment) textures.add(scene.environment);
      textures.forEach(t => {
        t.dispose();
        if (typeof ImageBitmap !== "undefined" && t.image instanceof ImageBitmap) t.image.close();
      });
      geometries.forEach(g => g.dispose());
      moon.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
