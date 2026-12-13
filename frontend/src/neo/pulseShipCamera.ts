import type { CinemaCamPreset } from "./PulseCinemaView";

export const SHIP_SCALE = 12.5; // 300 m length overall
export const SERVICE_SPEED = 12.4;
type Mode = CinemaCamPreset | "board";
type Shot = { bearing: number; lift: number; range: number; aim: number; lens: number; shift: number; offset: number };
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const tau = Math.PI * 2;
const shot = (bearing: number, lift: number, range: number, aim: number, lens = 1.8): Shot =>
  ({ bearing, lift, range, aim, lens, shift: .035, offset: 0 });

// Durations in seconds, distances in hull units. Continuous takes with eased
// crane moves. One turn per reel so the last frame flows back into the first.
const reel: [number, Shot][] = [
  [0,  shot(.89, 4.3, 15, 4.2, 1.79)],
  [10, shot(.47, 1.05, 14.2, 3.8, 1.65)],
  [19, shot(.02, 3.6, 13.4, -.6, 1.72)],
  [30, shot(-.98, 10, 19, -4, 1.74)],
  [41, shot(-1.64, 20, 23, -2, 1.56)],
  [53, shot(-2.54, 7, 18.5, -3.6, 1.88)],
  [64, shot(-3.85, 2.5, 16, 3.8, 1.75)],
  [75, shot(-4.74, 6, 16, 5, 1.77)],
  [85, shot(.89 - tau, 4.3, 15, 4.2, 1.79)],
];
function sequence(seconds: number) {
  const t = seconds % reel[reel.length - 1][0];
  let i = 1;
  while (t > reel[i][0]) i++;
  const [start, from] = reel[i - 1], [end, to] = reel[i];
  const u = (t - start) / (end - start), k = u * u * (3 - 2 * u);
  const target = { ...from };
  for (const key of Object.keys(target) as (keyof Shot)[]) target[key] += (to[key] - from[key]) * k;
  target.bearing = from.bearing + (to.bearing - from.bearing) * (.6 * u + .4 * k);
  return target;
}

export function createShipCamera() {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  let mode: Mode = "board", clock = 0, current: Shot | undefined;
  let manual = shot(.7, 5, 18, 3);
  function select(next: Mode) {
    if (mode === next) return;
    mode = next;
    clock = 0;
    if (next === "manual" && current) manual = { ...current };
    notify();
  }
  function frame(seconds: number, dt: number, aspect: number, still: boolean, scroll: number, pointer: number) {
    clock += still ? 0 : dt;
    const t = clock, narrow = clamp((1.47 - aspect) / 1.05, 0, 1);
    let goal: Shot;
    switch (mode) {
      case "auto": goal = sequence(t); break;
      case "orbit": {
        const a = .88 + t * .104;
        goal = shot(a, 6.5 + Math.sin(t * .21) * 3.1, 18.5, Math.sin(a) * 4.5);
        break;
      }
      case "aerial": goal = shot(-1.18 + Math.sin(t * .12) * .39, 19, 16.5, -2.6, 1.53); break;
      case "low": goal = shot(.87 + Math.sin(t * .16) * .22, .78 + .15 * Math.sin(t * .45), 11.5, 6.4, 1.66); break;
      case "close": goal = shot(.14 + Math.sin(t * .14) * .22, 3.9, 8.8, Math.cos(t * .18) * 4.9, 1.69); break;
      case "manual": goal = { ...manual }; break;
      case "board": {
        const pan = Math.sin(seconds * .09);
        goal = shot(.49 + .27 * pan + pointer * .07, 4.5 + .8 * pan, 23.5, 2.3, 1.84);
        goal.shift = -.61 + clamp(scroll, 0, .32);
        goal.offset = aspect > 1.3 ? .115 : 0;
        break;
      }
    }
    if (mode !== "manual") {
      // Turn towards the bow on phones, then pull the dolly back to protect
      // the silhouette. A detail insert is intentionally allowed to crop.
      const detail = mode === "low" || mode === "close";
      if (mode === "board" || mode === "low" || mode === "auto" && t % 85 < 19) {
        const bias = mode === "auto" ? clamp((19 - t % 85) / 9, 0, 1) : 1;
        goal.bearing += narrow * bias * (1.34 - goal.bearing);
      }
      if (mode === "auto" && t % 85 > 75) goal.bearing += narrow * .45 * clamp((t % 85 - 75) / 10, 0, 1);
      const side = Math.abs(Math.cos(goal.bearing));
      const hero = mode === "auto" ? clamp(Math.max(10 - t % 85, t % 85 - 75) / 7, 0, 1) : 0;
      goal.range += narrow * (detail ? .4 : mode === "board" ? 1.1 : 3 + side * 12 - hero * 6.5);
      if (mode === "board") goal.shift += narrow * .05;
      goal.lens *= 1 - narrow * (.24 + hero * .065);
      if (mode === "board") goal.lens *= 1 - .145 * clamp((.66 - aspect) * 5, 0, 1);
      if (mode !== "board") {
        goal.shift += .065 * narrow;
        goal.offset -= (.085 + .13 * narrow) * hero;
      }
    }
    if (!current || still) current = { ...goal };
    const pose = current;
    const ease = 1 - Math.exp(-dt * (mode === "manual" ? 10 : 2.45));
    for (const key of Object.keys(goal) as (keyof Shot)[]) {
      const delta = goal[key] - pose[key];
      pose[key] += (key === "bearing" ? Math.atan2(Math.sin(delta), Math.cos(delta)) : delta) * ease;
    }
    const { bearing, lift, aim, lens, shift, offset } = pose;
    // Clamp even between presets. The dolly cannot pass through the deck
    // on a cross-ship transition, or when a touch orbit changes direction.
    const end = Math.sin(bearing);
    const along = Math.max(0, (14 - aim * Math.sign(end)) / Math.max(.001, Math.abs(end)));
    const abeam = 4.8 / Math.max(.001, Math.abs(Math.cos(bearing)));
    const range = Math.max(pose.range, Math.min(along, abeam));
    const shipX = SERVICE_SPEED * seconds;
    const y = lift + .052 * Math.sin(seconds * .72);
    return {
      x: shipX + (aim + Math.sin(bearing) * range) * SHIP_SCALE,
      y: y * SHIP_SCALE, z: -Math.cos(bearing) * range * SHIP_SCALE,
      pitch: Math.atan2(y - 2.04, range), yaw: -bearing,
      F: lens, horizon: shift, offset, shipX,
    };
  }
  return {
    select, frame,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    get mode() { return mode; },
    steer(dx: number, dy: number, zoom: number) {
      select("manual");
      manual.bearing += dx * .005;
      manual.lift = clamp(manual.lift + dy * .043, .75, 33);
      manual.range = clamp(manual.range * zoom, 7.5, 52);
      manual.aim *= 1 - Math.min(.15, Math.abs(dx) * .004);
      notify();
    },
  };
}
export type ShipCamera = ReturnType<typeof createShipCamera>;
export type ShipFrame = ReturnType<ShipCamera["frame"]>;
