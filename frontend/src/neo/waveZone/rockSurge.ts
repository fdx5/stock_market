import * as THREE from "three";
import type { OceanHandle } from "./ocean";
import { seaDrop, seaPush, seaScale } from "./roomDimensions";

/**
 * Waves slamming into two reefs of dark rock, left and right of the front glass, and exploding
 * upward: up to about the middle height of the lounge front. Twelve burst patterns, picked from
 * a different shuffled bag on each side, so the two sides never echo each other.
 *
 * Every particle is stateless: its path is a closed-form ballistic arc computed in the vertex
 * shader from the event's uniforms and its own random numbers. The CPU only writes a few
 * uniforms when a wave reaches a rock (no per-frame buffer uploads).
 *
 * Positions are in the coast's model frame (same as ocean.ts); the SEA_* defines map them into
 * the world. Gravity is the real 9.81 m/s^2 expressed in that frame (divided by SEA_SCALE).
 */

const SLOTS_PER_SIDE = 3;
const SLOTS = SLOTS_PER_SIDE * 2;
const WATER_Y = -0.96;
// Rise of the tallest bursts in the coast frame: from the waterline to ~7 m above the lounge floor.
const TOP_RISE = (7 + seaDrop) / seaScale - WATER_Y;

// Must stay in sync with ocean.ts coastProfile.
function shoreZ(x: number): number {
  const westBank = THREE.MathUtils.smoothstep(-x, 11.4, 17.6);
  return -10.5 - 0.023 * x + 0.68 * Math.sin(x * 0.172 + 0.72) + 0.31 * Math.sin(x * 0.40 - 1.3) - 2.8 * westBank;
}

function wavePhase(x: number, z: number, clock: number): number {
  const dist = shoreZ(x) - z;
  const xWarp = 0.76 * Math.sin(x * 0.16) + 0.38 * Math.sin(x * 0.36 + clock * 0.14);
  return dist * 0.60 + xWarp + clock * 0.96 + 0.20 * Math.sin(clock * 0.38);
}

/**
 * A burst pattern. Heights are fractions of TOP_RISE, angles in radians.
 *  a: rise, cone half-angle, planar (0 = round cone, 1 = fan in the plane along the rock), emitter width
 *  b: ring radius (crown), pulses, pulse gap (s), zipper delay (s per unit along the rock)
 *  c: lean along shore, lean landward (+) / seaward (-), unused, mist share
 *  d: twin separation, twin height ratio, chunk share, wind drift along shore
 */
type Pattern = { name: string; a: number[]; b: number[]; c: number[]; d: number[] };

const PATTERNS: Pattern[] = [
  // Every burst is a sheet thrown up the rock face that tears into fingers: never a thin column.
  { name: "wide fan",           a: [.92, .62, 1, 2.6],  b: [0, 1, 0, 0],      c: [0, .12, 0, .20],   d: [0, 1, .40, .25] },
  { name: "zipper curtain",     a: [.74, .34, .6, 4.6], b: [0, 1, 0, .16],    c: [0, .16, 0, .22],   d: [0, 1, .44, .30] },
  { name: "overhanging sheet",  a: [.96, .40, .5, 3.0], b: [0, 1, 0, 0],      c: [.04, .55, 0, .30], d: [0, 1, .40, .45] },
  { name: "split V",            a: [1.0, .42, .4, 1.4], b: [0, 1, 0, 0],      c: [0, .14, 0, .22],   d: [2.4, .72, .40, .25] },
  { name: "crown ring",         a: [.62, .55, 0, 1.2],  b: [1.25, 1, 0, 0],   c: [0, .05, 0, .18],   d: [0, 1, .42, .15] },
  { name: "dome burst",         a: [.86, 1.00, 0, 2.0], b: [0, 1, 0, 0],      c: [0, .12, 0, .24],   d: [0, 1, .52, .30] },
  { name: "triple surge",       a: [1.0, .46, .6, 2.4], b: [0, 3, .38, .05],  c: [0, .12, 0, .24],   d: [0, 1, .40, .25] },
  { name: "skimming blast",     a: [.40, 1.18, 1, 3.2], b: [0, 1, 0, 0],      c: [0, .30, 0, .30],   d: [0, 1, .46, .55] },
  { name: "wind-torn sheet",    a: [.94, .48, .7, 2.8], b: [0, 1, 0, .04],    c: [.30, .20, 0, .44], d: [0, 1, .30, 1.6] },
  { name: "overtopping spill",  a: [.70, .45, .8, 3.2], b: [0, 1, 0, .03],    c: [0, .48, 0, .24],   d: [0, 1, .46, .30] },
  { name: "collapsing slab",    a: [.76, .38, 1, 3.6],  b: [0, 2, .24, .06],  c: [0, -.32, 0, .20],  d: [0, 1, .60, .20] },
  { name: "one-sided fan",      a: [.90, .55, 1, 2.4],  b: [0, 1, 0, .10],    c: [.55, .18, 0, .26], d: [0, 1, .40, .40] },
];

