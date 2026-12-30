/* WebGPU / TSL photorealistic architectural materials, real-time planar marble & pool reflections,
 * 360° parallax Seoul financial-district skyline windows, optical Fresnel glass, 48 rotating index-reactive
 * central neon rods, 3-mood atmosphere controller, and cinematic showcase tour for KOSPIMAP Exchange v6-Ultra. */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color,
  CylinderGeometry, DataTexture, DirectionalLight, DoubleSide, Group, InstancedMesh, Mesh, MeshStandardMaterial,
  Object3D, PlaneGeometry, PointLight, Points, RingGeometry, Vector3,
  type HemisphereLight, type Scene, type Texture,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, PointsNodeMaterial,
  type Node, type WebGPURenderer,
} from "three/webgpu";
import {
  abs, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, normalViewGeometry, normalWorldGeometry, modelViewMatrix, clamp, cos, dFdx, dFdy, dot, equirectUV, float, Fn, fract, If, log2, max, min, mix,
  mx_fractal_noise_float, mx_noise_float, normalView, normalWorld, normalize, positionLocal, positionViewDirection,
  refract, atan, floor as tslFloor, fwidth, hash, positionWorld, pow, sin, smoothstep, sqrt, step, texture, uniform, uv, vec2, vec3, vec4,
} from "three/tsl";
import { buildRiverBridge } from "./riverBridge";
import { marketLights } from "./atelier";
import { FLOOR } from "./market";
import { createBullCelebrationFX } from "./bullCelebrationFx";
import { blur4, createLiveSea, SEA_WATERLINE_V, SKY_CITY_RADIUS, SKY_CYL_HEIGHT, SKY_WATER_Y, SKY_YAW_OFFSET, type SeaPrep } from "./seaFx";

export type AtriumMood = "daylight" | "golden" | "night";

type MoodSpec = {
  sun: number;
  exposure: number;
  bg: string;
  sky: string;
  ground: string;
  hemi: number;
  envIntensity: number;
  lightmapMul: number;
  skylightColor: string;
  skylightEmit: number;
  windowGoldenMix: number;
  windowNightMix: number;
  windowExposure: number;
  coveMul: number;
  godRayColor: string;
  godRayOpacity: number;
  holoBoost: number;
  moteColor: string;
  moteOpacity: number;
  reflectBoost: number;
};

const MOODS: Record<AtriumMood, MoodSpec> = {
  daylight: {
    sun: 10.6,
    exposure: 0.84,
    bg: "#26303d",
    sky: "#d4e7fa",
    ground: "#342d26",
    hemi: 0.25,
    envIntensity: 0.48,
    lightmapMul: 0.54,
    skylightColor: "#b6daff",
    skylightEmit: 3.9,
    windowGoldenMix: 0.0,
    windowNightMix: 0.0,
    windowExposure: 1.12,
    coveMul: 1.04,
    godRayColor: "#e6d8be",
    godRayOpacity: 0.012,
    holoBoost: 0.76,
    moteColor: "#e6d9c0",
    moteOpacity: 0.18,
    reflectBoost: 0.88,
  },
  golden: {
    sun: 8.3,
    exposure: 0.82,
    bg: "#282018",
    sky: "#d6a87a",
    ground: "#281c14",
    hemi: 0.24,
    envIntensity: 0.42,
    lightmapMul: 0.34,
    skylightColor: "#bd9c92",
    skylightEmit: 2.65,
    windowGoldenMix: 1.0,
    windowNightMix: 0.0,
    windowExposure: 1.08,
    coveMul: 1.34,
    godRayColor: "#dda25a",
    godRayOpacity: 0.023,
    holoBoost: 0.86,
    moteColor: "#deb882",
    moteOpacity: 0.24,
    reflectBoost: 0.94,
  },
  night: {
    sun: 0,
    exposure: 0.77,
    bg: "#050810",
    sky: "#153652",
    ground: "#090d16",
    hemi: 0.21,
    envIntensity: 0.30,
    lightmapMul: 0.14,
    skylightColor: "#10334a",
    skylightEmit: 0.24,
    windowGoldenMix: 0.0,
    windowNightMix: 1.0,
    windowExposure: 1.16,
    coveMul: .88,
    godRayColor: "#3c8ed0",
    godRayOpacity: 0.008,
    holoBoost: 1.16,
    moteColor: "#64b6dc",
    moteOpacity: 0.26,
    reflectBoost: 1.0,
  },
};

export type TrackedLightmapMat = { mat: MeshStandardMaterial | MeshPhysicalNodeMaterial; base: number };
type TrackedEmitMat = { mat: MeshStandardMaterial; kind: "skylight" | "cove"; base: number };
export type AtriumFX = {
  lights: ReturnType<typeof marketLights>;
  golden: Node<"float"> & { readonly value: number };
  night: Node<"float"> & { readonly value: number };
  group: Group;
  refreshShadows: () => boolean;
  setMood: (mood: AtriumMood) => void;
  getMood: () => AtriumMood;
  /** Upgrade 1-texture instant-boot skyline material to full 3-mood crossfade fallback once inactive moods load. */
  setFallbackSkylines: (day: Texture, golden: Texture, night: Texture, deferBind?: boolean) => MeshStandardNodeMaterial | null;
  /** Bind the precompiled 3-mood fallback skyline material once async pipeline compilation finishes. */
  commitFallbackSkylines: () => void;
  /** Attach (or clear with null) on-demand effective-16K dual-hemisphere skyline textures for the active mood. */
  setHiResSkyline: (mood: AtriumMood | null, texL?: Texture, texR?: Texture, deferBind?: boolean) => MeshStandardNodeMaterial | null;
  /** Allow tick() to bind the precompiled 16K skyline material once async pipeline compilation finishes. */
  commitHiResSkyline: (mood: AtriumMood) => void;
  /** Exterior panoramic window meshes (used for async pipeline precompilation before swapping to 16K). */
  getWindowMeshes: () => Mesh[];
  setIndexChange: (changePct: number | null | undefined) => void;
  /** The selected index is a US one (S&P 500): its light rises green and falls red. */
  setConvention: (us: boolean) => void;
  /** Telemetry for >= +3% / >= +4% bull rally celebration pyrotechnics. */
  getCelebrationState: () => { tier: 0 | 1 | 2; activeCeilingSparks: number; rallyBoost: number };
  setEnvironment: (env: Texture) => void;
  /** Live window sea on/off at runtime (no recompile). No-op when the sea is not built. */
  setSeaEnabled: (on: boolean) => void;
  /** 2 = full analytical luster, 1 = balanced, 0 = off. */
  setReflectionLevel: (level: 0 | 1 | 2) => void;
  tick: (now: number, dt: number, reduced: boolean) => void;
  dispose: () => void;
};

// Pre-allocated understated luxury color palette (refined architectural sapphire & burgundy — zero eye-strain glare!).
const C_NEUTRAL_PRI = new Color("#5ca6cc");
const C_NEUTRAL_HI = new Color("#b8dce8");
const C_NEUTRAL_GLASS = new Color("#8ab8cc");
const C_RISE_MILD = new Color("#d47482");
const C_RISE_MID = new Color("#c43a4e");
const C_RISE_DEEP = new Color("#a42438");
const C_RISE_HI_MILD = new Color("#e8b8c0");
const C_RISE_HI_DEEP = new Color("#d86e7e");
const C_RISE_GLASS_A = new Color("#c89aa2");
const C_RISE_GLASS_B = new Color("#b85868");
const C_DROP_MILD = new Color("#64a6d8");
const C_DROP_MID = new Color("#3474cc");
const C_DROP_DEEP = new Color("#2256a8");
const C_DROP_HI_MILD = new Color("#b8d4ea");
const C_DROP_HI_DEEP = new Color("#6ea4dc");
const C_DROP_GLASS_A = new Color("#94b8d4");
const C_DROP_GLASS_B = new Color("#5288c4");
const C_WARM_CEILING = new Color("#e8be86");
const C_RALLY_CRIMSON = new Color("#ff1e42");
// The same calm, understated scale in the American colours: emerald rise, burgundy fall.
const C_US_RISE_MILD = new Color("#74d49a");
const C_US_RISE_MID = new Color("#2fb86a");
const C_US_RISE_DEEP = new Color("#1a944f");
const C_US_RISE_HI_MILD = new Color("#b8e8cc");
const C_US_RISE_HI_DEEP = new Color("#6ed898");
const C_US_RISE_GLASS_A = new Color("#9ac8ac");
const C_US_RISE_GLASS_B = new Color("#58b880");
const C_US_DROP_MILD = new Color("#d47482");
const C_US_DROP_MID = new Color("#c43a4e");
const C_US_DROP_DEEP = new Color("#a42438");
const C_US_DROP_HI_MILD = new Color("#e8b8c0");
const C_US_DROP_HI_DEEP = new Color("#d86e7e");
const C_US_DROP_GLASS_A = new Color("#c89aa2");
const C_US_DROP_GLASS_B = new Color("#b85868");
const C_US_RALLY_EMERALD = new Color("#1eff7a");

/** Compute calm, understated central neon core color & intensity multiplier from index % change. */
function coreSignalForChange(pct: number, outPrimary: Color, outHighlight: Color, outGlass: Color, us = false) {
  const absPct = Math.abs(pct);
  const raw = clampVal(absPct / 3.5, 0, 1);
  const strength = Math.pow(raw, 0.78);
  const intensity = 0.85 + Math.pow(raw, 0.90) * 0.65;

  if (absPct < 0.01) {
    outPrimary.copy(C_NEUTRAL_PRI);
    outHighlight.copy(C_NEUTRAL_HI);
    outGlass.copy(C_NEUTRAL_GLASS);
    return { intensity: 1.0, strength: 0 };
  }

  if (us) {
    if (pct > 0) {
      if (strength < 0.5) outPrimary.copy(C_US_RISE_MILD).lerp(C_US_RISE_MID, strength * 2);
      else outPrimary.copy(C_US_RISE_MID).lerp(C_US_RISE_DEEP, (strength - 0.5) * 2);
      outHighlight.copy(C_US_RISE_HI_MILD).lerp(C_US_RISE_HI_DEEP, strength);
      outGlass.copy(C_US_RISE_GLASS_A).lerp(C_US_RISE_GLASS_B, strength * 0.65);
    } else {
      if (strength < 0.5) outPrimary.copy(C_US_DROP_MILD).lerp(C_US_DROP_MID, strength * 2);
      else outPrimary.copy(C_US_DROP_MID).lerp(C_US_DROP_DEEP, (strength - 0.5) * 2);
      outHighlight.copy(C_US_DROP_HI_MILD).lerp(C_US_DROP_HI_DEEP, strength);
      outGlass.copy(C_US_DROP_GLASS_A).lerp(C_US_DROP_GLASS_B, strength * 0.65);
    }
    return { intensity, strength };
  }
  if (pct > 0) {
    if (strength < 0.5) outPrimary.copy(C_RISE_MILD).lerp(C_RISE_MID, strength * 2);
    else outPrimary.copy(C_RISE_MID).lerp(C_RISE_DEEP, (strength - 0.5) * 2);
    outHighlight.copy(C_RISE_HI_MILD).lerp(C_RISE_HI_DEEP, strength);
    outGlass.copy(C_RISE_GLASS_A).lerp(C_RISE_GLASS_B, strength * 0.65);
  } else {
    if (strength < 0.5) outPrimary.copy(C_DROP_MILD).lerp(C_DROP_MID, strength * 2);
    else outPrimary.copy(C_DROP_MID).lerp(C_DROP_DEEP, (strength - 0.5) * 2);
    outHighlight.copy(C_DROP_HI_MILD).lerp(C_DROP_HI_DEEP, strength);
    outGlass.copy(C_DROP_GLASS_A).lerp(C_DROP_GLASS_B, strength * 0.65);
  }
  return { intensity, strength };
}

