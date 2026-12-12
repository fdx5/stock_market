import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { leg, routeY, routeZ, speed, wrap, type Land } from "./route";

export type Uniforms = Record<string, T.IUniform>;
const tau = Math.PI * 2;

// Build each outcrop just once. Its rock, inlays, towers, foliage and water
// share a draw call. The per-vertex surface ID selects the material in GLSL.
function outcrop(kind: Land) {
  const bits: T.BufferGeometry[] = [];
  let seed = kind.charCodeAt(0) * 12345 + kind.length;
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  function part(
    raw: T.BufferGeometry,
    id: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    roll = 0,
  ) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    g.deleteAttribute("uv");
    g.scale(w, h, d);
    g.rotateZ(roll);
    g.translate(x, y, z);
    g.setAttribute("surface", new T.BufferAttribute(new Float32Array(g.attributes.position.count).fill(id), 1));
    bits.push(g);
  }
  function pillar(x: number, y: number, z: number, r: number, h: number, id: number, taper = 1, roll = 0) {
    part(new T.CylinderGeometry(taper, 1, 1, r > 0.3 ? 18 : 8), id, x, y + h / 2, z, r, h, r, roll);
  }
  // Smooth shelves of eroded limestone. Vary both horizontal contour
  // and bed height, keeping each rim welded around its full revolution.
  function terrace(x: number, y: number, z: number, r: number, h: number, id: number, k: number) {
    const profile = [
      [0.01, -1],
      [0.49, -0.91],
      [0.69, -0.66],
      [0.71, -0.52],
      [0.83, -0.47],
      [0.88, -0.28],
      [0.85, -0.21],
      [1, -0.15],
      [1, -0.065],
      [0.92, 0],
      [0.56, 0.021],
      [0.01, 0.022],
    ];
    const g = new T.LatheGeometry(
      profile.map(([radius, height]) => new T.Vector2(radius, height)),
      80,
    );
    const pos = g.attributes.position;
    for (let j = 0; j < pos.count; j++) {
      const X = pos.getX(j),
        Y = pos.getY(j),
        Z = pos.getZ(j);
      const a = Math.atan2(Z, X);
      const d =
        1 +
        0.09 * Math.sin(3 * a + k) +
        0.053 * Math.sin(7 * a + 3 * Y) +
        0.049 * Math.cos(13 * a + 2 * k + Y) +
        0.022 * Math.sin(29 * a + Y * 4);
      pos.setXYZ(j, X * d, Y + 0.053 * Math.sin(5 * a + k + Y) * Math.hypot(X, Z) + 0.03 * Math.sin(11 * a) * X, Z * d);
    }
    g.computeVertexNormals();
    const depth = 0.64 + 0.2 * rand();
    part(g, id, x, y, z, r, h, r * depth);
    // Hanging rock fins below the ledges.
    for (let i = 0; i < Math.ceil(r * 4); i++) {
      const a = i * 2.4 + k,
        w = 0.062 + rand() * 0.12,
        length = 0.34 + rand() * 0.79;
      const tooth = new T.CylinderGeometry(1, 0.04, 1, 5, 1, false).toNonIndexed();
      tooth.computeVertexNormals();
      part(
        tooth,
        id,
        x + r * 0.59 * Math.cos(a),
        y - h * (0.31 + length * 0.5),
        z + depth * r * 0.59 * Math.sin(a),
        w * r,
        h * length,
        w * r,
        0.19 * Math.sin(a),
      );
    }
  }
  function orb(x: number, y: number, z: number, w: number, h: number, id: number, detail = 12) {
    part(new T.SphereGeometry(1, detail, Math.max(5, detail / 2)), id, x, y, z, w, h, w);
  }
  function rim(r: number, h: number, tube = 0.034, id = 2) {
    part(new T.TorusGeometry(r, tube, 5, 48).rotateX(Math.PI / 2), id, 0, h, 0, 1, 1, 1);
  }
  function grove(x: number, y: number, z: number, size: number, petal: number) {
    pillar(x, y, z, 0.135 * size, size * 1.56, 13, 0.46);
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4,
        r = size * (i ? 0.64 : 0.06),
        dx = r * Math.cos(a),
        dz = r * Math.sin(a);
      const top = y + size * (i ? 1.31 + rand() * 0.55 : 2.02);
      const dir = new T.Vector3(dx, top - y - 0.54 * size, dz);
      const branch = new T.CylinderGeometry(0.043 * size, 0.074 * size, dir.length(), 5);
      branch.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize()));
      part(branch, 13, x + dx * 0.5, (top + y + 0.54 * size) / 2, z + dz * 0.5, 1, 1, 1);
      const bush = new T.IcosahedronGeometry(1, 2),
        p = bush.attributes.position;
      for (let j = 0; j < p.count; j++) {
        const w = 1 + 0.16 * Math.sin(p.getX(j) * 29 + 4 * a) * Math.cos(p.getY(j) * 15 + p.getZ(j) * 8);
        p.setXYZ(j, p.getX(j) * w, p.getY(j) * w, p.getZ(j) * w);
      }

      for (let j = 0; j < 9; j++) {
        const az = j * 2.4 + a,
          r = 0.54 * size;
        const bloom = new T.IcosahedronGeometry(1, 1);
        part(
          bloom,
          petal,
          x + dx + r * Math.sin(az),
          top + size * (rand() - 0.57) * 0.54,
          z + dz + r * Math.cos(az),
          size * 0.27,
          size * (0.12 + 0.19 * rand()),
          size * 0.26,
          0.34 * Math.sin(az),
        );
      }
      part(bush, petal, x + dx, top, z + dz, size * (0.52 + 0.23 * rand()), size * (0.37 + 0.12 * rand()), size * 0.57);
    }
  }
  function cascade(x: number, y: number, z: number, width: number) {
    for (let i = -2; i <= 2; i++) {
      const fall = 8 + rand() * 6;
      const stream = new T.CylinderGeometry(0.15, 0.1, 1, 10, 26);
      const p = stream.attributes.position;
      for (let j = 0; j < p.count; j++) {
        const u = 0.5 - p.getY(j);
        p.setZ(j, p.getZ(j) + Math.sign(z) * (0.79 * Math.sin(Math.sqrt(u) * 1.64) + 0.3 * u));
        p.setX(j, p.getX(j) * (1 + 1.2 * u) + 0.065 * Math.sin(u * 13 + i) + i * 0.12 * u);
      }
      stream.computeVertexNormals();
      part(stream, 10, x + i * width * 0.215, y - fall * 0.5 - 0.105, z, width, fall, 1);
      orb(x + i * width * 0.215, y - 0.028, z, 0.22, 0.082, 12);
    }
  }
  // High silhouettes read across the valley, smaller ribs and pendants
  // become visible during a close fly-by. All parts use the island batch.
  function needle(x: number, z: number, r: number, h: number) {
    const crown = 0.36 + h;
    pillar(x, 0.36, z, r, h, 1, 0.88);
    for (const level of [0.12, 0.73, 1]) {
      pillar(x, 0.35 + h * level, z, r * 1.1, 0.12, 2);
      pillar(x, 0.21 + h * level, z, r * 1.04, 0.14, 9);
    }
    const roof = new T.LatheGeometry(
      [
        [1.19, 0],
        [1.03, 0.24],
        [0.72, 0.64],
        [0.43, 1.16],
        [0.18, 1.93],
        [0.01, 3.45],
      ].map(([a, b]) => new T.Vector2(a, b)),
      24,
    );
    part(roof, 3, x, crown, z, r, r, r);
    for (let j = 0; j < 8; j++) {
      const a = (j * tau) / 8,
        dx = Math.cos(a) * r,
        dz = Math.sin(a) * r;
      pillar(x + dx * 0.95, 0.33, z + dz * 0.95, 0.082 * r, h, 9, 0.68);
      pillar(x + dx * 0.95, crown - 0.12, z + dz * 0.95, 0.124 * r, 0.96 * r, 2, 0.04);
      if (r > 0.56)
        bow(
          [
            v(x + dx * 1.19, crown, z + dz * 1.19),
            v(x + dx * 0.69, crown + r * 0.75, z + dz * 0.69),
            v(x + dx * 0.17, crown + r * 2, z + dz * 0.17),
          ],
          0.021,
          2,
        );
    }
    pillar(x, crown + 2.8 * r, z, r * 0.074, r * 1.33, 2, 0.08);
    orb(x, crown + 3.88 * r, z, 0.114 * r, 0.18 * r, 14, 8);
  }
  function pagoda() {
    for (let j = 0; j < 5; j++) {
      const y = 0.43 + j * 1.09,
        r = 2.05 - j * 0.23;
      pillar(0, y, 0, r * 0.58, 1.07, 1);
      pillar(0, y, 0, r * 0.82, 0.14, 13);
      const roof = new T.LatheGeometry(
        [
          [0.98, -0.11],
          [1, 0],
          [0.78, 0.03],
          [0.43, 0.33],
          [0.16, 0.66],
          [0, 0.74],
        ].map(([x, h]) => new T.Vector2(x * r, h)),
        48,
      );
      const pos = roof.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        const x = pos.getX(k),
          z = pos.getZ(k);
        pos.setY(k, pos.getY(k) + 0.26 * Math.pow(Math.hypot(x, z) / r, 3) * Math.cos(6 * Math.atan2(z, x)));
      }
      roof.computeVertexNormals();
      part(roof, 18, 0, y + 0.88, 0, 1, 1, 1);
      for (let k = 0; k < 6; k++) {
        const a = (k * tau) / 6,
          x = r * Math.cos(a),
          z = r * Math.sin(a);
        pillar(x * 0.67, y, z * 0.67, 0.072, 0.94, 13);
        pillar(x, y + 0.66, z, 0.018, 0.49, 2);
        orb(x, y + 0.61, z, 0.113, 0.167, 17, 8);
        bow([v(0, y + 1.61), v(x * 0.63, y + 1.13, z * 0.63), v(x, y + 1.15, z)], 0.03, 2);
      }
    }
    pillar(0, 6.18, 0, 0.128, 1.61, 2, 0.06);
    for (let j = 0; j < 5; j++) orb(0, 6.45 + j * 0.21, 0, 0.21 - j * 0.027, 0.088, 14, 8);
  }
  function reef(x: number, z: number, r: number, angle: number, id: number) {
    // A branching sea fan in a tilted growth plane. Smaller branches
    // lean toward the light instead of inheriting the trunk's angle.
    function fork(start: T.Vector3, slope: number, length: number, depth: number) {
      const dx = Math.sin(slope) * length;
      const dir = v(
        dx * Math.cos(angle),
        length * Math.cos(slope),
        dx * Math.sin(angle) + (rand() - 0.5) * length * 0.46,
      );
      const end = start.clone().add(dir);
      const mid = start.clone().lerp(end, 0.5);
      const rod = new T.CylinderGeometry(0.076, 0.129, 1, 6, 1, true).scale(length, dir.length() * 1.13, length);
      rod.applyQuaternion(new T.Quaternion().setFromUnitVectors(v(0, 1), dir.normalize()));
      part(rod, id, mid.x, mid.y, mid.z, 1, 1, 1);
      if (depth === 0) orb(end.x, end.y, end.z, 0.069, 0.089, rand() < 0.29 ? 14 : id, 6);
      else
        for (const sign of [-1, 1])
          fork(end, slope * 0.74 + sign * (0.35 + rand() * 0.54), length * (0.65 + rand() * 0.27), depth - 1);
    }
    fork(v(x, 0.25, z), 0.32 * Math.cos(angle), r, 4);
  }
  function prism(x: number, y: number, z: number, h: number, r: number, lean: number, a: number) {
    const g = new T.LatheGeometry(
      [
        [0.01, 0],
        [0.83, 0.02],
        [1, 0.34],
        [0.91, 0.79],
        [0.47, 0.93],
        [0, 1],
      ].map(([w, b]) => new T.Vector2(w * r, b * h)),
      6,
    ).toNonIndexed();
    g.computeVertexNormals();
    g.rotateZ(lean).rotateY(a);
    part(g, 19, x, y, z, 1, 1, 1);
  }
  const ice = kind === "berg" || kind === "glacier",
    lava = kind === "lava";
  // Individual landmarks, spaced along the route. Local axes let one
  // lathed column, a curving rib and a gilded edge form very different silhouettes.
  function bow(path: T.Vector3[], r: number, surface: number) {
    part(new T.TubeGeometry(new T.CatmullRomCurve3(path), 24, r, 6), surface, 0, 0, 0, 1, 1, 1);
  }
  const v = (x: number, y: number, z = 0) => new T.Vector3(x, y, z);
  function disk(x: number, y: number, z: number, r: number, thick: number, surface: number) {
    part(new T.TorusGeometry(r, thick, 6, 48), surface, x, y, z, 1, 1, 1);
  }
  if (kind === "aqueduct") {
    for (let i = -2; i <= 2; i++) {
      const x = i * 2.28,
        h = 2.2 + 0.16 * i;
      pillar(x, -h, 0, 0.28, h + 1.8, 9, 0.74);
      pillar(x, 1.56, 0, 0.34, 0.34, 2);
      if (i < 2) {
        for (const z of [-0.23, 0.23])
          part(new T.TorusGeometry(1.14, 0.16, 6, 26, Math.PI), 9, x + 1.14, 1.75, z, 1, 1, 1);
      }
      if (i % 2 === 0) terrace(x, -h + 0.16, 0, 1.45, 1.3, 0, i);
    }
    part(new T.BoxGeometry(), 9, 0, 2.99, 0, 9.88, 0.33, 1.1);
    for (const z of [-0.5, 0.5]) part(new T.BoxGeometry(), 2, 0, 3.2, z, 9.88, 0.115, 0.11);
    part(new T.BoxGeometry(), 12, 0, 3.19, 0, 9.77, 0.12, 0.86);
    cascade(4.6, 3.22, 0.35, 0.92);
  } else if (kind === "schooner") {
    for (let j = 0; j < 4; j++) {
      const y = 0.36 + j * 0.28;
      bow(
        [v(-3.58, y + 0.83), v(-2.12, y + 0.15), v(0, y), v(2.06, y + 0.12), v(3.77, y + 1.04)],
        j === 3 ? 0.063 : 0.29,
        j % 2 ? 2 : 13,
      );
    }
    const hull = new T.SphereGeometry(1, 32, 16);
    const hpos = hull.attributes.position;
    for (let i = 0; i < hpos.count; i++) {
      const x = hpos.getX(i),
        y = hpos.getY(i);
      hpos.setY(i, y + 0.99 * x * x);
    }
    hull.computeVertexNormals();
    part(hull, 13, 0, 0.68, 0, 3.51, 0.76, 0.88);
    for (const side of [-1, 1]) {
      bow(
        [v(-3.53, 1.91), v(-1.9, 1.5, 0.66 * side), v(0, 1.4, 0.86 * side), v(1.9, 1.5, 0.66 * side), v(3.54, 1.91)],
        0.053,
        2,
      );
      bow([v(-3.56, 1.97), v(-1.98, 4.88), v(0, 6.08), v(1.98, 4.88), v(3.68, 2.07)], 0.016, 2);
      for (let i = -5; i <= 5; i++)
        orb(i * 0.48, 0.89 + i * i * 0.026, side * 0.83 * Math.sqrt(1 - i * i * 0.019), 0.082, 0.106, 14);
    }
    for (let j = -1; j <= 1; j++) {
      const h = j === 0 ? 4.87 : 3.59,
        x = j * 1.98;
      pillar(x, 1.23, 0, 0.061, h, 2);
      for (let k = 0; k < 2; k++) {
        const g = new T.PlaneGeometry(1, 1, 10, 8),
          p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const a = p.getX(i),
            b = p.getY(i);
          p.setXYZ(i, a * (1.82 - 0.39 * b), b * h * 0.38 + 0.54 * a * a, 0.43 * Math.cos(b * Math.PI) + a * 0.38);
        }
        g.computeVertexNormals();
        part(g, 16, x, 1.7 + h * (0.21 + 0.4 * k), 0, 1, 1, 1);
        part(g.clone().rotateY(Math.PI), 16, x, 1.7 + h * (0.21 + 0.4 * k), 0, 1, 1, 1);
      }
      orb(x, 1.3 + h, 0, 0.13, 0.14, 14);
    }
  } else if (kind === "crescent") {
    const outline = new T.Shape();
    outline.moveTo(1.62, 2.49);
    outline.bezierCurveTo(-4.85, 3.61, -4.78, -3.71, 1.71, -2.45);
    outline.bezierCurveTo(-1.5, -1.51, -1.33, 1.49, 1.62, 2.49);
    part(
      new T.ExtrudeGeometry(outline, { depth: 0.29, bevelSize: 0.082, bevelThickness: 0.09, bevelSegments: 3 }),
      2,
      0,
      0,
      0,
      1,
      1,
      1,
      0.36,
    );
    orb(0.84, 0.35, 0, 0.62, 0.62, 14, 24);
    for (let i = 0; i < 4; i++) disk(0.66, 0.33, 0, 0.9 + i * 0.23, 0.018, 2);
  } else if (kind === "harp") {
    bow([v(-2.41, 3.51), v(-2.03, 0.48), v(-0.82, -1.29), v(1.2, -1.23), v(2.84, 3.21)], 0.21, 2);
    bow([v(-2.41, 3.51), v(-0.61, 2.45), v(1.63, 2.16), v(2.84, 3.21)], 0.115, 9);
    for (let i = -6; i <= 6; i++) {
      const x = i * 0.3,
        dy = x * x * 0.36;
      pillar(x, -1.36 + dy, 0, 0.014, 3.55 - 0.14 * x + 0.12 * dy, 14);
      orb(x, -0.87 + dy + 0.14 * Math.cos(i), 0, 0.076, 0.077, 2);
    }
    terrace(0, -1.48, 0, 2.14, 1.79, 0, 1.42);
  } else if (kind === "helix") {
    for (let j = 0; j < 2; j++) {
      const path = [];
      for (let i = 0; i < 41; i++) {
        const a = i * 0.31 + j * Math.PI;
        const x = Math.cos(a) * 1.87,
          z = Math.sin(a) * 1.87,
          y = i * 0.201 - 3.62;
        path.push(v(x, y, z));
        if (i % 4 === 0) orb(x, y, z, 0.28, 0.28, 14);
      }
      bow(path, 0.124, j ? 2 : 15);
    }
    orb(0, 0.39, 0, 0.72, 1.82, 12);
  } else if (kind === "orrery" || kind === "sunwheel") {
    const isSun = kind === "sunwheel";
    orb(0, 0, 0, isSun ? 1.87 : 1.08, isSun ? 1.87 : 1.08, isSun ? 20 : 8, 48);
    for (let j = 0; j < 5; j++) {
      const r = 2.11 + 0.26 * j;
      part(
        new T.TorusGeometry(r, j % 2 ? 0.065 : 0.024, 6, 64).rotateY(isSun ? 0.07 * j : 1.84 * j),
        j === 1 ? 14 : 2,
        0,
        0,
        0,
        1,
        1,
        1,
        j * 0.32,
      );
    }
    for (let j = 0; j < (isSun ? 32 : 7); j++) {
      const a = j * 2.4;
      orb(3.4 * Math.cos(a), 3.4 * Math.sin(a), 0, isSun ? 0.11 : 0.27, isSun ? 0.11 : 0.27, j % 2 ? 2 : 14);
    }
  } else if (kind === "amphitheatre") {
    terrace(0, 0, 0, 4.52, 2.35, 0, 3);
    for (let j = 0; j < 6; j++) {
      const r = 1.42 + j * 0.37;
      part(new T.TorusGeometry(r, 0.256, 7, 48, 4.3).rotateX(-Math.PI / 2), j === 5 ? 2 : 9, 0, j * 0.25, 0, 1, 1, 1);
    }
    for (let i = 0; i < 12; i++) {
      const a = i * 0.38;
      pillar(3.37 * Math.cos(a), 1.12, -3.37 * Math.sin(a), 0.116, 1.86, 9);
      orb(3.37 * Math.cos(a), 3.02, -3.37 * Math.sin(a), 0.19, 0.16, 14);
    }
    orb(0, 1.29, 0, 0.74, 0.74, 12);
  } else if (kind === "lanterns") {
    for (let j = 0; j < 6; j++) {
      const a = j * 2.4,
        x = Math.cos(a) * 2,
        z = Math.sin(a) * 2,
        y = j * 1.18 - 2.4;
      orb(x, y, z, 0.86, 1.04, 17, 18);
      for (let i = -1; i <= 1; i++) pillar(x, y + i * 0.83, z, i ? 0.56 : 0.88, 0.101, 2);
      pillar(x, y - 1.77, z, 0.032, 0.76, 2);
      orb(x, y - 1.81, z, 0.13, 0.18, 14);
    }
  } else if (kind === "clock") {
    disk(0, 0.36, 0, 3.2, 0.2, 2);
    disk(0, 0.36, 0, 2.77, 0.042, 14);
    for (let j = 0; j < 60; j++) {
      const a = (j * tau) / 60;
      part(
        new T.BoxGeometry(),
        j % 5 ? 2 : 14,
        2.94 * Math.sin(a),
        0.36 + 2.94 * Math.cos(a),
        0,
        j % 5 ? 0.036 : 0.085,
        j % 5 ? 0.15 : 0.34,
        0.07,
        -a,
      );
    }
    for (let j = 0; j < 4; j++) disk(0, 0.36, 0, 0.48 + 0.19 * j, 0.026, j % 2 ? 2 : 14);
    for (let j = 0; j < 12; j++) {
      const a = (j * tau) / 12;
      orb(2.48 * Math.cos(a), 0.36 + 2.48 * Math.sin(a), 0, 0.118, 0.126, 14);
    }
    for (const a of [-1.1, 0.56])
      part(
        new T.CylinderGeometry(0.034, 0.11, 2.13, 9),
        a < 0 ? 22 : 23,
        -1.06 * Math.sin(a),
        0.36 + 1.06 * Math.cos(a),
        0,
        1,
        1,
        1,
        a,
      );
    orb(0, 0.36, 0, 0.36, 0.36, 14);
    for (let j = 0; j < 3; j++) disk(-1.76 + j * 1.68, -3.08 - 0.54 * (j % 2), 0, 0.88, 0.084, 2);
  } else if (kind === "shell") {
    // A continuous logarithmic shell with a flared, ribbed lip and
    // a recessed mouth. The last section curls inward to close the rim.
    const shell = new T.CylinderGeometry(1, 1, 1, 32, 192, true);
    const positions = shell.attributes.position;
    for (let j = 0; j < positions.count; j++) {
      const t = 0.5 - positions.getY(j);
      const u = t < 0.92 ? t / 0.92 : 1 - (t - 0.92) * 0.51;
      const a = u * tau * 1.94;
      const r = 0.135 * Math.exp(3.04 * u);
      const mouth = T.MathUtils.smoothstep(u, 0.87, 1);
      const radius =
        r * (0.73 + 0.27 * mouth + 0.032 * Math.sin(54 * tau * u)) * (1 - T.MathUtils.smoothstep(t, 0.92, 1));
      const d = r + radius * positions.getX(j);
      positions.setXYZ(j, d * Math.cos(a), d * Math.sin(a), -radius * positions.getZ(j) * 1.23);
    }
    shell.computeVertexNormals();
    part(shell, 21, 0, 0, 0, 1, 1, 1);
    orb(2.88, -0.45, 0, 0.69, 0.69, 14, 28);
  } else if (kind === "moon") {
    orb(0, 0, 0, 2.28, 2.28, 8, 40);
    for (let j = 0; j < 3; j++)
      part(
        new T.TorusGeometry(2.91 + j * 0.32, j === 1 ? 0.105 : 0.025, 6, 64).rotateX(1.24),
        j === 1 ? 14 : 2,
        0,
        0,
        0,
        1,
        1,
        1,
        0.47,
      );
    orb(-2.85, 1.7, 1, 0.49, 0.49, 9);
  } else if (kind === "lotus") {
    for (let i = 0; i < 15; i++) {
      const a = i * 2.4,
        r = i < 9 ? 1.04 : 0.66;
      const petal = new T.SphereGeometry(1, 9, 6)
        .scale(0.46, 1.08, 0.21)
        .rotateX(i < 9 ? 1.04 : 0.51)
        .rotateY(a);
      part(petal, i < 9 ? 15 : 6, r * Math.sin(a), i < 9 ? 0 : 0.33, r * Math.cos(a), 1, 1, 1);
    }
    orb(0, 0.71, 0, 0.38, 0.53, 14);
    rim(1.8, -0.59, 0.026);
  } else {
    const base = ice ? 4 : lava ? 7 : 0;
    const wide = kind === "cascade" || kind === "grove";
    terrace(0, 0.38, 0, wide ? 4.6 : 3.55, wide ? 3.24 : 4.3, base, rand() * 6);
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094 + rand(),
        r = wide ? 3.6 : 2.71;
      const x = Math.cos(a) * r,
        z = Math.sin(a) * r * 0.89,
        y = -0.29 - i * 0.68;
      terrace(x, y, z, 1.37 + rand(), 1.3 + rand(), base, a * 2);
      if (!ice && !lava) grove(x, y, z, 0.32 + rand() * 0.36, i % 2 ? 11 : 6);
    }
    if (kind === "spire") {
      needle(0, 0, 1.02, 5.77);
      for (let i = 0; i < 9; i++) {
        const a = (tau * i) / 9,
          x = Math.cos(a) * 2.29,
          z = Math.sin(a) * 1.72;
        const h = 1.61 + rand() * 2.86;
        needle(x, z, 0.38 + rand() * 0.19, h);
        bow([v(x, h * 0.8, z), v(x * 0.78, h + 1, z * 0.78), v(x * 0.32, 5, z * 0.32)], 0.078, 9);
      }
      for (const side of [-1, 1]) {
        const x = side * 4.82;
        terrace(x, 0.34, 0.3, 1.18, 3.02, 0, side);
        needle(x, 0.3, 0.43, 2.14);
        part(new T.BoxGeometry(), 9, side * 3.58, 0.65, 0.3, 2.94, 0.23, 0.74);
        part(new T.TorusGeometry(1.29, 0.12, 8, 32, Math.PI), 2, side * 3.47, -0.68, 0.3, 1, 1, 1);
        cascade(side * 1.45, 0.41, 1.95, 0.6);
      }
      rim(1.48, 6.12, 0.032, 14);
      rim(1.86, 5.84, 0.022);
    }
    if (kind === "pagoda") {
      pagoda();
      for (const s of [-1, 1]) grove(s * 2.13, 0.36, 0.83, 1.19, 6);
      cascade(-0.67, 0.38, 2.16, 0.92);
    }
    if (kind === "sunTemple") {
      for (let j = 0; j < 6; j++) {
        const r = 2.74 - j * 0.32,
          y = 0.39 + j * 0.49;
        part(new T.BoxGeometry(), 9, 0, y + 0.24, 0, r * 2, 0.5, r * 1.54);
        part(new T.BoxGeometry(), 2, 0, y + 0.48, 0, r * 2 + 0.11, 0.069, r * 1.57);
      }
      for (let j = 0; j < 16; j++) part(new T.BoxGeometry(), 9, 0, 0.35 + j * 0.18, 2.68 - j * 0.118, 1.23, 0.19, 0.41);
      for (let i = -2; i <= 2; i++) pillar(i * 0.53, 3.31, 0, 0.104, 1.26, 2);
      disk(0, 5.38, 0, 1.33, 0.098, 2);
      orb(0, 5.38, 0, 1.01, 1.01, 20, 32);
      for (let i = 0; i < 36; i++) {
        const a = (i * tau) / 36;
        part(
          new T.ConeGeometry(0.119, i % 3 ? 0.66 : 1.21, 5),
          i % 3 ? 2 : 14,
          -1.59 * Math.sin(a),
          5.38 + 1.59 * Math.cos(a),
          0,
          1,
          1,
          1,
          a,
        );
      }
    }
    if (kind === "glacier") {
      for (let j = 0; j < 31; j++) {
        const a = j * 2.4,
          r = 2.81 * Math.sqrt(j / 31);
        prism(
          r * Math.cos(a),
          0.16,
          r * Math.sin(a) * 0.74,
          2.14 + rand() * 2.87 + 2.82 * (1 - r / 3),
          0.34 + 0.39 * rand(),
          -0.19 * r,
          -a,
        );
      }
      for (let j = 0; j < 16; j++) {
        const a = (j * tau) / 16;
        prism(2.76 * Math.cos(a), -0.24, 1.74 * Math.sin(a), 1.27 + rand() * 2.36, 0.33, Math.PI, -a);
      }
      cascade(-1.05, 0.49, 2.09, 1.04);
    }
    if (kind === "observatory") {
      for (let j = 0; j < 4; j++) pillar(0, 0.39 + 0.31 * j, 0, 2.67 - j * 0.29, 0.34, j % 2 ? 9 : 2);
      for (let j = 0; j < 8; j++) {
        const a = (j * tau) / 8;
        pillar(1.61 * Math.cos(a), 1.61, 1.61 * Math.sin(a), 0.13, 1.52, 9);
      }
      rim(1.61, 3.12, 0.18, 2);
      for (let j = 0; j < 5; j++) {
        const a = j * 1.31;
        part(
          new T.TorusGeometry(2.18 + j * 0.16, j % 2 ? 0.035 : 0.083, 8, 88).rotateY(a).rotateX(a * 0.56),
          j % 2 ? 14 : 2,
          0,
          5.22,
          0,
          1,
          1,
          1,
        );
        orb(2.37 * Math.cos(a), 5.22 + 0.66 * Math.sin(a), -2.37 * Math.sin(a), 0.27, 0.27, 8, 16);
      }
      orb(0, 5.22, 0, 1.46, 1.46, 8, 44);
    }
    if (kind === "grove" || kind === "cascade" || kind === "garden") {
      const bloom = kind === "garden";
      const count = bloom ? 5 : 8;
      for (let i = 0; i < count; i++) {
        const a = (i * tau) / count;
        grove(Math.cos(a) * 2.43, 0.28, 1.56 * Math.sin(a) - 0.48, (bloom ? 1.1 : 0.5) + 0.48 * rand(), bloom ? 6 : 11);
      }
      if (bloom) grove(0, 0.34, 0, 2.32, 6);
      else {
        orb(0, 0.43, 0.31, 1.81, 0.095, 12, 28);
        rim(1.82, 0.48, 0.035, 14);
        cascade(0.19, 0.51, 2.42, 1.5);
        cascade(-0.78, 0.52, -2.55, 0.82);
      }
      if (kind === "cascade") {
        for (let j = 0; j < 3; j++) {
          const g = new T.TorusGeometry(3.4 + j * 0.26, j === 1 ? 0.087 : 0.025, 6, 60, Math.PI);
          part(g, j === 1 ? 2 : 14, 0, 0.32, -0.7, 1, 1, 1);
        }
        orb(0, 2.39, -0.7, 0.56, 0.56, 14);
      }
    }
    if (kind === "arch" || kind === "ruin") {
      for (let i = 0; i < 8; i++) {
        const a = (i * tau) / 8,
          x = 1.95 * Math.cos(a),
          z = 1.95 * Math.sin(a),
          h = kind === "arch" ? 2.94 : 1 + rand() * 2.3;
        pillar(x, 0.33, z, 0.21, h, 9, 0.87);
        for (const dy of [0, 0.16, h - 0.12]) pillar(x, 0.34 + dy, z, 0.291, 0.112, 2);
      }
      if (kind === "arch") {
        rim(1.95, 3.34, 0.29, 9);
        rim(2.18, 3.43, 0.056);
        for (let j = 0; j < 4; j++)
          part(new T.TorusGeometry(2, 0.052, 5, 32, Math.PI).rotateY((j * Math.PI) / 4), 2, 0, 3.41, 0, 1, 1, 1);
        orb(0, 3.39, 0, 0.72, 0.72, 14);
      } else grove(1.26, 0.38, -0.39, 1.32, 11);
    }
    if (kind === "berg" || lava) {
      for (let j = 0; j < 4; j++) {
        const r = 2.65 - j * 0.57;
        terrace(j * 0.16, 0.59 + j * 0.65, 0.26, r, 1.05, base, 2 * j);
        if (lava) rim(r * 0.78, 0.63 + j * 0.65, 0.043, 14);
      }
      if (ice) cascade(0.28, 0.46, -2.29, 0.68);
      else orb(0.48, 2.61, 0.32, 1.04, 0.11, 14);
    }
    if (kind === "crystal") {
      for (let i = 0; i < 8; i++) {
        const a = (i * tau) / 8;
        prism(1.62 * Math.cos(a), 0.27, -1.62 * Math.sin(a), 2.43 + rand() * 1.98, 0.48, -0.51, a);
        prism(2.31 * Math.cos(a), 0.23, -2.31 * Math.sin(a), 1.19 + rand(), 0.29, -0.78, a);
      }
      orb(0, 2.24, 0, 0.86, 0.86, 20, 32);
      rim(2.45, 1.44);
    }
    if (kind === "coral") {
      for (let j = 0; j < 7; j++) {
        const a = (j * tau) / 7,
          r = 1.4 + rand();
        reef(Math.cos(a) * r, Math.sin(a) * r * 0.68, 0.62 + rand() * 0.79, a * 0.39, j % 2 ? 5 : 15);
      }
    }
  }
  const geometry = mergeGeometries(bits);
  bits.forEach((g) => g.dispose());
  return geometry;
}

