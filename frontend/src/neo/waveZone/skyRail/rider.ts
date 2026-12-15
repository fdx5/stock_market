import * as THREE from "three";
import { buildMarketWindows, panelWidth, panelCenter, panelZ, type MarketSelection, type WaveIndexQuote, type WaveMarket } from "../marketWindows";
import { gateIn, gateOut, pointAt } from "./route";

/** Who sits in the car: free looking, a walk between the chairs, and a slow guided gaze that points out
 * what the ride passes, giving way the moment the visitor looks around alone. */
type Aim = { at: number; to?: [number, number, number]; whale?: number; yaw?: number; pitch?: number; fov?: number };
const house: [number, number, number] = [-5, 22, -2], lighthouse: [number, number, number] = [-206, 48, -325], cascade: [number, number, number] = [-1046, 112, -1004];
const tour: Aim[] = [
  { at: 0, yaw: 0, pitch: .05 }, { at: 8, to: house }, { at: 15, yaw: .08, pitch: .02, fov: 5 }, { at: 20, to: lighthouse }, { at: 30, yaw: 0, pitch: .04, fov: 6 },
  { at: 40, to: cascade, fov: 7 }, { at: 54, yaw: .06, pitch: .06, fov: 8 }, { at: 72, yaw: .45, pitch: .08 }, { at: 88, yaw: .22, pitch: .30, fov: 5 },
  { at: 102, to: [-1270, 320, -1800] }, { at: 117, yaw: .10, pitch: .12, fov: 7 }, { at: 129, yaw: 0, pitch: .03, fov: 8 },
  { at: 140, whale: 0 }, { at: 152, whale: 2 }, { at: 162, yaw: 0, pitch: .02, fov: 9 },
  { at: 176, yaw: -.58, pitch: -.24, fov: 5 }, { at: 192, yaw: -.85, pitch: -.18 }, { at: 206, yaw: -.62, pitch: -.05, fov: 6 },
  { at: 220, yaw: -.22, pitch: -.06, fov: 8 }, { at: 238, yaw: 0, pitch: -.03, fov: 10 }, { at: 256, to: house },
  { at: 270, yaw: -.12, pitch: .04 }, { at: 282, to: house }, { at: 294, yaw: 0, pitch: .03 },
];
const turn = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export type BoardMode = WaveMarket | null;

