// 증시 전광판2 — "Deep Dive": an original Anyma-inspired real-time background.
// A translucent energy humanoid crosses a biomechanical chamber of chrome ribs on a wet,
// mirror-like floor, stops at a glowing circular portal, dives in head first and falls
// through an endless tunnel of luminous rings; a flare carries the fall back to the walk,
// so the 90-second take loops without a cut.
//
// Everything that glows takes one colour, the market's mood (see mood.ts), eased so a
// change of stock or index bleeds smoothly through the scene. The music's equaliser
// (see audioLevels.ts) drives the pulses: their flow speed, brightness and the beat flashes.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { AudioLevels } from "./audioLevels";
import { moodColor, moodStrength } from "./mood";
import { getNoise2DTexture, NOISE_LUT_GLSL } from "./noise3d";
import { PoseRig, loadMocap, sample, blend, type Clip, type Pose, type RootMotion } from "./pose";
import { Worlds } from "./worlds";
import { AbyssSky, Embers, LightFall, MarineSnow } from "./abyss";
import { CANOPY, CEILING, Cave, GoldRain, LightCanopy, RedBeam } from "./rise";
import {
  buildCathedralEnvironment,
  buildDiveCathedralTunnel,
  buildWalkCathedral,
  createLiquidChromeMaterial,
  type DiveTunnelRig,
} from "./cathedral";

const LOOP = 600;           // seconds in one take: ten minutes, mostly the fall
const RISE_LOOP = 60;       // the rally take: meditation, the raised arm and beam, the gold rain
const PORTAL_R = 4.2;
const RISE_Z = 0; // where the figure sits: the middle of the cave (no pool in the rally take)
const smooth = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const lerp = THREE.MathUtils.lerp;

// ------------------------------------------------------------------ shared GLSL
// 1-tap hardware-interpolated 256x256 2D-packed 3D value noise (exact C¹ cubic Hermite, ~6-8x faster ALU!)
const NOISE = NOISE_LUT_GLSL;
const COMMON = /* glsl */`
uniform float uTime, uEnergy, uBass, uMid, uHigh, uBeat, uFlare, uStrength;
uniform vec4 uW; // weights of the four pulse patterns, crossfading in turn
uniform vec3 uMood, uFog;
uniform vec3 uFigMood; // the figure's own colour: the mood, or red while it fires the beam
uniform vec3 uFocus; // the figure: light gathers round it, the rest falls back into shadow
`;

const THIGH_FIX = /* glsl */`
#ifdef USE_SKINNING
  // Volume kept round a deeply turned hip: linear-blend skinning pulls the skin shared by the
  // pelvis and a thigh in toward the thigh's axis when the thigh twists far (the inner thigh
  // pinches). Put each such vertex back at its rest distance from the axis.
  if (uFixOn > 0.5 && aFix.z > 0.001) {
    vec3 hp = aFix.x < 1.5 ? uHipL : uHipR, dr = aFix.x < 1.5 ? uDirL : uDirR;
    vec3 dd = transformed - hp; float ax = dot(dd, dr); vec3 rad = dd - ax * dr; float rl = length(rad);
    if (rl > 1e-4 && rl < aFix.y) transformed = hp + ax * dr + rad * mix(1.0, aFix.y / rl, aFix.z);
  }
#endif
`;
const THIGH_FIX_DECL = "attribute vec3 aFix; uniform float uFixOn; uniform vec3 uHipL, uDirL, uHipR, uDirR;";

/** Gold in the rally take: 20 % more grains for every further whole 1 % of rise
 *  (+1 % = 1x, +2 % = 1.2x, +3 % = 1.4x…), up to +30 % (the Korean daily limit). */
const GOLD_MAX_PCT = 30;
/** The figure's underside map for its shadow: a camera under the floor looking up. */
const FIGH_NEAR = -0.3, FIGH_FAR = 6, FIGH_R = 3.4;
const goldDensity = (pct: number) => 1 + 0.2 * Math.floor(Math.min(GOLD_MAX_PCT, Math.max(1, pct)) - 1);
type U = { value: unknown };

/** Fraction of the frame height from the view offset line to the kneeling body's base. */
const SUBJECT_BASE = 0.82;

