import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { carriageFinish } from "./livery";
import { airGlsl } from "./air";
import type { Land } from "./land";
import { frameAt, pointAt, routeLength } from "./route";
import { Builder, surfaceGlsl, surfaceUniforms, type Finish } from "./surface";

/** Futuristic 2050 Aerospace Hyperloop Sky-Pod:
 * - Interior: 100% frameless crystal sky-dome + full-width transparent glass floor, bright
 *   pearl-ivory & champagne-platinum low-profile floating lounge pods, zero sightline obstructions.
 * - Exterior (360° View): Bright ceramic pearl-white & liquid-silver sculpted wedge hyperloop
 *   consist with sleek 5.6 m bullet-nose cone, swept laser-blade headlamps, dorsal aero-fin,
 *   luminous sapphire panoramic canopy, articulated plasma couplers, and maglev hover diffusers. */
const ceramicWhite: Finish = { color: [.96, .98, 1.02], rough: .14, metal: .42 };
const liquidSilver: Finish = { color: [.78, .84, .92], rough: .16, metal: .86 };
const pearlShell: Finish = { color: [.90, .92, .96], rough: .20, metal: .32 };
const champagne: Finish = { color: [.92, .74, .50], rough: .20, metal: .92 };
const graphiteTrim: Finish = { color: [.14, .17, .22], rough: .26, metal: .82 };
const walnutLight: Finish = { color: [.36, .22, .14], rough: .36, metal: 0 };
const calacatta: Finish = { color: [.92, .91, .88], rough: .16, metal: 0 };
const leatherIvory: Finish = { color: [.92, .88, .82], rough: .54, metal: 0 };
const leatherSand: Finish = { color: [.74, .62, .50], rough: .52, metal: 0 };
const warm: Finish = { color: [1, .74, .48], rough: .9, metal: 0, glow: 1.9 };
const warmSoft: Finish = { color: [1, .78, .54], rough: .9, metal: 0, glow: 1.15 };
const opal: Finish = { color: [1, .90, .76], rough: .9, metal: 0, glow: 2.2 };
const cyan: Finish = { color: [.22, .90, 1], rough: .9, metal: 0, glow: 2.2 };
const cyanBright: Finish = { color: [.09, .79, 1], rough: .9, metal: 0, glow: 3.35 };
const rubyTail: Finish = { color: [1, .24, .34], rough: .7, metal: 0, glow: 3.6 };

export const cabinRoom = { front: -7.2, rear: 5.0, side: .66 };
const rearZ = 7, noseZ = -6, noseLength = 3.6;

/** Interior frameless crystal bubble cross-section. */
export function shellPoint(a: number, z: number, out: THREE.Vector3, inset = 0) {
  const k = z < noseZ ? Math.sqrt(Math.max(0, 1 - ((noseZ - z) / noseLength) ** 2)) : 1, c = Math.cos(a), n = Math.sin(a);
  return out.set((2.10 - inset) * k * c, 1.2 + ((n > 0 ? 1.80 : 2.15) - inset) * n * (n > 0 ? k ** .9 : 1), z);
}
const floorAngle = -Math.asin(1.2 / 2.15), sillAngle = -Math.asin((1.2 - .28) / 2.15);

/** Sculpted futuristic hyperloop exterior cross-section with sleek tapered aerodynamic nose/tail wedge! */
function aeroPoint(a: number, z: number, out: THREE.Vector3, zFront: number, zBack: number, noseExt: number, tailExt: number, inset = 0) {
  let kx = 1, kyTop = 1, kyBot = 1, yShift = 0;
  if (noseExt > 0 && z < zFront) {
    const u = Math.min(1, (zFront - z) / noseExt);
    // Sleek Shinkansen / aerospace bullet-wedge profile: narrow horizontal prow + sculpted downward nose rake!
    kx = Math.pow(Math.max(0, 1 - u * u), .62);
    kyTop = Math.pow(Math.max(0, 1 - u * u * (2 - u)), .88);
    kyBot = Math.pow(Math.max(0, 1 - u * u), .42);
    yShift = -.52 * u * u;
  } else if (tailExt > 0 && z > zBack) {
    const u = Math.min(1, (z - zBack) / tailExt);
    kx = Math.pow(Math.max(0, 1 - u * u), .62);
    kyTop = Math.pow(Math.max(0, 1 - u * u * (2 - u)), .86);
    kyBot = Math.pow(Math.max(0, 1 - u * u), .44);
    yShift = -.42 * u * u;
  }
  const c = Math.cos(a), n = Math.sin(a);
  // Subtle sculpted chine crease along the waist for authentic futuristic automotive/aerospace surfacing!
  const chine = 1 + .055 * Math.exp(-Math.pow((n + .08) * 5., 2));
  const rx = (2.14 - inset) * kx * chine;
  const ry = ((n > 0 ? 1.82 * kyTop : 1.72 * kyBot) - inset * (n > 0 ? kyTop : kyBot));
  return out.set(rx * c, 1.18 + yShift + ry * n, z);
}