const vs = `
 uniform float t;
 attribute float surface;
 varying float mat;
 varying vec3 p,n,wp;
 varying vec3 localN;
 void main(){
   localN=normal;
   p=position;mat=surface;
   vec3 oriented=normal;
   if(mat>21.5){
     float a=t*(mat<22.5?-.10472:-.008727);
     mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
     p.xy=turn*(p.xy-vec2(0.,.36))+vec2(0.,.36);
     oriented.xy=turn*oriented.xy;
   }
   vec4 world=instanceMatrix*vec4(p,1.);
   n=normalize(mat3(instanceMatrix)*oriented);
   wp=world.xyz;
   gl_Position=projectionMatrix*viewMatrix*world;
 }`;
const fs = `
 varying float mat;
 varying vec3 p,n,wp;
 varying vec3 localN;
 uniform sampler2D stone,cliff,relief,clouds;
 uniform float t,range;
 uniform vec3 mist, sun, dye;
 void main(){
   vec3 eye=cameraPosition-wp;
   float dist=length(eye);
   vec3 N=normalize(n);
   vec3 stoneColor=vec3(0.);
   if(mat<.5||abs(mat-4.)<.5||abs(mat-7.)<.5||abs(mat-9.)<.5){
      // Triplanar normals in object space. Blend seams between cliff faces.
      vec3 w=pow(abs(normalize(localN)),vec3(4.));
      w/=max(.001,w.x+w.y+w.z);
      vec3 q=p*vec3(.26,.34,.26);
      stoneColor=texture2D(cliff,q.zy).rgb*w.x+texture2D(cliff,q.xz).rgb*w.y+texture2D(cliff,q.xy).rgb*w.z;
      vec2 a=texture2D(relief,q.zy).rg-.5;
      vec2 b=texture2D(relief,q.xz).rg-.5;
      vec2 c=texture2D(relief,q.xy).rg-.5;
      vec3 detail=vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c,0.)*w.z;
      N=normalize(N+detail*1.26);
   }
   float rim=pow(max(0.,1.-abs(dot(N,normalize(eye)))),3.);
   float lit=max(0.,dot(N,normalize(vec3(-.45,.83,.3))));
   vec2 uv=vec2(p.x+p.z*.76,p.y+p.z*.44)*.22;
   float tex=texture2D(stone,uv).r;
   vec3 c=vec3(.036,.052,.098)+mist*.25;
   if(mat<.5){
     float moss=smoothstep(.27,.92,N.y+.52*(stoneColor.g-.42));
     float layers=.5+.5*sin(22.*p.y+5.*stoneColor.g);
     c=(stoneColor*vec3(.55,.72,.88)+mist*.12)*(.46+.76*tex);
     c=mix(c,vec3(.032,.27,.19)*(.41+1.5*stoneColor.g),moss);
     c+=smoothstep(.81,.93,stoneColor.g)*sun*layers;
     c+=vec3(.14,.73,.78)*pow(layers,8.)*rim*.41;
   }
   else if(mat<1.5){
      vec2 grid=vec2((p.x+p.z*.83)*4.,p.y*2.7);
      vec2 win=fract(grid)-.5;
      float arch=max(abs(win.x)-.21,max(-win.y-.37,length(vec2(win.x,max(0.,win.y-.14)))-.21));
      float glow=1.-smoothstep(-.01,.045,arch);
      float lamp=.68+.31*sin(dot(floor(grid),vec2(19.19,38.73)));
      c=vec3(.062,.093,.165)+vec3(.18,.24,.32)*tex;
      c+=vec3(1.,.72,.34)*(glow*1.6+.11)*lamp;
   }else if(mat<2.5){
     float foil=.72+.22*sin(dot(N,normalize(eye))*18.+tex*3.)+.39*rim;
     c=vec3(1.,.67,.23)*foil+vec3(1.,.87,.43)*pow(lit,11.)+.24*sun;
   }
   else if(mat<3.5)c=mix(vec3(.027,.071,.19),vec3(.18,.73,.81),tex)+rim*sun*.4;
   else if(mat<4.5)c=mix(mist,vec3(.52,.94,1.),.47)*(.22+stoneColor.b+.4*tex)+rim*.48;
   else if(mat<5.5) c=mix(sun,vec3(1.,.22,.53),.46+.32*sin(3.*p.x))*tex+rim*sun;
   else if(mat<6.5) c=mix(vec3(.57,.056,.32),vec3(1.,.88,.91),smoothstep(.22,.78,tex))*(.6+texture2D(stone,uv*4.).r);
   else if(mat<7.5) c=vec3(.063,.04,.08)+vec3(1.,.25,.02)*(1.-smoothstep(.18,.48,tex))*(1.+.3*sin(4.*p.y+t));
   else if(mat<8.5){
     float turbulence=texture2D(stone,uv*.64+vec2(.014*t,0.)).r;
     float band=.5+.5*sin(13.*p.y+8.*turbulence+tex*4.);
     c=mix(.24*mist,vec3(.92,.67,.49),.15+.59*band)+.17*dye+rim*vec3(.14,.45,1.);
   }
   else if(mat<9.5)c=vec3(.97,.82,.68)*(.55*stoneColor+.81*tex);
   else if(mat<10.5){
      float ribbon=texture2D(stone,vec2((p.x+p.z*.23)*2.,p.y*.074+t*.44)).r;
      float threads=texture2D(cliff,vec2((p.x-p.z*.14)*3.4,p.y*.048+t*.32)).g;
      c=mix(vec3(.04,.27,.54),vec3(.61,.99,1.),.53*ribbon+.52*threads)+.16*sun;
      c+=vec3(.44,.86,1.)*pow(.5+.5*sin(87.*p.x+ribbon*3.+threads*4.),6.);
   }else if(mat<11.5)c=mix(vec3(.018,.123,.21),vec3(.21,.97,.59),smoothstep(.21,.83,tex))*(.49+.84*texture2D(stone,uv*4.).r);
   else if(mat<12.5)c=vec3(.05,.82,.98)*(.63+.47*sin(length(p.xz)*31.-t*3.));
   else if(mat<13.5)c=vec3(.33,.18,.12)*tex;
   else if(mat<14.5)c=mix(vec3(1.,.71,.23),sun,.31)*(1.21+.32*sin(t*2.+p.x));
   else if(mat<15.5)c=mix(vec3(.34,.11,.83),vec3(.12,.95,1.),tex)+.26*rim;
   else if(mat<16.5)c=mix(vec3(.61,.26,.15),vec3(1.,.96,.76),.18+tex)+.34*rim;
   else if(mat<17.5)c=vec3(1.,.16+.36*tex,.04)+vec3(.51,.41,.13)*lit;
   else if(mat<18.5)c=mix(vec3(.013,.035,.107),vec3(.076,.53,.54),tex)+rim*.23;
   else if(mat<19.5){
     float facet=.5+.5*sin(9.*dot(N,normalize(eye))+.58*p.y);
     c=mix(vec3(.089,.14,.46),vec3(.21,1.,.94),.17+.61*facet);
     c+=.48*pow(tex,3.)+rim*vec3(.48,.71,.95)+.24*sun*smoothstep(2.,5.,p.y);
   }else if(mat<20.5){
     float fire=texture2D(stone,uv*.68+vec2(.02*t,.023*t)).r;
     c=vec3(1.,.24,.042)+vec3(.44,.61,.34)*fire+rim*.47;
   }
   else if(mat<21.5){
     float spiral=atan(p.y,p.x)-4.*log(.01+length(p.xy));
     c=mix(vec3(.64,.26,.22),vec3(.97,.84,.68),.45+.39*cos(spiral*4.+tex));
     c+=vec3(.32,.64,.85)*rim+.22*tex;
   }else{
     c=vec3(1.,.75,.26)*(.67+.45*tex);
   }
   if(abs(mat-6.)<.5||abs(mat-11.)<.5){
     lit*=.56;
     vec2 leaf=vec2(p.x-p.z*.61,p.y+.37*p.z);
     float under=texture2D(cliff,leaf*.86).g;
     float floret=texture2D(clouds,leaf*1.64).r;
     float crown=.29*tex+.43*under+.48*floret;
     float cover=smoothstep(.31,.78,crown+.17*N.y);
     float leaves=texture2D(stone,leaf*3.7).r;
     if(crown+.25*leaves<.47+.13*rim)discard;
     cover=smoothstep(.21,.91,cover*.74+.47*leaves);
     c=mat<7.?mix(vec3(.28,.052,.19),vec3(1.,.71,.81),cover):
              mix(vec3(.013,.084,.14),vec3(.24,.67,.40),cover);
     c+=sun*pow(cover,7.)*.32;
   }
   if(abs(mat-16.)<.5){
     c*=.64+.47*texture2D(cliff,uv*1.36).r;
     c+=vec3(.32,.16,.03)*pow(.5+.5*sin(17.*p.x+3.*p.z),12.);
   }
   if(abs(mat-13.)<.5)c+=vec3(.43,.17,.065)*pow(.5+.5*sin(25.*p.y+6.*tex),6.);
   c*=mat>9.5?.88+lit*.34:.49+lit*.85;
   if(mat<.5||abs(mat-7.)<.5)c*=.56+.48*smoothstep(-4.,.42,p.y);
   c+=pow(max(0.,dot(reflect(-normalize(eye),N),normalize(vec3(-.45,.83,.3)))),18.)*sun*(mat<.5?.17:.54);
   c+=rim*sun*.23+smoothstep(.83,1.,lit)*.12;
   float fade=smoothstep(1.,6.,dist)* (1.-smoothstep(54.,94.,dist));
   // Thin out scenery between the lens and the subject without cutting
   // abruptly through a large opaque island on a long dolly move.
   float radial=length(cross(normalize(eye),cameraPosition));
   fade*=mix(smoothstep(2.2,6.,radial),1.,smoothstep(.9,1.04,dist/range));
   if(mat>9.5&&mat<10.5) fade*=smoothstep(-9.4,-2.,p.y)*.71;
   if(fade<.01) discard;
   c-=.73*max(c-.83,vec3(0.));
   gl_FragColor=vec4(mix(c,mist,.12+.69*smoothstep(10.,90.,dist)),fade);
 }`;