export class DeepDive {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 600);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private finish: ShaderPass;
  private audio = new AudioLevels();
  private u: Record<string, U> = {
    uTime: { value: 0 }, uEnergy: { value: 0 }, uBass: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uBeat: { value: 0 },
    uFlare: { value: 0 }, uStrength: { value: 0 }, uHole: { value: 1 }, uPR: { value: 1 }, uDeep: { value: 0 }, uNoise2D: { value: getNoise2DTexture() }, uStepsOn: { value: 0 }, tFigH: { value: null }, uFigHMat: { value: new THREE.Matrix4() }, uFigHOn: { value: 0 }, uPxScale: { value: 1 }, uFixOn: { value: 0 }, uHipL: { value: new THREE.Vector3() }, uDirL: { value: new THREE.Vector3(0, -1, 0) }, uHipR: { value: new THREE.Vector3() }, uDirR: { value: new THREE.Vector3(0, -1, 0) }, uW: { value: new THREE.Vector4(1, 0, 0, 0) }, uSteps: { value: [new THREE.Vector4(0, 0, -99, 0), new THREE.Vector4(0, 0, -99, 0), new THREE.Vector4(0, 0, -99, 0), new THREE.Vector4(0, 0, -99, 0)] }, uFocus: { value: new THREE.Vector3(0, 1, 13) }, uMood: { value: new THREE.Color(0x3a8bff) }, uFigMood: { value: new THREE.Color(0x3a8bff) }, uFog: { value: new THREE.Color(0x02040a) },
  };
  private sharedRibMat?: THREE.MeshStandardMaterial;
  private mistMesh?: THREE.Mesh;
  private lowSpecGpu = false;
  private figHFrame = 0;
  private _ew = new Array<number>(Worlds.COUNT).fill(0);
  private _w = [0, 0, 0, 0];
  private _root: RootMotion = { x: 0, y: 0, z: 0, yaw: 0 };
  private moodTarget = new THREE.Color(0x3a8bff);
  private strengthTarget = 0;
  private figure = new THREE.Group();
  private body?: THREE.Object3D;
  private rig?: PoseRig;
  private walk?: Clip; private idle?: Clip;
  private chamber = new THREE.Group();
  private tunnelRig!: DiveTunnelRig;
  private abyss?: THREE.Mesh;
  private rain!: THREE.Mesh; private dust!: THREE.Points; private sparks!: THREE.Points;
  private ribbons = new THREE.Group();
  private worlds!: Worlds;
  private floor?: Reflector;
  /** The floor's own reflection render (Reflector's onBeforeRender), called by reflect(). */
  private reflectFloor?: (...a: Parameters<THREE.Object3D["onBeforeRender"]>) => void;
  private _frustum = new THREE.Frustum(); private _pv = new THREE.Matrix4();
  /** Render the floor's reflection, when the floor is in view, ahead of the frame itself.
   *  (Drawn from inside the frame, as Reflector does, the nested render keeps its own lights
   *  state, and every lit material then looks up its shader program twice a frame.) */
  private reflect() {
    const floor = this.floor, cam = this.camera;
    if (!floor || !this.reflectFloor || !floor.visible) return;
    cam.updateMatrixWorld(); floor.updateMatrixWorld();
    this._frustum.setFromProjectionMatrix(this._pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    if (!this._frustum.intersectsObject(floor)) return;
    this.reflectFloor(this.renderer, this.scene, cam, floor.geometry, floor.material as THREE.Material, null as unknown as THREE.Group);
  }
  private raf = 0; private last = 0; private t0 = performance.now();
  private disposed = false;
  private metricsOn = false;
  private metricsMoodOverride: number | null = null;
  private metricsFrames: number[] = [];
  private metricsJs: number[] = [];
  private metricsLastNow = 0;
  private metricsLastPush = 0;
  private metricsInitMs = 0;
  private scroll = 0;     // rain/dust scroll (m)
  private tunnelScroll = 0;
  private soft = { e: 0.2, b: 0.2, m: 0.2, h: 0.2, beat: 0 };
  private resizeObs: ResizeObserver;
  private visible = true;
  /** Drawn while the page is shown and the canvas on screen; otherwise no frames at all. */
  private onScreen = true; private shown = true;
  private io?: IntersectionObserver;
  /** Frames are drawn at most 60 times a second: a 90-144 Hz screen would otherwise draw the
   *  same slow take two or more times over. */
  private lastDraw = 0;
  private pr: number;
  private prBase = 1;
  private figH?: { rt: THREE.WebGLRenderTarget; cam: THREE.OrthographicCamera; mat: THREE.MeshDepthMaterial };
  private _cc = new THREE.Color();
  /** The scene's world matrices were brought up to date this frame (by the shadow-map render). */
  private matricesFresh = false;
  /** The rally take: render the seated figure's underside from below (body only) for the
   *  floor's contact shadow. 512 px over 6.8 m: about 1.3 cm a texel. */
  private renderFigH() {
    if (!this.skin) return;
    // The seated lotus torso/legs on the floor barely shift between 16ms frames: updating the
    // contact-shadow underside map at 30 Hz (every 2nd frame) is visually identical and halves pass cost.
    if (this.figH && (this.figHFrame++ & 1) === 1) return;
    if (!this.figH) {
      const rt = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
      const cam = new THREE.OrthographicCamera(-FIGH_R, FIGH_R, FIGH_R, -FIGH_R, 0, FIGH_FAR);
      cam.layers.set(3);
      this.skin.layers.enable(3);
      this.figH = { rt, cam, mat: new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking }) };
      this.u.tFigH.value = rt.texture;
    }
    const { rt, cam, mat } = this.figH, r = this.renderer, sc = this.scene;
    cam.position.set(0, FIGH_NEAR, RISE_Z); cam.up.set(0, 0, -1); cam.lookAt(0, 10, RISE_Z); cam.updateMatrixWorld(true);
    (this.u.uFigHMat.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const prevT = r.getRenderTarget(), prevA = r.getClearAlpha(), bg = sc.background, ov = sc.overrideMaterial;
    r.getClearColor(this._cc);
    sc.background = null; sc.overrideMaterial = mat;
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(sc, cam); this.matricesFresh = true;
    sc.background = bg; sc.overrideMaterial = ov;
    r.setRenderTarget(prevT); r.setClearColor(this._cc, prevA);
  }
  private syncPointScale() { (this.u.uPR.value as number) = this.pr; (this.u.uPxScale.value as number) = this.pr / this.prBase; }
  private static FOG_BASE = new THREE.Color(0x010206);
  private emitters: THREE.Object3D[] = [];
  private heart?: THREE.Sprite; private heartBone?: THREE.Object3D;
  private sky!: AbyssSky; private embers!: Embers;
  private gold!: GoldRain; private beam!: RedBeam; private beamL!: RedBeam; private beamM!: RedBeam; private cave!: Cave;
  private canopy!: LightCanopy;
  private snow!: MarineSnow; private lightFall!: LightFall;
  private _mid = new THREE.Vector3(); private _tR = new THREE.Vector3(); private _tL = new THREE.Vector3();
  /** The rally's size: +5 % and more, both arms rise and fire beams twice as thick and bright. */
  private risePct = 0;
  /** Up 1 % or more: the rally take (meditation, raised arm, red beam, gold rain) instead of the dive. */
  private riseMode = false;
  private goldMult = 1;
  private pelvisH = 1.02;
  private shaftVis = { value: 1 };
  private portalParts: THREE.Object3D[] = [];
  private keyLight!: THREE.PointLight; private figLight!: THREE.PointLight;
  private caveSun!: THREE.DirectionalLight; private caveFill!: THREE.HemisphereLight;
  private static _glow?: THREE.Texture;
  /** A soft radial glow (white centre, long falloff) for sprites. */
  static glowTex() {
    if (DeepDive._glow) return DeepDive._glow;
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d")!, gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.12, "rgba(255,255,255,0.55)"); gr.addColorStop(0.4, "rgba(255,255,255,0.12)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return (DeepDive._glow = t);
  }

  constructor(private canvas: HTMLCanvasElement, private quality: "high" | "medium" = "high") {
    const tCtor0 = performance.now();
    const qs = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    this.metricsOn = qs?.get("pulseMetrics") === "1";
    const qMood = this.metricsOn ? qs?.get("pulseMood") : null;
    if (qMood !== null && qMood !== undefined && qMood !== "" && Number.isFinite(Number(qMood))) {
      this.metricsMoodOverride = Number(qMood);
    }
    // Canvas MSAA is never used because all rendering goes through EffectComposer's own MSAA target;
    // disabling canvas antialias is 100% bit-identical while freeing full-screen backbuffer MSAA bandwidth/VRAM.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", alpha: false });
    // Detect genuinely low-spec GPUs (software renderers, legacy Intel HD/UHD, entry Mali/Adreno, <=4GB RAM)
    // to optimize MSAA samples/pixel-ratio cleanly without ever downgrading visual quality on capable devices.
    let lowSpecGpu = quality === "medium";
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
      const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
      if (/swiftshader|llvmpipe|software|intel\(r\)\s*(hd|uhd)\s*graphics\s*(4|5|6)\d{2}|mali-g5|mali-t|adreno\s*\(tm\)\s*(4|5|61\d)|powervr/i.test(gpuName) || devMem <= 4) {
        lowSpecGpu = true;
      }
    } catch { /* ignore */ }
    this.lowSpecGpu = lowSpecGpu;
    const dpr = window.devicePixelRatio || 1;
    this.pr = Math.min(dpr, quality === "high" ? (lowSpecGpu ? 1.5 : 2) : 1.5);
    this.renderer.setPixelRatio(this.pr);
    // point sprites are sized in device pixels, tuned at the former ratio: keep their look
    this.prBase = Math.min(dpr, quality === "high" ? 1.5 : 1);
    this.syncPointScale();
    // (Neutral keeps a saturated blue blue; ACES turns it violet)
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color(0x01030a);
    this.scene.fog = new THREE.FogExp2(0x02050d, 0.011);

    this.environment();
    this.buildFloor();
    this.buildPortal();
    this.buildChamber();
    this.buildShaft();
    this.buildTunnel();
    this.buildRain();
    this.buildRibbons();
    this.worlds = new Worlds(this.scene, this.u, COMMON, NOISE);
    this.sky = new AbyssSky(this.scene, this.u, COMMON, NOISE);
    this.snow = new MarineSnow(this.scene, this.u, COMMON, quality === "high" ? 2000 : 1100);
    this.lightFall = new LightFall(this.scene, this.u, COMMON, quality === "high" ? 130 : 80);
    this.embers = new Embers(this.scene, this.u, COMMON, quality === "high" ? 900 : 500);
    this.gold = new GoldRain(this.scene, this.u, COMMON, quality === "high" ? 8400 : 4400, goldDensity(GOLD_MAX_PCT));
    this.gold.setDensity(this.goldMult);
    this.cave = new Cave(this.scene, this.u, COMMON, NOISE, quality);
    this.beam = new RedBeam(this.scene, this.u, COMMON, DeepDive.glowTex());
    this.beamL = new RedBeam(this.scene, this.u, COMMON, DeepDive.glowTex());
    this.beamM = new RedBeam(this.scene, this.u, COMMON, DeepDive.glowTex());
    this.beam.top = this.beamL.top = this.beamM.top = CANOPY;
    this.canopy = new LightCanopy(this.scene, this.u, COMMON, NOISE);
    // Light in the mood's colour: one from the portal, one carried by the figure, so the
    // chrome ribs and the hall's walls take shape round it instead of sinking into black.
    this.keyLight = new THREE.PointLight(0x3a8bff, 0, 60, 1.6); this.keyLight.position.set(0, 1.4, 0);
    this.keyLight.matrixAutoUpdate = false; this.keyLight.updateMatrix();
    this.figLight = new THREE.PointLight(0x3a8bff, 0, 26, 1.8);
    this.scene.add(this.keyLight, this.figLight);
    // The cavern's moonlight: a cool light slanting down from the chimney, so the crags and
    // formations model in light and shadow. (Always present, dark outside the rally take:
    // switching a light on and off would recompile every lit material.)
    this.caveSun = new THREE.DirectionalLight(0xbcd2ff, 0); this.caveSun.position.set(-18, 60, 14); this.caveSun.target.position.set(4, 0, -6);
    this.caveSun.matrixAutoUpdate = false; this.caveSun.updateMatrix();
    this.caveSun.target.matrixAutoUpdate = false; this.caveSun.target.updateMatrix();
    this.caveFill = new THREE.HemisphereLight(0x6d86b8, 0x0a0f1a, 0);
    this.caveFill.matrixAutoUpdate = false; this.caveFill.updateMatrix();
    this.scene.add(this.caveSun, this.caveSun.target, this.caveFill);
    this.buildMist();
    this.loadFigure();

    // A multisampled, half-float target: smooth edges on the thin rings and ribs (the
    // canvas's own antialiasing does not reach through the post chain), no banding.
    // Use 2x MSAA on genuinely low-spec GPUs (half MSAA bandwidth) and disable MSAA on the
    // unused second ping-pong target (renderTarget2) to cut HalfFloat MSAA VRAM in half!
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: lowSpecGpu ? 2 : 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.renderTarget2.samples = 0;
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // (any NaN or infinite pixel would be smeared across the whole frame by the bloom: scrub
    // them, and cap the HDR so a hot spot cannot flood the glow. Done where the frame is read
    // — the bloom's bright pass and the finish — instead of in a full-screen pass of its own.)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.95, 0.62, 0.6);
    const hp = this.bloom.materialHighPassFilter;
    hp.fragmentShader = hp.fragmentShader.replace("vec4 texel = texture2D( tDiffuse, vUv );", `vec4 texel = texture2D( tDiffuse, vUv );
      if (!(texel.r == texel.r) || !(texel.g == texel.g) || !(texel.b == texel.b) || texel.r > 1e4 || texel.g > 1e4 || texel.b > 1e4) texel = vec4(0.0);
      texel = vec4(min(texel.rgb, vec3(10.0)), 1.0);`);
    hp.needsUpdate = true;
    this.composer.addPass(this.bloom);
    // The finish also does the output pass's work (tone mapping, sRGB): one full-screen pass fewer.
    const streakTaps = quality === "high" ? (lowSpecGpu ? 4 : 8) : 0;
    this.finish = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uFlare: this.u.uFlare, uMood: this.u.uMood, uTime: this.u.uTime, uDeep: this.u.uDeep, uRes: { value: new THREE.Vector2(1, 1) }, toneMappingExposure: { value: 1 } },
      defines: { STREAK_TAPS: streakTaps },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse; uniform float uFlare, uTime, uDeep; uniform vec3 uMood; uniform vec2 uRes; varying vec2 vUv;
        // (tone mapping is off for this material, so its functions are not in the prefix: include
        // them; the colour-space ones always are)
        #include <tonemapping_pars_fragment>
        vec3 tap(vec2 p){ vec3 c = texture2D(tDiffuse, p).rgb;
          if (!(dot(c, c) >= 0.0) || max(c.r, max(c.g, c.b)) > 1e4) return vec3(0.0);
          return min(c, vec3(10.0)); }
        void main(){
          vec2 c = vUv - 0.5; float r = length(c);
          // a whisper of chromatic aberration toward the edges
          vec2 off = c * r * 0.006;
          vec3 col = vec3(tap(vUv + off).r, tap(vUv).g, tap(vUv - off).b);
          #if STREAK_TAPS > 0
          // an anamorphic lens: the brightest lights draw a faint horizontal streak
          vec3 st = vec3(0.0); float px = 1.0 / uRes.x;
          const float STEP_SCALE = 8.0 / float(STREAK_TAPS);
          for (int i = 1; i <= STREAK_TAPS; i++) {
            float fi = float(i) * STEP_SCALE;
            float d = fi * fi * 3.0 * px, w = exp(-fi * 0.45) * STEP_SCALE;
            st += (max(tap(vUv + vec2(d, 0.0)) - 1.4, 0.0) + max(tap(vUv - vec2(d, 0.0)) - 1.4, 0.0)) * w;
          }
          col += (st * 0.5 + dot(st, vec3(0.33)) * 0.15) * (uMood * 0.5 + vec3(0.35)) * 0.06;
          #endif
          // vignette round the subject (sat low in the frame), deep at the edges
          float rs = length((vUv - vec2(0.5, 0.4)) * vec2(1.0, 1.15));
          col *= mix(1.0, 0.18 - 0.1 * uDeep, smoothstep(0.2 - 0.06 * uDeep, 0.85 - 0.12 * uDeep, rs));
          // contrast: mid-tones settle, highlights keep their punch
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col *= mix(0.62, 1.0, smoothstep(0.05, 0.9, lum));
          // split tone: deep rich sapphire shadows, crisp neutral-ice highlights (keeps cyan electric, never lavender!)
          col = mix(col, col * vec3(0.86, 0.95, 1.12), smoothstep(0.32, 0.0, lum) * 0.55);
          col = mix(col, col * vec3(0.98, 1.02, 1.04), smoothstep(0.45, 1.4, lum) * 0.25);
          // a smooth eye-friendly highlight rolloff: bright centers never clip into blinding white glare
          col = col / (1.0 + max(lum - 0.82, 0.0) * 0.55);
          col = mix(col, vec3(1.0) * 0.6 + uMood * 0.8, clamp(uFlare, 0.0, 1.0)); // the loop's flare
          // fine film grain, which also dithers away banding in the dark gradients
          float g = fract(sin(dot(vUv*uRes + fract(uTime*7.13)*91.0, vec2(12.9898, 78.233)))*43758.5453) - 0.5;
          col += g * (0.0015 + 0.012*lum); // (linear light: tiny in the darks)
          // (what the output pass did: Neutral tone mapping, then the sRGB transfer)
          gl_FragColor = sRGBTransferOETF(vec4(NeutralToneMapping(max(col, 0.0)), 1.0));
        }`,
    });
    this.finish.material.toneMapped = false;
    this.composer.addPass(this.finish);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas);
    this.resize();
    document.addEventListener("visibilitychange", this.onVis);
    if (typeof IntersectionObserver !== "undefined") {
      this.io = new IntersectionObserver(es => { this.onScreen = es.some(e => e.isIntersecting); this.onVis(); });
      this.io.observe(canvas);
    }
    this.raf = requestAnimationFrame(this.frame);
    // once the opening frames are up, compile the shaders of everything the takes will show
    setTimeout(() => this.prewarm(), 1500);
    this.metricsInitMs = Math.round(performance.now() - tCtor0);
    if (this.metricsOn) {
      this.renderer.info.autoReset = false;
      this.canvas.dataset.initMs = String(this.metricsInitMs);
      this.canvas.dataset.quality = this.quality;
      this.canvas.dataset.pr = this.pr.toFixed(2);
      if (this.metricsMoodOverride !== null) {
        this.setMood(this.metricsMoodOverride);
      }
      const qSeek = qs?.get("pulseSeek");
      if (qSeek !== null && qSeek !== undefined && qSeek !== "" && Number.isFinite(Number(qSeek))) {
        this.seek(Number(qSeek));
      }
      const qZoom = qs?.get("pulseZoom");
      if (qZoom !== null && qZoom !== undefined && qZoom !== "" && Number.isFinite(Number(qZoom))) {
        this.userZoom(Number(qZoom));
      }
      const qYaw = qs?.get("pulseYaw");
      const qPitch = qs?.get("pulsePitch");
      if ((qYaw && Number.isFinite(Number(qYaw))) || (qPitch && Number.isFinite(Number(qPitch)))) {
        this.userOrbit(Number(qYaw || 0), Number(qPitch || 0));
      }
      const qPanY = qs?.get("pulsePanY");
      if (qPanY && Number.isFinite(Number(qPanY))) {
        this.userPan(0, Number(qPanY));
      }
    }
  }

  /** Compile every material in the scene ahead of its first appearance, a few objects at a
   *  time in idle moments. Left to first use, the dive's worlds compiled as the figure reached
   *  the portal (a 0.6 s freeze there) and the rally take's on the change of take. With
   *  KHR_parallel_shader_compile the driver then builds them off the main thread. */
  private prewarm() {
    const todo: THREE.Object3D[] = [];
    const seenMat = new Set<string>();
    this.scene.traverse(o => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mat) return;
      const key = Array.isArray(mat) ? mat.map(m => m.uuid).join(",") : mat.uuid;
      if (seenMat.has(key)) return;
      seenMat.add(key);
      todo.push(o);
    });
    const r = this.renderer;
    const step = () => {
      if (this.disposed) return;
      // (compiled for where they are drawn: the composer's half-float target, which picks the
      // variant without tone mapping and in linear colour; compiled for the screen they would
      // be other programs, and the real ones would still compile on first use)
      const prev = r.getRenderTarget();
      r.setRenderTarget(this.composer.readBuffer);
      const until = performance.now() + 2.5;
      while (todo.length && performance.now() < until) {
        try { r.compile(todo.shift()!, this.camera, this.scene); } catch { /* compiled on first use instead */ }
      }
      r.setRenderTarget(prev);
      if (todo.length) setTimeout(step, 40);
    };
    step();
  }

  /** The colour of the market: the index change on arrival, a chosen stock's afterwards. */
  setMood(changePct: number | null | undefined) {
    const pct = this.metricsMoodOverride !== null ? this.metricsMoodOverride : changePct;
    const rise = typeof pct === "number" && Number.isFinite(pct) && pct >= 1;
    // (the rally take keeps the hall blue: only the figure and its beam turn red)
    moodColor(rise ? -1.2 : pct, this.moodTarget);
    // (working in linear light: the stops are authored in sRGB)
    this.moodTarget.convertSRGBToLinear();
    // Equal brightness whatever the hue: yellow and orange carry far more luminance than
    // blue, and would wash the hall white through the bloom.
    const c = this.moodTarget, lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    c.multiplyScalar(Math.min(1.1, 0.3 / Math.max(0.05, lum)));
    this.strengthTarget = moodStrength(pct);
    this.goldMult = rise ? goldDensity(pct) : 1;
    this.risePct = rise ? pct : 0;
    this.gold?.setDensity(this.goldMult);
    if (rise !== this.riseMode) {
      // a different take: start it from its beginning (it opens on a soft flare)
      this.riseMode = rise; this.t0 = performance.now(); this.camInit = false;
      this.resize();
    }
  }

  /** Jump the take to `t` seconds (checks and screenshots). */
  seek(t: number) { this.t0 = performance.now() - t * 1000; }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener("visibilitychange", this.onVis);
    this.resizeObs.disconnect(); this.io?.disconnect();
    this.scene.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; if (Array.isArray(mat)) mat.forEach(x => x.dispose()); else mat?.dispose(); });
    this.floor?.dispose(); this.figH?.rt.dispose(); this.figH?.mat.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private feet: { name: string; down: boolean }[] = [{ name: "foot_l", down: true }, { name: "foot_r", down: true }];
  private stepIdx = 0;
  private liveMix = 0;
  private avg = { all: 0.4, bass: 0.4, mid: 0.4, high: 0.3 };
  private _fv = new THREE.Vector3();
  private footsteps(T: number, fig: THREE.Object3D) {
    if (!this.rig) return;
    fig.updateMatrixWorld(true);
    for (const f of this.feet) {
      const bone = this.rig.bones.get(f.name); if (!bone) continue;
      const p = bone.getWorldPosition(this._fv), h = p.y - fig.position.y;
      // (the ankle sits ~9 cm above the sole: below 13 cm the foot is on the floor)
      const down = h < 0.13;
      if (down && !f.down) {
        const steps = this.u.uSteps.value as THREE.Vector4[];
        steps[this.stepIdx++ % 4].set(p.x, p.z, T, 0.6 + (this.u.uBass.value as number) * 0.8 + (this.u.uBeat.value as number) * 0.6);
      }
      f.down = down;
    }
  }

  private onVis = () => {
    const was = this.visible;
    this.visible = !document.hidden && this.onScreen;
    if (this.visible && !was && !this.disposed) { cancelAnimationFrame(this.raf); this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); }
  };

  private resize() {
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.pr);
    this.composer.setSize(w, h);
    // the floor's reflection at about half the frame's own pixels, in its proportions (a fixed
    // square was stretched on wide screens and wasted on phones)
    this.floor?.getRenderTarget().setSize(Math.max(256, Math.round(w * this.pr * 0.55)), Math.max(256, Math.round(h * this.pr * 0.55)));
    this.bloom.setSize(w, h);
    ((this.finish.uniforms as Record<string, { value: unknown }>).uRes.value as THREE.Vector2).set(w, h);
    this.camera.aspect = w / h;
    // Keep the rally take's exact framing; center the falling cathedral & dive scenes cleanly so
    // head-to-toe reflection, ceiling oculus, and upper portal ring all sit inside the frame!
    let lower = this.riseMode
      ? (w < h * 0.8 ? 0.09 : h < 560 ? 0.17 : 0.14)
      : (w < h * 0.8 ? 0.04 : 0.03);
    // Cinema overlays (ticker, spotlight card) cover the bottom of the frame: lift the subject so
    // its base rests above them. The body's base sits ~SUBJECT_BASE of the frame below the offset.
    if (this.bottomInset > 0) lower = Math.min(lower, (h - this.bottomInset) / h - 0.05 - SUBJECT_BASE);
    this.camera.setViewOffset(w, h, 0, -h * lower, w, h);
    this.camera.updateProjectionMatrix();
  }

  private bottomInset = 0;
  /** Pixels at the bottom of the canvas covered by overlay UI (0 = none). */
  setBottomInset(px: number) {
    const next = Math.max(0, Math.round(px));
    if (Math.abs(next - this.bottomInset) < 4) return;
    this.bottomInset = next;
    this.resize();
  }

  // ------------------------------------------------------------------ build
  /** High-contrast liquid-chrome HDR studio environment (screenshot1 & screenshot2 specular contrast). */
  private environment() {
    this.scene.environment = buildCathedralEnvironment(this.renderer);
  }

  private buildFloor() {
    const geo = new THREE.PlaneGeometry(260, 260);
    const shader = {
      uniforms: { color: { value: new THREE.Color(0x7f7f7f) }, tDiffuse: { value: null }, textureMatrix: { value: null }, ...this.u, uPortalR: { value: PORTAL_R } },
      vertexShader: /* glsl */`
        uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld;
        void main(){ vUv = textureMatrix * vec4(position,1.0); vec4 w = modelMatrix*vec4(position,1.0); vWorld = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse; uniform float uPortalR, uHole, uStepsOn; uniform vec4 uSteps[4]; varying vec4 vUv; varying vec3 vWorld;
        uniform sampler2D tFigH; uniform mat4 uFigHMat; uniform float uFigHOn;
        ${COMMON}${NOISE}
        // the seated figure's underside, seen from below: the height of its lowest point over
        // each spot of the floor (9: nothing there)
        float figH(vec2 xz){
          vec4 p = uFigHMat * vec4(xz.x, 0.0, xz.y, 1.0); vec2 st = p.xy * 0.5 + 0.5;
          if (st.x < 0.0 || st.y < 0.0 || st.x > 1.0 || st.y > 1.0) return 9.0;
          float v = texture2D(tFigH, st).r;
          return v < 1e-4 ? 9.0 : ${FIGH_NEAR.toFixed(2)} + (1.0 - v) * ${FIGH_FAR.toFixed(1)};
        }
        // How much of the floor's light the figure takes away at this spot: a crisp, dark line
        // where the body rests on the floor, a soft occlusion gathering round it (how much of the
        // sky the body hides, sampled on a spiral), and its shadow from a high light behind it, falling
        // forward toward the camera so it reads in the frontal view.
        float figShadow(vec2 xz){
          if (uFigHOn < 0.5 || abs(xz.x - uFocus.x) > ${FIGH_R.toFixed(1)} || abs(xz.y - uFocus.z) > ${FIGH_R.toFixed(1)}) return 0.0;
          float h0 = figH(xz);
          float contact = 1.0 - smoothstep(0.015, 0.16, h0);
          // (a per-pixel turn of the spiral and of the march: smooth, no stepped copies)
          float jit = fract(sin(dot(xz, vec2(12.9898, 78.233))) * 43758.5453);
          float ao = 0.0;
          const int AO_TAPS = ${this.lowSpecGpu ? 10 : 16};
          for (int i = 0; i < ${this.lowSpecGpu ? 10 : 16}; i++) {
            float fi = float(i), rad = 0.04 + 1.3 * sqrt((fi + 0.5) / float(AO_TAPS)), an = fi * 2.39996 + jit * 6.2831853;
            float h = figH(xz + vec2(cos(an), sin(an)) * rad);
            ao += 1.0 - smoothstep(rad * 0.35, rad * 1.5 + 0.08, h);
          }
          ao /= float(AO_TAPS);
          float sun = 0.0;
          const float SUN_STEP = ${(this.lowSpecGpu ? 2.66 / 9 : 0.19).toFixed(4)};
          for (int k = 0; k < ${this.lowSpecGpu ? 9 : 14}; k++) {
            float hk = (float(k) + jit) * SUN_STEP;
            float h = figH(xz + vec2(-0.22, -0.42) * hk);
            // softer the higher the part that casts it (a wide light: penumbra grows with height)
            sun = max(sun, (1.0 - smoothstep(hk - 0.1 - hk * 0.25, hk + 0.04, h)) * (1.0 - hk * 0.22));
          }
          return clamp(max(contact, ao * 1.15) + sun * 0.55 * (1.0 - contact), 0.0, 1.0);
        }
        void main(){
          float r = length(vWorld.xz);
          if (uHole > 0.5 && r < uPortalR - 0.05) discard;
          float a = atan(vWorld.z, vWorld.x);
          // Photorealistic wet obsidian-titanium mirror floor: multi-scale puddle sheen + fine water micro-ripples!
          float puddle = fbm3(vec3(vWorld.xz * 0.24, 1.3));
          float microA = n3(vec3(vWorld.xz * 2.1, uTime * 0.06)) - 0.5;
          float microB = n3(vec3(vWorld.xz * 2.1 + 7.4, uTime * 0.06)) - 0.5;
          float fineRip = n3(vec3(vWorld.xz * 6.5, uTime * 0.09)) - 0.5;
          vec2 nn = vec2(microA + fineRip * 0.35, microB + fineRip * 0.35);
          // Keep water glassy-calm right under the figure & stepping reflection for a razor-sharp silhouette!
          float still = uFigHOn > 0.5
            ? mix(0.06, 1.0, smoothstep(2.5, 16.0, length(vWorld.xz - uFocus.xz)))
            : mix(0.28, 1.0, smoothstep(1.2, 8.0, length(vWorld.xz - uFocus.xz)));
          vec4 uv = vUv; uv.xy += nn * mix(0.012, 0.032, smoothstep(0.35, 0.72, puddle)) * still * uv.w;
          vec3 refl = texture2DProj(tDiffuse, uv).rgb;

          // Subtle inlaid architectural metallic seams & concentric portal bevel rings (not a noisy bright grid!)
          float dr = abs(fract(r / 3.4 + 0.5) - 0.5) * 3.4;
          float rings = (1.0 - smoothstep(0.012, 0.045, dr)) * smoothstep(28.0, 5.0, r);
          float seg = 6.2831853 / 16.0, da = abs(fract(a / seg + 0.5) - 0.5) * seg * r;
          float seams = (1.0 - smoothstep(0.010, 0.040, da)) * smoothstep(26.0, 6.5, r) * step(uPortalR + 0.8, r);

          // Intense ice-cyan portal rim wash spilling wetly across the dark obsidian stone
          float near = exp(-max(r - uPortalR, 0.0) * 0.58) * mix(0.22, 1.0, uHole);
          float innerBevel = exp(-pow((r - (uPortalR + 0.22)) * 3.6, 2.0)) * mix(0.0, 1.35, uHole);
          float sp = uTime * (0.9 + uBass * 1.4);
          float wave = pow(max(0.0001, 0.5 + 0.5 * sin(r * 0.65 - sp)), 8.0) * (0.18 + uBass * 1.1 + uBeat * 0.7);

          vec3 base = vec3(0.002, 0.005, 0.012) * (0.55 + 0.75 * puddle);
          // Grazing wet-slate specular streaks catching the overhead oculus light
          vec3 V = normalize(cameraPosition - vWorld);
          float grazing = pow(max(0.0001, 1.0 - max(V.y, 0.001)), 3.0);
          float wetSpec = smoothstep(0.34, 0.74, puddle) * (0.35 + 0.65 * abs(fineRip * 2.0));
          vec3 oculusSheen = mix(vec3(0.04, 0.42, 0.92), vec3(0.54, 0.82, 1.0), 0.30) * wetSpec * exp(-abs(vWorld.x) * 0.18) * (0.07 + 0.16 * grazing);

          float focus = 0.22 + 0.78 * exp(-length(vWorld.xz - uFocus.xz) / 11.0);
          vec3 ice = mix(uMood * 1.1, vec3(0.45, 0.84, 1.0), 0.30);
          vec3 glow = ice * ((rings * 0.18 + seams * 0.12) * (0.05 + wave * 0.35) * focus + near * (0.24 + uEnergy * 0.32 + uBeat * 0.18) + innerBevel * (0.42 + uEnergy * 0.32));

          // Footfalls: crisp luminous ripple directly under each sole
          if (uStepsOn > 0.5) {
            for (int i = 0; i < 4; i++) {
              vec4 st = uSteps[i]; float age = uTime - st.z;
              if (age < 0.0 || age > 2.2) continue;
              float d = length(vWorld.xz - st.xy), life = 1.0 - age / 2.2;
              float ring = exp(-pow((d - age * 1.6) * 7.5, 2.0)) * life * life;
              float core = exp(-d * 6.0) * exp(-age * 3.8) * 1.1;
              glow += (ice + vec3(0.08)) * (ring * 0.65 + core) * st.w;
            }
          }
          float fres = mix(0.48, 0.72, clamp(grazing * 0.55 + (1.0 - puddle) * 0.45, 0.0, 1.0));
          float sh = figShadow(vWorld.xz), lit = 1.0 - sh * 0.92;
          float fd = length(vWorld.xz - uFocus.xz);
          vec3 pool = uFigHOn > 0.5
            ? uFigMood * (0.55 * exp(-fd / 1.8) + 0.12 * exp(-fd / 6.0)) * (0.8 + uEnergy * 0.6)
            : ice * (0.12 * exp(-fd / 1.5) + 0.03 * exp(-fd / 3.8)) * (0.75 + uEnergy * 0.25);
          vec3 col = base * lit + refl * fres * (1.0 - sh * 0.55) + (glow + pool + oculusSheen) * lit;
          float d = length(cameraPosition - vWorld);
          col = mix(col, uFog, 1.0 - exp(-d * 0.011));
          gl_FragColor = vec4(col, 1.0);
        }`,
    };
    const floor = new Reflector(geo, { clipBias: 0.003, textureWidth: 1024, textureHeight: 1024, shader });
    floor.rotation.x = -Math.PI / 2;
    floor.matrixAutoUpdate = false; floor.updateMatrix();
    const m = floor.material as THREE.ShaderMaterial;
    for (const k of Object.keys(this.u)) m.uniforms[k] = this.u[k];
    // The reflection is drawn before the frame rather than from inside it (see reflect()).
    const draw = floor.onBeforeRender.bind(floor);
    floor.onBeforeRender = () => {};
    this.reflectFloor = draw;
    this.floor = floor;
    this.scene.add(floor);
  }

  private buildPortal() {
    const ringMat = (_width: number, power: number) => new THREE.ShaderMaterial({
      uniforms: { ...this.u, uPower: { value: power } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */`${COMMON} uniform float uPower; varying vec2 vUv;
        void main(){ float a = vUv.x * 6.2831853;
          float flow = 0.65 + 0.35*sin(a*6.0 - uTime*(1.5+uMid*3.0)) * sin(a*2.0 + uTime*0.7);
          float k = uPower * flow * (1.0 + uEnergy*1.8 + uBeat*1.5 + uStrength*0.8);
          gl_FragColor = vec4(uMood * k + vec3(k*0.08), 1.0); }`,
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(PORTAL_R, 0.065, 16, 256), ringMat(0.065, 1.05));
    rim.rotation.x = -Math.PI / 2; rim.position.y = 0.03; rim.matrixAutoUpdate = false; rim.updateMatrix();
    const halo = new THREE.Mesh(new THREE.TorusGeometry(PORTAL_R + 0.45, 0.025, 12, 256), ringMat(0.025, 0.35));
    halo.rotation.x = -Math.PI / 2; halo.position.y = 0.02; halo.matrixAutoUpdate = false; halo.updateMatrix();
    const lip = new THREE.Mesh(new THREE.TorusGeometry(PORTAL_R - 0.05, 0.22, 24, 192), new THREE.MeshStandardMaterial({ color: 0x060910, metalness: 1, roughness: 0.14 }));
    lip.rotation.x = -Math.PI / 2; lip.position.y = -0.12; lip.matrixAutoUpdate = false; lip.updateMatrix();
    this.scene.add(rim, halo, lip);
    this.portalParts = [rim, halo, lip];
    // The abyss under it: pitch-black mirror void right beneath the portal rim (exact screenshot1.png contrast!),
    // transitioning into faint deep glowing sapphire bands far below.
    const abyss = new THREE.Mesh(new THREE.CylinderGeometry(PORTAL_R - 0.1, PORTAL_R - 0.6, 70, 96, 1, true), new THREE.ShaderMaterial({
      uniforms: { ...this.u }, side: THREE.BackSide, transparent: false,
      vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */`${COMMON}${NOISE} varying vec2 vUv; varying vec3 vW;
        void main(){ float depth = -vW.y; float a = vUv.x*6.2831853;
          float bands = pow(max(0.0001, 0.5+0.5*sin(depth*1.3 + uTime*(3.0+uBass*4.0))), 18.0);
          float streak = pow(max(0.0001, n3(vec3(a*7.0, depth*0.08 + uTime*0.6, 0.0))), 6.0) * 1.4;
          float fade = smoothstep(9.0, 22.0, depth) * exp(-depth*0.016);
          vec3 col = uMood * (bands*1.2 + streak*0.6) * (0.45+uEnergy*1.1) * fade + uMood * smoothstep(46.0, 68.0, depth) * 2.2;
          gl_FragColor = vec4(col + vec3(0.001,0.002,0.006), 1.0); }`,
    }));
    abyss.position.y = -35; abyss.matrixAutoUpdate = false; abyss.updateMatrix();
    this.abyss = abyss;
    const core = new THREE.Mesh(new THREE.CircleGeometry(PORTAL_R, 48), new THREE.ShaderMaterial({
      uniforms: { ...this.u }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */`${COMMON}${NOISE} varying vec2 vUv; void main(){ vec2 c=vUv-0.5; float r=length(c)*2.0; float a=atan(c.y,c.x);
        float swirl = n3(vec3(a*3.0 + r*6.0 - uTime*1.2, r*4.0, uTime*0.2));
        float k = exp(-r*3.0)*2.2 + swirl*0.5*exp(-r*1.5);
        gl_FragColor = vec4(uMood*k*(0.7+uEnergy*1.1) + vec3(k*0.12), 1.0); }`,
    }));
    // (a child of the abyss, so it goes when the abyss does: the fall passes its depth
    // later, and flying through it whited out the frame)
    core.rotation.x = -Math.PI / 2; core.position.y = -69 - abyss.position.y; core.matrixAutoUpdate = false; core.updateMatrix();
    abyss.add(core);
    this.scene.add(abyss);
  }

  /** High-gloss liquid-chrome PBR shader shared across cathedral arches, floor curbs, and dive tunnel rings. */
  private ribMaterial() {
    if (this.sharedRibMat) return this.sharedRibMat;
    this.sharedRibMat = createLiquidChromeMaterial(this.u, COMMON);
    return this.sharedRibMat;
  }

  private buildChamber() {
    buildWalkCathedral(this.chamber, this.u, COMMON, NOISE, this.ribMaterial(), PORTAL_R);
    this.chamber.matrixAutoUpdate = false;
    this.chamber.updateMatrix();
    this.scene.add(this.chamber);
  }

  /** Blazing ceiling oculus (y=9.8m, cleanly framed top-center like docs/screenshot1.png!)
   *  pouring gossamer vertical god-ray striations without milky fog washout. */
  private buildShaft() {
    const OCULUS_Y = 9.8;
    const OCULUS_R = 2.75;
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(OCULUS_R - 0.15, OCULUS_R + 0.55, OCULUS_Y, 64, 1, true),
      new THREE.ShaderMaterial({
        uniforms: { ...this.u, uShaft: this.shaftVis },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `varying vec3 vN; varying vec3 vW; varying vec2 vUv; void main(){ vUv=uv; vN = normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
        fragmentShader: /* glsl */`${COMMON}${NOISE} uniform float uShaft; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
          void main(){
            vec3 V = normalize(cameraPosition - vW);
            float face = pow(max(0.0001, abs(dot(normalize(vN), V))), 1.75);
            float a = atan(vW.z, vW.x);
            // Crisp vertical god-ray striations ONLY (zero flat opaque haze!)
            float rays = pow(max(0.0001, n3(vec3(a * 12.0, vUv.y * 1.1 + uTime * 0.22, 0.0))), 3.4) * 1.9;
            float crisp = pow(max(0.0001, 0.5 + 0.5 * sin(a * 28.0 + sin(a * 6.0) * 1.3)), 12.0) * 0.95;
            float topBoost = 0.55 + 1.45 * smoothstep(0.52, 1.0, vUv.y);
            // Fade softly above the floor so the dark circular portal hole stays pitch-black!
            float fade = smoothstep(0.06, 0.36, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
            float k = face * (rays + crisp) * topBoost * fade * (0.11 + uEnergy * 0.10 + uBeat * 0.05) * uShaft;
            vec3 col = mix(vec3(0.04, 0.46, 0.94), vec3(0.62, 0.86, 1.0), 0.20 + 0.28 * smoothstep(0.65, 1.0, vUv.y));
            gl_FragColor = vec4(col * k, 1.0);
          }`,
      }),
    );
    shaft.position.y = OCULUS_Y * 0.5;
    shaft.matrixAutoUpdate = false;
    shaft.updateMatrix();

    // Inner vertical core beam directly under the oculus center (velvety low-glare!)
    const innerShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.55, OCULUS_Y, 40, 1, true),
      new THREE.ShaderMaterial({
        uniforms: { ...this.u, uShaft: this.shaftVis },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `varying vec3 vN, vW; varying vec2 vUv; void main(){ vUv=uv; vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
        fragmentShader: /* glsl */`${COMMON}${NOISE} uniform float uShaft; varying vec3 vN, vW; varying vec2 vUv;
          void main(){
            vec3 V = normalize(cameraPosition - vW);
            float face = pow(max(0.0001, abs(dot(normalize(vN), V))), 2.4);
            float a = atan(vW.z, vW.x);
            float streak = pow(max(0.0001, n3(vec3(a * 16.0, vUv.y * 1.6 + uTime * 0.22, 1.7))), 3.0) * 1.25;
            float fade = smoothstep(0.14, 0.44, vUv.y) * (0.35 + 1.05 * smoothstep(0.55, 1.0, vUv.y));
            vec3 col = mix(vec3(0.06, 0.48, 0.94), vec3(0.64, 0.86, 1.0), 0.35);
            gl_FragColor = vec4(col * face * streak * fade * 0.085 * uShaft, 1.0);
          }`,
      }),
    );
    innerShaft.position.y = OCULUS_Y * 0.5;
    innerShaft.matrixAutoUpdate = false;
    innerShaft.updateMatrix();

    // Calm glowing circular ceiling oculus ring + soft skylight disc at y=9.8m (zero glare!)
    const top = new THREE.Mesh(
      new THREE.TorusGeometry(OCULUS_R, 0.11, 14, 96),
      new THREE.ShaderMaterial({
        uniforms: { ...this.u, uShaft: this.shaftVis },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        vertexShader: `void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `${COMMON} uniform float uShaft; void main(){ gl_FragColor = vec4(vec3(0.22, 0.62, 0.96) * (0.55 + uEnergy * 0.25) * uShaft, 1.0); }`,
      }),
    );
    top.rotation.x = Math.PI / 2;
    top.position.y = OCULUS_Y - 0.08;
    top.matrixAutoUpdate = false;
    top.updateMatrix();

    const oculusDisc = new THREE.Mesh(
      new THREE.CircleGeometry(OCULUS_R, 48),
      new THREE.ShaderMaterial({
        uniforms: { ...this.u, uShaft: this.shaftVis },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `${COMMON} uniform float uShaft; varying vec2 vUv; void main(){ float r = length(vUv - 0.5) * 2.0; float core = exp(-r * r * 2.5) * 0.52 + smoothstep(0.75, 1.0, r) * 0.22; gl_FragColor = vec4(mix(vec3(0.06, 0.46, 0.94), vec3(0.56, 0.84, 1.0), exp(-r * 2.2)) * core * uShaft, 1.0); }`,
      }),
    );
    oculusDisc.rotation.x = Math.PI / 2;
    oculusDisc.position.y = OCULUS_Y + 0.08;
    oculusDisc.matrixAutoUpdate = false;
    oculusDisc.updateMatrix();

    this.scene.add(shaft, innerShaft, top, oculusDisc);
  }

  /** Monumental sculpted liquid-chrome dive tunnel with illuminated arched gallery bays (docs/screenshot2.png!). */
  private buildTunnel() {
    this.tunnelRig = buildDiveCathedralTunnel(this.scene, this.u, COMMON, NOISE, this.ribMaterial());
  }

  /** Falling streaks of light (down in the hall, rushing up past the diver) and drifting dust. */
  private buildRain() {
    const N = this.quality === "high" ? 2600 : 1400;
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(0.035, 2.2) as unknown as THREE.InstancedBufferGeometry);
    const seed = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) { const a = Math.random() * Math.PI * 2, r = 2 + Math.sqrt(Math.random()) * 30; seed.set([Math.cos(a) * r, Math.sin(a) * r, Math.random() * 90, 0.6 + Math.random() * 0.8], i * 4); }
    g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 4)); g.instanceCount = N;
    const u = { ...this.u, uBase: { value: 0 }, uScroll: { value: 0 } };
    this.rain = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uBase, uScroll; uniform vec3 uFocus; varying vec2 vUv; varying float vA;
        void main(){ float y = uBase + mod(aSeed.z - uScroll*aSeed.w, 90.0) - 45.0;
          vec3 c = vec3(aSeed.x, y, aSeed.y);
          vec3 toCam = cameraPosition - c; toCam.y = 0.0; toCam = normalize(toCam);
          vec3 right = normalize(cross(vec3(0.0,1.0,0.0), toCam));
          vec3 p = c + right*position.x + vec3(0.0,1.0,0.0)*position.y;
          vUv = uv; vA = smoothstep(45.0, 30.0, abs(y - uBase)) * (0.5 + 0.5*aSeed.w) * (0.2 + 0.8*exp(-length(c - uFocus) / 10.0));
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.0); }`,
      fragmentShader: /* glsl */`${COMMON} varying vec2 vUv; varying float vA;
        void main(){ float x = 1.0 - abs(vUv.x*2.0-1.0); float k = x*x * pow(vUv.y, 1.5) * vA * (0.35 + uHigh*1.3 + uBeat*0.5);
          gl_FragColor = vec4((uMood*1.6 + vec3(0.15))*k, 1.0); }`,
    }));
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
    const D = 2500, dp = new Float32Array(D * 4);
    for (let i = 0; i < D; i++) { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 34; dp.set([Math.cos(a) * r, Math.random() * 90, Math.sin(a) * r, Math.random()], i * 4); }
    const dg = new THREE.BufferGeometry(); dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(D * 3), 3)); dg.setAttribute("aSeed", new THREE.BufferAttribute(dp, 4));
    this.dust = new THREE.Points(dg, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uBase, uScroll, uTime, uPxScale; varying float vA;
        void main(){ float y = uBase + mod(aSeed.y - uScroll*0.25*(0.3+aSeed.w), 90.0) - 45.0;
          vec3 p = vec3(aSeed.x + sin(uTime*0.2 + aSeed.w*30.0)*0.6, y, aSeed.z + cos(uTime*0.17 + aSeed.w*20.0)*0.6);
          vec4 mv = viewMatrix*vec4(p,1.0); gl_PointSize = (0.8 + aSeed.w*2.2) * 45.0 * uPxScale / max(1.0,-mv.z); vA = smoothstep(45.0, 25.0, abs(y-uBase)) * (0.4+aSeed.w);
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: /* glsl */`${COMMON} varying float vA; void main(){ float r=length(gl_PointCoord-0.5); if(r>0.5)discard; float k=exp(-r*r*18.0)*vA*(0.24+uMid*0.55);
        gl_FragColor = vec4((vec3(0.08,0.62,1.0)+vec3(0.20))*k, 1.0); }`,
    }));
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  /** Delicate, minimal silk-like plasma ribbon curving softly around the diver during the opening tunnel. */
  private buildRibbons() {
    const geos: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 2; k++) {
      const pts: THREE.Vector3[] = [];
      const turns = 1.15 + k * 0.25;
      const r0 = 2.3 + k * 0.85;
      const h = 4.2 + k * 1.0;
      const ph = k * Math.PI;
      for (let i = 0; i <= 96; i++) {
        const t = i / 96;
        const a = ph + t * turns * Math.PI * 2;
        const r = r0 * (0.78 + 0.28 * Math.sin(t * Math.PI));
        pts.push(new THREE.Vector3(Math.cos(a) * r, (t - 0.5) * h, Math.sin(a) * r));
      }
      const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 160, 0.011 + k * 0.004, 5, false);
      const ak = new Float32Array(g.attributes.position.count).fill(k);
      g.setAttribute("aK", new THREE.BufferAttribute(ak, 1));
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (merged) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...this.u },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        vertexShader: `attribute float aK; varying vec2 vUv; varying float vK; void main(){ vUv=uv; vK=aK; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: /* glsl */`${COMMON} varying vec2 vUv; varying float vK;
          void main(){
            float u = vUv.x;
            float sp = uTime * (1.3 + uMid * 2.0);
            float run = pow(max(0.0001, 0.5 + 0.5 * sin(u * 24.0 - sp - vK * 2.4)), 6.0);
            float sparkle = pow(max(0.0001, 0.5 + 0.5 * sin(u * 86.0 + sp * 1.1 + vK * 5.0)), 22.0);
            float ends = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.82, u);
            float k = (0.18 + run * 0.78 + sparkle * 1.15) * ends * (0.55 + uEnergy * 0.55 + uBeat * 0.25);
            vec3 c = mix(vec3(0.06, 0.56, 1.0), vec3(0.72, 0.92, 1.0), clamp(run * 0.35 + sparkle * 0.55, 0.0, 0.85));
            gl_FragColor = vec4(c * k, 1.0);
          }`,
      });
      this.ribbons.add(new THREE.Mesh(merged, mat));
    }
    this.ribbons.visible = false;
    this.scene.add(this.ribbons);
  }

  /** Soft volumetric floor mist pooling around arch bases & outer portal rim (keeps portal center dark!). */
  private buildMist() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...this.u }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */`${COMMON}${NOISE} varying vec3 vW; void main(){
        float r2 = dot(vW.xz, vW.xz);
        if (r2 >= 625.0 || r2 <= ${(PORTAL_R * PORTAL_R * 1.15).toFixed(2)}) discard;
        float r = sqrt(r2);
        float m = fbm3(vec3(vW.xz * 0.18 + vec2(uTime * 0.022, uTime * 0.014), vW.y * 0.4 + uTime * 0.04));
        float ringEnv = smoothstep(24.0, 9.0, r) * smoothstep(${(PORTAL_R + 0.5).toFixed(1)}, ${(PORTAL_R + 3.2).toFixed(1)}, r);
        float k = smoothstep(0.38, 0.84, m) * ringEnv * (0.068 + uEnergy * 0.032);
        gl_FragColor = vec4((vec3(0.06, 0.44, 0.92) * 0.7 + vec3(0.18, 0.36, 0.52)) * k, 1.0); }`,
    });
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const g = new THREE.PlaneGeometry(52, 52);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.22 + i * 0.38, 0);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (merged) {
      this.mistMesh = new THREE.Mesh(merged, mat);
      this.mistMesh.matrixAutoUpdate = false; this.mistMesh.updateMatrix();
      this.scene.add(this.mistMesh);
    }
  }

  private loadFigure() {
    new GLTFLoader().loadAsync("/3d/pulse2/energy_human.glb").then(async g => {
      if (this.disposed) return;
      const mat = new THREE.MeshStandardMaterial({ color: 0x000000, transparent: true, depthWrite: true, roughness: 1, metalness: 0 });
      const u = this.u;
      mat.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vObj;\n" + THIGH_FIX_DECL).replace("#include <skinning_vertex>", "#include <skinning_vertex>\n" + THIGH_FIX).replace("#include <project_vertex>", "vObj = transformed;\n#include <project_vertex>");
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vObj;\n${COMMON}${NOISE}`)
          .replace("#include <opaque_fragment>", /* glsl */`
            {
              // High-definition sculptural sapphire-plasma anatomy (1:1 docs/screenshot1.png & screenshot2.png!)
              vec3 N = normalize(normal);
              vec3 V = normalize(vViewPosition);
              float ndv = clamp(abs(dot(N, V)), 0.0001, 1.0);
              float fres = pow(1.0 - ndv, 2.5);
              float crispRim = pow(1.0 - ndv, 5.8);
              // Sculpted 3D anatomical muscle relief (carves out deltoids, traps, spine groove, glutes, quads, abs, calves!)
              float topKey = clamp(dot(N, normalize(vec3(0.0, 0.86, 0.42))) * 0.5 + 0.5, 0.0, 1.0);
              float sideRimL = pow(clamp(dot(N, normalize(vec3(-0.85, 0.25, 0.45))), 0.0001, 1.0), 2.4);
              float sideRimR = pow(clamp(dot(N, normalize(vec3( 0.85, 0.25, 0.45))), 0.0001, 1.0), 2.4);
              float muscleRelief = pow(ndv, 1.35) * (0.22 + 0.78 * topKey) + (sideRimL + sideRimR) * 0.42;

              // Domain-warped organic sweeping plasma meridians (graceful diagonal ribbons, NOT uniform cobweb!)
              vec3 p = vObj * 3.4;
              vec3 q = vec3(
                fbm3(p * 0.55 + vec3(0.0, -uTime * 0.35, 0.0)),
                fbm3(p * 0.55 + vec3(3.1, -uTime * 0.30, 1.7)),
                fbm3(p * 0.55 + vec3(1.4, 2.2, uTime * 0.25))
              );
              float flow = fbm3(p * 0.65 + (q - 0.5) * 1.45 + vec3(0.0, -uTime * 0.48, 0.0));
              // Primary sweeping bright cyan-white energy ribbons flowing diagonally across spine, chest & thighs
              float swirlA = sin(vObj.y * 6.2 + vObj.x * 5.5 + q.x * 5.8 - uTime * 1.0);
              float swirlB = sin(vObj.y * 9.0 - vObj.x * 6.2 + q.y * 5.0 + uTime * 0.72);
              float ribbonVein = pow(max(0.0001, 1.0 - abs(swirlA)), 14.0) * 1.4 + pow(max(0.0001, 1.0 - abs(swirlB)), 18.0) * 0.85;
              // Delicate subtle internal energy threads (kept soft so sculpted anatomy stays the hero!)
              float fineVein = pow(max(0.0001, 1.0 - abs(n3(p * 1.9 + (q - 0.5) * 1.2 + vec3(0.0, -uTime * 0.4, 0.0)) * 2.0 - 1.0)), 14.0);

              // Shift blue fall mood into rich velvety sapphire-cyan (eye-friendly, zero white glare; keeps red flush in riseMode!)
              float isBlue = step(uFigMood.r, uFigMood.b);
              vec3 figTint = mix(uFigMood, vec3(0.03, 0.46, 0.98), isBlue * 0.82);
              vec3 deepCore = figTint * vec3(0.16, 0.34, 0.68);
              vec3 midPlasma = mix(figTint * 1.25, vec3(0.22, 0.80, 1.0), isBlue * 0.48);
              vec3 hotRim = mix(figTint * 1.05, vec3(0.76, 0.94, 1.0), 0.54);

              vec3 col = deepCore * (0.30 + flow * 0.62) * (0.34 + muscleRelief * 0.84)
                + midPlasma * (ribbonVein * (1.15 + uEnergy * 0.75 + uBeat * 0.45) + fineVein * (0.28 + uEnergy * 0.25))
                + hotRim * (fres * (1.02 + uEnergy * 0.45) + crispRim * (1.52 + uBeat * 0.55));
              gl_FragColor = vec4(col, clamp(0.95 + fres * 0.05, 0.0, 1.0));
            }
            #include <opaque_fragment>`.replace("#include <opaque_fragment>", ""));
      };
      // Tight crisp electric aura halo hugging the sculpted silhouette (zero milky bloat!)
      const aura = new THREE.MeshStandardMaterial({ color: 0x000000, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      aura.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, u);
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\n" + THIGH_FIX_DECL).replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += objectNormal * 0.016;").replace("#include <skinning_vertex>", "#include <skinning_vertex>\n" + THIGH_FIX);
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>\n${COMMON}`)
          .replace("#include <opaque_fragment>", /* glsl */`
            { vec3 V = normalize(vViewPosition); float ndv = clamp(abs(dot(normalize(normal), V)), 0.0001, 1.0);
              float halo = pow(1.0 - ndv, 4.4) * smoothstep(0.0, 0.22, ndv + 0.03);
              gl_FragColor = vec4(mix(uFigMood * 1.35, vec3(0.75, 0.96, 1.0), 0.42) * halo * (0.26 + uEnergy * 0.25 + uBeat * 0.2), 1.0); }`);
      };
      const auras: [THREE.Object3D, THREE.Object3D][] = [];
      g.scene.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isMesh) { m.material = mat; m.frustumCulled = false; m.renderOrder = 4; if (m.isSkinnedMesh) { const a = m.clone(); a.material = aura; a.renderOrder = 5; auras.push([m, a]); } } });
      for (const [src, a] of auras) (src.parent ?? g.scene).add(a);
      g.scene.scale.setScalar(0.93);
      this.body = g.scene;
      this.figure.add(g.scene);
      this.rig = new PoseRig(g.scene);
      { const hr = this.rig.bones.get("hand_r"), la = this.rig.bones.get("lowerarm_r");
        if (hr && la) { g.scene.updateMatrixWorld(true); const d = hr.getWorldPosition(new THREE.Vector3()).sub(la.getWorldPosition(new THREE.Vector3())).normalize();
          this.handDir = d.applyQuaternion(hr.getWorldQuaternion(new THREE.Quaternion()).invert()); } }
      { const hl = this.rig.bones.get("hand_l"), la = this.rig.bones.get("lowerarm_l");
        if (hl && la) { g.scene.updateMatrixWorld(true); const d = hl.getWorldPosition(new THREE.Vector3()).sub(la.getWorldPosition(new THREE.Vector3())).normalize();
          this.handDirL = d.applyQuaternion(hl.getWorldQuaternion(new THREE.Quaternion()).invert()); } }
      this.buildThighFix(g.scene);
      { const pv = this.rig.bones.get("pelvis"); if (pv) { this.figure.updateMatrixWorld(true); this.pelvisH = this.figure.worldToLocal(pv.getWorldPosition(new THREE.Vector3())).y; } }
      this.emitters = ["hand_l", "hand_r", "lowerarm_l", "lowerarm_r", "upperarm_l", "upperarm_r", "head", "spine_03", "spine_02", "pelvis", "calf_l", "calf_r", "foot_l", "foot_r"]
        .map(n => this.rig!.bones.get(n)).filter((b): b is THREE.Bone => !!b);
      // a heart of light in the chest
      const chest = this.rig.bones.get("spine_03");
      if (chest) {
        const heart = new THREE.Sprite(new THREE.SpriteMaterial({ map: DeepDive.glowTex(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
        heart.renderOrder = 3; heart.scale.setScalar(0.55);
        this.heart = heart; this.scene.add(heart); this.heartBone = chest;
      }
      const [walk, idle] = await Promise.all([loadMocap("u_walk"), loadMocap("u_idle")]);
      if (walk) this.walk = { name: "walk", duration: (walk.frames / walk.fps) / 0.85, loop: true, keys: [{ t: 0, pose: {} }], mocap: walk, mocapStart: 0, mocapSpeed: 0.85, inPlace: true };
      if (idle) this.idle = { name: "idle", duration: idle.frames / idle.fps, loop: true, keys: [{ t: 0, pose: {} }], mocap: idle, mocapStart: 0, inPlace: true };
    }).catch(e => console.warn("deep dive figure", e));
    // Ultra-fine sparkling stardust motes clinging tightly around the figure's silhouette (screenshot1.png!)
    const S = 240, sp = new Float32Array(S * 4);
    for (let i = 0; i < S; i++) sp.set([Math.random() * Math.PI * 2, 0.15 + Math.random() * 1.75, 0.18 + Math.random() * 0.44, Math.random()], i * 4);
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(S * 3), 3)); sg.setAttribute("aSeed", new THREE.BufferAttribute(sp, 4));
    this.sparks = new THREE.Points(sg, new THREE.ShaderMaterial({
      uniforms: { ...this.u }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uTime, uPxScale; varying float vA;
        void main(){ float a = aSeed.x + uTime*(0.45+aSeed.w*0.7); float y = aSeed.y + sin(uTime*1.1 + aSeed.w*9.0)*0.12;
          vec3 p = vec3(cos(a)*aSeed.z, y, sin(a)*aSeed.z);
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_PointSize = (0.38+aSeed.w*0.72)*24.0*uPxScale/max(0.6,-mv.z); vA = 0.45+aSeed.w*0.55; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `${COMMON} varying float vA; void main(){ float r=length(gl_PointCoord-0.5); if(r>0.5)discard; float k=exp(-r*r*26.0)*vA*(0.55+uHigh*1.1+uBeat*0.5);
        gl_FragColor = vec4((uFigMood*1.4+vec3(0.45,0.65,0.85))*k, 1.0); }`,
    }));
    this.sparks.frustumCulled = false;
    this.figure.add(this.sparks);
    this.scene.add(this.figure);
  }

  // ------------------------------------------------------------------ animate
  private pose: Pose = {}; private root: RootMotion = { x: 0, y: 0, z: 0, yaw: 0 };
  private camPos = new THREE.Vector3(); private camLook = new THREE.Vector3(); private camInit = false; private lastT = 0;
  private tmpA: Pose = {}; private tmpB: Pose = {}; private tmpC: Pose = {};
  private camRoll = 0;
  private _cp = new THREE.Vector3(); private _cl = new THREE.Vector3(); private _cf = new THREE.Vector3();
  /** The views of the fall, in cylinder coordinates round the diver (th from +z, y up,
   *  `ly` the look point's height): `q` 0..1 through the shot, `s` seconds into the shot.
   *  The body falls head down, so "above" is behind its feet and "below" is ahead of it. */
  private shot(i: number, q: number, s: number) {
    const k = ((i % 6) + 6) % 6, e = smooth(q);
    switch (k) {
      // 0. Hero Concept Shot (1:1 docs/screenshot2.png!):
      //    Mathematically framed with blazing circular portal ring cleanly at top-center (zero occlusion!),
      //    huge wide-winged frontal diver dead-center (~48% height), concentric chrome arcade tunnel rings,
      //    floating crystal shards, orbital plasma ribbons, and radiant vortex core at bottom-center!
      case 0: return { r: lerp(3.75, 3.50, e), th: lerp(-0.03, 0.06, e), y: lerp(2.75, 2.55, e), ly: lerp(-0.48, -0.60, e), f: lerp(63, 60, e), roll: 0 };
      // 1. Hero close-up portrait orbiting around the outstretched arms & luminous plasma veins
      case 1: return { r: 4.8, th: 0.75 + s * 0.06, y: 0.5 - 0.5 * e, ly: -0.65, f: 46, roll: 0.03 };
      // 2. Dramatic low-upward hero shot looking back up at the diver plunging straight toward the lens
      case 2: return { r: 3.1 + 0.5 * e, th: 2.3 + s * 0.07, y: -4.2 + 1.2 * e, ly: 0.4, f: 62, roll: -0.05 };
      // 3. Push-in from wide chrome tunnel cathedral right into a bold torso & anatomy close-up
      case 3: return { r: 6.0 - 2.6 * e, th: 3.6 - s * 0.05, y: 0.2 + 0.8 * e, ly: -0.8, f: 58 - 10 * e, roll: 0.03 };
      // 4. Graceful spiral crane around the diver showcasing both the upper portal ring & lower vortex
      case 4: return { r: 4.3, th: 4.8 + e * 2.4, y: lerp(-2.6, 2.4, e), ly: lerp(0.2, -1.8, e), f: 56, roll: 0.025 * Math.sin(e * 3.14) };
      // 5. High behind the pointed feet gazing straight down past the wide arms into the blazing vortex core
      default: return { r: 2.2, th: 5.9 + s * 0.035, y: 3.1 - 0.35 * e, ly: -5.2, f: 68, roll: 0.04 * Math.sin(s * 0.2) };
    }
  }
  // Pure anatomical 58° wrist dorsiflexion (0° axial wrist twist, 0° ulnar/radial break — solved
  // directly from energy_human.glb's orthogonal wrist hinge axis so the palm opens smoothly to the sky).
  static PALM_UP: [number, number, number] = [-40, -26.3, -32.4];
  static PALM_UP_L: [number, number, number] = [-40, 26.3, 32.4];
  // Expressive sculpted fingers for open-palm diving & energy offering (soft organic cascade + open thumb).
  private static FINGERS_R: Pose = {
    index_01_r: [2.9, -8.6, -4.4], index_02_r: [3.8, 4.8, 5.3], index_03_r: [2.9, 3.6, 3.9],
    middle_01_r: [-0.6, -3.6, -2.6], middle_02_r: [4.7, 6.1, 6.7], middle_03_r: [3.8, 4.8, 5.3],
    ring_01_r: [-1.8, 5.6, 2.4], ring_02_r: [7.2, 10, 10.9], ring_03_r: [5.6, 7.4, 8.1],
    pinky_01_r: [-3.5, 13.3, 5.3], pinky_02_r: [8.6, 12.7, 13.8], pinky_03_r: [6.4, 8.7, 9.5],
    thumb_01_r: [5, -14.7, -8.1], thumb_02_r: [1.4, -7.3, -4.2], thumb_03_r: [2, 2.4, 2.6],
  };
  private static FINGERS_L: Pose = {
    index_01_l: [2.9, 8.6, 4.4], index_02_l: [3.8, -4.8, -5.3], index_03_l: [2.9, -3.6, -3.9],
    middle_01_l: [-0.6, 3.6, 2.6], middle_02_l: [4.7, -6.1, -6.7], middle_03_l: [3.8, -4.8, -5.3],
    ring_01_l: [-1.8, -5.6, -2.4], ring_02_l: [7.2, -10, -10.9], ring_03_l: [5.6, -7.4, -8.1],
    pinky_01_l: [-3.5, -13.3, -5.3], pinky_02_l: [8.6, -12.7, -13.8], pinky_03_l: [6.4, -8.7, -9.5],
    thumb_01_l: [5, 14.7, 8.1], thumb_02_l: [1.4, 7.3, 4.2], thumb_03_l: [2, -2.4, -2.6],
  };
  private static DIVE: Pose = {
    // Iconic wide-winged head-first plunge matching docs/screenshot2.png:
    // arms spread gracefully wide outward & slightly back (~55° V-wings), open palms with splayed fingers,
    // legs cleanly pressed together with pointed toes aimed straight up toward the blazing portal ring!
    upperarm_l: [-8, 12, 16], upperarm_r: [-8, -12, -16], lowerarm_l: [-6, 0, 5], lowerarm_r: [-6, 0, -5],
    clavicle_l: [0, 0, 6], clavicle_r: [0, 0, -6], spine_01: [-2, 0, 0], spine_02: [-4, 0, 0], spine_03: [-4, 0, 0], neck: [-6, 0, 0], head: [-10, 0, 0],
    thigh_l: [2, 0, -7.5], thigh_r: [2, 0, 7.5], calf_l: [2, 0, 0], calf_r: [2, 0, 0], foot_l: [44, 0, 0], foot_r: [44, 0, 0],
    ...DeepDive.FINGERS_L,
    ...DeepDive.FINGERS_R,
  };
  // At the rim: the arms open a little from the sides, chest lifted, chin up toward the light.
  private static PREP: Pose = {
    upperarm_l: [-6, 4, 16], upperarm_r: [-6, -4, -16], lowerarm_l: [-12, 0, 0], lowerarm_r: [-12, 0, 0],
    clavicle_l: [0, 0, 4], clavicle_r: [0, 0, -4], spine_02: [-4, 0, 0], spine_03: [-5, 0, 0], neck: [-4, 0, 0], head: [-8, 0, 0],
  };
  // Gathering to spring: knees bent, hips back, arms swung behind.
  private static CROUCH: Pose = {
    spine_01: [12, 0, 0], spine_02: [8, 0, 0], spine_03: [4, 0, 0], head: [6, 0, 0],
    thigh_l: [-28, 0, -2], thigh_r: [-28, 0, 2], calf_l: [48, 0, 0], calf_r: [48, 0, 0], foot_l: [-20, 0, 0], foot_r: [-20, 0, 0],
    upperarm_l: [38, 0, 10], upperarm_r: [38, 0, -10], lowerarm_l: [-14, 0, 0], lowerarm_r: [-14, 0, 0],
  };
  // The fall's shapes. A wide star: arms high and open, legs parted.
  private static STAR: Pose = {
    upperarm_l: [-8, 6, 62], upperarm_r: [-8, -6, -62], lowerarm_l: [-10, 0, 0], lowerarm_r: [-10, 0, 0],
    clavicle_l: [0, 0, 10], clavicle_r: [0, 0, -10], spine_02: [-6, 0, 0], spine_03: [-6, 0, 0], neck: [-6, 0, 0], head: [-10, 0, 0],
    thigh_l: [2, 0, 14], thigh_r: [4, 0, -14], calf_l: [12, 0, 0], calf_r: [8, 0, 0], foot_l: [30, 0, 0], foot_r: [30, 0, 0],
  };
  // Streamlined: arms swept forward past the head toward the depths, body long.
  private static REACH: Pose = {
    upperarm_l: [-70, 0, 70], upperarm_r: [-70, 0, -70], lowerarm_l: [-8, 0, 0], lowerarm_r: [-8, 0, 0],
    clavicle_l: [0, 0, 12], clavicle_r: [0, 0, -12], spine_01: [-2, 0, 0], spine_02: [-3, 0, 0], neck: [-14, 0, 0], head: [-16, 0, 0],
    thigh_l: [2, 0, -1], thigh_r: [2, 0, 1], calf_l: [4, 0, 0], calf_r: [4, 0, 0], foot_l: [34, 0, 0], foot_r: [34, 0, 0],
  };
  // A loose half-curl: knees drawn up, arms soft round them.
  private static CURL: Pose = {
    spine_01: [12, 0, 0], spine_02: [10, 0, 0], spine_03: [6, 0, 0], neck: [6, 0, 0], head: [6, 0, 0],
    thigh_l: [-42, 0, 4], thigh_r: [-36, 0, -4], calf_l: [70, 0, 0], calf_r: [62, 0, 0], foot_l: [22, 0, 0], foot_r: [22, 0, 0],
    upperarm_l: [-38, 0, 22], upperarm_r: [-34, 0, -22], lowerarm_l: [-55, 0, 0], lowerarm_r: [-50, 0, 0],
  };

  private frame = (now: number) => {
    if (this.disposed || !this.visible) return;
    this.raf = requestAnimationFrame(this.frame);
    // at most 60 frames a second, evenly (a 120 Hz screen draws every other refresh, 90 Hz two in three)
    const STEP = 1000 / 60;
    if (this.lastDraw && now - this.lastDraw < STEP - 2) return;
    this.lastDraw = this.lastDraw && now - this.lastDraw < STEP * 2 ? this.lastDraw + STEP : now;
    // (a long stall — shaders compiling as a take first appears — holds the take rather than
    // skipping it: the meditation must not be lost to a compile)
    if (this.last && now - this.last > 250) this.t0 += now - this.last - 16;
    const dt = Math.min(0.05, Math.max(0.001, (now - (this.last || now)) / 1000)); this.last = now;
    const T = (now - this.t0) / 1000, t = T % LOOP;
    this.audio.update(dt, T);
    const a = this.audio.v, u = this.u;
    (u.uTime.value as number) = T;
    // (the equaliser modulates the light; it must never flood it: about half its range is used,
    // and the floor of the music's level is taken out so a loud passage is not a white-out)
    const lift = (x: number) => Math.max(0, x - 0.18) / 0.82;
    // Music off: a steady base glow with a slow breath and a gentle heartbeat, so the
    // scene never goes dark; music on blends in over a couple of seconds.
    this.liveMix += ((this.audio.live ? 1 : 0) - this.liveMix) * (1 - Math.exp(-dt * 1.2));
    const breath = 0.5 + 0.5 * Math.sin(T * 0.9), hbp = (T * 0.75) % 1, heart = Math.exp(-Math.pow(hbp * 9, 2)) + 0.6 * Math.exp(-Math.pow((hbp - 0.2) * 9, 2));
    const base = { e: 0.22 + 0.08 * breath, b: 0.24 + 0.1 * breath, m: 0.2 + 0.06 * Math.sin(T * 0.6), h: 0.2, beat: heart * 0.25 };
    const L = this.liveMix, mixv = (x: number, y: number) => x * (1 - L) + y * L;
    // Follow the music by its movement, not its loudness: each band against its own
    // slow average (a few seconds), so every swell and hit shows at once, on a quiet
    // track as on a loud one, without the frame washing out.
    const avg = this.avg, ka = 1 - Math.exp(-dt / 3.5);
    avg.all += (a.all - avg.all) * ka; avg.bass += (a.bass - avg.bass) * ka; avg.mid += (a.mid - avg.mid) * ka; avg.high += (a.high - avg.high) * ka;
    const dyn = (x: number, m: number, g: number) => Math.min(1, Math.max(0, 0.35 + (x - m) * g));
    const live = { e: 0.08 + dyn(a.all, avg.all, 2.6) * 0.5 + lift(a.all) * 0.08, b: 0.06 + dyn(a.bass, avg.bass, 2.4) * 0.7,
      m: 0.06 + dyn(a.mid, avg.mid, 2.6) * 0.6, h: 0.05 + dyn(a.high, avg.high, 3.0) * 0.6, beat: Math.min(1, a.beat * 1.1) };
    // easy on the eyes over a long watch: the light swells and settles with the music rather
    // than flashing on every hit (bands eased, the beat smaller, rising fast and fading slowly)
    const sf = this.soft, ks = 1 - Math.exp(-dt * 5), kb = mixv(base.beat, live.beat) * 0.55;
    sf.e += (mixv(base.e, live.e) - sf.e) * ks; sf.b += (mixv(base.b, live.b) - sf.b) * ks; sf.m += (mixv(base.m, live.m) - sf.m) * ks; sf.h += (mixv(base.h, live.h) - sf.h) * ks;
    sf.beat = kb > sf.beat ? sf.beat + (kb - sf.beat) * (1 - Math.exp(-dt * 14)) : sf.beat + (kb - sf.beat) * (1 - Math.exp(-dt * 3));
    u.uEnergy.value = sf.e; u.uBass.value = sf.b; u.uMid.value = sf.m; u.uHigh.value = sf.h; u.uBeat.value = sf.beat;
    (u.uMood.value as THREE.Color).lerp(this.moodTarget, 1 - Math.exp(-dt * 1.4));
    u.uStrength.value = lerp(u.uStrength.value as number, this.strengthTarget, 1 - Math.exp(-dt * 1.4));
    const fogC = (u.uFog.value as THREE.Color).copy(u.uMood.value as THREE.Color).multiplyScalar(0.035).add(DeepDive.FOG_BASE);
    (this.scene.fog as THREE.FogExp2).color.copy(fogC);
    // Keep deep obsidian clarity in both the cathedral hall & dive tunnel (zero pale milky fog wash!)
    (this.scene.fog as THREE.FogExp2).density = this.riseMode ? 0.0055 : 0.0055 + 0.0035 * (u.uDeep.value as number);
    (this.scene.background as THREE.Color).copy(fogC).multiplyScalar(0.5);
    (u.uFigHOn.value as number) = this.riseMode && this.skin ? 1 : 0;
    if (this.riseMode) { if (this.floor) this.floor.visible = true; this.riseFrame(T, dt); this.renderFigH(); this.post(T % RISE_LOOP, RISE_LOOP, dt, false); return; }
    this.gold.update(-1, 0); this.beam.update(this._fv, -1, 0, 0); this.beamL.update(this._fv, -1, 0, 0); this.beamM.update(this._fv, -1, 0, 0); this.canopy.update(this._fv, -1, 0); this.rain.visible = true; this.shaftVis.value = 1;
    this.chamber.visible = true; this.cave.update(false, 0, 0);
    // Hero scale: commanding ~50% height in walk (1.36) and bold ~50% height in dive (1.52) matching screenshot1 & screenshot2!
    const figScale = lerp(1.36, 1.52, smooth((t - 20.0) / 4.0));
    this.figure.scale.setScalar(figScale);
    this.caveSun.intensity = 0; this.caveFill.intensity = 0;
    (u.uHole.value as number) = 1; for (const o of this.portalParts) o.visible = true;
    this.legFill(0); this.updateThighFix(false);
    (u.uFigMood.value as THREE.Color).copy(u.uMood.value as THREE.Color);

    // ---- the take
    const fig = this.figure, cam = this.camera;
    // The walk keeps the capture's stride: speed = stride length x playback rate, so the feet
    // never slide. ~10.7s stately walk across the grand cathedral runway (seamless loop duration!).
    const WALK_RATE = 0.56, WALK_SPEED = 1.05 * WALK_RATE * 1.36;
    const zStart = 13.6, zEdge = PORTAL_R + 0.85;
    const WALK0 = 1.5, WALK1 = WALK0 + (zStart - zEdge) / WALK_SPEED, EDGE1 = WALK1 + 4.5, FALL1 = EDGE1 + 5.5, G = 1.65;
    let figY = 0, figZ = zStart, figTilt = 0, diveMix = 0;
    const drop = (x: number) => -Math.pow(Math.max(0, x), 2) * G * 0.5;
    if (t < WALK0) figZ = zStart;
    else if (t < WALK1) figZ = lerp(zStart, zEdge, (t - WALK0) / (WALK1 - WALK0));
    else if (t < EDGE1) figZ = zEdge;
    else if (t < FALL1) { const k = (t - EDGE1) / (FALL1 - EDGE1); figZ = lerp(zEdge, 0.0, smooth(k * 1.5)); figY = drop(t - EDGE1 - 1.1); figTilt = smooth((t - EDGE1 - 0.7) / 4.0) * Math.PI; diveMix = smooth((t - EDGE1 - 0.25) / 3.2); }
    else { figZ = 0.0; figY = drop(FALL1 - EDGE1 - 1.1) - (t - FALL1) * 0.25; figTilt = Math.PI; diveMix = 1; }
    const walking = t >= WALK0 && t < WALK1;
    // At the edge: it stands, breathes, opens its arms and lifts its chest toward the light,
    // then sinks into a crouch with the arms swung back, and springs out over the portal.
    const prepMix = smooth((t - (WALK1 + 1.0)) / 2.2) * (1 - smooth((t - (EDGE1 - 0.85)) / 0.55));
    const crouchMix = smooth((t - (EDGE1 - 1.05)) / 0.75) * (1 - smooth((t - (EDGE1 + 0.05)) / 0.45));
    figY -= crouchMix * 0.11;
    // the spring: a lift off the floor as the legs extend
    if (t >= EDGE1 && t < EDGE1 + 1.4) figY += Math.sin(Math.PI * (t - EDGE1) / 1.4) * 0.42;
    fig.position.set(0, figY, figZ);
    fig.rotation.set(0, Math.PI, 0);
    if (figTilt > 0) { fig.rotation.x = -figTilt; fig.position.y += Math.sin(Math.min(figTilt, Math.PI) / 2) * 1.18; }
    if (t >= FALL1) {
      // Hold iconic frontal symmetry facing straight toward the camera during Shot 0 (screenshot2.png!),
      // then ease into a slow majestic zero-gravity drift in later shots.
      const tf = t - FALL1, drift = smooth((tf - 24) / 14);
      fig.rotation.x = -Math.PI + 0.04 * Math.sin(tf * 0.25) + drift * (0.12 * Math.sin(tf * 0.13) + 0.04 * Math.sin(tf * 0.31 + 1.1));
      fig.rotation.y = Math.PI + 0.05 * Math.sin(tf * 0.21) + drift * ((tf - 24) * 0.075 + 0.28 * Math.sin(tf * 0.05));
      fig.rotation.z = 0.03 * Math.sin(tf * 0.18 + 1.0) + drift * (0.08 * Math.sin(tf * 0.09 + 1.0));
    }
    if (this.rig) {
      const r = this._root; r.x = 0; r.y = 0; r.z = 0; r.yaw = 0;
      if (this.walk && this.walk.mocap) {
        // Exact seamless cycle duration matching WALK_RATE (frame 32 === frame 0 -> zero 2nd-step pop!)
        this.walk.mocapSpeed = WALK_RATE;
        this.walk.duration = ((this.walk.mocap.frames - 1) / this.walk.mocap.fps) / WALK_RATE;
        sample(this.walk, t - WALK0, this.tmpA, r);
      } else for (const k in this.tmpA) delete this.tmpA[k];
      if (this.idle) sample(this.idle, T, this.tmpB, r); else for (const k in this.tmpB) delete this.tmpB[k];
      // walk -> stand eased over a stride, stand -> dive over the fall's first seconds
      const standMix = t < WALK0 ? 1 : t < WALK1 - 1.0 ? 0 : smooth((t - (WALK1 - 1.0)) / 1.4);
      // In the fall the body moves through a slow cycle of shapes: the swan, a wide star,
      // arms streamlined toward the depths, a loose half-curl, back to the swan.
      let divePose = DeepDive.DIVE;
      if (t >= FALL1) {
        const cyc = [DeepDive.DIVE, DeepDive.STAR, DeepDive.REACH, DeepDive.CURL], HOLD = 19, BL = 7;
        const tf = t - FALL1, i = Math.floor(tf / HOLD), w = smooth(((tf % HOLD) - (HOLD - BL)) / BL);
        divePose = blend(this.tmpC, [{ pose: cyc[i % 4], w: 1 - w }, { pose: cyc[(i + 1) % 4], w }]);
      }
      blend(this.pose, [
        { pose: this.tmpA, w: (walking || t < WALK1 + 0.5 ? 1 - standMix : 0) * (1 - diveMix) + 1e-6 },
        { pose: this.tmpB, w: standMix * (1 - diveMix) * (1 - prepMix) * (1 - crouchMix) },
        { pose: DeepDive.PREP, w: prepMix * (1 - diveMix) * (1 - crouchMix) },
        { pose: DeepDive.CROUCH, w: crouchMix * (1 - diveMix) },
        { pose: divePose, w: diveMix }]);
      // drifting while it falls: arms float, legs part a little, slow and uneven
      if (diveMix > 0.01) {
        const add = (k: string, x: number, y: number, z: number) => { const o = this.pose[k] ?? (this.pose[k] = [0, 0, 0]); o[0] += x * diveMix; o[1] += y * diveMix; o[2] += z * diveMix; };
        // the captured walk's wrist bend must not carry into the dive
        for (const h of ["hand_l", "hand_r"]) { const o = this.pose[h]; if (o) { o[0] *= 1 - diveMix; o[1] *= 1 - diveMix; o[2] *= 1 - diveMix; } }
        const s1 = Math.sin(T * 0.55), s2 = Math.sin(T * 0.43 + 1.3), s3 = Math.sin(T * 0.31 + 2.1);
        add("upperarm_l", s1 * 6, 0, s2 * 9); add("upperarm_r", -s2 * 5, 0, -s1 * 9);
        add("lowerarm_l", s3 * 5, 0, 0); add("lowerarm_r", -s1 * 5, 0, 0);
        add("hand_l", 0, 0, s2 * 6); add("hand_r", 0, 0, -s3 * 6);
        add("thigh_l", s3 * 4, 0, -2 - s1 * 2); add("thigh_r", -s3 * 4, 0, 2 + s2 * 2);
        add("calf_l", Math.max(0, s2) * 6, 0, 0); add("calf_r", Math.max(0, s1) * 6, 0, 0);
        add("spine_02", s1 * 2, s2 * 2, 0); add("head", s3 * 3, s1 * 4, 0);
      }
      // breathing at the edge: the chest rises and falls
      if (prepMix > 0.01) { const br = Math.sin(T * 1.4) * prepMix; const o = this.pose.spine_03 ?? (this.pose.spine_03 = [0, 0, 0]); o[0] -= br * 2.5; }
      this.rig.apply(this.pose);
    }
    // footfalls: a sole reaching the floor fires a pulse there
    if (this.body && walking || (this.body && t < WALK1 + 1)) this.footsteps(T, fig);
    // the spring off the edge leaves a shock on the floor
    if (this.body && t >= EDGE1 && this.lastT < EDGE1 && t - this.lastT < 1) { const s = this.u.uSteps.value as THREE.Vector4[]; s[this.stepIdx++ % 4].set(0, zEdge - 0.2, T, 1.5); }

    (u.uFocus.value as THREE.Vector3).set(fig.position.x, fig.position.y + (figTilt > 1.5 ? -1.15 : 1.15), fig.position.z);
    // ---- camera
    const figPos = fig.position;
    const pos = this._cp.set(0, 0, 0), look = this._cl.set(0, 0, 0);
    let fov = 56, roll = 0;
    if (t < WALK1) {
      // Wide majestic opening establishing the ENTIRE cathedral hall (arches, arcade, curbs, oculus),
      // then smoothly gliding closer to hero framing as the figure walks ~10.7s toward the portal!
      const k = Math.max(0, (t - WALK0) / Math.max(0.01, WALK1 - WALK0));
      pos.set(lerp(0.28, 0.0, smooth(k)) + Math.sin(k * 2.0) * 0.14, lerp(2.25, 1.50, smooth(k)), figZ + lerp(7.8, 4.65, smooth(k)));
      look.set(0, lerp(2.65, 2.05, smooth(k)), figZ - 11.5);
      fov = lerp(63, 56, smooth(k));
      roll = -0.01 * Math.sin(k * 2.0);
    } else if (t < EDGE1) {
      // Smoothly arcs slightly right & rises to reveal the abyss portal glowing right at the figure's feet
      const k = smooth((t - WALK1) / (EDGE1 - WALK1));
      pos.set(lerp(0.0, 2.6, k), lerp(1.50, 2.45, k) + smooth((t - (EDGE1 - 1.5)) / 1.5) * 1.15, lerp(zEdge + 4.65, zEdge + 3.6, k));
      look.set(0, lerp(2.05, 0.85, k), lerp(zEdge - 11.5, zEdge - (cam.aspect < 0.8 ? 1.2 : 2.6), k));
      fov = lerp(56, 52, k);
      roll = 0.022 * k;
    } else if (t < FALL1 + 3.5) {
      // The leap: smoothly glides over the portal rim and settles straight into Shot 0 (docs/screenshot2.png!)
      const k = smooth((t - EDGE1) / (FALL1 + 3.5 - EDGE1));
      const F = this._cf.set(0, figPos.y - 1.1, figPos.z);
      const bz = (a: number, c1: number, c2: number, d: number) => { const m = 1 - k; return m * m * m * a + 3 * m * m * k * c1 + 3 * m * k * k * c2 + k * k * k * d; };
      const s0 = this.shot(0, 0, 0);
      pos.set(bz(2.8, 2.6, 1.4, Math.sin(s0.th) * s0.r), bz(3.8, 6.2, 4.6, s0.y), bz(3.6, 3.4, 3.8, Math.cos(s0.th) * s0.r)).add(F);
      const under = smooth((-F.y - 0.2) / 1.8) * (1 - smooth((-pos.y - 10) / 6));
      const rr = Math.hypot(pos.x, pos.z), maxR = lerp(99, PORTAL_R + 0.6, under);
      if (rr > maxR) { pos.x *= maxR / rr; pos.z *= maxR / rr; }
      look.set(0, lerp(0.5, s0.ly, smooth((k - 0.3) / 0.7)), 0).add(F);
      fov = lerp(52, s0.f, k);
      roll = lerp(0.025, 0, k);
    } else {
      // Six hero views of the abyssal dive, cycling smoothly every 14 s alongside changing worlds!
      const tf = t - (FALL1 + 3.5), F = this._cf.set(0, figPos.y - 1.1, figPos.z);
      const HOLD = 14, BLEND = 4, idx = Math.floor(tf / HOLD), within = tf - idx * HOLD;
      const A = this.shot(idx, Math.min(1, within / (HOLD - BLEND)), Math.min(within, HOLD - BLEND)), B = this.shot(idx + 1, 0, 0), b = smooth((within - (HOLD - BLEND)) / BLEND);
      let dth = B.th - A.th; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
      const th = A.th + dth * b, y = lerp(A.y, B.y, b);
      const r = lerp(A.r, B.r, b) + Math.sin(Math.PI * b) * Math.min(2.6, Math.abs(A.y - B.y) * 0.32);
      pos.set(Math.sin(th) * r, y, Math.cos(th) * r).add(F);
      look.set(0, lerp(A.ly, B.ly, b), 0).add(F);
      fov = lerp(A.f, B.f, b); roll = lerp(A.roll, B.roll, b);
    }
    // a living, hand-held camera: slow layered drift, never a shake
    const hh = smooth(t / 3) * (t >= FALL1 ? 1 : 0.5);
    pos.x += hh * (Math.sin(T * 0.37) * 0.14 + Math.sin(T * 0.91 + 1.3) * 0.04);
    pos.y += hh * (Math.sin(T * 0.29 + 0.7) * 0.10 + Math.sin(T * 0.83) * 0.03);
    pos.z += hh * (Math.sin(T * 0.33 + 2.1) * 0.14 + Math.sin(T * 0.77 + 0.4) * 0.04);
    look.x += hh * Math.sin(T * 0.23 + 0.5) * 0.08; look.y += hh * Math.sin(T * 0.19) * 0.06;
    roll += hh * Math.sin(T * 0.17 + 0.9) * 0.012;
    // eased camera: no jitter, even across the crossfades
    if (!this.camInit || Math.abs(t - this.lastT) > 1) { this.camPos.copy(pos); this.camLook.copy(look); this.camRoll = roll; this.camInit = true; }
    this.lastT = t;
    const kc = 1 - Math.exp(-dt * 3.0);
    this.camPos.lerp(pos, kc); this.camLook.lerp(look, kc); this.camRoll += (roll - this.camRoll) * kc;
    this.placeCam(dt);
    // (very wide, short frames — phones held sideways — draw in closer so the figure reads)
    fov *= cam.aspect > 1.9 ? 0.8 : 1;
    // the lens breathes with the kick drum, a hair
    fov -= (u.uBeat.value as number) * 0.25 * (t >= FALL1 ? 1 : 0.4);
    cam.fov += (fov - cam.fov) * kc; cam.updateProjectionMatrix();

    // Keep heart sprite ultra-subtle in walk/dive so sculpted crystal muscle anatomy & veins stay crisp!
    const mood = u.uMood.value as THREE.Color;
    if (this.heart && this.heartBone) {
      this.heart.visible = false;
    }
    this.keyLight.color.copy(mood); this.keyLight.intensity = (62 + (u.uEnergy.value as number) * 58 + (u.uBeat.value as number) * 28) * (1 - smooth((t - EDGE1) / 6));
    this.figLight.color.copy(mood); this.figLight.position.copy(fig.position).add(this._fv.set(0, figTilt > 1.5 ? -1.1 : 1.3, 0));
    this.figLight.intensity = 22 + (u.uEnergy.value as number) * 26;

    // ---- dive environment
    const diving = t > EDGE1 + 0.8;
    // Graceful, slow-motion zero-gravity plunge (easy on the eyes, never dizzying!)
    const fallSpeed = diving ? 2.0 * smooth((t - EDGE1 - 0.8) / 5.5) + (u.uBass.value as number) * 0.65 : 0;
    this.tunnelScroll += fallSpeed * dt;
    const camY = cam.position.y;
    // Hide the upper walk hall, its cylindrical gallery wall, floor mist, light shaft & 70m portal shaft
    // cleanly once diving so zooming all the way out NEVER reveals floating cylinders overhead!
    const inDive = t > FALL1 - 0.5;
    if (this.abyss) this.abyss.visible = t < EDGE1 + 2.8;
    if (this.mistMesh) this.mistMesh.visible = !inDive && camY > -8;
    this.chamber.visible = !inDive;
    this.shaftVis.value = inDive ? 0 : 1;
    if (this.floor) this.floor.visible = !inDive;
    for (const o of this.portalParts) o.visible = !inDive;
    // rain/dust: down through the hall; once falling, drifting slowly up past the diver
    const rainSpeed = t < EDGE1 ? 3.8 : -(fallSpeed * 0.65 + 0.85);
    this.scroll += rainSpeed * dt;
    const ru = (this.rain.material as THREE.ShaderMaterial).uniforms;
    ru.uScroll.value = this.scroll; ru.uBase.value = Math.max(camY, 0) + (camY < 0 ? camY : 0) + 20 * (camY >= 0 ? 1 : 0);

    const fallT = Math.max(0, t - FALL1);
    (u.uDeep.value as number) = smooth(fallT / 90);
    // Clean, profound abyssal descent (ZERO cluttered geometric props!):
    //  0..10 s: Sleek Liquid-Chrome Cathedral Portal Tunnel (World 0)
    // 10..34 s: Vast Distant Deep-Sea Aurora Curtains (World 7) — wide open center, deep silence!
    // 34..62 s: Open Infinite Abyssal Nebula & Starlight (World 3) — pure meditative depth!
    // Loops serenely between distant Aurora (7) & Deep Nebula (3) as the diver sinks ever deeper.
    const INTRO_ERA = 10, INTRO_BL = 3.5, ABYSS_ERA = 26, ABYSS_BL = 6.0;
    const order = this.worldOrder(Math.floor(T / LOOP));
    const ew = this._ew; ew.fill(0);
    if (!diving) {
      ew[0] = 1;
    } else if (fallT < INTRO_ERA) {
      const b = smooth((fallT - (INTRO_ERA - INTRO_BL)) / INTRO_BL);
      ew[order[0]] = 1 - b;
      ew[order[1]] = b;
    } else {
      const postT = fallT - INTRO_ERA;
      const abyssCycle = [7, 3]; // Aurora Veil <-> Open Deep Abyssal Nebula (pure atmosphere, zero clutter!)
      const ei = Math.floor(postT / ABYSS_ERA);
      const eb = smooth(((postT % ABYSS_ERA) - (ABYSS_ERA - ABYSS_BL)) / ABYSS_BL);
      ew[abyssCycle[ei % abyssCycle.length]] = 1 - eb;
      ew[abyssCycle[(ei + 1) % abyssCycle.length]] += eb;
    }

    const tunnelVis = diving ? ew[0] * smooth((t - (EDGE1 + 0.6)) / 2.2) : 0;
    this.tunnelRig.update(T, camY, fig.position.y - 1.0, this.tunnelScroll, tunnelVis, fallSpeed);
    this.tunnelRig.segments.forEach(sg => sg.scale.setScalar(1 + (1 - ew[0]) * 1.6));

    // Delicate orbital ribbons fade out cleanly with the opening 10s cathedral tunnel so the deep abyss stays pure & minimal!
    this.ribbons.visible = diving && tunnelVis > 0.02;
    if (this.ribbons.visible) {
      this.ribbons.position.set(fig.position.x, fig.position.y - 1.05, fig.position.z);
      this.ribbons.rotation.y = T * 0.14;
      this.ribbons.scale.setScalar(1 + (1 - tunnelVis) * 0.6);
    }

    // Only hide hall worlds once camera drops below floor; keep Worlds.hall off in walk (replaced by buildWalkCathedral!)
    this.worlds.update(T, camY, this.tunnelScroll, 0, ew);
    this.sky.update(cam.position, 1 - smooth((camY + 3) / 5), fallSpeed, this.tunnelScroll);
    this.snow.update(cam.position, fallSpeed, 1 - smooth((camY + 2) / 4), dt);
    this.lightFall.update(cam.position, fallSpeed, 1 - smooth((camY + 2) / 4), dt);
    this.embers.update(dt, this.emitters, diving ? 60 + (u.uEnergy.value as number) * 40 : walking || t < EDGE1 ? 30 : 0,
      diving ? fallSpeed * 0.75 + 0.55 : 0.35, diving ? 0.65 : 0.20);

    this.post(t, LOOP, dt, true);
  };

  private _order: { pass: number; list: number[] } = { pass: -1, list: [] };
  /** Clean abyssal descent sequence: 0 (10s Chrome Cathedral Tunnel) -> 7 (Distant Aurora Veil) -> 3 (Deep Nebula). */
  private worldOrder(pass: number) {
    if (this._order.pass === pass) return this._order.list;
    this._order = { pass, list: [0, 7, 3] };
    return this._order.list;
  }

  // ---- the viewer's own camera: orbit, zoom and pan on top of the take's camera
  private userT = { yaw: 0, pitch: 0, zoom: 1, px: 0, py: 0 };
  private userV = { yaw: 0, pitch: 0, zoom: 1, px: 0, py: 0 };
  private _sph = new THREE.Spherical(); private _off = new THREE.Vector3(); private _lk = new THREE.Vector3();
  private _rt = new THREE.Vector3(); private _upv = new THREE.Vector3();
  /** Turn round the subject: `dx` left/right, `dy` up/down (radians). */
  userOrbit(dx: number, dy: number) { const t = this.userT; t.yaw += dx; t.pitch = Math.max(-1.3, Math.min(1.3, t.pitch + dy)); }
  /** Closer (< 1) or further (> 1). */
  userZoom(f: number) { const t = this.userT; t.zoom = Math.max(0.3, Math.min(3.2, t.zoom * f)); }
  /** Slide the view: `dx`, `dy` in fractions of the subject's distance. */
  userPan(dx: number, dy: number) { const t = this.userT; t.px = Math.max(-1.5, Math.min(1.5, t.px + dx)); t.py = Math.max(-1.5, Math.min(1.5, t.py + dy)); }
  userReset() { Object.assign(this.userT, { yaw: 0, pitch: 0, zoom: 1, px: 0, py: 0 }); }
  /** Put the camera where the take wants it, then apply the viewer's orbit, zoom and pan
   *  (eased, so a drag glides). */
  private placeCam(dt: number) {
    const cam = this.camera, v = this.userV, t = this.userT, k = 1 - Math.exp(-dt * 8);
    v.yaw += (t.yaw - v.yaw) * k; v.pitch += (t.pitch - v.pitch) * k; v.zoom += (t.zoom - v.zoom) * k; v.px += (t.px - v.px) * k; v.py += (t.py - v.py) * k;
    const idle = Math.abs(v.yaw) + Math.abs(v.pitch) + Math.abs(v.zoom - 1) + Math.abs(v.px) + Math.abs(v.py) < 1e-4;
    if (idle) { cam.position.copy(this.camPos); cam.lookAt(this.camLook); cam.rotateZ(this.camRoll); return; }
    const off = this._off.subVectors(this.camPos, this.camLook), s = this._sph.setFromVector3(off);
    s.theta += v.yaw; s.phi = Math.max(0.06, Math.min(Math.PI - 0.06, s.phi - v.pitch)); s.radius *= v.zoom;
    off.setFromSpherical(s);
    // pan along the view's own right and up
    const right = this._rt.crossVectors(this._upv.set(0, 1, 0), off).normalize(), up = this._upv.crossVectors(off, right).normalize();
    const look = this._lk.copy(this.camLook).addScaledVector(right, v.px * s.radius).addScaledVector(up, v.py * s.radius);
    cam.position.copy(look).add(off); cam.lookAt(look); cam.rotateZ(this.camRoll * (1 - Math.min(1, Math.abs(v.pitch))));
  }

  /** The take's end: the loop flare, the pulse patterns, bloom and exposure, and the render. */
  private post(t: number, loop: number, dt: number, endFlare: boolean) {
    const u = this.u, T = u.uTime.value as number;
    // ---- the loop flare: grows over the last 10 s, flashes, then the walk fades back in
    // (the rally take loops seamlessly from meditation to meditation: only its opening fades in)
    const flare = Math.max(endFlare ? smooth((t - (loop - 9)) / 8) * 0.9 + (t > loop - 1.2 ? smooth((t - (loop - 1.2)) / 1.0) * 0.1 : 0) : 0, (endFlare || T < loop ? 1 : 0) * (1 - smooth(t / 2.2)));
    u.uFlare.value = flare;
    // pulse patterns take turns every 16 s, each fading into the next
    { const ph = T / 16, i = Math.floor(ph) % 4, b = smooth((ph % 1 - 0.7) / 0.3), w = this._w; w[0] = w[1] = w[2] = w[3] = 0; w[i] = 1 - b; w[(i + 1) % 4] += b; (u.uW.value as THREE.Vector4).set(w[0], w[1], w[2], w[3]); }
    // Enable floor footstep loop only while at least one step shock is still alive (skips 100% of rally & dive!)
    { const steps = u.uSteps.value as THREE.Vector4[]; let on = 0; for (let i = 0; i < 4; i++) { const age = T - steps[i].z; if (age >= 0 && age <= 2.2) { on = 1; break; } } u.uStepsOn.value = on; }
    if (this.riseMode) {
      this.bloom.threshold = 0.60;
      this.bloom.radius = 0.62;
      this.bloom.strength = 0.74 + (u.uBeat.value as number) * 0.2 + (u.uEnergy.value as number) * 0.22 + flare * 1.2;
      this.renderer.toneMappingExposure = 0.88 + (u.uEnergy.value as number) * 0.08 + (u.uBeat.value as number) * 0.03;
    } else {
      // Eye-friendly velvety dark-sapphire/chrome bloom: zero glare in both walk cathedral & dive worlds!
      this.bloom.threshold = 0.92;
      this.bloom.radius = 0.34;
      this.bloom.strength = 0.22 + (u.uBeat.value as number) * 0.07 + (u.uEnergy.value as number) * 0.07 + flare * 0.95;
      this.renderer.toneMappingExposure = (0.75 + (u.uEnergy.value as number) * 0.04 + (u.uBeat.value as number) * 0.02) * (1 - 0.10 * (u.uDeep.value as number));
    }
    (this.finish.uniforms as Record<string, { value: unknown }>).toneMappingExposure.value = this.renderer.toneMappingExposure;
    // The scene's matrices once a frame: the reflection and the frame itself (and the rally
    // take's shadow map, which has just refreshed them) would each walk the whole scene again.
    const sc = this.scene;
    if (!this.matricesFresh) sc.updateMatrixWorld();
    this.matricesFresh = false;
    sc.matrixWorldAutoUpdate = false;
    const jsStart = this.metricsOn ? performance.now() : 0;
    if (this.metricsOn) this.renderer.info.reset();
    try { this.reflect(); this.composer.render(dt); } finally { sc.matrixWorldAutoUpdate = true; }
    if (this.metricsOn) {
      const nowMs = performance.now();
      const jsDur = nowMs - jsStart;
      if (this.metricsLastNow > 0) {
        const delta = nowMs - this.metricsLastNow;
        if (delta > 0 && delta < 1000) {
          this.metricsFrames.push(delta);
          if (this.metricsFrames.length > 180) this.metricsFrames.shift();
        }
      }
      this.metricsLastNow = nowMs;
      this.metricsJs.push(jsDur);
      if (this.metricsJs.length > 180) this.metricsJs.shift();
      if (nowMs - this.metricsLastPush > 300 && this.metricsFrames.length >= 5) {
        this.metricsLastPush = nowMs;
        const arr = this.metricsFrames.slice(-120);
        const sorted = [...arr].sort((a, b) => a - b);
        const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
        const med = sorted[Math.floor(sorted.length / 2)];
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        const max = sorted[sorted.length - 1];
        const over20 = arr.filter(x => x > 20).length;
        const avgJs = this.metricsJs.slice(-120).reduce((a, b) => a + b, 0) / Math.min(120, this.metricsJs.length);
        const ds = this.canvas.dataset;
        ds.calls = String(this.renderer.info.render.calls);
        ds.triangles = String(this.renderer.info.render.triangles);
        ds.programs = String(this.renderer.info.programs?.length ?? 0);
        ds.geometries = String(this.renderer.info.memory.geometries);
        ds.textures = String(this.renderer.info.memory.textures);
        ds.pr = this.pr.toFixed(2);
        ds.mode = this.riseMode ? "rally" : (t > 24 ? "dive" : "hall");
        ds.fps = (1000 / Math.max(1, avg)).toFixed(2);
        ds.avgMs = avg.toFixed(2);
        ds.medMs = med.toFixed(2);
        ds.p95Ms = p95.toFixed(2);
        ds.maxMs = max.toFixed(2);
        ds.over20 = String(over20);
        ds.jsMs = avgJs.toFixed(2);
        ds.samples = String(arr.length);
        ds.res = `${this.canvas.width}x${this.canvas.height}`;
      }
    }
  }

  // ------------------------------------------------------------------ the rally take
  // Lotus, sitting in the air over the portal: thighs out and forward, shins crossed in
  // front, hands resting on the thighs, the head a little bowed. (Solved for this rig's rest
  // directions; joint conventions in pose.ts.)
  private static LOTUS: Pose = {
    // full lotus: thighs out and forward along the floor, shins crossed in front, each foot
    // stretched along its shin onto the other thigh, sole to the sky (solved for this rig's
    // rest directions). The deep turn of the hips thins their skin: see legFill.
    // (knees drawn in toward the body and the ankles tucked up into the other groin)
    thigh_l: [34.8, 126.2, -81.2], thigh_r: [15.3, -120.5, 81.2], calf_l: [152, 0, 0], calf_r: [143, 0, 0],
    foot_l: [73, 115, -11], foot_r: [74, -104, 2],
    // hands resting on the thighs, elbows soft
    upperarm_l: [6, -22, -23], upperarm_r: [6, 22, 23], lowerarm_l: [-10, 0, 0], lowerarm_r: [-10, 0, 0],
    spine_01: [-2, 0, 0], spine_02: [-2, 0, 0], neck: [4, 0, 0], head: [12, 0, 0],
  };
  // ... the right arm lifted in a graceful open arc, forearm naturally aligned (zero wrist twist),
  // wrist cleanly dorsiflexed ~58° so the open glowing palm faces upward & gently forward to the sky
  private static RAISE: Pose = {
    ...DeepDive.LOTUS,
    ...DeepDive.FINGERS_R,
    upperarm_r: [-41.4, 93.3, -113], lowerarm_r: [10.8, -11.6, 1.5], clavicle_r: [0, 0, -14], hand_r: DeepDive.PALM_UP,
    spine_02: [-4, 0, 0], spine_03: [-5, 0, 0], neck: [-8, 0, 0], head: [-16, 0, 0],
  };
  // ... at +5 % and more, both arms rise in a balanced open chalice, palms open to the sky
  private static RAISE2: Pose = {
    ...DeepDive.RAISE,
    ...DeepDive.FINGERS_L,
    upperarm_l: [-41.4, -93.3, 113], lowerarm_l: [10.8, 11.6, -1.5], clavicle_l: [0, 0, 14], hand_l: DeepDive.PALM_UP_L,
    head: [-20, 0, 0],
  };
  private _red = new THREE.Color(1.1, 0.075, 0.045);
  /** Seated, the skin round a deeply bent and turned hip thins (linear-blend skinning): fill
   *  it out by widening the thighs' cross-section (bone Y runs along the bone), and give the
   *  calves the inverse so the shins keep their shape. X, the knee's hinge axis, takes most
   *  of it (exact through the bend); Z a little (it shears slightly through the bent knee). */
  private riseLift?: number;
  private skin?: THREE.SkinnedMesh;
  /** Per vertex of the body: which thigh it shares with the pelvis (1 left, 2 right), its rest
   *  distance from that thigh's axis, and how far the fix applies (most where the weights are
   *  split evenly between the two). Measured on the rest pose, in the mesh's own space. */
  private buildThighFix(root: THREE.Object3D) {
    let mesh: THREE.SkinnedMesh | undefined;
    root.traverse(o => { const m = o as THREE.SkinnedMesh; if (!mesh && m.isSkinnedMesh && (m.material as THREE.Material).blending !== THREE.AdditiveBlending) mesh = m; });
    if (!mesh || !this.rig) return;
    this.skin = mesh;
    root.updateMatrixWorld(true); mesh.skeleton.update();
    const g = mesh.geometry, n = g.attributes.position.count, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const names = mesh.skeleton.bones.map(b => b.name);
    const axis = (side: string) => {
      const a = mesh!.worldToLocal(this.rig!.bones.get(`thigh_${side}`)!.getWorldPosition(new THREE.Vector3()));
      const b = mesh!.worldToLocal(this.rig!.bones.get(`calf_${side}`)!.getWorldPosition(new THREE.Vector3()));
      return { a, d: b.sub(a).normalize() };
    };
    const ax = { l: axis("l"), r: axis("r") };
    const fix = new Float32Array(n * 3), v = new THREE.Vector3(), t = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      let wl = 0, wr = 0;
      for (let k = 0; k < 4; k++) { const nm = names[si.getComponent(i, k)], w = sw.getComponent(i, k); if (nm === "thigh_l") wl += w; else if (nm === "thigh_r") wr += w; }
      const wt = Math.max(wl, wr);
      if (wt < 0.03 || wt > 0.985) continue;
      const side = wl >= wr ? ax.l : ax.r;
      mesh.getVertexPosition(i, v);
      t.copy(v).sub(side.a); const along = t.dot(side.d); t.addScaledVector(side.d, -along);
      fix[i * 3] = wl >= wr ? 1 : 2; fix[i * 3 + 1] = t.length(); fix[i * 3 + 2] = Math.min(1, 4 * wt * (1 - wt) * 1.3);
    }
    g.setAttribute("aFix", new THREE.BufferAttribute(fix, 3));
  }
  /** The thighs' current axes, in the mesh's space, for the fix in the vertex shader. */
  private updateThighFix(on: boolean) {
    (this.u.uFixOn.value as number) = on ? 1 : 0;
    if (!on || !this.skin || !this.rig) return;
    for (const [side, hu, du] of [["l", "uHipL", "uDirL"], ["r", "uHipR", "uDirR"]] as const) {
      const a = this.skin.worldToLocal(this.rig.bones.get(`thigh_${side}`)!.getWorldPosition(this._v2.set(0, 0, 0)));
      (this.u[hu].value as THREE.Vector3).copy(a);
      const b = this.skin.worldToLocal(this.rig.bones.get(`calf_${side}`)!.getWorldPosition(this._fv2.set(0, 0, 0)));
      (this.u[du].value as THREE.Vector3).copy(b).sub(a).normalize();
    }
  }
  private _fv2 = new THREE.Vector3();
  private legFill(k: number) {
    if (!this.rig) return;
    const sx = 1 + 0.36 * k, sz = 1 + 0.18 * k;
    for (const side of ["l", "r"]) {
      this.rig.bones.get(`thigh_${side}`)?.scale.set(sx, 1, sz);
      this.rig.bones.get(`calf_${side}`)?.scale.set(1 / sx, 1, 1 / sz);
    }
  }
  private handDir?: THREE.Vector3; private handDirL?: THREE.Vector3; private _q = new THREE.Quaternion(); private _fvL = new THREE.Vector3();
  private _pMid = new THREE.Vector3(); private _pIdx = new THREE.Vector3(); private _pPnk = new THREE.Vector3();
  /** Exact 3D center of the open palm (midpoint between wrist and middle knuckle, lifted gently off the palm face). */
  private palmAt(hand: THREE.Object3D, out: THREE.Vector3, side: "r" | "l" = "r") {
    hand.getWorldPosition(out);
    const mid = this.rig?.bones.get(`middle_01_${side}`);
    const idx = this.rig?.bones.get(`index_01_${side}`);
    const pnk = this.rig?.bones.get(`pinky_01_${side}`);
    if (mid && idx && pnk) {
      mid.getWorldPosition(this._pMid);
      idx.getWorldPosition(this._pIdx);
      pnk.getWorldPosition(this._pPnk);
      // Hand direction & palm normal in world space
      this._v2.subVectors(this._pMid, out);
      this._fv2.subVectors(this._pIdx, this._pPnk);
      if (side === "r") this._fv2.cross(this._v2); else this._fv2.crossVectors(this._v2, this._fv2);
      if (this._fv2.lengthSq() > 1e-8) this._fv2.normalize();
      out.lerp(this._pMid, 0.52).addScaledVector(this._fv2, 0.05);
      return out;
    }
    const dir = side === "l" ? this.handDirL : this.handDir;
    if (dir) out.addScaledVector(this._v2.copy(dir).applyQuaternion(hand.getWorldQuaternion(this._q)), 0.075);
    out.y += 0.02;
    return out;
  }
  private _v2 = new THREE.Vector3();

  private riseFrame(T: number, dt: number) {
    const t = T % RISE_LOOP, u = this.u, fig = this.figure, cam = this.camera;
    const MED1 = 5.5, RAISE1 = 7.3, BEAM0 = 7.1, BEAM_END = 50, LOWER0 = 51.5, LOWER1 = 54.5;
    const raise = smooth((t - MED1) / (RAISE1 - MED1)) * (1 - smooth((t - LOWER0) / (LOWER1 - LOWER0)));
    // seated on the cave floor (the sit bones ~14 cm under the hip joints), just beyond the pool
    // (twice life size and more: a colossal figure, read from across the cavern)
    const S = 2.8, pelvisY = 0.14 * S;
    const strong = this.risePct >= 5;
    fig.scale.setScalar(S);
    fig.position.set(0, pelvisY - this.pelvisH * S + (this.riseLift ?? 0), RISE_Z);
    fig.rotation.set(0, 0, 0);
    if (this.rig) {
      blend(this.pose, [{ pose: DeepDive.LOTUS, w: 1 - raise + 1e-6 }, { pose: strong ? DeepDive.RAISE2 : DeepDive.RAISE, w: raise }]);
      // slow breathing, deeper in meditation; the raised arm reaches a little higher on the beat
      const br = Math.sin(T * 1.1) * (1 - raise * 0.5);
      const add = (k: string, x: number, y: number, z: number) => { const o = this.pose[k] ?? (this.pose[k] = [0, 0, 0]); o[0] += x; o[1] += y; o[2] += z; };
      add("spine_03", -br * 2.2, 0, 0); add("spine_02", -br * 1.2, 0, 0); add("head", br * 1.5, Math.sin(T * 0.21) * 2 * (1 - raise), 0);
      const liftPulse = raise * ((u.uBeat.value as number) * 2.5 + Math.sin(T * 1.35) * 1.4);
      add("clavicle_r", 0, 0, -liftPulse);
      // Subtle living wrist breath along the natural dorsiflexion plane so the open palm feels poised and alive
      const wristWave = raise * (Math.sin(T * 1.35 - 0.6) * 0.055 + (u.uBeat.value as number) * 0.04);
      add("hand_r", DeepDive.PALM_UP[0] * wristWave, DeepDive.PALM_UP[1] * wristWave, DeepDive.PALM_UP[2] * wristWave);
      if (strong) {
        add("clavicle_l", 0, 0, liftPulse);
        add("hand_l", DeepDive.PALM_UP_L[0] * wristWave, DeepDive.PALM_UP_L[1] * wristWave, DeepDive.PALM_UP_L[2] * wristWave);
      }
      this.rig.apply(this.pose);
      this.legFill(1);
      fig.updateMatrixWorld(true); this.updateThighFix(true);
      // Sit it ON the floor: measure the posed skin's lowest point once and lift the body so
      // it rests there (without this the buttocks and shins sank under the floor and vanished).
      if (this.riseLift === undefined && this.body) {
        let mesh: THREE.SkinnedMesh | undefined;
        this.body.traverse(o => { const m = o as THREE.SkinnedMesh; if (!mesh && m.isSkinnedMesh) mesh = m; });
        if (mesh) {
          fig.updateMatrixWorld(true); mesh.skeleton.update();
          const v = this._v2, n = mesh.geometry.attributes.position.count; let min = Infinity;
          for (let i = 0; i < n; i += 2) { mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld); if (v.y < min) min = v.y; }
          this.riseLift = Number.isFinite(min) ? 0.01 - min : 0;
          fig.position.y += this.riseLift;
        }
      }
    }
    const chest = this._cf.set(0, pelvisY + 0.45 * S + (this.riseLift ?? 0), RISE_Z);
    (u.uFocus.value as THREE.Vector3).copy(chest);

    // ---- the beam and the rain
    const hand = this.rig?.bones.get("hand_r");
    if (hand) { fig.updateMatrixWorld(true); this.palmAt(hand, this._fv, "r"); }
    const handL = this.rig?.bones.get("hand_l");
    if (handL) this.palmAt(handL, this._fvL, "l");
    const beamAge = t - BEAM0, beamVis = (t >= BEAM0 ? 1 : 0) * (1 - smooth((t - BEAM_END) / 1.6));
    // the figure flushes red as it fires, and cools back to the hall's blue when the beam ends
    const figRed = smooth((t - (BEAM0 - 0.7)) / 1.0) * (1 - smooth((t - BEAM_END) / 2.5));
    (u.uFigMood.value as THREE.Color).copy(u.uMood.value as THREE.Color).lerp(this._red, figRed);
    // (+5 % and more: two beams, each twice as thick and twice as bright; after ~5 s they bend
    // in to meet above the head and go on as one beam, four times as thick)
    const beat = u.uBeat.value as number;
    // (the glow round them held back, so the cores read and the hall is not washed out)
    this.beam.setPower(strong ? 1.3 : 1, strong ? 1.3 : 1, strong ? 0.55 : 1); this.beamL.setPower(1.3, 1.3, 0.55); this.beamM.setPower(4, 1.4, 0.4);
    const MERGE0 = 5, mk = strong ? smooth((beamAge - MERGE0) / 1.2) : 0;
    if (mk > 0) {
      const mid = this._mid.addVectors(this._fv, this._fvL).multiplyScalar(0.5);
      // (they meet gracefully above the open palms and leave as one beam from there)
      mid.y += 0.65;
      // each side beam's end swings from the vault in to the meeting point
      this._tR.set(this._fv.x, CEILING + 26, this._fv.z).lerp(mid, mk); this._tL.set(this._fvL.x, CEILING + 26, this._fvL.z).lerp(mid, mk);
      this.beam.update(this._fv, beamAge, beamVis, beat, this._tR);
      this.beamL.update(this._fvL, beamAge, beamVis, beat, this._tL);
      this.beamM.update(mid, beamAge - MERGE0 - 0.6, beamVis * mk, beat);
    } else {
      this.beam.update(this._fv, beamAge, beamVis, beat);
      this.beamL.update(this._fvL, strong ? beamAge : -1, beamVis, beat);
      this.beamM.update(this._fv, -1, 0, 0);
    }
    // (the red beam takes the place of the pale light shaft while it burns)
    this.shaftVis.value = 1 - 0.85 * smooth((t - BEAM0) / 1.5) * (1 - smooth((t - BEAM_END) / 3));
    if (t >= BEAM0 && this.lastT < BEAM0 && t - this.lastT < 1) { const s = u.uSteps.value as THREE.Vector4[]; s[this.stepIdx++ % 4].set(0, RISE_Z, T, 2.2); }
    // the light meets the canopy ~0.55 s after leaving the hand, spreads, and the drops it
    // beads there fall as gold and silver rain
    { const strikeAt = strong && mk > 0.5 ? this._mid : strong ? this._v2.addVectors(this._fv, this._fvL).multiplyScalar(0.5) : this._fv;
      this.canopy.update(strikeAt, beamAge - 0.55, beamVis); }
    this.gold.update(t - (BEAM0 + 0.55), 1 - smooth((t - 53) / 6), dt);

    // ---- camera
    // One continuous dolly: approach the hands, retreat as the vault lights,
    // then track across the rain. All envelopes return to zero before the loop.
    const approach = smooth(t / MED1) * (1 - smooth((t - BEAM0) / 9));
    const reveal = smooth((t - BEAM0) / 10) * (1 - smooth((t - BEAM_END) / 9));
    const arc = Math.sin(Math.PI * smooth((t - BEAM0) / (RISE_LOOP - BEAM0)));
    const radius = 22 - 4.5 * approach + 4.5 * reveal;
    const angle = -0.19 + 0.13 * approach + 0.42 * arc;
    const pos = this._cp.set(Math.sin(angle) * radius, 2.8 - approach + 2.3 * reveal, Math.cos(angle) * radius).add(chest);
    const look = this._cl.set(0, 1.3 - 0.55 * approach + 4.4 * reveal, 0).add(chest);
    let fov = 48 - 3 * approach + 5 * reveal;
    const roll = 0;

    if (!this.camInit || Math.abs(t - this.lastT) > 1 && Math.abs(t - this.lastT) < RISE_LOOP - 1) { this.camPos.copy(pos); this.camLook.copy(look); this.camRoll = roll; this.camInit = true; }
    this.lastT = t;
    const kc = 1 - Math.exp(-dt * 2.6);
    this.camPos.lerp(pos, kc); this.camLook.lerp(look, kc); this.camRoll += (roll - this.camRoll) * kc;
    this.placeCam(dt);
    fov *= cam.aspect > 1.9 ? 0.8 : 1;
    fov -= (u.uBeat.value as number) * 0.2;
    cam.fov += (fov - cam.fov) * kc; cam.updateProjectionMatrix();

    // ---- light
    const mood = u.uMood.value as THREE.Color;
    if (this.heart && this.heartBone) {
      this.heart.visible = true;
      this.heartBone.getWorldPosition(this.heart.position);
      const pulse = 0.8 + 0.2 * Math.sin(T * 1.1) + (u.uBeat.value as number) * 0.15;
      this.heart.scale.setScalar(0.55 + pulse * 0.3);
      this.heart.material.color.copy(u.uFigMood.value as THREE.Color).multiplyScalar(1.6).addScalar(0.35).multiplyScalar(0.5 * pulse);
    }
    this.keyLight.color.copy(mood); this.keyLight.intensity = 90 + (u.uEnergy.value as number) * 90 + (u.uBeat.value as number) * 20;
    this.figLight.color.copy(mood).lerp(this._red, beamVis * 0.8);
    this.figLight.position.copy(beamVis > 0.01 ? (strong ? this._v2.copy(this._fv).add(this._fvL).multiplyScalar(0.5) : this._fv) : chest);
    this.figLight.intensity = 26 + (u.uEnergy.value as number) * 40 + beamVis * 60;

    // ---- the hall only: no tunnel, no depths
    this.tunnelRig.update(T, cam.position.y, 0, 0, 0, 0);
    this.ribbons.visible = false;
    // no pool: the floor is whole, the figure sits in the middle of it
    if (this.abyss) this.abyss.visible = false;
    if (this.mistMesh) this.mistMesh.visible = true;
    (u.uHole.value as number) = 0; for (const o of this.portalParts) o.visible = false;
    // (the gold takes the place of the hall's coloured rain)
    this.rain.visible = false;
    this.worlds.update(T, cam.position.y, 0, 0, [1, 0, 0, 0, 0, 0, 0, 0, 0]);
    this.chamber.visible = false; this.cave.update(true, beamVis, T);
    this.caveSun.intensity = 1.1; this.caveFill.intensity = 0.22;
    this.sky.update(cam.position, 0, 0, 0); this.snow.update(cam.position, 0, 0, dt); this.lightFall.update(cam.position, 0, 0, dt); (u.uDeep.value as number) = 0;
    this.embers.update(dt, this.emitters, 16 + beamVis * 20, 0.35 + beamVis * 0.4, 0.2);
  }
}