function aeroPatch(a0: number, a1: number, z0: number, z1: number, na: number, nz: number, zFront: number, zBack: number, noseExt: number, tailExt: number, inset = 0) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], v = new THREE.Vector3();
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= na; i++) {
    const a = a0 + (a1 - a0) * i / na, z = z0 + (z1 - z0) * j / nz;
    aeroPoint(a, z, v, zFront, zBack, noseExt, tailExt, inset);
    pos.push(v.x, v.y, v.z); uv.push(a, z);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < na; i++) {
    const k = j * (na + 1) + i, m = k + na + 1;
    idx.push(k, m, k + 1, k + 1, m, m + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function patch(a0: number, a1: number, z0: number, z1: number, na: number, nz: number, inset = 0) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], v = new THREE.Vector3();
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= na; i++) {
    const a = a0 + (a1 - a0) * i / na, z = z0 + (z1 - z0) * j / nz;
    shellPoint(a, z, v, inset); pos.push(v.x, v.y, v.z); uv.push(a, z);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < na; i++) {
    const k = j * (na + 1) + i, m = k + na + 1;
    idx.push(k, m, k + 1, k + 1, m, m + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function rib(z: number, width: number, depth: number, a0 = floorAngle, a1 = Math.PI - floorAngle, steps = 48) {
  const pos: number[] = [], idx: number[] = [], v = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (a1 - a0) * i / steps;
    for (const [dz, inset] of [[-width / 2, 0], [-width * .38, depth], [width * .38, depth], [width / 2, 0]]) {
      shellPoint(a, z, v, inset);
      pos.push(v.x, v.y, z + dz);
    }
  }
  for (let i = 0; i < steps; i++) for (let e = 0; e < 3; e++) {
    const k = i * 4 + e;
    idx.push(k, k + 1, k + 4, k + 1, k + 5, k + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed(); g.dispose(); flat.computeVertexNormals();
  return flat;
}

/** Low-profile futuristic pearl-ivory & champagne-platinum floating lounge chair (never blocks horizon views!). */
function floatingChair(b: Builder, x: number, z: number, yaw: number) {
  const at = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z);
  const put = (g: THREE.BufferGeometry, f: Finish, ox = 0, oy = 0, oz = 0, rx = 0) =>
    b.add(g, f, at.clone().multiply(new THREE.Matrix4().makeRotationX(rx).setPosition(ox, oy, oz)));

  const wrap = (r: number, h0: number, h1: number, f: Finish) => {
    const pos: number[] = [], idx: number[] = [], na = 26, nh = 7;
    for (let j = 0; j <= nh; j++) for (let i = 0; i <= na; i++) {
      const a = (i / na - .5) * Math.PI * 1.26, t = j / nh;
      const high = h0 + (h1 - h0) * (.44 + .56 * Math.cos(a * .60) ** 3), y = h0 + (high - h0) * t;
      const rr = r * (.84 + .18 * Math.sin(t * 1.55));
      pos.push(Math.sin(a) * rr, y, Math.cos(a) * rr * .95 + t * t * .07);
    }
    for (let j = 0; j < nh; j++) for (let i = 0; i < na; i++) {
      const k = j * (na + 1) + i, m = k + na + 1;
      idx.push(k, k + 1, m, k + 1, m + 1, m);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    put(g, f);
  };
  // Sculpted pearl-white ceramic outer shell + warm sand leather trim + low-profile quilted ivory seat
  wrap(.415, .24, .88, pearlShell);
  wrap(.385, .29, .89, leatherSand);
  wrap(.365, .33, .88, leatherIvory);
  put(new RoundedBoxGeometry(.50, .16, .56, 4, .08), leatherIvory, 0, .37, -.05);
  put(new RoundedBoxGeometry(.48, .36, .14, 4, .065), leatherIvory, 0, .63, .24, .18);
  for (const s of [-1, 1]) {
    put(new RoundedBoxGeometry(.088, .065, .42, 3, .03), leatherSand, s * .33, .54, .02, .05);
    put(new THREE.BoxGeometry(.018, .014, .38), champagne, s * .375, .505, .02);
  }
  // Floating brushed champagne-platinum stem & illuminated halo base resting directly on the crystal floor!
  put(new THREE.CylinderGeometry(.048, .068, .24, 20), champagne, 0, .13, 0);
  put(new THREE.CylinderGeometry(.25, .27, .024, 36), liquidSilver, 0, .014, 0);
  put(new THREE.TorusGeometry(.274, .008, 6, 44).rotateX(Math.PI / 2), cyan, 0, .020, 0);
}

/** Bright, airy futuristic lounge gallery illumination inside the crystal sky-pod. */
const interiorGlsl = `
uniform mat4 toWorld; uniform float glowIn;
vec3 inside(vec3 lp, vec3 ln, vec3 wn, vec3 wv, vec3 albedo, float rough, float metal){
  vec3 c = surface(wn, wv, albedo, rough, metal, .58);
  vec3 sum = vec3(0.);
  // Soft bright overhead gallery wash + warm golden perimeter floor uplight
  vec3 topL = vec3(0., 2.85, lp.z) - lp;
  sum += vec3(1., .84, .66) * (max(0., dot(ln, normalize(topL))) * .70 + .30) / (dot(topL, topL) + .85) * .68;
  for (int s = 0; s < 2; s++){
    vec2 k = vec2(s == 0 ? -1.68 : 1.68, .12) - lp.xy;
    float d2 = dot(k, k) + .06;
    sum += vec3(1., .74, .48) * max(0., dot(ln, normalize(vec3(k, 0.))) * .7 + .3) / d2 * .055;
  }
  vec3 hDist = vec3(0., 1.0, 2.7) - lp;
  sum += vec3(.22, .84, 1.) * .065 / (dot(hDist, hDist) + .35);
  float ao = smoothstep(-.08, .55, lp.y) * .35 + .65;
  vec3 r = reflect(-wv, wn); vec3 rl = r * mat3(toWorld);
  float sheen = exp(-pow(rl.y - .45, 2.) * 6.) * .25;
  return c * mix(1., ao, .45) + (albedo * (1. - metal) * sum + vec3(1., .88, .72) * sheen * mix(.08, 1., metal) * (1. - rough)) * glowIn * ao;
}`;

export function buildCabin(world: THREE.Scene, land: Land, mobile: boolean) {
  const scene = new THREE.Scene();
  const toWorld = { value: new THREE.Matrix4() }, glowIn = { value: 1 }, travel = { value: 0 }, speed = { value: 0 };
  const uniforms = () => ({ ...surfaceUniforms(), toWorld, glowIn, travel, speed });

  // =========================================================================
  // 1. ULTRA-OPEN FUTURISTIC INTERIOR: FULL TRANSPARENT GLASS FLOOR + ZERO-OBSTRUCTION BUBBLE
  // =========================================================================
  const b = new Builder(), v = new THREE.Vector3();

  // Razor-slim pearl-titanium & champagne-gold perimeter glass edge molding (zero side walls!)
  const perimeterFloor = (side: number) => {
    const a = (t: number) => side ? Math.PI - t : t;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) pts.push(shellPoint(a(floorAngle), rearZ - (rearZ - noseZ + noseLength * .94) * i / 48, new THREE.Vector3(), .02).clone());
    b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, .022, 6), pearlShell);
    const goldPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) goldPts.push(shellPoint(a(floorAngle + .016), rearZ - (rearZ - noseZ + noseLength * .94) * i / 48, new THREE.Vector3(), .030).clone());
    b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(goldPts), 64, .011, 6), champagne);
    const glowPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) glowPts.push(shellPoint(a(floorAngle + .006), rearZ - (rearZ - noseZ + noseLength * .94) * i / 48, new THREE.Vector3(), .042).clone());
    b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(glowPts), 64, .0055, 4), warmSoft);
  };
  perimeterFloor(0); perimeterFloor(1);
  // Delicate floor-edge luminous guidance strips (the entire floor is 100% transparent glass!)
  for (const side of [-1, 1]) {
    b.box(champagne, side * .56, -.004, (noseZ + rearZ) / 2, .010, .006, rearZ - noseZ);
    b.box(cyan, side * .54, -.007, (noseZ + rearZ) / 2, .005, .005, rearZ - noseZ);
  }
  // Minimal slender glass floor structural cross-ties spaced widely at 3.2m intervals
  for (let z = noseZ + 1.2; z <= rearZ; z += 3.2) {
    b.box(liquidSilver, 0, -.020, z, 3.28, .012, .018);
    b.box(champagne, 0, -.013, z, 3.24, .005, .009);
  }

  // Only rear bulkhead hoop (z = rearZ) — ZERO overhead/forward/side ribs obstructing panoramic scenery!
  b.add(rib(rearZ, .034, .038, floorAngle, Math.PI - floorAngle), pearlShell);
  b.add(rib(rearZ, .014, .044, floorAngle + .02, Math.PI - floorAngle - .02), champagne);

  // Compact floating pearl-white & champagne rear bulkhead framing the oval portal to the trailing luxury cars
  const wall = new THREE.Shape();
  for (let i = 0; i <= 60; i++) { shellPoint(floorAngle + (Math.PI - 2 * floorAngle) * i / 60, rearZ, v, .02); i ? wall.lineTo(v.x, v.y) : wall.moveTo(v.x, v.y); }
  wall.closePath();
  const port = new THREE.Path(); port.absellipse(0, 1.32, .86, 1.24, 0, Math.PI * 2, true, 0); wall.holes.push(port);
  b.add(new THREE.ExtrudeGeometry(wall, { depth: .09, bevelEnabled: false, curveSegments: 48 }), pearlShell, new THREE.Matrix4().makeTranslation(0, 0, rearZ - .02));
  for (const s of [-1, 1]) for (let f = 0; f < 4; f++) b.box(champagne, s * (1.02 + f * .12), 1.32, rearZ - .032, .015, 2.05 - f * .18, .024);
  const oval = new THREE.TorusGeometry(1, .032, 8, 72); oval.scale(.88, 1.26, 1); b.add(oval, champagne, new THREE.Matrix4().makeTranslation(0, 1.32, rearZ - .032));
  const halo = new THREE.TorusGeometry(1, .010, 5, 72); halo.scale(.94, 1.32, 1); b.add(halo, cyan, new THREE.Matrix4().makeTranslation(0, 1.32, rearZ - .044));

  // Low-profile floating pearl-ivory chairs positioned cleanly behind the front observation deck (zero foreground clutter!)
  for (const z of [-3.4, -.8, 1.6]) for (const s of [-1, 1]) floatingChair(b, s * 1.12, z, s * -.46);
  for (const z of [-2.1, .4]) for (const s of [-1, 1]) {
    b.add(new THREE.CylinderGeometry(.18, .17, .022, 32), calacatta, new THREE.Matrix4().makeTranslation(s * 1.28, .48, z));
    b.add(new THREE.TorusGeometry(.18, .007, 6, 32).rotateX(Math.PI / 2), champagne, new THREE.Matrix4().makeTranslation(s * 1.28, .485, z));
    b.add(new THREE.CylinderGeometry(.014, .018, .46, 12), champagne, new THREE.Matrix4().makeTranslation(s * 1.28, .24, z));
    b.add(new THREE.CylinderGeometry(.12, .13, .016, 28), liquidSilver, new THREE.Matrix4().makeTranslation(s * 1.28, .009, z));
    b.add(new THREE.CylinderGeometry(.032, .042, .11, 16), opal, new THREE.Matrix4().makeTranslation(s * 1.32, .55, z));
  }
  // Bright rear club lounge sofas
  for (const s of [-1, 1]) {
    b.add(new RoundedBoxGeometry(.64, .22, 1.95, 4, .085), leatherIvory, new THREE.Matrix4().makeTranslation(s * 1.24, .31, 5.35));
    b.add(new RoundedBoxGeometry(.16, .42, 1.95, 4, .075), leatherIvory, new THREE.Matrix4().makeRotationZ(s * -.15).setPosition(s * 1.58, .60, 5.35));
    b.box(walnutLight, s * 1.24, .10, 5.35, .58, .14, 1.88);
    b.box(warmSoft, s * .95, .03, 5.35, .008, .010, 1.80);
  }
  // Futuristic floating holographic command pedestal (pearl-white + champagne-gold + cyan telemetry ring)
  b.add(new THREE.CylinderGeometry(.50, .42, .065, 48), calacatta, new THREE.Matrix4().makeTranslation(0, .82, 2.7));
  b.add(new THREE.TorusGeometry(.50, .013, 8, 72).rotateX(Math.PI / 2), champagne, new THREE.Matrix4().makeTranslation(0, .835, 2.7));
  b.add(new THREE.TorusGeometry(.47, .009, 6, 72).rotateX(Math.PI / 2), cyan, new THREE.Matrix4().makeTranslation(0, .86, 2.7));
  b.add(new THREE.CylinderGeometry(.11, .19, .76, 24), pearlShell, new THREE.Matrix4().makeTranslation(0, .40, 2.7));
  b.add(new THREE.CylinderGeometry(.26, .30, .034, 32), liquidSilver, new THREE.Matrix4().makeTranslation(0, .018, 2.7));
  b.add(new THREE.TorusGeometry(.28, .007, 6, 48).rotateX(Math.PI / 2), cyan, new THREE.Matrix4().makeTranslation(0, .030, 2.7));

  const solid = new THREE.Mesh(b.build(), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(), side: THREE.DoubleSide,
    vertexShader: `in vec3 paint, finish; uniform mat4 toWorld; out vec3 lp, ln, pa, fi;
      void main(){ lp = position; ln = normal; pa = paint; fi = finish; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl}${interiorGlsl} uniform float travel;
      in vec3 lp, ln, pa, fi; out vec4 o;
      void main(){
        vec3 wp = (toWorld * vec4(lp, 1.)).xyz, v = normalize(eye - wp), n = normalize(ln), albedo = pa;
        if (dot(mat3(toWorld) * n, v) < 0.) n = -n;
        float rough = fi.x;
        if (fi.x > .48 && fi.x < .58 && fi.z < .01){
          vec3 w = abs(n); vec2 q = w.y > .6 ? lp.xz : w.x > w.z ? lp.zy : lp.xy;
          vec2 d = mat2(.707, .707, -.707, .707) * q * 11.5;
          vec2 f = abs(fract(d) - .5);
          float stitch = smoothstep(.44, .50, max(f.x, f.y));
          float puff = (1. - dot(f, f) * 2.0);
          albedo *= (.91 + .12 * puff) * (1. - .16 * stitch);
          rough = clamp(rough + stitch * .20, .35, .88);
        } else if (fi.y > .70) {
          float brush = texture(noiseMap, vec2(lp.z * 6.5, (lp.x + lp.y) * 48.)).b;
          rough = clamp(rough + (brush - .5) * .08, .12, .38);
        }
        vec3 c = inside(lp, n, normalize(mat3(toWorld) * n), v, albedo, rough, fi.y);
        c += pa * fi.z * glowIn;
        o = vec4(c, 1.);
      }`,
  }));
  solid.name = "Sky Rail car"; solid.frustumCulled = false; scene.add(solid);

  // =========================================================================
  // 2. 100% FULL-TRANSPARENT CRYSTAL FLOOR & SEAMLESS FRAMELESS SKY-DOME GLAZING
  // =========================================================================
  const fullFloorShape = new THREE.Shape();
  fullFloorShape.moveTo(-1.70, rearZ);
  fullFloorShape.lineTo(1.70, rearZ);
  fullFloorShape.lineTo(1.70, noseZ);
  fullFloorShape.absellipse(0, noseZ, 1.70, noseLength * .93, 0, -Math.PI, true, 0);
  fullFloorShape.lineTo(-1.70, rearZ);
  const fullFloorGlass = new THREE.ShapeGeometry(fullFloorShape, 48).rotateX(Math.PI / 2).translate(0, -.005, 0);
  const glassGeometry = mergeGeometries([
    patch(floorAngle, Math.PI - floorAngle, noseZ, rearZ, 44, 24),
    patch(floorAngle, Math.PI - floorAngle, noseZ - noseLength * .9999, noseZ, 44, 28),
    fullFloorGlass,
  ].map(g => { const f = g.index ? g.toNonIndexed() : g; f.computeVertexNormals(); if (f !== g) g.dispose(); return f; }))!;

  const glass = new THREE.Mesh(glassGeometry, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(), transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `out vec3 lp; void main(){ lp = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} uniform mat4 toWorld; uniform float glowIn, travel, speed;
      in vec3 lp; out vec4 o;
      void main(){
        vec3 wp = (toWorld * vec4(lp, 1.)).xyz, v = normalize(eye - wp);
        bool under = lp.y < .01;
        vec3 c = vec3(lp.x / 4.41, (lp.y - 1.2) / (lp.y > 1.2 ? 3.24 : 4.62), lp.z < ${noseZ.toFixed(1)} ? (lp.z + ${(-noseZ).toFixed(1)}) / ${(noseLength ** 2).toFixed(2)} : 0.);
        vec3 ln = under ? vec3(0., 1., 0.) : -normalize(c), n = normalize(mat3(toWorld) * ln);
        float nv = abs(dot(n, v)), fr = .008 + .26 * pow(1. - nv, 5.6);
        vec3 r = reflect(-v, n);
        vec3 col = skyMirror(r, .14) * .08 * fr;
        float alpha = fr * .11 + .003;
        // High-speed subtle aerodynamic luster at outer peripheral angles only (center stays 100% crystal clear!)
        float hi = smoothstep(38., 83., speed);
        if (!under && hi > .01){
          float ang = atan(lp.y - 1.2, lp.x);
          float streak = texture(noiseMap, vec2(ang * 2.4, lp.z * .08 - clock * (1.8 + 4.5 * hi))).b;
          float edgeRush = smoothstep(.66, .94, streak) * pow(1. - nv, 2.8) * hi;
          vec3 rushTint = mix(vec3(.28, .88, 1.), vec3(1., .76, .46), dusk * (1. - cosmic) * .5);
          col += rushTint * edgeRush * .32;
          alpha += edgeRush * .08;
        }
        if (under){
          // Semi-transparent luxury smart-glass deck: frosted sapphire-pearl translucency, subtle panel seams,
          // fine etched satin sheen & luminous edge-lit glass perimeter while keeping scenery clear underneath!
          float frFloor = .12 + .62 * pow(1. - nv, 3.2);
          float noseEdge = lp.z < ${noseZ.toFixed(1)} ? length(vec2(lp.x / 1.70, (lp.z - ${noseZ.toFixed(1)}) / ${(noseLength * .93).toFixed(2)})) : abs(lp.x) / 1.70;
          float rimMask = smoothstep(.78, 1.0, noseEdge);
          float sideDeck = smoothstep(.52, .68, abs(lp.x));
          // Fine satin frosted-glass micro-grain & subtle architectural laminated panel seams
          float frost = texture(noiseMap, lp.xz * 4.8).b * .55 + texture(noiseMap, lp.xz * 18.5).a * .45;
          float zSeam = exp(-pow(min(fract(lp.z * .625), 1. - fract(lp.z * .625)) * 42., 2.));
          float xSeam = exp(-pow(abs(abs(lp.x) - .56) * 34., 2.));
          float seam = max(zSeam * .65, xSeam);
          // Delicate anti-slip micro-etched crystal ribs along the central observation aisle
          float aisleGrip = (1. - sideDeck) * smoothstep(.86, .98, sin(lp.z * 26.)) * smoothstep(.50, .12, abs(lp.x)) * .22;
          // Deep frosted glass color: soft cool pearl-sapphire tint + sky mirror sheen + warm interior light scatter
          vec3 frostTint = mix(vec3(.07, .14, .22), vec3(.14, .21, .28), sideDeck * .65 + frost * .35);
          vec3 refl = skyMirror(r, .24) * (.18 + .52 * frFloor);
          vec3 edgeGlow = mix(vec3(.18, .78, .96), vec3(1., .80, .52), .38) * (rimMask * .42 + seam * .22 + aisleGrip * .35);
          vec3 floorCol = frostTint * (.65 + .45 * frost) + refl + edgeGlow + vec3(1., .86, .70) * .04 * glowIn;
          // Fine, backlit tidal graduations confined to the rim of the glass.
          float mark = smoothstep(.76,.99,cos(lp.z*22.)) * smoothstep(.84,.90,noseEdge) * (1.-smoothstep(.94,.97,noseEdge));
          edgeGlow += mix(vec3(.04,.74,1.), vec3(1.,.65,.26),dusk) * mark * (.6+.4*sin(lp.z*1.3-clock*1.6));
          alpha = clamp(.08 + .08 * sideDeck + .10 * frFloor + .16 * rimMask + .05 * seam + .03 * frost, .08, .45);
          col = floorCol * alpha + edgeGlow * .45;
        }
        o = vec4(col, clamp(alpha, 0., .56));
      }`,
  }));
  glass.name = "Sky Rail glazing"; glass.frustumCulled = false; glass.renderOrder = 10; scene.add(glass);

  // =========================================================================
  // 3. HOLOGRAPHIC ROUTE RELIEF OVER COMMAND TABLE
  // =========================================================================
  const holo = new THREE.Group(); holo.position.set(0, .89, 2.7); const mapScale = 1 / 4600, mx = 0, mz = -1280;
  const grid = mobile ? 56 : 92, dots: number[] = [], tints: number[] = [];
  for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
    const x = (i / (grid - 1) - .5) * 4400, z = (j / (grid - 1) - .5) * 4400; if (x * x + z * z > 2180 ** 2) continue;
    const h = Math.max(0, land.heightAt(x + mx, z + mz));
    dots.push(x * mapScale, h * mapScale * 1.5, z * mapScale); tints.push(Math.min(1, h / 460));
  }
  const dotGeometry = new THREE.BufferGeometry(); dotGeometry.setAttribute("position", new THREE.Float32BufferAttribute(dots, 3)); dotGeometry.setAttribute("high", new THREE.Float32BufferAttribute(tints, 1));
  const pixels = { value: 900 };
  const additive = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;
  const relief = new THREE.Points(dotGeometry, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, uniforms: { pixels },
    vertexShader: `in float high; uniform float pixels; out float hi, fade; void main(){ hi = high; vec4 q = viewMatrix * modelMatrix * vec4(position, 1.); gl_Position = projectionMatrix * q; float s = .0040 * pixels / -q.z; gl_PointSize = max(1.5, s); fade = min(1., s * s / 2.25) * smoothstep(8., 1., -q.z); }`,
    fragmentShader: `precision highp float; in float hi, fade; out vec4 o; void main(){ float r = length(gl_PointCoord - .5) * 2.; float a = exp(-r * r * 2.6) * step(r, 1.); o = vec4(mix(vec3(.04, .32, .42), vec3(.58, .92, 1.), hi) * a * .55 * fade, 0.); }`,
  }));
  relief.renderOrder = 12;
  const ribbonPos: number[] = [], rn = 480, p = new THREE.Vector3();
  for (let i = 0; i <= rn; i++) { pointAt(i / rn * routeLength, p); ribbonPos.push((p.x - mx) * mapScale, p.y * mapScale * 1.5, (p.z - mz) * mapScale); }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: rn }, (_, i) => new THREE.Vector3(...ribbonPos.slice(i * 3, i * 3 + 3))), true), 760, .0024, 4, true);
  const journey = new THREE.Mesh(tube, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, uniforms: { done: travel },
    vertexShader: `out float s; void main(){ s = uv.x; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }`,
    fragmentShader: `precision highp float; uniform float done; in float s; out vec4 o; void main(){ vec3 c = s < done ? vec3(1., .68, .34) * 1.65 : vec3(.12, .62, .82) * .85; c += vec3(1.5, 1.2, .9) * exp(-abs(s - done) * 280.); o = vec4(c, 0.); }`,
  }));
  journey.renderOrder = 13;
  const dot = new THREE.Mesh(new THREE.SphereGeometry(.009, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(5.5, 3.8, 2.4) }));
  holo.add(relief, journey, dot); scene.add(holo);

  // =========================================================================
  // 4. SCULPTURAL 2050 AEROSPACE HYPERLOOP EXPRESS (High-Contrast Pearl-White + Dark Mirror Visor
  //    + Champagne-Gold Exo-Strakes + Winged Maglev Aero-Sponsons + Twin V-Tail & Ion Thrusters!)
  // =========================================================================
  const buildFuturisticCar = (role: "lead" | "mid" | "tail") => {
    const c = new Builder();
    const zFront = role === "lead" ? -5.6 : -7.2;
    const zBack = role === "tail" ? 5.6 : 7.2;
    const noseExt = role === "lead" ? 6.4 : 0;
    const tailExt = role === "tail" ? 5.6 : 0;
    const zStart = zFront - noseExt, zEnd = zBack + tailExt;
    const putPatch = (a0: number, a1: number, f: Finish, na: number, nz: number, z0 = zStart, z1 = zEnd, inset = 0) =>
      c.add(aeroPatch(a0, a1, z0, z1, na, nz, zFront, zBack, noseExt, tailExt, inset), f);

    const visorGlass: Finish = { color: [.016, .032, .058], rough: .03, metal: .88 };
    const carbonVent: Finish = { color: [.045, .055, .072], rough: .24, metal: .82 };

    // A continuous recessed inner hull closes the returns at the visor,
    // nose and roof, even at the most oblique angles.
    putPatch(-Math.PI * .5, Math.PI * 1.5, carbonVent, 40, 32, zStart, zEnd, .095);
    // 1) Sculpted High-Gloss Pearl-White Ceramic lower aero-body + recessed carbon lower diffuser
    putPatch(-Math.PI * .5, floorAngle - .04, carbonVent, 6, 26);
    putPatch(Math.PI - floorAngle + .04, Math.PI * 1.5, carbonVent, 6, 26);
    putPatch(floorAngle - .04, sillAngle + .18, ceramicWhite, 12, 28);
    putPatch(Math.PI - sillAngle - .18, Math.PI - floorAngle + .04, ceramicWhite, 12, 28);

    // 2) Raised Sculpted Pearl-White Shoulder Cowls & Aerodynamic Roof Armor Rails (breaks smooth cylinder look!)
    putPatch(Math.PI * .5 - .34, Math.PI * .5 - .14, ceramicWhite, 5, 28, zStart, zEnd, -.075);
    putPatch(Math.PI * .5 + .14, Math.PI * .5 + .34, ceramicWhite, 5, 28, zStart, zEnd, -.075);
    // Recessed glossy dark panoramic roof skylight between the twin raised pearl-white roof rails!
    putPatch(Math.PI * .5 - .14, Math.PI * .5 + .14, visorGlass, 5, 26, zStart + .8, zEnd - .8, .02);
    // Raised longitudinal champagne-gold roof louver rails
    for (const side of [-1, 1]) {
      const a = Math.PI * .5 + side * .16;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 28; i++) pts.push(aeroPoint(a, zStart + .6 + (zEnd - zStart - 1.2) * i / 28, new THREE.Vector3(), zFront, zBack, noseExt, tailExt, -.085).clone());
      c.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, .034, 6), champagne);
    }

    // 3) Deep Mirror-Black / Midnight-Sapphire Panoramic Fighter-Canopy Side Visor (dramatic contrast vs pearl-white!)
    putPatch(sillAngle + .18, Math.PI * .5 - .34, visorGlass, 22, 44, zStart, zEnd, .018);
    putPatch(Math.PI * .5 + .34, Math.PI - sillAngle - .18, visorGlass, 22, 44, zStart, zEnd, .018);

    // Swept porcelain cheeks framing the panoramic windscreen. Change
    // the angular span along the nose so the gold rim follows the actual hull.
    for (const side of [-1, 1]) {
      const contour = (lower: number, upper: number, inset: number, finish: Finish) => {
        const points: number[] = [], indices: number[] = [];
        const p = new THREE.Vector3();
        for (let j = 0; j <= 64; ++j) {
          const z = THREE.MathUtils.lerp(zStart, zEnd, j / 64);
          const flare = THREE.MathUtils.smootherstep(Math.abs(z), 5.3, 11.95);
          const rim = .13 + .075 * Math.sin(.52 * z) + 1.41 * flare;
          for (let k = 0; k <= 6; ++k) {
            const a = THREE.MathUtils.lerp(lower + (lower >= 0 ? rim : 0), rim + upper, k / 6);
            aeroPoint(side < 0 ? Math.PI - a : a, z, p, zFront, zBack, noseExt, tailExt, inset);
            points.push(p.x, p.y, p.z);
            const i = j * 7 + k;
            if (j && k) indices.push(i - 8, i - 1, i, i - 8, i, i - 7);
          }
        }
        const skin = new THREE.BufferGeometry();
        skin.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
        skin.setIndex(indices); skin.computeVertexNormals();
        c.add(skin, finish);
      };
      contour(-.31, 0, -.024, pearlShell);
      contour(0, .026, -.036, champagne);
    }

    // 4) Warm Illuminated Luxury Interior Cabin Window Glow Bars (visible behind the dark visor glass!)
    const winStops = role === "lead" ? [-5.2, -2.4, .4, 3.2, 6.0] : role === "tail" ? [-6.0, -3.2, -.4, 2.4, 5.2] : [-6.2, -3.1, 0, 3.1, 6.2];
    for (let wi = 0; wi < winStops.length; wi++) {
      const z0 = winStops[wi];
      for (const side of [-1, 1]) {
        // Forward-raked sculpted pearl-white & champagne exo-frame pillars cutting boldly across the dark visor!
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          const a = side > 0 ? (sillAngle + .14 + t * (Math.PI * .5 - .32 - (sillAngle + .14))) : (Math.PI - sillAngle - .14 - t * (Math.PI * .5 - .32 - (sillAngle + .14)));
          const z = z0 + t * 1.15;
          pts.push(aeroPoint(a, z, new THREE.Vector3(), zFront, zBack, noseExt, tailExt, -.055).clone());
        }
        c.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, .062, 6), liquidSilver);
        const trimPts = pts.map(pt => pt.clone().add(new THREE.Vector3(0, 0, -.065)));
        c.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trimPts), 12, .018, 5), champagne);
        // Warm golden interior cabin light bar glowing inside each panoramic bay!
        if (wi < winStops.length - 1) {
          const zMid = (z0 + winStops[wi + 1]) * .5 + .45;
          const cabinPts = [
            aeroPoint(side > 0 ? sillAngle + .30 : Math.PI - sillAngle - .30, zMid - .85, new THREE.Vector3(), zFront, zBack, noseExt, tailExt, .008).clone(),
            aeroPoint(side > 0 ? sillAngle + .30 : Math.PI - sillAngle - .30, zMid + .85, new THREE.Vector3(), zFront, zBack, noseExt, tailExt, .008).clone(),
          ];
          c.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cabinPts), 8, .036, 5), warm);
        }
      }
    }

    // 5) Twin Sculpted Winged Maglev Aero-Sponsons (dramatic protruding side pods & glowing turbine intakes!)
    for (const side of [-1, 1]) {
      const podLen = (zBack - zFront) * .78, podZ = (zFront + zBack) * .5;
      // Sculpted trapezoidal aerodynamic side-wing sponson fairing!
      const spShape = new THREE.Shape();
      spShape.moveTo(0, -.32);
      spShape.lineTo(.72, -.16);
      spShape.lineTo(.86, .08);
      spShape.lineTo(.54, .34);
      spShape.lineTo(0, .42);
      spShape.closePath();
      const spGeo = new THREE.ExtrudeGeometry(spShape, { depth: podLen, bevelEnabled: true, bevelThickness: .45, bevelSize: .12, bevelSegments: 2 });
      spGeo.translate(0, 0, -podLen / 2);
      if (side < 0) spGeo.scale(-1, 1, 1);
      c.add(spGeo, graphiteTrim, new THREE.Matrix4().makeTranslation(side * 1.98, .22, podZ));
      // Champagne-gold leading edge blade + electric cyan side velocity light-stripe along the sponson wingtip!
      c.box(champagne, side * 2.78, .30, podZ, .08, .07, podLen + .4);
      c.box(cyanBright, side * 2.84, .24, podZ, .045, .045, podLen * .88);
      // Recessed side grille, individually angled blades and a gold lip.
      c.box(carbonVent, side * 2.934, .26, podZ, .08, .25, podLen * .76);
      for (let i = 0; i < 20; ++i) {
        const z = podZ + (i / 19 - .5) * podLen * .7;
        c.box(liquidSilver, side * 2.976, .30, z, .042, .16, .052, side * .65);
      }
      c.box(champagne, side * 2.94, .43, podZ, .04, .04, podLen * .78);
      // Recessed dark carbon turbine intake mouth + glowing cyan plasma induction core at the sponson front!
      c.box(carbonVent, side * 2.38, .22, podZ - podLen / 2 - .40, .58, .42, .30);
      c.add(new THREE.CylinderGeometry(.16, .16, .10, 16).rotateX(Math.PI / 2), cyanBright, new THREE.Matrix4().makeTranslation(side * 2.40, .22, podZ - podLen / 2 - .52));
      // Rear exhaust vent on each sponson
      c.box(carbonVent, side * 2.38, .22, podZ + podLen / 2 + .40, .54, .36, .28);
      c.box(warm, side * 2.40, .22, podZ + podLen / 2 + .52, .38, .12, .06);
    }

    // 6) Sculpted Metallic Waistline Trim & Electric Plasma Accent Strips
    for (const side of [-1, 1]) {
      const beltA = side > 0 ? sillAngle + .18 : Math.PI - sillAngle - .18;
      const makeCurve = (ang: number, zA: number, zB: number, inset = -.04) => {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 32; i++) pts.push(aeroPoint(ang, zA + (zB - zA) * i / 32, new THREE.Vector3(), zFront, zBack, noseExt, tailExt, inset).clone());
        return new THREE.CatmullRomCurve3(pts);
      };
      c.add(new THREE.TubeGeometry(makeCurve(beltA, zStart + .4, zEnd - .4, -.045), 40, .052, 6), champagne);
      c.add(new THREE.TubeGeometry(makeCurve(beltA - side * .05, zStart + .7, zEnd - .7, -.052), 40, .022, 5), cyanBright);
    }

    // 7) Lead Nose: Aggressive Carbon Front Aero-Splitter, Twin Cheek Ducts, Swept Laser-Blade Headlamps & Dorsal Crest!
    if (role === "lead") {
      // Sculpted dark carbon aero-splitter lip jutting cleanly beneath the bullet prow!
      const splitGeo = new THREE.CylinderGeometry(.35, 1.82, 4.4, 24, 1, false, -Math.PI * .5, Math.PI).rotateX(-Math.PI / 2);
      splitGeo.scale(1.12, .16, 1.0);
      c.add(splitGeo, carbonVent, new THREE.Matrix4().makeTranslation(0, .06, zFront - 3.6));
      for (const side of [-1, 1]) {
        // Dramatic V-swept laser-blade LED headlamps + secondary warm running light blade!
        const headPts: THREE.Vector3[] = [];
        for (let i = 0; i <= 14; i++) {
          const t = i / 14, z = zFront - 1.0 - t * 4.9;
          const a = side > 0 ? (-.02 + (1 - t) * .36) : (Math.PI + .02 - (1 - t) * .36);
          headPts.push(aeroPoint(a, z, new THREE.Vector3(), zFront, zBack, noseExt, tailExt, -.086).clone());
        }
        c.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(headPts), 18, .048, 6), cyanBright);
        const browPts = headPts.map(pt => pt.clone().add(new THREE.Vector3(0, .09, .15)));
        c.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(browPts), 18, .021, 5), opal);
        // Sculpted forward canard winglet blades flanking the nose!
        const canard = new THREE.BoxGeometry(.82, .08, 2.2);
        c.add(canard, ceramicWhite, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, side * .32, side * -.12)).setPosition(side * 1.92, .34, zFront - 1.4));
        c.add(new THREE.BoxGeometry(.84, .035, 2.0), champagne, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, side * .32, side * -.12)).setPosition(side * 1.94, .30, zFront - 1.4));
      }
      // Sculpted pearl-white nose prow emblem & glowing cyan core
      const tip = aeroPoint(0, zStart, new THREE.Vector3(), zFront, zBack, noseExt, tailExt);
      c.add(new THREE.SphereGeometry(.26, 16, 12), champagne, new THREE.Matrix4().makeTranslation(0, tip.y + .06, zStart + .24));
      c.add(new THREE.SphereGeometry(.18, 14, 10), cyanBright, new THREE.Matrix4().makeTranslation(0, tip.y + .06, zStart + .04));
    }

    // 8) Tail Car: Dramatic Twin Swept V-Tail Aerospace Stabilizer Fins & Dual Ion-Thruster Rings!
    if (role === "tail") {
      for (const side of [-1, 1]) {
        const fin = new THREE.Shape();
        fin.moveTo(0, 0); fin.lineTo(4.2, 0); fin.lineTo(5.2, 1.35); fin.lineTo(2.4, 1.15); fin.closePath();
        const finGeo = new THREE.ExtrudeGeometry(fin, { depth: .12, bevelEnabled: true, bevelThickness: .03, bevelSize: .03, bevelSegments: 2 });
        finGeo.rotateY(-Math.PI / 2);
        c.add(finGeo, ceramicWhite, new THREE.Matrix4().makeRotationZ(side * -.48).setPosition(side * .88, 2.45, zBack - 1.2));
        c.add(new THREE.BoxGeometry(.05, .06, 2.9), rubyTail, new THREE.Matrix4().makeRotationZ(side * -.48).setPosition(side * 1.44, 3.42, zBack + 2.5));
        // Sculpted twin plasma ion-thruster exhaust rings!
        c.add(new THREE.TorusGeometry(.52, .08, 8, 28), liquidSilver, new THREE.Matrix4().makeTranslation(side * .78, .68, zBack + 3.6));
        c.add(new THREE.TorusGeometry(.42, .055, 6, 28), rubyTail, new THREE.Matrix4().makeTranslation(side * .78, .68, zBack + 3.7));
        c.add(new THREE.CylinderGeometry(.34, .34, .08, 20).rotateX(Math.PI / 2), cyanBright, new THREE.Matrix4().makeTranslation(side * .78, .68, zBack + 3.62));
      }
    } else {
      // Sculpted dorsal aero-spine blade on Lead & Mid cars
      const fin = new THREE.Shape();
      fin.moveTo(zFront + 1.8, 0); fin.lineTo(zBack - .8, 0); fin.lineTo(zBack - .3, .44); fin.lineTo(zFront + 3.6, .30); fin.closePath();
      const finGeo = new THREE.ExtrudeGeometry(fin, { depth: .10, bevelEnabled: true, bevelThickness: .025, bevelSize: .025, bevelSegments: 2 });
      finGeo.rotateY(-Math.PI / 2);
      c.add(finGeo, ceramicWhite, new THREE.Matrix4().makeTranslation(.05, 2.95, 0));
      c.box(cyanBright, 0, 3.32, (zFront + zBack) * .5 + .4, .04, .04, (zBack - zFront) * .62);
    }

    // 9) Articulated Armored Inter-Car Couplers with Champagne & Cyan Plasma Rings
    const capGeo = new THREE.CylinderGeometry(1.94, 1.94, .24, 28).rotateX(Math.PI / 2);
    if (role !== "lead") {
      c.add(capGeo.clone(), carbonVent, new THREE.Matrix4().makeTranslation(0, 1.15, zFront));
      c.add(new THREE.CylinderGeometry(1.52, 1.52, 1.7, 24).rotateX(Math.PI / 2), carbonVent, new THREE.Matrix4().makeTranslation(0, 1.15, zFront - .75));
      c.add(new THREE.TorusGeometry(1.58, .065, 6, 32), champagne, new THREE.Matrix4().makeTranslation(0, 1.15, zFront - .42));
      c.add(new THREE.TorusGeometry(1.60, .052, 6, 32), cyanBright, new THREE.Matrix4().makeTranslation(0, 1.15, zFront - .78));
      c.add(new THREE.TorusGeometry(1.58, .065, 6, 32), champagne, new THREE.Matrix4().makeTranslation(0, 1.15, zFront - 1.14));
    }
    if (role !== "tail") c.add(capGeo, carbonVent, new THREE.Matrix4().makeTranslation(0, 1.15, zBack));

    // 10) Under-Belly Futuristic Maglev Hover Pods & Glowing Cyan Levitation Discs
    c.box(carbonVent, 0, -.36, (zFront + zBack) * .5, 2.35, .42, zBack - zFront - .6);
    for (const pz of [zFront + 2.8, zBack - 2.8]) {
      for (const side of [-1, 1]) {
        c.add(new THREE.CylinderGeometry(.56, .48, .18, 20), liquidSilver, new THREE.Matrix4().makeTranslation(side * .92, -.54, pz));
        c.add(new THREE.CylinderGeometry(.42, .42, .07, 20), cyanBright, new THREE.Matrix4().makeTranslation(side * .92, -.64, pz));
      }
    }
    return c.build();
  };

  const carMaterial = carriageFinish();
  const leadGeometry = buildFuturisticCar("lead"), midGeometry = buildFuturisticCar("mid"), tailGeometry = buildFuturisticCar("tail");
  const leadCar = new THREE.Mesh(leadGeometry, carMaterial);
  leadCar.name = "Sky Rail lead car"; leadCar.matrixAutoUpdate = false; leadCar.frustumCulled = false; leadCar.visible = false;
  world.add(leadCar);
  const cars = [midGeometry, tailGeometry].map((geo, i) => {
    const m = new THREE.Mesh(geo, carMaterial);
    m.name = `Sky Rail car ${i + 2}`; m.matrixAutoUpdate = false; m.frustumCulled = true; world.add(m);
    return m;
  });

  return {
    scene, toWorld, glowIn, solid, leadCar,
    setExterior(on: boolean) { leadCar.visible = on; },
    update(s: number, v: number, cabin: THREE.Matrix4, height: number, fov: number) {
      toWorld.value.copy(cabin); travel.value = s / routeLength; speed.value = v;
      pixels.value = height / (2 * Math.tan(fov * Math.PI / 360));
      pointAt(s, p); dot.position.set((p.x - mx) * mapScale, p.y * mapScale * 1.5, (p.z - mz) * mapScale);
      leadCar.matrix.copy(cabin); leadCar.matrixWorldNeedsUpdate = true;
      cars.forEach((m, i) => { frameAt(s - 15.8 * (i + 1), m.matrix); m.matrixWorldNeedsUpdate = true; });
    },
    dispose() {
      world.remove(leadCar); leadGeometry.dispose(); midGeometry.dispose(); tailGeometry.dispose();
      for (const m of cars) world.remove(m);
      carMaterial.dispose();
      scene.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    },
  };
}
