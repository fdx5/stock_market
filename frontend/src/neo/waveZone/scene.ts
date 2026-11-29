import * as THREE from "three";
import { onPageSeenChange, pageUnseen } from "../../pageCovered";
import { roomHalfDepth, roomHalfWidth } from "./roomDimensions";
import { floorReflection } from "./floorReflection";
import { buildInterior, furnitureBounds, seatedEye } from "./interior";
import { buildOcean } from "./ocean";
import { buildCoastalGarden } from "./coastalGarden";
import { buildMarketWindows, windowControlsAnchor, type MarketSelection } from "./marketWindows";

export function enterRoom(canvas: HTMLCanvasElement, status: (s: string) => void, lost: () => void, select: (stock: MarketSelection | null) => void, controls: HTMLDivElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d2036);
  const camera = new THREE.PerspectiveCamera(72, 1, 0.04, 900);
  camera.rotation.order = "YXZ";
  camera.position.set(-7.84, 1.76, 2.85);
  camera.lookAt(0, 1.92, -4.7);
  const returnPoint = camera.position.clone();
  const returnRotation = camera.rotation.clone();
  scene.add(new THREE.HemisphereLight(0xacc8eb, 0x715143, 0.48));
  const moon = new THREE.DirectionalLight(0xcddbff, .76);
  moon.position.set(-7, 8, -12);
  scene.add(moon);
  const ocean = buildOcean(scene, matchMedia("(pointer:coarse)").matches);
  const stopGarden = buildCoastalGarden(scene);
  const stopInteriorLoading = buildInterior(scene);
  const disposeReflection = floorReflection(scene, renderer);
  const windows = buildMarketWindows(scene, status, "KOSPI");
  const projectedControls = new THREE.Vector3(), cameraSpace = new THREE.Vector3();
  let cssWidth = 0, cssHeight = 0, lastAnchor = "";
  const events = new AbortController();
  const { signal } = events;
  const pressed = new Set<string>();
  let seated = false, stickX = 0, stickY = 0;
  const setFov = () => {
    camera.fov = THREE.MathUtils.clamp(2 * Math.atan(.52 / camera.aspect) * 180 / Math.PI, seated ? 78 : 72, 94);
    camera.updateProjectionMatrix();
  };
  const movement = ["KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  const clear = () => { pressed.clear(); stickX = stickY = 0; };
  canvas.addEventListener("keydown", e => {
    if (movement.includes(e.code)) { e.preventDefault(); pressed.add(e.code); }
  }, { signal });
  canvas.addEventListener("blur", clear, { signal });
  window.addEventListener("keyup", e => pressed.delete(e.code), { signal });
  window.addEventListener("blur", clear, { signal });
  let pointer = -1, lastX = 0, lastY = 0, travel = 0;
  canvas.addEventListener("pointerdown", e => {
    if (pointer !== -1 || e.button !== 0) return;
    pointer = e.pointerId;
    travel = 0;
    lastX = e.clientX; lastY = e.clientY;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(pointer);
  }, { signal });
  const look = (dx: number, dy: number) => {
    camera.rotation.y -= dx * 0.003;
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - dy * 0.003, -1.35, 1.35);
  };
  canvas.addEventListener("pointermove", e => {
    if (pointer !== e.pointerId) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    travel += Math.hypot(dx,dy);
    if (travel > 6) look(dx,dy);
    lastX = e.clientX; lastY = e.clientY;
  }, { signal });
  canvas.addEventListener("pointerup", e => {
    if (pointer !== e.pointerId || travel > 6) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const x = 2 * (e.clientX - box.left) / box.width - 1;
    const y = 1 - 2 * (e.clientY - box.top) / box.height;
    select(windows.pick(camera, x, y));
  }, { signal });
  canvas.addEventListener("lostpointercapture", () => { pointer = -1; }, { signal });
  const resize = new ResizeObserver(() => {
    const { width, height } = canvas.getBoundingClientRect();
    if (!height || !width) return;
    cssWidth = width;
    cssHeight = height;
    if (renderer.getPixelRatio() !== window.devicePixelRatio) renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    setFov();
  });
  resize.observe(canvas);
  const canStand = (x: number, z: number) =>
    Math.abs(x) < roomHalfWidth - .3 && Math.abs(z) < roomHalfDepth - .3 && !furnitureBounds.some(([left,right,front,back]) =>
      x > left - .2 && x < right + .2 && z > front - .2 && z < back + .2);
  let elapsed = 0, previous = 0;
  function render(now: number) {
    const dt = previous ? Math.min(.05, (now - previous) * .001) : 0;
    previous = now;
    elapsed += dt;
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
    ocean(elapsed);
    renderer.render(scene, camera);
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
      setFov();
      clear();
      if (seated) {
        returnPoint.copy(camera.position); returnRotation.copy(camera.rotation);
        camera.position.copy(seatedEye);
        camera.lookAt(0, .88, -10.2);
      } else {
        camera.position.copy(returnPoint); camera.rotation.copy(returnRotation);
      }
    },
    dispose() {
      renderer.setAnimationLoop(null); events.abort(); removeVisibilityListener(); resize.disconnect(); windows.dispose(); disposeReflection(); stopInteriorLoading(); stopGarden();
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
      renderer.dispose(); renderer.forceContextLoss();
    }
  };
}
