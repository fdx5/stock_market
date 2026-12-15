import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { mistMesh, sheetGeometry, waterMaterial } from "./falls";
import type { Land } from "./land";
import { frameAt, gateIn, gateOut } from "./route";
import { surfaceGlsl, surfaceUniforms } from "./surface";

/** What only this ride can show: the gates between skies, islands adrift with rivers falling off them,
 * whales of light, and the motes that make the speed felt. */
const additive = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;
const layered = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;

const h3 = (x: number, y: number, z: number) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const n3 = (x: number, y: number, z: number) => {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (t: number) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z);
  let r = 0;
  for (let k = 0; k < 8; k++) { const a = k & 1, b = k >> 1 & 1, c = k >> 2; r += h3(X + a, Y + b, Z + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w); }
  return r;
};
const f3 = (x: number, y: number, z: number) => n3(x, y, z) * .52 + n3(x * 2.1, y * 2.1, z * 2.1) * .27 + n3(x * 4.3, y * 4.3, z * 4.3) * .14 + n3(x * 9.1, y * 9.1, z * 9.1) * .07;

function whaleShape(mobile: boolean) {
  const p: number[] = [], u: number[] = [], ix: number[] = [], rows = mobile ? 34 : 60, ring = mobile ? 14 : 24;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= ring; i++) {
    const t = j / rows, a = i / ring * Math.PI * 2, r = .30 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, t * 1.06 + .02) ** .62)), .82) * (1 - .55 * t) + .012;
    p.push(Math.cos(a) * r, Math.sin(a) * r * (Math.sin(a) < 0 ? 1.14 : .92) + .05 * Math.sin(t * 2.6), (t - .42) * 2); u.push(t, i / ring);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < ring; i++) { const k = j * (ring + 1) + i, m = k + ring + 1; ix.push(k, k + 1, m, k + 1, m + 1, m); }
  const blade = (root: number[], tip: number[], width: number, sweep: number, part: number) => {
    const b = p.length / 3, n = 12;
    for (let i = 0; i <= n; i++) {
      const t = i / n, w = width * Math.sin(Math.PI * Math.min(1, (.22 + .78 * t) ** .75)) ** .8 * (1 - .35 * t) || 0;
      for (const e of [-1, 0, 1]) { p.push(root[0] + (tip[0] - root[0]) * t, root[1] + (tip[1] - root[1]) * t + (e ? 0 : .018 * (1 - t)), root[2] + (tip[2] - root[2]) * t + sweep * t * t + e * (w + .004) * .5); u.push(part, t); }
    }
    for (let i = 0; i < n; i++) for (let e = 0; e < 2; e++) { const k = b + i * 3 + e; ix.push(k, k + 1, k + 3, k + 1, k + 4, k + 3); }
  };
  for (const s of [-1, 1]) { blade([s * .22, -.10, -.36], [s * .80, -.24, -.06], .20, .16, 2); blade([s * .015, .05, 1.10], [s * .46, .07, 1.22], .25, .12, 1.02); }
  blade([0, .18, .34], [0, .30, .46], .13, .06, 1.5);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("part", new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix); g.computeVertexNormals();
  return g;
}

/** A blossom tree one unit tall: a leaning trunk and seven clouds of petals. */
function canopy(mobile: boolean) {
  const p: number[] = [], n: number[] = [], w: number[] = [], ball = new THREE.IcosahedronGeometry(1, mobile ? 1 : 2).attributes.position;
  for (const [x, y, z, r] of [[0, .72, 0, .25], [.24, .60, .06, .19], [-.21, .62, .10, .20], [.04, .58, -.25, .18], [-.06, .56, .26, .17], [.14, .84, -.05, .16], [-.15, .80, -.10, .15]].slice(0, mobile ? 4 : 7))
    for (let i = 0; i < ball.count; i++) { const a = ball.getX(i), b = ball.getY(i), c = ball.getZ(i); p.push(x + a * r, y + b * r * .78, z + c * r); n.push(a * .8 + x, b, c * .8 + z); w.push(0); }
  const trunk = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, -.05, 0), new THREE.Vector3(.03, .2, .01), new THREE.Vector3(-.02, .4, 0), new THREE.Vector3(0, .66, 0)]), 5, .028, 5).toNonIndexed();
  p.push(...trunk.attributes.position.array); n.push(...trunk.attributes.normal.array); for (let i = 0; i < trunk.attributes.position.count; i++) w.push(1);
  return { position: new THREE.Float32BufferAttribute(p, 3), normal2: new THREE.Float32BufferAttribute(n, 3), wood: new THREE.Float32BufferAttribute(w, 1) };
}

