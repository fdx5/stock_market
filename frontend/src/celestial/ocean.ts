import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AudioLevels } from "../pulse2/audioLevels";
import type { CinemaCamPreset } from "../neo/PulseCinemaView";
import type { FxLevel } from "../neo/settings";
import { backdrop, dial, leviathan, lights, plume } from "./shaders";
import { asset } from "./assets";
import { Archipelago } from "./land";
import { atmosphere, cloudDeck } from "./clouds";
import { drift } from "./drift";
import { valley } from "./valley";
import { Migration } from "./fauna";
import { leg, wrap, rail, routeY, routeZ, speed, duration } from "./route";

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
  private view = new T.PerspectiveCamera(36, 1, 0.1, 200);
  private creature = new T.Group();
  private gates: T.Mesh[] = [];
  private land: Archipelago;
  private animals: Migration;
  private track = new Float32Array(5);
  private travel = 0;
  private loops = 0;
  private cut = true;
  private nextTint = new T.Color();
  private lastSecond = -1;
  private lead = 0;
  private bank = 0;
  private cinemaPause = false;
  private cinemaAt = 0;
  private boardAt = 0;
  private audio = new AudioLevels();
  private resize: ResizeObserver;
  private observer: IntersectionObserver;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private abort = new AbortController();
  private raf = 0;
  private last = 0;
  private time = 1.7;
  private flash = -10;
  private responseAt = -10;
  private impulse = 0;
  private spout: T.Points;
  private ready = false;
  private onscreen = true;
  private dirty = true;
  private narrow = false;
  private yaw = 0.32;
  private pitch = -0.18;
  private zoom = 1;
  private current = { yaw: this.yaw, pitch: this.pitch, zoom: 1 };
  private pan = new T.Vector2();
  private target = new T.Color();
  private strength = 0;
  private particles: T.Points;
  private u = {
    polar: { value: new T.Texture() },
    ocean: { value: new T.Texture() },
    clouds: { value: atmosphere() },
    dawn: { value: new T.Texture() },
    channel: { value: new T.Vector2() },
    roll: { value: 0 },
    crossing: { value: 0 },
    echo: { value: 0 },
    horizon: { value: new T.Vector3() },
    mist: { value: new T.Color() },
    sun: { value: new T.Color() },
    range: { value: 12 },
    road: { value: 0 },
    tilt: { value: 0 },
    t: { value: 0 },
    gape: { value: 0 },
    stroke: { value: 0 },
    kick: { value: 0 },
    blink: { value: 0 },
    breath: { value: 0 },
    power: { value: 0 },
    gain: { value: 0 },
    cliff: { value: new T.Texture() },
    relief: { value: new T.Texture() },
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
    private onClock: (second: number) => void,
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
    this.land = new Archipelago(this.u);
    this.animals = new Migration(this.u);
    this.scene.add(sky, this.creature, this.land, this.animals, cloudDeck(this.u), valley(this.u), drift(this.u));
    const disc = new T.PlaneGeometry(1, 1),
      material = this.glow(dial);
    for (let i = 0; i < 8; i++) {
      const gate = new T.Mesh(disc, material);
      gate.rotation.y = Math.PI / 2;
      gate.renderOrder = 1;
      this.scene.add(gate);
      this.gates.push(gate);
    }
    const geo = new T.BufferGeometry();
    const seeds = new Float32Array(16000 * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    geo.setAttribute("position", new T.BufferAttribute(seeds, 3));
    this.particles = new T.Points(geo, this.glow(lights));
    this.particles.frustumCulled = false;
    this.particles.renderOrder = 3;
    this.scene.add(this.particles);
    const spray = new T.BufferGeometry();
    spray.setAttribute("position", new T.BufferAttribute(seeds.slice(0, 960), 3));
    this.spout = new T.Points(spray, this.glow(plume));
    this.spout.frustumCulled = false;
    this.creature.add(this.spout);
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
        uniform float t, beat, gain, burst;
        uniform vec3 dye;
        varying vec2 v;
        varying float phase;
        void main(){
          float k=sin(3.14159*v.y)*sin(3.14159*v.x);
          float f=.55+.31*sin(17.*v.x-2.4*t+phase*2.);
          vec3 col=mix(dye,vec3(1.,.67,.25),step(.7,phase));
          col=mix(col,mix(vec3(.1,.66,.78),vec3(1.,.66,.2),step(.36,phase))*(1.56+.6*burst),gain);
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
        // Compile the complete set before the first culling pass so that
        // a later encounter doesn't have to link a program during playback.
        this.renderer.compile(this.scene, this.view);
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
      if (target === this.u.cliff.value || target === this.u.relief.value || target === this.u.stone.value)
        target.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      target.needsUpdate = true;
      this.renderer.initTexture(target);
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
      texture("terrace-diff.jpg", this.u.cliff.value),
      texture("terrace-nor_gl.jpg", this.u.relief.value),
      texture("polar.webp", this.u.polar.value),
      texture("ocean.webp", this.u.ocean.value),
      texture("dawn.webp", this.u.dawn.value),
    ]);
  }
  private measure = () => {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return;
    // Supersample smaller 1x canvases, retaining native pixels at every
    // higher density. The extra samples never push a view beyond 1440p area.
    const ratio = Math.max(window.devicePixelRatio, Math.min(1.5, Math.sqrt((2560 * 1440) / (w * h))));
    if (this.canvas.width !== Math.floor(w * ratio) || this.canvas.height !== Math.floor(h * ratio))
      this.renderer.setDrawingBufferSize(w, h, ratio);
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
  seek(seconds: number) {
    this.travel = wrap(seconds);
    this.cut = true;
    this.lastSecond = -1;
    this.wake();
  }
  pauseFilm(value: boolean) {
    this.cinemaPause = value;
    this.wake();
  }
  set(next: Tide) {
    if (this.state.cinema !== next.cinema) {
      if (next.cinema) {
        this.boardAt = this.travel;
        this.seek(this.cinemaAt);
      } else {
        this.cinemaAt = this.travel;
        this.seek(this.boardAt);
      }
    }
    if (this.state.key !== next.key || this.state.move !== next.move) {
      this.flash = this.time;
      const same = this.state.key === next.key && this.state.move != null;
      const delta = (next.move ?? 0) - (same ? (this.state.move ?? 0) : 0);
      if (next.move != null && delta !== 0) {
        this.responseAt = this.time;
        this.impulse = Math.sign(delta) * (0.37 + 0.63 * Math.min(1, Math.abs(delta) / (same ? 0.28 : 2.7)));
      }
    }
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
    const still = paused || (cinema && this.cinemaPause) || fx === "minimal" || this.reduced.matches;
    if (still && !this.dirty) return;
    this.dirty = false;
    const dt = still ? 0 : Math.min(0.05, (now - this.last) * 0.001);
    this.last = now;
    this.time += dt;
    if (this.travel + dt >= duration) this.loops++;
    const at = (this.travel = wrap(this.travel + dt));
    const t = at + this.loops * duration + 1.7;
    const s = speed * at,
      y = routeY(s),
      z = routeZ(s);
    const nowChapter = leg(at),
      nextChapter = leg(at + 100);
    const transition = T.MathUtils.smoothstep(at % 100, 90, 100);
    if (Math.floor(at) !== this.lastSecond) {
      this.lastSecond = Math.floor(at);
      this.onClock(this.lastSecond);
    }
    rail(at, this.track);
    const u = this.u;
    u.horizon.value.set(nowChapter.sky, nextChapter.sky, transition);
    u.mist.value.set(nowChapter.haze).lerp(this.nextTint.set(nextChapter.haze), transition).convertLinearToSRGB();
    u.sun.value.set(nowChapter.glint).lerp(this.nextTint.set(nextChapter.glint), transition).convertLinearToSRGB();
    // Moving pools of warm and cold light within each biome.
    const lightPhase = (at * Math.PI * 2) / duration;
    u.mist.value.offsetHSL(
      0.074 * Math.sin(37 * lightPhase) + 0.047 * Math.sin(61 * lightPhase),
      0.04 * Math.sin(47 * lightPhase),
      0.052 * Math.cos(69 * lightPhase),
    );
    u.sun.value.offsetHSL(0.061 * Math.sin(43 * lightPhase), 0, 0.088 * Math.cos(83 * lightPhase));
    u.mist.value.lerp(u.sun.value, 0.07 + 0.06 * Math.sin(97 * lightPhase));
    u.channel.value.set(y, z);
    u.road.value = s;
    if (!still) this.audio.update(dt, t);
    const k = still ? 1 : 1 - Math.exp(-dt * 2.85);
    u.gain.value += ((this.state.move != null && this.state.move > 0 ? 1 : 0) - u.gain.value) * k;
    u.dye.value.lerp(this.target, k);
    u.power.value += (this.strength - u.power.value) * k;
    u.t.value = t;
    u.beat.value = still ? 0 : this.audio.v.beat * 0.68 + this.audio.v.bass * 0.48;
    if (!still && this.time - this.flash > 15 - 9 * this.strength && this.strength > 0.24) this.flash = this.time;
    u.eventTime.value = still ? 4 : Math.min(this.time - this.flash, 4);
    u.burst.value = Math.exp(-2 * u.eventTime.value);
    const auto = camera === "auto";
    if (camera === "orbit") this.yaw += dt * 0.21;
    // A travelling camera moves between wide, profile and low passes.
    // Manual input picks up from the current pose, including during a cut.
    const rad = Math.PI / 180;
    const facing = auto ? this.track[0] * rad : camera === "close" ? -0.92 : camera === "low" ? -0.4 : this.yaw;
    const tilt = auto ? this.track[1] * rad : camera === "low" ? -0.69 : this.pitch;
    const dist = camera === "close" ? 0.71 : auto ? T.MathUtils.lerp(1, this.track[2], cinema ? 1 : 0.76) : this.zoom;
    const blend = still || this.cut ? 1 : 1 - Math.exp(-dt * (camera === "manual" ? 23 : 4));
    this.cut = false;
    this.lead += blend * ((auto ? this.track[3] : 0) - this.lead);
    this.bank += blend * ((auto ? this.track[4] * rad : 0) - this.bank);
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
    // Widen the vertical field on portrait screens. The whale occupies
    // the same width without pushing the camera beyond the scenery.
    const lens = Math.tan(Math.PI / 10) / Math.max(0.34, Math.min(1, aspect));
    this.view.fov = (2 * Math.atan(lens)) / rad;
    const distance = height / (2 * lens);
    const eye = this.view.position;
    eye.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    u.range.value = distance;
    eye.multiplyScalar(distance);
    this.view.lookAt(-this.lead, 0.1 * Math.sin(t), 0);
    this.view.rotateZ(this.bank);
    const center = u.anchor.value.set(
      (cinema || compact ? 0.468 : 0.59) + this.pan.x / aspect,
      (cinema ? 0.54 : compact ? 0.46 : 0.52) + this.pan.y,
    );
    this.view.setViewOffset(aspect, 1, aspect * (0.5 - center.x), center.y - 0.5, aspect, 1);
    this.land.update(s, y, z, this.view);
    this.animals.update(at, this.view);
    u.drift.value = yaw + (s * Math.PI * 2) / 156;
    u.roll.value = this.bank;
    u.tilt.value = pitch;
    // Floating origin at the whale. Portals stay on their route coordinates
    // and pass over the camera after the animal swims through them.
    let count = 0;
    u.crossing.value = 0;
    u.echo.value = 0;
    for (let i = -1; i <= 1; i++) {
      const start = 100 * Math.floor(at / 100) + i * 100;
      for (const seconds of leg(start).gates) {
        const gap = (start + seconds - at) * speed;
        if (Math.abs(gap) > 86 || count === this.gates.length) continue;
        u.crossing.value = Math.max(u.crossing.value, Math.exp(-gap * gap * 0.19));
        if (gap < 0 && gap > -10) u.echo.value = -gap / 10;
        const x = s + gap,
          g = this.gates[count++];
        g.visible = true;
        g.position.set(-gap, routeY(x) - y, routeZ(x) - z);
        g.scale.setScalar(15.2 + 2.6 * Math.cos(x * 0.23));
      }
    }
    for (let j = count; j < this.gates.length; j++) this.gates[j].visible = false;
    // Breathing continues during market closures. A fresh tick leads the
    // pitch with a jaw opening, then a power stroke and delayed exhalation.
    const age = this.time - this.responseAt;
    const smooth = T.MathUtils.smoothstep;
    const reaction = smooth(age, 0, 1.1) * (1 - smooth(age, 1.65, 4.9));
    const pressure = u.power.value;
    const cycle = lightPhase;
    const inhale = smooth(Math.cos(97 * cycle + 1.6 * Math.sin(11 * cycle) - 1.03), 0.37, 0.995);
    const deep = smooth(Math.cos(43 * cycle + 0.9 * Math.sin(23 * cycle) - 2.9), 0.59, 1);
    const exhale = smooth(Math.cos(97 * cycle + 1.6 * Math.sin(11 * cycle) - 2.16), 0.77, 1);
    const swing = u.direction.value * pressure * (0.52 * inhale - 0.31 * deep);
    const surge = this.impulse * reaction;
    const effort = Math.abs(surge);
    u.stroke.value = Math.max(effort, pressure * inhale, deep * 0.55);
    u.kick.value = 1.65 * surge + 1.22 * pressure * inhale + 0.62 * deep;
    u.gape.value =
      0.015 +
      0.015 * Math.sin(t * 1.4) +
      Math.max((0.16 + 0.17 * pressure) * inhale, 0.36 * deep, (this.impulse > 0 ? 0.46 : 0.32) * effort);
    u.breath.value = Math.max(
      exhale * (0.62 + 0.38 * pressure),
      Math.abs(this.impulse) * smooth(age, 1.3, 2) * (1 - smooth(age, 2.1, 3.4)),
    );
    this.spout.visible = u.breath.value > 0.001 || !this.canvas.style.opacity;
    u.blink.value = smooth(Math.cos(173 * cycle + Math.sin(31 * cycle)), 0.984, 1);
    this.creature.position.y = 0.19 * Math.sin(t * 0.91) + 0.39 * surge + 0.28 * swing;
    this.creature.rotation.set(
      0.24 * Math.sin(t * 0.68) + 0.14 * Math.cos(s * 0.089) + 0.35 * surge + 0.16 * swing,
      0.5 * (routeZ(s + 1) - routeZ(s - 1)),
      -0.5 * (routeY(s + 1) - routeY(s - 1)) + 0.045 * Math.sin(t * 0.83) - 0.21 * surge - 0.14 * swing,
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
        if (o instanceof T.InstancedMesh) o.dispose();
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    for (const tex of [
      this.u.sky.value,
      this.u.stone.value,
      this.u.cliff.value,
      this.u.relief.value,
      this.u.polar.value,
      this.u.ocean.value,
      this.u.dawn.value,
    ]) {
      (tex.image as ImageBitmap | null)?.close();
      tex.dispose();
    }
    this.u.clouds.value.dispose();
    this.renderer.dispose();
  }
}
