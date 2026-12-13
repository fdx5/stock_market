// The sky spans both the hall and the descent. Embers trail the animated body.
import * as THREE from "three";
import { firmament } from "./sanctum";

type U = Record<string, { value: unknown }>;

export class AbyssSky {
  readonly mesh: THREE.Mesh;

  constructor(scene: THREE.Scene, u: U, common: string, noise: string) {
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(300, 64, 32), new THREE.ShaderMaterial({
      uniforms: u,
      side: THREE.BackSide, depthWrite: false, depthTest: false,
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: common + noise + firmament,
    }));
    this.mesh.renderOrder = -10; this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  update(cam: THREE.Vector3) {
    this.mesh.position.copy(cam);
  }
}

/** Marine snow: fine pale motes hanging in the dark all round the camera, rising past it as
 *  the diver sinks (faster with the fall), the nearest soft and large, the far ones pin
 *  points. What makes the sinking felt in every frame. */
export class MarineSnow {
  readonly points: THREE.Points;
  private off = { value: 0 };
  private vis = { value: 0 };
  private at = { value: new THREE.Vector3() };

  constructor(scene: THREE.Scene, u: U, common: string, count: number) {
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { ...u, uOff: this.off, uVisS: this.vis, uAt: this.at }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uOff, uTime, uPxScale; uniform vec3 uAt; varying float vA; varying float vS;
        void main(){
          float B = 44.0;
          // a box round the camera, wrapped, rising (the diver sinks)
          vec3 p = (aSeed.xyz - 0.5) * B;
          p.y = mod(p.y + uOff * (0.7 + aSeed.w * 0.6) + B * 0.5, B) - B * 0.5;
          p.x += sin(uTime * 0.13 + aSeed.w * 30.0) * 0.6; p.z += cos(uTime * 0.11 + aSeed.w * 20.0) * 0.6;
          vec3 w = uAt + p;
          vec4 mv = viewMatrix * vec4(w, 1.0);
          float dist = -mv.z;
          vS = aSeed.w;
          vA = smoothstep(0.6, 2.5, dist) * (1.0 - smoothstep(14.0, 22.0, length(p))) * (0.35 + aSeed.w * 0.65);
          gl_PointSize = vA > 0.001 ? (0.6 + aSeed.w * 1.6) * 26.0 * uPxScale / max(1.0, dist) + 1.0 : 0.0;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`${common} uniform float uVisS; varying float vA; varying float vS;
        void main(){ vec2 p = gl_PointCoord - 0.5; float r2 = dot(p, p) * 4.0; if (r2 > 1.0) discard; float k = exp(-r2 * 4.0) * vA * uVisS * 0.55;
          vec3 c = mix(vec3(0.62, 0.74, 0.86), uMood * 1.2 + vec3(0.15), 0.35 + vS * 0.3);
          gl_FragColor = vec4(c * k, 1.0); }`,
    }));
    this.points.frustumCulled = false; this.points.visible = false;
    scene.add(this.points);
  }

  /** `speed`: the fall's speed (m/s); `vis` 0..1. */
  update(cam: THREE.Vector3, speed: number, vis: number, dt: number) {
    this.off.value += (0.14 + speed * 0.42) * dt; this.vis.value = vis; this.at.value.copy(cam);
    this.points.visible = vis > 0.01;
  }
}

export class Embers {
  readonly points: THREE.Points;
  private N: number;
  private pos: Float32Array; private vel: Float32Array; private life: Float32Array; private age: Float32Array;
  private head = 0; private carry = 0;
  private _v = new THREE.Vector3();

