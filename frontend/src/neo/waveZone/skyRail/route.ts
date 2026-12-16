import * as THREE from "three";
import data from "./route.json";

/** The line baked by scripts/wave-zone/sky-rail/route.py: points every ~6 m, a clock that takes exactly
 * `duration` seconds round the loop, and the chapter marks. */
const points = data.p as number[];
const count = points.length / 3;
export const rideSeconds = data.duration as number;
export type ChapterId = "depart" | "shore" | "headland" | "fjord" | "summit" | "clouds" | "gate" | "city" | "harbour" | "bay" | "reef" | "cavern" | "return";
export const chapters = (data.marks as [ChapterId, number][]).map(([id, s]) => ({ id, s }));
/** Where the two gates stand: into the other sky, and out of it above the city. */
export const gateIn = chapters.find(c => c.id === "gate")!.s;
export const gateOut = (data as { gateOut?: number }).gateOut ?? (gateIn + 840);

function sampleSpline(u: number, out: THREE.Vector3) {
  const i = Math.floor(u), f = u - i, f2 = f * f, f3 = f2 * f;
  const a = ((i - 1 + count) % count) * 3, b = (i % count) * 3, c = ((i + 1) % count) * 3, d = ((i + 2) % count) * 3;
  // Uniform cubic B-spline: twice differentiable, so neither heading nor curvature ever jumps.
  const w0 = (1 - 3 * f + 3 * f2 - f3) / 60, w1 = (4 - 6 * f2 + 3 * f3) / 60, w2 = (1 + 3 * f + 3 * f2 - 3 * f3) / 60, w3 = f3 / 60;
  return out.set(
    points[a] * w0 + points[b] * w1 + points[c] * w2 + points[d] * w3,
    points[a + 1] * w0 + points[b + 1] * w1 + points[c + 1] * w2 + points[d + 1] * w3,
    points[a + 2] * w0 + points[b + 2] * w1 + points[c + 2] * w2 + points[d + 2] * w3,
  );
}

// The serialized coordinates are rounded to decimetres. Measure the actual
// cubic centreline once, including vertical travel. Four chords per span keep
// the distance table small. Endpoint derivatives give a smooth inverse.
const arc = new Float64Array(count + 1);
const metresPerSpan = new Float64Array(count + 1);
let summit = -Infinity;
{
  const a = sampleSpline(0, new THREE.Vector3()), b = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const before = (i + count - 1) % count * 3, after = (i + 1) % count * 3;
    metresPerSpan[i] = Math.hypot(points[after] - points[before], points[after+1] - points[before+1],
      points[after+2] - points[before+2]) / 20;
    let length = 0;
    for (let j = 1; j <= 4; j++) {
      sampleSpline(i + j / 4, b);
      length += a.distanceTo(b);
      summit = Math.max(summit, b.y);
      a.copy(b);
    }
    arc[i+1] = arc[i] + length;
  }
  metresPerSpan[count] = metresPerSpan[0];
}
export const peakAltitude = Math.round(summit);
export const routeLength = arc[count];
const spacing = routeLength / count;
const wrap = (s: number) => ((s % routeLength) + routeLength) % routeLength;

export function pointAt(s: number, out: THREE.Vector3) {
  const d = wrap(s);
  // Spans were sampled at nearly equal intervals, so this usually finds
  // the correct cell directly, without a binary search in the render loop.
  let i = Math.min(count - 1, Math.floor(d / spacing));
  while (i > 0 && arc[i] > d) i--;
  while (i < count - 1 && arc[i+1] < d) i++;
  const h = arc[i+1] - arc[i], u = (d - arc[i]) / h;
  const f = u + u * (1 - u) * ((1 - u) * (h / metresPerSpan[i] - 1) - u * (h / metresPerSpan[i+1] - 1));
  return sampleSpline(i + f, out);
}

// Integrate the speed curve once. Distance, speedometer, camera and scenery
// then share a single clock, independent of the rendering frame rate.
const speeds = Float64Array.from(data.speedMm, value => value / 1000);
const interval = rideSeconds / (speeds.length - 1);
const distances = new Float64Array(speeds.length);
for (let i = 1; i < speeds.length; i++)
  distances[i] = distances[i-1] + interval * (speeds[i-1] + speeds[i]) * .5;
const scale = routeLength / distances[distances.length - 1];
for (let i = 0; i < speeds.length; i++) {
  distances[i] *= scale;
  speeds[i] *= scale;
}
export const peakKmh = Math.round(Math.max(...speeds) * 3.6);

export function progressAt(time: number) {
  if (time <= 0) return { s: 0, v: 0 };
  if (time >= rideSeconds) return { s: routeLength, v: 0 };
  const i = Math.floor(time / interval), dt = time - i * interval;
  const v = speeds[i] + (speeds[i+1] - speeds[i]) * dt / interval;
  return { s: distances[i] + .5 * (speeds[i] + v) * dt, v };
}

export function timeAtDistance(s: number) {
  if (s <= 0) return 0;
  if (s >= routeLength) return rideSeconds;
  let lo = 0, hi = distances.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (distances[mid] <= s) lo = mid; else hi = mid;
  }
  const delta = s - distances[lo], a = (speeds[hi] - speeds[lo]) / interval;
  const v = Math.sqrt(Math.max(0, speeds[lo] ** 2 + 2 * a * delta));
  return lo * interval + (delta > 0 ? 2 * delta / (speeds[lo] + v) : 0);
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
    const v = progressAt(timeAtDistance(s)).v;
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
  // Span the wheelbase to suppress heading noise from decimetre rounding.
  // The centre still follows the exact spline, including at the loop seam.
  pointAt(s + 8, ahead); pointAt(s - 8, behind);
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
