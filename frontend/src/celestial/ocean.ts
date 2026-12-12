import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AudioLevels } from "../pulse2/audioLevels";
import type { CinemaCamPreset } from "../neo/PulseCinemaView";
import type { FxLevel } from "../neo/settings";
import { backdrop, dial, leviathan, lights } from "./shaders";
import { asset } from "./assets";

export interface Tide {
  key: string;
  move?: number | null;
  color: string;
  cinema: boolean;
  camera: CinemaCamPreset;
  fx: FxLevel;
  paused: boolean;
}

// Thin fans of flowing light along the animal's slipstream.
function silk() {
  const geometry = new T.PlaneGeometry(1, 1, 96, 1);
  const ribbon = new T.InstancedBufferGeometry();
  ribbon.setIndex(geometry.index);
  for (const [name, attr] of Object.entries(geometry.attributes)) ribbon.setAttribute(name, attr);
  ribbon.instanceCount = 30;
  geometry.dispose();
  return ribbon;
}

export class Ocean {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private view = new T.PerspectiveCamera(36, 1, 0.1, 100);
  private creature = new T.Group();
  private ring: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
  private audio = new AudioLevels();
  private resize: ResizeObserver;
  private observer: IntersectionObserver;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private abort = new AbortController();
  private raf = 0;
  private last = 0;
  private time = 1.7;
  private flash = -10;
  private ready = false;
  private onscreen = true;
  private dirty = true;
  private narrow = false;
  private yaw = -0.56;
  private pitch = -0.18;
  private zoom = 1;
  private current = { yaw: this.yaw, pitch: this.pitch, zoom: 1 };
  private pan = new T.Vector2();
  private target = new T.Color();
  private strength = 0;
  private particles: T.Points;
  private u = {
    t: { value: 0 },
    power: { value: 0 },
    drift: { value: 0 },
    beat: { value: 0 },
    burst: { value: 0 },
    ratio: { value: 1 },
    size: { value: 1 },
    eventTime: { value: 10 },
    direction: { value: 1 },
    anchor: { value: new T.Vector2() },
    dye: { value: new T.Color(0.55, 0.4, 1) },
    sky: { value: new T.Texture() },
    stone: { value: new T.Texture() },
  };

