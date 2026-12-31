import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LABEL_H, LABEL_W, LabelData, drawLabel, logoPalette, monogramCanvas, loadBubbleLogo } from "./assets";
import {
  HALO_FRAG,
  HALO_VERT,
  SKY_FRAG,
  SKY_VERT,
  SPHERE_FRAG,
  SPHERE_VERT,
  STAR_FRAG,
  STAR_VERT,
} from "./shaders";
import { disposeControls } from "../../threeCleanup";
import { isUsQuote } from "../../quoteTone";

import { Droplets, Skin, type Drop } from "./droplets";
import { finishFor, glassTint } from "./finish";
import { OpticalSurface } from "./opticalSurface";
import { cubeView, cinemaView, DISTANCE, HALF } from "./framing";
import { Crystal } from "./crystal";
import { PriceRibbon } from "./priceRibbon";
import { Splashes } from "./splashes";

// One loop for the liquid surface, motion, quote labels and hit testing.
// The buffer stays at the initial quality even during a dense collision.

export interface BubbleDatum {
  key: string;
  code: string;
  rank: number;
  name: string;
  sector: string;
  cap: number;
  changePct: number;
  price: string;
  capText: string | null;
  logoUrl: string;
}

export interface EngineEvents {
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
  onOpen: (index: number) => void;
  onQuality: (label: string) => void;
  onFrame?: () => void;
}

type Tier = "high" | "lite";

interface Orb extends Drop {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  labelCanvas: HTMLCanvasElement;
  labelTex: THREE.CanvasTexture;
  logoTex: THREE.Texture | null;
  pulse: number;
  hover: number;
  dim: number;
  dimTarget: number;
  seed: number;
  tint: THREE.Color;
  glow: THREE.Color;
  glowTarget: THREE.Color;
  glowAmt: number;
  glowAmtTarget: number;
  datum: BubbleDatum;
}

const UP = new THREE.Color(1.0, 0.24, 0.3);
const DOWN = new THREE.Color(0.2, 0.5, 1.0);
const FLAT = new THREE.Color(0.58, 0.64, 0.74);
// US names: rise green, fall red (quoteTone.ts).
const US_UP = new THREE.Color(0.22, 0.88, 0.5);
const US_DOWN = new THREE.Color(1.0, 0.3, 0.36);

function glowFor(pct: number, us = false): [THREE.Color, number] {
  if (pct > 0.04) return [us ? US_UP : UP, Math.min(1, 0.18 + pct / 5)];
  if (pct < -0.04) return [us ? US_DOWN : DOWN, Math.min(1, 0.18 - pct / 5)];
  return [FLAT, 0.08];
}

/** Only the largest bubbles include price, so a crowded view stays legible. */
function labelData(d: BubbleDatum, small: boolean): LabelData {
  return {
    rank: d.rank,
    name: d.name,
    price: d.price,
    changePct: d.changePct,
    cap: d.capText,
    compact: d.rank > (small ? 2 : 3),
    us: isUsQuote(d.code),
  };
}

