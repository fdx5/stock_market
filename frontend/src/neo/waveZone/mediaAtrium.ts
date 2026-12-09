import * as THREE from "three";
import { court, courtFloorHeight, floorScale, heightScale } from "./roomDimensions";
import { TIDE_SIGNALS, readFound, saveFound, type TideEvent } from "./tideSignals";

// The observatory's media atrium: a shaft of moonlight from the oculus to the quartzite
// medallion, motes drifting in it, a holographic ring that carries the live market board
// above the court, and the seven tide signals to find around both halls.
const cx = court.x * floorScale;
const floorY = -heightScale * court.rise * court.steps;    // court bottom
const roofY = 7.9 * heightScale;                            // oculus at the vault crown
const shaftTop = { rx: 8.4, rz: 3.9 }, shaftBottom = { rx: 3.0, rz: 1.75 };
const ring = { y: 2.72, h: 1.5, rx: 3.45, rz: 2.15, copies: 6 };

const shaftVertex = `
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const shaftFragment = `
uniform float uTime;
uniform float uStrength;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float facing = abs(dot(normalize(vNormalW), V));
  float body = pow(facing, 1.7);
  float ends = smoothstep(0., .22, vUv.y) * (1. - smoothstep(.78, 1., vUv.y));
  float a = vUv.x * 6.2831853;
  float streak = .52 + .48 * sin(a * 23. + 2. * sin(a * 7. + uTime * .07) + uTime * .05) * sin(a * 9. - uTime * .031);
  float drift = .78 + .22 * sin(vUv.y * 17. - uTime * .55 + a * 3.);
  vec3 col = mix(vec3(.26, .50, .95), vec3(.60, .93, 1.), vUv.y);
  gl_FragColor = vec4(col * body * ends * (.35 + .65 * streak) * drift * uStrength, 1.);
}`;

const moteVertex = `
attribute vec4 seed;
uniform float uTime;
uniform float uScale;
varying float vGlow;
void main() {
  float h = fract(seed.z + uTime * seed.w);
  float rx = mix(${shaftBottom.rx.toFixed(2)}, ${shaftTop.rx.toFixed(2)}, h) * seed.y;
  float rz = mix(${shaftBottom.rz.toFixed(2)}, ${shaftTop.rz.toFixed(2)}, h) * seed.y;
  float a = seed.x + uTime * (.018 + seed.w * 2.);
  vec3 p = vec3(${cx.toFixed(3)} + cos(a) * rx, mix(${floorY.toFixed(3)}, ${roofY.toFixed(3)}, h), sin(a) * rz);
  vec4 view = viewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * view;
  gl_PointSize = clamp(uScale * (.022 + .018 * fract(seed.x * 7.1)) / -view.z, 1., 9.);
  vGlow = smoothstep(0., .1, h) * (1. - smoothstep(.75, 1., h)) * (.55 + .45 * sin(uTime * (1.1 + seed.w * 60.) + seed.x * 9.));
}`;

const moteFragment = `
uniform float uStrength;
varying float vGlow;
void main() {
  vec2 d = gl_PointCoord - .5;
  float disc = exp(-dot(d, d) * 18.);
  gl_FragColor = vec4(vec3(.72, .92, 1.) * disc * vGlow * uStrength, 1.);
}`;

const ringVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;

const ringFragment = `
uniform sampler2D uMap;
uniform float uTime;
uniform float uStrength;
uniform float uGold;
varying vec2 vUv;
void main() {
  float u = gl_FrontFacing ? vUv.x : 1. - vUv.x;
  float cell = fract(u * ${ring.copies.toFixed(1)});
  vec3 board = texture2D(uMap, vec2(cell, vUv.y)).rgb;
  float edge = smoothstep(0., .05, vUv.y) * (1. - smoothstep(.95, 1., vUv.y));
  float seam = smoothstep(0., .01, cell) * (1. - smoothstep(.99, 1., cell));
  float scan = .84 + .16 * sin(vUv.y * 380. - uTime * 2.6);
  float sweep = .75 + .25 * smoothstep(.0, .12, abs(fract(u - uTime * .035) - .5));
  vec3 tint = mix(vec3(.62, .97, 1.06), vec3(1.18, .92, .58), uGold);
  vec3 col = board * tint * 1.25 + vec3(.012, .085, .11) * edge;
  gl_FragColor = vec4(col * edge * seam * scan * sweep * uStrength, 1.);
}`;

function ellipseCurve(rx: number, rz: number, y: number, x = cx) {
  return new THREE.CatmullRomCurve3(Array.from({ length: 96 }, (_, i) => {
    const a = i / 96 * Math.PI * 2;
    return new THREE.Vector3(x + rx * Math.cos(a), y, rz * Math.sin(a));
  }), true);
}

function haloTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(.18, "rgba(255,255,255,.55)");
  r.addColorStop(.5, "rgba(255,255,255,.12)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
const CYAN = new THREE.Color(.35, 1.45, 1.6), GOLD = new THREE.Color(1.7, 1.05, .38);

export function buildMediaAtrium(scene: THREE.Scene, board: THREE.Texture, mobile: boolean, onTide?: (e: TideEvent) => void) {
  const group = new THREE.Group();
  group.name = "Wave Zone media atrium";
  scene.add(group);

  // 1. Moonlight shaft.
  const shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 96, 1, true);
  const pos = shaftGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const top = pos.getY(i) > 0;
    const s = top ? shaftTop : shaftBottom;
    pos.setXYZ(i, pos.getX(i) * s.rx, top ? roofY : floorY + .02, pos.getZ(i) * s.rz);
  }
  shaftGeo.computeVertexNormals();
  shaftGeo.translate(cx, 0, 0);
  const shaftMat = new THREE.ShaderMaterial({
    vertexShader: shaftVertex, fragmentShader: shaftFragment, side: THREE.DoubleSide, ...additive,
    uniforms: { uTime: { value: 0 }, uStrength: { value: .05 } },
  });
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.renderOrder = 5;
  shaft.frustumCulled = false;
  group.add(shaft);

  // 2. Motes drifting up through the light.
  const count = mobile ? 260 : 720;
  const seeds = new Float32Array(count * 4);
  let s = 9127;
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < count; i++) seeds.set([rand() * Math.PI * 2, Math.sqrt(rand()) * .92, rand(), .0035 + rand() * .006], i * 4);
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  moteGeo.setAttribute("seed", new THREE.BufferAttribute(seeds, 4));
  const moteMat = new THREE.ShaderMaterial({
    vertexShader: moteVertex, fragmentShader: moteFragment, ...additive,
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uStrength: { value: .9 } },
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.frustumCulled = false;
  motes.renderOrder = 6;
  group.add(motes);

  // 3. Holographic market ring with light rims and a projector line on the medallion.
  const ringGeo = new THREE.CylinderGeometry(1, 1, ring.h, 160, 1, true);
  ringGeo.scale(ring.rx, 1, ring.rz);
  const ringMat = new THREE.ShaderMaterial({
    vertexShader: ringVertex, fragmentShader: ringFragment, side: THREE.DoubleSide, ...additive,
    uniforms: { uMap: { value: board }, uTime: { value: 0 }, uStrength: { value: .55 }, uGold: { value: 0 } },
  });
  const halo = new THREE.Mesh(ringGeo, ringMat);
  halo.position.set(cx, ring.y, 0);
  halo.renderOrder = 7;
  group.add(halo);
  const rimMat = new THREE.MeshBasicMaterial({ color: CYAN.clone(), toneMapped: false });
  for (const y of [ring.y - ring.h / 2, ring.y + ring.h / 2]) {
    group.add(new THREE.Mesh(new THREE.TubeGeometry(ellipseCurve(ring.rx, ring.rz, y), 192, .011, 6, true), rimMat));
  }
  const projectorMat = new THREE.MeshBasicMaterial({ color: CYAN.clone().multiplyScalar(.7), toneMapped: false, ...additive });
  group.add(new THREE.Mesh(new THREE.TubeGeometry(ellipseCurve(shaftBottom.rx * .98, shaftBottom.rz * .98, floorY + .012), 160, .016, 6, true), projectorMat));

  // 4. Tide signals: a faceted crystal, a halo and an orbit ring each.
  const haloMap = haloTexture();
  const crystalGeo = new THREE.OctahedronGeometry(.12, 0);
  crystalGeo.scale(1, 1.7, 1);
  const orbitGeo = new THREE.TorusGeometry(.27, .0045, 6, 64);
  const found = new Set(readFound());
  const signals = TIDE_SIGNALS.map((signal, i) => {
    const node = new THREE.Group();
    node.position.set(signal.x, signal.floor + 1.32, signal.z);
    const crystalMat = new THREE.MeshStandardMaterial({
      color: "#0b1a22", roughness: .18, metalness: .35, emissive: CYAN.clone(), emissiveIntensity: 1.6,
    });
    const crystal = new THREE.Mesh(crystalGeo, crystalMat);
    const glowMat = new THREE.SpriteMaterial({ map: haloMap, color: CYAN.clone().multiplyScalar(.5), ...additive });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(1.05);
    const orbitMat = new THREE.MeshBasicMaterial({ color: CYAN.clone(), toneMapped: false, ...additive });
    const orbit = new THREE.Mesh(orbitGeo, orbitMat);
    orbit.rotation.x = Math.PI / 2 - .35;
    node.add(crystal, glow, orbit);
    group.add(node);
    return { signal, node, crystal, crystalMat, glowMat, orbit, orbitMat, phase: i * 1.7, lit: 0 };
  });
  const paint = (entry: (typeof signals)[number]) => {
    const on = found.has(entry.signal.id);
    entry.crystalMat.emissive.copy(on ? GOLD : CYAN);
    entry.glowMat.color.copy(on ? GOLD : CYAN).multiplyScalar(on ? .32 : .5);
    entry.orbitMat.color.copy(on ? GOLD : CYAN);
  };
  signals.forEach(paint);

  // One reusable burst wave for the moment a signal is found.
  const burstMat = new THREE.MeshBasicMaterial({ color: GOLD.clone(), toneMapped: false, ...additive, opacity: 0 });
  const burst = new THREE.Mesh(new THREE.TorusGeometry(1, .012, 6, 96), burstMat);
  burst.rotation.x = Math.PI / 2;
  burst.visible = false;
  group.add(burst);
  let burstAge = 99;

  let gold = found.size === TIDE_SIGNALS.length ? 1 : 0, depth = 0, scale = 600;
  const announce = (latest?: (typeof TIDE_SIGNALS)[number]) =>
    onTide?.({ found: [...found], latest, complete: found.size === TIDE_SIGNALS.length });
  announce();

  return {
    update(elapsed: number, dt: number, eye: THREE.Vector3, camera: THREE.PerspectiveCamera, viewHeight: number) {
      // Down in the court the atrium blooms; finishing the hunt turns it gold.
      const inCourt = THREE.MathUtils.clamp(-courtFloorHeight(eye.x, eye.z) / .6, 0, 1);
      depth = THREE.MathUtils.damp(depth, inCourt, 3, dt);
      const complete = found.size === TIDE_SIGNALS.length ? 1 : 0;
      gold = THREE.MathUtils.damp(gold, complete, 1.2, dt);
      shaftMat.uniforms.uTime.value = elapsed;
      shaftMat.uniforms.uStrength.value = .075 + .045 * depth + .04 * gold;
      moteMat.uniforms.uTime.value = elapsed;
      const nextScale = viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      if (Math.abs(nextScale - scale) > 1) moteMat.uniforms.uScale.value = scale = nextScale;
      ringMat.uniforms.uTime.value = elapsed;
      ringMat.uniforms.uStrength.value = .5 + .35 * depth;
      ringMat.uniforms.uGold.value = gold;
      halo.rotation.y = elapsed * .028;
      rimMat.color.copy(CYAN).lerp(GOLD, gold).multiplyScalar(.9 + .25 * Math.sin(elapsed * 1.3));
      projectorMat.color.copy(CYAN).lerp(GOLD, gold).multiplyScalar(.45 + .25 * depth + .15 * Math.sin(elapsed * .9));

      for (const entry of signals) {
        const { node, crystal, orbit, signal } = entry;
        node.position.y = signal.floor + 1.32 + .07 * Math.sin(elapsed * 1.1 + entry.phase);
        crystal.rotation.y = elapsed * .6 + entry.phase;
        orbit.rotation.z = elapsed * .45 + entry.phase;
        const near = Math.hypot(eye.x - signal.x, eye.z - signal.z);
        entry.lit = THREE.MathUtils.damp(entry.lit, near < 4.5 ? 1 : 0, 3, dt);
        entry.crystalMat.emissiveIntensity = 1.3 + .9 * entry.lit + .25 * Math.sin(elapsed * 2.2 + entry.phase);
        if (near < 1.9 && !found.has(signal.id)) {
          found.add(signal.id);
          saveFound([...found]);
          paint(entry);
          burst.position.set(signal.x, signal.floor + .03, signal.z);
          burst.visible = true;
          burstAge = 0;
          announce(signal);
        }
      }
      if (burstAge < 1.6) {
        burstAge += dt;
        const k = burstAge / 1.6;
        burst.scale.setScalar(.2 + 3.2 * k);
        burstMat.opacity = (1 - k) * (1 - k);
        if (burstAge >= 1.6) burst.visible = false;
      }
    },
    reset() {
      found.clear();
      saveFound([]);
      signals.forEach(paint);
      announce();
    },
    // Meshes, materials and the halo texture stay in the scene: its own dispose() frees them.
    dispose() {},
  };
}
