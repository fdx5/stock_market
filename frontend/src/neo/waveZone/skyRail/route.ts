import * as THREE from "three";
import data from "./route.json";

/** The line baked by scripts/wave-zone/sky-rail/route.py: points every ~6 m, a clock that takes exactly
 * `duration` seconds round the loop, and the chapter marks. */
const points = data.p as number[];
const count = points.length / 3;
export const routeLength = data.length as number;
export const rideSeconds = data.duration as number;
const spacing = routeLength / count;
const knotT = (data.t as number[]).map(v => v / 100);
const knotV = (data.v as number[]).map(v => v / 10);
const knotS = 4 * spacing;

export type ChapterId = "depart" | "shore" | "headland" | "fjord" | "summit" | "clouds" | "gate" | "city" | "harbour" | "bay" | "return";
export const chapters = (data.marks as [ChapterId, number][]).map(([id, s]) => ({ id, s }));
/** Where the two gates stand: into the other sky, and out of it above the city. */
export const gateIn = chapters.find(c => c.id === "gate")!.s;
export const gateOut = (data as { gateOut?: number }).gateOut ?? (gateIn + 840);

const wrap = (s: number) => ((s % routeLength) + routeLength) % routeLength;

export function pointAt(s: number, out: THREE.Vector3) {
  const u = wrap(s) / spacing, i = Math.floor(u), f = u - i, f2 = f * f, f3 = f2 * f;
  const a = ((i - 1 + count) % count) * 3, b = (i % count) * 3, c = ((i + 1) % count) * 3, d = ((i + 2) % count) * 3;
  // Uniform cubic B-spline: twice differentiable, so neither heading nor curvature ever jumps.
  const w0 = (1 - 3 * f + 3 * f2 - f3) / 60, w1 = (4 - 6 * f2 + 3 * f3) / 60, w2 = (1 + 3 * f + 3 * f2 - 3 * f3) / 60, w3 = f3 / 60;
  return out.set(
    points[a] * w0 + points[b] * w1 + points[c] * w2 + points[d] * w3,
    points[a + 1] * w0 + points[b + 1] * w1 + points[c + 1] * w2 + points[d + 1] * w3,
    points[a + 2] * w0 + points[b + 2] * w1 + points[c + 2] * w2 + points[d + 2] * w3,
  );
}

// Use the terminal dwell for a gradual rolling departure and approach.
// Blend even powers so distance and velocity both match the baked cruise
// at the join, with zero velocity where the two halves of the loop meet.
function ramp(elapsed: number, duration: number, distance: number, velocity: number) {
  const u = THREE.MathUtils.clamp(elapsed / duration, 0, 1);
  const k = (velocity * duration / distance - 2) / 4;
  return {
    s: distance * ((1 - k) * u ** 2 + k * u ** 6),
    v: distance / duration * (2 * (1 - k) * u + 6 * k * u ** 5),
  };
}

/** Distance travelled `time` seconds into the ride, and the speed there. */
export function progressAt(time: number) {
  const last = knotT.length - 1;
  const launch = 7, approach = last - 6;
  if (time <= knotT[launch]) return ramp(time, knotT[launch], launch * knotS, knotV[launch]);
  if (time >= knotT[approach]) {
    const end = ramp(rideSeconds - time, rideSeconds - knotT[approach], routeLength - approach * knotS, knotV[approach]);
    return { s: routeLength - end.s, v: end.v };
  }
  let lo = 0, hi = last;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (knotT[m] <= time) lo = m; else hi = m; }
  const h = knotT[hi] - knotT[lo], u = (time - knotT[lo]) / h, u2 = u * u, u3 = u2 * u;
  // Monotone Hermite: end slopes limited to three times the mean speed of the segment.
  const mean = knotS / h, v0 = Math.min(lo ? knotV[lo] : 0, 3 * mean), v1 = Math.min(knotV[hi], 3 * mean);
  const s = lo * knotS * (2 * u3 - 3 * u2 + 1) + h * v0 * (u3 - 2 * u2 + u) + hi * knotS * (-2 * u3 + 3 * u2) + h * v1 * (u3 - u2);
  const v = (6 * u2 - 6 * u) / h * (lo - hi) * knotS + v0 * (3 * u2 - 4 * u + 1) + v1 * (3 * u2 - 2 * u);
  return { s, v: Math.max(0, v) };
}

/** Invert the baked distance curve for chapter jumps and manual braking. */
export function timeAtDistance(s: number) {
  if (s <= 0) return 0;
  if (s >= routeLength) return rideSeconds;
  let lo = 0, hi = rideSeconds;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (progressAt(mid).s < s) lo = mid; else hi = mid;
  }
  return hi;
}

// Aerodynamic high-speed banking into sweeping curves, up to ~15 degrees.
const bank = (() => {
  const raw = new Float32Array(count), out = new Float32Array(count);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    pointAt(s - 24, a); pointAt(s, b); pointAt(s + 24, c);
    const h0 = Math.atan2(b.x - a.x, -(b.z - a.z)), h1 = Math.atan2(c.x - b.x, -(c.z - b.z));
    const turn = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)) / 24;
    const v = knotV[Math.min(knotV.length - 1, i >> 2)];
    raw[i] = THREE.MathUtils.clamp(Math.atan(v * v * turn / 9.8 * .36), -.26, .26);
  }
  for (let i = 0; i < count; i++) {
    let sum = 0, w = 0;
    for (let k = -16; k <= 16; k++) { const g = Math.exp(-k * k / 90); sum += g * raw[(i + k + count) % count]; w += g; }
    out[i] = sum / w;
  }
  return out;
})();

const ahead = new THREE.Vector3(), behind = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), forward = new THREE.Vector3();
const worldUp = new THREE.Vector3(0, 1, 0);
/** The line's own frame at `s`: -z forward, +x right, +y up, banked. */
export function frameAt(s: number, out: THREE.Matrix4, banking = 1) {
  pointAt(s + 3, ahead); pointAt(s - 3, behind);
  forward.copy(ahead).sub(behind).normalize();
  right.crossVectors(forward, worldUp).normalize();
  up.crossVectors(right, forward);
  const u = wrap(s) / spacing, i = Math.floor(u) % count, f = u - Math.floor(u);
  const roll = (bank[i] * (1 - f) + bank[(i + 1) % count] * f) * banking;
  const c = Math.cos(roll), n = Math.sin(roll);
  ahead.copy(right).multiplyScalar(c).addScaledVector(up, -n);
  behind.copy(up).multiplyScalar(c).addScaledVector(right, n);
  forward.negate();
  out.makeBasis(ahead, behind, forward);
  pointAt(s, right);
  return out.setPosition(right);
}
