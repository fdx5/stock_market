/* Live Tidewater-inspired optical sea for the exterior window panoramas (desktop only).
 *
 * Adapted from the dgreenheck/tidewater optical model (matching Wave Zone & Drone View) into WebGPU TSL:
 *  - Every water pixel below the far-shore waterline (v = 0.5713) is projected onto a real horizontal water
 *    plane using the panorama's exact geometry (camera ~14 m above water, far bank ~1.3 km);
 *  - Calm, serene 4-layer periodic ripple field (built off-thread in seaWaveWorker) with hardware anisotropic
 *    LEAN variance filtering (E[s^2] - E[s]^2) + screen-footprint specular AA -> crisp liquid ripples up close,
 *    silky alias-free sheen toward the far bank, drifting mirror-calm "cat's paws";
 *  - Exact dielectric air-water Fresnel (eta = 1.333) + Tidewater roughness-tilted sky reflections (Rup)
 *    with physically calibrated reflection LOD so Manhattan towers, golden facades & night neon shimmer
 *    vividly across the ripples with zero frozen boat-wake bleed from the original photo;
 *  - Volumetric Beer-Lambert spectral absorption + analytical Henyey-Greenstein single scattering along
 *    the refracted view ray + physical GGX/Smith microfacet glints tailored per Exchange mood:
 *      · Daylight (주간): crisp sapphire-emerald optical depth, clear skyscraper reflections & sunlit glints (햇빛 윤슬)
 *      · Golden Hour (골든아워): deep twilight-indigo ripple troughs contrasting with molten amber-gold & rose
 *        sunset sky/tower reflections, backlit honey wave-crest translucency & golden sunset shimmer path
 *      · Neon Night (네온나이트): deep serene obsidian-cyan water infused with mystical drifting cyan
 *        subsurface luminescence & delicate caustic veins, crisp rippling HDR skyline lights & silvery-cyan
 *        moonlight glints (달빛 윤슬).
 * Cost: single branch over water pixels only, 4 wave fetches + 2 panorama fetches, WGSL uniform-control-flow safe. */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, UnsignedByteType } from "three";
import type { Node } from "three/webgpu";
import {
  asin, atan, clamp, cos, dFdx, dFdy, dot, exp, float, length, log2, max, min, mix, normalize, pow, refract,
  sin, smoothstep, sqrt, tan, texture, uniform, vec2, vec3,
} from "three/tsl";
import type { SeaWaveOut } from "./seaWaveWorker";

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;

/** Far-shore waterline row in the v7 panoramas (Y_WATER 2340 / 4096). */
export const SEA_WATERLINE_V = 2340 / 4096;
/** Panorama v units per radian of elevation (16380 px = 360°, height 4096 px). */
const V_PER_RAD = 16380 / (2 * Math.PI) / 4096;
const EYE = 14.0;      // photo camera height above the water (m)
const FAR = 1300.0;    // distance to the far bank (m)
const DEP_FAR = Math.atan(EYE / FAR);
const TAU = Math.PI * 2;
const PI = Math.PI;
const ETA_WATER = 1.333;
const INV_ETA = 1 / ETA_WATER;
const INV_ETA2 = INV_ETA * INV_ETA;

const WAVE_SIZE = 256;

// Calm, serene multi-scale ripples in metres: [tile size, direction (rad), drift speed (m/s), RMS slope].
// Coherent river-current direction (~0.22 rad) with physical deep-water dispersion speeds (~0.7..2.7 m/s) so the
// water unmistakably flows and breathes when seen from 40..250 m away while remaining silky and tranquil.
const LAYERS: [number, number, number, number][] = [
  [16.0,  0.20, 2.65, 0.033],
  [6.8,   0.46, 1.75, 0.030],
  [2.6,  -0.16, 1.12, 0.025],
  [1.05,  0.62, 0.70, 0.018],
];

// Mood-specific celestial light positions in panorama space: [azimuth u in [0,1), elevation rad].
const SUN_DAY_U = 0.275;
const SUN_DAY_ELEV = 0.285;    // crisp afternoon sunlight (~16.3°)
const SUN_GOLD_U = 0.245;
const SUN_GOLD_ELEV = 0.132;   // low molten golden sunset (~7.6°)
const MOON_NIGHT_U = 0.308;
const MOON_NIGHT_ELEV = 0.205; // serene nocturnal moon (~11.7°)

export type SeaMoodUniforms = { time: F; golden: F; night: F };

