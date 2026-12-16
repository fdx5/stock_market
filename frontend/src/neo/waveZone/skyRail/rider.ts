import * as THREE from "three";
import { buildMarketWindows, panelWidth, panelCenter, panelZ, type MarketSelection, type WaveIndexQuote, type WaveMarket } from "../marketWindows";
import { pointAt, rideSeconds } from "./route";

/** Who sits in the car: free looking, a walk between the chairs, and a slow guided gaze that points out
 * what the ride passes, giving way the moment the visitor looks around alone. */
type Aim = { at: number; to?: [number, number, number]; whale?: number; yaw?: number; pitch?: number; fov?: number };
const house: [number, number, number] = [-5, 22, -2], lighthouse: [number, number, number] = [-206, 48, -325], cascade: [number, number, number] = [-1046, 112, -1004];
const tour: Aim[] = [
  { at: 0, yaw: 0, pitch: .035 }, { at: 10, yaw: .12, pitch: .05 }, { at: 16, to: lighthouse },
  { at: 21, yaw: .2, pitch: .09 }, { at: 29, yaw: .06, pitch: .08 }, { at: 34, to: cascade, fov: 3 },
  { at: 41, yaw: .25, pitch: .14 }, { at: 50, yaw: -.1, pitch: .06 }, { at: 60, yaw: -.32, pitch: .13 },
  { at: 71, yaw: -.1, pitch: .08 }, { at: 81, yaw: -.32, pitch: -.075 }, { at: 89, yaw: -.25, pitch: .01 },
  { at: 96, yaw: -.19, pitch: .135, fov: 2 },
  { at: 103, yaw: -.10, pitch: .155, fov: 5 }, { at: 113, yaw: .09, pitch: .085, fov: 4 }, { at: 124, yaw: -.15, pitch: .08 },
  { at: 126, yaw: 0, pitch: .025 }, { at: 129, yaw: -.31, pitch: .24, fov: -4 },
  { at: 131, whale: 0 }, { at: 134, yaw: .03, pitch: .19 }, { at: 137, whale: 2 },
  { at: 141, yaw: .24, pitch: .10 }, { at: 153, yaw: 0, pitch: .03 }, { at: 166, yaw: 0, pitch: -.025 },
  { at: 174, yaw: -.4, pitch: .06 }, { at: 183, yaw: -.77, pitch: .19 },
  { at: 196, yaw: -.64, pitch: .25 }, { at: 208, yaw: -.49, pitch: .21 }, { at: 216, yaw: .11, pitch: -.03 },
  { at: 226, yaw: -.26, pitch: -.06 }, { at: 237, yaw: .07, pitch: .04 }, { at: 246, yaw: 0, pitch: -.04 },
  { at: 250, yaw: .14, pitch: .06 }, { at: 255, yaw: -.24, pitch: -.08, fov: 3 },
  { at: 262, yaw: .28, pitch: .24, fov: 7 }, { at: 269, yaw: -.16, pitch: -.035, fov: 5 },
  { at: 273, yaw: .02, pitch: -.16, fov: 5 }, { at: 277, yaw: .02, pitch: -.01, fov: 9 },
  { at: 281, yaw: .08, pitch: .11, fov: 4 }, { at: 285, yaw: .01, pitch: .03, fov: 8 },
  { at: 288, yaw: .04, pitch: .03 }, { at: 294, yaw: .09, pitch: .08 },
  { at: 300, yaw: -.36, pitch: .20, fov: 9 }, { at: 306, yaw: .38, pitch: .11, fov: 8 },
  { at: 312, yaw: .13, pitch: -.04 }, { at: 317, yaw: -.31, pitch: .12 },
  { at: 322, yaw: .24, pitch: .23, fov: 6 }, { at: 328, yaw: 0, pitch: .07 },
  { at: 337, yaw: .31, pitch: .15 }, { at: 346, yaw: -.46, pitch: .06 }, { at: 356, to: house },
  { at: 365, yaw: .23, pitch: .055 }, { at: 375, yaw: 0, pitch: .035 },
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
  const lead = new THREE.Vector3(), before = new THREE.Vector3(), after = new THREE.Vector3(), bob = new THREE.Vector3(), upAxis = new THREE.Vector3();
  let leadYaw = 0, leadPitch = 0, heave = 0, pinWeight = 0;
  // All exterior poses use the same orbit. Grabbing the train therefore
  // continues from the exact guided angle, including on portrait displays.
  let focusZ = -3.5, resetOrbit = true, fittedDistance = extDist, panorama = 0;
  const ends = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const glide = (time: number, a: number, b: number, c: number, d: number) =>
    THREE.MathUtils.smoothstep(time, a, b) * (1 - THREE.MathUtils.smoothstep(time, c, d));
  const centre = new THREE.Vector3();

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

  const touched = () => { if (exterior && guiding) extDist = wantExtDist = fittedDistance; quiet = 0; aimBoard = 0; vYaw = vPitch = 0; };
  const pointers = new Map<number, { x: number; y: number }>(); let travel = 0, pinch = 0, pinched = false;
  let lastDrag = 0;
  // Estimate angular velocity from input time, independent of mouse polling
  // frequency. A finger held still before release should not fling the view.
  const trackDrag = (x: number, y: number, stamp: number) => {
    const dt = THREE.MathUtils.clamp((stamp - lastDrag) * .001, .001, .12);
    lastDrag = stamp;
    if (calm) return;
    const weight = 1 - Math.exp(-dt * 31);
    glideX = THREE.MathUtils.lerp(glideX, THREE.MathUtils.clamp(x / dt, -4, 4), weight);
    glideY = THREE.MathUtils.lerp(glideY, THREE.MathUtils.clamp(y / dt, -2, 2), weight);
  };
  const place = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return [2 * (e.clientX - r.left) / r.width - 1, 1 - 2 * (e.clientY - r.top) / r.height] as const; };
  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" && e.button) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.focus({ preventScroll: true }); try { canvas.setPointerCapture(e.pointerId); } catch { /* gone */ }
    if (pointers.size === 1) { travel = 0; pinched = false; } else { pinched = true; const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    glideX = glideY = 0; lastDrag = e.timeStamp;
  }, { signal });
  canvas.addEventListener("pointermove", e => {
    const p = pointers.get(e.pointerId);
    if (!p) { if (board.visible && e.pointerType === "mouse") canvas.style.cursor = windows.hover(seat, ...place(e)) ? "pointer" : ""; return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; travel += Math.hypot(dx, dy);
    if (pointers.size > 1) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 8 && d > 0) {
        touched();
        if (exterior) wantExtDist = THREE.MathUtils.clamp(wantExtDist * pinch / d, 10, 110);
        else wantZoom = THREE.MathUtils.clamp(wantZoom * d / pinch, .8, 3);
      }
      pinch = d; return;
    }
    if (travel < 6) return;
    // The scene follows the finger one to one at any zoom; in exterior mode, full 360° orbit around the train!
    if (exterior) {
      const k = (e.pointerType === "mouse" ? .0055 : .0075);
      extYaw -= dx * k; extPitch = THREE.MathUtils.clamp(extPitch + dy * k, -.35, 1.15);
      trackDrag(-dx * k, dy * k, e.timeStamp); touched(); return;
    }
    const k = THREE.MathUtils.degToRad(seat.fov) / Math.max(1, canvas.clientHeight) * (e.pointerType === "mouse" ? 1.15 : 1.3);
    yaw += dx * k; pitch = THREE.MathUtils.clamp(pitch + dy * k, -1.35, 1.45); trackDrag(dx * k, dy * k, e.timeStamp); touched();
  }, { signal });
  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return; if (pointers.size < 2) pinch = 0;
    if (pinched || e.type !== "pointerup" || e.timeStamp - lastDrag > 80) glideX = glideY = 0;
    if (e.type === "pointerup" && !pointers.size && !pinched && travel < 6) events.onStock?.(board.visible && !exterior ? windows.pick(seat, ...place(e)) : null);
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(type, release, { signal });
  canvas.addEventListener("wheel", e => {
    e.preventDefault(); touched();
    const d = THREE.MathUtils.clamp(e.deltaY, -200, 200);
    if (exterior) wantExtDist = THREE.MathUtils.clamp(wantExtDist * Math.exp(d * .0014), 10, 110);
    else wantZoom = THREE.MathUtils.clamp(wantZoom * Math.exp(-d * .0012), .8, 3);
  }, { passive: false, signal });
  canvas.addEventListener("dblclick", () => { wantZoom = 1; wantExtDist = 23; }, { signal });
  const moves = ["KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  canvas.addEventListener("keydown", e => { if (moves.includes(e.code)) { e.preventDefault(); keys.add(e.code); } }, { signal });
  window.addEventListener("keyup", e => keys.delete(e.code), { signal });
  window.addEventListener("blur", () => { keys.clear(); stickX = stickY = 0; }, { signal });

  const aim = new THREE.Vector3(), nextAim = new THREE.Vector3();
  const resolveAim = (k: Aim, target: THREE.Vector3, whale: (i: number, out: THREE.Vector3) => THREE.Vector3) => {
    let y = k.yaw ?? 0, p = k.pitch ?? 0;
    if (k.to || k.whale !== undefined) {
      if (k.to) local.set(...k.to); else whale(k.whale!, local);
      local.applyMatrix4(back).sub(body);
      y = Math.atan2(-local.x, -local.z);
      p = Math.atan2(local.y, Math.hypot(local.x, local.z));
    }
    target.set(THREE.MathUtils.clamp(y, -.98, .98), THREE.MathUtils.clamp(p, -.36, .44), k.fov ?? 0);
    return k.to || k.whale !== undefined ? 1 : 0;
  };
  const gazeAt = (time: number, cabin: THREE.Matrix4, whale: (i: number, out: THREE.Vector3) => THREE.Vector3) => {
    let i = tour.length - 1;
    while (i && tour[i].at > time) i--;
    back.copy(cabin).invert();
    pinWeight = resolveAim(tour[i], aim, whale);
    // Lead the cut slightly so the lens, subject and bend anticipation
    // move together. Resolve moving subjects in the same cabin frame.
    const next = tour[i + 1];
    if (next && time > next.at - 1.2) {
      const u = THREE.MathUtils.smootherstep(time, next.at - 1.2, next.at);
      pinWeight = THREE.MathUtils.lerp(pinWeight, resolveAim(next, nextAim, whale), u);
      aim.lerp(nextAim, u);
    }
  };

  return {
    windows,
    update(dt: number, clock: number, time: number, s: number, v: number, cabin: THREE.Matrix4, whale: (i: number, out: THREE.Vector3) => THREE.Vector3) {
      // Normal acceleration = curvature * speed^2. Sample a fixed span
      // of rail so the suspension is independent of frame timing and seeks.
      if (!exterior && !calm) {
        const span = 18;
        upAxis.setFromMatrixColumn(cabin, 1);
        centre.setFromMatrixPosition(cabin);
        pointAt(s - span, before).sub(centre);
        pointAt(s + span, after).sub(centre);
        const curvature = before.add(after).dot(upAxis) / (span * span);
        const offset = -.067 * Math.tanh(curvature * v * v * .14);
        heave = THREE.MathUtils.damp(heave, offset, 3.2, dt);
      }
      // Integrate the exponential coast exactly, including a late frame.
      const decay = Math.exp(-dt * 6);
      const coast = (1 - decay) / 6;
      if (!pointers.size) quiet += dt;
      if (exterior) {
        panorama = glide(time,255,258,268,271)+glide(time,295,298,307,311);
        extYaw += (+keys.has("KeyQ") + +keys.has("KeyA") + +keys.has("ArrowLeft") - +keys.has("KeyE") - +keys.has("KeyD") - +keys.has("ArrowRight")) * dt * 1.4;
        extPitch = THREE.MathUtils.clamp(extPitch + (+keys.has("KeyW") + +keys.has("ArrowUp") - +keys.has("KeyS") - +keys.has("ArrowDown")) * dt * .9, -.35, 1.15);
        if (!pointers.size) {
          extYaw += glideX * coast; extPitch = THREE.MathUtils.clamp(extPitch + glideY * coast, -.35, 1.15);
          glideX *= decay; glideY *= decay;
        }
        if (keys.size) touched();
        const was = guiding; guiding = cinema && quiet > 6; if (was !== guiding) events.onCinema?.(guiding);
        let distance = wantExtDist;
        if (guiding && !calm) {
          // An uninterrupted tracking arc with a tighter framing at the
          // terminal and a wider one over the cloud deck. No stationary flyby.
          const portrait = 1 - THREE.MathUtils.smoothstep(seat.aspect, .46, 1.38);
          // Ease back into the original tracking arc after the detour.
          const phase = (time - 80 * THREE.MathUtils.smootherstep(time, 246, 334)) * Math.PI * 2 / (rideSeconds - 80);
          const wideShot = .5 - .5 * Math.cos(phase * 6);
          const angle = 2.53 + .34 * Math.sin(phase * 5) + .15 * Math.sin(phase * 9) + .20 * portrait;
          // Rise over the fjord, harbour cliffs and tree line before they
          // can pass between the tracking camera and the carriages.
          const crane = .48 * glide(time, 36, 42, 63, 70) + .68 * glide(time, 209, 216, 238, 246)
            + .5 * glide(time, 332, 336, 372, 379);
          const elevation = .17 + wideShot * .31 + .11 * Math.sin(phase * 8) + .18 * portrait + crane;
          const targetZ = 1.5 + wideShot * 7 + 2 * portrait;
          distance = 23 + wideShot * 15 + portrait * (8 + wideShot * 5);
          if (resetOrbit) {
            extYaw = angle; extPitch = elevation; focusZ = targetZ; extDist = distance;
            resetOrbit = false;
          } else {
            extYaw += turn(angle - extYaw) * (1 - Math.exp(-dt * .86));
            extPitch = THREE.MathUtils.damp(extPitch, elevation, 1.2, dt);
            focusZ = THREE.MathUtils.damp(focusZ, targetZ, 1.1, dt);
          }
          pointAt(s + 12, ends[0]); pointAt(s - 15.8, ends[1]); pointAt(s - 43, ends[2]);
        }
        extDist = THREE.MathUtils.damp(extDist, distance, guiding ? 1.25 : 8, dt);
        extra = THREE.MathUtils.damp(extra, calm ? 0 : 4 * THREE.MathUtils.smoothstep(v, 20, 139), 1.8, dt);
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
      if (!pointers.size) { yaw += glideX * coast; pitch = THREE.MathUtils.clamp(pitch + glideY * coast, -1.35, 1.45); glideX *= decay; glideY *= decay; }
      if (ahead || side || keys.size) quiet = 0;
      const was = guiding; guiding = cinema && quiet > 9 && !board.visible; if (was !== guiding) events.onCinema?.(guiding);
      let wantExtra = 0;
      const following = guiding && !aimBoard;
      if (guiding || aimBoard) {
        if (aimBoard) aim.set(aimYaw, aimPitch, 0);
        else gazeAt(time, cabin, whale);
        const { x: ty, y: tp } = aim;
        wantExtra = aim.z;
        // A heavy, critically damped head: never faster than a slow turn.
        const k = aimBoard ? 5 : .62, d = 2 * Math.sqrt(k), top = aimBoard ? 1.4 : .34;
        vYaw = THREE.MathUtils.clamp(vYaw + (turn(ty - yaw) * k - vYaw * d) * dt, -top, top); vPitch = THREE.MathUtils.clamp(vPitch + ((tp - pitch) * k - vPitch * d) * dt, -top * .6, top * .6);
        yaw += vYaw * dt; pitch += vPitch * dt; if (aimBoard && Math.abs(turn(ty - yaw)) < .01 && Math.abs(tp - pitch) < .01) aimBoard = 0;
      } else { vYaw *= decay; vPitch *= decay; }
      zoom = THREE.MathUtils.damp(zoom, wantZoom, 9, dt);
      // Use a subtle lens change. Parallax comes from the actual motion.
      const rush = calm ? 0 : 5 * THREE.MathUtils.smoothstep(v, 20, 139);
      extra = THREE.MathUtils.damp(extra, rush + wantExtra, 1.8, dt);
      const wide = seat.aspect < .7 ? 84 : seat.aspect < 1.1 ? 76 : seat.aspect < 1.5 ? 70 : 66;
      // While the gaze is guided and not held on a landmark, look where the line is about to go.
      let ly = 0, lp = 0;
      if (following && !calm) {
        pointAt(s + 42 + v * 1.55, lead).applyMatrix4(back).sub(body);
        const w = 1 - .75 * pinWeight; ly = THREE.MathUtils.clamp(Math.atan2(-lead.x, -lead.z), -.55, .55) * .45 * w; lp = THREE.MathUtils.clamp(Math.atan2(lead.y, Math.hypot(lead.x, lead.z)), -.45, .45) * .38 * w;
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
    setCinema(on: boolean) { if (!on && exterior) extDist = wantExtDist = fittedDistance; cinema = on; quiet = on ? 99 : quiet; },
    setStick(x: number, y: number) { stickX = x; stickY = y; },
    setSeated(on: boolean) { sit = on; },
    setExterior(on: boolean) { exterior = on; if (on) { resetOrbit = true; if (seat.aspect < .77) extDist = wantExtDist = Math.max(29, extDist); quiet = 99; glideX = glideY = 0; } },
    get exterior() { return exterior; },
    /** Positions `camera` in world space for the 360° exterior orbit view around the moving train. */
    applyExterior(cabin: THREE.Matrix4, camera: THREE.PerspectiveCamera, submerged = 0) {
      extTarget.set(0, 1.4, focusZ).applyMatrix4(cabin);
      const cp = Math.cos(extPitch), sp = Math.sin(extPitch);
      // Orbit in the train's heading frame so dragging 360° orbits smoothly around the moving consist!
      extPos.set(Math.sin(extYaw) * cp * extDist, sp * extDist + 1.4, Math.cos(extYaw) * cp * extDist + focusZ).applyMatrix4(cabin);
      extCam.position.copy(extPos); extCam.up.set(0, 1, 0); extCam.lookAt(extTarget);
      fittedDistance = extDist;
      if (guiding && !calm) {
        // Fit both ends and the bend in camera space. A simple aspect-ratio
        // multiplier can still clip the tail on the tighter turns.
        extCam.updateMatrixWorld();
        const half = .88 * Math.tan(camera.fov * Math.PI / 360);
        for (const point of ends) {
          local.copy(point); local.y += 1.4; local.applyMatrix4(extCam.matrixWorldInverse);
          const required = Math.max((Math.abs(local.x) + 2.65) / camera.aspect, Math.abs(local.y) + 2.65) / half;
          fittedDistance = Math.max(fittedDistance, extDist + local.z + required);
        }
        extPos.sub(extTarget).setLength(fittedDistance).add(extTarget);
      }
      // Inside the pressure tube orbit the nose, clear of reef and cave walls.
      if (submerged) {
        extTarget.lerp(local.set(0, 1.3, -1.5).applyMatrix4(cabin),submerged);
        const radius = THREE.MathUtils.clamp(extDist * .53, 7, 13) + panorama*11;
        extCam.up.setFromMatrixColumn(cabin,1);
        extPos.lerp(local.set(Math.sin(extYaw)*cp*radius, 1.3+sp*radius, Math.cos(extYaw)*cp*radius-1.5).applyMatrix4(cabin),submerged);
        extCam.position.copy(extPos); extCam.lookAt(extTarget);
      }
      camera.position.copy(extPos); camera.quaternion.copy(extCam.quaternion); camera.updateMatrixWorld();
    },
    reset() { body.copy(home); yaw = 0; pitch = .04; vYaw = vPitch = 0; wantZoom = 1; quiet = 99; },
    settle() { resetOrbit = true; quiet = 99; heave = vYaw = vPitch = 0; },
    look(y: number, p: number) { yaw = y; pitch = p; quiet = -1e9; aimBoard = 0; }, stand(x: number, y: number, z: number) { body.set(x, y, z); },
    orbit(y: number, p: number, d = 23) { exterior = true; extYaw = y; extPitch = p; extDist = wantExtDist = d; quiet = -1e9; },
    dispose() { stop.abort(); windows.dispose(); cabinScene.remove(board); },
  };
}