export function buildWonders(scene: THREE.Scene, land: Land, mobile: boolean) {
  const gone: (() => void)[] = [], hold: THREE.Mesh[] = [], m4 = new THREE.Matrix4();
  const keep = (m: THREE.Mesh, name: string, order = 0) => {
    m.name = name; m.frustumCulled = false; m.renderOrder = order; scene.add(m);
    gone.push(() => { scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); });
    return m;
  };

  // ---- the gates ----
  const gates = [gateIn, gateOut].map((s, i) => {
    const disc = keep(new THREE.Mesh(new THREE.PlaneGeometry(96, 96), new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, ...layered, side: THREE.DoubleSide, uniforms: { ...airUniforms, kind: { value: i } },
      vertexShader: "out vec2 q; out vec3 wp; void main(){ q = position.xy; vec4 w = modelMatrix * vec4(position, 1.); wp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `precision highp float; ${airGlsl} uniform float kind; in vec2 q; in vec3 wp; out vec4 o;
        void main(){ float r = length(q), a = atan(q.y, q.x), R = 24.; float near = smoothstep(4., 40., length(wp - eye));
          // An integer number of repeats round the ring leaves no seam.
          float tw = a / 6.2831853 + .54 * exp(-r * .06) + clock * .035; vec2 u = vec2(tw * 3., r * .028 - clock * .07);
          float n = texture(noiseMap, u).r * .6 + texture(noiseMap, u * vec2(3., 2.3) + .3).b * .5, n2 = texture(noiseMap, u * vec2(2., 1.6) - clock * .02).g;
          vec3 inner = kind < .5 ? mix(vec3(.30, .06, .62), vec3(1., .28, .66), n2) : mix(vec3(1., .40, .14), vec3(1., .76, .42), n2);
          float film = smoothstep(R, R - 1.5, r); float body = smoothstep(.36, .85, n), spark = smoothstep(.62, .86, n); vec3 c = inner * body * body * film * 1.7 + inner * film * .20 * exp(-max(0., R - r) * .10);
          c += vec3(1.) * spark * spark * spark * film * .9;
          float edge = (r - R) * 1.6, rim = exp(-edge * edge) * 3.4 + exp(-abs(r - R) * .34) * .75; c += mix(vec3(.25, .85, 1.), inner, .45) * rim * (.75 + .5 * texture(noiseMap, vec2(a / 6.2831853 * 10., clock * .1)).b);
          float fl = texture(noiseMap, vec2(a / 6.2831853 * 9., r * .02 - clock * .12)).b; c += inner * smoothstep(.56, .80, fl) * exp(-max(0., r - R) * .16) * step(R, r) * 1.3;
          float air = (1. - airDepth(length(wp - eye), eye.y, wp.y) * .8) * smoothstep(48., 38., r); o = vec4(c * near * air, film * .42 * near * air); }`,
    })), "Sky Rail gate", 9);
    disc.matrixAutoUpdate = false; frameAt(s, disc.matrix, 0); disc.matrixWorldNeedsUpdate = true;
    return { disc, pos: new THREE.Vector3().setFromMatrixPosition(disc.matrix) };
  });

  // ---- islands adrift ----
  const total = mobile ? 9 : 14, pos: number[] = [], kind: number[] = [], idx: number[] = [], crystals: number[] = [], trees: number[] = [];
  const runs: Parameters<typeof sheetGeometry>[0] = [], puffs: Parameters<typeof mistMesh>[0] = [];
  for (let i = 0; i < total; i++) {
    const s = gateIn + 60 + (gateOut - gateIn - 110) * ((i + .5) / total), side = i % 2 ? 1 : -1, big = i % 3 === 2;
    const off = side * (42 + 74 * h3(i, 1, 0) + (big ? 110 : 0)), lift = -26 + 62 * h3(i, 2, 0) + (big ? 34 : 0), R = (big ? 52 : 17) + 15 * h3(i, 3, 0), deep = R * (1.5 + .7 * h3(i, 4, 0));
    frameAt(s, m4, 0);
    const c = new THREE.Vector3(off, lift, 0).applyMatrix4(m4), na = mobile ? 48 : 112, nr = mobile ? 28 : 64, base = pos.length / 3;
    // t: 0 the middle of the top, .4 the rim, 1 the root.
    const point = (a: number, t: number) => {
      const ca = Math.cos(a), sa = Math.sin(a), rim = R * (.72 + .56 * f3(ca * 1.6 + i * 9, sa * 1.6, 3));
      if (t < .4) { const k = t / .4, r = rim * k; return [c.x + ca * r, c.y + (f3(ca * r * .07 + i * 5, 2, sa * r * .07) - .42) * R * .42 * (1 - k * k * .6), c.z + sa * r]; }
      // Below the rim the rock hangs in columns, each broken off at its own length.
      const k = (t - .4) / .6, on = Math.min(1, k * 6), rib = 1 - Math.abs(f3(ca * 3.1 + i * 3, k * .7, sa * 3.1) * 2 - 1) * 2, hang = .45 + 1.1 * f3(ca * 2.3 + i * 11, 5, sa * 2.3);
      const step = Math.abs(((k * 5.2 + f3(ca * 2 + i, 1, sa * 2) * 2) % 1) - .5) * 2, r = rim * Math.pow(1 - k, .48 + .3 * h3(i, 6, 0)) * (1 + (.34 * rib + .10 * step + .42 * (f3(ca * 4.6 + i * 3, k * 5.2, sa * 4.6) - .5)) * on);
      return [c.x + ca * r, c.y + (f3(ca * rim * .07 + i * 5, 2, sa * rim * .07) - .42) * R * .168 * (1 - k) - deep * k ** .95 * (hang + (1 - hang) * k ** 3) - (f3(ca * 7 + i, k * 2, sa * 7) - .5) * R * .42 * k, c.z + sa * r];
    };
    for (let j = 0; j <= nr; j++) for (let q = 0; q <= na; q++) { pos.push(...point(q % na / na * Math.PI * 2, j / nr)); kind.push(j / nr, i); }
    for (let j = 0; j < nr; j++) for (let q = 0; q < na; q++) { const k = base + j * (na + 1) + q, m = k + na + 1; idx.push(k, k + 1, m, k + 1, m + 1, m); }
    if (i % 3 !== 1) {
      // A river over the edge, on the side the passenger sees.
      const toward = new THREE.Vector3(-side, 0, 0).transformDirection(m4), a0 = Math.atan2(toward.z, toward.x) + (h3(i, 8, 0) - .5) * .9;
      const lip = point(a0, .395), inn = point(a0, .27), ox = Math.cos(a0), oz = Math.sin(a0), long = big ? 120 : 62;
      const points = [new THREE.Vector3(inn[0], Math.max(inn[1], lip[1]) + .9, inn[2]), new THREE.Vector3(lip[0], lip[1] + .9, lip[2])];
      for (let t = .25; 4.9 * t * t < long; t += .3) points.push(new THREE.Vector3(lip[0] + ox * 3.4 * t, lip[1] + .9 - 4.9 * t * t, lip[2] + oz * 3.4 * t));
      runs.push({ width: big ? 11 : 4.6, points, out: 0, sheets: big ? 3 : 2, mist: 0 });
      const foot = points[points.length - 1];
      for (let k = 0; k < (big ? 10 : 5); k++) puffs.push({ x: foot.x, y: foot.y + k * 2.2, z: foot.z, size: big ? 15 : 8, rise: -12 });
    }
    for (let k = 0; k < (mobile ? 5 : 9); k++) { const a = h3(i, k, 11) * 6.283, p = point(a, .4 + .45 * h3(i, k, 12)); crystals.push(p[0], p[1], p[2], 2.2 + R * .12 * h3(i, k, 13), Math.cos(a), -.55, Math.sin(a), h3(i, k, 14)); }
    for (let k = 0; k < (mobile ? 12 : 30) * (big ? 2.4 : 1); k++) { const p = point(h3(i, k, 21) * 6.283, .05 + .31 * Math.sqrt(h3(i, k, 22))); trees.push(p[0], p[1] - .3, p[2], 3.2 + 5 * h3(i, k, 23)); }
  }
  const rock = new THREE.BufferGeometry();
  rock.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); rock.setAttribute("kind", new THREE.Float32BufferAttribute(kind, 2)); rock.setIndex(idx); rock.computeVertexNormals();
  hold.push(keep(new THREE.Mesh(rock, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { ...surfaceUniforms(), surfaces: { value: land.surfaces } },
    vertexShader: "in vec2 kind; out vec3 wp, wn; out vec2 kd; void main(){ wp = position; wn = normal; kd = kind; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} uniform mediump sampler2DArray surfaces; in vec3 wp, wn; in vec2 kd; out vec4 o; void main(){ vec3 g = normalize(wn), v = normalize(eye - wp); if (dot(g, v) < -.3) g = -g; vec3 n = g;
      vec3 w = abs(g); vec2 q = w.y > .6 ? wp.xz : w.x > w.z ? wp.zy : wp.xy; vec4 a = texture(noiseMap, q * .021), b = texture(noiseMap, q * .09), s1 = vec4(0.), s2 = vec4(0.); vec3 tn = vec3(0.), k3 = pow(w, vec3(4.)); k3 /= k3.x + k3.y + k3.z;
      for (int i = 0; i < 3; i++){ vec2 p = i == 0 ? wp.zy : i == 1 ? wp.xz : wp.xy; vec4 t = texture(surfaces, vec3(p / 23., 0.)), u = texture(surfaces, vec3(p / 6.1, 2.)); vec2 m = (t.xy * 2. - 1.) * 1.3 + (u.xy * 2. - 1.) * .7; s1 += t * k3[i]; s2 += u * k3[i]; tn += (i == 0 ? vec3(0., m.y, m.x) : i == 1 ? vec3(m.x, 0., m.y) : vec3(m, 0.)) * k3[i]; } n = normalize(n + tn);
      float grass = smoothstep(.42, .36, kd.x + (b.b - .5) * .06) * smoothstep(.25, .7, g.y); vec3 stone = mix(vec3(.10, .08, .13), vec3(.36, .30, .40), a.b) * (.35 + 1.1 * s1.z) * (.55 + .8 * s2.z), moss = mix(vec3(.05, .16, .15), vec3(.20, .42, .30), clamp(b.b + a.g - .5, 0., 1.)); vec3 c = surface(n, v, mix(stone, moss, grass), .8, 0., 1.);
      float vein = pow(max(0., 1. - abs(a.r * 2. - 1.)), 60.) * smoothstep(.42, .56, kd.x) * smoothstep(.46, .62, texture(noiseMap, q * .008 + .4).g) * (1.2 - s1.w); c += mix(vec3(.10, .75, 1.), vec3(1., .25, .85), fract(kd.y * .37)) * vein * (1.2 + .5 * sin(clock * .9 + wp.y * .2)); c += vec3(.55, .22, .75) * pow(1. - clamp(dot(n, v), 0., 1.), 3.) * .30; o = vec4(throughAir(c, wp), 1.); }`,
  })), "Sky Rail islands"));

  const gem = new THREE.InstancedBufferGeometry(), spike = new THREE.ConeGeometry(.26, 1, 5, 1).translate(0, .42, 0), cr = new THREE.InstancedInterleavedBuffer(new Float32Array(crystals), 8);
  gem.setIndex(spike.index); gem.setAttribute("position", spike.attributes.position);
  gem.setAttribute("at", new THREE.InterleavedBufferAttribute(cr, 4, 0)); gem.setAttribute("aim", new THREE.InterleavedBufferAttribute(cr, 4, 4)); gem.instanceCount = crystals.length / 8;
  hold.push(keep(new THREE.Mesh(gem, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: surfaceUniforms(),
    vertexShader: "in vec4 at, aim; out vec3 wp; out float s; void main(){ vec3 y = normalize(aim.xyz), x = normalize(cross(y, vec3(.3, 1., .2))), z = cross(x, y); wp = at.xyz + mat3(x, y, z) * (position * at.w); s = aim.w; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); }",
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} in vec3 wp; in float s; out vec4 o; void main(){ vec3 n = normalize(cross(dFdx(wp), dFdy(wp))), v = normalize(eye - wp); if (dot(n, v) < 0.) n = -n; vec3 t = mix(vec3(.12, .80, 1.), vec3(1., .30, .85), s); float rim = 1. - clamp(dot(n, v), 0., 1.); vec3 c = surface(n, v, t * .5, .08, .3, 1.) + t * (.45 + 1.3 * rim * rim) * (.8 + .3 * sin(clock + s * 30.)); o = vec4(throughAir(c, wp), 1.); }`,
  })), "Sky Rail crystals"));

  // Blossom trees, luminous from within.
  const crown = new THREE.InstancedBufferGeometry(); 
  for (const [k, v] of Object.entries(canopy(mobile))) crown.setAttribute(k, v);
  crown.setAttribute("at", new THREE.InstancedBufferAttribute(new Float32Array(trees), 4)); crown.instanceCount = trees.length / 4;
  hold.push(keep(new THREE.Mesh(crown, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: surfaceUniforms(),
    vertexShader: `precision highp float; ${airGlsl} in vec4 at; in vec3 normal2; in float wood; out vec3 wp, wn; out float s, bark; void main(){ s = fract(at.x * .37 + at.z * .11); bark = wood; float a = s * 60., c = cos(a), k = sin(a); mat2 R = mat2(c, k, -k, c); vec3 p = position; p += normal2 * (textureLod(noiseMap, p.xy * .9 + p.z * .7 + s, 0.).a - .5) * .16 * (1. - wood); p.xz = R * p.xz; p *= at.w; p.x += sin(clock * .8 + at.x) * .012 * p.y; wp = at.xyz + p; wn = normal2; wn.xz = R * wn.xz; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} in vec3 wp, wn; in float s, bark; out vec4 o; void main(){ vec3 n = normalize(wn), v = normalize(eye - wp); if (bark > .5){ o = vec4(throughAir(surface(n, v, vec3(.10, .06, .08), .9, 0., .7), wp), 1.); return; } float holes = texture(noiseMap, wp.xz * .61 + wp.y * vec2(.37, .53)).b; if (holes < .30 + .24 * (1. - abs(dot(n, v)))) discard; if (dot(n, v) < 0.) n = -n * .6; float l = texture(noiseMap, wp.xz * .35 + wp.y * .3).a; n = normalize(n + (vec3(l, texture(noiseMap, wp.xy * .9).b, texture(noiseMap, wp.zy * .9).b) - .5) * 1.3); vec3 t = mix(vec3(.95, .35, .62), vec3(.50, .42, 1.), s); float rim = 1. - clamp(dot(n, v), 0., 1.); vec3 c = surface(n, v, t * (.35 + .75 * l), .9, 0., 1.) + t * (.10 + .38 * rim * rim) * (.5 + .8 * l); o = vec4(throughAir(c, wp), 1.); }`,
  })), "Sky Rail blossom"));

  const one = new THREE.DataTexture(new Uint8Array([255, 255, 0, 255]), 1, 1); one.needsUpdate = true; gone.push(() => one.dispose());
  const water = { ...airUniforms, lightNear: { value: one }, lightFar: { value: one }, cover5: { value: one } };
  hold.push(keep(new THREE.Mesh(sheetGeometry(runs), waterMaterial(water, "return 1.15;")), "Sky Rail island falls", 7));
  hold.push(keep(mistMesh(puffs, water, "return 1.;"), "Sky Rail island spray", 8));

  // ---- whales of light ----
  const body = whaleShape(mobile), pod = new THREE.InstancedBufferGeometry(); pod.setIndex(body.index);
  for (const k of Object.keys(body.attributes)) pod.setAttribute(k, body.attributes[k]);
  const whales = [[.30, 58, 10, 24, 0], [.36, 82, -14, 15, 1.4], [.62, -66, 22, 28, 2.6], [.68, -94, 2, 14, 4.1], [.50, 130, 48, 34, 5.2]];
  const at = new Float32Array(whales.length * 4), way = new Float32Array(whales.length * 4), q = new THREE.Vector3(), dir = new THREE.Vector3();
  whales.forEach(([t, off, y, size, phase], i) => {
    frameAt(gateIn + (gateOut - gateIn) * t, m4, 0); q.set(off, y, 0).applyMatrix4(m4); dir.set(0, 0, -1).transformDirection(m4).setY(0).normalize();
    at.set([q.x, q.y, q.z, size], i * 4); way.set([dir.x, dir.z, phase, off > 0 ? 1 : -1], i * 4);
  });
  pod.setAttribute("at", new THREE.InstancedBufferAttribute(at, 4)); pod.setAttribute("way", new THREE.InstancedBufferAttribute(way, 4)); pod.instanceCount = whales.length;
  const since = { value: 0 };
  hold.push(keep(new THREE.Mesh(pod, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...layered, side: THREE.DoubleSide, uniforms: { ...surfaceUniforms(), since },
    vertexShader: `precision highp float; ${airGlsl} uniform float since; in vec4 at, way; in vec2 part; out vec3 wp, wn; out vec2 pt; out float ph;
      void main(){ ph = way.z; pt = part; vec3 p = position, n = normal; float b = clock * .95 + way.z, z = p.z; p.y += sin(b - z * 1.5) * (.035 + .085 * smoothstep(-.4, 1.2, z) * smoothstep(-.6, 1.3, z)); if (part.x > 1.9) p.y += sin(b * .8 + .6) * .22 * part.y * part.y + .1 * part.y;
        vec2 f = way.xy; mat3 R = mat3(vec3(-f.y, 0., f.x), vec3(0., 1., 0.), vec3(-f.x, 0., -f.y)); float roll = sin(clock * .21 + way.z) * .28 * way.w; mat2 t = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)); p.xy = t * p.xy; n.xy = t * n.xy;
        vec3 home = at.xyz + vec3(f.x, 0., f.y) * (since * 13.) + vec3(0., sin(clock * .3 + way.z) * 6., 0.); wp = home + R * p * at.w; wn = R * n; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} in vec3 wp, wn; in vec2 pt; in float ph; out vec4 o; void main(){ vec3 n = normalize(wn), v = normalize(eye - wp); if (dot(n, v) < 0.) n = -n; float rim = pow(1. - clamp(dot(n, v), 0., 1.), 2.2); vec2 u = vec2(pt.x * 1.7, pt.y); float star = texture(noiseMap, u * vec2(3., 2.) + ph).a, flow = texture(noiseMap, vec2(pt.x * 1.1 - clock * .05, pt.y + ph)).r, run = smoothstep(.45, .75, flow);
      vec3 a = mix(vec3(.08, .62, 1.), vec3(.85, .30, 1.), smoothstep(.2, .9, pt.x * .7 + flow * .4)); vec3 c = a * (rim * 2.1 + .10 + .9 * run * run) + vec3(1., .95, .9) * smoothstep(.80, .93, star) * 2.2 * (.6 + .4 * sin(clock * 3. + star * 60.)); c += skyMirror(reflect(-v, n), .2) * rim * .5;
      c += a * step(n.y, -.25) * step(pt.x, .5) * smoothstep(.5, .9, sin(pt.y * 190.)) * .25; float alpha = clamp(.30 + rim * .55, 0., .9), d = length(wp - eye); o = vec4(c, alpha) * (1. - airDepth(d, eye.y, wp.y)) * cosmic * smoothstep(6., 22., d); }`,
  })), "Sky Rail whales", 9));

  // ---- motes: high-speed aerodynamic slipstream streaks + snow, stardust, city embers ----
  const count = mobile ? 1100 : 3200, motes = new THREE.InstancedBufferGeometry(), home = new Float32Array(count * 4);
  for (let i = 0; i < home.length; i++) home[i] = h3(i, 5, 7);
  motes.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); motes.setIndex([0, 1, 2, 0, 2, 3]); motes.setAttribute("home", new THREE.InstancedBufferAttribute(home, 4)); motes.instanceCount = count;
  const speed = { value: new THREE.Vector3() }, snow = { value: 0 }, dust = { value: 0 }, ember = { value: 0 }, rush = { value: 0 }, pixel = { value: .001 };
  const dots = keep(new THREE.Mesh(motes, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: { ...airUniforms, speed, snow, dust, ember, rush, pixel },
    vertexShader: `precision highp float; ${airGlsl} uniform vec3 speed; uniform float snow, dust, ember, rush, pixel; in vec4 home; out vec2 q; out vec3 tint;
      void main(){ const float B = 78.; float kind = home.w;
        vec3 drift = vec3(clock * 1.6 * snow, clock * ((.5 + kind) * ember - (1.4 + kind) * snow), clock * .6);
        vec3 p = eye + (fract(home.xyz + (drift + vec3(sin(clock * .6 + kind * 40.), cos(clock * .5 + kind * 70.), sin(clock * .4 + kind * 90.)) * .55 - eye) / B) - .5) * B;
        float d = length(p - eye);
        float isRush = step(.52, kind) * rush;
        // High-speed aerodynamic light streaks elongate dramatically as velocity climbs 100 -> 300 km/h!
        vec3 streak = -speed * (.005 + .014 * isRush) + vec3(0., .001, 0.), v = normalize(eye - p);
        float len = length(streak); vec3 along = streak / len, side = normalize(cross(along, v));
        float s = mix(.020, .044, kind) * (1. + .65 * dust) * (1. - .35 * isRush), w = max(s, d * pixel * 1.3); q = position.xy;
        p += side * q.x * w + along * q.y * (w + len * .62);
        vec3 rushC = mix(vec3(.24, .88, 1.), vec3(1., .76, .46), fract(kind * 19.3)) * (.35 + 1.35 * rush) * isRush;
        vec3 moodC = snow * vec3(.78, .90, 1.) * .55 + dust * mix(vec3(.35, .85, 1.), vec3(1., .45, .85), fract(kind * 13.)) * 1.9 + ember * vec3(1., .66, .32) * 1.15;
        float keepMood = step(kind, snow + dust + ember);
        float keepRush = step(1. - rush * .18, kind);
        tint = (moodC * keepMood + rushC * keepRush) * (s / w) * (s / w + .32) * w / (w + len * .16) * smoothstep(B * .5, B * .26, d) * smoothstep(5.8, 10.5, d);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        vec2 ndc = gl_Position.xy / max(.01, gl_Position.w);
        tint *= .68 * smoothstep(.16, .94, dot(ndc, ndc)); }`,
    fragmentShader: "precision highp float; in vec2 q; in vec3 tint; out vec4 o; void main(){ float r = dot(q, q); o = vec4(tint * exp(-r * 3.2) * 1.5, 0.); }",
  })), "Sky Rail motes", 11);

  return {
    whaleAt(i: number, out: THREE.Vector3) { return out.set(at[i * 4] + way[i * 4] * since.value * 13, at[i * 4 + 1], at[i * 4 + 2] + way[i * 4 + 1] * since.value * 13); },
    update(s: number, time: number, v: number, cabin: THREE.Matrix4, camera: THREE.PerspectiveCamera, height: number, mood: { snow: number; dust: number; ember: number }) {
      const other = s > gateIn - 950 && s < gateOut + 460;
      for (const m of hold) m.visible = other;
      for (const g of gates) g.disc.visible = g.pos.distanceTo(camera.position) < 2600;
      since.value = time - 154;
      speed.value.set(0, 0, -1).transformDirection(cabin).multiplyScalar(v);
      snow.value = mood.snow; dust.value = mood.dust; ember.value = mood.ember;
      rush.value = THREE.MathUtils.smoothstep(v, 28, 82);
      dots.visible = mood.snow + mood.dust + mood.ember + rush.value > .01;
      pixel.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, height);
    },
    dispose() { gone.forEach(f => f()); },
  };
}