export type LiveSea = {
  /** Screen-derivative inputs; must be evaluated OUTSIDE any branch (WGSL uniform control flow). */
  prepare: (uSky: F, vRaw: F) => SeaPrep;
  /** Full Tidewater shading for one pixel; safe inside a branch (explicit LOD / gradient sampling only). */
  shade: (prep: SeaPrep, photo: V3, photoLow: V3, samplePano: (u: F, v: F, lod: F) => V3) => V3;
  /** 0 above the waterline .. 1 on live water (keeps piers, seawall and moored boats from the photo). */
  weight: (vRaw: F) => F;
  /** Runtime on/off (A/B measurement in one session; the branch is skipped entirely when off). */
  enabled: { value: number };
  enabledNode: F;
  dispose: () => void;
};

export type SeaPrep = {
  u: F; vRaw: F; dep: F; dist: F; radial: V2; tangent: V2; P: V2; dPdx: V2; dPdy: V2; footprint: F;
};

export function createLiveSea(uniforms: SeaMoodUniforms): LiveSea {
  const { time, golden, night } = uniforms;

  const data = new Uint8Array(WAVE_SIZE * WAVE_SIZE * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 128; data[i + 1] = 128; data[i + 2] = 128; data[i + 3] = 0; }
  const waveTex = new DataTexture(data, WAVE_SIZE, WAVE_SIZE, RGBAFormat, UnsignedByteType);
  waveTex.colorSpace = NoColorSpace;
  waveTex.wrapS = waveTex.wrapT = RepeatWrapping;
  waveTex.generateMipmaps = true;
  waveTex.minFilter = LinearMipmapLinearFilter;
  waveTex.magFilter = LinearFilter;
  waveTex.anisotropy = 4;
  waveTex.needsUpdate = true;

  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL("./seaWaveWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<SeaWaveOut>) => {
      if (e.data.size === WAVE_SIZE) {
        data.set(e.data.data);
        waveTex.needsUpdate = true;
      }
      worker?.terminate();
      worker = null;
    };
    worker.onerror = () => { worker?.terminate(); worker = null; };
    worker.postMessage({ size: WAVE_SIZE, seed: 0x5eaf00d });
  } catch {
    worker = null; // flat tile -> calm mirror
  }

  const enabledU = uniform(1.0);
  // Crisp, seamless transition right beneath the far-shoreline row (eliminates any pale photo-water strip).
  const weight = (vRaw: F) => smoothstep(float(SEA_WATERLINE_V + 0.0005), float(SEA_WATERLINE_V + 0.0085), vRaw);

  const prepare = (uSky: F, vRaw: F): SeaPrep => {
    const dep = clamp(vRaw.sub(SEA_WATERLINE_V).div(V_PER_RAD).add(DEP_FAR), float(DEP_FAR), float(1.22)).toVar("seaDep");
    const dist = float(EYE).div(tan(dep)).toVar("seaDist");
    const az = uSky.mul(TAU);
    const radial = vec2(cos(az), sin(az)).toVar("seaRadial");
    const tangent = vec2(radial.y.negate(), radial.x);
    const P = radial.mul(dist).toVar("seaP");
    const dPdx = dFdx(P).toVar("seaPdx");
    const dPdy = dFdy(P).toVar("seaPdy");
    const footprint = max(length(dPdx), length(dPdy)).toVar("seaFoot");
    return { u: uSky, vRaw, dep, dist, radial, tangent, P, dPdx, dPdy, footprint };
  };

  const rot = (p: V2, c: number, s: number) => vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));

  // ---- Tidewater Optical Primitives (exact matches to dgreenheck/tidewater & Wave Zone ocean.ts) ----

  /** Exact unpolarized dielectric air-water Fresnel (eta = 1.333). */
  const waterFresnel = (cosThetaI: F): F => {
    const c = clamp(cosThetaI, float(0.0), float(1.0));
    const sinT2 = max(float(0.0), float(1.0).sub(c.mul(c))).mul(INV_ETA2);
    const cosT = sqrt(max(float(0.0), float(1.0).sub(sinT2)));
    const rs = c.sub(cosT.mul(ETA_WATER)).div(max(c.add(cosT.mul(ETA_WATER)), float(1e-5)));
    const rp = cosT.sub(c.mul(ETA_WATER)).div(max(cosT.add(c.mul(ETA_WATER)), float(1e-5)));
    return clamp(rs.mul(rs).add(rp.mul(rp)).mul(0.5), float(0.02), float(1.0));
  };

  /** Trowbridge-Reitz GGX normal distribution function. */
  const waterDGGX = (ndh: F, alpha2: F): F => {
    const d = ndh.mul(ndh).mul(alpha2.sub(1.0)).add(1.0);
    return alpha2.div(max(d.mul(d).mul(PI), float(1e-6)));
  };

  /** Height-correlated Smith masking-shadowing visibility term. */
  const waterVSmith = (ndl: F, ndv: F, alpha2: F): F => {
    const gl = ndv.mul(sqrt(ndl.mul(ndl).mul(float(1.0).sub(alpha2)).add(alpha2)));
    const gv = ndl.mul(sqrt(ndv.mul(ndv).mul(float(1.0).sub(alpha2)).add(alpha2)));
    return float(0.5).div(max(gl.add(gv), float(1e-5)));
  };

  /** Analytical Henyey-Greenstein forward scattering phase function. */
  const waterPhaseHG = (cosTheta: F, g: F): F => {
    const g2 = g.mul(g);
    const denom = max(float(1.0).add(g2).sub(g.mul(2.0).mul(cosTheta)), float(0.05));
    return float(1.0).sub(g2).div(pow(denom, float(1.5)).mul(4.0 * PI));
  };

  const surface = (prep: SeaPrep) => {
    const grad = vec2(0.0, 0.0).toVar("seaGrad");
    const height = float(0.0).toVar("seaH");
    const lostVar = float(0.0).toVar("seaLost");
    // Flowing wind patches ("cat's paws"): glassy calm lanes & shimmering breeze bands gliding smoothly with the current.
    const gustN = sin(prep.P.x.mul(0.014).sub(time.mul(0.24)).add(sin(prep.P.y.mul(0.019).sub(time.mul(0.11))).mul(1.5)))
      .mul(sin(prep.P.y.mul(0.016).sub(time.mul(0.18)).add(sin(prep.P.x.mul(0.011).sub(time.mul(0.14))).mul(1.2))));
    const gust = float(0.42).add(smoothstep(float(-0.46), float(0.54), gustN).mul(0.76));
    for (const [tile, dir, speed, slope] of LAYERS) {
      const c = Math.cos(-dir), s = Math.sin(-dir);
      const inv = 1 / tile;
      const q = rot(prep.P, c, s).mul(inv).sub(vec2(time.mul(speed * inv), float(0.0)));
      const gx = rot(prep.dPdx, c, s).mul(inv);
      const gy = rot(prep.dPdy, c, s).mul(inv);
      const t = texture(waveTex, q).grad(gx, gy);
      const amp3 = gust.mul(slope * 3.0);
      const mean = vec2(t.r, t.g).mul(2.0).sub(1.0);
      const eVar = max(t.a.mul(2.0).sub(dot(mean, mean)), float(0.0));
      lostVar.addAssign(eVar.mul(amp3.mul(amp3)));
      grad.addAssign(rot(mean.mul(amp3), Math.cos(dir), Math.sin(dir)));
      height.addAssign(t.b.mul(2.0).sub(1.0).mul(slope * 6.8));
    }

    // Two gentle, organically warped analytical traveling river swells so slow liquid undulations & reflection
    // ripples visibly glide across the river even at 80..300 m viewing distance (zero choppiness, pure serene flow!).
    const swellFade = float(1.0).sub(smoothstep(float(0.045), float(DEP_FAR), prep.dep).mul(0.45));
    const swWarpA = sin(prep.P.y.mul(0.055).sub(time.mul(0.22))).mul(1.35);
    const swPhaseA = prep.P.x.mul(0.22).add(prep.P.y.mul(0.065)).sub(time.mul(0.86)).add(swWarpA);
    const swSlopeA = cos(swPhaseA).mul(0.019).mul(swellFade);
    grad.addAssign(vec2(swSlopeA.mul(0.95), swSlopeA.mul(0.30)));
    height.addAssign(sin(swPhaseA).mul(0.11).mul(swellFade));

    const swWarpB = cos(prep.P.x.mul(0.068).sub(time.mul(0.28))).mul(1.15);
    const swPhaseB = prep.P.x.mul(0.36).sub(prep.P.y.mul(0.18)).sub(time.mul(1.18)).add(swWarpB);
    const swSlopeB = cos(swPhaseB).mul(0.015).mul(swellFade);
    grad.addAssign(vec2(swSlopeB.mul(0.88), swSlopeB.mul(-0.46)));
    height.addAssign(sin(swPhaseB).mul(0.075).mul(swellFade));

    return { grad, height, lostVar, gust };
  };

  // Trace a ray leaving the water at `elev` (rad above horizontal) and lateral turn `turn` (rad) from a point
  // `dist` metres out, to the far bank; return the panorama (u, v) the photo camera sees there.
  const reflectUv = (prep: SeaPrep, elev: F, turn: F) => {
    const run = max(float(FAR).sub(prep.dist), float(2.0));
    const hit = run.mul(tan(min(elev, float(1.45))));
    const camElev = atan(hit.sub(EYE).div(FAR));
    const v = clamp(float(SEA_WATERLINE_V).sub(camElev.add(DEP_FAR).mul(V_PER_RAD)), float(0.006), float(SEA_WATERLINE_V - 0.0015));
    const u = prep.u.add(run.mul(tan(clamp(turn, float(-0.7), float(0.7)))).div(FAR * TAU));
    return { u, v };
  };

  // Build unit celestial light vector in local pixel frame (x = tangent, y = up, z = radial).
  const celestialDir = (prep: SeaPrep, uLight: number, elevLight: number): V3 => {
    const dAz = float(uLight * TAU).sub(prep.u.mul(TAU));
    const ce = Math.cos(elevLight);
    const se = Math.sin(elevLight);
    return vec3(sin(dAz).mul(ce), float(se), cos(dAz).mul(ce));
  };

  const luminance = (c: V3) => dot(c, vec3(0.2126, 0.7152, 0.0722));

  const shade = (prep: SeaPrep, photo: V3, photoLow: V3, samplePano: (u: F, v: F, lod: F) => V3): V3 => {
    void photoLow; // Pure Tidewater optical water eliminates frozen boat wakes & static ripples from the photo!
    const { grad, height, lostVar, gust } = surface(prep);
    const dayW = max(float(1.0).sub(golden).sub(night), float(0.0));

    // Local frame (x = tangent across view, y = up, z = radial away from viewer).
    const sR = dot(grad, prep.radial);
    const sT = dot(grad, prep.tangent);
    const n = normalize(vec3(sT.negate(), float(1.0), sR.negate())).toVar("seaN");
    const sinD = sin(prep.dep);
    const cosD = cos(prep.dep);
    const viewDir = vec3(float(0.0), sinD.negate(), cosD); // camera -> water
    const V = vec3(float(0.0), sinD, cosD.negate());        // water -> camera

    // Combined 1D LEAN + screen-footprint AA slope variance -> physical roughness alpha2 (zero horizon aliasing!)
    const aaVar = clamp(prep.footprint.mul(0.00032), float(0.0), float(0.009));
    const varAll = lostVar.add(aaVar).toVar("seaVar");
    const rough1D = sqrt(varAll.mul(0.5)).toVar("seaRough");
    const alpha2 = float(0.0010).add(varAll.mul(2.05)).toVar("seaAlpha2");

    const ndv = max(dot(n, V), float(1e-4)).toVar("seaNdv");
    const fres = waterFresnel(ndv).toVar("seaFres");

    // Tidewater roughness-tilted reflection vector (Rup): lifts grazing rough microfacets gently toward sky.
    const vn = dot(viewDir, n);
    const rRaw = viewDir.sub(n.mul(vn.mul(2.0)));
    const rUp = max(rRaw.y, float(0.004)).add(rough1D.mul(1.05).mul(float(1.0).sub(max(rRaw.y, float(0.0)))));
    const rTilt = normalize(vec3(rRaw.x, rUp, rRaw.z)).toVar("seaReflDir");
    const elev = asin(clamp(rTilt.y, float(0.003), float(0.999)));
    const turn = atan(rTilt.x, max(rTilt.z, float(0.05)));

    // Calibrated reflection cone LOD: keeps Manhattan skyscrapers, sunset facades & night neon windows
    // recognizably crisp and shimmering across foreground/mid-river ripples (LOD ~0.7..3.2), softening
    // smoothly toward LOD ~4.0 only near the distant horizon (never smearing the 16K skyline to LOD 7!).
    const farDist = smoothstep(float(0.22), float(DEP_FAR), prep.dep);
    const blurPx = rough1D.mul(V_PER_RAD * 4096 * 0.11).add(1.0);
    const lodSharp = clamp(log2(blurPx).add(farDist.mul(1.5)), float(0.45), float(4.1)).toVar("seaLod");
    const uvW = reflectUv(prep, elev, turn);
    const reflWave = samplePano(uvW.u, uvW.v, lodSharp).toVar("seaReflW");

    // Secondary softly stretched reflection tap just below the primary ray to recreate authentic shimmering
    // vertical city-light / sunset-facade columns dancing down the ripples (zero static photo wake!).
    const streakUvV = clamp(uvW.v.add(0.010).add(sR.mul(0.08)), float(0.006), float(SEA_WATERLINE_V - 0.0015));
    const reflStreak = samplePano(uvW.u, streakUvV, min(lodSharp.add(1.35), float(5.2)));

    // Mood-specific primary celestial light vector (smoothly blended across Day / Golden Hour / Neon Night).
    const Lday = celestialDir(prep, SUN_DAY_U, SUN_DAY_ELEV);
    const Lgold = celestialDir(prep, SUN_GOLD_U, SUN_GOLD_ELEV);
    const Lnight = celestialDir(prep, MOON_NIGHT_U, MOON_NIGHT_ELEV);
    const L = normalize(Lday.mul(dayW).add(Lgold.mul(golden)).add(Lnight.mul(night))).toVar("seaLight");

    // ---- 1. CRISP SKY & SKYLINE REFLECTIONS + HDR CITY LIGHT COLUMNS ----
    const lumW = luminance(reflWave);
    const lumS = luminance(reflStreak);
    // Crisp HDR highlight lift on bright skyscraper windows, waterfront lamps, and sunlit glass facades
    const calmSharp = float(1.0).sub(smoothstep(float(0.018), float(0.075), rough1D));
    const hdrLift = smoothstep(float(0.46), float(0.92), lumW)
      .mul(mix(mix(float(0.65), float(1.15), golden), float(2.85), night))
      .mul(float(0.45).add(calmSharp.mul(0.55)));
    // Vertical city-light & sunset-tower shimmer streak contribution (strongest at night & golden hour)
    const streakBoost = smoothstep(float(0.28), float(0.82), lumS)
      .mul(mix(mix(float(0.10), float(0.32), golden), float(0.72), night));
    const reflBase = reflWave.mul(float(1.0).add(hdrLift)).add(reflStreak.mul(streakBoost));

    // Azimuthal alignment toward primary celestial light + horizon band for atmospheric sky reflection
    const lAlign = clamp(dot(normalize(vec2(rTilt.x, max(rTilt.z, float(0.001)))), normalize(vec2(L.x, L.z))), float(0.0), float(1.0));
    const horizBand = exp(rTilt.y.mul(-6.4));

    // Per-mood reflection color grading:
    //  - Day: clean natural blue-sky & crisp sunlit tower reflections
    //  - Golden Hour: rich warm amber-rose sunset reflection & sunlit tower gold
    //  - Neon Night: keep warm city lights golden-vivid while infusing dark sky/shadow reflections with mystical cyan!
    const nightLightMask = smoothstep(float(0.24), float(0.68), lumW);
    const nightReflTint = mix(vec3(0.28, 0.96, 1.18), vec3(1.12, 1.02, 0.96), nightLightMask);
    const reflTint = mix(
      mix(vec3(0.95, 1.01, 1.07), vec3(1.20, 0.87, 0.71), golden),
      nightReflTint,
      night,
    );
    const skyAtmosDay = vec3(0.07, 0.16, 0.27).mul(horizBand.mul(0.20))
      .add(vec3(0.28, 0.27, 0.21).mul(pow(lAlign, float(4.2)).mul(horizBand).mul(0.38)));
    const skyAtmosGold = mix(vec3(0.06, 0.05, 0.16), vec3(0.84, 0.36, 0.12), pow(lAlign, float(1.40)))
      .mul(horizBand.mul(0.46))
      .add(vec3(1.02, 0.52, 0.17).mul(pow(lAlign, float(5.2)).mul(exp(rTilt.y.mul(-3.5))).mul(0.56)));
    // Night: deep mystical cyan horizon sheen (eliminates pale grey near-shore wash!) + silvery-cyan lunar halo
    const skyAtmosNight = vec3(0.002, 0.095, 0.145).mul(horizBand.mul(0.44))
      .add(vec3(0.07, 0.44, 0.60).mul(pow(lAlign, float(5.2)).mul(exp(rTilt.y.mul(-4.2))).mul(0.50)));
    const skyAtmos = skyAtmosDay.mul(dayW).add(skyAtmosGold.mul(golden)).add(skyAtmosNight.mul(night));

    // At night, deepen diffuse skyline shadows so mystical cyan water & crisp HDR city-light glints pop dramatically!
    const reflGraded = reflBase.mul(reflTint).mul(mix(float(1.0), mix(float(0.54), float(1.24), nightLightMask), night));
    const belowMask = smoothstep(float(-0.10), float(0.07), rRaw.y);
    const reflCol = mix(reflGraded.mul(0.30), reflGraded.add(skyAtmos), belowMask).toVar("seaReflCol");

    // ---- 2. TIDEWATER VOLUMETRIC BEER-LAMBERT OPTICS + HENYEY-GREENSTEIN SCATTERING ----
    const Tr = refract(viewDir, n, float(INV_ETA));
    const muV = max(Tr.y.negate(), float(0.14));
    const channelDepth = smoothstep(float(DEP_FAR + 0.006), float(0.15), prep.dep)
      .mul(float(1.0).sub(smoothstep(float(0.68), float(1.15), prep.dep)).mul(0.26));
    const waterDepth = float(2.5).add(channelDepth.mul(8.2));
    const pathLen = waterDepth.div(muV);

    // Optical depth absorption (sigA) & volume scattering (sigS) per mood:
    //  - Day: crisp clear sapphire-emerald river water
    //  - Golden Hour: rich DARK twilight-indigo troughs (maximizes molten-gold sunset reflection contrast!)
    //  - Neon Night: deep obsidian-cyan optical window (red absorbs rapidly, pure cyan penetrates & glows!)
    const sigA = mix(
      mix(vec3(0.49, 0.160, 0.094), vec3(0.48, 0.32, 0.18), golden),
      vec3(0.78, 0.095, 0.072),
      night,
    );
    const sigS = mix(
      mix(vec3(0.013, 0.048, 0.068), vec3(0.019, 0.015, 0.025), golden),
      vec3(0.003, 0.048, 0.064),
      night,
    );
    const sigT = sigA.add(sigS);
    const Tview = exp(sigT.mul(pathLen).negate());

    const Ls = refract(L.negate(), vec3(0.0, 1.0, 0.0), float(INV_ETA)).negate();
    const muS = max(Ls.y, float(0.16));
    const kSun = sigT.mul(float(1.0).add(muV.div(muS)));
    const kAmb = sigT.mul(float(1.0).add(muV.div(0.72)));
    const hg = waterPhaseHG(dot(Tr, Ls), float(0.76)).mul(0.74).add(0.032);
    const lightEntry = float(1.0).sub(waterFresnel(max(L.y, float(0.02))));

    const inLight = mix(
      mix(vec3(0.68, 0.84, 0.94), vec3(0.54, 0.23, 0.08), golden),
      vec3(0.025, 0.30, 0.42),
      night,
    );
    const ambLight = mix(
      mix(vec3(0.10, 0.21, 0.30), vec3(0.034, 0.036, 0.076), golden),
      vec3(0.003, 0.072, 0.112),
      night,
    );
    const inScatter = inLight.mul(lightEntry).mul(sigS).mul(hg)
      .mul(vec3(1.0).sub(exp(kSun.mul(pathLen).negate()))).div(max(kSun, vec3(0.001)));
    const ambScatter = ambLight.mul(sigS).mul(0.84)
      .mul(vec3(1.0).sub(exp(kAmb.mul(pathLen).negate()))).div(max(kAmb, vec3(0.001)));
    const deepFloor = mix(
      mix(vec3(0.012, 0.048, 0.078), vec3(0.009, 0.014, 0.036), golden),
      vec3(0.001, 0.016, 0.032),
      night,
    );
    const bodyBase = max(deepFloor.mul(Tview).add(inScatter).add(ambScatter), deepFloor.mul(vec3(1.0).sub(Tview))).toVar("seaBody");

    // ---- 3. WAVE-CREST TRANSLUCENCY & MYSTICAL NEON-NIGHT CYAN LUMINESCENCE ----
    const crest = clamp(height.mul(0.58).add(0.5), float(0.0), float(1.0));
    const slopeMag = clamp(length(grad).mul(5.8), float(0.0), float(1.0));
    const backLit = pow(clamp(dot(V, normalize(L.negate().add(n.mul(0.46)))), float(0.0), float(1.0)), float(2.2));
    const facing = clamp(n.z.negate().mul(5.5).add(0.42), float(0.0), float(1.0));
    const openWaterFade = smoothstep(float(DEP_FAR + 0.004), float(0.095), prep.dep);

    // Day sapphire-emerald crest translucency
    const sssDay = vec3(0.024, 0.125, 0.138).mul(crest.mul(crest).mul(facing.mul(0.55).add(backLit.mul(0.45)))).mul(0.54).mul(openWaterFade);
    // Golden Hour warm honey-amber backlit wave-crest translucency (contrasts cleanly with deep twilight-indigo troughs!)
    const sssGold = vec3(0.30, 0.12, 0.026).mul(crest.mul(crest).mul(facing.mul(0.32).add(backLit.mul(0.90)))).mul(0.76).mul(openWaterFade);

    // Neon Night mystical cyan subsurface luminescence:
    //  1) Flowing serene cyan underwater current silk (auraSilk) gliding smoothly with the river current
    //  2) Ethereal flowing underwater cyan caustic veins (causticVeins)
    //  3) Luminous electric-cyan wave-crest & ripple-shoulder internal glow (preserving dark glassy troughs!)
    const auraA = sin(prep.P.x.mul(0.032).sub(time.mul(0.46)).add(sin(prep.P.y.mul(0.025).sub(time.mul(0.22))).mul(1.8)))
      .mul(0.5).add(0.5);
    const auraB = sin(prep.P.x.mul(0.022).add(prep.P.y.mul(0.034)).sub(time.mul(0.38)).add(cos(prep.P.x.mul(0.026).sub(time.mul(0.20))).mul(1.5)))
      .mul(0.5).add(0.5);
    const auraSilk = smoothstep(float(0.18), float(0.86), auraA.mul(0.55).add(auraB.mul(0.45)));
    const causticA = sin(prep.P.x.mul(0.115).sub(prep.P.y.mul(0.055)).sub(time.mul(0.78)).add(grad.x.mul(18.0))).mul(0.5).add(0.5);
    const causticB = sin(prep.P.x.mul(0.088).add(prep.P.y.mul(0.095)).sub(time.mul(0.62)).add(grad.y.mul(18.0))).mul(0.5).add(0.5);
    const causticVeins = pow(causticA.mul(causticB), float(2.1)).mul(smoothstep(float(0.025), float(0.22), prep.dep));

    const bioDeep = vec3(0.002, 0.135, 0.205);
    const bioCaustic = vec3(0.014, 0.56, 0.74);
    const bioCrest = vec3(0.028, 0.70, 0.88);
    const calmCyanGlow = bioDeep.mul(float(0.22).add(auraSilk.mul(0.82)))
      .add(bioCaustic.mul(causticVeins.mul(0.44).mul(float(0.55).add(auraSilk.mul(0.70)))))
      .add(bioCrest.mul(crest.mul(crest).mul(float(0.15).add(slopeMag.mul(0.48)).add(backLit.mul(0.36))).mul(float(0.44).add(auraSilk.mul(0.82)))))
      .mul(openWaterFade);

    const bodyCol = bodyBase
      .add(sssDay.mul(dayW))
      .add(sssGold.mul(golden))
      .add(calmCyanGlow.mul(night));

    // Combine optical water body with exact dielectric Fresnel reflections:
    // At night, give mystical cyan body a rich luminous presence all the way toward the skyline while keeping
    // mirrored glowing skyscraper reflections razor-clear on top!
    const fresScale = mix(mix(float(0.93), float(0.90), golden), float(0.72), night);
    const fresMix = clamp(fres.mul(fresScale).add(mix(float(0.035), float(0.016), night)), float(0.0), float(0.95));
    const waterLit = mix(bodyCol, reflCol, fresMix).toVar("seaLit");

    // ---- 4. TIDEWATER MICROFACET GGX + SMITH SUNLIGHT / SUNSET / MOONLIGHT GLINTS (윤슬) ----
    const H = normalize(L.add(V));
    const ndh = max(dot(n, H), float(0.0));
    const ndl = max(dot(n, L), float(0.0));
    const vdh = max(dot(V, H), float(0.0));
    const specMicro = waterDGGX(ndh, alpha2).mul(waterVSmith(ndl, ndv, alpha2)).mul(waterFresnel(vdh)).mul(ndl);
    const alphaBroad = float(0.021).add(varAll.mul(1.75));
    const specBroad = waterDGGX(ndh, alphaBroad).mul(waterVSmith(ndl, ndv, alphaBroad)).mul(ndl).mul(0.115);

    // Serene continuous shimmer ribbon along the water toward the sun / sunset / moon
    const broadPath = pow(lAlign, float(13.5)).mul(dayW)
      .add(pow(lAlign, float(8.0)).mul(golden))
      .add(pow(lAlign, float(15.0)).mul(night));

    // 360° panoramic sky-driven liquid diamond glints:
    // Crisp sunlit / sunset / moonlit specular sparkles on gentle ripple crests from every Exchange window!
    const skyElev = clamp(prep.dep.mul(0.92).add(0.04), float(0.06), float(0.85));
    const Lsky = normalize(vec3(float(0.0), sin(skyElev), cos(skyElev)));
    const Hsky = normalize(Lsky.add(V));
    const ndhSky = max(dot(n, Hsky), float(0.0));
    const skyLightMask = smoothstep(float(0.05), float(0.68), lumW).mul(0.55).add(0.45);
    const microGlitter = waterDGGX(ndhSky, alpha2.mul(0.92)).mul(0.022).mul(fres).mul(skyLightMask)
      .mul(float(0.45).add(gust.mul(0.55))).mul(smoothstep(float(0.40), float(0.94), crest));

    const glintTint = mix(
      mix(vec3(1.52, 1.44, 1.24), vec3(1.88, 0.98, 0.36), golden),
      vec3(0.74, 1.18, 1.38),
      night,
    );
    const glintGain = mix(mix(float(0.105), float(0.112), golden), float(0.125), night);
    const ribbonTint = mix(
      mix(vec3(0.60, 0.66, 0.68), vec3(1.10, 0.50, 0.16), golden),
      vec3(0.14, 0.78, 0.96),
      night,
    );
    const ribbonGain = mix(mix(float(0.24), float(0.52), golden), float(0.40), night);
    const sparkle = min(specMicro.mul(glintGain).add(specBroad.mul(mix(float(1.00), float(1.45), golden))), float(2.65));
    const glitterCol = mix(
      mix(vec3(1.18, 1.22, 1.14), vec3(1.52, 0.84, 0.32), golden),
      vec3(0.46, 1.10, 1.32),
      night,
    );
    const glints = glintTint.mul(sparkle)
      .add(ribbonTint.mul(broadPath.mul(fres).mul(ribbonGain).mul(float(0.55).add(crest.mul(0.45)))))
      .add(glitterCol.mul(min(microGlitter, float(0.95))));

    // Subtle crest/trough micro-shading gives calm ripples sculptural liquid depth (richer jewel contrast at night)
    const troughBase = mix(float(0.89), float(0.84), night);
    const troughGain = mix(float(0.20), float(0.28), night);
    const troughShade = troughBase.add(crest.mul(troughGain));
    const sea = max(waterLit.add(glints).mul(troughShade), vec3(0.0));

    // Ultra-clean far-shore feather: color-match the tiny pier-edge photo pixels to each mood so ZERO cool grey band appears!
    const photoShoreGraded = mix(
      mix(photo, photo.mul(vec3(0.92, 0.62, 0.44)), golden),
      photo.mul(vec3(0.28, 0.78, 0.96)),
      night,
    );
    const farKeep = float(1.0).sub(smoothstep(float(DEP_FAR + 0.001), float(DEP_FAR + 0.010), prep.dep))
      .mul(mix(mix(float(0.16), float(0.05), golden), float(0.05), night));
    return mix(sea, photoShoreGraded, farKeep);
  };

  return {
    prepare,
    shade,
    weight,
    enabled: enabledU,
    enabledNode: enabledU,
    dispose() {
      worker?.terminate();
      worker = null;
      waveTex.dispose();
    },
  };
}

/** Panorama blur for non-mipmapped fallback skylines: small 4-tap cross around (u, v). */
export function blur4(sample: (u: F, v: F) => V3, u: F, v: F, du: number, dv: number): V3 {
  return sample(u.add(du), v.add(dv))
    .add(sample(u.sub(du), v.add(dv * 0.4)))
    .add(sample(u.add(du * 0.4), v.sub(dv * 0.6)))
    .add(sample(u.sub(du * 0.4), v.sub(dv)))
    .mul(0.25);
}