export class BubbleEngine {
  private stage: HTMLElement;
  private canvas: HTMLCanvasElement;
  private events: EngineEvents;
  private tier: Tier;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private dpr: number;
  private splashes = new Splashes(this.scene);
  private pendingLabels = new Set<Orb>();
  private smokePrimed = false;
  private fluid = new Droplets(this.splashes.emit);
  private drag: { id: number; index: number; plane: THREE.Plane; offset: THREE.Vector3 } | null = null;
  private paused = false;
  private elapsed = 0;
  private orbs: Orb[] = [];
  private surface: OpticalSurface;
  private crystal = new Crystal(this.scene);
  private ribbon = new PriceRibbon();
  private inspecting: number | null = null;
  private sphereGeo: THREE.BufferGeometry;
  // Additive halos share one draw. Two vec4s per drop replace 20 material
  // updates, matrix traversals and separate blend-state submissions.
  private haloCenters = new THREE.InstancedBufferAttribute(new Float32Array(20 * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private haloColors = new THREE.InstancedBufferAttribute(new Float32Array(20 * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private halos = new THREE.Mesh(new THREE.InstancedBufferGeometry(), new THREE.ShaderMaterial({
    vertexShader: HALO_VERT, fragmentShader: HALO_FRAG, transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  private sky: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private stars: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private raf = 0;
  private last = performance.now();
  private running = true;
  private onScreen = true;
  private hover: number | null = null;
  private pointer = new THREE.Vector2();
  private pointerDirty = false;
  private pointerInside = false;
  private down: { x: number; y: number; t: number } | null = null;
  private lastClick: { i: number; t: number } | null = null;
  private selectTimer: number | null = null;
  private focusIndex: number | null = null;
  private resetting = 0;
  private cinema = true;
  private shotTime = 0;
  private heading = 0;
  private elevation = 0;
  private homeFrame = cubeView(1,1);
  private idleSince = performance.now();
  private raycaster = new THREE.Raycaster();
  private resizeObs: ResizeObserver;
  private visObs: IntersectionObserver;
  private disposed = false;
  private tmp = new THREE.Vector3();
  private reflectionRanks = new Float32Array(4);
  private reflectionIndices = new Int32Array(4);
  private tmp2 = new THREE.Vector3();
  private homePos: THREE.Vector3;
  private homeTarget: THREE.Vector3;
  private mood = new THREE.Color(0.2, 0.5, 1.0);
  private moodTarget = new THREE.Color(0.2, 0.5, 1.0);

  constructor(stage: HTMLElement, canvas: HTMLCanvasElement, events: EngineEvents) {
    this.stage = stage;
    this.canvas = canvas;
    this.events = events;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const narrow = stage.clientWidth <= 760;
    this.tier = coarse || narrow ? "lite" : "high";
    this.dpr = window.devicePixelRatio || 1;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      stencil: false,
    });
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.camera = new THREE.PerspectiveCamera(28, 1, 10, 15000);
    this.homeTarget = new THREE.Vector3();
    this.homePos = new THREE.Vector3(0, 0, DISTANCE);
    this.camera.position.set(3990, 1840, 6150);

    this.controls = new OrbitControls(this.camera, stage);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.8;
    this.controls.minDistance = 420;
    this.controls.maxDistance = DISTANCE * 1.8;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
    this.controls.target.copy(this.homeTarget);
    this.controls.addEventListener("start", this.onControlStart);
    this.controls.addEventListener("end", this.onControlEnd);

    this.sphereGeo = new THREE.SphereGeometry(1, this.tier === "high" ? 64 : 40, this.tier === "high" ? 48 : 30);

    // sky
    this.sky = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: {
          uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uMood: { value: this.mood },
          uSpace:this.crystal.space, uPan:this.crystal.pan, uCover:this.crystal.cover,
        },
        depthWrite: false,
      }),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.scene.add(this.sky);

    // stars
    const count = this.tier === "high" ? 5100 : 2600;
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const rad = 1500 + Math.random() * 2800;
      const s = Math.sqrt(1 - u * u);
      pos[i * 3] = Math.cos(th) * s * rad;
      pos[i * 3 + 1] = u * rad * 0.6;
      pos[i * 3 + 2] = Math.sin(th) * s * rad;
      size[i] = 1.65 + Math.pow(Math.random(), 12) * 19;
      seed[i] = Math.random();
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    starGeo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.ShaderMaterial({
        vertexShader: STAR_VERT,
        fragmentShader: STAR_FRAG,
        uniforms: { uTime: { value: 0 }, uPx: { value: this.dpr } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);

    const quad = new THREE.PlaneGeometry(1, 1);
    this.halos.geometry.setIndex(quad.index);
    this.halos.geometry.setAttribute("position", quad.attributes.position);
    this.halos.geometry.setAttribute("uv", quad.attributes.uv);
    this.halos.geometry.setAttribute("centerSize", this.haloCenters);
    this.halos.geometry.setAttribute("colorAmount", this.haloColors);
    this.halos.geometry.instanceCount = 0;
    this.halos.frustumCulled = false;
    this.halos.renderOrder = -1;
    this.scene.add(this.halos, this.ribbon);
    this.surface=new OpticalSurface(this.renderer);

    this.resizeObs = new ResizeObserver(this.resize);
    this.resizeObs.observe(stage);
    this.resize();
    this.visObs = new IntersectionObserver((entries) => {
      this.onScreen = entries.some((e) => e.isIntersecting);
    });
    this.visObs.observe(stage);
    document.addEventListener("visibilitychange", this.onVisibility);
    stage.addEventListener("pointermove", this.onPointerMove);
    stage.addEventListener("pointerdown", this.onPointerDown);
    stage.addEventListener("pointerup", this.onPointerUp);
    stage.addEventListener("pointerleave", this.onPointerLeave);
    stage.addEventListener("pointercancel", this.cancelDrag);
    this.raf = requestAnimationFrame(this.loop);
    this.reportQuality();
  }

  /* ── pipeline ─────────────────────────────────────────────────────────── */

  private resize = () => {
    const w = Math.max(1, this.stage.clientWidth),
      h = Math.max(1, this.stage.clientHeight);
    const ratio = window.devicePixelRatio || 1;
    if (ratio !== this.dpr) {
      this.dpr = ratio;
      this.renderer.setPixelRatio(ratio);
      this.stars.material.uniforms.uPx.value = ratio;
      this.reportQuality();
    }
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const frame = cubeView(w,h);
    const atHome = this.introDone && this.focusIndex === null && !this.drag &&
      Math.abs(this.camera.position.length()-DISTANCE) < 20 &&
      this.camera.position.angleTo(this.homePos)<.15;
    this.homePos.copy(frame.home);
    this.homeFrame = frame;
    if (atHome || (this.cinema && this.focusIndex === null && this.introDone)) this.resetCamera();
    this.camera.fov = frame.fov;
    this.camera.setViewOffset(w,h,frame.offsetX,frame.offsetY,w,h);
    this.crystal.half.copy(HALF);
    this.fluid.half.copy(HALF).multiplyScalar(.985);
    this.sky.material.uniforms.uRes.value.set(w, h);
  };

  private reportQuality() {
    this.events.onQuality(`${this.tier === "high" ? "HD" : "Mobile"} · ${this.dpr.toFixed(2)}x`);
  }

  /* ── data ─────────────────────────────────────────────────────────────── */

  setData(data: BubbleDatum[], rebuild: boolean) {
    if (rebuild || data.length !== this.orbs.length || data.some((d, i) => this.orbs[i]?.datum.key !== d.key)) {
      this.clearOrbs();
      this.buildOrbs(data);
      // A new market starts from the full view, wherever the last one was left.
      if (this.introDone && this.resetting === 0) this.resetCamera();
    } else {
      data.forEach((d, i) => {
        const o = this.orbs[i];
        const moved = o.datum.price !== d.price || o.datum.changePct !== d.changePct;
        if (moved) o.pulse = 1;
        if (moved || o.datum.name !== d.name) this.pendingLabels.add(o);
        o.datum = d;
        const [g, a] = glowFor(d.changePct, isUsQuote(d.code));
        o.glowTarget.copy(g);
        o.glowAmtTarget = a;
      });
      this.sizeOrbs();
    }
    const avg = data.length ? data.reduce((s, d) => s + d.changePct, 0) / data.length : 0;
    const usMood = data.length > 0 && isUsQuote(data[0].code);
    this.moodTarget.copy(
      avg > 0.05
        ? usMood
          ? new THREE.Color(0.2, 0.78, 0.45)
          : new THREE.Color(0.9, 0.3, 0.35)
        : avg < -0.05
          ? usMood
            ? new THREE.Color(0.9, 0.3, 0.35)
            : new THREE.Color(0.22, 0.46, 1.0)
          : new THREE.Color(0.4, 0.5, 0.7),
    );
  }

  private sizeOrbs() {
    const caps = this.orbs.map((o) => o.datum.cap);
    const capMax = Math.max(1, ...caps);
    const { x, y } = this.fluid.half;
    const fill = .518;
    const budget = (4 * x * y * fill) / Math.PI;
    let area = 0;
    for (const o of this.orbs) {
      o.targetR = 0.42 + 1.1 * Math.sqrt(Math.max(0, o.datum.cap) / capMax);
      area += o.targetR * o.targetR;
    }
    const scale = Math.sqrt(budget / Math.max(0.01, area));
    this.fluid.unit = Math.sqrt(budget / Math.max(1, this.orbs.length));
    for (const o of this.orbs) o.targetR = Math.min(0.50 * Math.min(x, y), o.targetR * scale);
  }

  private introDone = false;

  private buildOrbs(data: BubbleDatum[]) {
    // The opening shot, once, when the first spheres exist: the camera starts far
    // out in the dark and glides in as they grow.
    if (!this.introDone && data.length) {
      this.introDone = true;
      this.resetCamera();
    }
    data.forEach((d) => {
      const [g, a] = glowFor(d.changePct, isUsQuote(d.code));
      const skin = new Skin();
      // Keep the same film pattern and current for each symbol on refresh.
      let hash = 0;
      for (const c of d.key) hash = (Math.imul(31, hash) + c.charCodeAt(0)) | 0;
      const seed = ((Math.imul(hash, 2654435761) >>> 0) / 4294967296) * 10;
      const tint = glassTint(seed);
      const mat = new THREE.ShaderMaterial({
        vertexShader: SPHERE_VERT,
        fragmentShader: SPHERE_FRAG,
        transparent: true,
        depthWrite: true,
        uniforms: {
          uTime: { value: 0 },
          uSeed: { value: seed },
          uFinish: { value: new THREE.Vector4(...finishFor(d.key)) },
          uSpace:this.crystal.space, uPan:this.crystal.pan, uFrame:this.crystal.frame,
          uSmokeTime:this.crystal.smokeTime,
          uFog:{value:this.crystal.fog}, uHalf:{value:this.crystal.half},
          uNeighbor: { value: Array.from({ length: 3 }, () => new THREE.Vector4()) },
          uNeighborColor: { value: Array.from({ length: 3 }, () => new THREE.Color()) },
          uImpact: { value: new THREE.Vector3(1, 0, 0) },
          uStrain: { value: skin.strain },
          uPull: { value: skin.pull },
          uPads: { value: skin.pads },
          uWobble: { value: 0 },
          uHitAge: { value: 0 },
          uFlow: { value: new THREE.Vector3() },
          uCaption: { value: null },
          uHover: { value: 0 },
          uLogo: { value: null },
          uHasLogo: { value: 0 },
          uTint: { value: tint },
          uLogoTint: { value: new THREE.Color("#a9bfd2") },
          uGlow: { value: g.clone() },
          uGlowAmt: { value: a },
          uGhost: { value: 1 },
          uSurface: this.surface.sampler, uSurfaceMix: this.surface.amount,
          uPulse: { value: 0 },
          uDim: { value: 0 },
        },
      });
      const mesh = new THREE.Mesh(this.sphereGeo, mat);
      mesh.renderOrder = 1;
      mesh.onBeforeRender = this.crystal.captureBackdrop;
      const labelCanvas = document.createElement("canvas");
      labelCanvas.width = LABEL_W;
      labelCanvas.height = LABEL_H;
      drawLabel(labelCanvas, labelData(d, this.tier === "lite"));
      const labelTex = new THREE.CanvasTexture(labelCanvas);
      labelTex.colorSpace = THREE.SRGBColorSpace;
      labelTex.anisotropy = 4;
      mat.uniforms.uCaption.value = labelTex;
      this.scene.add(mesh);
      const o: Orb = {
        mesh,
        labelCanvas,
        labelTex,
        logoTex: null,
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        age: 5,
        skin,
        r: 1,
        targetR: 60,
        wobble: 0,
        impact: new THREE.Vector3(1, 0, 0),
        pulse: 0.6,
        hover: 0,
        dim: 0,
        dimTarget: 0,
        seed,
        tint,
        glow: g.clone(),
        glowTarget: g.clone(),
        glowAmt: 0,
        glowAmtTarget: a,
        datum: d,
      };
      this.orbs.push(o);

      logoPalette(d.logoUrl, d.code).then((palette) => {
        if (this.disposed || !this.orbs.includes(o)) return;
        const logoTint = mat.uniforms.uLogoTint.value.set(palette[0]);
        tint.copy(glassTint(seed, logoTint));
      });
      loadBubbleLogo(d.logoUrl, d.code).then((image) => {
        if (this.disposed || !this.orbs.includes(o)) return;
        const tex = image
          ? new THREE.Texture(image)
          : new THREE.CanvasTexture(monogramCanvas(d.name.slice(0, 2), "#dcefff"));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        o.logoTex = tex;
        mat.uniforms.uLogo.value = tex;
        mat.uniforms.uHasLogo.value = 1;
      });
    });
    this.sizeOrbs();
    this.fluid.place(this.orbs);
    this.orbs.forEach((o) => (o.r = o.targetR * (this.paused ? 1 : 0.48)));
    // Captions drawn before the web font arrived are redrawn once it has.
    document.fonts?.ready.then(() => {
      if (this.disposed) return;
      for (const o of this.orbs) this.pendingLabels.add(o);
    });
  }

  private clearOrbs() {
    this.cancelDrag();
    this.inspecting=null;
    this.ribbon.visible=false;
    this.splashes.clear();
    this.crystal.clearSmoke();
    this.pendingLabels.clear();
    this.lastClick = null;
    if (this.selectTimer !== null) window.clearTimeout(this.selectTimer);
    for (const o of this.orbs) {
      this.scene.remove(o.mesh);
      o.mesh.material.dispose();
      o.labelTex.dispose();
      o.logoTex?.dispose();
    }
    this.orbs = [];
    if (this.hover !== null) this.events.onHover(null);
    this.hover = null;
    this.focusIndex = null;
  }

  /* ── view controls ────────────────────────────────────────────────────── */

  inspect(index: number | null, values: readonly number[]) {
    this.inspecting=index;
    this.ribbon.visible=false;
    if (index===null) {
      this.resetCamera();
      return;
    }
    const orb=this.orbs[index];
    if(!orb) return;
    this.focus(index);
    this.ribbon.plot(values,orb.glowTarget);
  }

  setSectorFocus(sector: string | null) {
    this.orbs.forEach((o) => (o.dimTarget = sector && o.datum.sector !== sector ? 1 : 0));
  }

  focus(index: number | null) {
    this.focusIndex = index;
    this.resetting = 0;
    if (index !== null) this.idleSince = performance.now();
  }

  resetCamera() {
    this.focusIndex = null;
    this.resetting = 82;
    this.shotTime = 0;
    this.heading = this.homeFrame.yaw;
    this.elevation = this.homeFrame.pitch;
    this.idleSince = 0;
  }

  setPaused(on: boolean) {
    this.paused = on;
    this.cancelDrag();
  }

  setCalm(on: boolean) {
    this.fluid.calm = on;
  }

  setCinema(on: boolean) {
    this.cinema = on;
    if (on) this.idleSince=0;
  }

  private resumeShot() {
    const p=this.camera.position;
    this.heading=Math.atan2(p.x,p.z);
    this.elevation=THREE.MathUtils.clamp(Math.asin(p.y/p.length()),.11,.33);
    this.shotTime=0;
  }

  private frameShot(frame: ReturnType<typeof cubeView>, dt:number, speed:number) {
    const camera=this.camera;
    const mix=1-Math.exp(-speed*dt);
    this.controls.target.lerp(this.homeTarget,mix);
    // Travel via the shortest azimuth, never through the glass on reset.
    const p=camera.position, yaw=Math.atan2(p.x,p.z);
    const delta=frame.yaw-yaw;
    const distance=THREE.MathUtils.lerp(p.length(),frame.home.length(),mix);
    const pitch=THREE.MathUtils.lerp(Math.asin(p.y/p.length()),frame.pitch,mix);
    p.setFromSphericalCoords(distance,Math.PI/2-pitch,yaw+mix*Math.atan2(Math.sin(delta),Math.cos(delta)));
    const view=camera.view!;
    camera.fov=THREE.MathUtils.lerp(camera.fov,frame.fov,mix);
    camera.setViewOffset(view.fullWidth,view.fullHeight,
      THREE.MathUtils.lerp(view.offsetX,frame.offsetX,mix),
      THREE.MathUtils.lerp(view.offsetY,frame.offsetY,mix),view.width,view.height);
  }

  /** Where a sphere's top edge is on screen, for the hover card. */
  screenAnchor(index: number): { x: number; y: number; r: number } | null {
    const o = this.orbs[index];
    if (!o) return null;
    const w = this.stage.clientWidth,
      h = this.stage.clientHeight;
    this.tmp.copy(o.p).project(this.camera);
    if (this.tmp.z > 1) return null;
    const x = (this.tmp.x * 0.5 + 0.5) * w;
    const y = (-this.tmp.y * 0.5 + 0.5) * h;
    this.tmp2.copy(o.p).addScaledVector(this.camera.up, o.r).project(this.camera);
    const top = (-this.tmp2.y * 0.5 + 0.5) * h;
    return { x, y, r: Math.abs(y - top) };
  }

  /* ── input ────────────────────────────────────────────────────────────── */

  private onControlStart = () => {
    if (this.inspecting===null) this.focusIndex = null;
    this.resetting = 0;
    this.idleSince = Infinity;
  };
  private onControlEnd = () => {
    this.resumeShot();
    this.idleSince = performance.now();
  };
  private setPointer(e: PointerEvent) {
    const rect = this.stage.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  }
  private onPointerMove = (e: PointerEvent) => {
    if (this.drag?.id === e.pointerId && this.down) {
      this.setPointer(e);
      if (this.fluid.held || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 7) {
        if (!this.fluid.held) {
          this.stage.style.cursor = "grabbing";
          this.crystal.dragSmoke.begin(this.orbs[this.drag.index],this.elapsed);
          this.hover = null;
          this.events.onHover(null);
        }
        this.fluid.held = this.orbs[this.drag.index];
        this.raycaster.setFromCamera(this.pointer, this.camera);
        if (this.raycaster.ray.intersectPlane(this.drag.plane, this.tmp)) {
          this.fluid.target.copy(this.tmp).add(this.drag.offset);
        }
        return;
      }
    }
    if (e.pointerType === "touch") return;
    this.setPointer(e);
    this.pointerDirty = true;
    this.pointerInside = true;
  };
  private onPointerLeave = () => {
    this.pointerInside = false;
    this.pointerDirty = true;
  };
  private cancelDrag = () => {
    this.controls.rotateSpeed = 0.55;
    this.crystal.dragSmoke.end();
    this.fluid.held = null;
    this.drag = null;
    this.down = null;
    this.stage.style.cursor = "";
  };
  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (!e.isPrimary || this.down) {
      this.cancelDrag();
      return;
    }
    this.setPointer(e);
    const hit = this.pick();
    if (hit !== null && !this.paused && e.button === 0) {
      const o = this.orbs[hit];
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(this.tmp), o.p);
      if (this.raycaster.ray.intersectPlane(plane, this.tmp2)) {
        this.drag = { id: e.pointerId, index: hit, plane, offset: o.p.clone().sub(this.tmp2) };
        this.controls.rotateSpeed = 0;
      }
    }
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  private onPointerUp = (e: PointerEvent) => {
    const d = this.down;
    const dragged = !!this.fluid.held;
    // A short flick can begin and end between animation frames. Transfer
    // the remaining tether extension on release, without an extra kick
    // after a stationary hold or when pushing into a wall.
    const held = this.fluid.held;
    if (held && d && performance.now() - d.t < 180) {
      const dv = this.tmp.subVectors(this.fluid.target, held.p).multiplyScalar(5);
      held.v.add(dv.clampLength(0, 3 * this.fluid.unit)).clampLength(0, 6 * this.fluid.unit);
    }
    this.cancelDrag();
    if (dragged || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 7 || performance.now() - d.t > 500) return;
    this.setPointer(e);
    const hit = this.pick();
    if (hit === null) return;
    const now = performance.now();
    if (this.lastClick && this.lastClick.i === hit && now - this.lastClick.t < 340) {
      if (this.selectTimer !== null) window.clearTimeout(this.selectTimer);
      this.selectTimer = null;
      this.lastClick = null;
      this.events.onOpen(hit);
      return;
    }
    this.lastClick = { i: hit, t: now };
    if (this.selectTimer !== null) window.clearTimeout(this.selectTimer);
    this.selectTimer = window.setTimeout(() => {
      this.selectTimer = null;
      this.focus(hit);
      this.events.onSelect(hit);
    }, 260);
  };
  // Intersect bounding spheres analytically. Shader-displaced triangles
  // cannot be picked by a CPU mesh raycast, and scanning them stalls touch.
  private hitSphere = new THREE.Sphere();
  private pick(): number | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const ray = this.raycaster.ray;
    let best = Infinity, hit: number | null = null;
    for (let i = 0; i < this.orbs.length; i++) {
      const o = this.orbs[i];
      if(this.inspecting!==null && i!==this.inspecting) continue;
      this.hitSphere.set(o.p, o.r * (1 + 0.032 * o.hover));
      if (!ray.intersectSphere(this.hitSphere, this.tmp)) continue;
      const distance = this.tmp.distanceToSquared(ray.origin);
      if (distance < best) {
        best = distance;
        hit = i;
      }
    }
    return hit;
  }
  private onVisibility = () => {
    if (document.hidden) this.cancelDrag();
    this.running = !document.hidden;
    this.last = performance.now();
  };

  /* ── the loop ─────────────────────────────────────────────────────────── */

  private step(dt: number) {
    this.fluid.eye.copy(this.camera.position);
    this.fluid.advance(this.orbs, dt / 60, this.focusIndex ?? this.hover);
    for (const o of this.orbs) {
      o.pulse *= Math.pow(0.965, dt);
      o.dim += (o.dimTarget - o.dim) * Math.min(1, 0.1 * dt);
      o.glow.lerp(o.glowTarget, Math.min(1, 0.08 * dt));
      o.glowAmt += (o.glowAmtTarget - o.glowAmt) * Math.min(1, 0.05 * dt);
    }
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.running || !this.onScreen) {
      this.last = now;
      return;
    }
    const raw = now - this.last;
    this.last = now;
    const dt = THREE.MathUtils.clamp(raw * 0.06, 0, 3);
    if (!this.paused) {
      this.elapsed += dt / 60;
      this.splashes.update(this.elapsed);
      this.step(dt);
    } else {
      for (const o of this.orbs) {
        o.dim = o.dimTarget;
        o.glow.copy(o.glowTarget);
        o.glowAmt = o.glowAmtTarget;
        o.pulse = 0;
      }
    }
    // A moving drop can leave a stationary cursor.
    if (!this.drag && (this.pointerDirty || this.pointerInside)) {
      this.pointerDirty = false;
      const hit = this.pointerInside ? this.pick() : null;
      if (hit !== this.hover) {
        this.hover = hit;
        this.stage.style.cursor = hit === null ? "" : "pointer";
        this.events.onHover(hit);
      }
    }

    // camera
    if (this.focusIndex !== null && this.orbs[this.focusIndex]) {
      const o = this.orbs[this.focusIndex];
      this.controls.target.lerp(o.p, 1 - 0.94 ** dt);
      const dir = this.tmp.subVectors(this.camera.position, this.controls.target).normalize();
      const h = this.stage.clientHeight, w = this.stage.clientWidth;
      const focal = .5*h*this.camera.projectionMatrix.elements[5];
      const zoom = focal / Math.min(.255*w,(h<610 ? .149 : .194)*h);
      const want = this.tmp2.copy(o.p).addScaledVector(dir,
        this.inspecting===null ? o.r * zoom + 640 : Math.max(421,o.r*zoom));
      this.camera.position.lerp(want, 1 - 0.955 ** dt);
    } else if (this.resetting > 0) {
      this.resetting = Math.max(0, this.resetting - dt);
      this.frameShot(this.homeFrame,dt,.076);
    } else if (this.cinema && !this.paused && !this.drag && now-this.idleSince > 1750) {
      this.shotTime+=dt/60;
      const view=this.camera.view!;
      const shot=cinemaView(view.width,view.height,this.shotTime,this.heading,this.elevation);
      this.frameShot(shot,dt,.092);
    }
    this.controls.update(dt / 60);

    // A full-board tick can change all 20 quotes. Bound canvas rasterization
    // and mipmap uploads per frame, coalescing refreshes by company.
    let uploads = 0;
    for (const orb of this.pendingLabels) {
      drawLabel(orb.labelCanvas, labelData(orb.datum, this.tier === "lite"));
      orb.labelTex.needsUpdate = true;
      this.pendingLabels.delete(orb);
      if (++uploads === 2) break;
    }
    const time = this.elapsed;
    for (let i = 0; i < this.orbs.length; i++) {
      const o = this.orbs[i];
      const u = o.mesh.material.uniforms;
      o.hover += ((i === this.hover || this.fluid.held === o ? 1 : 0) - o.hover) * Math.min(1, 0.18 * dt);
      o.mesh.geometry=this.crystal.lens(i,this.tier==="lite",i===this.inspecting,this.sphereGeo);
      // Select the three largest apparent neighbors. Fade against the fourth
      // to avoid swapping a bright reflection on a near tie. Reuse scratch arrays.
      const ranks = this.reflectionRanks.fill(0), indices = this.reflectionIndices;
      for (let j = 0; j < this.orbs.length; j++) {
        const other = this.orbs[j];
        if (i === j || other.r <= 0) continue;
        const gap = Math.max(0, o.p.distanceTo(other.p) - o.r - other.r);
        const weight = other.r / (other.r + 1.8 * gap);
        if (weight <= ranks[3]) continue;
        let slot = 3;
        while (slot && weight > ranks[slot - 1]) {
          ranks[slot] = ranks[slot - 1];
          indices[slot] = indices[slot - 1];
          slot--;
        }
        ranks[slot] = weight;
        indices[slot] = j;
      }
      for (let j = 0; j < 3; j++) {
        const position = u.uNeighbor.value[j] as THREE.Vector4;
        if (!ranks[j]) { position.set(0, 0, 0, 0); continue; }
        const other = this.orbs[indices[j]];
        const delta = this.tmp.subVectors(other.p, o.p);
        const distance = delta.length();
        delta.transformDirection(this.camera.matrixWorldInverse).multiplyScalar(distance);
        position.set(delta.x, delta.y, delta.z, other.r);
        const fade = THREE.MathUtils.smoothstep(ranks[j] - ranks[3], 0, .18);
        u.uNeighborColor.value[j].copy(other.tint)
          .lerp(other.glow, .15).multiplyScalar(fade * ranks[j]);
      }
      o.mesh.position.copy(o.p);
      o.mesh.scale.setScalar(o.r);
      u.uTime.value = time;
      u.uWobble.value = o.wobble;
      u.uHitAge.value = o.age;
      if (!this.paused) u.uFlow.value.lerp(this.tmp.copy(o.v).multiplyScalar(1 / this.fluid.unit),1-Math.exp(-.185*dt));
      u.uImpact.value.copy(o.impact);
      u.uHover.value = o.hover;
      u.uPulse.value = o.pulse;
      u.uDim.value = this.inspecting===null ? o.dim : this.inspecting===i ? 0 : 1;
      u.uGhost.value = this.inspecting!==null && this.inspecting!==i ? .09 : 1;
      o.mesh.material.depthWrite = this.inspecting===null || this.inspecting===i;
      u.uGlow.value.copy(o.glow);
      u.uGlowAmt.value = o.glowAmt;
      this.haloCenters.setXYZW(i, o.p.x, o.p.y, o.p.z, o.r * 3.3);
      this.haloColors.setXYZW(i, o.glow.r, o.glow.g, o.glow.b,
        (o.glowAmt * 0.084 + o.pulse * 0.18 + o.hover * 0.11 + o.wobble * 0.14) * (1 - o.dim));
    }
    this.halos.geometry.instanceCount = this.orbs.length;
    this.haloCenters.needsUpdate = this.haloColors.needsUpdate = true;

    if(this.inspecting!==null && this.orbs[this.inspecting]){
      const body=this.orbs[this.inspecting];
      this.ribbon.position.copy(body.p);
      this.ribbon.scale.setScalar(body.r);
      this.ribbon.quaternion.copy(this.camera.quaternion);
    }
    this.surface.update(now);
    this.crystal.update(this.renderer,time,this.camera,this.orbs,this.inspecting!==null,dt);
    this.mood.lerp(this.moodTarget, 0.02);
    this.sky.material.uniforms.uTime.value = time;
    this.stars.material.uniforms.uTime.value = time;
    this.stars.rotation.y = time * 0.004;

    // Submit one zero-motion (clipped) instance on startup so the first
    // pointer move does not pay the drag material's compile and upload cost.
    const smoke = this.crystal.dragSmoke.mesh;
    const prime = !this.smokePrimed && !smoke.visible;
    this.smokePrimed = true;
    if (prime) {
      smoke.geometry.instanceCount = 1;
      smoke.visible = true;
    }
    this.renderer.render(this.scene, this.camera);
    if (prime) {
      smoke.visible = false;
      smoke.geometry.instanceCount = 0;
    }
    this.crystal.transmit(this.renderer,this.camera);
    this.events.onFrame?.();
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.selectTimer !== null) window.clearTimeout(this.selectTimer);
    this.resizeObs.disconnect();
    this.visObs.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.stage.removeEventListener("pointermove", this.onPointerMove);
    this.stage.removeEventListener("pointerdown", this.onPointerDown);
    this.stage.removeEventListener("pointerup", this.onPointerUp);
    this.stage.removeEventListener("pointerleave", this.onPointerLeave);
    this.stage.removeEventListener("pointercancel", this.cancelDrag);
    this.stage.style.cursor = "";
    this.controls.removeEventListener("start", this.onControlStart);
    this.controls.removeEventListener("end", this.onControlEnd);
    disposeControls(this.controls);
    this.clearOrbs();
    this.surface.dispose();
    this.crystal.dispose();
    this.ribbon.dispose();
    this.sphereGeo.dispose();
    this.halos.geometry.dispose();
    this.halos.material.dispose();
    this.splashes.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.stars.geometry.dispose();
    this.stars.material.dispose();
    this.renderer.dispose();
  }
}
