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
import { roomHalfDepth, roomHalfWidth } from "./roomDimensions";
import { floorReflection } from "./floorReflection";
import { buildInterior, furnitureBounds, seatedEye } from "./interior";
import { buildOcean } from "./ocean";
import { buildCoastalGarden } from "./coastalGarden";
import { buildMarketWindows, panelZ, windowControlsAnchor, type MarketSelection } from "./marketWindows";

export function enterRoom(
  canvas: HTMLCanvasElement,
  status: (s: string) => void,
  lost: () => void,
  select: (stock: MarketSelection | null) => void,
  controls: HTMLDivElement,
  onZoomChange?: (zoom: number) => void,
) {
  const mobile = matchMedia("(pointer:coarse)").matches;
  const maxDpr = mobile ? 1.5 : 1.75;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  // Static shadow-map caching: crisp 2048px soft shadows baked once + on GLB load = 0ms per-frame shadow cost!
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const markShadowDirty = () => { renderer.shadowMap.needsUpdate = true; };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1c30);

  const camera = new THREE.PerspectiveCamera(78, 1, 0.04, 900);
  camera.rotation.order = "YXZ";
  camera.position.set(-9.15, 1.82, 4.78);
  camera.lookAt(0.4, 4.95, -5.2);
  const returnPoint = camera.position.clone();
  const returnRotation = camera.rotation.clone();

  scene.add(new THREE.HemisphereLight(0x9fc2ea, 0x5c4236, 0.52));
  const moon = new THREE.DirectionalLight(0xc9daff, 0.92);
  moon.position.set(6.5, 11.5, -24);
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

  const ocean = buildOcean(scene, renderer, mobile);
  const stopGarden = buildCoastalGarden(scene, markShadowDirty);
  const interior = buildInterior(scene, renderer, markShadowDirty);
  const disposeReflection = floorReflection(scene, renderer);
  const windows = buildMarketWindows(scene, status, "KOSPI");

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
        luminanceThreshold: 1.08,
        luminanceSmoothing: 0.34,
        intensity: 0.40,
        radius: 0.60,
      });
      const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
      const vignette = new VignetteEffect({ offset: 0.36, darkness: 0.28 });
      comp.addPass(new EffectPass(camera, bloom, tone, vignette));

      composer = comp;
      useComposer = true;
      renderer.toneMapping = THREE.NoToneMapping;
    } catch (err) {
      console.warn("Wave Zone postprocessing fallback", err);
    }
  }

  const projectedControls = new THREE.Vector3(), cameraSpace = new THREE.Vector3();
  let cssWidth = 0, cssHeight = 0, lastAnchor = "";
  const events = new AbortController();
  const { signal } = events;
  const pressed = new Set<string>();
  let seated = false, stickX = 0, stickY = 0;
  let zoom = 1, targetZoom = 1, reportedZoom = 1;
  const seatedCenterRot = new THREE.Euler(0, 0, 0, "YXZ");

  const baseFov = () => THREE.MathUtils.clamp(
    2 * Math.atan((seated ? .95 : .66) / Math.max(.35, camera.aspect)) * 180 / Math.PI,
    seated ? 82 : 76,
    102,
  );
  const setFov = () => {
    camera.fov = THREE.MathUtils.clamp(baseFov() / zoom, 18, 102);
    camera.updateProjectionMatrix();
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
  const clear = () => { pressed.clear(); stickX = stickY = 0; };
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
    const sens = 0.003 / (seated ? Math.max(1, zoom) : 1);
    camera.rotation.y -= dx * sens;
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - dy * sens, -1.35, 1.35);
    if (seated) {
      camera.rotation.y = THREE.MathUtils.clamp(camera.rotation.y, -1.05, 1.05);
      camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x, -0.35, 1.08);
    }
  };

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
    if (!prev) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    prev.x = e.clientX; prev.y = e.clientY;
    if (pointers.size >= 2 && seated) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist > 8 && dist > 8) {
        setTargetZoom(targetZoom * (dist / lastPinchDist));
      }
      lastPinchDist = dist;
      look(dx * .5, dy * .5);
      return;
    }
    if (e.pointerId !== primaryId || wasPinch) return;
    travel += Math.hypot(dx, dy);
    if (travel > 6) look(dx, dy);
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
    select(windows.pick(camera, x, y));
  };
  canvas.addEventListener("pointerup", e => releasePointer(e, true), { signal });
  canvas.addEventListener("pointercancel", e => releasePointer(e, false), { signal });
  canvas.addEventListener("lostpointercapture", e => releasePointer(e, false), { signal });

  // Mouse wheel / trackpad zoom toward cursor when seated on the sofa!
  canvas.addEventListener("wheel", e => {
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
    camera.aspect = width / height;
    setFov();
  });
  resize.observe(canvas);

  const canStand = (x: number, z: number) =>
    Math.abs(x) < roomHalfWidth - .3 && Math.abs(z) < roomHalfDepth - .3 && !furnitureBounds.some(([left, right, front, back]) =>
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

  function render(now: number) {
    const rawMs = previous ? now - previous : 16.67;
    const dt = previous ? Math.min(.05, rawMs * .001) : 0;
    previous = now;
    elapsed += dt;
    if (dt > 0) {
      frameDeltas[frameCursor] = rawMs;
      frameCursor = (frameCursor + 1) % frameDeltas.length;
      if (frameCount < frameDeltas.length) frameCount++;
    }

    const forward = +pressed.has("KeyW") + +pressed.has("ArrowUp") - +pressed.has("KeyS") - +pressed.has("ArrowDown") - stickY;
    const side = +pressed.has("KeyD") + +pressed.has("ArrowRight") - +pressed.has("KeyA") - +pressed.has("ArrowLeft") + stickX;
    if (!seated && (forward || side)) {
      const step = 2.7 * dt / Math.max(1, Math.hypot(forward, side));
      const c = Math.cos(camera.rotation.y), s = Math.sin(camera.rotation.y);
      const p = camera.position;
      const x = p.x + step * (side * c - forward * s);
      const z = p.z - step * (side * s + forward * c);
      if (canStand(x, p.z)) p.x = x;
      if (canStand(p.x, z)) p.z = z;
    }
    camera.rotation.y += (+pressed.has("KeyQ") - +pressed.has("KeyE")) * dt * 1.65;
    if (Math.abs(targetZoom - zoom) > 0.001) {
      zoom += (targetZoom - zoom) * Math.min(1, dt * 12);
      if (Math.abs(targetZoom - zoom) <= 0.001) zoom = targetZoom;
      setFov();
    }
    ocean(elapsed);
    interior.update(elapsed);

    if (useComposer && composer) {
      renderer.toneMapping = THREE.NoToneMapping;
      composer.render(dt);
    } else {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.render(scene, camera);
    }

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

    cameraSpace.copy(windowControlsAnchor).applyMatrix4(camera.matrixWorldInverse);
    projectedControls.copy(windowControlsAnchor).project(camera);
    const visible = cameraSpace.z < 0 && Math.abs(projectedControls.x) < .99 && Math.abs(projectedControls.y) < .93;
    const inset = Math.min(137, cssWidth / 2);
    const x = THREE.MathUtils.clamp((.5 + projectedControls.x * .5) * cssWidth, inset, cssWidth - inset);
    const y = (.5 - projectedControls.y * .5) * cssHeight;
    const transform = visible ? `translate3d(${Math.round(x)}px,${Math.round(y)}px,0) translate(-50%,-50%)` : "";
    if (transform !== lastAnchor) {
      lastAnchor = transform;
      controls.style.visibility = visible ? "visible" : "hidden";
      controls.style.transform = transform;
    }
  }

  const visibility = () => {
    clear(); previous = 0;
    renderer.setAnimationLoop(pageUnseen() || contextLost ? null : render);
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

  return {
    setLed: windows.setEnabled,
    setMarket: windows.setMarket,
    setStick(x: number, y: number) { stickX = x; stickY = y; },
    setSeated(value: boolean) {
      if (seated === value) return;
      seated = value;
      zoom = 1;
      setTargetZoom(1);
      setFov();
      clear();
      if (seated) {
        returnPoint.copy(camera.position); returnRotation.copy(camera.rotation);
        camera.position.copy(seatedEye);
        // Frame coffee table, ocean waves, entire wide LED map, soaring 14m ceiling beams & cove in one grand vista!
        camera.lookAt(0, 5.55, panelZ);
        seatedCenterRot.copy(camera.rotation);
      } else {
        camera.position.copy(returnPoint); camera.rotation.copy(returnRotation);
      }
    },
    resetZoom() {
      if (!seated) return;
      setTargetZoom(1);
      camera.rotation.copy(seatedCenterRot);
    },
    dispose() {
      delete (window as unknown as { __waveZoneMetrics?: typeof metrics }).__waveZoneMetrics;
      renderer.setAnimationLoop(null);
      events.abort();
      removeVisibilityListener();
      resize.disconnect();
      windows.dispose();
      disposeReflection();
      interior.dispose();
      stopGarden();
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
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