  constructor(
    private canvas: HTMLCanvasElement,
    private state: Tide,
    fallback: () => void,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    const sky = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        ...backdrop,
        uniforms: this.u,
        depthTest: false,
        depthWrite: false,
      }),
    );
    sky.frustumCulled = false;
    sky.renderOrder = -5;
    this.ring = new T.Mesh(new T.PlaneGeometry(1, 1), this.glow(dial));
    this.scene.add(sky, this.creature, this.ring);
    this.ring.renderOrder = 1;
    const geo = new T.BufferGeometry();
    const seeds = new Float32Array(16000 * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    geo.setAttribute("position", new T.BufferAttribute(seeds, 3));
    this.particles = new T.Points(geo, this.glow(lights));
    this.particles.frustumCulled = false;
    this.particles.renderOrder = 3;
    this.scene.add(this.particles);
    const tails = new T.Mesh(
      silk(),
      this.glow({
        vertexShader: `
        uniform float t;
        varying vec2 v;
        varying float phase;
        void main(){
          v=uv;
          float i=float(gl_InstanceID);
          phase=fract(i*.618);
          float u=v.x;
          float a=i*.058+floor(i/10.)*2.38+.59*sin(t*.6)+u*4.1;
          float w=(v.y-.5)*(.035+.54*step(.89,phase));
          float r=1.18+.29*sin(i*58.)+.47*u+w;
          vec3 p=vec3(-2.7+u*13., r*sin(a)+.75*sin(6.*u-t), r*cos(a));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
        fragmentShader: `
        uniform float t, beat;
        uniform vec3 dye;
        varying vec2 v;
        varying float phase;
        void main(){
          float k=sin(3.14159*v.y)*sin(3.14159*v.x);
          float f=.55+.31*sin(17.*v.x-2.4*t+phase*2.);
          vec3 col=mix(dye,vec3(1.,.67,.25),step(.7,phase));
          gl_FragColor=vec4(col*k*(f+beat*.22)*(1.-.68*step(.89,phase)),1.);
        }`,
      }),
    );
    tails.frustumCulled = false;
    tails.renderOrder = 2;
    this.creature.add(tails);
    this.resize = new ResizeObserver(this.measure);
    this.resize.observe(canvas);
    this.observer = new IntersectionObserver(([entry]) => {
      this.onscreen = entry.isIntersecting;
      this.wake();
    });
    this.observer.observe(canvas);
    document.addEventListener("visibilitychange", this.wake);
    window.addEventListener("resize", this.measure);
    canvas.addEventListener("webglcontextrestored", this.wake);
    this.reduced.addEventListener("change", this.wake);
    this.measure();
    this.set(state);
    this.load()
      .then(() => {
        if (this.abort.signal.aborted) return;
        this.ready = true;
        this.flash = this.time;
        this.wake();
      })
      .catch(() => {
        if (!this.abort.signal.aborted) fallback();
      });
  }
  private glow(shader: { vertexShader: string; fragmentShader: string }) {
    return new T.ShaderMaterial({
      ...shader,
      uniforms: this.u,
      transparent: true,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      forceSinglePass: true,
      depthWrite: false,
    });
  }
  private async load() {
    const signal = this.abort.signal;
    const texture = async (name: string, target: T.Texture) => {
      const img = await createImageBitmap(await (await asset(name, signal)).blob(), { imageOrientation: "flipY" });
      if (signal.aborted) {
        img.close();
        return;
      }
      target.image = img;
      target.wrapS = target.wrapT = T.RepeatWrapping;
      target.needsUpdate = true;
    };
    const model = async () => {
      const data = await (await asset("aster.glb", signal)).arrayBuffer();
      const gltf = await new GLTFLoader().parseAsync(data, "");
      const mesh = gltf.scene.children[0] as T.Mesh<T.BufferGeometry, T.Material>;
      mesh.material.dispose();
      if (signal.aborted) {
        mesh.geometry.dispose();
        return;
      }
      mesh.material = new T.ShaderMaterial({ ...leviathan, uniforms: this.u, side: T.DoubleSide });
      this.creature.add(mesh);
    };
    await Promise.all([
      model(),
      texture("elysium.webp", this.u.sky.value),
      texture("marble_rock_01.jpg", this.u.stone.value),
    ]);
  }
  private measure = () => {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (
      this.canvas.width !== Math.floor(w * devicePixelRatio) ||
      this.canvas.height !== Math.floor(h * devicePixelRatio)
    )
      this.renderer.setDrawingBufferSize(w, h, window.devicePixelRatio);
    this.narrow = w <= 730;
    this.canvas.closest(".sky-world")?.classList.toggle("sky-tall", w / h < 1.78 || this.narrow);
    this.view.aspect = this.u.ratio.value = w / h;
    this.u.size.value = this.canvas.height * 0.85;
    this.wake();
  };
  private wake = () => {
    this.dirty = true;
    if (!this.raf && this.ready && !this.abort.signal.aborted && !document.hidden && this.onscreen)
      this.raf = requestAnimationFrame(this.frame);
  };
  set(next: Tide) {
    if (this.state.key !== next.key || this.state.move !== next.move) this.flash = this.time;
    if (this.state.camera !== next.camera && next.camera !== "manual") {
      this.reset();
      if (next.camera === "orbit") this.yaw = this.current.yaw;
    }
    this.state = next;
    this.target.set(next.color).convertLinearToSRGB();
    const calm = 1 - Math.min(1, Math.abs(next.move || 0) / 0.95);
    this.target.lerp(new T.Color(0.59, 0.37, 1), calm * 0.92);
    this.strength = Math.min(1, Math.abs(next.move || 0) / 3.5);
    this.u.direction.value = (next.move || 0) < 0 ? -1 : 1;
    this.particles.geometry.setDrawRange(0, next.fx === "full" ? 16000 : next.fx === "minimal" ? 1600 : 8500);
    this.wake();
  }
  flare() {
    this.flash = this.time;
    this.wake();
  }
  orbit(dx: number, dy: number, pan: boolean) {
    if (pan) {
      this.pan.x = T.MathUtils.clamp(this.pan.x + dx, -0.3, 0.3);
      this.pan.y = T.MathUtils.clamp(this.pan.y - dy, -0.3, 0.3);
    } else {
      this.yaw -= dx * 3;
      this.pitch = T.MathUtils.clamp(this.pitch + dy * 2, -1.3, 1.3);
    }
    this.wake();
  }
  dolly(factor: number) {
    this.zoom = T.MathUtils.clamp(this.zoom * factor, 0.45, 2);
    this.wake();
  }
  reset() {
    this.yaw = -0.56;
    this.pitch = -0.18;
    this.zoom = 1;
    this.pan.set(0, 0);
    this.wake();
  }
  private frame = (now: number) => {
    this.raf = 0;
    if (document.hidden || !this.onscreen || this.renderer.getContext().isContextLost()) return;
    const { camera, cinema, paused, fx } = this.state;
    const still = paused || fx === "minimal" || this.reduced.matches;
    if (still && !this.dirty) return;
    this.dirty = false;
    const dt = still ? 0 : Math.min(0.05, (now - this.last) * 0.001);
    this.last = now;
    const t = (this.time += dt);
    const u = this.u;
    if (!still) this.audio.update(dt, t);
    const k = still ? 1 : 1 - Math.exp(-dt * 2.85);
    u.dye.value.lerp(this.target, k);
    u.power.value += (this.strength - u.power.value) * k;
    u.t.value = t;
    u.beat.value = still ? 0 : this.audio.v.beat * 0.68 + this.audio.v.bass * 0.48;
    if (!still && t - this.flash > 15 - 9 * this.strength && this.strength > 0.24) this.flash = t;
    u.eventTime.value = still ? 4 : Math.min(t - this.flash, 4);
    u.burst.value = Math.exp(-2 * u.eventTime.value);
    const auto = camera === "auto";
    if (camera === "orbit") this.yaw += dt * 0.21;
    // A travelling camera moves between wide, profile and low passes.
    // Manual input picks up from the current pose, including during a cut.
    const sweep = cinema && auto ? 0.5 - 0.5 * Math.cos(t * 0.17) : 0;
    const facing = auto
      ? -0.52 + 0.32 * Math.sin(t * 0.22) - 0.45 * sweep
      : camera === "close"
        ? -0.92
        : camera === "low"
          ? -0.4
          : this.yaw;
    const tilt = auto ? -0.23 + 0.14 * Math.sin(t * 0.31) + 0.44 * sweep : camera === "low" ? -0.69 : this.pitch;
    const dist = camera === "close" ? 0.71 : auto ? 1 + 0.05 * Math.sin(t * 0.26) - 0.19 * sweep : this.zoom;
    const blend = still ? 1 : 1 - Math.exp(-dt * (camera === "manual" ? 23 : 4));
    const delta = facing - this.current.yaw;
    this.current.yaw += blend * Math.atan2(Math.sin(delta), Math.cos(delta));
    this.current.pitch += blend * (tilt - this.current.pitch);
    this.current.zoom += blend * (dist - this.current.zoom);
    const { yaw, pitch, zoom } = this.current;
    if (camera !== "manual" && camera !== "orbit") {
      this.yaw = yaw;
      this.pitch = pitch;
      this.zoom = zoom;
    }
    const aspect = this.view.aspect;
    const compact = aspect < 1.78 || (!cinema && this.narrow);
    const height = Math.max(cinema ? 8.8 : 6.6, (cinema || compact ? 13.55 : 18.05) / aspect) * zoom;
    const distance = height / (2 * Math.tan(Math.PI / 10));
    const eye = this.view.position;
    eye.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    this.ring.position.copy(eye).multiplyScalar(-4.8);
    eye.multiplyScalar(distance);
    this.view.lookAt(0, 0, 0);
    const center = u.anchor.value.set(
      (cinema || compact ? 0.468 : 0.59) + this.pan.x / aspect,
      (cinema ? 0.54 : compact ? 0.46 : 0.52) + this.pan.y,
    );
    this.view.setViewOffset(aspect, 1, aspect * (0.5 - center.x), center.y - 0.5, aspect, 1);
    u.drift.value = yaw + t * 0.1;
    this.ring.quaternion.copy(this.view.quaternion);
    this.ring.scale.setScalar((Math.min(11, height * 1.075) * (distance + 4.8)) / distance);
    this.creature.position.y = 0.16 * Math.sin(t * 0.91);
    this.creature.rotation.set(
      0.28 * Math.sin(t * 0.68),
      0.08 * Math.cos(t * 0.63),
      -0.065 + 0.075 * Math.sin(t * 0.83),
    );
    this.renderer.render(this.scene, this.view);
    if (!this.canvas.style.opacity) this.canvas.style.opacity = "1";
    if (!still) this.raf = requestAnimationFrame(this.frame);
  };
  dispose() {
    this.abort.abort();
    this.observer.disconnect();
    this.resize.disconnect();
    window.removeEventListener("resize", this.measure);
    document.removeEventListener("visibilitychange", this.wake);
    this.canvas.removeEventListener("webglcontextrestored", this.wake);
    this.reduced.removeEventListener("change", this.wake);
    cancelAnimationFrame(this.raf);
    this.scene.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Points) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    for (const tex of [this.u.sky.value, this.u.stone.value]) {
      (tex.image as ImageBitmap | null)?.close();
      tex.dispose();
    }
    this.renderer.dispose();
  }
}