  constructor(scene: THREE.Scene, u: U, common: string, count: number) {
    this.N = count;
    this.pos = new Float32Array(count * 3); this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count).fill(1); this.age = new Float32Array(count).fill(9);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aAge", new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSeed", new THREE.BufferAttribute(Float32Array.from({ length: count }, () => Math.random()), 1));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { ...u }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: /* glsl */`attribute float aAge; attribute float aSeed; uniform float uPxScale; varying float vA; varying float vS;
        void main(){
          float life = clamp(aAge, 0.0, 1.0);
          if (life >= 0.999) { vA = 0.0; vS = 0.0; gl_PointSize = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec4 mv = viewMatrix*vec4(position,1.0);
          vA = smoothstep(0.0, 0.08, life) * (1.0 - life) * (1.0 - life); vS = aSeed;
          gl_PointSize = (0.5 + aSeed*1.1) * (1.0 - life*0.6) * 20.0 * uPxScale / max(0.4, -mv.z);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: /* glsl */`${common} varying float vA; varying float vS;
        void main(){ vec2 p = gl_PointCoord - 0.5; float r2 = dot(p, p); if (r2 > 0.25) discard; float r = sqrt(r2); float k = (smoothstep(0.5, 0.0, r)*0.35 + smoothstep(0.16, 0.0, r)*1.3) * vA * (0.45 + uHigh*0.8 + uBeat*0.4);
          gl_FragColor = vec4(mix(uFigMood*1.7, vec3(1.0, 0.95, 0.9), 0.15 + 0.25*vS) * k, 1.0); }`,
    }));
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /** Emit `rate` sparks a second from the given bones; `rise`: how fast they stream up (m/s). */
  update(dt: number, sources: THREE.Object3D[], rate: number, rise: number, spread: number) {
    const N = this.N;
    if (sources.length) {
      this.carry += rate * dt;
      while (this.carry >= 1) {
        this.carry -= 1;
        const i = this.head++ % N, b = sources[(Math.random() * sources.length) | 0];
        b.getWorldPosition(this._v);
        this.pos[i * 3] = this._v.x + (Math.random() - 0.5) * 0.12; this.pos[i * 3 + 1] = this._v.y + (Math.random() - 0.5) * 0.12; this.pos[i * 3 + 2] = this._v.z + (Math.random() - 0.5) * 0.12;
        this.vel[i * 3] = (Math.random() - 0.5) * spread; this.vel[i * 3 + 1] = rise * (0.35 + Math.random() * 0.75); this.vel[i * 3 + 2] = (Math.random() - 0.5) * spread;
        this.age[i] = 0; this.life[i] = 1.1 + Math.random() * 1.4;
      }
    } else this.carry = 0;
    const ages = (this.points.geometry.attributes.aAge as THREE.BufferAttribute).array as Float32Array;
    let alive = 0;
    for (let i = 0; i < N; i++) {
      if (this.age[i] > this.life[i]) { ages[i] = 1; continue; }
      alive++;
      this.age[i] += dt;
      // a little curl so the tail eddies rather than runs in straight lines
      const k = i * 3, s = Math.sin(this.age[i] * 2.3 + i), c = Math.cos(this.age[i] * 1.9 + i * 0.7);
      this.vel[k] += s * 0.6 * dt; this.vel[k + 2] += c * 0.6 * dt;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      ages[i] = this.age[i] / this.life[i];
    }
    this.points.visible = alive > 0;
    if (alive > 0) {
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.aAge.needsUpdate = true;
    }
  }
}

/** Light falling into the deep: comets of light — a white-hot head, a long tail in the
 *  market's colour, some gold, some silver — dropping past the diver faster than it falls,
 *  so they overtake it and vanish below; and slow pulse rings, wide thin halos with fine
 *  graduations, sinking down the shaft one after another and brightening with the beat. */
export class LightFall {
  readonly streaks: THREE.Mesh;
  readonly rings: THREE.Mesh;
  private off = { value: 0 };
  private ringOff = { value: 0 };
  private vis = { value: 0 };
  private at = { value: new THREE.Vector3() };

  constructor(scene: THREE.Scene, u: U, common: string, count: number) {
    const quad = () => new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry);
    const sg = quad(), seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    sg.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 4)); sg.instanceCount = count;
    const shared = { uOffF: this.off, uRingOff: this.ringOff, uVisF: this.vis, uAtF: this.at };
    this.streaks = new THREE.Mesh(sg, new THREE.ShaderMaterial({
      uniforms: { ...u, ...shared }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uOffF, uTime; uniform vec3 uAtF; varying vec2 vUv; varying float vA; varying vec4 vS;
        void main(){
          float B = 90.0, a = aSeed.x * 6.2831853, r = 4.0 + pow(aSeed.y, 0.75) * 38.0;
          float sp = 0.55 + aSeed.w * 0.9;
          vec3 c = vec3(cos(a + uTime * 0.01) * r, B * 0.5 - mod(aSeed.z * B + uOffF * sp, B), sin(a + uTime * 0.01) * r);
          vec3 w = vec3(0.0, uAtF.y, 0.0) + c;   // round the fall's axis
          vec3 V = cameraPosition - w; float dist = length(V);
          vec3 right = cross(vec3(0.0, 1.0, 0.0), V);
          right = dot(right, right) < 1e-4 ? vec3(1.0, 0.0, 0.0) : normalize(right);
          // a line never thinner than a pixel or so: far ones widen and dim instead of shimmering
          float wd = 0.035 + aSeed.w * 0.04, wpx = max(wd, dist * 0.0022);
          float len = (3.0 + aSeed.w * 9.0) * sp;
          vec3 p = w + right * position.x * wpx * 6.0 + vec3(0.0, 1.0, 0.0) * (position.y + 0.5) * len;
          vUv = uv; vS = aSeed;
          vA = (wd / wpx) * smoothstep(B * 0.5, B * 0.32, abs(c.y)) * smoothstep(4.0, 14.0, dist) * exp(-dist * 0.012);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */`${common} uniform float uVisF; varying vec2 vUv; varying float vA; varying vec4 vS;
        void main(){
          float x = (vUv.x - 0.5) * 6.0, y = vUv.y;              // y: 0 the head (below) .. 1 the tail's end
          float core = exp(-x * x * 9.0), halo = exp(-x * x * 1.2) * 0.22;
          float tail = smoothstep(1.0, 0.0, y) * smoothstep(0.0, 0.03, y) * (0.25 + 0.75 * pow(max(0.,1.0 - y), 3.0));
          float head = exp(-pow(y * 16.0, 2.0)) * exp(-x * x * 2.0) * 2.4;
          // Cohesive electric ice-blue & crystalline silver streaks matching the sapphire dive cathedral
          vec3 ice = vec3(0.52, 0.84, 1.0), silver = vec3(0.84, 0.94, 1.0);
          vec3 tint = vS.y < 0.35 ? silver : vS.y < 0.68 ? ice : uMood * 1.35 + vec3(0.10);
          vec3 c = mix(tint, vec3(1.0, 0.97, 0.92), clamp(head * 0.4 + core * (1.0 - y) * 0.35, 0.0, 1.0));
          float k = ((core + halo) * tail + head) * vA * uVisF * (0.34 + uHigh * 0.22 + uBeat * 0.12) * (0.88 + 0.12 * sin(uTime * (0.8 + vS.w * 1.2) + vS.x * 40.0));
          gl_FragColor = vec4(c * k * 0.62, 1.0); }`,
    }));
    this.streaks.frustumCulled = false; this.streaks.visible = false;
    scene.add(this.streaks);

    // the pulse rings: a few wide horizontal halos round the fall's axis
    const RN = 6, rg = quad(), rs = new Float32Array(RN * 4);
    for (let i = 0; i < RN; i++) rs.set([i / RN, Math.random(), Math.random(), Math.random()], i * 4);
    rg.setAttribute("aSeed", new THREE.InstancedBufferAttribute(rs, 4)); rg.instanceCount = RN;
    this.rings = new THREE.Mesh(rg, new THREE.ShaderMaterial({
      uniforms: { ...u, ...shared }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uRingOff; uniform vec3 uAtF; varying vec2 vP; varying float vA; varying float vR; varying vec4 vS; varying vec3 vW;
        void main(){
          float H = 120.0, ph = mod(aSeed.x * H + uRingOff, H);
          float y = uAtF.y + H * 0.42 - ph;                        // from high above, down past the diver
          float R = 9.0 + aSeed.y * 12.0 + ph * 0.05;               // widening a little as it sinks
          vec3 w = vec3(position.x * R * 2.2, y, position.y * R * 2.2);
          vP = position.xy * 2.2; vR = R; vS = aSeed; vW = w;
          float dy = abs(y - cameraPosition.y);
          vA = smoothstep(1.0, 9.0, dy) * smoothstep(H * 0.42, H * 0.25, abs(y - uAtF.y)) ;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: /* glsl */`${common} uniform float uVisF; varying vec2 vP; varying float vA; varying float vR; varying vec4 vS; varying vec3 vW;
        void main(){
          // seen edge-on a ring would gather into a hard bright line across the frame: let it go
          float face = smoothstep(0.06, 0.4, abs(normalize(cameraPosition - vW).y));
          float d = length(vP), e = (d - 1.0) * vR;                 // metres from the ring's line
          float a = atan(vP.y, vP.x);
          float line = exp(-e * e * 60.0) * 1.3 + exp(-e * e * 1.6) * 0.18;
          float twin = exp(-pow((e + 0.55) * 14.0, 2.0)) * 0.45;    // a finer twin just inside
          // graduations, like the engraving on an instrument, and a few jewels round it
          float tick = step(0.82, fract(a / 6.2831853 * 120.0)) * exp(-pow((e + 0.28) * 7.0, 2.0)) * 0.5;
          float jewel = pow(0.5 + 0.5 * cos(a * 8.0 + uTime * 0.2 + vS.z * 6.0), 90.0) * exp(-e * e * 10.0) * 2.0;
          float wake = smoothstep(1.0, 0.55, d) * smoothstep(0.1, 0.9, d) * 0.03;   // a faint glow over the disc
          float run = pow(0.5 + 0.5 * sin(a * 2.0 - uTime * 0.9 + vS.w * 6.0), 6.0);
          vec3 c = mix(uMood * 1.2 + vec3(0.1), vec3(1.0, 0.86, 0.6), 0.25 + run * 0.35);
          float k = (line * (0.45 + run * 0.9) + twin + tick + jewel + wake) * vA * face * uVisF * (0.5 + uEnergy * 0.35 + uBeat * 0.3) * 0.85;
          gl_FragColor = vec4(c * k, 1.0); }`,
    }));
    this.rings.frustumCulled = false; this.rings.visible = false;
    scene.add(this.rings);
  }

  /** `speed`: the fall's speed (m/s): gentle drifting streaks ONLY (hide busy instrument-tick rings for pure deep abyss!). */
  update(cam: THREE.Vector3, speed: number, vis: number, dt: number) {
    this.off.value += (2.1 + speed * 0.38) * dt;
    this.ringOff.value += (1.0 + speed * 0.20) * dt;
    this.vis.value = vis; this.at.value.copy(cam);
    this.streaks.visible = vis > 0.01;
    this.rings.visible = false;
  }
}
