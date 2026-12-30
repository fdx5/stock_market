import FLOOR from "./layout.json";

const RAD = Math.PI / 180;
const RADIUS = .32;
const RAIL_CLEARANCE = .12;

/* The v5 atrium is round: walking is a disc, blocked by circles (core, columns, planters) and by
 * annular sectors (desk rows with their chairs, lounges, pools, the central counter with gaps). */
type Arc = { r0: number; r1: number; a0: number; a1: number; h?: number; gaps?: number[]; gap?: number };
type Circle = { x: number; z: number; r: number };
const ARCS = FLOOR.arcs as Arc[];
const CIRCLES = FLOOR.circles as Circle[];
/** Angle of (x, z) in degrees from +z toward +x, 0..360 — the layout's convention. */
export const angleOf = (x: number, z: number) => (Math.atan2(x, z) / RAD + 360) % 360;
export const within = (t: number, a0: number, a1: number) => a1 - a0 >= 360 || ((t - a0) % 360 + 360) % 360 <= a1 - a0;
const near = (t: number, g: number) => Math.abs(((t - g) % 360 + 540) % 360 - 180);

/* Four floors: the ground disc and three gallery rings, joined by a switchback stair (flights whose
 * height follows the angle, with landings) and two glass elevators. A position is walkable when a
 * surface lies under it within a step of the current height. */
type Flight = { r0: number; r1: number; aFrom: number; aTo: number; y0: number; y1: number };
type Patch = { r0: number; r1: number; a0: number; a1: number; y: number; elevator?: number };
type Ring = { r0: number; r1: number; y: number };
const WALK = FLOOR.walk as unknown as { r: number; galleries: Ring[]; flights: Flight[]; landings: Patch[]; thresholds: Patch[] };
const LANDINGS_AND_THRESHOLDS: Patch[] = [...WALK.landings, ...WALK.thresholds];
export const LIFTS = (FLOOR as unknown as { elevators: { id: number; x: number; z: number; r: number; levels: number[] }[] }).elevators ?? [];
export const FLOORS = [0, ...(FLOOR.levels as number[])];
const STEP = .62;
export const CABIN_WALK = .1;           // the cabin floor is walkable to 10 cm inside the glass
const inSector = (r: number, t: number, p: { r0: number; r1: number; a0: number; a1: number }) =>
  r >= p.r0 && r <= p.r1 && within(t, p.a0, p.a1);
export const levelOf = (y: number) => FLOORS.reduce((best, f, i) => Math.abs(f - y) < Math.abs(FLOORS[best] - y) ? i : best, 0);

function galleryClear(x: number, z: number, level: number) {
  for (const c of CIRCLES as (Circle & { level?: number })[]) {
    if ((c.level === undefined || c.level === level) && Math.hypot(x - c.x, z - c.z) < c.r + RADIUS) return false;
  }
  return true;
}
/** Height of the walkable surface under (x, z) nearest to y, or null. cabins: current cabin heights. */
export function surfaceAt(x: number, z: number, y: number, cabins: number[] = []): number | null {
  const r = Math.hypot(x, z), t = angleOf(x, z);
  let best: number | null = null;
  const take = (h: number) => { if (Math.abs(h - y) <= STEP && (best === null || Math.abs(h - y) < Math.abs(best - y))) best = h; };
  if (Math.abs(y) <= STEP && walkable(x, z, cabins)) take(0);
  WALK.galleries.forEach((g, i) => { if (r >= g.r0 && r <= g.r1 && galleryClear(x, z, i + 1)) take(g.y); });
  for (const flight of WALK.flights) {
    if (r < flight.r0 + RAIL_CLEARANCE || r > flight.r1 - RAIL_CLEARANCE) continue;
    const height = flightHeight(flight, t, r);
    if (height !== null) take(height);
  }
  for (const L of LANDINGS_AND_THRESHOLDS) if (inSector(r, t, L)) take(L.y);
  LIFTS.forEach((e, i) => { if (Math.hypot(x - e.x, z - e.z) < e.r - CABIN_WALK && cabins[i] !== undefined) take(cabins[i]); });
  return best;
}

export function walkable(x: number, z: number, cabins: number[] = []) {
  const r = Math.hypot(x, z);
  if (r > FLOOR.walk.r) return false;
  if ((CIRCLES as (Circle & { level?: number; cabin?: number })[]).some(c => (c.level === undefined || c.level === 0)
    && !(c.cabin !== undefined && (cabins[c.cabin] ?? 0) < .05) && Math.hypot(x - c.x, z - c.z) < c.r + RADIUS)) return false;
  const t = angleOf(x, z);
  for (const a of ARCS as (Arc & { level?: number })[]) {
    if (a.level !== undefined && a.level !== 0) continue;
    if (r < a.r0 - RADIUS || r > a.r1 + RADIUS) continue;
    const pad = RADIUS / Math.max(r, 1) / RAD;
    if (!within(t, a.a0 - pad, a.a1 + pad)) continue;
    if (a.gaps && a.gaps.some(g => near(t, g) < ((a.gap ?? 0) / 2 - RADIUS) / Math.max(r, 1) / RAD)) continue;
    return false;
  }
  return true;
}

// The ground obstacle under the first flight is expanded by the walker
// radius. Overlap it by that same distance on the approach, at floor height.
// At upper floors the flat landing meets the flight exactly at its endpoint.
function flightHeight(f: Flight, angle: number, radius: number) {
  const span = f.aTo - f.aFrom;
  const u = (((angle - f.aFrom) % 360 + 540) % 360 - 180) / span;
  if (u < 0) return f.y0 === 0 && -u * Math.abs(span) * RAD * radius <= RADIUS ? 0 : null;
  return u <= 1 ? f.y0 + (f.y1 - f.y0) * u : null;
}

type Walker = { x: number; y: number; z: number };

/** Resolve one frame of keyboard or joystick movement in metres. */
export function moveWalker(state: Walker, dx: number, dz: number, cabins: number[]) {
  const nx = state.x + dx, nz = state.z + dz;
  const r = Math.hypot(state.x, state.z);
  for (const f of WALK.flights) {
    if (r < f.r0 || r > f.r1 || state.y < f.y0 - STEP || state.y > f.y1 + STEP) continue;
    const nextR = Math.hypot(nx, nz);
    const height = flightHeight(f, angleOf(nx, nz), nextR);
    if (height === null || Math.abs(height - state.y) > STEP) continue;
    // Resolve both axes together. At a curved rail, keep the tangential
    // movement and stop only the component that would cross the rail.
    const lane = Math.max(f.r0 + RAIL_CLEARANCE, Math.min(f.r1 - RAIL_CLEARANCE, nextR));
    state.x = nx * (lane / nextR);
    state.z = nz * (lane / nextR);
    state.y = height;
    return;
  }
  // Keep the original wall sliding on floors, landings and lift thresholds.
  const hx = surfaceAt(nx, state.z, state.y, cabins);
  if (hx !== null) { state.x = nx; state.y = hx; }
  const hz = surfaceAt(state.x, nz, state.y, cabins);
  if (hz !== null) { state.z = nz; state.y = hz; }
}
