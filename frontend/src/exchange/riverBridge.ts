import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DodecahedronGeometry,
  Group, Mesh, Quaternion, Vector3,
} from "three";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
  attribute, cameraPosition, clamp, dot, float, length, max, mix, mod, normalize,
  positionLocal, positionWorld, sin, smoothstep, step, varying, vec2, vec3,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// All dimensions are in atrium metres. Two cable planes, a box girder, a
// divided carriageway, sweeping curved approach viaducts and low-profile
// granite waterfront abutments sit outside the glazing, landing directly onto
// the R = 62 m Manhattan shoreline cylinder so both ends stay locked to the
// shore from every atrium floor (1F–4F).
const ROOT_Y = -6.0;
const ROOT_Z = -43.0;
const ROOT_ROT_Y = -0.085;
const COS_R = Math.cos(ROOT_ROT_Y);
const SIN_R = Math.sin(ROOT_ROT_Y);

type SpinePoint = {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  worldR: number;
};

function smooth(edge0: number, edge1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Smooth C2 alignment: straight iconic cable-stayed span on [-26, +26], then
// sweeping gently toward -Z (the Manhattan shoreline) on both approaches so
// left (s ≈ -39.3) and right (s ≈ +42.8) land cleanly at R = 62.0 m and head
// radially inland into the Manhattan avenue grid.
function sampleSpine(s: number): SpinePoint {
  const a = Math.abs(s);
  const u = Math.max(0, a - 26.0);
  const k = s < 0 ? 0.0105 : 0.0185;
  const x = s;
  const z = -k * u * u;
  const dzds = s < 0 ? 2 * k * u : -2 * k * u;
  const len = Math.hypot(1, dzds);
  const tx = 1 / len;
  const tz = dzds / len;
  const nx = -tz;
  const nz = tx;
  // Gentle approach ramp descent toward waterfront promenade grade
  const y = -1.45 * smooth(26.0, 52.0, a);
  const wx = x * COS_R + z * SIN_R;
  const wz = -x * SIN_R + z * COS_R + ROOT_Z;
  return { s, x, y, z, tx, tz, nx, nz, worldR: Math.hypot(wx, wz) };
}

export function buildRiverBridge(
  parent: Group,
  time: Node<"float">,
  gold: Node<"float">,
  night: Node<"float">,
  celestial: Node<"vec3">,
  liveSea: boolean,
) {
  const root = new Group();
  root.name = "River / cable-stayed crossing";
  root.position.set(0, ROOT_Y, ROOT_Z);
  root.rotation.y = ROOT_ROT_Y;
  parent.add(root);

  const concrete = 0x9eafbb;
  const steel = 0xd6e1ea;
  const edge = 0x557185;
  const trim = 0xc38b48;
  const granite = 0x566068;
  const graniteDark = 0x353f47;
  const seawallCap = 0x7b848c;
  const asphalt = 0x363d47;
  const amber = 0xffac46;
  const pearl = 0xc0eeff;
  // Muted Hudson River Park foliage tones matching the daylight/golden/night photography
  const foliageA = 0x263823;
  const foliageB = 0x30452b;
  const foliageC = 0x1e2e1d;

  const axis = new Vector3(0, 1, 0);
  const sun = new Vector3(0.54, 0.76, 0.39).normalize();
  const delta = new Vector3();
  const q = new Quaternion();
  const normal = new Vector3();
  const block = new BoxGeometry();
  const unit = new CylinderGeometry(1, 1, 1, 6);
  const crown = new DodecahedronGeometry(1, 0); // crisp faceted organic foliage cluster
  crown.setIndex(Array.from({ length: crown.attributes.position.count }, (_, i) => i));

  const solidPieces: BufferGeometry[] = [];
  const tailPieces: BufferGeometry[] = [];
  const reflectPieces: BufferGeometry[] = [];

  const bake = (g: BufferGeometry, paint: number, glow = 0, spec = 0.0) => {
    const rgb = new Color(paint);
    const posAttr = g.attributes.position;
    const normAttr = g.attributes.normal;
    const count = posAttr.count;
    const colors = new Float32Array(count * 4);
    const meta = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      normal.fromBufferAttribute(normAttr, i);
      const shade = glow ? 1 : 0.36 + 0.20 * normal.y + 0.88 * Math.max(0, normal.dot(sun));
      colors[i * 4] = rgb.r * shade;
      colors[i * 4 + 1] = rgb.g * shade;
      colors[i * 4 + 2] = rgb.b * shade;
      colors[i * 4 + 3] = glow;
      meta[i * 2] = spec;
      meta[i * 2 + 1] = posAttr.getY(i);
    }
    g.deleteAttribute("normal");
    g.deleteAttribute("uv");
    if (!g.index) g.setIndex(Array.from({ length: count }, (_, i) => i));
    g.setAttribute("finish", new BufferAttribute(colors, 4));
    g.setAttribute("surfaceMeta", new BufferAttribute(meta, 2));
    return g;
  };

  const put = (
    target: BufferGeometry[],
    g: BufferGeometry,
    paint: number,
    glow = 0,
    spec = 0.0,
    alsoReflect = false,
  ) => {
    if (alsoReflect && !liveSea) reflectPieces.push(bake(g.clone(), paint, glow, spec));
    target.push(bake(g, paint, glow, spec));
  };

  function boxAt(
    target: BufferGeometry[],
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    glow = 0,
    rotY = 0,
    spec = 0.0,
    alsoReflect = false,
  ) {
    const g = block.clone().scale(w, h, d);
    if (rotY !== 0) g.rotateY(rotY);
    g.translate(x, y, z);
    put(target, g, color, glow, spec, alsoReflect);
  }

  function strutAt(
    target: BufferGeometry[],
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    w: number,
    r: number,
    color: number,
    round = false,
    glow = 0,
    spec = 0.25,
    alsoReflect = false,
  ) {
    const len = delta.set(u - x, v - y, w - z).length();
    if (len < 1e-4) return;
    q.setFromUnitVectors(axis, delta.normalize());
    const g = (round ? unit : block)
      .clone()
      .scale(r, len, r)
      .applyQuaternion(q)
      .translate((x + u) / 2, (y + v) / 2, (z + w) / 2);
    put(target, g, color, glow, spec, alsoReflect);
  }

  function spineBox(
    target: BufferGeometry[],
    s: number,
    yRel: number,
    lat: number,
    lenAlong: number,
    h: number,
    wLat: number,
    color: number,
    glow = 0,
    spec = 0.0,
    alsoReflect = false,
  ) {
    const p = sampleSpine(s);
    const yaw = Math.atan2(-p.tz, p.tx);
    boxAt(
      target,
      p.x + p.nx * lat,
      yRel + p.y,
      p.z + p.nz * lat,
      lenAlong,
      h,
      wLat,
      color,
      glow,
      yaw,
      spec,
      alsoReflect,
    );
  }

  function spinePos(s: number, yRel: number, lat: number): [number, number, number] {
    const p = sampleSpine(s);
    return [p.x + p.nx * lat, yRel + p.y, p.z + p.nz * lat];
  }

  const mergeList = (list: BufferGeometry[]) => {
    const geometry = mergeGeometries(list);
    for (const g of list) g.dispose();
    list.length = 0;
    return geometry;
  };

  // ---- 1. Continuous Sweeping Box-Girder Deck, Roadway, Barriers & Streetlamps ----
  const S_OPAQUE_L = -40.2;
  const S_OPAQUE_R = 43.8;
  const S_MIN = -52.0;
  const S_MAX = 54.0;

  const addDeckSegment = (s0: number, s1: number, target: BufferGeometry[], reflect: boolean) => {
    const sm = 0.5 * (s0 + s1);
    const p0 = sampleSpine(s0);
    const p1 = sampleSpine(s1);
    const pm = sampleSpine(sm);
    const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z) + 0.06;
    const yaw = Math.atan2(-(p1.z - p0.z), p1.x - p0.x);
    const pitch = Math.atan2(p1.y - p0.y, Math.hypot(p1.x - p0.x, p1.z - p0.z));

    const placeStrip = (
      yRel: number,
      lat: number,
      h: number,
      wLat: number,
      col: number,
      glow = 0,
      spec = 0.0,
    ) => {
      const g = block.clone().scale(segLen, h, wLat);
      if (Math.abs(pitch) > 1e-4) g.rotateZ(pitch);
      g.rotateY(yaw);
      g.translate(pm.x + pm.nx * lat, yRel + pm.y, pm.z + pm.nz * lat);
      put(target, g, col, glow, spec, reflect);
    };

    placeStrip(3.20, 0, 0.44, 2.96, 0x344959, 0, 0.15);
    placeStrip(3.47, 0, 0.10, 3.44, asphalt, 0, 0.22);
    placeStrip(3.58, 0, 0.12, 0.064, concrete, 0, 0.05);
    for (const side of [-1, 1]) {
      placeStrip(3.08, side * 1.49, 0.12, 0.075, edge, 0, 0.2);
      placeStrip(3.43, side * 1.69, 0.16, 0.10, steel, 0, 0.35);
      placeStrip(3.54, side * 1.69, 0.038, 0.05, pearl, 0.58, 0.1);
      placeStrip(3.67, side * 1.665, 0.031, 0.04, steel, 0, 0.35);
      placeStrip(3.526, side * 1.32, 0.008, 0.036, steel, 0, 0.1);
    }
  };

  // Finer 1.25 m segments on curved approaches for silky-smooth guardrails & stripes
  let sCursor = S_MIN;
  while (sCursor < S_MAX - 1e-4) {
    const stepLen = Math.abs(sCursor) > 25 ? 1.25 : 2.0;
    const sNext = Math.min(S_MAX, sCursor + stepLen);
    const sm = 0.5 * (sCursor + sNext);
    const isOpaque = sm >= S_OPAQUE_L && sm <= S_OPAQUE_R;
    addDeckSegment(sCursor, sNext, isOpaque ? solidPieces : tailPieces, isOpaque);
    sCursor = sNext;
  }

  // Posts, lane dashes, truss bracing and streetlamps along the curved deck
  for (let i = Math.ceil(S_MIN); i <= Math.floor(S_MAX) - 1; i++) {
    const isOpaque = i >= S_OPAQUE_L && i <= S_OPAQUE_R;
    const target = isOpaque ? solidPieces : tailPieces;
    for (const side of [-1, 1]) {
      spineBox(target, i, 3.59, side * 1.665, 0.034, 0.17, 0.034, edge, 0, 0.2, false);
      spineBox(target, i, 3.527, side * 0.69, 0.48, 0.008, 0.025, steel, 0, 0.1, false);
      if (isOpaque) {
        const [ax, ay, az] = spinePos(i, 3.07, side * 1.49);
        const [bx, by, bz] = spinePos(i + 0.48, 3.41, side * 1.49);
        const [cx, cy, cz] = spinePos(i + 1.0, 3.07, side * 1.49);
        strutAt(target, ax, ay, az, bx, by, bz, 0.055, concrete, false, 0, 0.1, true);
        strutAt(target, bx, by, bz, cx, cy, cz, 0.055, concrete, false, 0, 0.1, true);
      }
    }
  }
  for (let i = -48; i <= 50; i += 4) {
    const isOpaque = i >= S_OPAQUE_L && i <= S_OPAQUE_R;
    const target = isOpaque ? solidPieces : tailPieces;
    for (const side of [-1, 1]) {
      const [x0, y0, z0] = spinePos(i, 3.54, side * 1.46);
      const [x1, y1, z1] = spinePos(i, 4.33, side * 1.42);
      const [x2, y2, z2] = spinePos(i, 4.45, side * 1.06);
      strutAt(target, x0, y0, z0, x1, y1, z1, 0.045, edge, false, 0, 0.25, isOpaque);
      strutAt(target, x1, y1, z1, x2, y2, z2, 0.034, steel, false, 0, 0.35, isOpaque);
      spineBox(target, i, 4.435, side * 1.04, 0.085, 0.05, 0.22, amber, 1.4, 0, isOpaque);
    }
  }

  // ---- 2. Main Cable-Stayed Pylons & Curved River Piers ----
  const pierCoords = [-35, -28, -20, 20, 29, 36.5];
  for (const sPier of pierCoords) {
    const main = Math.abs(sPier) === 20;
    const p = sampleSpine(sPier);
    const w = main ? 1.85 : 1.04;
    const deckDrop = p.y;
    const capY = 2.80 + deckDrop;
    const shaftH = Math.max(1.1, capY - 0.36);

    spineBox(solidPieces, sPier, 0.20 - deckDrop, 0, w + 0.44, 0.48, main ? 5.38 : 3.08, 0x2e4150, 0, 0.14, true);
    spineBox(solidPieces, sPier, 0.38 + shaftH * 0.5 - deckDrop, 0, w, shaftH, main ? 4.76 : 2.34, concrete, 0, 0.08, true);
    spineBox(solidPieces, sPier, 2.80, 0, w + 0.16, 0.37, main ? 4.96 : 3.04, edge, 0, 0.18, true);
    for (const side of [-1, 1]) {
      const [sx0, sy0, sz0] = spinePos(sPier, 1.94, side * 0.83);
      const [sx1, sy1, sz1] = spinePos(sPier, 2.76, side * 1.54);
      strutAt(solidPieces, sx0, sy0, sz0, sx1, sy1, sz1, 0.63, concrete, false, 0, 0.08, true);
      spineBox(solidPieces, sPier, 0.465 - deckDrop, side * (main ? 2.39 : 1.18), w, 0.07, 0.04, trim, 0, 0.3, true);
    }

    if (!main) continue;
    for (const side of [-1, 1]) {
      const lat = (y: number) => side * (2.05 - (y - 2.94) * 0.112);
      const [a0x, a0y, a0z] = spinePos(sPier, 2.94, lat(2.94));
      const [a1x, a1y, a1z] = spinePos(sPier, 16.9, lat(16.9));
      strutAt(solidPieces, a0x, a0y, a0z, a1x, a1y, a1z, 0.66, steel, false, 0, 0.45, true);

      const [b0x, b0y, b0z] = spinePos(sPier, 3.07, lat(3.07) + side * 0.337);
      const [b1x, b1y, b1z] = spinePos(sPier, 16.9, lat(16.9) + side * 0.337);
      strutAt(solidPieces, b0x, b0y, b0z, b1x, b1y, b1z, 0.23, edge, false, 0, 0.3, true);

      const [c0x, c0y, c0z] = spinePos(sPier, 3.08, lat(3.08) + side * 0.46);
      const [c1x, c1y, c1z] = spinePos(sPier, 16.89, lat(16.89) + side * 0.46);
      strutAt(solidPieces, c0x, c0y, c0z, c1x, c1y, c1z, 0.045, pearl, false, 0.86, 0.1, true);

      for (const dir of [-1, 1]) {
        for (let j = 0; j < 14; j++) {
          const h = 9.13 + j * 0.51;
          const endS = sPier + dir * (2.59 + j * 1.226);
          const [topX, topY, topZ] = spinePos(sPier + dir * 0.30, h, lat(h));
          const [botX, botY, botZ] = spinePos(endS, 3.63, side * 1.60);
          strutAt(solidPieces, topX, topY, topZ, botX, botY, botZ, 0.033, steel, true, 0, 0.55, true);
          spineBox(solidPieces, endS, 3.65, side * 1.60, 0.18, 0.16, 0.14, edge, 0, 0.25, false);
          spineBox(solidPieces, endS, 3.75, side * 1.60, 0.093, 0.047, 0.09, amber, 0.84, 0, false);
        }
      }
    }
    spineBox(solidPieces, sPier, 8.56, 0, 0.56, 0.41, 2.95, edge, 0, 0.25, true);
    spineBox(solidPieces, sPier, 8.49, 0, 0.59, 0.064, 2.91, amber, 0.66, 0, true);
    spineBox(solidPieces, sPier, 16.79, 0, 0.78, 0.42, 1.84, trim, 0, 0.4, true);
    spineBox(solidPieces, sPier, 17.07, 0, 0.54, 0.16, 1.23, pearl, 0.95, 0, true);
    spineBox(solidPieces, sPier, 17.37, 0, 0.07, 0.50, 0.07, edge, 0, 0.2, true);
    spineBox(solidPieces, sPier, 17.66, 0, 0.12, 0.11, 0.12, 0xff2a12, 2.0, 0, true);
  }

  // ---- 3. Low-Profile Granite Waterfront Abutments & Tapered Shoreline Bulkheads ----
  // Anchored cleanly at R = 62.0 m (left s = -39.4, right s = +42.8) so the seawall base
  // stays pixel-locked to the photographed Manhattan waterline from 1F, 2F, 3F, and 4F.
  // Outer bulkhead ends taper gracefully down and inward into the shoreline photo with
  // realistic small-scale riverside trees (matching the actual Hudson River Park tree scale).
  const buildShoreLanding = (sLand: number, sign: -1 | 1) => {
    const p = sampleSpine(sLand);
    const deckTop = 3.36 + p.y;

    // 3a. Solid granite bridge abutment & stepped seat directly beneath the landing span
    spineBox(solidPieces, sLand, deckTop * 0.5 - p.y, 0, 3.8, deckTop, 4.15, granite, 0, 0.06, true);
    spineBox(solidPieces, sLand, 0.24 - p.y, 0, 4.2, 0.52, 4.55, graniteDark, 0, 0.12, true);
    spineBox(solidPieces, sLand, deckTop - 0.12 - p.y, 0, 4.0, 0.20, 4.35, seawallCap, 0, 0.08, false);

    // 3b. Low tapered retaining wing walls flaring cleanly from abutment into seawall height
    for (const side of [-1, 1]) {
      const wX = p.x + p.nx * side * 2.55 + p.tx * sign * 1.45;
      const wZ = p.z + p.nz * side * 2.55 + p.tz * sign * 1.45;
      const yawAbut = Math.atan2(-p.tz, p.tx) + side * sign * 0.34;
      const wingH = deckTop * 0.68;
      boxAt(solidPieces, wX, wingH * 0.5, wZ, 3.8, wingH, 0.56, granite, 0, yawAbut, 0.05, true);
      boxAt(solidPieces, wX, wingH + 0.06, wZ, 3.9, 0.12, 0.66, seawallCap, 0, yawAbut, 0.08, false);
    }

    // 3c. Tapered granite waterfront seawall bulkhead curving along R = 62.0 m shoreline
    const wx0 = p.x * COS_R + p.z * SIN_R;
    const wz0 = -p.x * SIN_R + p.z * COS_R + ROOT_Z;
    const shoreAng0 = Math.atan2(wz0, wx0);

    for (let k = -4; k <= 4; k++) {
      const ak = Math.abs(k);
      const dAng = k * 0.034; // tight ~2.1 m segments for smooth shoreline curve
      const ang = shoreAng0 + dAng;
      // Gently recess outer segments slightly into the R = 62 m shore so no hard corner sticks out into water
      const rShore = 62.0 + ak * ak * 0.16;
      const swx = Math.cos(ang) * rShore;
      const swz = Math.sin(ang) * rShore;
      const dx = swx;
      const dz = swz - ROOT_Z;
      const lx = dx * COS_R - dz * SIN_R;
      const lz = dx * SIN_R + dz * COS_R;
      const txW = -Math.sin(ang);
      const tzW = Math.cos(ang);
      const txL = txW * COS_R - tzW * SIN_R;
      const tzL = txW * SIN_R + tzW * COS_R;
      const segYaw = Math.atan2(-tzL, txL);

      const isOuter = ak >= 2;
      const quayTarget = isOuter ? tailPieces : solidPieces;
      // Low, realistic Hudson River Park seawall height (0.78 m near abutment, tapering to 0.38 m at ends)
      const quayH = Math.max(0.36, 0.80 - ak * 0.105);
      const quayD = Math.max(1.8, 3.2 - ak * 0.32);

      boxAt(quayTarget, lx, quayH * 0.5, lz, 2.25, quayH, quayD, granite, 0, segYaw, 0.05, ak <= 1);
      boxAt(quayTarget, lx, 0.16, lz, 2.30, 0.34, quayD + 0.18, graniteDark, 0, segYaw, 0.12, ak <= 1);
      boxAt(quayTarget, lx, quayH + 0.04, lz, 2.26, 0.08, quayD + 0.10, seawallCap, 0, segYaw, 0.08, false);

      // Subtle dark steel waterfront balustrade + low warm promenade bollard lights
      if (ak >= 1 && ak <= 3) {
        const inwardX = -Math.cos(ang) * (quayD * 0.44);
        const inwardZ = -Math.sin(ang) * (quayD * 0.44);
        const inLx = inwardX * COS_R - inwardZ * SIN_R;
        const inLz = inwardX * SIN_R + inwardZ * COS_R;
        boxAt(quayTarget, lx + inLx, quayH + 0.28, lz + inLz, 2.2, 0.035, 0.035, edge, 0, segYaw, 0.25, false);
        boxAt(quayTarget, lx + inLx, quayH + 0.24, lz + inLz, 0.055, 0.42, 0.055, edge, 0, segYaw, 0.2, false);
        boxAt(quayTarget, lx + inLx, quayH + 0.48, lz + inLz, 0.09, 0.08, 0.09, amber, 1.35, segYaw, 0, ak <= 1);
      }

      // Realistic small-scale irregular park foliage clusters (matching the actual Hudson River Park tree line!)
      if (ak >= 1 && ak <= 3) {
        const backX = Math.cos(ang) * 0.85;
        const backZ = Math.sin(ang) * 0.85;
        const bLx = backX * COS_R - backZ * SIN_R;
        const bLz = backX * SIN_R + backZ * COS_R;
        for (let t = 0; t < 3; t++) {
          const seed = ak * 13 + t * 7 + (sign > 0 ? 19 : 5);
          const offAlong = (t - 1) * 0.68 + ((seed % 5) - 2) * 0.12;
          const offBack = 0.25 + (t % 2) * 0.55;
          const txOff = txL * offAlong + bLx * offBack;
          const tzOff = tzL * offAlong + bLz * offBack;
          const rX = 0.36 + (seed % 3) * 0.12;
          const rY = 0.34 + ((seed + 1) % 3) * 0.14;
          const rZ = 0.32 + ((seed + 2) % 3) * 0.11;
          const col = [foliageA, foliageB, foliageC][seed % 3];
          // Tiny slender trunk
          boxAt(quayTarget, lx + txOff, quayH + 0.22, lz + tzOff, 0.06, 0.44, 0.06, 0x3b332c, 0, 0, 0, false);
          // Irregular clustered canopy tuft (2 overlapping small lobes -> organic, never a giant ball!)
          const g1 = crown.clone().scale(rX, rY, rZ);
          g1.rotateY(seed * 1.17);
          g1.translate(lx + txOff, quayH + 0.42 + rY * 0.65, lz + tzOff);
          put(quayTarget, g1, col, 0, 0.02, false);
          const g2 = crown.clone().scale(rX * 0.72, rY * 0.75, rZ * 0.78);
          g2.rotateY(seed * 2.31);
          g2.translate(lx + txOff + rX * 0.35, quayH + 0.46 + rY * 0.48, lz + tzOff - rZ * 0.22);
          put(quayTarget, g2, foliageC, 0, 0.02, false);
        }
      }
    }

    // 3d. Solid grounded inland approach embankment piers beneath the feathered ramp tail (never floating!)
    for (const ds of [3.2, 7.2, 11.2]) {
      const sTail = sLand + sign * ds;
      const pt = sampleSpine(sTail);
      const tYaw = Math.atan2(-pt.tz, pt.tx);
      const hEmbank = Math.max(0.7, 2.95 + pt.y);
      boxAt(tailPieces, pt.x, hEmbank * 0.5, pt.z, 3.8, hEmbank, 3.35, graniteDark, 0, tYaw, 0.05, false);
    }
  };

  buildShoreLanding(-39.4, -1);
  buildShoreLanding(42.8, 1);

  const body = mergeList(solidPieces);
  const tail = mergeList(tailPieces);
  const reflectionGeo = liveSea ? new BufferGeometry() : mergeList(reflectPieces);

  // ---- 4. Curved Traffic (follows the full sweeping spline and fades smoothly inside abutments) ----
  const carPieces: BufferGeometry[] = [];
  const carMeta: number[] = [];
  const addCarPart = (
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    paint: number,
    glow: number,
    s0: number,
    laneZ: number,
  ) => {
    const g = bake(block.clone().scale(w, h, d).translate(lx, ly, lz), paint, glow, glow ? 0 : 0.45);
    const count = g.attributes.position.count;
    for (let k = 0; k < count; k++) carMeta.push(s0, laneZ);
    carPieces.push(g);
  };

  for (const side of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const s0 = -49 + i * 6.45 + Math.sin(i * 7.9 + side) * 1.25;
      const laneZ = (i % 3 === 0 ? 0.39 : 1.02) * side;
      const paint = [0xf4eee4, 0x1e384c, 0x9eaebc, 0xaa4a31, 0x45505e, 0xd4a44a][i % 6];
      addCarPart(0, 3.65, 0, 0.68, 0.15, 0.266, paint, 0, s0, laneZ);
      addCarPart(-0.03 * side, 3.77, 0, 0.38, 0.104, 0.235, 0x2a4254, 0, s0, laneZ);
      addCarPart(-0.03 * side, 3.83, 0, 0.30, 0.022, 0.23, paint, 0, s0, laneZ);
      addCarPart(0.34 * side, 3.66, 0, 0.035, 0.057, 0.227, 0xffe8bf, 1.65, s0, laneZ);
      addCarPart(-0.34 * side, 3.66, 0, 0.035, 0.05, 0.23, 0xff1708, 1.85, s0, laneZ);
    }
  }
  const cars = mergeList(carPieces);
  cars.setAttribute("carData", new BufferAttribute(new Float32Array(carMeta), 2));

  // ---- 5. Two Sleek Gliding 3D Hudson River Ferries + 2 Channel Buoys (live 3D foreground depth!) ----
  const ferryPieces: BufferGeometry[] = [];
  const ferryMeta: number[] = [];
  const addFerry = (startX: number, zLane: number, speed: number, dir: 1 | -1) => {
    const pushPart = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      col: number,
      glow = 0,
      spec = 0.25,
    ) => {
      const g = bake(block.clone().scale(w, h, d).translate(lx * dir, ly, lz), col, glow, spec);
      const count = g.attributes.position.count;
      for (let k = 0; k < count; k++) ferryMeta.push(startX, zLane, speed, dir);
      ferryPieces.push(g);
    };
    // Sleek low-profile NYC commuter catamaran proportions
    pushPart(0, 0.16, 0, 3.6, 0.32, 1.04, 0x1d3142, 0, 0.35);
    pushPart(1.62, 0.20, 0, 0.72, 0.26, 0.72, 0x243b4e, 0, 0.35);
    pushPart(2.02, 0.22, 0, 0.35, 0.20, 0.42, 0x2c465c, 0, 0.35);
    pushPart(-0.18, 0.48, 0, 2.65, 0.32, 0.92, 0xe4eaef, 0, 0.28);
    // Warm illuminated cabin windows (subtle in day, glowing cleanly at golden/night)
    pushPart(-0.14, 0.49, 0, 2.25, 0.14, 0.95, 0xffd28a, 0.85, 0.1);
    pushPart(-0.34, 0.72, 0, 1.85, 0.18, 0.74, 0xedf2f6, 0, 0.25);
    pushPart(0.68, 0.78, 0, 0.58, 0.22, 0.68, 0x223646, 0, 0.45);
    // Mast + navigation lights
    pushPart(0.68, 1.12, 0, 0.04, 0.48, 0.04, 0xcbd8e2, 0, 0.3);
    pushPart(0.68, 1.38, 0, 0.075, 0.075, 0.075, 0xffffff, 1.4, 0);
    pushPart(0.75, 0.74, 0.44 * dir, 0.075, 0.075, 0.075, 0x22ff66, 1.5, 0);
    pushPart(0.75, 0.74, -0.44 * dir, 0.075, 0.075, 0.075, 0xff2218, 1.5, 0);
    pushPart(-1.76, 0.42, 0, 0.065, 0.065, 0.08, 0xffe6b0, 1.1, 0);
  };
  addFerry(-16.0, 9.2, 0.68, 1);
  addFerry(18.0, -7.8, 0.54, -1);
  const ferries = mergeList(ferryPieces);
  ferries.setAttribute("ferryData", new BufferAttribute(new Float32Array(ferryMeta), 4));

  const wakePieces: BufferGeometry[] = [];
  const wakeMeta: number[] = [];
  const addWake = (startX: number, zLane: number, speed: number, dir: 1 | -1) => {
    for (const arm of [-1, 1]) {
      for (let seg = 0; seg < 6; seg++) {
        const distBack = 2.1 + seg * 1.45;
        const spread = 0.32 + seg * 0.36;
        const g = block.clone().scale(1.6, 0.02, 0.16 + seg * 0.06);
        g.rotateY(-arm * dir * 0.22);
        g.translate(-distBack * dir, 0.025, arm * spread);
        const count = g.attributes.position.count;
        const alpha = new Float32Array(count).fill(Math.max(0.05, 0.42 - seg * 0.068));
        g.deleteAttribute("normal");
        g.deleteAttribute("uv");
        g.setAttribute("wakeAlpha", new BufferAttribute(alpha, 1));
        for (let k = 0; k < count; k++) wakeMeta.push(startX, zLane, speed, dir);
        wakePieces.push(g);
      }
    }
  };
  addWake(-16.0, 9.2, 0.68, 1);
  addWake(18.0, -7.8, 0.54, -1);
  const wakes = mergeList(wakePieces);
  wakes.setAttribute("ferryData", new BufferAttribute(new Float32Array(wakeMeta), 4));

  // Two subtle harbor channel navigation buoys gently bobbing in the Hudson
  const buoyPieces: BufferGeometry[] = [];
  const addBuoy = (bx: number, bz: number, paint: number, led: number) => {
    const base = unit.clone().scale(0.24, 0.34, 0.24).translate(bx, 0.14, bz);
    buoyPieces.push(bake(base, paint, 0, 0.25));
    const mast = unit.clone().scale(0.04, 0.42, 0.04).translate(bx, 0.48, bz);
    buoyPieces.push(bake(mast, edge, 0, 0.3));
    const lamp = block.clone().scale(0.09, 0.09, 0.09).translate(bx, 0.72, bz);
    buoyPieces.push(bake(lamp, led, 1.8, 0));
  };
  addBuoy(-12.5, 11.5, 0xa82e24, 0xff2b1e);
  addBuoy(14.0, -10.5, 0x206844, 0x22ee78);
  const buoys = mergeList(buoyPieces);

  block.dispose();
  unit.dispose();
  crown.dispose();

  // ---- 6. Physically Unified TSL Materials (Atmospheric Perspective + Wet Waterline + Specular) ----
  const surface = attribute<"vec4">("finish", "vec4");
  const sMeta = attribute<"vec2">("surfaceMeta", "vec2");

  const lighting = mix(
    mix(vec3(0.93, 1.0, 1.08), vec3(1.26, 0.74, 0.44), gold),
    vec3(0.11, 0.19, 0.36),
    night,
  );
  const power = gold.mul(1.75).add(night.mul(4.5)).add(0.55);

  const hazeCol = mix(
    mix(vec3(0.62, 0.73, 0.85), vec3(0.84, 0.62, 0.48), gold),
    vec3(0.06, 0.11, 0.21),
    night,
  );

  const shadeBridgeColor = (worldPos: Node<"vec3">, isTail = false) => {
    const viewVec = worldPos.sub(cameraPosition);
    const camDist = length(viewVec);
    const viewDir = normalize(viewVec);

    // Wet dark waterline band where piers & seawall bulkheads enter the river
    const wetBand = float(1.0).sub(smoothstep(float(0.05), float(0.64), sMeta.y));
    const wetDark = float(1.0).sub(wetBand.mul(0.36));

    // Subtle specular sheen on steel, asphalt & cabins (mul-chain avoids pow log2/exp2)
    const sunDir = celestial;
    const sa = max(dot(viewDir, sunDir), float(0.0));
    const sa2 = sa.mul(sa);
    const sunAlign = sa2.mul(sa2).mul(sa2);
    const specCol = mix(
      mix(vec3(0.95, 0.98, 1.0), vec3(1.25, 0.76, 0.38), gold),
      vec3(0.45, 0.68, 0.95),
      night,
    );
    const sheen = specCol.mul(sMeta.x).mul(sunAlign.mul(0.28).add(0.06));

    const baseLit = surface.rgb.mul(wetDark).mul(lighting.add(surface.a.mul(power))).add(sheen);

    // Atmospheric distance perspective & low-water mist matching the Manhattan skyline
    const distFog = smoothstep(float(46.0), float(120.0), camDist).mul(isTail ? float(0.62) : float(0.36));
    const waterMist = float(1.0)
      .sub(smoothstep(float(-5.8), float(-2.5), worldPos.y))
      .mul(smoothstep(float(42.0), float(80.0), camDist))
      .mul(0.24);
    const fogAmt = clamp(distFog.add(waterMist), float(0.0), float(0.72));
    const fogSafe = fogAmt.mul(float(1.0).sub(clamp(surface.a.mul(0.55), float(0.0), float(0.85))));
    return mix(baseLit, hazeCol, fogSafe);
  };

  const material = new MeshBasicNodeMaterial();
  material.colorNode = varying(shadeBridgeColor(positionWorld, false));

  // Smooth feathered inland ramp & tapered seawall skirts (melts seamlessly into the R=62m skyline)
  const tailMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  tailMat.colorNode = varying(shadeBridgeColor(positionWorld, true));
  const tailWorldR = length(positionWorld.xz);
  tailMat.opacityNode = float(1.0).sub(smoothstep(float(62.2), float(71.5), tailWorldR));

  // Curved traffic shader matching sampleSpine() exactly
  const carData = attribute<"vec2">("carData", "vec2");
  const carSpeed = carData.y.sign().mul(carData.y.abs().mul(0.45).add(1.18));
  const carS = mod(carData.x.add(time.mul(carSpeed)).add(52.0), 104.0).sub(52.0);
  const carAbsS = carS.abs();
  const carU = max(carAbsS.sub(26.0), float(0.0));
  const carK = mix(float(0.0105), float(0.0185), step(float(0.0), carS));
  const carZ = carK.negate().mul(carU).mul(carU);
  const carDzDs = mix(carK.mul(2.0).mul(carU), carK.mul(-2.0).mul(carU), step(float(0.0), carS));
  const carInvLen = float(1.0).div(length(vec2(float(1.0), carDzDs)));
  const carTx = carInvLen;
  const carTz = carDzDs.mul(carInvLen);
  const carNx = carTz.negate();
  const carNz = carTx;
  const carDropY = smoothstep(float(26.0), float(52.0), carAbsS).mul(-1.45);

  const carLat = carData.y.add(positionLocal.z);
  const carWorldLocalX = carS.add(carTx.mul(positionLocal.x)).add(carNx.mul(carLat));
  const carWorldLocalZ = carZ.add(carTz.mul(positionLocal.x)).add(carNz.mul(carLat));
  const carWorldLocalY = positionLocal.y.add(carDropY);

  const traffic = new MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  traffic.positionNode = vec3(carWorldLocalX, carWorldLocalY, carWorldLocalZ);
  traffic.colorNode = varying(shadeBridgeColor(positionWorld, false));
  traffic.opacityNode = float(1.0).sub(smoothstep(float(61.0), float(66.5), length(positionWorld.xz)));

  // Rippled water reflection (cleanly stops right at the R = 62.0 m shoreline!)
  const mirror = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const ripple = sin(positionLocal.y.mul(31.0).add(time.mul(1.85)).add(positionLocal.x.mul(3.6)));
  const sway = ripple.mul(smoothstep(float(0.0), float(4.0), positionLocal.y)).mul(0.14);
  mirror.positionNode = vec3(positionLocal.x.add(sway), positionLocal.y, positionLocal.z.add(sway));
  const reflLit = varying(surface.rgb.mul(lighting.add(surface.a.mul(power))));
  mirror.colorNode = reflLit.mul(vec3(0.58, 0.78, 0.94));
  const shoreFade = float(1.0).sub(smoothstep(float(58.5), float(62.0), length(positionWorld.xz)));
  mirror.opacityNode = float(0.36)
    .sub(smoothstep(float(0.0), float(12.0), positionLocal.y).mul(0.33))
    .mul(sin(positionWorld.y.mul(36.0).add(time.mul(2.1)).add(positionWorld.x)).mul(0.34).add(0.66))
    .mul(shoreFade);

  // Gliding ferries & subtle water wakes
  const ferryData = attribute<"vec4">("ferryData", "vec4");
  const ferryTravel = mod(ferryData.x.add(time.mul(ferryData.z).mul(ferryData.w)).add(52.0), 104.0).sub(52.0);
  const ferryBob = sin(time.mul(1.9).add(ferryData.y)).mul(0.04);
  const ferryPosNode = vec3(
    positionLocal.x.add(ferryTravel),
    positionLocal.y.add(ferryBob),
    positionLocal.z.add(ferryData.y),
  );

  const ferryMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  ferryMat.positionNode = ferryPosNode;
  ferryMat.colorNode = varying(shadeBridgeColor(positionWorld, false));
  ferryMat.opacityNode = float(1.0).sub(smoothstep(float(56.5), float(61.0), length(positionWorld.xz)));

  const wakeAlpha = attribute<"float">("wakeAlpha", "float");
  const wakeMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  wakeMat.positionNode = vec3(
    positionLocal.x.add(ferryTravel),
    positionLocal.y,
    positionLocal.z.add(ferryData.y),
  );
  const wakeCol = mix(
    mix(vec3(0.82, 0.90, 0.96), vec3(0.96, 0.76, 0.56), gold),
    vec3(0.32, 0.52, 0.70),
    night,
  );
  wakeMat.colorNode = wakeCol;
  const wakeShimmer = sin(positionLocal.x.mul(3.5).sub(time.mul(3.2))).mul(0.18).add(0.82);
  wakeMat.opacityNode = wakeAlpha
    .mul(wakeShimmer)
    .mul(float(1.0).sub(smoothstep(float(56.0), float(60.5), length(positionWorld.xz))))
    .mul(mix(float(0.58), float(0.34), night));

  // Bobbing channel buoys with pulsing marine navigation LEDs
  const buoyMat = new MeshBasicNodeMaterial();
  const buoyBob = sin(time.mul(2.3).add(positionLocal.x.mul(0.7))).mul(0.055);
  buoyMat.positionNode = vec3(positionLocal.x, positionLocal.y.add(buoyBob), positionLocal.z);
  const bp = sin(time.mul(2.8).add(positionLocal.x)).mul(0.5).add(0.5);
  const bp2 = bp.mul(bp);
  const buoyPulse = bp2.mul(bp2).mul(0.85).add(0.15);
  const buoyGlow = surface.a.mul(power).mul(buoyPulse);
  buoyMat.colorNode = varying(surface.rgb.mul(lighting.add(buoyGlow)));

  const bodyMesh = new Mesh(body, material);
  const tailMesh = new Mesh(tail, tailMat);
  tailMesh.renderOrder = -2;
  const trafficMesh = new Mesh(cars, traffic);
  trafficMesh.frustumCulled = false;
  const reflectionMesh = new Mesh(reflectionGeo, mirror);
  // Desktop traces the span against the animated water normal. The phone
  // path retains its cheaper reflected mesh without doubling the desktop deck.
  reflectionMesh.visible = !liveSea;
  reflectionMesh.scale.y = -1;
  reflectionMesh.renderOrder = -10;
  const ferryMesh = new Mesh(ferries, ferryMat);
  ferryMesh.frustumCulled = false;
  const wakeMesh = new Mesh(wakes, wakeMat);
  wakeMesh.frustumCulled = false;
  wakeMesh.renderOrder = -6;
  const buoyMesh = new Mesh(buoys, buoyMat);

  root.matrixAutoUpdate = false;
  root.updateMatrix();
  for (const m of [bodyMesh, tailMesh, trafficMesh, reflectionMesh, ferryMesh, wakeMesh, buoyMesh]) {
    m.matrixAutoUpdate = false;
    m.updateMatrix();
  }
  root.add(bodyMesh, tailMesh, trafficMesh, reflectionMesh, ferryMesh, wakeMesh, buoyMesh);

  return {
    dispose() {
      parent.remove(root);
      body.dispose();
      tail.dispose();
      reflectionGeo.dispose();
      cars.dispose();
      ferries.dispose();
      wakes.dispose();
      buoys.dispose();
      material.dispose();
      tailMat.dispose();
      traffic.dispose();
      mirror.dispose();
      ferryMat.dispose();
      wakeMat.dispose();
      buoyMat.dispose();
    },
  };
}