export function createAtriumFX(
  model: Object3D,
  scene: Scene,
  renderer: WebGPURenderer,
  hemiLight: HemisphereLight,
  lightmapped: TrackedLightmapMat[],
  mobile: boolean,
  skyline: { initial: Texture; day?: Texture; golden?: Texture; night?: Texture; depth?: Texture },
  mainCamera: Object3D,
  screensGroup: Object3D,
  initialEnv?: Texture,
  /** Desktop: replace the photo's frozen water with the live sea (seaFx). */
  liveSea = false,
  honing?: Texture,
  stableSun = false,
  hasShaftVolume = false,
): AtriumFX {
  const group = new Group();
  group.name = "AtriumV6FX";
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  const disposables: { dispose: () => void }[] = [];
  // Explicit HDR maps bypass scene.environmentIntensity in Three. Preserve
  // each finish's reflectance but dim the captured daytime hall after sunset.
  const envMats = new Map<MeshStandardMaterial | MeshStandardNodeMaterial | MeshPhysicalNodeMaterial, number>();

  // The two sun directions match the baked visibility fields. Only a
  // change of direction invalidates the static shadow atlas.
  const sun = mobile ? null : new DirectionalLight("#fff1d8", MOODS.daylight.sun);
  const daySun = new Color("#fff5e5"), eveningSun = new Color("#ff9949");
  const solar = uniform(new Vector3(26, 60, 19).normalize());
  const cyanSpill = new Color("#24dbff");
  let west = false, recapture = false;
  if (sun) {
    sun.target.position.set(0, 8, 0);
    sun.position.set(26, 68, 19);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -28, right: 28, bottom: -28, top: 28, near: 22, far: 102 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.normalBias = .018;
    sun.shadow.bias = -.00006;
    sun.shadow.radius = 2.8;
    if (stableSun) {
      // A separable 1:3:4:3:1 tent in light space. Pair adjacent texels
      // using hardware depth comparison to evaluate the moving footprint
      // in nine reads with no random screen-space rotation.
      const size = sun.shadow.mapSize.x;
      const filterNode = ({ depthTexture, shadowCoord }: {depthTexture: Texture; shadowCoord: Node<"vec3">}) => {
        const texel = shadowCoord.xy.mul(size).sub(.5);
        const f = fract(texel);
        const base = tslFloor(texel).add(.5);
        const weights = [vec2(4).sub(f.mul(3)), vec2(7), vec2(1).add(f.mul(3))];
        const offsets = [
          vec2(3).sub(f.mul(2)).div(weights[0]).sub(2),
          vec2(3).add(f).div(7),
          f.div(weights[2]).add(2),
        ];
        let sum: Node<"float"> = float(0);
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
          const tap = base.add(vec2(offsets[i].x, offsets[j].y)).div(size);
          // Depth comparison returns a scalar even though the Three
          // declaration preserves the generic colour texture's vec4 type.
          const hit = texture(depthTexture, tap).compare(shadowCoord.z) as unknown as Node<"float">;
          sum = sum.add(hit.mul(weights[i].x).mul(weights[j].y));
        }
        return sum.div(144);
      };
      Object.assign(sun.shadow, { filterNode });
    }
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;
    group.add(sun.target, sun);
    disposables.push(sun);
  }

  const uTime = uniform(0);
  const uGodRayColor = uniform(new Color(MOODS.daylight.godRayColor));
  const uGodRayOpacity = uniform(MOODS.daylight.godRayOpacity);
  const uHoloBoost = uniform(MOODS.daylight.holoBoost);
  const uMoteColor = uniform(new Color(MOODS.daylight.moteColor));
  const uMoteOpacity = uniform(MOODS.daylight.moteOpacity);
  // Real-time analytical marble luster & core floor bounce intensity (0 extra scene passes -> eliminates 333-1117ms freezes!)
  const uReflectStrength = uniform(mobile ? 0.0 : MOODS.daylight.reflectBoost);
  let reflectTierMul = 1.0;

  // Live index-reactive central neon uniforms (Blue on drop <-> Ice-Cyan flat <-> Red on rise)
  const uCoreColor = uniform(new Color("#5ee4ff"));
  const uCoreIntensity = uniform(1.0);
  const uCoreStrength = uniform(0.0);
  const uCoveWarmMul = uniform(MOODS.daylight.coveMul);
  const uCeilingColor = uniform(new Color("#ffcc88"));
  const uCeilingIntensity = uniform(4.4);
  const uPulseSpeed = uniform(1.0);

  // Living vaulted skylight & 3-mood futuristic Seoul 360° parallax skyline uniforms
  const uWindowGoldenMix = uniform(MOODS.daylight.windowGoldenMix);
  const uWindowNightMix = uniform(MOODS.daylight.windowNightMix);
  const uWindowExposure = uniform(MOODS.daylight.windowExposure);
  const uSkylightColor = uniform(new Color(MOODS.daylight.skylightColor));
  const uSkylightEmit = uniform(MOODS.daylight.skylightEmit);

  // A common light at infinity for the roof, exterior, bridge and water.
  const celestial = normalize(mix(solar, normalize(vec3(.38, .34, -.86)), uWindowNightMix));
  const sea = liveSea ? createLiveSea({ time: uTime, celestial, golden: uWindowGoldenMix, night: uWindowNightMix }) : null;
  if (sea) disposables.push(sea);

  // Keep unused constructor refs clean (zero-pass analytical marble reflection replaces double-render reflector!)
  const lensDirection = new Vector3();
  let lensGain = 1;
  void screensGroup;

  // ---- B. True 3D Viewing-Angle & Position Parallax 360° Panoramas (Single-Tex Instant Boot + Lazy 3-Mood + 16K) ----
  let skyDayTex = skyline.day ?? skyline.initial;
  let skyGoldenTex = skyline.golden ?? skyline.initial;
  let skyNightTex = skyline.night ?? skyline.initial;
  const windowMeshes: Mesh[] = [];
  let currentEnvMap: Texture | null = initialEnv ?? null;
  let hiResMood: AtriumMood | null = null;
  let hiResMat: MeshStandardNodeMaterial | null = null;
  let pendingFallbackMat: MeshStandardNodeMaterial | null = null;
  let hiResReady = false;
  let usingHiRes = false;

  // Building outer glass radius is FLOOR.radii.wall (26.6 m). Place the surrounding 360° city skyline on a
  // rigid architectural cylinder at R_CITY = 62.0 m (~35.4 m outside the curtain wall, locked to the live
  // Tidewater sea and the 3D bridge's granite shoreline abutments). Keeping the cylinder projection strictly
  // rigid guarantees 100% straight, distortion-free skyscraper verticals across all 4 atrium stories, while
  // skyline-depth-v7.webp supplies depth-tiered aerial perspective, glass-facade Fresnel reflections, and an
  // exact sky mask so infinite-distance drifting clouds, sun/moon and beacons sit physically behind the towers.
  const skyDepthTex = skyline.depth ?? null;
  disposables.push(buildRiverBridge(group, uTime, uWindowGoldenMix, uWindowNightMix, celestial, !!sea));


  // Detected prominent Manhattan skyscraper spire tips [u, v, phase] for subtle FAA red aviation beacons.
  const SPIRE_BEACONS: readonly [number, number, number][] = [
    [0.8245, 0.0967, 0.4], // 30 Hudson Yards crown
    [0.7712, 0.1748, 1.9], // 50 Hudson Yards
    [0.8782, 0.2158, 3.2], // 10 Hudson Yards
    [0.7346, 0.2666, 4.7], // West-side tower crane
    [0.9114, 0.3213, 2.5], // Chelsea tower
    [0.6848, 0.3252, 5.4], // Midtown West
    [0.6052, 0.2705, 1.1], // Midtown North A
    [0.5637, 0.2725, 3.9], // Midtown North B
    [0.3547, 0.1826, 0.8], // Central Park Tower
    [0.3831, 0.2432, 2.7], // Steinway Tower
  ];

  const buildWindowSkyCoords = () => {
    const viewDir = normalize(positionWorld.sub(cameraPosition));
    const rCity = float(SKY_CITY_RADIUS);
    const oXZ = cameraPosition.xz;
    const dXZ = viewDir.xz;
    const a = max(dot(dXZ, dXZ), float(1e-5));
    const b = dot(oXZ, dXZ);
    const c = dot(oXZ, oXZ).sub(rCity.mul(rCity));
    const disc = max(b.mul(b).sub(a.mul(c)), float(0.0));
    const tCyl = b.negate().add(sqrt(disc)).div(a);
    const hitPos = cameraPosition.add(viewDir.mul(tCyl));

    // Rigid cylindrical projection: zero UV warping, 100% straight skyscraper verticals from 1F..4F!
    const cylDirXZ = normalize(vec3(hitPos.x, float(0.0), hitPos.z));
    const uBase = fract(equirectUV(cylDirXZ).x.add(float(SKY_YAW_OFFSET)));
    const vRaw = float(SEA_WATERLINE_V).sub(hitPos.y.sub(float(SKY_WATER_Y)).div(float(SKY_CYL_HEIGHT)));
    const overBot = max(vRaw.sub(0.88), float(0.0));
    const vBotSoft = float(0.88).add(overBot.div(float(1.0).add(overBot.mul(9.5))));
    const overTop = max(float(0.10).sub(vRaw), float(0.0));
    const vTopSoft = float(0.10).sub(overTop.div(float(1.0).add(overTop.mul(9.5))));
    const vBase = clamp(
      mix(mix(vRaw, vBotSoft, step(float(0.88), vRaw)), vTopSoft, step(vRaw, float(0.10))),
      float(0.008),
      float(0.992),
    );

    const hitDepth = float(0.0).toVar("skyHitDepth");
    const hitSky = float(0.0).toVar("skyHitMask");
    const hitGlass = float(0.0).toVar("skyHitGlass");
    if (skyDepthTex) {
      // Sample auxiliary depth / sky / glass map strictly for atmospheric lighting & occlusion (never UV-warped!)
      If(vRaw.lessThan(float(SEA_WATERLINE_V)), () => {
        const dSample = texture(skyDepthTex, vec2(uBase, vBase), float(0.0));
        hitDepth.assign(dSample.r);
        hitSky.assign(dSample.g);
        hitGlass.assign(dSample.b);
      });
    } else {
      hitSky.assign(float(1.0).sub(smoothstep(float(0.245), float(0.35), vRaw)));
    }

    return { uSky: uBase, vSky: vBase, uBase, vBase, vRaw, vHitRaw: vRaw, viewDir, hitDepth, hitSky, hitGlass };
  };

  type WindowSkyCoords = ReturnType<typeof buildWindowSkyCoords>;

  const buildVrWaterWave = (viewDir: WindowSkyCoords["viewDir"]) => {
    // Compact world-space wave spectrum for phones and the boot panorama.
    const down = viewDir.y.negate().max(.018);
    const wp = cameraPosition.xz.add(viewDir.xz.mul(cameraPosition.y.sub(SKY_WATER_Y).div(down)));
    const drift = uTime.mul(.38);
    const broad = mx_noise_float(wp.mul(vec2(.66, 1.37)).sub(vec2(drift, drift.mul(.32))));
    const capillary = mx_noise_float(wp.mul(vec2(2.57, 5.41)).add(vec2(broad, drift.mul(-2.16))));
    const near = smoothstep(.09, .39, down);
    const swell = dot(wp, vec2(.82,.36)).sub(uTime.mul(1.52)).add(broad.mul(1.9));
    const cross = dot(wp, vec2(1.21,-2.64)).sub(uTime.mul(2.4)).add(sin(swell)).add(capillary.mul(3));
    const h = broad.mul(.68).add(sin(cross).mul(.19)).add(capillary.mul(near).mul(.61));
    return { h, dx: cos(swell).mul(.28).add(broad.mul(.71)),
      dz: cos(cross).mul(.29).add(capillary.mul(near).mul(1.24)) };
  };

  const buildWindowEmissive = (
    blended: Node<"vec3">,
    coords: WindowSkyCoords,
    sampleRefl: (dx: Node<"float">, dz: Node<"float">) => Node<"vec3">,
    seaCtx?: {
      prep: SeaPrep;
      samplePano: (u: Node<"float">, v: Node<"float">, lod: Node<"float">) => Node<"vec3">;
      photoLow: () => Node<"vec3">;
    },
  ) => {
    const { uSky, vSky, vRaw, viewDir, hitDepth, hitSky, hitGlass } = coords;
    const sceneCol = vec3(blended).toVar();
    if (sea && seaCtx) {
      // Live sea over every water pixel right from the far-shore waterline (desktop only).
      If(vRaw.greaterThan(float(SEA_WATERLINE_V + 0.0005)).and(sea.enabledNode.greaterThan(float(0.5))), () => {
        const seaCol = sea.shade(seaCtx.prep, sceneCol, seaCtx.photoLow(), seaCtx.samplePano);
        sceneCol.assign(mix(sceneCol, seaCol, sea.weight(vRaw)));
      });
    } else If(vRaw.greaterThan(float(SEA_WATERLINE_V)), () => {
      const wave = buildVrWaterWave(viewDir);
      const reflCol = sampleRefl(wave.dx, wave.dz);
      const downBlend = smoothstep(SEA_WATERLINE_V, SEA_WATERLINE_V + .026, vRaw);
      const cosTheta = clamp(viewDir.y.negate(), float(0.0), float(1.0));
      const waterFresnel = float(.053).add(float(.947).mul(pow(float(1).sub(cosTheta), float(4.6))));
      const deepDay = vec3(0.045, 0.115, 0.165);
      const deepGold = vec3(0.078, 0.056, 0.062);
      const deepNight = vec3(.004, .033, .059);
      const deepWater = mix(mix(deepDay, deepGold, uWindowGoldenMix), deepNight, uWindowNightMix);
      const waveShadedDeep = deepWater.mul(float(0.84).add(wave.h.mul(0.32)));
      const reflTint = mix(
        mix(vec3(0.94, 0.98, 1.04), vec3(1.18, 0.84, 0.64), uWindowGoldenMix),
        vec3(0.76, 1.04, 1.18),
        uWindowNightMix,
      );
      const crestGlint = pow(clamp(wave.h.mul(0.55).add(0.5), float(0.0), float(1.0)), float(5.5));
      const glintCol = mix(
        mix(vec3(0.42, 0.48, 0.52), vec3(0.82, 0.44, 0.18), uWindowGoldenMix),
        vec3(0.16, 0.68, 0.84),
        uWindowNightMix,
      );
      const vrRiver = mix(waveShadedDeep, reflCol.mul(reflTint).mul(uWindowNightMix.mul(.68).add(.92)), waterFresnel).add(glintCol.mul(crestGlint.mul(0.28)));
      sceneCol.assign(mix(sceneCol, vrRiver, downBlend));
    });
    If(vRaw.lessThan(float(0.06)), () => {
      const upBlend = float(1).sub(smoothstep(-.22, .05, vRaw));
      const zenDay = vec3(0.110, 0.315, 0.640);
      const zenGold = vec3(0.220, 0.295, 0.510);
      const zenNight = vec3(0.014, 0.042, 0.120);
      const zenithCol = mix(mix(zenDay, zenGold, uWindowGoldenMix), zenNight, uWindowNightMix);
      sceneCol.assign(mix(sceneCol, zenithCol, upBlend.mul(0.85)));
    });

    // ---- 3D Living Atmosphere, Depth Separation & Glass Reflections (breaks the flat-photo illusion) ----
    const bearing = celestial;
    const sep = viewDir.sub(bearing).length();
    const sunDot = clamp(dot(viewDir, bearing), float(0.0), float(1.0));
    const bldgMask = float(1.0).sub(hitSky).mul(float(1.0).sub(smoothstep(float(SEA_WATERLINE_V - 0.004), float(SEA_WATERLINE_V + 0.004), vRaw)));

    // 1. Live drifting volumetric sky clouds at TRUE INFINITY (strictly masked behind skyscraper silhouettes!).
    // Walking moves the skyscrapers in front of these slowly drifting clouds.
    If(hitSky.greaterThan(float(0.02)), () => {
      const skyDirHoriz = max(viewDir.y, float(0.035));
      const cloudPlane = viewDir.xz.div(skyDirHoriz.add(0.14)).mul(0.42);
      const windA = vec2(uTime.mul(0.0065), uTime.mul(0.0018));
      const windB = vec2(uTime.mul(0.0105), uTime.mul(-0.0022));
      const cA = mx_fractal_noise_float(cloudPlane.mul(1.25).add(windA), 2, 2.1, 0.52, 1.0);
      const cB = mx_noise_float(cloudPlane.mul(2.85).add(windB));
      const cloudField = smoothstep(float(0.12), float(0.68), cA.mul(0.72).add(cB.mul(0.28)));
      const elevFade = smoothstep(float(0.01), float(0.18), viewDir.y).mul(float(1.0).sub(smoothstep(float(0.65), float(0.95), viewDir.y).mul(0.45)));
      const sd2 = sunDot.mul(sunDot);
      const sunRim = sd2.mul(sd2);
      const cloudDay = mix(vec3(0.86, 0.91, 0.96), vec3(1.04, 1.01, 0.95), sunRim);
      const cloudGold = mix(vec3(0.54, 0.44, 0.48), vec3(1.18, 0.72, 0.42), sunRim.mul(0.85).add(0.15));
      const cloudNight = mix(vec3(0.06, 0.11, 0.21), vec3(0.16, 0.24, 0.40), sunRim);
      const cloudCol = mix(mix(cloudDay, cloudGold, uWindowGoldenMix), cloudNight, uWindowNightMix);
      const cloudAmt = cloudField.mul(elevFade).mul(hitSky).mul(mix(float(0.22), float(0.16), uWindowNightMix));
      sceneCol.assign(mix(sceneCol, cloudCol, cloudAmt));

      // Subtle high-altitude distant aircraft navigation strobe (band-guarded -> skipped on >95% of sky pixels!)
      const acVis = uWindowGoldenMix.mul(0.65).add(uWindowNightMix.mul(1.25));
      If(acVis.greaterThan(float(0.05)).and(abs(vSky.sub(float(0.135))).lessThan(float(0.022))), () => {
        const acU = fract(uTime.mul(0.0042).add(0.72));
        const acV = float(0.135).add(sin(uTime.mul(0.09)).mul(0.008));
        const acDu = fract(uSky.sub(acU).add(0.5)).sub(0.5).mul(4.0);
        const acDv = vSky.sub(acV);
        const acDist2 = acDu.mul(acDu).add(acDv.mul(acDv));
        const acSpot = float(1.0).sub(smoothstep(float(0.0000014), float(0.0000144), acDist2));
        const ab = sin(uTime.mul(4.2)).mul(0.5).add(0.5);
        const ab2 = ab.mul(ab);
        const acBlink = ab2.mul(ab2).mul(ab2);
        const acCol = mix(vec3(1.2, 0.95, 0.85), vec3(1.6, 0.22, 0.14), step(float(0.5), fract(uTime.mul(0.75))));
        sceneCol.addAssign(acCol.mul(acSpot).mul(acBlink.mul(0.85).add(0.15)).mul(hitSky).mul(acVis));
      });
    });

    // 2. Depth-tiered aerial perspective, dynamic glass curtain-wall specular & spire beacons (buildings only!)
    If(bldgMask.greaterThan(float(0.02)), () => {
      // 2a. Depth-separated atmospheric perspective: foreground waterfront towers stay rich & tactile
      // while deeper Midtown towers recede naturally into luminous atmospheric air + riverfront mist.
      const depthBand = smoothstep(float(0.16), float(0.84), hitDepth);
      const nearPop = float(1.0).sub(smoothstep(float(0.08), float(0.42), hitDepth)).mul(bldgMask);
      const luma = dot(sceneCol, vec3(0.299, 0.587, 0.114));
      sceneCol.assign(mix(sceneCol, sceneCol.sub(luma).mul(1.09).add(luma), nearPop.mul(0.65)));

      const riverMist = smoothstep(float(SEA_WATERLINE_V - 0.052), float(SEA_WATERLINE_V), vRaw).mul(
        float(1.0).sub(smoothstep(float(SEA_WATERLINE_V - 0.002), float(SEA_WATERLINE_V + 0.004), vRaw)),
      );
      const sd2 = sunDot.mul(sunDot);
      const sunHazeBoost = sd2.mul(sunDot).mul(0.6);
      const airDay = mix(vec3(0.54, 0.69, 0.86), vec3(0.86, 0.90, 0.96), sunHazeBoost);
      const airGold = mix(vec3(0.62, 0.48, 0.46), vec3(1.12, 0.66, 0.34), sunHazeBoost.mul(0.85).add(0.25));
      const airNight = mix(vec3(0.04, 0.09, 0.19), vec3(0.10, 0.19, 0.36), sunHazeBoost);
      const airCol = mix(mix(airDay, airGold, uWindowGoldenMix), airNight, uWindowNightMix);

      const hazeWeight = depthBand.mul(mix(mix(float(0.21), float(0.28), uWindowGoldenMix), float(0.18), uWindowNightMix))
        .add(riverMist.mul(mix(float(0.14), float(0.10), uWindowNightMix)));
      const nightProtect = float(1.0).sub(uWindowNightMix.mul(smoothstep(float(0.25), float(0.65), luma)).mul(0.75));
      sceneCol.assign(mix(sceneCol, airCol, clamp(hazeWeight.mul(bldgMask).mul(nightProtect), float(0.0), float(0.46))));

      // 2b. Clean view-dependent glass curtain-wall Fresnel sheen & directional sunlight reflection!
      const skyBounce = clamp(viewDir.y.mul(0.8).add(0.45), float(0.15), float(1.0));
      const sunGlint = sd2.mul(sd2).mul(sunDot);
      const vg1 = float(1.0).sub(clamp(abs(viewDir.y), float(0.0), float(1.0)));
      const viewGrazing = vg1.mul(vg1);
      const glassSpecDay = mix(vec3(0.76, 0.88, 1.0), vec3(1.05, 1.02, 0.96), sunGlint).mul(skyBounce);
      const glassSpecGold = mix(vec3(0.86, 0.56, 0.42), vec3(1.38, 0.78, 0.34), sunGlint.mul(0.8).add(0.2));
      const glassSpecNight = vec3(0.20, 0.46, 0.78).mul(skyBounce);
      const glassSpec = mix(mix(glassSpecDay, glassSpecGold, uWindowGoldenMix), glassSpecNight, uWindowNightMix);
      const glassStrength = hitGlass.mul(bldgMask).mul(viewGrazing).mul(
        mix(mix(float(0.09), float(0.15), uWindowGoldenMix), float(0.06), uWindowNightMix),
      );
      sceneCol.addAssign(glassSpec.mul(glassStrength));

      // Subtle atmospheric window scintillation (guarded -> zero 3D Simplex noise cost in Daylight!)
      const twinkleAmt = uWindowNightMix.mul(0.22).add(uWindowGoldenMix.mul(0.08));
      If(twinkleAmt.greaterThan(float(0.01)), () => {
        const winCell = mx_noise_float(vec3(uSky.mul(920.0), vSky.mul(360.0), uTime.mul(0.55)));
        const twinkle = smoothstep(float(0.38), float(0.82), winCell).mul(smoothstep(float(0.28), float(0.75), luma));
        sceneCol.addAssign(sceneCol.mul(twinkle).mul(twinkleAmt).mul(bldgMask));
      });

      // 2c. Real-time blinking FAA red aviation obstruction beacons (vertical-band guarded -> skips ~75% of building pixels!)
      If(vSky.greaterThan(float(0.075)).and(vSky.lessThan(float(0.345))), () => {
        const beaconSum = float(0.0).toVar("spireBeaconSum");
        for (const [bu, bv, phase] of SPIRE_BEACONS) {
          const dU = fract(uSky.sub(float(bu)).add(0.5)).sub(0.5).mul(4.0);
          const dV = vSky.sub(float(bv));
          const d2 = dU.mul(dU).add(dV.mul(dV));
          const spot = float(1.0).sub(smoothstep(float(0.0000018), float(0.000016), d2));
          const bp = sin(uTime.mul(2.1).add(float(phase))).mul(0.5).add(0.5);
          const bp2 = bp.mul(bp);
          const pulse = bp2.mul(bp2).mul(bp);
          beaconSum.addAssign(spot.mul(pulse.mul(0.82).add(0.18)));
        }
        const beaconGain = mix(mix(float(0.45), float(1.45), uWindowGoldenMix), float(2.25), uWindowNightMix);
        sceneCol.addAssign(vec3(1.0, 0.13, 0.08).mul(beaconSum).mul(beaconGain));
      });
    });

    // 3. Sky-occluded Sun/Moon disc + delicate crepuscular wrap-glow around skyscraper silhouettes
    const warm = mix(vec3(0.32, 0.24, 0.16), vec3(1.5, 0.54, 0.14), uWindowGoldenMix);
    const glow = mix(warm, vec3(0.17, 0.32, 0.68), uWindowNightMix);
    const disc = float(1.0).sub(smoothstep(float(.0044), float(.0065), sep));
    const halo = float(1.0).div(sep.mul(sep).mul(128.0).add(1.0));
    const skyOcc = hitSky;
    // Disc is strictly occluded behind buildings; soft atmospheric Mie halo subtly wraps around tower edges
    sceneCol.addAssign(glow.mul(disc.mul(7.0).mul(skyOcc).add(halo.mul(skyOcc.mul(0.84).add(0.16)))));

    // Architectural curtain-wall low-iron glazing integration:
    // - Subtle glass transmission tint & soft recessed bronze/stone reveal shading around window edges
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), float(0.0), float(1.0));
    const fresnel = pow(float(1.0).sub(ndv), float(3.4));
    const winUv = uv();
    const edgeV = smoothstep(float(0.0), float(0.085), min(winUv.y, float(1.0).sub(winUv.y)));
    const edgeH = smoothstep(float(0.0), float(0.045), min(winUv.x, float(1.0).sub(winUv.x)));
    const revealShadow = mix(float(0.82), float(1.0), edgeV.mul(float(0.58).add(edgeH.mul(0.42))));
    const glassTint = mix(
      mix(vec3(0.94, 0.98, 1.0), vec3(0.99, 0.96, 0.93), uWindowGoldenMix),
      vec3(0.92, 0.96, 1.0),
      uWindowNightMix,
    );
    const transmission = float(1.0).sub(fresnel.mul(0.18));
    const exposed = sceneCol.mul(glassTint).mul(uWindowExposure).mul(revealShadow).mul(transmission);
    // Keep bright night skyscraper lights vivid & razor-sharp while softly capping right under bloom threshold
    const nightSafe = exposed.div(float(1.0).add(exposed.mul(0.24))).mul(1.18);
    const crispOut = mix(exposed, nightSafe, uWindowNightMix);
    return crispOut;
  };

  // Keep the window UVs and silhouettes, but place them at sky depth behind real exterior
  // geometry; interior mullions still occlude both. The depth is set on the vertex (z = k*w),
  // not with depthNode: a fragment shader that writes depth turns off early depth rejection,
  // and this is the hall's most expensive shader (16K panorama + live sea).
  const skyDepthPosition = () => {
    const clip = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(positionLocal, 1.0)).toVar();
    return vec4(clip.xy, clip.w.mul(.999995), clip.w);
  };

  // On WebGL the first material swap can block for shader compilation.
  // Reserve distinct sampler slots up front, but fetch only the active panorama.
  // Until the other images arrive, both blend weights are zero.
  const placeholder = () => {
    const tex = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    tex.colorSpace = skyline.initial.colorSpace;
    tex.needsUpdate = true;
    disposables.push(tex);
    return texture(tex);
  };
  const mobileSky = mobile && !sea ? {
    day: texture(skyline.initial), golden: placeholder(), night: placeholder(),
    goldenMix: uniform(0), nightMix: uniform(0), ready: false,
  } : null;

  const makeParallaxSkylineWindow = (src?: MeshStandardMaterial, singleTex?: Texture) => {
    // Single-tex instant boot (only 1 skyline downloaded before reveal!) or full 3-mood crossfade material.
    const wm = new MeshStandardNodeMaterial({
      color: new Color("#05080e"),
      roughness: 0.04,
      metalness: 0.05,
      // No interior reflection on the exterior glass (hall env map mirrored on the panes looked fake).
      envMapIntensity: 0.0,
      side: DoubleSide,
    });
    wm.emissiveNode = Fn(() => {
      const coords = buildWindowSkyCoords();
      const { uSky, vSky, uBase, vBase, vRaw } = coords;
      const skyUv = vec2(uSky, vSky);
      // Primary 8K/4K fetch outside dynamic branches (explicit lod 0 on non-mipmapped fallback textures)
      const blended = mobileSky
        ? mix(
            mix(mobileSky.day.sample(skyUv).level(float(0)).rgb, mobileSky.golden.sample(skyUv).level(float(0)).rgb, mobileSky.goldenMix),
            mobileSky.night.sample(skyUv).level(float(0)).rgb, mobileSky.nightMix,
          )
        : singleTex ? texture(singleTex, skyUv, float(0.0)).rgb
        : mix(
            mix(texture(skyDayTex, skyUv, float(0.0)).rgb, texture(skyGoldenTex, skyUv, float(0.0)).rgb, uWindowGoldenMix),
            texture(skyNightTex, skyUv, float(0.0)).rgb,
            uWindowNightMix,
          );
      // The boot material shares the compact phone water shader.
      // the live sea arrives with the async-precompiled 16K material and the 3-mood crossfade material.
      const seaPrep = sea && !singleTex ? sea.prepare(coords.viewDir) : null;
      const pano8 = (u: Node<"float">, v: Node<"float">) => {
        const p = vec2(fract(u), clamp(v, float(0.004), float(0.996)));
        if (singleTex) return texture(singleTex, p, float(0.0)).rgb;
        return mix(
          mix(texture(skyDayTex, p, float(0.0)).rgb, texture(skyGoldenTex, p, float(0.0)).rgb, uWindowGoldenMix),
          texture(skyNightTex, p, float(0.0)).rgb,
          uWindowNightMix,
        );
      };
      const seaCtx = seaPrep ? {
        prep: seaPrep,
        // Non-mipmapped 4K fallback (shown only until the 16K tiles bind): single-tap reflections keep the
        // shader small so its post-reveal compile stays short.
        samplePano: (u: Node<"float">, v: Node<"float">, lod: Node<"float">) => {
          void lod;
          return pano8(u, v);
        },
        photoLow: () => blur4(pano8, uBase, vBase, 0.0016, 0.0042),
      } : undefined;
      return buildWindowEmissive(blended, coords, (dx, dz) => {
        const uRefl = fract(uBase.add(dx.mul(0.0055)));
        const vRefl = clamp(float(0.571).sub(abs(vRaw.sub(0.571)).mul(0.56)).add(dz.mul(0.026)), float(0.04), float(0.565));
        const reflUv = vec2(uRefl, vRefl);
        if (mobileSky) return mix(
          mix(mobileSky.day.sample(reflUv).level(float(0)).rgb, mobileSky.golden.sample(reflUv).level(float(0)).rgb, mobileSky.goldenMix),
          mobileSky.night.sample(reflUv).level(float(0)).rgb, mobileSky.nightMix,
        );
        if (singleTex) return texture(singleTex, reflUv, float(0.0)).rgb;
        return mix(
          mix(texture(skyDayTex, reflUv, float(0.0)).rgb, texture(skyGoldenTex, reflUv, float(0.0)).rgb, uWindowGoldenMix),
          texture(skyNightTex, reflUv, float(0.0)).rgb,
          uWindowNightMix,
        );
      }, seaCtx);
    })();
    if (src) disposables.push(src);
    disposables.push(wm);
    wm.vertexNode = skyDepthPosition();
    return wm;
  };

  const makeParallaxSkylineWindow16k = (texL: Texture, texR: Texture) => {
    // Dedicated WebGPU MeshStandardNodeMaterial with fresh immutable GPUBindGroup for effective-16K (2x 8192x4096):
    // Continuous analytical seam-free LOD eliminates both u=0 and u=0.5 mip seams while single-tile branching cuts 16K fetches 4x -> 1x!
    const wm = new MeshStandardNodeMaterial({
      color: new Color("#05080e"),
      roughness: 0.04,
      metalness: 0.05,
      // No interior reflection on the exterior glass (hall env map mirrored on the panes looked fake).
      envMapIntensity: 0.0,
      side: DoubleSide,
    });
    wm.emissiveNode = Fn(() => {
      const coords = buildWindowSkyCoords();
      const { uSky, vSky, uBase, vBase, vRaw } = coords;
      const uWrapped = fract(uSky);
      const isRight = step(float(0.5), uWrapped);
      const uLocal = mix(uWrapped.mul(2.0), uWrapped.sub(0.5).mul(2.0), isRight);
      // Exact 1px circular overlap gutter mapping (8190 unique cols + 2px gutter = 8192):
      const uTile = uLocal.mul(8190.0 / 8192.0).add(1.0 / 8192.0);
      const tileUv = vec2(uTile, vSky);

      // 100% continuous screen-space derivatives from smooth base cylinder coords -> zero mip seam
      // anywhere in 360° AND zero mip-blur halo along 3D parallax building silhouettes!
      const uA = uBase;
      const uB = fract(uBase.add(0.5));
      const dUdx = min(abs(dFdx(uA)), abs(dFdx(uB))).mul(16380.0);
      const dUdy = min(abs(dFdy(uA)), abs(dFdy(uB))).mul(16380.0);
      const dVdx = abs(dFdx(vBase)).mul(4096.0);
      const dVdy = abs(dFdy(vBase)).mul(4096.0);
      const rho = max(
        sqrt(dUdx.mul(dUdx).add(dVdx.mul(dVdx))),
        sqrt(dUdy.mul(dUdy).add(dVdy.mul(dVdy))),
      );
      // -0.72 crisp negative mip bias: tack-sharp skyscraper window mullions & bridge cables up close with smooth anti-shimmering!
      const lod = clamp(log2(max(rho, float(1.0))).sub(0.72), float(0.0), float(4.0));

      // Single-tile explicit-LOD fetch (textureSampleLevel): halves primary 16K texture bandwidth with 0 visual change!
      const blended = vec3(0.0).toVar();
      If(isRight.greaterThan(float(0.5)), () => {
        blended.assign(texture(texR, tileUv, lod).rgb);
      }).Else(() => {
        blended.assign(texture(texL, tileUv, lod).rgb);
      });

      const seaPrep = sea ? sea.prepare(coords.viewDir) : null;
      const pano16 = (u: Node<"float">, v: Node<"float">, lodIn: Node<"float">) => {
        const uw = fract(u);
        const right = step(float(0.5), uw);
        const ul = mix(uw.mul(2.0), uw.sub(0.5).mul(2.0), right);
        const p = vec2(ul.mul(8190.0 / 8192.0).add(1.0 / 8192.0), clamp(v, float(0.002), float(0.998)));
        const lodC = clamp(lodIn, float(0.0), float(9.0));
        const col = vec3(0.0).toVar();
        If(right.greaterThan(float(0.5)), () => {
          col.assign(texture(texR, p, lodC).rgb);
        }).Else(() => {
          col.assign(texture(texL, p, lodC).rgb);
        });
        return col;
      };
      const seaCtx = seaPrep ? {
        prep: seaPrep,
        samplePano: pano16,
        // The photo's own water, blurred more with distance below the shore (kills its frozen ripples).
        photoLow: () => pano16(uBase, vBase, mix(float(3.2), float(5.6),
          smoothstep(float(SEA_WATERLINE_V + 0.01), float(SEA_WATERLINE_V + 0.16), vRaw))),
      } : undefined;
      return buildWindowEmissive(blended, coords, (dx, dz) => {
        const uReflW = fract(uBase.add(dx.mul(0.0055)));
        const isReflR = step(float(0.5), uReflW);
        const uReflLocal = mix(uReflW.mul(2.0), uReflW.sub(0.5).mul(2.0), isReflR);
        const uReflTile = uReflLocal.mul(8190.0 / 8192.0).add(1.0 / 8192.0);
        const vRefl = clamp(float(0.571).sub(abs(vRaw.sub(0.571)).mul(0.56)).add(dz.mul(0.026)), float(0.04), float(0.565));
        const reflUv = vec2(uReflTile, vRefl);
        const reflLod = clamp(lod.add(2.0), float(1.5), float(5.0));
        const reflCol = vec3(0.0).toVar();
        If(isReflR.greaterThan(float(0.5)), () => {
          reflCol.assign(texture(texR, reflUv, reflLod).rgb);
        }).Else(() => {
          reflCol.assign(texture(texL, reflUv, reflLod).rgb);
        });
        return reflCol;
      }, seaCtx);
    })();
    wm.vertexNode = skyDepthPosition();
    return wm;
  };

  const bindWindowMaterial = (mat: MeshStandardNodeMaterial) => {
    for (const mesh of windowMeshes) {
      mesh.material = mat;
    }
  };

  // ---- B2. Living Atmospheric Vaulted Skylight Dome (drifting wispy cirrus clouds + directional sunlit warmth!) ----
  let skylightMatCache: MeshStandardNodeMaterial | null = null;
  const makeAtmosphericSkylight = (src: MeshStandardMaterial) => {
    const sm = new MeshStandardNodeMaterial({
      side: DoubleSide,
      color: new Color("#101824"),
      roughness: 0.14,
      metalness: 0.02,
    });
    const domePos = positionWorld.xz.mul(0.082);
    const drift = vec2(uTime.mul(0.008), uTime.mul(0.004));
    // 2-octave FBM saves ~33% ALU across the vaulted skylight dome while preserving soft wispy cloud motion!
    const cloudA = mx_fractal_noise_float(domePos.add(drift), 2, 2.0, 0.52, 1.0);
    const cloudMask = smoothstep(float(-0.12), float(0.55), cloudA);
    // Match the roof highlight to the solar key.
    const radialDir = normalize(positionWorld.xz.add(vec2(0.001, 0.001)));
    const sunDot = clamp(dot(radialDir, normalize(solar.xz)).mul(0.5).add(0.5), float(0.0), float(1.0));
    const sunHaze = pow(sunDot, float(3.0)).mul(float(1.0).sub(uWindowNightMix));
    const skyBase = uSkylightColor.mul(float(0.56).add(cloudMask.mul(0.89)));
    const skyWithSun = skyBase.add(vec3(0.42, 0.34, 0.22).mul(sunHaze.mul(0.55)));
    const view = normalize(positionWorld.sub(cameraPosition));
    const alignment = max(dot(view, solar), 0);
    const corona = pow(alignment, 42).mul(1.6).add(pow(alignment, 720).mul(12));
    sm.emissiveNode = skyWithSun.add(vec3(1, .83, .62).mul(corona).mul(float(1).sub(uWindowNightMix))).mul(uSkylightEmit);
    disposables.push(sm, src);
    return sm;
  };

  // ---- C. Physical Polished Marble with Honed Stone Micro-Grain Planar Reflection (exclusively on shell Calacatta!) ----
  const marbleNodeCache = new Map<string, MeshPhysicalNodeMaterial>();
  const luminance3 = (c: Node<"vec3">) => dot(c, vec3(.2126, .7152, .0722));
  const makeReflectiveMarble = (src: MeshStandardMaterial, isDark: boolean) => {
    const cached = marbleNodeCache.get(src.uuid);
    if (cached) return cached;
    const pm = new MeshPhysicalNodeMaterial({
      side: src.side,
      color: src.color.clone().multiplyScalar(isDark ? 0.84 : 0.72),
      map: src.map,
      normalMap: src.normalMap,
      normalScale: src.normalScale.clone().multiplyScalar(1.28),
      roughnessMap: src.roughnessMap,
      roughness: isDark ? Math.max(0.20, src.roughness * 0.82) : Math.max(0.22, src.roughness * 0.84),
      metalness: src.metalness,
      lightMap: src.lightMap,
      lightMapIntensity: src.lightMapIntensity,
      clearcoat: isDark ? 0.84 : 0.76,
      clearcoatRoughness: isDark ? 0.09 : 0.11,
      envMapIntensity: isDark ? 1.12 : 0.92,
    });
    // Zero-extra-pass analytical honed Calacatta marble reflection sheen + live central-core & ceiling bounce glow!
    // Guarded by a warp-coherent 1F floor branch so walls, columns, plinths & upper floors skip all Perlin noise ALU.
    if (!isDark && src.userData.isFloorShell === true) {
      pm.emissiveNode = Fn(() => {
        const out = vec3(0.0).toVar();
        If(positionWorld.y.lessThan(float(0.07)).and(normalWorld.y.greaterThan(float(0.74))), () => {
          const floorYMask = float(1).sub(smoothstep(0.012, 0.065, positionWorld.y));
          const upMask = smoothstep(float(0.75), float(0.96), normalWorld.y);
          const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
          const fresnel = float(0.10).add(pow(float(1.0).sub(ndv), float(3.2)).mul(0.38));
          const stoneGrain = mx_noise_float(positionWorld.xz.mul(2.4), 0.16, 0.92);
          const distR = positionWorld.xz.length();
          const corePool = float(1).sub(smoothstep(2.8, 18.5, distR));
          const domeRing = float(1).sub(smoothstep(7.5, 25.0, distR)).mul(smoothstep(float(3.2), float(8.5), distR));
          const coreBounce = uCoreColor.mul(corePool.mul(0.28).mul(uCoreIntensity));
          const ceilBounce = uCeilingColor.mul(domeRing.mul(0.045).mul(uCeilingIntensity));
          const reflMask = floorYMask.mul(upMask).mul(fresnel).mul(stoneGrain).mul(uReflectStrength);
          out.assign(coreBounce.add(ceilBounce).mul(reflMask));
        });
        // Fold the promenade into twelve sectors. Only the nearest pendant
        // contributes a pool of light, with no extra per-object light passes.
        const r = positionWorld.xz.length();
        If(r.greaterThan(21.5).and(normalWorld.y.greaterThan(.95)).and(positionWorld.y.lessThan(14.1)), () => {
          const sector = Math.PI / 6;
          const angle = atan(positionWorld.x, positionWorld.z).div(sector);
          const offset = fract(angle.add(.5)).sub(.5).mul(sector);
          const arc = offset.mul(r);
          const dr = r.sub(24.86);
          const falloff = float(1).div(float(1).add(dr.mul(dr).add(arc.mul(arc)).mul(.47)));
          const wash = falloff.mul(falloff).mul(uCoveWarmMul).mul(mobile ? 0 : 1);
          out.addAssign(vec3(.58, .31, .115).mul(wash));
        });
        return out;
      })();
    }
    // Laid stone: level floors become radial large-format slabs (1.2 m rings, ~1.25 m arcs) with 3.6 mm joints.
    // Every slab shows a different cut of the block and a slight shade difference, as real quarried stone does;
    // walls, counters and columns keep their modelled UVs. Joints are matte and do not mirror the hall.
    // Skip radial layout and hashing on vertical surfaces. Texture reads stay in uniform control flow.
    const levelFloor = smoothstep(float(0.8), float(0.97), normalWorldGeometry.y);
    if (src.map) {
      src.map.updateMatrix();
      const me = src.map.matrix.elements;
      const baseUv = uv();
      const modUv = vec2(
        baseUv.x.mul(me[0]).add(baseUv.y.mul(me[3])).add(me[6]),
        baseUv.x.mul(me[1]).add(baseUv.y.mul(me[4])).add(me[7]),
      );
      const ring = 1.2, arc = 1.25, joint = .0018;
      const xz = positionWorld.xz;
      // Derivatives come from the continuous position, before the per-slab
      // transform. Differentiating a random offset produces blurry mip seams.
      const slabBaseUv = xz.div(isDark ? 3.4 : 4.9);
      const tint = src.color.clone().multiplyScalar(isDark ? 0.84 : 0.72);
      const tintVec = vec3(tint.r, tint.g, tint.b);
      const grout = vec3(isDark ? .05 : .36, isDark ? .045 : .34, isDark ? .04 : .31);
      const baseRough = pm.roughness;
      const baseCoat = pm.clearcoat;

      // Share the stone cut and seam coverage across the colour and specular channels.
      // xy offsets the quarry texture, z varies the slab finish, w is visible grout coverage.
      const slab = Fn(() => {
        const footprint = fwidth(xz).length().mul(0.7071).max(1e-5);
        const result = vec4(0, 0, .5, 0).toVar();
        If(levelFloor.greaterThan(float(0.01)), () => {
          const radius = xz.length();
          const ringPos = radius.div(ring);
          const ringIdx = tslFloor(ringPos);
          const segments = tslFloor(ringIdx.add(.5).mul(ring * 2 * Math.PI / arc)).max(6);
          const theta = atan(xz.y, xz.x).div(2 * Math.PI).add(.5);
          const segPos = theta.mul(segments);
          const radialEdge = min(fract(ringPos), float(1).sub(fract(ringPos))).mul(ring);
          const arcLen = radius.mul(2 * Math.PI).div(segments);
          const arcEdge = min(fract(segPos), float(1).sub(fract(segPos))).mul(arcLen);
          const edge = min(radialEdge, arcEdge);
          // Overlap of the pixel footprint with a 3.6 mm joint. Distant joints occupy
          // a fraction of a pixel, so they fade without growing into broad matte bands.
          const halfPixel = footprint.mul(.5);
          const overlap = min(edge.add(halfPixel), float(joint)).sub(max(edge.sub(halfPixel), float(-joint)));
          const coverage = clamp(overlap.div(footprint), 0, 1).mul(smoothstep(1.15, 1.3, radius)).mul(levelFloor);
          const layer = tslFloor(positionWorld.y.add(.25).mul(2));
          const seed = ringIdx.mul(257).add(tslFloor(segPos)).add(layer.mul(8192)).add(isDark ? 500000 : 0);
          result.assign(vec4(hash(seed), hash(seed.add(13.1)), hash(seed.add(29.7)), coverage));
        });
        return result;
      })().toVar();

      const angle = slab.x.mul(Math.PI * 2);
      const axis = vec2(cos(angle), sin(angle));
      const across = vec2(axis.y.negate(), axis.x);
      const scale = slab.y.mul(.57).add(.77);
      const rotate = (v: Node<"vec2">) => vec2(dot(v, axis), dot(v, across)).mul(scale);
      const cutUv = rotate(slabBaseUv).add(slab.xy.mul(7.71));
      const dx = rotate(dFdx(slabBaseUv)), dy = rotate(dFdy(slabBaseUv));
      const relief = !isDark && honing ? texture(honing, cutUv).grad(dx, dy).rgb.toVar() : null;
      if (relief) {
        // Invert the cut rotation for the two slope channels. This keeps
        // highlights registered to the veins through a full camera turn.
        const slope = relief.xy.sub(128 / 255);
        const delta = axis.mul(slope.x).add(across.mul(slope.y)).mul(.21).mul(levelFloor);
        const perturbed = normalize(normalViewGeometry.add(cameraViewMatrix.mul(vec4(delta.x, 0, delta.y, 0)).xyz));
        pm.normalNode = perturbed;
        pm.clearcoatNormalNode = perturbed;
      }
      pm.colorNode = Fn(() => {
        // A shared TSL variable first used in a nested If is initialized
        // only on that path in WGSL. Evaluate the cut in uniform flow so
        // flat floors use the same slab seed as the bevels and roughness.
        const cut = texture(src.map!, cutUv).grad(dx, dy).rgb;
        const modelled = texture(src.map!, modUv).rgb;
        const base = mix(modelled, cut, levelFloor);
        // Calacatta: warm white ground, crisper grey veins; Emperador keeps its own palette, just a touch richer.
        const graded = isDark
          ? base.mul(float(.92).add(slab.z.mul(.16)))
          : mix(vec3(luminance3(base)), base, 1.1).sub(.86).mul(1.24).add(.86).mul(vec3(1.0, .985, .955)).mul(float(.92).add(slab.z.mul(.13)));
        const stone = mix(graded.clamp(0, 1), grout, slab.w).mul(tintVec);
        if (!mobile) return stone;
        const edge = smoothstep(20.5, 23.6, xz.length());
        const side = smoothstep(24.2, 26.45, xz.length());
        return stone.mul(float(1).sub(edge.mul(.28)).add(side.mul(.19)));
      })();
      // The polish varies within a slab. Fine mineral relief broadens
      // reflections without increasing the screen-space reflection radius.
      const grain = relief ? relief.z.sub(.39).mul(.32) : mx_noise_float(xz.mul(19), .029, 0);
      const polish = slab.z.sub(.5).mul(.066).add(baseRough).add(grain.mul(levelFloor)).clamp(.13,.52);
      pm.clearcoatRoughnessNode = mix(polish.mul(.41), float(.65), slab.w);
      pm.roughnessNode = mix(polish, float(.85), slab.w);
      pm.clearcoatNode = mix(float(baseCoat), float(0), slab.w);
    }
    if (currentEnvMap) pm.envMap = currentEnvMap;
    // Screen-space reflections key off clearcoat (see floorEngine): joints carry none, so they stay matte.
    for (const entry of lightmapped) {
      if (entry.mat === src) entry.mat = pm;
    }
    envMats.set(pm, pm.envMapIntensity);
    disposables.push(pm, src);
    marbleNodeCache.set(src.uuid, pm);
    return pm;
  };

  // ---- D. Optical Low-Iron Architectural Glass (Elevators, Gallery Balustrades, Central Crystal Core) ----
  const hallProbeHit = (ray: Node<"vec3">) => {
    const a = dot(ray.xz, ray.xz).max(.0001);
    const b = dot(positionWorld.xz, ray.xz);
    const c = dot(positionWorld.xz, positionWorld.xz).sub(FLOOR.radii.wall ** 2);
    const wall = sqrt(b.mul(b).sub(a.mul(c)).max(0)).sub(b).div(a);
    const cap = mix(positionWorld.y, float(FLOOR.room.height).sub(positionWorld.y), step(0, ray.y));
    return positionWorld.add(ray.mul(min(wall, cap.div(ray.y.abs().max(.001)))));
  };
  const glassNodeCache = new Map<string, MeshPhysicalNodeMaterial>();
  const makeArchitecturalGlass = (src: MeshStandardMaterial, isCore: boolean) => {
    const cached = glassNodeCache.get(src.uuid);
    if (cached) return cached;
    const gm = new MeshPhysicalNodeMaterial({
      color: new Color(isCore ? "#a2dcf2" : "#dff2f4"),
      roughness: 0.035,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.035,
      envMapIntensity: isCore ? 2.4 : 2.25,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const edge = pow(float(1.0).sub(ndv), float(2.5));
    gm.opacityNode = float(isCore ? 0.09 : 0.075).add(edge.mul(isCore ? 0.36 : 0.38));
    const tint = isCore
      ? uCoreColor.mul(edge.mul(0.32).mul(uCoreIntensity))
      : vec3(0.46, 0.78, 0.85).mul(edge.mul(0.16));
    gm.emissiveNode = tint;
    if (initialEnv && !mobile) {
      // Project the reflected ray onto the hall cylinder and sample the
      // Cycles probe from its actual capture position (see environment()).
      const view = normalize(positionWorld.sub(cameraPosition));
      const ray = view.sub(normalWorldGeometry.mul(dot(view, normalWorldGeometry).mul(2)));
      const hit = hallProbeHit(ray);
      const direction = normalize(hit.sub(vec3(0, 3.6, 8.5)));
      const reflection = texture(initialEnv, equirectUV(direction), 0).rgb.min(3.0);
      const gain = float(.20).add(edge.mul(.43)).mul(float(1).sub(uWindowNightMix.mul(.78)));
      // A round trip through a parallel glass sheet displaces the rear
      // reflection along the pane. Use Snell's law for the internal angle.
      const normal = normalWorldGeometry.mul(mix(float(1), float(-1), step(0, dot(view, normalWorldGeometry))));
      const inside = refract(view, normal, float(1 / 1.52));
      const cosInside = dot(inside, normal).abs().max(.1);
      const path = float(isCore ? .036 : .024).div(cosInside);
      const shift = inside.add(normal.mul(cosInside)).mul(path);
      const behind = normalize(hit.add(shift).sub(vec3(0, 3.6, 8.5)));
      const rear = texture(initialEnv, equirectUV(behind), 0).rgb.min(3)
        .mul(vec3(.80, .99, .94));
      gm.emissiveNode = tint.add(mix(reflection, rear, float(.4).sub(edge.mul(.32))).mul(gain))
        .add(vec3(.015, .13, .15).mul(edge).mul(uWindowNightMix));
    }
    if (currentEnvMap) gm.envMap = currentEnvMap;
    envMats.set(gm, gm.envMapIntensity);
    disposables.push(gm, src);
    glassNodeCache.set(src.uuid, gm);
    return gm;
  };

  // Track architectural emitter & central neon core materials for smooth real-time transitions
  const trackedEmits: TrackedEmitMat[] = [];
  const lights = marketLights();
  const coreGlass = new Set<MeshPhysicalNodeMaterial>();
  // A single shared shader graph drives both static strips and moving rods.
  // No per-rod colour uploads or extra lights/passes.
  const led = (intensity: number, bright = false) => {
    const mat = new MeshBasicNodeMaterial();
    mat.colorNode = (bright ? lights.highlight : lights.core).mul(uCoreIntensity).mul(uHoloBoost).mul(intensity);
    disposables.push(mat);
    return mat;
  };
  const primaryLED = led(2.8), highlightLED = led(3.3, true), accentLED = led(1.85);
  const seenEmit = new Set<string>();
  const coveNodeCache = new Map<string, MeshStandardNodeMaterial>();
  let windowMatCache: MeshStandardNodeMaterial | null = null;
  const ceilingNeonPts: number[] = [];
  let pillarCrownMaxY = 0;
  const harvestV = new Vector3();

  const makeCeilingReactiveCove = (src: MeshStandardMaterial, baseEmit: number) => {
    const cached = coveNodeCache.get(src.uuid);
    if (cached) return cached;
    const nm = new MeshStandardNodeMaterial({
      color: src.color.clone(),
      roughness: src.roughness,
      metalness: src.metalness,
    });
    // Mask strictly to the vaulted atrium ceiling: oculus halos + 12 radial roof ribs + 12 vaulted arches
    const yMask = smoothstep(float(15.4), float(16.1), positionWorld.y);
    const rDist = positionWorld.xz.length();
    const rMask = float(1).sub(smoothstep(22, 23.6, rDist));
    const ceilingMask = yMask.mul(rMask);

    const warmRgb = vec3(src.emissive.r, src.emissive.g, src.emissive.b).mul(float(baseEmit)).mul(uCoveWarmMul);
    const ceilRgb = uCeilingColor.mul(uCeilingIntensity);
    // Keep the perimeter sconces warm. Let the smaller recessed strips
    // pick up the cyan of the central column once daylight fades.
    const trim = /soft warm accent/i.test(src.name)
      ? mix(warmRgb, vec3(.055, 1.13, 1.48), uWindowNightMix.mul(rMask).mul(.94))
      : warmRgb;
    nm.emissiveNode = mix(trim, ceilRgb, ceilingMask);
    disposables.push(nm, src);
    coveNodeCache.set(src.uuid, nm);
    return nm;
  };

  // ---- E. Lightweight In-Place PBR Surface Relief (zero extra MeshPhysical shader cost -> silky 60fps panning!) ----
  const tunedTactile = new Set<string>();
  const tuneTactileSurface = (m: MeshStandardMaterial, kind: "fabric" | "wood" | "leather" | "stone") => {
    if (tunedTactile.has(m.uuid)) return;
    tunedTactile.add(m.uuid);
    if (kind === "fabric") {
      m.normalScale.multiplyScalar(1.55);
      m.roughness = Math.min(0.95, m.roughness * 1.04);
      m.envMapIntensity = 0.28;
    } else if (kind === "leather") {
      m.normalScale.multiplyScalar(1.45);
      m.roughness = Math.max(0.28, m.roughness * 0.84);
      m.envMapIntensity = 0.68;
    } else if (kind === "wood") {
      m.normalScale.multiplyScalar(1.36);
      m.roughness = Math.max(0.37, m.roughness * 0.94);
      m.envMapIntensity = 0.68;
    } else {
      m.normalScale.multiplyScalar(1.36);
    }
  };

  model.traverse(child => {
    if (!(child instanceof Mesh)) return;
    // Enable Layer 1 (planar floor reflection) ONLY on macro shell, emit & holo core (skip heavy props/fixtures!)
    let curObj: Object3D | null = child;
    let inReflectLayer = false;
    while (curObj) {
      if (curObj.name === "shell" || curObj.name === "emit" || curObj.name === "HoloCoreFX") {
        inReflectLayer = true;
        break;
      }
      curObj = curObj.parent;
    }
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    // Never double-render heavy 16K dual-hemisphere skyline windows or FBM skylight dome inside the planar floor reflector!
    const skipReflectMesh = mats.some(m => m instanceof MeshStandardMaterial && /perimeter daylight window|daylight glazing/i.test(m.name));
    if (inReflectLayer && !skipReflectMesh) child.layers.enable(1);

    let replaced = false;
    const nextMats = mats.map(m => {
      if (!(m instanceof MeshStandardMaterial)) return m;
      if (/warm 3000k cove|soft warm accent/i.test(m.name)) {
        replaced = true;
        // Harvest exact 3D world-space vertices of vaulted ceiling neon lines so gold/silver sparks rain directly from them!
        const posAttr = child.geometry.getAttribute("position");
        if (posAttr && posAttr.count > 0 && ceilingNeonPts.length < 3600) {
          child.updateMatrixWorld(true);
          const stride = Math.max(1, Math.floor(posAttr.count / 180));
          for (let vi = 0; vi < posAttr.count && ceilingNeonPts.length < 3600; vi += stride) {
            harvestV.fromBufferAttribute(posAttr, vi).applyMatrix4(child.matrixWorld);
            const r = Math.hypot(harvestV.x, harvestV.z);
            if (harvestV.y >= 15.4 && r <= 23.0) {
              ceilingNeonPts.push(harvestV.x, harvestV.y, harvestV.z);
              if (r <= 4.8 && harvestV.y > pillarCrownMaxY) pillarCrownMaxY = harvestV.y;
            }
          }
        }
        return makeCeilingReactiveCove(m, Math.max(m.emissiveIntensity, 3.2));
      }
      if (/perimeter daylight window/i.test(m.name)) {
        replaced = true;
        if (!windowMatCache) {
          const hasAll3 = !!(skyline.day && skyline.golden && skyline.night);
          windowMatCache = makeParallaxSkylineWindow(m, hasAll3 ? undefined : skyline.initial);
        }
        if (!windowMeshes.includes(child)) windowMeshes.push(child);
        child.renderOrder = 10;   // last of the opaque objects: only panes nothing covers are shaded
        return windowMatCache;
      }
      if (/daylight glazing/i.test(m.name)) {
        replaced = true;
        if (!skylightMatCache) skylightMatCache = makeAtmosphericSkylight(m);
        return skylightMatCache;
      }
      if (/calacatta light marble|emperador dark marble/i.test(m.name)) {
        replaced = true;
        return makeReflectiveMarble(m, /emperador/i.test(m.name));
      }
      if (/ivory linen weave|throw cushion|slate acoustic fabric|charcoal acoustic carpet/i.test(m.name)) {
        tuneTactileSurface(m, "fabric");
      } else if (/american walnut|light oak veneer|oak floorboards|museum frame walnut|smoked walnut/i.test(m.name)) {
        tuneTactileSurface(m, "wood");
      } else if (/espresso saddle leather/i.test(m.name)) {
        tuneTactileSurface(m, "leather");
      } else if (/architectural warm travertine|museum gallery wall/i.test(m.name)) {
        tuneTactileSurface(m, "stone");
      }
      if (/balustrade glass/i.test(m.name)) {
        replaced = true;
        return makeArchitecturalGlass(m, false);
      }
      if (/core crystal glass/i.test(m.name)) {
        replaced = true;
        const gm = makeArchitecturalGlass(m, true);
        coreGlass.add(gm);
        return gm;
      }
      if (!seenEmit.has(m.uuid)) {
        if (/daylight glazing/i.test(m.name)) {
          seenEmit.add(m.uuid);
          trackedEmits.push({ mat: m, kind: "skylight", base: m.emissiveIntensity });
        } else if (/downlight/i.test(m.name)) {
          seenEmit.add(m.uuid);
          trackedEmits.push({ mat: m, kind: "cove", base: m.emissiveIntensity });
        }
      }
      if (/core (cyan filament|white filament|energy rod|floor light well)|cyan accent led/i.test(m.name)) {
        replaced = true;
        disposables.push(m);
        if (/white filament/i.test(m.name)) return highlightLED;
        return /cyan filament|floor light well/i.test(m.name) ? primaryLED : accentLED;
      }
      if (m.envMap || (m.lightMap && /brass|bronze|walnut|oak|titanium|leather/i.test(m.name))) {
        if (currentEnvMap) m.envMap = currentEnvMap;
        envMats.set(m, m.envMapIntensity);
      }
      return m;
    });
    if (replaced) child.material = Array.isArray(child.material) ? nextMats : nextMats[0];
  });

  // Live non-shadow central & ceiling bounce lights: 3 on desktop, 1 consolidated light on mobile
  const coreLightLow = new PointLight("#5ee4ff", 14, 16, 1.7);
  coreLightLow.position.set(0, mobile ? 4.2 : 2.2, 0);
  coreLightLow.matrixAutoUpdate = false;
  coreLightLow.updateMatrix();
  coreLightLow.layers.enable(1);
  group.add(coreLightLow);
  disposables.push(coreLightLow);

  const coreLightMid = mobile ? null : new PointLight("#5ee4ff", 22, 18, 1.6);
  if (coreLightMid) {
    coreLightMid.position.set(0, 6.2, 0);
    coreLightMid.matrixAutoUpdate = false;
    coreLightMid.updateMatrix();
    group.add(coreLightMid);
    disposables.push(coreLightMid);
  }
  const ceilingLight = mobile ? null : new PointLight("#ffcf92", 18, 28, 1.4);
  if (ceilingLight) {
    ceilingLight.position.set(0, 17.6, 0);
    ceilingLight.matrixAutoUpdate = false;
    ceilingLight.updateMatrix();
    group.add(ceilingLight);
    disposables.push(ceilingLight);
  }

  // The eight shallow basins in build_exchange_atrium.py have a waterline at
  // .365 m, slate at .120 m and two recessed strips just under the coping.
  const waterNode = model.getObjectByName("WaterSurface");
  if (waterNode) {
    const waterMat = new MeshPhysicalNodeMaterial({
      color: new Color("#031016"), ior: 1.333, metalness: 0,
      roughness: .058, clearcoat: .36, clearcoatRoughness: .055,
      envMapIntensity: initialEnv ? .74 : 1,
    });
    const p = positionWorld.xz;
    const view = normalize(positionWorld.sub(cameraPosition));
    // Crossed travelling wave trains. Filter short waves as their projected
    // period approaches a pixel, so the galleries don't glitter in motion.
    const footprint = fwidth(p).length();
    const drift = mx_noise_float(p.mul(2.2).add(uTime.mul(.24)), 1, 0);
    const phase = vec3(dot(p, vec2(18, 9)), dot(p, vec2(-13, 32)), dot(p, vec2(51, -37)))
      .add(vec3(-2.2, 3.1, 4.7).mul(uTime)).add(drift.mul(vec3(1.4, 2.3, 3.7)));
    const waves = cos(phase).mul(vec3(.018, .012, .006))
      .mul(float(1).sub(smoothstep(vec3(.04, .024, .012), vec3(.14, .08, .038), vec3(footprint))));
    const slope = vec2(dot(waves, vec3(.89, -.38, .81)), dot(waves, vec3(.45, .93, -.59)));
    const normal = normalize(vec3(slope.x, 1, slope.y));
    waterMat.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz;
    waterMat.clearcoatNormalNode = waterMat.normalNode;

    // Follow Snell's ray to the submerged floor or the nearer curved side.
    // A radial cross-section also gives continuous joints along the arc.
    const inside = refract(view, normal, float(1 / 1.333));
    const { r0, r1 } = FLOOR.water[0];
    const mid = (r0+r1)/2;
    const half = (r1-r0)/2;
    const radial = p.length().sub(mid);
    const velocity = dot(inside.xz, normalize(p));
    const travel = float(.245).div(inside.y.negate().max(.1));
    const side = mix(float(-half), float(half), step(0, velocity));
    const toWall = side.sub(radial).abs().div(velocity.abs().max(.001));
    const distance = min(travel, toWall);
    const depth = inside.y.negate().mul(distance);
    const hit = p.add(inside.xz.mul(distance));
    const edge = float(half).sub(hit.length().sub(mid).abs()).max(0);
    const along = atan(hit.x, hit.y).add(Math.PI).mul(mid);
    const across = hit.length().sub(r0).add(float(.245).sub(depth).mul(side.div(half)));
    const tiles = vec2(along, across).div(.075);
    const cell = tslFloor(tiles);
    const tint = hash(cell.x.add(cell.y.mul(4096)).add(32768));
    const seam = fract(tiles).sub(.5).abs();
    const detail = float(1).sub(smoothstep(.009, .052, footprint));
    const grout = smoothstep(.468, .497, max(seam.x, seam.y)).mul(detail);
    const stone = mix(vec3(.017,.066,.078), vec3(.062,.20,.206), mix(float(.5), tint, detail))
      .mul(float(1).sub(grout.mul(.65))).mul(smoothstep(0,.072,edge).mul(.54).add(.46));
    const focus = sin(phase.x.add(phase.z.mul(.27))).add(sin(phase.y.add(drift))).abs();
    const lens = float(1).sub(smoothstep(.015, .24, focus)).mul(detail);
    const bed = stone.mul(lens.mul(.53).add(1)).mul(mix(vec3(.93,1,1), vec3(1,.71,.46), uWindowGoldenMix))
      .mul(float(1).sub(uWindowNightMix.mul(.84)));
    const stripDepth = float(.067).div(inside.y.negate().max(.1));
    const stripRadius = p.add(inside.xz.mul(stripDepth)).length().sub(mid).abs();
    const ledDist = stripRadius.sub(half-.024).abs();
    const lamp = float(1).sub(smoothstep(.003,.012,ledDist)).mul(detail)
      .add(float(1).div(ledDist.mul(33).add(1).pow(2)).mul(.6))
      .mul(smoothstep(.035,.067,depth));
    const led = mix(vec3(.045,.72,.86), vec3(1,.53,.19), uWindowGoldenMix)
      .mul(lamp).mul(uWindowNightMix.mul(.94).add(.32));
    const fresnel = float(.0204).add(pow(float(1).sub(dot(view, normal).abs().min(1)), 5).mul(.9796));
    let radiance = bed.add(led).mul(float(1).sub(fresnel));
    if (initialEnv && !mobile) {
      const ray = view.sub(normal.mul(dot(view,normal).mul(2)));
      const reflected = hallProbeHit(ray).sub(vec3(0, 3.6, 8.5)).normalize();
      const env = texture(initialEnv, equirectUV(reflected), 0).rgb.min(5);
      radiance = radiance.add(env.mul(fresnel).mul(float(1).sub(uWindowNightMix.mul(.84))));
    }
    waterMat.emissiveNode = radiance;
    if (currentEnvMap) waterMat.envMap = currentEnvMap;
    envMats.set(waterMat, waterMat.envMapIntensity);
    disposables.push(waterMat);
    const detachedWater = new Set<MeshStandardMaterial>();
    waterNode.traverse(o => {
      if (!(o instanceof Mesh)) return;
      if (o.material instanceof MeshStandardMaterial) detachedWater.add(o.material);
      o.material = waterMat;
    });
    for (const m of detachedWater) disposables.push(m);
  }

  // 2. Living Holographic Data Core Collar Shader
  const holoNode = model.getObjectByName("HoloCoreFX");
  if (holoNode) {
    const holoMat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    });
    const st = uv();
    const fresnel = pow(clamp(float(1.0).sub(abs(dot(normalView, positionViewDirection))), 0.0, 1.0), float(1.35));
    const scanline = sin(st.y.mul(84.0).sub(uTime.mul(5.0).mul(uPulseSpeed))).mul(0.5).add(0.5);
    const cols = pow(sin(st.x.mul(76.0).add(uTime.mul(0.85).mul(uPulseSpeed))).mul(0.5).add(0.5), float(2.4));
    const pulse = pow(sin(st.y.mul(3.14159).sub(uTime.mul(0.75).mul(uPulseSpeed))).abs(), float(2.8));
    const edgeFade = smoothstep(float(0.0), float(0.14), st.y).mul(float(1).sub(smoothstep(0.86, 1.0, st.y)));
    const holoCol = mix(lights.core, lights.highlight, pulse.mul(0.55).add(fresnel.mul(0.30)));
    const alpha = edgeFade.mul(fresnel.mul(0.32).add(scanline.mul(cols).mul(0.18)).add(pulse.mul(0.14)).add(0.05)).mul(uHoloBoost).mul(uCoreIntensity);
    holoMat.colorNode = holoCol.mul(float(0.75).add(pulse.mul(0.32))).mul(uCoreIntensity);
    holoMat.opacityNode = clamp(alpha, 0.0, 0.52);
    disposables.push(holoMat);
    const detachedHolo = new Set<MeshStandardMaterial>();
    holoNode.traverse(o => {
      if (!(o instanceof Mesh)) return;
      if (o.material instanceof MeshStandardMaterial) detachedHolo.add(o.material);
      o.material = holoMat;
    });
    for (const m of detachedHolo) disposables.push(m);
  }

  // 2b. 48 Individually 360°-Rotating Central Neon Light Rods (2 InstancedMesh draw calls, 0 GC!)
  type RodSpec = { r: number; angle: number; speed: number; yMid: number; height: number; phase: number; highlight: boolean };
  const primarySpecs: RodSpec[] = [];
  const highlightSpecs: RodSpec[] = [];
  let seed = 20261123;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let k = 0; k < 48; k++) {
    const highlight = k % 3 === 0;
    const layer = k % 3;
    const r = layer === 0 ? 0.42 + rand() * 0.28 : layer === 1 ? 0.72 + rand() * 0.30 : 1.04 + rand() * 0.32;
    const baseSpeed = layer === 0 ? 0.42 + rand() * 0.28 : layer === 1 ? -(0.28 + rand() * 0.24) : 0.16 + rand() * 0.20;
    const dirFlip = (k % 5 === 0) ? -1 : 1;
    const y0 = 1.05 + rand() * 2.4;
    const y1 = 16.8 + rand() * 2.5;
    const spec: RodSpec = {
      r,
      angle: (k / 48) * Math.PI * 2 + (rand() - 0.5) * 0.12,
      speed: baseSpeed * dirFlip,
      yMid: (y0 + y1) * 0.5,
      height: y1 - y0,
      phase: rand() * Math.PI * 2,
      highlight,
    };
    if (highlight) highlightSpecs.push(spec);
    else primarySpecs.push(spec);
  }
  const rodGeo = new CylinderGeometry(0.017, 0.017, 1.0, 6, 1, false);
  const rodsPrimary = new InstancedMesh(rodGeo, primaryLED, primarySpecs.length);
  const rodsHighlight = new InstancedMesh(rodGeo, highlightLED, highlightSpecs.length);
  rodsPrimary.matrixAutoUpdate = false;
  rodsPrimary.updateMatrix();
  rodsHighlight.matrixAutoUpdate = false;
  rodsHighlight.updateMatrix();
  rodsPrimary.frustumCulled = false;
  rodsHighlight.frustumCulled = false;
  group.add(rodsPrimary, rodsHighlight);
  disposables.push(rodGeo);
  const rodPriArr = rodsPrimary.instanceMatrix.array as Float32Array;
  const rodHiArr = rodsHighlight.instanceMatrix.array as Float32Array;
  function writeRodMatrix(arr: Float32Array, idx: number, angle: number, r: number, y: number, sxz: number, sy: number) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const o = idx * 16;
    arr[o] = c * sxz;     arr[o + 1] = 0;  arr[o + 2] = -s * sxz; arr[o + 3] = 0;
    arr[o + 4] = 0;       arr[o + 5] = sy; arr[o + 6] = 0;        arr[o + 7] = 0;
    arr[o + 8] = s * sxz; arr[o + 9] = 0;  arr[o + 10] = c * sxz; arr[o + 11] = 0;
    arr[o + 12] = s * r;  arr[o + 13] = y; arr[o + 14] = c * r;   arr[o + 15] = 1;
  }
  function updateRotatingRods(dt: number, nowSec: number, speedMul: number) {
    for (let i = 0; i < primarySpecs.length; i++) {
      const s = primarySpecs[i];
      s.angle += s.speed * speedMul * dt;
      writeRodMatrix(rodPriArr, i, s.angle, s.r, s.yMid + Math.sin(nowSec * 1.4 + s.phase) * 0.14, 1.05, s.height);
    }
    rodsPrimary.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < highlightSpecs.length; i++) {
      const s = highlightSpecs[i];
      s.angle += s.speed * speedMul * dt;
      writeRodMatrix(rodHiArr, i, s.angle, s.r, s.yMid + Math.cos(nowSec * 1.65 + s.phase) * 0.16, 0.82, s.height);
    }
    rodsHighlight.instanceMatrix.needsUpdate = true;
  }
  updateRotatingRods(0, 0, 1);

  // Counter-rotating holographic telemetry rings orbiting the central core
  const ringMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
  const rUv = uv();
  const dash = smoothstep(float(0.25), float(0.65), sin(rUv.x.mul(36.0).add(uTime.mul(1.8).mul(uPulseSpeed))).mul(0.5).add(0.5));
  ringMat.colorNode = mix(lights.core, lights.highlight, float(0.22)).mul(uHoloBoost).mul(uCoreIntensity);
  ringMat.opacityNode = clamp(dash.mul(0.34).add(0.10).mul(uCoreIntensity), 0.0, 0.85);
  disposables.push(ringMat);

  const orbitalRings: { mesh: Mesh; speed: number }[] = [];
  for (const [rIn, rOut, y, speed] of [[2.88, 2.94, 6.32, 0.24], [3.58, 3.63, 10.18, -0.18]] as const) {
    const geo = new RingGeometry(rIn, rOut, 96, 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute("position");
    const uvs = geo.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      const ang = (Math.atan2(pos.getZ(i), pos.getX(i)) + Math.PI) / (2 * Math.PI);
      uvs.setXY(i, ang, i % 2);
    }
    const mesh = new Mesh(geo, ringMat);
    mesh.position.y = y;
    mesh.layers.enable(1);
    group.add(mesh);
    disposables.push(geo);
    orbitalRings.push({ mesh, speed });
  }

  // Geometry fallback for devices without the direct visibility volume.
  if (!mobile && !hasShaftVolume) {
    const shafts: BufferGeometry[] = [];
    const specs: [number, number, number, number, number, number, number][] = [
      [4.55, 7.6, 16.5, 0.5, 10.6, -0.6, 0.16],
      [2.2, 4.4, 15.8, -6.2, 11.2, -5.0, 0.25],
      [2.2, 4.4, 15.8, 6.4, 11.2, -5.2, 0.25],
      [2.0, 4.1, 15.8, -5.6, 11.2, 5.8, 0.25],
      [2.0, 4.1, 15.8, 6.0, 11.2, 5.6, 0.25],
    ];
    for (const [topR, botR, h, cx, cy, cz, tilt] of specs) {
      const cyl = new CylinderGeometry(topR, botR, h, 36, 1, true);
      cyl.rotateZ(-tilt);
      cyl.rotateX(tilt * 0.72);
      cyl.translate(cx, cy, cz);
      shafts.push(cyl);
    }
    const mergedShafts = mergeGeometries(shafts);
    shafts.forEach(g => g.dispose());
    if (mergedShafts) {
      const rayMat = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      });
      const ruv = uv();
      const vFade = smoothstep(float(0.0), float(0.32), ruv.y).mul(float(1).sub(smoothstep(0.76, 1.0, ruv.y)));
      const softEdge = pow(abs(dot(normalView, positionViewDirection)), float(2.1));
      const shimmer = sin(ruv.x.mul(18.0).add(uTime.mul(0.28))).mul(0.14).add(0.86);
      rayMat.colorNode = uGodRayColor;
      rayMat.opacityNode = vFade.mul(softEdge).mul(shimmer).mul(uGodRayOpacity);
      const rayMesh = new Mesh(mergedShafts, rayMat);
      rayMesh.matrixAutoUpdate = false;
      rayMesh.updateMatrix();
      rayMesh.frustumCulled = false;
      rayMesh.renderOrder = 3;
      group.add(rayMesh);
      disposables.push(mergedShafts, rayMat);
    }
  }

  // 3b. Soft Warm Museum Gallery Wall-Wash Halos around all 31 Paintings (strictly BEHIND frames, ZERO haze on canvas!)
  {
    const artHalos: BufferGeometry[] = [];
    const artWalls = (FLOOR.artWalls ?? []) as { id: string; t: number; x: number; z: number; w: number; h: number; cy: number }[];
    const rOff = ((FLOOR as unknown as { radii?: { office?: number } }).radii?.office) ?? 26.15;
    const rWash = rOff - 0.028; // strictly 8mm in front of Art wall (R_OFF-0.02) and 62mm BEHIND Artwork canvas (R_OFF-0.09)!
    const dummy = new Object3D();
    for (const aw of artWalls) {
      const theta = (aw.t * Math.PI) / 180;
      const washW = Math.min(3.55, aw.w + 1.55);
      const washH = Math.min(3.45, aw.h + 1.60);
      const plane = new PlaneGeometry(washW, washH, 1, 1);
      // Store normalized painting half-width & half-height in uv1 so shader cleanly masks out the frame area!
      const hw = (aw.w + 0.10) * 0.5 / washW;
      const hh = (aw.h + 0.10) * 0.5 / washH;
      const posAttr = plane.getAttribute("position");
      const maskUv = new Float32Array(posAttr.count * 2);
      for (let i = 0; i < posAttr.count; i++) {
        maskUv[i * 2] = hw;
        maskUv[i * 2 + 1] = hh;
      }
      plane.setAttribute("uv1", new BufferAttribute(maskUv, 2));
      dummy.position.set(Math.sin(theta) * rWash, aw.cy + 0.06, Math.cos(theta) * rWash);
      dummy.rotation.set(0, theta + Math.PI, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      plane.applyMatrix4(dummy.matrix);
      artHalos.push(plane);
    }
    const mergedHalos = artHalos.length ? mergeGeometries(artHalos) : null;
    artHalos.forEach(g => g.dispose());
    if (mergedHalos) {
      const haloMat = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      const huv = uv();
      const boxHalf = uv(1);
      // Scalloped warm museum lamp cone illuminating ONLY the plaster wall around/above/below the frame
      const dx = huv.x.sub(0.5).mul(2.0);
      const dy = huv.y.sub(0.56).mul(2.0);
      const spreadX = dx.div(float(0.68).add(huv.y.oneMinus().mul(0.52)));
      const radial = clamp(float(1.0).sub(spreadX.mul(spreadX).mul(0.86).add(dy.mul(dy).mul(0.90))), float(0.0), float(1.0));
      const softGlow = pow(radial, float(2.05));
      const edgeClean = smoothstep(float(0.0), float(0.14), huv.x).mul(float(1).sub(smoothstep(0.86, 1.0, huv.x)))
        .mul(smoothstep(float(0.0), float(0.14), huv.y)).mul(float(1).sub(smoothstep(0.86, 1.0, huv.y)));
      // Clean cutout behind the painting frame itself so ZERO additive glow ever bleeds onto the canvas!
      const fx = abs(huv.x.sub(0.5)).sub(boxHalf.x);
      const fy = abs(huv.y.sub(0.48)).sub(boxHalf.y);
      const outsideFrame = smoothstep(float(-0.02), float(0.04), fx.max(fy));
      // Warm 2900K museum halogen amber-ivory glow strictly on the plaster surround
      haloMat.colorNode = mix(vec3(1, .84, .58), vec3(.14, .82, 1), uWindowNightMix).mul(float(0.52).mul(uCoveWarmMul));
      haloMat.opacityNode = softGlow.mul(edgeClean).mul(outsideFrame).mul(0.58);
      const haloMesh = new Mesh(mergedHalos, haloMat);
      haloMesh.matrixAutoUpdate = false;
      haloMesh.updateMatrix();
      haloMesh.frustumCulled = false;
      haloMesh.renderOrder = 1;
      group.add(haloMesh);
      disposables.push(mergedHalos, haloMat);
    }
  }

  // 4. Floating Atmospheric Light Motes (single draw call GPU points; hidden during bull celebration to avoid redundant draw)
  let motesPoints: Points | null = null;
  {
    const count = mobile ? 120 : 320;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 2.2 + Math.sqrt(Math.random()) * 17.5;
      positions[i * 3] = Math.sin(ang) * rad;
      positions[i * 3 + 1] = 1.4 + Math.random() * 17.2;
      positions[i * 3 + 2] = Math.cos(ang) * rad;
    }
    const moteGeo = new BufferGeometry();
    moteGeo.setAttribute("position", new BufferAttribute(positions, 3));
    const moteMat = new PointsNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      size: mobile ? 3.0 : 4.0,
      sizeAttenuation: true,
    });
    const localPos = positionLocal;
    const driftY = localPos.y.add(uTime.mul(0.24)).mod(float(17.5)).add(1.2);
    const swayX = localPos.x.add(sin(uTime.mul(0.45).add(localPos.y.mul(0.7))).mul(0.22));
    const swayZ = localPos.z.add(cos(uTime.mul(0.38).add(localPos.x.mul(0.7))).mul(0.22));
    moteMat.positionNode = vec3(swayX, driftY, swayZ);
    const twinkle = sin(uTime.mul(1.8).add(localPos.x.mul(2.1)).add(localPos.z.mul(1.7))).mul(0.35).add(0.65);
    moteMat.colorNode = uMoteColor;
    moteMat.opacityNode = twinkle.mul(uMoteOpacity);
    const motes = new Points(moteGeo, moteMat);
    motes.matrixAutoUpdate = false;
    motes.updateMatrix();
    motes.frustumCulled = false;
    motesPoints = motes;
    group.add(motes);
    disposables.push(moteGeo, moteMat);
  }

  // 4b. AAA Bull-Market Celebration Pyrotechnics (>= +3%: 3x crimson ceiling neon + gold/silver sparks + pillar-crown fireworks + glitter; >= +4%: 2x sparks!)
  const pillarCrownY = pillarCrownMaxY >= 15.6 && pillarCrownMaxY <= 18.8 ? pillarCrownMaxY - 0.18 : 17.35;
  const celebration = createBullCelebrationFX(new Float32Array(ceilingNeonPts), pillarCrownY, mobile);
  group.add(celebration.group);
  disposables.push(celebration);

  // Smooth Atmosphere Mood & Index-Reactive Central Neon Controller
  let targetMood: AtriumMood = "daylight";
  let targetChangePct = 0;
  let usConvention = false;
  const targetCorePrimary = new Color("#5ee4ff");
  const targetCoreHighlight = new Color("#d2f8ff");
  const targetCoreGlass = new Color("#94d8ec");
  const curCorePrimary = new Color("#5ee4ff");
  const curCoreHighlight = new Color("#d2f8ff");
  const curCoreGlass = new Color("#94d8ec");
  let targetCoreIntensity = 1.0;
  let targetCoreStrength = 0.0;
  let curCoreIntensity = 1.0;
  let curCoreStrength = 0.0;

  const curBg = new Color(MOODS.daylight.bg);
  const curSky = new Color(MOODS.daylight.sky);
  const curGround = new Color(MOODS.daylight.ground);
  const curSkylight = new Color(MOODS.daylight.skylightColor);
  const curGodRay = new Color(MOODS.daylight.godRayColor);
  const curMote = new Color(MOODS.daylight.moteColor);
  let curExposure = MOODS.daylight.exposure;
  let curHemi = MOODS.daylight.hemi;
  let curEnv = MOODS.daylight.envIntensity;
  let curLmMul = MOODS.daylight.lightmapMul;
  let curSkyEmit = MOODS.daylight.skylightEmit;
  let curWinGolden = MOODS.daylight.windowGoldenMix;
  let curWinNight = MOODS.daylight.windowNightMix;
  let curWinExp = MOODS.daylight.windowExposure;
  let curCoveMul = MOODS.daylight.coveMul;
  let curGodOp = MOODS.daylight.godRayOpacity;
  let curHolo = MOODS.daylight.holoBoost;
  let curMoteOp = MOODS.daylight.moteOpacity;
  let curReflectBoost = MOODS.daylight.reflectBoost;
  const tmpColor = new Color();

  let moodDirty = true;

  function refreshTargetSignal() {
    const res = coreSignalForChange(targetChangePct, targetCorePrimary, targetCoreHighlight, targetCoreGlass, usConvention);
    targetCoreIntensity = res.intensity;
    targetCoreStrength = res.strength;
    moodDirty = true;
  }

  function applyMood(blend: number, nowSec: number) {
    const spec = MOODS[targetMood];
    const k = clampVal(blend, 0, 1);

    const colorsChanged = moodDirty;
    if (moodDirty) {
      curExposure += (spec.exposure - curExposure) * k;
      curHemi += (spec.hemi - curHemi) * k;
      curEnv += (spec.envIntensity - curEnv) * k;
      // Phones use the baked sun only, so keep the full daylight fill there.
      const fill = mobile && targetMood !== "night" ? (targetMood === "daylight" ? .89 : .60) : spec.lightmapMul;
      curLmMul += (fill - curLmMul) * k;
      curSkyEmit += (spec.skylightEmit - curSkyEmit) * k;
      curWinGolden += (spec.windowGoldenMix - curWinGolden) * k;
      curWinNight += (spec.windowNightMix - curWinNight) * k;
      curWinExp += (spec.windowExposure - curWinExp) * k;
      curCoveMul += (spec.coveMul - curCoveMul) * k;
      curGodOp += (spec.godRayOpacity - curGodOp) * k;
      curHolo += (spec.holoBoost - curHolo) * k;
      curMoteOp += (spec.moteOpacity - curMoteOp) * k;
      curReflectBoost += (spec.reflectBoost - curReflectBoost) * k;

      curCoreIntensity += (targetCoreIntensity - curCoreIntensity) * k;
      curCoreStrength += (targetCoreStrength - curCoreStrength) * k;
      curCorePrimary.lerp(targetCorePrimary, k);
      curCoreHighlight.lerp(targetCoreHighlight, k);
      curCoreGlass.lerp(targetCoreGlass, k);

      curBg.lerp(tmpColor.set(spec.bg), k);
      curSky.lerp(tmpColor.set(spec.sky), k);
      curGround.lerp(tmpColor.set(spec.ground), k);
      curSkylight.lerp(tmpColor.set(spec.skylightColor), k);
      curGodRay.lerp(tmpColor.set(spec.godRayColor), k);
      curMote.lerp(tmpColor.set(spec.moteColor), k);

      // Cross through diffuse twilight to move the key without sliding a
      // stale shadow across the floor or rebuilding a 4K map every frame.
      const toWest = curWinGolden > .5;
      if (west !== toWest) {
        west = toWest;
        solar.value.set(west ? -50 : 26, west ? 25 : 60, west ? 20 : 19).normalize();
        if (sun) {
          sun.position.copy(solar.value).multiplyScalar(68).add(sun.target.position);
          sun.shadow.needsUpdate = recapture = true;
        }
      }
      if (sun) {
        sun.intensity = Math.max(0, 1 - curWinNight - curWinGolden) * MOODS.daylight.sun
          + curWinGolden * MOODS.golden.sun;
        sun.intensity *= Math.abs(1 - curWinGolden * 2);
        sun.color.copy(daySun).lerp(eveningSun, curWinGolden);
      }
      if (scene.background instanceof Color) scene.background.copy(curBg);
      hemiLight.color.copy(curSky);
      hemiLight.groundColor.copy(curGround);
      hemiLight.intensity = curHemi;
      scene.environmentIntensity = curEnv;
      const hdrGain = 1 - .28 * curWinGolden - .78 * curWinNight;
      for (const [mat, gain] of envMats) mat.envMapIntensity = gain * hdrGain;

      for (const item of lightmapped) item.mat.lightMapIntensity = item.base * curLmMul;
      for (const item of trackedEmits) {
        if (item.kind === "skylight") {
          item.mat.emissive.copy(curSkylight);
          item.mat.emissiveIntensity = curSkyEmit;
        } else {
          item.mat.emissiveIntensity = item.base * curCoveMul;
        }
      }

      uWindowGoldenMix.value = curWinGolden;
      uWindowNightMix.value = curWinNight;
      if (mobileSky?.ready) {
        mobileSky.goldenMix.value += (spec.windowGoldenMix - mobileSky.goldenMix.value) * k;
        mobileSky.nightMix.value += (spec.windowNightMix - mobileSky.nightMix.value) * k;
      }
      uWindowExposure.value = curWinExp;
      uSkylightColor.value.copy(curSkylight);
      uSkylightEmit.value = curSkyEmit;
      uReflectStrength.value = mobile ? 0.0 : curReflectBoost * reflectTierMul;

      uCoveWarmMul.value = curCoveMul;
      uCoreColor.value.copy(curCorePrimary);
      uCoreStrength.value = curCoreStrength;
      uPulseSpeed.value = 1.0 + curCoreStrength * 1.15;
      uGodRayColor.value.copy(curGodRay).lerp(curCorePrimary, curCoreStrength * (targetMood === "night" ? 0.65 : 0.25));
      uGodRayOpacity.value = curGodOp * (1.0 + curCoreStrength * 0.25);
      uHoloBoost.value = curHolo;
      uMoteColor.value.copy(curMote).lerp(curCorePrimary, curCoreStrength * 0.55);
      uMoteOpacity.value = curMoteOp;

      if (
        Math.abs(spec.exposure - curExposure) < 0.0008 &&
        Math.abs(fill - curLmMul) < 0.0008 &&
        Math.abs(spec.windowGoldenMix - curWinGolden) < 0.0008 &&
        Math.abs(spec.windowNightMix - curWinNight) < 0.0008 &&
        (!mobileSky?.ready || (Math.abs(spec.windowGoldenMix - mobileSky.goldenMix.value) < .0008 &&
          Math.abs(spec.windowNightMix - mobileSky.nightMix.value) < .0008)) &&
        Math.abs(targetCoreIntensity - curCoreIntensity) < 0.001 &&
        Math.abs(targetCoreStrength - curCoreStrength) < 0.001
      ) {
        moodDirty = false;
      }
    }

    const breath = 1.0 + Math.sin(nowSec * (1.8 + curCoreStrength * 2.4)) * (0.04 + curCoreStrength * 0.12);

    if (colorsChanged) for (const mat of coreGlass) mat.color.copy(curCoreGlass);

    const spillBoost = 0.45 + curCoreStrength * 0.95 + .72 * curWinNight;
    if (colorsChanged) coreLightLow.color.copy(curCorePrimary).lerp(cyanSpill, curWinNight * .48);
    coreLightLow.intensity = (mobile ? 8.5 : 12.0) * spillBoost * curHolo * breath;
    if (coreLightMid) {
      if (colorsChanged) coreLightMid.color.copy(curCorePrimary).lerp(cyanSpill, curWinNight * .56);
      coreLightMid.intensity = 14.0 * spillBoost * curHolo * breath;
    }

    const rallyBoost = celebration.getRallyBoost();
    // >= +3.0% bull rally: ceiling crimson-red neon lines blaze 3.0x brighter!
    const rallyMul = 1.0 + rallyBoost * 2.0;
    const ceilBlend = clampVal(0.24 + curCoreStrength * 0.62, 0, 1);
    if (curCoreStrength < 0.02 && rallyBoost < 0.005) {
      if (colorsChanged) {
        uCeilingColor.value.copy(C_WARM_CEILING).lerp(cyanSpill, .965 * curWinNight);
        uCeilingIntensity.value = 2.0 * curCoveMul;
        if (ceilingLight) {
          ceilingLight.color.copy(uCeilingColor.value);
          ceilingLight.intensity = 4.5 * curCoveMul;
        }
      }
    } else {
      uCeilingColor.value.copy(C_WARM_CEILING).lerp(cyanSpill, .965 * curWinNight).lerp(curCorePrimary, ceilBlend);
      if (rallyBoost > 0.005) uCeilingColor.value.lerp(usConvention ? C_US_RALLY_EMERALD : C_RALLY_CRIMSON, rallyBoost);
      uCeilingIntensity.value = 2.1 * curCoveMul * curCoreIntensity * breath * rallyMul;
      if (ceilingLight) {
        ceilingLight.color.copy(curCorePrimary);
        if (rallyBoost > 0.005) ceilingLight.color.lerp(usConvention ? C_US_RALLY_EMERALD : C_RALLY_CRIMSON, rallyBoost);
        ceilingLight.intensity = (5.5 + curCoreStrength * 11.0) * curHolo * breath * rallyMul;
      }
    }
    uCoreIntensity.value = curCoreIntensity * breath;
  }

  refreshTargetSignal();
  applyMood(1, 0);

  return {
    group, lights, golden: uWindowGoldenMix, night: uWindowNightMix,
    refreshShadows() {
      const pending = recapture;
      recapture = false;
      return pending;
    },
    setMood(mood: AtriumMood) {
      if (mood === targetMood) return;
      targetMood = mood;
      moodDirty = true;
      if (pendingFallbackMat) {
        const prev = windowMatCache;
        windowMatCache = pendingFallbackMat;
        pendingFallbackMat = null;
        if (prev) window.setTimeout(() => prev.dispose(), 250);
      }
      // Switch immediately back to 8K base material during mood crossfade so Day/Golden/Night blend smoothly!
      if (usingHiRes && windowMatCache) {
        bindWindowMaterial(windowMatCache);
        usingHiRes = false;
      }
    },
    getMood() {
      return targetMood;
    },
    setFallbackSkylines(day: Texture, golden: Texture, night: Texture, deferBind = false) {
      skyDayTex = day;
      skyGoldenTex = golden;
      skyNightTex = night;
      if (mobileSky) {
        mobileSky.day.value = day;
        mobileSky.golden.value = golden;
        mobileSky.night.value = night;
        mobileSky.nightMix.value = skyline.initial === night ? 1 : 0;
        mobileSky.ready = true;
        moodDirty = true;
        return null;
      }
      const next = makeParallaxSkylineWindow(undefined, undefined);
      if (deferBind) {
        pendingFallbackMat?.dispose();
        pendingFallbackMat = next;
        return next;
      }
      const prev = windowMatCache;
      windowMatCache = next;
      if (!usingHiRes) bindWindowMaterial(windowMatCache);
      if (prev) window.setTimeout(() => prev.dispose(), 250);
      return next;
    },
    commitFallbackSkylines() {
      if (!pendingFallbackMat) return;
      const prev = windowMatCache;
      windowMatCache = pendingFallbackMat;
      pendingFallbackMat = null;
      if (!usingHiRes) bindWindowMaterial(windowMatCache);
      if (prev) window.setTimeout(() => prev.dispose(), 250);
    },
    setHiResSkyline(mood: AtriumMood | null, texL?: Texture, texR?: Texture, deferBind = false) {
      if (usingHiRes && windowMatCache) {
        bindWindowMaterial(windowMatCache);
        usingHiRes = false;
      }
      hiResReady = false;
      if (hiResMat) {
        const staleMat = hiResMat;
        hiResMat = null;
        window.setTimeout(() => staleMat.dispose(), 250);
      }
      if (!mood || !texL || !texR) {
        hiResMood = null;
        return null;
      }
      hiResMood = mood;
      hiResMat = makeParallaxSkylineWindow16k(texL, texR);
      hiResReady = !deferBind;
      return hiResMat;
    },
    commitHiResSkyline(mood: AtriumMood) {
      if (hiResMat && hiResMood === mood) hiResReady = true;
    },
    getWindowMeshes() {
      return windowMeshes;
    },
    setConvention(us: boolean) {
      if (us === usConvention) return;
      usConvention = us;
      celebration.setConvention(us);
      refreshTargetSignal();
    },
    setIndexChange(changePct: number | null | undefined) {
      const next = typeof changePct === "number" && Number.isFinite(changePct) ? changePct : 0;
      if (Math.abs(next - targetChangePct) < 1e-4) return;
      targetChangePct = next;
      celebration.setIndexChange(next);
      refreshTargetSignal();
    },
    getCelebrationState() {
      return {
        tier: celebration.getTier(),
        activeCeilingSparks: celebration.getActiveCeilingSparks(),
        rallyBoost: celebration.getRallyBoost(),
      };
    },
    setEnvironment(env: Texture) {
      currentEnvMap = env;
      for (const m of envMats.keys()) {
        m.envMap = env;
        m.needsUpdate = true;
      }
    },
    setSeaEnabled(on: boolean) {
      if (sea) sea.enabled.value = on ? 1 : 0;
    },
    setReflectionLevel(level: 0 | 1 | 2) {
      reflectTierMul = level === 0 ? 0.0 : level === 1 ? 0.72 : 1.0;
      uReflectStrength.value = mobile ? 0.0 : curReflectBoost * reflectTierMul;
    },
    tick(now: number, dt: number, reduced: boolean) {
      lights.tick(dt, targetChangePct, usConvention, reduced);
      const nowSec = now * 0.001;
      if (!reduced) {
        uTime.value = nowSec;
        const speedMul = 1.0 + curCoreStrength * 0.85;
        updateRotatingRods(dt, nowSec, speedMul);
        for (const ring of orbitalRings) ring.mesh.rotation.y += ring.speed * speedMul * dt;
      }
      celebration.tick(nowSec, dt, reduced);
      if (motesPoints) motesPoints.visible = celebration.getTier() === 0;
      applyMood(1 - Math.exp(-dt * 4.2), reduced ? 0 : nowSec);
      // Ease the lens toward a daylight exposure when facing exterior
      // glass or the oculus. Looking back into the room recovers shadows
      // more slowly. This uses the camera pose without a GPU readback.
      const eye = mainCamera.position;
      lensDirection.set(0, 0, -1).applyQuaternion(mainCamera.quaternion);
      const towardsWindow = (eye.x * lensDirection.x + eye.z * lensDirection.z);
      const windowWeight = clampVal((towardsWindow - 13) / 10, 0, 1);
      const skyWeight = clampVal((lensDirection.y - .38) / .54, 0, 1);
      const open = Math.max(windowWeight, skyWeight);
      const metered = 1 - open * (.19 + .08 * curWinGolden - .16 * curWinNight);
      lensGain += (metered - lensGain) * (reduced ? 1 : 1 - Math.exp(-dt * (metered < lensGain ? 4.8 : 2.5)));
      renderer.toneMappingExposure = curExposure * lensGain;
      // Lock into fresh WebGPU 16K material once the active mood crossfade has settled
      const specNow = MOODS[targetMood];
      const moodSettled =
        Math.abs(specNow.windowNightMix - curWinNight) < 0.03 &&
        Math.abs(specNow.windowGoldenMix - curWinGolden) < 0.03;
      if (!usingHiRes && hiResReady && hiResMat && hiResMood === targetMood && moodSettled) {
        bindWindowMaterial(hiResMat);
        usingHiRes = true;
      }
    },
    dispose() {
      if (usingHiRes && windowMatCache) {
        bindWindowMaterial(windowMatCache);
        usingHiRes = false;
      }
      hiResMat?.dispose();
      hiResMat = null;
      pendingFallbackMat?.dispose();
      pendingFallbackMat = null;
      for (const d of disposables) d.dispose();
    },
  };
}

