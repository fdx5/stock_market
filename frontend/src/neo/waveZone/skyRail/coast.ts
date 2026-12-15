import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import type { Land } from "./land";
import { Builder, builtMaterial, type Finish } from "./surface";

const masonry: Finish = { color: [.42, .44, .46], rough: .72, metal: .05 };
const iron: Finish = { color: [.06, .07, .09], rough: .34, metal: .78 };
const additive = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;

/** Modern Nordic architectural fjord villas, harbour lamps with water light trails, and coastal lighthouse. */
export function buildCoast(scene: THREE.Scene, land: Land, mobile: boolean) {
  const gone: (() => void)[] = [], keep = (m: THREE.Mesh | THREE.Points, name: string, order = 0) => { m.name = name; m.frustumCulled = false; m.renderOrder = order; scene.add(m); gone.push(() => { scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }); };

  // ---- Modern Nordic Architectural Timber & Glass Fjord Villas (replacing plain boxes!) ----
  const lamps = land.lamps, n = lamps.length / 3;
  const villa = new Builder();
  const timber: Finish = { color: [.16, .10, .068], rough: .64, metal: .04 };
  const slateRoof: Finish = { color: [.08, .095, .125], rough: .38, metal: .42 };
  const snowCap: Finish = { color: [.78, .85, .94], rough: .78, metal: .02 };
  const stonePlinth: Finish = { color: [.18, .20, .23], rough: .78, metal: .06 };
  const warmGlass: Finish = { color: [1, .68, .32], rough: .25, metal: .15, glow: 2.35 };
  const deckGlow: Finish = { color: [1, .76, .42], rough: .4, metal: 0, glow: 1.4 };

  // Grounded stone plinth & cantilevered timber terrace deck
  villa.box(stonePlinth, 0, -1.35, 0, 5.8, 2.7, 8.2);
  villa.box(timber, 0, .14, .4, 6.8, .28, 9.6);
  villa.box(deckGlow, 0, .02, 5.18, 6.6, .08, .06);
  // Main architectural timber body + dark titanium mullion ribs
  villa.box(timber, 0, 1.72, -.2, 5.4, 3.0, 7.2);
  for (const s of [-1, 1]) {
    villa.box(iron, s * 2.74, 1.72, 3.4, .14, 3.05, .14);
    villa.box(iron, s * 2.74, 1.72, -3.8, .14, 3.05, .14);
    villa.box(iron, s * 2.74, 1.72, -.2, .12, 3.05, .12);
  }
  // Sleek overhanging pitched architectural dark-slate roof with sculpted snow drift cap
  const gable = new THREE.Shape();
  gable.moveTo(-3.55, 0); gable.lineTo(0, 2.35); gable.lineTo(3.55, 0); gable.lineTo(3.15, -.14); gable.lineTo(0, 1.98); gable.lineTo(-3.15, -.14); gable.closePath();
  villa.add(new THREE.ExtrudeGeometry(gable, { depth: 9.2, bevelEnabled: false }), slateRoof, new THREE.Matrix4().makeTranslation(0, 3.16, -4.6));
  const snowRidge = new THREE.Shape();
  snowRidge.moveTo(-3.25, .18); snowRidge.lineTo(0, 2.52); snowRidge.lineTo(3.25, .18); snowRidge.lineTo(2.95, .04); snowRidge.lineTo(0, 2.28); snowRidge.lineTo(-2.95, .04); snowRidge.closePath();
  villa.add(new THREE.ExtrudeGeometry(snowRidge, { depth: 8.8, bevelEnabled: false }), snowCap, new THREE.Matrix4().makeTranslation(0, 3.18, -4.4));
  // Architectural flue chimney
  villa.box(iron, 1.35, 5.1, .6, .48, 1.7, .48);
  // Panoramic floor-to-ceiling warm glowing architectural glass walls & gable apex window
  for (const z of [-2.1, .3, 2.2]) for (const s of [-1, 1]) villa.box(warmGlass, s * 2.72, 1.76, z, .05, 2.15, 1.45);
  villa.box(warmGlass, 0, 1.72, 3.42, 4.2, 2.25, .06);
  villa.box(iron, 0, 1.72, 3.46, .12, 2.30, .06);
  villa.box(warmGlass, 0, 1.72, -3.82, 3.4, 2.0, .06);
  // Gable attic triangular glass glow
  const triWin = new THREE.Shape(); triWin.moveTo(-1.45, 0); triWin.lineTo(0, 1.15); triWin.lineTo(1.45, 0); triWin.closePath();
  villa.add(new THREE.ExtrudeGeometry(triWin, { depth: .08, bevelEnabled: false }), warmGlass, new THREE.Matrix4().makeTranslation(0, 3.42, 3.38));

  const shape = villa.build(), homes = new THREE.InstancedBufferGeometry(); homes.setIndex(shape.index); for (const k of Object.keys(shape.attributes)) homes.setAttribute(k, shape.attributes[k]);
  const every = mobile ? 4 : 2, spot = new Float32Array(Math.ceil(n / every) * 4); for (let i = 0; i < n; i += every) spot.set([lamps[i * 3] + 5, land.heightAt(lamps[i * 3] + 5, lamps[i * 3 + 2]), lamps[i * 3 + 2], (i * .618 % 1) * 6.283], i / every * 4); homes.setAttribute("spot", new THREE.InstancedBufferAttribute(spot, 4)); homes.instanceCount = spot.length / 4;
  keep(new THREE.Mesh(homes, builtMaterial({ attributes: "in vec4 spot;", place: "float c = cos(spot.w), s = sin(spot.w), k = .78 + .46 * fract(spot.w * 5.1); mat2 R = mat2(c, s, -s, c); p *= k; p.xz = R * p.xz; n.xz = R * n.xz; p += spot.xyz; if (fi.x > .55 && fi.x < .70) pa = mix(pa, fract(spot.w * 3.7) < .45 ? vec3(.07, .08, .10) : vec3(.22, .16, .11), step(.42, fract(spot.w * 9.3)));" })), "Sky Rail cabins");

  // ---- lamps, and a broken column of light under each on the sea ----
  const at: number[] = [], kind: number[] = [], seen = new THREE.Vector3(); for (let i = 0; i < n; i++) { seen.fromArray(lamps, i * 3); at.push(seen.x, seen.y + 4.6, seen.z); kind.push(i * .618 % 1); }
  const points = new THREE.BufferGeometry(); points.setAttribute("position", new THREE.Float32BufferAttribute(at, 3)); points.setAttribute("seed", new THREE.Float32BufferAttribute(kind, 1));
  const scale = { value: 900 };
  keep(new THREE.Points(points, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...additive, uniforms: { ...airUniforms, scale },
    vertexShader: `${airGlsl} in float seed; uniform float scale; out vec3 tint; void main(){ vec4 v = viewMatrix * vec4(position, 1.); float d = -v.z, s = scale * 5.5 / d, px = max(s, 3.2); tint = mix(vec3(1., .56, .24), vec3(1., .78, .50), seed) * min(1., s * s / (px * px) * 5. + .16) * (.85 + .15 * sin(clock * 2. + seed * 40.)) * (1. - airDepth(d, eye.y, position.y)) * smoothstep(3., 30., d); gl_Position = projectionMatrix * v; gl_PointSize = min(px, 90.); }`,
    fragmentShader: "precision highp float; in vec3 tint; out vec4 o; void main(){ float r = length(gl_PointCoord - .5) * 2.; o = vec4(tint * (exp(-r * r * 26.) * 3.2 + .22 * exp(-r * 3.6)) * smoothstep(1., .7, r), 0.); }" })), "Sky Rail lamps", 6);
  const trail = new THREE.InstancedBufferGeometry(); trail.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); trail.setIndex([0, 1, 2, 0, 2, 3]); trail.setAttribute("at", new THREE.InstancedBufferAttribute(new Float32Array(at), 3)); trail.instanceCount = n;
  keep(new THREE.Mesh(trail, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: airUniforms,
    vertexShader: `${airGlsl} in vec3 at; out vec2 q; out float k; void main(){ vec2 d = eye.xz - at.xz; float l = length(d); d /= l; float m = at.y / (at.y + max(eye.y, 1.)) * l, from = max(14., m * .45), to = min(l * .9, m * 2.2 + 60.); q = vec2(position.x, position.y); vec2 p = at.xz + d * mix(from, to, position.y) + vec2(-d.y, d.x) * position.x * (1.1 + l * .0042); k = smoothstep(2600., 700., l) * smoothstep(40., 120., l) * smoothstep(160., 60., eye.y); gl_Position = projectionMatrix * viewMatrix * vec4(p.x, .35, p.y, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl} in vec2 q; in float k; out vec4 o; void main(){ float b = texture(noiseMap, vec2(q.x * .05 + clock * .02, q.y * 1.9 - clock * .05)).b; o = vec4(vec3(1., .52, .20) * exp(-q.x * q.x * 4.) * smoothstep(0., .25, q.y) * smoothstep(1., .4, q.y) * smoothstep(.42, .72, b) * k * .75, 0.); }` })), "Sky Rail lamp trails", 5);

  // ---- the lighthouse of the lounge window ----
  const lx = -206, lz = -325, ly = land.heightAt(lx, lz) - .6, b = new Builder(), put = (g: THREE.BufferGeometry, f: Finish, x: number, y: number, z: number) => b.add(g, f, new THREE.Matrix4().makeTranslation(lx + x, ly + y, lz + z)), k = 1.55, beacon: Finish = { color: [1, .74, .42], rough: .9, metal: 0, glow: 7 };
  put(new THREE.CylinderGeometry(1.45 * k, 2.15 * k, 12 * k, 32), masonry, 0, 6 * k, 0); for (const y of [3, 6.4]) put(new THREE.CylinderGeometry((2.1 - y * .058) * k, (2.16 - y * .058) * k, .5 * k, 32), { ...masonry, color: [.30, .05, .04] }, 0, y * k, 0);
  put(new THREE.CylinderGeometry(2.2 * k, 1.72 * k, .5 * k, 32), iron, 0, 12.1 * k, 0); put(new THREE.CylinderGeometry(1.0 * k, 1.0 * k, 1.6 * k, 16), beacon, 0, 13.1 * k, 0); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; put(new THREE.CylinderGeometry(.07 * k, .07 * k, 1.7 * k, 6), iron, Math.cos(a) * 1.08 * k, 13.1 * k, Math.sin(a) * 1.08 * k); put(new THREE.CylinderGeometry(.04 * k, .04 * k, .9 * k, 5), iron, Math.cos(a) * 2.05 * k, 12.75 * k, Math.sin(a) * 2.05 * k); }
  put(new THREE.TorusGeometry(2.05 * k, .05 * k, 5, 40).rotateX(Math.PI / 2), iron, 0, 13.2 * k, 0); put(new THREE.ConeGeometry(1.65 * k, 1.5 * k, 24), { ...iron, color: [.22, .04, .035] }, 0, 14.65 * k, 0); put(new THREE.SphereGeometry(.2 * k, 10, 8), iron, 0, 15.5 * k, 0);
  put(new THREE.BoxGeometry(6.7 * k, 2.8 * k, 3.7 * k), masonry, -5 * k, 1.2 * k, -.8 * k); put(new THREE.BoxGeometry(7.2 * k, .36 * k, 4.2 * k), snowCap, -5 * k, 2.7 * k, -.8 * k); for (const x of [-7, -5, -3]) put(new THREE.BoxGeometry(.9 * k, 1 * k, .05), warmGlass, x * k, 1.5 * k, 1.08 * k);
  for (const y of [4.6, 8.2]) put(new THREE.BoxGeometry(.5 * k, .9 * k, .1), warmGlass, 0, y * k, (2.18 - y * .058) * k);
  keep(new THREE.Mesh(b.build(), builtMaterial({ light: `c += pa * (1. - fi.z * .1) * vec3(1., .62, .32) * .20 * exp(-max(0., wp.y - ${(ly + 2).toFixed(1)}) * .11);` })), "Sky Rail lighthouse");
  const lamp = new THREE.Vector3(lx, ly + 13.1 * k, lz), beam = new THREE.CylinderGeometry(.9, 24, 420, mobile ? 20 : 36, 1, true).translate(0, -210, 0).rotateZ(Math.PI / 2).rotateZ(-.028), twin = beam.clone().rotateY(Math.PI), both = new THREE.BufferGeometry();
  both.setAttribute("position", new THREE.Float32BufferAttribute([...beam.attributes.position.array, ...twin.attributes.position.array], 3)); both.setAttribute("normal", new THREE.Float32BufferAttribute([...beam.attributes.normal.array, ...twin.attributes.normal.array], 3)); both.setIndex([...beam.index!.array, ...Array.from(twin.index!.array, i => i + beam.attributes.position.count)]);
  const turn = { value: 0 };
  keep(new THREE.Mesh(both, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: { ...airUniforms, lamp: { value: lamp }, turn },
    vertexShader: "uniform vec3 lamp; uniform float turn; out vec3 wp, wn; void main(){ float c = cos(turn), s = sin(turn); mat2 R = mat2(c, s, -s, c); vec3 p = position, n = normal; p.xz = R * p.xz; n.xz = R * n.xz; wp = p + lamp; wn = n; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); }",
    fragmentShader: `precision highp float; ${airGlsl} uniform vec3 lamp; in vec3 wp, wn; out vec4 o; void main(){ vec3 r = wp - lamp; float t = clamp(length(r) / 420., 0., 1.), body = pow(abs(dot(normalize(wn), normalize(eye - wp))), 1.7), mist = .55 + .75 * texture(noiseMap, wp.xz * .006 + clock * .004).r; float face = abs(dot(normalize(r), normalize(eye - lamp))); o = vec4(vec3(1., .80, .52) * .38 * body * mist * pow(1. - t, 1.6) * smoothstep(0., .03, t) * (1. - .7 * smoothstep(.6, .98, face)), 0.); }` })), "Sky Rail beacon", 7);
  return { update(clock: number, height: number, fov: number) { turn.value = clock * Math.PI * 2 / 18; scale.value = height / (2 * Math.tan(fov * Math.PI / 360)); }, dispose() { gone.forEach(f => f()); } };
}