export function buildRider(canvas: HTMLCanvasElement, seat: THREE.PerspectiveCamera, cabinScene: THREE.Scene, renderer: THREE.WebGLRenderer, room: { front: number; rear: number; side: number }, events: {
  onStock(selection: MarketSelection | null): void; onCinema(guiding: boolean): void;
}) {
  const stop = new AbortController(), { signal } = stop, calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let yaw = 0, pitch = .04, vYaw = 0, vPitch = 0, glideX = 0, glideY = 0, zoom = 1, wantZoom = 1, quiet = 99, cinema = !calm, guiding = cinema, extra = 0, sit = false;
  let exterior = false, extYaw = 2.55, extPitch = .22, extDist = 23, wantExtDist = 23;
  const home = new THREE.Vector3(0, 1.62, -5.05), body = home.clone(), step = new THREE.Vector2(), keys = new Set<string>(), local = new THREE.Vector3(), back = new THREE.Matrix4();
  const extPos = new THREE.Vector3(), extTarget = new THREE.Vector3(), extCam = new THREE.PerspectiveCamera();
  let stickX = 0, stickY = 0, aimBoard = 0;
  // Camera direction: the head leads into curves and crests, and g-forces press and lift the body.
  const lead = new THREE.Vector3(), lastPos = new THREE.Vector3(), lastVel = new THREE.Vector3(), vel = new THREE.Vector3(), bob = new THREE.Vector3(), upAxis = new THREE.Vector3();
  let leadYaw = 0, leadPitch = 0, heave = 0, started = false, pinned = false;
  // Exterior director: a cut every few seconds between tracking, crane, reverse and fly-by shots.
  let shot = 0, shotClock = 0, nowClock = 0, nowV = 0; const flyPos = new THREE.Vector3(); let flySet = false;

  // ---- the market on the window ----
  const board = new THREE.Group(); board.name = "Sky Rail market window"; board.visible = false; cabinScene.add(board);
  const windows = buildMarketWindows(board as unknown as THREE.Scene, () => {}, "KOSPI", renderer);
  board.traverse(o => { o.renderOrder += 20; });
  let mode: BoardMode = null;
  const hang = () => {
    // On whichever window is being looked at: ahead, to the left, or to the right.
    const a = turn(yaw), side = Math.abs(a) < .75 || Math.abs(a) > 2.4 ? 0 : Math.sign(a), width = side ? 2.9 : seat.aspect < .8 ? 2.1 : 3.0, k = width / panelWidth;
    const x = side ? -side * 1.60 : 0, y = side ? 1.52 : 1.62, z = side ? body.z : -6.35, face = side ? side * Math.PI / 2 : 0;
    board.scale.setScalar(k); board.rotation.set(0, face, 0);
    board.position.set(-panelZ * k * Math.sin(face), -panelCenter(1) * k, -panelZ * k * Math.cos(face)).add(local.set(x, y, z)); board.updateMatrixWorld(true);
    aimBoard = 1; aimYaw = turn(Math.atan2(-(x - body.x), -(z - body.z))); aimPitch = Math.atan2(y - body.y, Math.hypot(x - body.x, z - body.z));
  };
  let aimYaw = 0, aimPitch = 0;

  const touched = () => { quiet = 0; aimBoard = 0; vYaw = vPitch = 0; };
  const pointers = new Map<number, { x: number; y: number }>(); let travel = 0, pinch = 0, pinched = false;
  const place = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return [2 * (e.clientX - r.left) / r.width - 1, 1 - 2 * (e.clientY - r.top) / r.height] as const; };
  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" && e.button) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.focus({ preventScroll: true }); try { canvas.setPointerCapture(e.pointerId); } catch { /* gone */ }
    if (pointers.size === 1) { travel = 0; pinched = false; } else { pinched = true; const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    glideX = glideY = 0;
  }, { signal });
  canvas.addEventListener("pointermove", e => {
    const p = pointers.get(e.pointerId);
    if (!p) { if (board.visible && e.pointerType === "mouse") canvas.style.cursor = windows.hover(seat, ...place(e)) ? "pointer" : ""; return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; travel += Math.hypot(dx, dy);
    if (pointers.size > 1) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 8) {
        if (exterior) wantExtDist = THREE.MathUtils.clamp(wantExtDist * pinch / d, 10, 56);
        else wantZoom = THREE.MathUtils.clamp(wantZoom * d / pinch, .8, 3);
      }
      pinch = d; touched(); return;
    }
    if (travel < 6) return;
    // The scene follows the finger one to one at any zoom; in exterior mode, full 360° orbit around the train!
    if (exterior) {
      const k = (e.pointerType === "mouse" ? .0055 : .0075);
      extYaw -= dx * k; extPitch = THREE.MathUtils.clamp(extPitch + dy * k, -.35, 1.15);
      glideX = -dx * k * 55; glideY = dy * k * 55; touched(); return;
    }
    const k = THREE.MathUtils.degToRad(seat.fov) / Math.max(1, canvas.clientHeight) * (e.pointerType === "mouse" ? 1.15 : 1.3);
    yaw += dx * k; pitch = THREE.MathUtils.clamp(pitch + dy * k, -1.35, 1.45); glideX = dx * k * 60; glideY = dy * k * 60; touched();
  }, { signal });
  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return; if (pointers.size < 2) pinch = 0;
    if (e.type === "pointerup" && !pointers.size && !pinched && travel < 6) events.onStock?.(board.visible && !exterior ? windows.pick(seat, ...place(e)) : null);
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(type, release, { signal });
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    const d = THREE.MathUtils.clamp(e.deltaY, -200, 200);
    if (exterior) wantExtDist = THREE.MathUtils.clamp(wantExtDist * Math.exp(d * .0014), 10, 56);
    else wantZoom = THREE.MathUtils.clamp(wantZoom * Math.exp(-d * .0012), .8, 3);
  }, { passive: false, signal });
  canvas.addEventListener("dblclick", () => { wantZoom = 1; wantExtDist = 23; }, { signal });
  const moves = ["KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  canvas.addEventListener("keydown", e => { if (moves.includes(e.code)) { e.preventDefault(); keys.add(e.code); } }, { signal });
  window.addEventListener("keyup", e => keys.delete(e.code), { signal });
  window.addEventListener("blur", () => { keys.clear(); stickX = stickY = 0; }, { signal });

  const gazeAt = (time: number, cabin: THREE.Matrix4, whale: (i: number, out: THREE.Vector3) => THREE.Vector3) => {
    let i = tour.length - 1; while (i && tour[i].at > time) i--;
    const k = tour[i]; let y = k.yaw ?? 0, p = k.pitch ?? 0;
    if (k.to || k.whale !== undefined) {
      if (k.to) local.set(...k.to); else whale(k.whale!, local);
      local.applyMatrix4(back.copy(cabin).invert()).sub(body); y = Math.atan2(-local.x, -local.z); p = Math.atan2(local.y, Math.hypot(local.x, local.z));
    }
    pinned = !!(k.to || k.whale !== undefined);
    return [y, THREE.MathUtils.clamp(p, -.7, .55), k.fov ?? 0] as const;
  };

  return {
    windows,
    update(dt: number, clock: number, time: number, s: number, v: number, cabin: THREE.Matrix4, whale: (i: number, out: THREE.Vector3) => THREE.Vector3) {
      nowClock = clock; nowV = v;
      // Body forces from the line's own motion (world acceleration along the cabin's up axis).
      if (dt > 0) {
        upAxis.setFromMatrixColumn(cabin, 1); vel.setFromMatrixPosition(cabin);
        if (started) { const p = vel.clone(); vel.sub(lastPos).divideScalar(dt); lastPos.copy(p); const a = lastVel.distanceToSquared(vel) < 1e4 ? vel.clone().sub(lastVel).divideScalar(dt).dot(upAxis) : 0; lastVel.copy(vel); heave = THREE.MathUtils.damp(heave, calm ? 0 : THREE.MathUtils.clamp(-a * .012, -.075, .075), 3.2, dt); }
        else { lastPos.copy(vel); lastVel.set(0, 0, 0); started = true; }
      }
      if (exterior) {
        extYaw += (+keys.has("KeyQ") + +keys.has("KeyA") + +keys.has("ArrowLeft") - +keys.has("KeyE") - +keys.has("KeyD") - +keys.has("ArrowRight")) * dt * 1.4;
        extPitch = THREE.MathUtils.clamp(extPitch + (+keys.has("KeyW") + +keys.has("ArrowUp") - +keys.has("KeyS") - +keys.has("ArrowDown")) * dt * .9, -.35, 1.15);
        if (!pointers.size) {
          extYaw += glideX * dt; extPitch = THREE.MathUtils.clamp(extPitch + glideY * dt, -.35, 1.15);
          const f = Math.exp(-dt * 5); glideX *= f; glideY *= f; quiet += dt;
        }
        if (keys.size) quiet = 0;
        const was = guiding; guiding = cinema && quiet > 6; if (was !== guiding) events.onCinema?.(guiding);
        if (guiding) {
          const k = Math.floor(clock / 9) % 5; if (k !== shot) { shot = k; shotClock = clock; flySet = false; }
          // Slow sweeping 360-degree cinematic drone orbit around the flying hyperloop consist!
          extYaw += dt * .14;
          extPitch = THREE.MathUtils.damp(extPitch, .22 + .14 * Math.sin(clock * .18), 1.4, dt);
        }
        extDist = THREE.MathUtils.damp(extDist, wantExtDist, 8, dt);
        const gate = Math.min(Math.abs(s - gateIn), Math.abs(s - gateOut)), rush = calm ? 0 : 12 * THREE.MathUtils.smoothstep(v, 28, 83) + 14 * Math.max(0, 1 - gate / 110) ** 2;
        extra = THREE.MathUtils.damp(extra, rush, 1.8, dt);
        const wide = seat.aspect < .7 ? 80 : seat.aspect < 1.1 ? 72 : seat.aspect < 1.5 ? 66 : 62;
        return THREE.MathUtils.clamp(wide + extra, 24, 102);
      }
      // Walking, or an ease into the chair.
      const ahead = +keys.has("KeyW") + +keys.has("ArrowUp") - +keys.has("KeyS") - +keys.has("ArrowDown") - stickY, side = +keys.has("KeyD") + +keys.has("ArrowRight") - +keys.has("KeyA") - +keys.has("ArrowLeft") + stickX;
      if ((ahead || side) && sit) sit = false;
      const l = Math.max(1, Math.hypot(ahead, side)), c = Math.cos(yaw), n = Math.sin(yaw); step.x = THREE.MathUtils.damp(step.x, (side * c - ahead * n) / l * 2.1, 7, dt); step.y = THREE.MathUtils.damp(step.y, (-side * n - ahead * c) / l * 2.1, 7, dt);
      if (sit) { body.x = THREE.MathUtils.damp(body.x, 1.02, 3, dt); body.y = THREE.MathUtils.damp(body.y, 1.20, 3, dt); body.z = THREE.MathUtils.damp(body.z, -4.42, 3, dt); }
      else {
        const half = body.z < -5.0 || body.z > 1.15 && body.z < 2.05 || body.z > 3.4 && body.z < 4.2 ? 1.15 : room.side, table = Math.hypot(body.x, body.z - 2.7);
        body.x = THREE.MathUtils.damp(body.x, THREE.MathUtils.clamp(body.x, -half, half), 9, dt) + step.x * dt; body.z = THREE.MathUtils.clamp(body.z + step.y * dt, room.front, room.rear); body.y = THREE.MathUtils.damp(body.y, 1.62, 4, dt);
        if (table < .82) { const a = Math.max(table, .01); body.x += (body.x || .01) / a * (.82 - table); body.z += (body.z - 2.7) / a * (.82 - table); }
      }
      yaw += (+keys.has("KeyQ") - +keys.has("KeyE")) * dt * 1.6;
      if (!pointers.size) { yaw += glideX * dt; pitch = THREE.MathUtils.clamp(pitch + glideY * dt, -1.35, 1.45); const f = Math.exp(-dt * 5); glideX *= f; glideY *= f; quiet += dt; }
      if (ahead || side || keys.size) quiet = 0;
      const was = guiding; guiding = cinema && quiet > 9 && !board.visible; if (was !== guiding) events.onCinema?.(guiding);
      let wantExtra = 0;
      if (guiding || aimBoard) {
        const [ty, tp, fov] = aimBoard ? [aimYaw, aimPitch, 0] : gazeAt(time, cabin, whale); wantExtra = fov;
        // A heavy, critically damped head: never faster than a slow turn.
        const k = aimBoard ? 5 : .62, d = 2 * Math.sqrt(k), top = aimBoard ? 1.4 : .34;
        vYaw = THREE.MathUtils.clamp(vYaw + (turn(ty - yaw) * k - vYaw * d) * dt, -top, top); vPitch = THREE.MathUtils.clamp(vPitch + ((tp - pitch) * k - vPitch * d) * dt, -top * .6, top * .6);
        yaw += vYaw * dt; pitch += vPitch * dt; if (aimBoard && Math.abs(turn(ty - yaw)) < .01 && Math.abs(tp - pitch) < .01) aimBoard = 0;
      } else { vYaw *= .9; vPitch *= .9; }
      zoom = THREE.MathUtils.damp(zoom, wantZoom, 9, dt);
      // High-velocity FOV rush (100 -> 300 km/h) and dimensional gate warp pull — ZERO rattle/bumpiness (pure maglev glide!).
      const gate = Math.min(Math.abs(s - gateIn), Math.abs(s - gateOut)), rush = calm ? 0 : 13 * THREE.MathUtils.smoothstep(v, 28, 83) + 15 * Math.max(0, 1 - gate / 110) ** 2;
      extra = THREE.MathUtils.damp(extra, rush + wantExtra, 1.8, dt);
      const wide = seat.aspect < .7 ? 84 : seat.aspect < 1.1 ? 76 : seat.aspect < 1.5 ? 70 : 66;
      // While the gaze is guided and not held on a landmark, look where the line is about to go.
      let ly = 0, lp = 0;
      if (guiding && !aimBoard && !calm) {
        pointAt(s + 60 + v * 2.2, lead).applyMatrix4(back.copy(cabin).invert()).sub(body);
        const w = pinned ? .25 : 1; ly = THREE.MathUtils.clamp(Math.atan2(-lead.x, -lead.z), -.55, .55) * .45 * w; lp = THREE.MathUtils.clamp(Math.atan2(lead.y, Math.hypot(lead.x, lead.z)), -.45, .45) * .38 * w;
      }
      leadYaw = THREE.MathUtils.damp(leadYaw, ly, 1.6, dt); leadPitch = THREE.MathUtils.damp(leadPitch, lp, 1.6, dt);
      seat.position.copy(body).add(bob.set(0, heave, 0));
      seat.rotation.set(pitch + leadPitch, yaw + leadYaw, 0, "YXZ");
      if (board.visible) windows.update(clock);
      return THREE.MathUtils.clamp((wide + extra) / zoom, 20, 106);
    },
    setBoard(next: BoardMode) { if (next) { windows.setMarket(next); if (!mode) { board.visible = true; hang(); } } else board.visible = false; mode = next; canvas.style.cursor = ""; },
    /** Hangs the board on the window now in view. */
    moveBoard() { if (mode) hang(); },
    setIndices(list: WaveIndexQuote[]) { windows.setIndices(list); },
    setCinema(on: boolean) { cinema = on; quiet = on ? 99 : quiet; },
    setStick(x: number, y: number) { stickX = x; stickY = y; },
    setSeated(on: boolean) { sit = on; },
    setExterior(on: boolean) { exterior = on; if (on) { quiet = 99; glideX = glideY = 0; } },
    get exterior() { return exterior; },
    /** Positions `camera` in world space for the 360° exterior orbit view around the moving train. */
    applyExterior(cabin: THREE.Matrix4, camera: THREE.PerspectiveCamera) {
      extTarget.set(0, 1.4, -3.5).applyMatrix4(cabin);
      if (guiding && !calm && shot) {
        const age = nowClock - shotClock;
        if (shot === 4) {
          // Fly-by: a camera left in the air ahead of the train, turning to follow it past.
          if (!flySet) { flyPos.set(-13, 5, -Math.max(70, nowV * 4.6)).applyMatrix4(cabin); flySet = true; }
          extPos.copy(flyPos);
        } else {
          const [y, p, d] = shot === 1 ? [Math.PI / 2 + .25 + age * .015, .06, 15] : shot === 2 ? [2.2 + age * .05, .95 - age * .03, 44] : [Math.PI + .18 * Math.sin(age * .25), .14, 24];
          const c = Math.cos(p), n = Math.sin(p);
          extPos.set(Math.sin(y) * c * d, n * d + 1.4, Math.cos(y) * c * d - 3.5).applyMatrix4(cabin);
        }
        extCam.position.copy(extPos); extCam.up.set(0, 1, 0); extCam.lookAt(extTarget);
        camera.position.copy(extPos); camera.quaternion.copy(extCam.quaternion); camera.updateMatrixWorld();
        return;
      }
      const cp = Math.cos(extPitch), sp = Math.sin(extPitch);
      // Orbit in the train's heading frame so dragging 360° orbits smoothly around the moving consist!
      extPos.set(Math.sin(extYaw) * cp * extDist, sp * extDist + 1.4, Math.cos(extYaw) * cp * extDist - 3.5).applyMatrix4(cabin);
      extCam.position.copy(extPos); extCam.up.set(0, 1, 0); extCam.lookAt(extTarget);
      camera.position.copy(extPos); camera.quaternion.copy(extCam.quaternion); camera.updateMatrixWorld();
    },
    reset() { body.copy(home); yaw = 0; pitch = .04; vYaw = vPitch = 0; wantZoom = 1; quiet = 99; },
    settle() { quiet = 99; },
    look(y: number, p: number) { yaw = y; pitch = p; quiet = -1e9; aimBoard = 0; }, stand(x: number, y: number, z: number) { body.set(x, y, z); },
    orbit(y: number, p: number, d = 23) { exterior = true; extYaw = y; extPitch = p; extDist = wantExtDist = d; quiet = -1e9; },
    dispose() { stop.abort(); windows.dispose(); cabinScene.remove(board); },
  };
}