function clampVal(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

/** Smooth Catmull-Rom Architectural Showcase Camera Tour around the Grand Atrium. */
export class ShowcaseTour {
  private posCurve: CatmullRomCurve3;
  private tgtCurve: CatmullRomCurve3;
  private elapsed = 0;
  private smoothDt = 1 / 60;
  private readonly duration = 42;
  private active = false;
  private readonly pos = new Vector3();
  private readonly tgt = new Vector3();

  constructor() {
    this.posCurve = new CatmullRomCurve3([
      new Vector3(0.0, 2.2, 22.4),
      new Vector3(11.8, 7.2, 18.8),
      new Vector3(16.2, 2.5, 4.5),
      new Vector3(5.4, 2.6, -9.8),
      new Vector3(-13.8, 11.4, -14.2),
      new Vector3(-16.0, 15.8, 12.6),
    ], true, "centripetal", 0.5);

    this.tgtCurve = new CatmullRomCurve3([
      new Vector3(0.0, 6.8, 0.0),
      new Vector3(-0.5, 6.4, -1.2),
      new Vector3(0.0, 5.2, 0.0),
      new Vector3(0.0, 8.2, 0.0),
      new Vector3(0.0, 7.6, 0.0),
      new Vector3(0.0, 11.2, 0.0),
    ], true, "centripetal", 0.5);
  }

  start() { this.active = true; this.smoothDt = 1 / 60; }
  stop() { this.active = false; }
  isActive() { return this.active; }

  step(dt: number): { x: number; y: number; z: number; yaw: number; pitch: number } | null {
    if (!this.active) return null;
    // Steadicam dt smoothing prevents micro-judder from 1ms vsync variance
    this.smoothDt += (dt - this.smoothDt) * 0.25;
    this.elapsed = (this.elapsed + this.smoothDt) % this.duration;
    const u = this.elapsed / this.duration;
    this.posCurve.getPointAt(u, this.pos);
    this.tgtCurve.getPointAt(u, this.tgt);
    const dx = this.tgt.x - this.pos.x;
    const dy = this.tgt.y - this.pos.y;
    const dz = this.tgt.z - this.pos.z;
    const horiz = Math.max(1e-4, Math.hypot(dx, dz));
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, horiz);
    return { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw, pitch };
  }
}