export class Archipelago extends T.Group {
  private rocks = new Map<Land, T.InstancedMesh>();
  private transform = new T.Object3D();
  private projection = new T.Matrix4();
  private frustum = new T.Frustum();
  private bounds = new T.Sphere();
  constructor(uniforms: Uniforms) {
    super();
    const material = new T.ShaderMaterial({ uniforms, vertexShader: vs, fragmentShader: fs, transparent: true });
    for (const type of [
      "spire",
      "pagoda",
      "sunTemple",
      "glacier",
      "observatory",
      "berg",
      "coral",
      "arch",
      "crystal",
      "lava",
      "garden",
      "ruin",
      "moon",
      "lotus",
      "grove",
      "cascade",
      "aqueduct",
      "schooner",
      "crescent",
      "harp",
      "helix",
      "orrery",
      "sunwheel",
      "amphitheatre",
      "lanterns",
      "clock",
      "shell",
    ] as const) {
      const mesh = new T.InstancedMesh(outcrop(type), material, 64);
      mesh.geometry.computeBoundingSphere();
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = -2;
      this.add(mesh);
      this.rocks.set(type, mesh);
    }
  }
  update(s: number, y: number, z: number, camera: T.Camera) {
    camera.updateMatrixWorld();
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection);
    for (const mesh of this.rocks.values()) mesh.count = 0;
    const m = this.transform;
    // Three depth bands: towers on the skyline, banks of the channel, and
    // fragments racing underneath. Index the world, never the frame count.
    for (let lane = 0; lane < 3; lane++) {
      const spacing = [26, 13, 8][lane],
        cell = Math.floor(s / spacing);
      const radius = lane === 0 ? 6 : lane === 1 ? 12 : 14;
      for (let i = cell - radius; i <= cell + radius; i++) {
        const j = wrap(i, Math.round(6240 / spacing));
        const a = j * 134.41 + lane * 5.68,
          side = (lane === 1 ? Math.floor(j / 2) : Math.floor(j / 2) + 1) % 2 ? 1 : -1;
        const x = (i + 0.24 * Math.sin(a) - (lane === 1 && j % 4 === 0 ? 0.41 : 0)) * spacing;
        const near = lane === 2,
          far = lane === 0;
        // Stagger three complementary sets. Ten unique landmarks per 100s,
        // offset across the two banks, with no copies on the same horizon.
        const at = wrap((i * spacing) / speed);
        const chapter = leg(at);
        const slot = Math.floor((at % 100) / 10);
        const motif = chapter.lands[slot];
        const back = chapter.lands[(slot + 5) % 10];
        const small = chapter.foreground[(Math.floor(j / 3) + slot) % chapter.foreground.length];
        if (near && j % 3 !== 1) continue;
        if (far && j % 2 === 0) continue;
        if (lane === 1 && j % 2 === 1) continue;
        const shape = far ? back : near ? small : j % 4 === 0 ? motif : chapter.lands[(slot + 3) % 10];
        const mesh = this.rocks.get(shape)!;
        const highlight = lane === 1 && j % 4 === 0;
        const size = far
          ? 2.19 + 0.81 * Math.sin(a * 3)
          : near
            ? 0.18 + 0.13 * Math.cos(a)
            : (highlight ? 1.12 : 0.88) + 0.24 * Math.sin(a * 0.74);
        const off = far ? 32 + Math.cos(a) * 8 : near ? 3.7 + Math.sin(a) * 2 : 13 + Math.cos(a) * 3;
        const floor = far
          ? -7 + Math.sin(a * 4) * 8
          : near
            ? (j % 5 ? -4.5 : 6.7) + Math.sin(a) * 1.3
            : (highlight ? -0.47 : -2.85) + Math.sin(a * 3) * 3.55;
        m.position.set(s - x, routeY(x) - y + floor, routeZ(x) - z + side * off);
        m.rotation.set(0.044 * Math.cos(a), 0.92 * Math.sin(a) + (side === 1 ? Math.PI : 0), 0.11 * Math.sin(a));
        m.scale.set(size, size * (1 + 0.32 * Math.sin(a * 7)), size);
        m.updateMatrix();
        // Cull individual islands before batching, including the outer ridge
        // behind the camera. Leave a margin for vertex displacement.
        this.bounds.copy(mesh.geometry.boundingSphere!).applyMatrix4(m.matrix);
        this.bounds.radius += size;
        if (!this.frustum.intersectsSphere(this.bounds)) continue;
        if (this.bounds.center.distanceTo(camera.position) > 94 + this.bounds.radius) continue;
        mesh.setMatrixAt(mesh.count++, m.matrix);
      }
    }
    for (const mesh of this.rocks.values()) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