type Side = {
  rock: THREE.Vector2;   // coast-frame x, z of the impact face
  facing: number;        // yaw of the face (radians), 0 = facing the open sea (-z)
  bag: number[];
  last: number;
  cycle: number;
  slot: number;
  energy: number;
  strength: () => number;
};

/**
 * Real surf comes in sets: a run of ordinary waves, then two or three big ones together.
 * Returns the strength of each successive wave.
 */
function waveSets(random: () => number, scale: number) {
  let untilSet = 1, inSet = 0;
  return () => {
    if (inSet > 0) { inSet--; return scale * (.92 + random() * .18); }
    if (--untilSet <= 0) { inSet = 1 + Math.floor(random() * 2); untilSet = 4 + Math.floor(random() * 3); return scale * (.95 + random() * .15); }
    return scale * (.48 + random() * .30);
  };
}

function shuffled(random: () => number, avoidFirst: number) {
  const order = PATTERNS.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order[order.length - 1] === avoidFirst) [order[0], order[order.length - 1]] = [order[order.length - 1], order[0]];
  return order;
}

function rockGeometry(random: () => number, radius: number, stretch: THREE.Vector3) {
  const geometry = new THREE.IcosahedronGeometry(radius, 4);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const phase = [random() * 10, random() * 10, random() * 10];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    // Fractured basalt: a few broad facets plus sharp ridges and fine pitting.
    const facets = Math.abs(Math.sin(v.x * 3.1 + phase[0]) + Math.sin(v.y * 2.7 + phase[1]) + Math.sin(v.z * 3.4 + phase[2])) * .12;
    const ridges = Math.abs(Math.sin(v.x * 9.3 + v.z * 6.1 + phase[1])) * .07;
    const pits = Math.sin(v.x * 23. + phase[2]) * Math.sin(v.y * 19. + phase[0]) * Math.sin(v.z * 21.) * .035;
    const r = radius * (.80 + facets + ridges + pits);
    pos.setXYZ(i, v.x * r * stretch.x, v.y * r * stretch.y, v.z * r * stretch.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function buildReef(group: THREE.Group, random: () => number, at: THREE.Vector2, facing: number, scale: number, material: THREE.Material) {
  const reef = new THREE.Group();
  reef.position.set(at.x, WATER_Y, at.y);
  reef.rotation.y = facing;
  const pieces: [number, number, number, number, number, number, number][] = [
    // x, y, z, radius, sx, sy, sz (reef local, -z faces the sea)
    [0, .25, 0, 1.25, 1.35, .95, .95],
    [-1.45, .05, .45, .95, 1.1, .75, 1.0],
    [1.35, .10, .35, 1.0, 1.0, .85, 1.1],
    [.45, -.15, -1.05, .80, 1.25, .60, .80],
    [-.75, -.25, -1.2, .62, 1.0, .55, 1.0],
    [2.3, -.25, -.2, .55, 1.1, .55, 1.0],
    [-2.4, -.30, -.3, .58, 1.0, .5, 1.1],
  ];
  for (const [x, y, z, r, sx, sy, sz] of pieces) {
    const mesh = new THREE.Mesh(rockGeometry(random, r * scale, new THREE.Vector3(sx, sy, sz)), material);
    mesh.position.set(x * scale, y * scale, z * scale);
    mesh.rotation.set(random() * .4, random() * Math.PI * 2, random() * .3);
    reef.add(mesh);
  }
  group.add(reef);
}

const sprayVertex = `
#define SLOTS ${SLOTS}
uniform float clock;
uniform vec4 slotOrigin[SLOTS];   // xyz origin, w start time
uniform vec4 slotFrame[SLOTS];    // x strength, y facing yaw, z seed, w active
uniform vec4 slotA[SLOTS];
uniform vec4 slotB[SLOTS];
uniform vec4 slotC[SLOTS];
uniform vec4 slotD[SLOTS];
attribute float aSlot;
attribute vec4 aRand;
attribute vec4 aRand2;
varying vec2 vUv;
varying float vAlpha, vKind, vAge, vSeed, vLift, vSpeed, vCore, vExpand, vBurstSeed;
varying vec3 vBurst;

const float G = 9.81 / SEA_SCALE;
const float WATER = ${WATER_Y.toFixed(2)};
const float TOP = ${TOP_RISE.toFixed(3)};
const float SPEEDUP = 2.;

float y0Guess(float vy, float t) { return vy * t - .5 * G * t * t; }
void hide() { gl_Position = vec4(2., 2., 2., 1.); vAlpha = 0.; }

void main() {
  int s = int(aSlot + .5);
  vec4 O = slotOrigin[s];
  vec4 F = slotFrame[s];
  vec4 A = slotA[s];
  vec4 B = slotB[s];
  vec4 C = slotC[s];
  vec4 D = slotD[s];
  if (F.w < .5) { hide(); return; }

  float r0 = fract(aRand.x + F.z), r1 = fract(aRand.y + F.z * 1.7), r2 = fract(aRand.z + F.z * 2.3), r3 = aRand.w;
  // Kind: 0 = foamy water chunk, 1 = droplet streak, 2 = mist
  float kind = r0 < 1. - C.w * .40 ? 0. : 2.;

  // Emitter: a line along the rock face (local x), optional crown ring, optional twin jets.
  float along = (aRand2.x - .5) * A.w;
  float twin = 1.;
  if (D.x > 0.) {
    float side = aRand2.y < .5 ? -1. : 1.;
    along = along * .35 + side * D.x * .5;
    twin = side < 0. ? 1. : D.y;
  }
  float twinLean = D.x > 0. ? (aRand2.y < .5 ? -.35 : .35) : 0.;
  float ringAng = aRand2.z * 6.2831853;
  vec2 ringOff = B.x * vec2(cos(ringAng), sin(ringAng) * .6);

  // Pulses and the zipper: launch delay.
  float pulse = floor(aRand2.w * B.y);
  // Each hit throws three overlapping fans, a beat apart, each a little lower and turned.
  float subId = floor(fract(aRand.y * 5.73 + F.z) * 3.);
  float delay = pulse * B.z + B.w * (along + A.w * .5) + r3 * .06 + subId * .10;
  float pulseLift = B.y > 1.5 ? .55 + .45 * (pulse + 1.) / B.y : 1.;
  float tReal = clock - O.w - delay;
  if (tReal <= 0.) { hide(); return; }
  // The blast runs at twice real time: the sea is drawn 3x up, and the eye reads the burst as violent.
  float t = tReal * SPEEDUP;

  // A broad sheet with a spreading skirt; height varies across it, never one central spike.
  // Most water stays near the core of each fan; the skirt thins out.
  float offAxis = pow(r1, 1.5);
  float rise = TOP * A.x * F.x * twin * pulseLift * (1. - .30 * offAxis * offAxis) * (.70 + .30 * r2);
  if (kind > .5 && kind < 1.5) rise *= .45 + .65 * r3;
  // Half the water leaves in a few ragged fingers, each with its own height and bearing.
  float fingerId = floor(fract(aRand.x * 13.7 + F.z * 3.1) * 7.);
  float fh = fract(sin(fingerId * 78.233 + F.z * 51.7) * 43758.5);
  bool inFinger = fract(aRand2.y * 7.13) < .30;
  if (inFinger) rise *= .55 + .65 * fh;
  rise *= 1. - .16 * subId;
  float vy = sqrt(2. * G * max(rise, .05));
  float cone = A.y * (inFinger ? .45 + .55 * fract(fh * 7.7) : .25 + .75 * offAxis);
  float az = inFinger ? fh * 6.2831853 + (r2 - .5) * .45 : r2 * 6.2831853;
  vec2 dirH = mix(vec2(cos(az), sin(az)), vec2(sign(cos(az)), 0.) * (.6 + .4 * abs(cos(az))), A.z);
  float turn = (subId - 1.) * .38;
  dirH = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * dirH;
  vec2 vh = dirH * tan(min(cone, 1.35)) * vy;
  if (B.x > 0.) vh += normalize(ringOff) * vy * .38;
  vh += vec2(C.x + twinLean, C.y) * vy;           // lean: along shore, landward
  vec2 wind = vec2(D.w * .9, .35);

  // Air drag by drop size: big drops and ribbons fly ballistic, fine drops stall and hang.
  float drag = kind < .5 ? .22 : .20 + 2.6 * (1. - r3) * (1. - r3);
  // The jet first climbs the rock face; the sheet leaves the face and fans out a moment later.
  float detach = .16 * vy / G * (1. - .6 * offAxis);
  vec2 hLocal;
  float y, life, age, vyNow;
  vec2 vNow;
  if (kind > 1.5) {
    // Smoke: torn off the sheet at some point of its climb, it hangs, swells, drifts on the
    // wind and dissolves (alpha erodes in the fragment shader).
    float apex = vy / G;
    float tau = apex * (.20 + .85 * r3);
    float eT = exp(-.30 * tau);
    vec2 hTau = vh * (1. - eT) / .30 + wind * (tau - (1. - eT) / .30);
    float yTau = WATER + .15 + vy * tau - .5 * G * tau * tau;
    float tm = (t - tau) / SPEEDUP;                // real seconds since it broke away
    if (tm <= 0.) { hide(); return; }
    float slow = (1. - exp(-1.4 * tm)) / 1.4;
    vec2 vTau = vh * eT;
    hLocal = vec2(along, 0.) + ringOff + hTau + vTau * .30 * slow + wind * 1.2 * tm;
    y = yTau + (vy - G * tau) * .30 * slow + .16 * tm;
    life = 2.4 + 2.4 * r1;
    age = tm / life;
    vNow = wind; vyNow = .2;
  } else {
    float th = max(0., t - detach);
    float e = exp(-drag * th);
    float travel = (1. - e) / drag;
    float windRise = smoothstep(0., 2., y0Guess(vy, t)) ;
    hLocal = vec2(along, 0.) + ringOff + vh * travel + wind * (th - travel) * (.4 + .6 * windRise);
    // Vertical motion with linear drag. Inside the jet the drops ride the air it drags along, so
    // they feel only part of the drag while rising; the launch speed is solved so the burst still
    // reaches its height, and fine drops then sink slowly at their low terminal speed.
    float kv = drag * .45;
    float hTarget = vy * vy / (2. * G);
    float v = vy;
    for (int i = 0; i < 4; i++) {
      float f = (v - G / kv * log(1. + kv * v / G)) / kv - hTarget;
      v -= f / max(v / (G + kv * v), 1e-3);
    }
    vy = v;
    float ev = exp(-kv * t);
    y = WATER + .15 + (vy + G / kv) * (1. - ev) / kv - G * t / kv;
    float tApex = log(1. + kv * vy / G) / kv;
    float yApex = WATER + .15 + hTarget;
    float vt = G / kv;
    life = tApex + min(sqrt(2. * (yApex - WATER + .4) / G) * 1.15, (yApex - WATER + .4) / vt + 1. / kv);
    age = t / life;
    vNow = (vh * e + wind * (1. - e)) * SPEEDUP;
    vyNow = ((vy + vt) * ev - vt) * SPEEDUP;
  }
  if (age >= 1.) { hide(); return; }

  float cy = cos(F.y), sy = sin(F.y);
  // Local x = along the rock, local z = landward (+) / seaward (-)
  vec3 p = O.xyz + vec3(hLocal.x * cy - hLocal.y * sy, y - WATER, hLocal.x * sy + hLocal.y * cy);

  vec3 world = p * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH);
  vec4 view = viewMatrix * vec4(world, 1.);

  // Velocity for streak alignment (screen-space motion blur of the droplets).
  vec3 vel = vec3(vNow.x * cy - vNow.y * sy, vyNow, vNow.x * sy + vNow.y * cy) * SEA_SCALE;
  vec3 vView = mat3(viewMatrix) * vel;
  vec2 dir2 = length(vView.xy) > 1e-4 ? normalize(vView.xy) : vec2(0., 1.);
  float speed = length(vel);
  // One pixel at this depth (for ~1000 px tall views); tiny droplets never drop below it.
  float pixel = 2. * -view.z / (projectionMatrix[1][1] * 1000.);

  float size;
  float coverage = 1.;
  vec2 quad = position.xy;
  if (kind < .5) {
    // Spray cloud: soft overlapping drops; only a slight smear along the flight.
    size = SEA_SCALE * (.16 + .20 * r3) * (.75 + .45 * F.x) * (1. + 1.2 * age);
    if (size < 1.6 * pixel) { coverage = size / (1.6 * pixel); size = 1.6 * pixel; }
    float stretch = 1. + clamp(speed * .004 / size, 0., .6) * (1. - age);
    quad = mat2(dir2.y, -dir2.x, dir2.x, dir2.y) * vec2(quad.x, quad.y * stretch);
  } else if (kind < 1.5) {
    size = SEA_SCALE * (.018 + .030 * r3 * r3);
    if (size < 1.4 * pixel) { coverage = size / (1.4 * pixel); size = 1.4 * pixel; }
    float len = 1. + clamp(speed * .004 / size, 0., 1.2);
    quad = mat2(dir2.y, -dir2.x, dir2.x, dir2.y) * vec2(quad.x, quad.y * len);
    coverage /= pow(len, .25);
  } else {
    size = SEA_SCALE * (.45 + .75 * r3) * (1. + 2.2 * age);
    float rot = r1 * 6.28 + tReal * (r2 - .5) * .6;
    quad = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * quad;
  }
  view.xy += quad * size;
  gl_Position = projectionMatrix * view;
  // Position inside the burst (coast frame), per fragment: the spray texture lives here, shared by
  // every overlapping particle, so the cloud shows one continuous clumpy pattern, not stamps.
  vBurst = (p - O.xyz) + transpose(mat3(viewMatrix)) * vec3(quad * size, 0.) / SEA_SCALE;
  vExpand = 1. + .55 * tReal;
  vBurstSeed = F.z * 17.3;

  float underwater = smoothstep(WATER - .05, WATER + .35, y);
  float fadeIn = smoothstep(0., kind > 1.5 ? .35 : .04, kind > 1.5 ? age * life : tReal);
  float fadeOut = kind > 1.5 ? 1. : 1. - smoothstep(.72, 1., age);
  vAlpha = underwater * fadeIn * fadeOut * coverage * clamp(F.x * 1.15, 0., 1.);
  vUv = position.xy + .5;
  vKind = kind;
  vAge = age;
  vSeed = r3 + r1 * 7.;
  vLift = clamp((y - WATER) / TOP, 0., 1.);
  // Core of the fan (low off-axis, early) is dense and white; the outskirts are faint.
  vCore = (1. - offAxis) * (1. - .5 * age) * (1. - .25 * subId);
  vSpeed = speed;
}`;

const sprayFragment = `
uniform sampler2D field;
uniform sampler2D foam;
varying vec2 vUv;
varying float vAlpha, vKind, vAge, vSeed, vLift, vSpeed, vCore, vExpand, vBurstSeed;
varying vec3 vBurst;
void main() {
  if (vAlpha < .004) discard;
  vec2 c = vUv - .5;
  float r = length(c) * 2.;
  if (r > 1. && vKind > .5) discard;
  vec3 col;
  float a;
  if (vKind < .5) {
    // Spray cloud: the clumps come from noise fixed in the burst's own space and swelling with
    // it, so overlapping particles read as one mass of clotted droplets that tears apart.
    vec3 q = vBurst / vExpand;
    vec2 qa = vec2(q.x + q.z * .6, q.y) * .9 + vec2(vBurstSeed, vBurstSeed * 1.37);
    float clumpA = texture2D(field, qa).a;
    float clumpB = texture2D(field, qa * 2.3 + vec2(.31, .17)).a;
    float grain = texture2D(field, qa * 5.1 + vec2(.73, .41)).b;
    float n = clumpA * .50 + clumpB * .32 + grain * .30;
    float soft = exp(-3.2 * r * r) * (1. - smoothstep(.8, 1., r));
    float tear = .20 + .30 * vAge + .22 * (1. - vCore);
    float clot = smoothstep(tear, tear + .22, n);
    a = soft * clot * mix(.22, .70, vCore);
    col = mix(vec3(.12, .58, .88), vec3(.86, 1.02, 1.10), smoothstep(.25, .85, vCore * .8 + clot * .3)) * (.95 + .25 * vLift);
  } else if (vKind < 1.5) {
    // Droplet streak: bright core, soft edges.
    a = exp(-5. * r * r) * mix(.45, 1., vCore);
    col = mix(vec3(.30, .85, 1.20), vec3(.90, 1.05, 1.12), vCore) * (1.05 + .3 * vLift);
  } else {
    // Mist veil: soft and patchy, thinning as it spreads.
    float n = texture2D(field, vUv * .6 + vSeed).b;
    // Smoke-like veil: two drifting noise layers; the thin parts erode away first as it ages.
    vec2 q = vUv * 1.1 + vSeed;
    float n1 = texture2D(field, q + vec2(vAge * .18, -vAge * .10)).b;
    float n2 = texture2D(field, q * 2.3 - vec2(vAge * .25, vAge * .05) + n1 * .3).b;
    float wisp = n1 * .65 + n2 * .35;
    float erode = smoothstep(.25 + .50 * vAge, .62 + .45 * vAge, wisp);
    a = exp(-3.2 * r * r) * (1. - smoothstep(.8, 1., r)) * erode * (1. - smoothstep(.55, 1., vAge)) * .10;
    col = vec3(.26, .66, .88) * (.60 + .55 * wisp);
  }
  gl_FragColor = vec4(col, a * vAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function buildRockSurge(scene: THREE.Scene, ocean: OceanHandle["resources"], mobile: boolean) {
  let seed = 20261202;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // --- reefs ------------------------------------------------------------------------------
  const coastFrame = new THREE.Group();
  coastFrame.position.set(0, -seaDrop, -seaPush);
  coastFrame.scale.setScalar(seaScale);
  scene.add(coastFrame);
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: 0x1a2128, roughness: .38, metalness: .05,
    emissive: 0x021820, emissiveIntensity: .6,
  });
  const leftAt = new THREE.Vector2(-14, shoreZ(-14) - 8);
  const rightAt = new THREE.Vector2(1.2, shoreZ(1.2) - 11);
  buildReef(coastFrame, random, leftAt, .32, 1.0, rockMaterial);
  buildReef(coastFrame, random, rightAt, -.24, .82, rockMaterial);

  // --- spray --------------------------------------------------------------------------------
  const perSlot = mobile ? 700 : 1600;
  const count = perSlot * SLOTS;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  const slot = new Float32Array(count);
  const rand = new Float32Array(count * 4);
  const rand2 = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    slot[i] = Math.floor(i / perSlot);
    for (let k = 0; k < 4; k++) { rand[i * 4 + k] = random(); rand2[i * 4 + k] = random(); }
  }
  geometry.setAttribute("aSlot", new THREE.InstancedBufferAttribute(slot, 1));
  geometry.setAttribute("aRand", new THREE.InstancedBufferAttribute(rand, 4));
  geometry.setAttribute("aRand2", new THREE.InstancedBufferAttribute(rand2, 4));
  geometry.instanceCount = count;

  const vec4s = () => Array.from({ length: SLOTS }, () => new THREE.Vector4());
  const uniforms = {
    clock: { value: 0 },
    field: { value: ocean.field },
    foam: { value: ocean.shoreFoam },
    slotOrigin: { value: vec4s() },
    slotFrame: { value: vec4s() },
    slotA: { value: vec4s() },
    slotB: { value: vec4s() },
    slotC: { value: vec4s() },
    slotD: { value: vec4s() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: sprayVertex,
    fragmentShader: sprayFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const spray = new THREE.Mesh(geometry, material);
  spray.frustumCulled = false;
  spray.renderOrder = -4;
  scene.add(spray);

  // Cyan light thrown into the lounge by each burst.
  const leftLight = new THREE.PointLight(0x16dcff, 0, 26, 1.6);
  leftLight.position.set(-9.0, 2.6, -6.6);
  const rightLight = new THREE.PointLight(0x16dcff, 0, 22, 1.6);
  rightLight.position.set(8.2, 2.2, -6.6);
  scene.add(leftLight, rightLight);

  const sides: Side[] = [
    { rock: leftAt, facing: .32, bag: [], last: -1, cycle: Number.NaN, slot: 0, energy: 0, strength: waveSets(random, 1) },
    { rock: rightAt, facing: -.24, bag: [], last: -1, cycle: Number.NaN, slot: 0, energy: 0, strength: waveSets(random, .9) },
  ];

  function fire(sideIndex: number, now: number, forced?: number) {
    const side = sides[sideIndex];
    if (!side.bag.length) side.bag = shuffled(random, side.last);
    const index = side.bag.pop()!;
    side.last = index;
    const pattern = PATTERNS[index];
    const s = sideIndex * SLOTS_PER_SIDE + side.slot;
    side.slot = (side.slot + 1) % SLOTS_PER_SIDE;
    const strength = forced ?? side.strength();
    // The face of the reef, a little seaward of its centre, where the wave hits.
    const yaw = side.facing + (random() - .5) * .3;
    const fx = side.rock.x + Math.sin(yaw) * -.9 + (random() - .5) * .8;
    const fz = side.rock.y - Math.cos(yaw) * .9;
    uniforms.slotOrigin.value[s].set(fx, WATER_Y, fz, now);
    uniforms.slotFrame.value[s].set(strength, yaw, random(), 1);
    uniforms.slotA.value[s].fromArray(pattern.a);
    uniforms.slotB.value[s].fromArray(pattern.b);
    uniforms.slotC.value[s].fromArray(pattern.c);
    uniforms.slotD.value[s].fromArray(pattern.d);
    side.energy = Math.max(side.energy, strength);
  }

  return {
    patterns: PATTERNS.map(p => p.name),
    /** Debug/testing: force the next burst on a side with a given pattern. */
    fireNow(sideIndex: number, pattern?: number, strength?: number) {
      if (pattern !== undefined) sides[sideIndex].bag.push(pattern);
      fire(sideIndex, uniforms.clock.value, strength);
    },
    update(elapsed: number, dt: number) {
      uniforms.clock.value = elapsed;
      for (let i = 0; i < sides.length; i++) {
        const side = sides[i];
        // A burst each time a crest reaches the reef face (offset per side so they alternate).
        const phase = wavePhase(side.rock.x, side.rock.y - 1, elapsed) + (i ? Math.PI * .9 : 0);
        const cycle = Math.floor(phase / (Math.PI * 2));
        if (!Number.isNaN(side.cycle) && cycle > side.cycle && elapsed > 1.2 + i * 1.4) fire(i, elapsed);
        side.cycle = cycle;
        side.energy = Math.max(0, side.energy - dt * .55);
      }
      leftLight.intensity = sides[0].energy * 16;
      rightLight.intensity = sides[1].energy * 11;
    },
    dispose() {
      scene.remove(spray, coastFrame, leftLight, rightLight);
      geometry.dispose();
      quad.dispose();
      material.dispose();
      rockMaterial.dispose();
      coastFrame.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    },
  };
}
