import * as THREE from "three";
import { reefGeometry } from "./reefGeometry";
import { cdn } from "../../staticCdn";
import { impactSheet, SHEET_LIFE } from "./impactSheet";
import { reefSwell, SWELL_APPROACH } from "./reefSwell";
import { reefFlipbook, FLIPBOOK } from "./reefFlipbook";
import type { OceanHandle } from "./ocean";
import { seaDrop, seaPush, seaScale, windowFace } from "./roomDimensions";

/**
 * Photorealistic wet coastal basalt reefs battered by heavy, high-volume breaking waves:
 *  - Reefs: stratified craggy basalt geometry with seamless triplanar PBR rock photography
 *    (rocky_terrain_02 diff/normal/ARM), tidal wetness gloss, clinging sea-foam waterline,
 *    and dynamic splash-drenched sheen that flashes wet whenever a wave slams the rock.
 *  - Surface Shock Collar: crest-bound foam splitting and draining across the
 *    sea surface right around the boulders on collision and rebound.
 *  - Heavy Multi-Layer Spray (single GPU-stateless instanced draw call, 48k desktop / 19.2k mobile):
 *      kind 3 (~16%): violent, opaque rock-collision shock boil engulfing the reef instantly
 *      kind 0 (~42%): thick, solid, opaque surging liquid wall & billowing sculpted foam core
 *      kind 1 (~37%): whipping liquid filaments & thousands of razor-crisp flying water droplets
 *      kind 2 (~5%):  delicate atomized moonlit spray haze (zero foggy whiteout, zero round puffs)
 */

const SLOTS_PER_SIDE = 4;
const SLOTS = SLOTS_PER_SIDE * 2;
const WATER_Y = -0.96;
const IMPACT_FACE_OFFSET = 1.12;
// Reference rise before applying the airborne trajectory scale.
const TOP_RISE = (20.5 + seaDrop) / seaScale - WATER_Y;
// Keep all spray grounded over the reefs in the surf zone, well away from the lounge glass.
const WINDOW_SAFE_Z = windowFace - 14.0;

// Must stay in sync with ocean.ts coastProfile.
function shoreZ(x: number): number {
  const westBank = THREE.MathUtils.smoothstep(-x, 11.4, 17.6);
  return -10.5 - 0.023 * x + 0.68 * Math.sin(x * 0.172 + 0.72) + 0.31 * Math.sin(x * 0.40 - 1.3) - 2.8 * westBank;
}

function wavePhase(x: number, z: number, clock: number): number {
  const dist = shoreZ(x) - z;
  const xWarp = 0.76 * Math.sin(x * 0.16) + 0.38 * Math.sin(x * 0.36 + clock * 0.14);
  return dist * 0.60 + xWarp + clock * 0.96 + 0.20 * Math.sin(clock * 0.38);
}

/**
 * Burst patterns anchored directly onto the reef rock footprint so tons of water slam upward
 * with heavy concentrated punch rather than sprawling thinly left/right.
 *  a: rise, cone half-angle, planar (0 = round cone, 1 = fan along rock face), emitter width
 *  b: ring radius (crown), pulses, pulse gap (s), zipper delay (s per unit along the rock)
 *  c: lean along shore, lean landward (+) / seaward (-), boil intensity, mist share
 *  d: twin separation, twin height ratio, chunk share, wind drift along shore
 */
type Pattern = { name: string; a: number[]; b: number[]; c: number[]; d: number[] };

const PATTERNS: Pattern[] = [
  // Thick, heavy, large-volume 3D bursts grounded on the reefs (expanded A.w & depth, natural gentle curl).
  { name: "volumetric blast",    a: [.98, .46, .30, 5.2], b: [0, 1, 0, 0],      c: [0, .16, 1.35, .16],  d: [0, 1, .54, .18] },
  { name: "zipper surge",        a: [.94, .40, .28, 6.2], b: [0, 1, 0, .08],    c: [0, .18, 1.35, .16],  d: [0, 1, .56, .20] },
  { name: "curling wave crest",  a: [1.04, .44, .26, 5.4], b: [0, 1, 0, 0],     c: [.04, .28, 1.40, .18], d: [0, 1, .54, .22] },
  { name: "split V surge",       a: [1.04, .42, .22, 4.4], b: [0, 1, 0, 0],     c: [0, .16, 1.30, .16],  d: [3.0, .86, .54, .18] },
  { name: "crown blast",         a: [.90, .50, 0, 4.2],   b: [1.80, 1, 0, 0],   c: [0, .10, 1.45, .15],  d: [0, 1, .56, .14] },
  { name: "dome burst",          a: [.98, .56, 0, 4.8],   b: [0, 1, 0, 0],      c: [0, .16, 1.45, .18],  d: [0, 1, .60, .18] },
  { name: "triple reef surge",   a: [1.06, .46, .28, 5.2], b: [0, 3, .28, .04], c: [0, .18, 1.40, .18],  d: [0, 1, .54, .18] },
  { name: "low heavy smash",     a: [.78, .58, .32, 5.8], b: [0, 1, 0, 0],      c: [0, .22, 1.50, .18],  d: [0, 1, .58, .24] },
  { name: "wind-torn plume",     a: [1.00, .46, .30, 5.2], b: [0, 1, 0, .03],   c: [.14, .20, 1.35, .22], d: [0, 1, .48, .48] },
  { name: "overtopping spill",   a: [.96, .46, .32, 5.6], b: [0, 1, 0, .03],    c: [0, .26, 1.40, .16],  d: [0, 1, .58, .22] },
  { name: "collapsing slab",     a: [.94, .42, .34, 5.8], b: [0, 2, .22, .05],  c: [0, -.12, 1.40, .15], d: [0, 1, .66, .16] },
  { name: "angled jet",          a: [.98, .46, .32, 5.0], b: [0, 1, 0, .06],    c: [.20, .18, 1.35, .16], d: [0, 1, .54, .22] },
];

type Side = {
  rock: THREE.Vector2;   // coast-frame x, z of the impact face
  facing: number;        // yaw of the face (radians), 0 = facing the open sea (-z)
  bag: number[];
  last: number;
  cycle: number;
  slot: number;
  energy: number;
  lastImpact: number;
  strength: () => number;
  // The swell on its way in, and where and how hard it will hit.
  pending: { at: number; strength: number; yaw: number; x: number; z: number; pattern?: number } | null;
};

function waveSets(random: () => number, scale: number) {
  let untilSet = 1, inSet = 0;
  return () => {
    if (inSet > 0) { inSet--; return scale * (.98 + random() * .16); }
    if (--untilSet <= 0) { inSet = 1 + Math.floor(random() * 2); untilSet = 3 + Math.floor(random() * 3); return scale * (1.02 + random() * .14); }
    return scale * (.48 + random() * .25);
  };
}

function shuffled(random: () => number, avoidFirst: number) {
  const order = PATTERNS.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order[order.length - 1] === avoidFirst) [order[0], order[order.length - 1]] = [order[order.length - 1], order[0]];
  return order;
}

/**
 * Tidewater-inspired seamless 256x256 Voronoi cellular foam lace texture (ported from ComplexWater.js foamCode):
 *  R: crisp thin bubble walls + micro-droplet filaments (retains lacy open holes inside thick surf)
 *  G: continuous organic cell coverage (breaks thick curtains into natural clumped clusters)
 *  B: micro-droplet seed peaks for airborne GGX moonlight sparkle
 */
function tidewaterFoamCells() {
  const size = 256;
  const cells = 24;
  const gx = new Float32Array(cells * cells);
  const gy = new Float32Array(cells * cells);
  let seed = 1337;
  const rnd = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < cells * cells; i++) {
    gx[i] = 0.14 + rnd() * 0.72;
    gy[i] = 0.14 + rnd() * 0.72;
  }
  const broad = 6;
  const cov = new Float32Array(broad * broad);
  for (let i = 0; i < broad * broad; i++) cov[i] = rnd();

  const pixels = new Uint8Array(size * size * 4);
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  for (let py = 0; py < size; py++) {
    const v = py / size;
    const qy = v * cells;
    const cy = Math.floor(qy);
    const fy = qy - cy;
    const by = v * broad;
    const iby = Math.floor(by);
    const fby = by - iby;
    const uby = fby * fby * (3 - 2 * fby);
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const qx = u * cells;
      const cx = Math.floor(qx);
      const fx = qx - cx;
      let d1 = 10, d2 = 10;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (cy + oy + cells) % cells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cx + ox + cells) % cells;
          const idx = ny * cells + nx;
          const dx = ox + gx[idx] - fx;
          const dy = oy + gy[idx] - fy;
          const d = Math.hypot(dx, dy);
          if (d < d1) { d2 = d1; d1 = d; }
          else if (d < d2) d2 = d;
        }
      }
      const wall = 1 - smoothstep(0.035, 0.14, d2 - d1);
      const bubble = 1 - smoothstep(0.04, 0.15, d1);
      const droplet = 1 - smoothstep(0.0, 0.22, d1);
      const bx = u * broad;
      const ibx = Math.floor(bx);
      const fbx = bx - ibx;
      const ubx = fbx * fbx * (3 - 2 * fbx);
      const c00 = cov[(iby % broad) * broad + (ibx % broad)];
      const c10 = cov[(iby % broad) * broad + ((ibx + 1) % broad)];
      const c01 = cov[((iby + 1) % broad) * broad + (ibx % broad)];
      const c11 = cov[((iby + 1) % broad) * broad + ((ibx + 1) % broad)];
      const coverage = (c00 + (c10 - c00) * ubx) * (1 - uby) + (c01 + (c11 - c01) * ubx) * uby;

      const o = (py * size + px) * 4;
      pixels[o]     = Math.min(255, Math.round(Math.max(wall, bubble * 0.68) * 255));
      pixels[o + 1] = Math.min(255, Math.round(coverage * 255));
      pixels[o + 2] = Math.min(255, Math.round(droplet * 255));
      pixels[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

// Triplanar PBR scans from Poly Haven (CC0): rock_face_03 on the spires, rock_face_04 on the shelf.
function createReefRockMaterial(
  rockDiff: THREE.Texture,
  rockNor: THREE.Texture,
  rockArm: THREE.Texture,
  shoreFoam: THREE.Texture,
  spires: boolean,
) {
  const uniforms = {
    uClock: { value: 0 },
    uImpact: { value: 0 },
    uAge: { value: 99 },
    uShelf: { value: spires ? 0 : 1 },
    uRockDiff: { value: rockDiff },
    uRockNor: { value: rockNor },
    uRockArm: { value: rockArm },
    uFoam: { value: shoreFoam },
  };
  const material = new THREE.MeshStandardMaterial({
    color: 0x9aa4b0,
    roughness: .88,
    metalness: .04,
    envMapIntensity: .68,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      varying vec3 vRockWorldPos;
      varying vec3 vRockWorldNorm;
      varying float vRockCoastY;
    ` + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
       vec4 rwPos = modelMatrix * vec4(transformed, 1.0);
       vRockWorldPos = rwPos.xyz;
       vRockWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
       vRockCoastY = (rwPos.y + ${seaDrop.toFixed(2)}) / ${seaScale.toFixed(3)};`,
    );

    shader.fragmentShader = `
      uniform float uClock, uImpact, uAge, uShelf;
      uniform sampler2D uRockDiff, uRockNor, uRockArm, uFoam;
      varying vec3 vRockWorldPos;
      varying vec3 vRockWorldNorm;
      varying float vRockCoastY;

      vec3 rockTriDiff(vec3 p, vec3 w) {
        return texture2D(uRockDiff, p.zy).rgb * w.x
             + texture2D(uRockDiff, p.xz).rgb * w.y
             + texture2D(uRockDiff, p.xy).rgb * w.z;
      }
      vec3 rockTriArm(vec3 p, vec3 w) {
        return texture2D(uRockArm, p.zy).rgb * w.x
             + texture2D(uRockArm, p.xz).rgb * w.y
             + texture2D(uRockArm, p.xy).rgb * w.z;
      }
      vec3 rockTriNormal(vec3 p, vec3 w, vec3 n) {
        vec3 tx = texture2D(uRockNor, p.zy).xyz * 2.0 - 1.0;
        vec3 ty = texture2D(uRockNor, p.xz).xyz * 2.0 - 1.0;
        vec3 tz = texture2D(uRockNor, p.xy).xyz * 2.0 - 1.0;
        vec3 nx = vec3(n.x, tx.y + n.y, tx.x + n.z);
        vec3 ny = vec3(ty.x + n.x, n.y, ty.y + n.z);
        vec3 nz = vec3(tz.x + n.x, tz.y + n.y, n.z);
        return normalize(nx * w.x + ny * w.y + nz * w.z);
      }
    ` + shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
         vec3 rN = normalize(vRockWorldNorm);
         vec3 triW = pow(abs(rN), vec3(4.5));
         triW /= max(triW.x + triW.y + triW.z, 1e-4);

         // Dual-scale seamless triplanar rock photography (macro strata + crisp close-up stone grain)
         vec3 pMacro = vRockWorldPos * mix(vec3(.155,.12,.155),vec3(.19,.32,.19),uShelf);
         vec3 pDetail = vRockWorldPos * .42 + vec3(.37, .19, .53);
         vec3 albedoMacro = rockTriDiff(pMacro, triW);
         vec3 albedoFine  = rockTriDiff(pDetail, triW);
         vec3 armSample   = rockTriArm(pDetail, triW);
         float stoneAO    = mix(.55, 1.0, armSample.r);

         float hAbove = vRockCoastY - (${WATER_Y.toFixed(2)});
         // Discontinuous mineral seams along tilted beds; the scan breaks the lines at grain scale.
         float bedding = dot(vRockWorldPos, mix(vec3(.72,.13,-.17), vec3(.12,.89,-.09), uShelf)) + albedoMacro.r * 2.4;
         float seamDist = abs(fract(bedding + .5) - .5);
         float mineral = (1. - smoothstep(.018, .055 + fwidth(bedding), seamDist))
                       * smoothstep(.035, .24, albedoFine.r);
         vec3 stoneCol = mix(albedoMacro, albedoFine, .42) * vec3(.73,.79,.86) * stoneAO;
         float luminance = dot(stoneCol, vec3(.2126,.7152,.0722));
         stoneCol = mix(vec3(luminance) * mix(vec3(.76,.90,1.06),vec3(1.27,1.06,.83),uShelf), stoneCol, .30) * 1.65;
         stoneCol += vec3(.11,.096,.078) * mineral;
         float crestWash = smoothstep(0., .22, uAge) * exp(-max(0., uAge - .22) * .90);
         float runnel = texture2D(uFoam, vec2(dot(vRockWorldPos.xz, vec2(.53,.37)),
                                      vRockWorldPos.y * .12 + uAge * .22)).r;
         float tide = .12 * sin(vRockWorldPos.x * .38 + uClock * 1.4);
         float filmTop = .27 + tide + crestWash * uImpact * (1.16 + .52 * runnel);
         float wetness = 1. - smoothstep(filmTop - .10, filmTop + .24, hAbove);
         float draining = smoothstep(.30,.75,uAge) * (1. - smoothstep(1.6,4.2,uAge));
         float trickle = smoothstep(.42,.77,runnel) * draining * (1. - smoothstep(.5,1.42,hAbove));
         wetness = max(wetness, trickle);
         stoneCol *= mix(1., .46, wetness);
         float lip = (1. - smoothstep(.05,.24,abs(hAbove-filmTop))) * smoothstep(.31,.70,runnel);
         float foamMask = clamp(.80 * lip + .46 * trickle, 0., .85);
         diffuseColor.rgb = mix(stoneCol, vec3(.64,.78,.81), foamMask);`,
      )
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
         roughnessFactor = mix(mix(clamp(armSample.g, .60, .94), .17, wetness), .64, foamMask);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
         vec3 grain = rockTriNormal(pDetail, triW, rN);
         vec3 relief = rockTriNormal(pMacro, triW, rN);
         vec3 stoneNormal = normalize(mix(relief, grain, .65));
         normal = normalize(mat3(viewMatrix) * mix(stoneNormal, rN, wetness * .34));`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
         totalEmissiveRadiance += vec3(.035,.11,.14) * foamMask * (.5 + uImpact);`,
      );
  };
  return { material, uniforms };
}

const sprayVertex = `
#define SLOTS ${SLOTS}
uniform float clock;
uniform vec4 slotOrigin[SLOTS];   // xyz origin, w start time
uniform vec4 slotFrame[SLOTS];    // x strength, y facing yaw, z seed, w active
uniform vec4 slotA[SLOTS];
uniform vec4 slotB[SLOTS];
uniform vec4 slotC[SLOTS];
uniform vec4 slotD[SLOTS];
attribute float aSlot;
attribute float aSatellite;
attribute vec4 aRand;
attribute vec4 aRand2;
varying vec2 vUv;
varying float vAlpha, vKind, vAge, vSeed, vLift, vSpeed, vCore, vExpand, vBurstSeed, vSpark, vRiseVel, vGlassHit;
varying vec3 vBurst, vWorldPos;

const float G = 9.81 / SEA_SCALE;
const float AIR_SCALE = 1.72;
const float WATER = ${WATER_Y.toFixed(2)};
const float TOP = ${TOP_RISE.toFixed(3)};
const float WINDOW_SAFE_Z = ${WINDOW_SAFE_Z.toFixed(2)};
// Explosive slam off the rock face with heavy, weighty hang-time & forceful downward crash.
const float SPEEDUP = 1.0;

float y0Guess(float vy, float t) { return vy * t - .5 * G * t * t; }
void hide() { gl_Position = vec4(2., 2., 2., 1.); vAlpha = 0.; }

void main() {
  int s = int(aSlot + .5);
  vec4 O = slotOrigin[s];
  vec4 F = slotFrame[s];
  vec4 A = slotA[s];
  vec4 B = slotB[s];
  vec4 C = slotC[s];
  vec4 D = slotD[s];
  // Old slots remain allocated until the next set reaches this reef.
  if (F.w < .5 || clock - O.w > 10. + 5. * sqrt(F.x)) { hide(); return; }

  float r0 = fract(aRand.x + F.z), r1 = fract(aRand.y + F.z * 1.7), r2 = fract(aRand.z + F.z * 2.3), r3 = aRand.w;

  // Heavy-volume 4-layer architecture for unmistakable liquid mass + crisp fine spray detail:
  //  kind 3 (~16%): violent opaque rock-collision shock boil exploding across the reef boulders
  //  kind 0 (~42%): thick, heavy, opaque surging water wall & sculpted billowing foam core
  //  kind 1 (~37%): whipping liquid filaments (44%) & thousands of sparkling flying droplets (56%)
  //  kind 2 (~5%):  delicate atomized moonlit sea-spray haze (never foggy whiteout)
  float mistCut = 1. - clamp(C.w * .10, .015, .03);
  float boilCut = .22;
  float plumeCut = boilCut + (mistCut - boilCut) * .78;
  float kind = r0 < boilCut ? 3. : (r0 < plumeCut ? 0. : (r0 < mistCut ? 1. : 2.));
  if (aSatellite > .5 && kind > 1.5) { hide(); return; }

  // Full 3D volumetric emitter: broad left-right across the reef AND deep front-to-back thickness!
  float centerBias = (aRand2.x - .5);
  float along = sign(centerBias) * pow(abs(centerBias) * 2., 1.18) * .5 * A.w;
  float depthBias = (fract(aRand2.z * 3.71 + F.z) - .5);
  float depthOff = sign(depthBias) * pow(abs(depthBias) * 2., 1.10) * .58 * A.w;
  float twin = 1.;
  if (D.x > 0.) {
    float side = aRand2.y < .5 ? -1. : 1.;
    along = along * .42 + side * D.x * .5;
    twin = side < 0. ? 1. : D.y;
  }
  float twinLean = D.x > 0. ? (aRand2.y < .5 ? -.24 : .24) : 0.;
  float ringAng = aRand2.z * 6.2831853;
  vec2 ringOff = vec2(0., depthOff) + B.x * vec2(cos(ringAng), sin(ringAng) * .75);

  // Instant violent shockwave front (subId 0) immediately followed by 4 surging heavy liquid curtains!
  float pulse = floor(aRand2.w * B.y);
  float subId = floor(fract(aRand.y * 5.73 + F.z) * 5.);
  float delay = pulse * B.z + B.w * (along + A.w * .5) + r3 * .045 + (kind > 2.5 ? r2 * .05 : subId * .048);
  // Contact travels from the exposed face around the rock's two shoulders.
  float shoulderDist = abs(along) / (.5 * A.w);
  delay += .15 * shoulderDist * shoulderDist;
  // Feed the jet from the face after the leading crest launches. Successive
  // parcels fill its stem while the first water is already high in the air.
  if (kind < 1.5) {
    float feed = fract(aRand2.z * 13.27 + aRand.x * 3.41);
    delay += .45 * pow(feed, 2.4) * min(F.x, 1.2);
  }
  float pulseLift = B.y > 1.5 ? .62 + .38 * (pulse + 1.) / B.y : 1.;
  float tReal = clock - O.w - delay;
  if (tReal <= 0.) { hide(); return; }

  // Violent pressurized shock-thrust off the basalt face in the first 0.2s, then heavy gravity arc!
  // A larger ballistic arc needs a longer flight to retain the same gravity.
  // The initial boil at the waterline stays attached to the reef.
  float flightScale = kind > 2.5 ? 1. : AIR_SCALE;
  float flightTime = tReal * inversesqrt(flightScale);
  float t = (flightTime + .17 * (1. - exp(-flightTime * 7.2))) * SPEEDUP;

  // Thick central liquid wall + 11 distinct jagged roaring water spears.
  float offAxis = pow(r1, 1.38);
  float rise = TOP * A.x * F.x * mix(.52, 1., smoothstep(.55, 1.10, F.x)) * twin * pulseLift * (1. - .32 * offAxis * offAxis) * (.70 + .34 * r2);

  // A tilted crest hits one shoulder first. Most water peels off to the sides;
  // only a few connected lobes keep enough vertical momentum to crown the plume.
  float across = clamp(along / (.5 * A.w), -1., 1.);
  float lobe = .5 + .5 * cos(across * 8.4 + F.z * 6.28);
  rise *= (.66 + .34 * lobe) * (1. - .34 * across * across);
  float fingerId = floor(fract(aRand.x * 17.3 + F.z * 3.1) * 11.);
  float fh = fract(sin(fingerId * 78.233 + F.z * 51.7) * 43758.5);
  bool inFinger = fract(aRand2.y * 7.13) < .42;
  if (inFinger && kind < .5) rise *= .80 + .26 * fh;
  else if (inFinger && kind < 2.5) rise *= .78 + .44 * fh;

  if (kind > 2.5) {
    // Explosive rock-engulfing collision collar bursting thick and bright right over the boulders.
    rise = TOP * (.10 + .20 * r2) * F.x * C.z * (1. - .36 * abs(centerBias));
  } else if (kind > .5 && kind < 1.5) {
    rise *= .72 + .46 * r3;
  }
  rise *= 1. - .07 * subId;

  float vy = sqrt(2. * G * max(rise, .08));
  float cone = A.y * (kind > 2.5
    ? (.96 + .35 * r1)
    : (inFinger ? .20 + .40 * fract(fh * 7.7) : .14 + .58 * offAxis));
  float az = inFinger && kind < 2.5 ? fh * 6.2831853 + (r2 - .5) * .26 : r2 * 6.2831853;
  // Full 3D horizontal expansion (both left-right AND rich front-to-back thickness right over the reef!).
  vec2 dirH = mix(vec2(cos(az), sin(az)), vec2(sign(cos(az)), .88 * sin(az)) * (.58 + .42 * abs(cos(az))), kind > 2.5 ? .16 : A.z);
  float turn = (subId - 2.0) * .18;
  dirH = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * dirH;
  vec2 vh = dirH * tan(min(cone, 1.05)) * vy;
  // Water that climbs highest left the face nearly vertical; the bulk that
  // goes less high spreads wide. The column narrows as it rises.
  float reach = clamp(rise / max(TOP * A.x * max(F.x, .3), .1), 0., 1.);
  if (kind < 1.5) vh *= mix(1.15, .30, smoothstep(.15, .85, reach));
  vh.x *= mix(1.65, 1., smoothstep(.50, 1.05, F.x));
  vh.x += across * vy * (.23 + .25 * (1. - lobe));
  if (kind < .5) {
    // Water near the face stays together in a rising fold. The two flanks
    // peel off earlier, leaving separate lower fans beside the central jet.
    float flank = smoothstep(.22, .90, abs(across));
    ringOff.y *= .42 + .44 * flank;
    vh.y += vy * (.13 - .47 * flank);
    vh.x += across * vy * flank * .21;
  }
  if (kind > 2.5) {
    // The outer shoulders deflect the first sheet sideways. The central jet
    // climbs the face before breaking apart into the taller airborne layer.
    float shoulder = clamp(along / (A.w * .5), -1., 1.);
    vh = vh * .48 + vec2(shoulder * .96, -.24 - .14 * r1) * vy;
    ringOff = vec2(.18 * cos(ringAng), .72 * shoulder * shoulder + .22 * depthBias);
  }
  if (B.x > 0.) vh += normalize(ringOff + vec2(1e-4, 0.)) * vy * .34;
  // Natural slight onshore tilt right over the reef — stays grounded on the rocks, never flying into the glass!
  vh += vec2(C.x + twinLean, C.y) * vy;
  vec2 wind = vec2(D.w * .55, .24);

  float drag = kind < .5 ? .22 : (kind < 1.5 ? .08 + .60 * (1. - r3) * (1. - r3) : (kind > 2.5 ? .58 : .34));
  float detach = kind > 2.5 ? .015 : .15 * vy / G * (1. - .52 * offAxis);

  vec2 hLocal;
  float y, life, age, vyNow;
  vec2 vNow;
  if (kind > 1.5 && kind < 2.5) {
    float apex = vy / G;
    float tau = apex * (.28 + .64 * r3);
    float eT = exp(-.28 * tau);
    vec2 hTau = vh * (1. - eT) / .28 + wind * (tau - (1. - eT) / .28);
    float yTau = WATER + .10 + vy * tau - .5 * G * tau * tau;
    float tm = (t - tau) / SPEEDUP;
    if (tm <= 0.) { hide(); return; }
    float slow = (1. - exp(-1.4 * tm)) / 1.4;
    vec2 vTau = vh * eT;
    hLocal = vec2(along, 0.) + ringOff + hTau + vTau * .24 * slow + wind * .80 * tm;
    y = yTau + (vy - G * tau) * .24 * slow + .14 * tm;
    life = 1.9 + 1.5 * r1;
    age = tm / life;
    vNow = wind; vyNow = .14;
  } else {
    float th = max(0., t - detach);
    float e = exp(-drag * th);
    float travel = (1. - e) / drag;
    float windRise = smoothstep(0., 2.5, y0Guess(vy, t));
    hLocal = vec2(along, 0.) + ringOff + vh * travel + wind * (th - travel) * (.28 + .72 * windRise);

    float kv = drag * .40;
    float hTarget = vy * vy / (2. * G);
    // Initial speed for the same apex under drag, expanded in kv * vy / G.
    float dragRatio = kv * vy / G;
    vy *= 1. + dragRatio * (1./3. + dragRatio * (1./36. - dragRatio/270.));
    float ev = exp(-kv * t);
    y = WATER - .08 + (vy + G / kv) * (1. - ev) / kv - G * t / kv;
    float tApex = log(1. + kv * vy / G) / kv;
    float yApex = WATER - .08 + hTarget;
    float vt = G / kv;
    // Life is the whole flight: up, the hang at the top, and the long fall back to the sea.
    float fallH = yApex - WATER + .08;
    float tFall = fallH / vt + log(2.) / kv;
    tFall = min(tFall, sqrt(2. * fallH / G) * 1.35);
    life = (tApex + tFall) * 1.08;
    if (kind > 2.5) life *= 1.22;
    age = t / life;
    // Water that is back down at the surface is gone; water still in the air stays.
    if (t > tApex && y < WATER - .05) { hide(); return; }
    vNow = (vh * e + wind * (1. - e)) * SPEEDUP;
    vyNow = ((vy + vt) * ev - vt) * SPEEDUP;
  }
  if (age >= 1.) { hide(); return; }

  float liftFraction = clamp((y - WATER) / TOP, 0., 1.);
  hLocal *= mix(1., sqrt(flightScale), smoothstep(0., .35, flightTime));
  y = WATER + (y - WATER) * flightScale;
  vNow *= sqrt(flightScale);
  vyNow *= sqrt(flightScale);
  // A daughter drop follows its parent until the ligament tears. From there
  // it separates across the jet and falls a little faster than the spray.
  if (aSatellite > .5) {
    float loose = tReal - (.25 + .52 * r2);
    if (loose <= 0.) { hide(); return; }
    vec2 kick = vec2(cos(ringAng), sin(ringAng)) * (.55 + 1.15 * r1);
    hLocal += kick * loose;
    y -= .52 * loose * loose;
    if (y < WATER) { hide(); return; }
    vNow += kick;
    vyNow -= 1.04 * loose;
    kind = 1.;
  }

  float cy = cos(F.y), sy = sin(F.y);
  // Local x = along the rock, local z = landward (+) / seaward (-)
  vec3 p = O.xyz + vec3(hLocal.x * cy + hLocal.y * sy, y - WATER, -hLocal.x * sy + hLocal.y * cy);

  vec3 world = p * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH);
  if (world.z > WINDOW_SAFE_Z) {
    world.z = WINDOW_SAFE_Z;
  }
  vec4 view = viewMatrix * vec4(world, 1.);

  vec3 vel = vec3(vNow.x * cy + vNow.y * sy, vyNow, -vNow.x * sy + vNow.y * cy) * SEA_SCALE;
  vec3 vView = mat3(viewMatrix) * vel;
  vec2 dir2 = length(vView.xy) > 1e-4 ? normalize(vView.xy) : vec2(0., 1.);
  float speed = length(vel);
  float pixel = 2. * -view.z / (projectionMatrix[1][1] * 1000.);

  float size;
  float coverage = 1.;
  vec2 quad = position.xy;
  // Within kind 1: 44% thick shredding liquid filaments/ribbons, 56% crisp glistening pinpoint droplets!
  float isRibbon = step(.56, fract(r1 * 11.3 + r2 * 5.7)) * (1. - aSatellite);
  float heightNorm = liftFraction;
  float upSurge = clamp(vyNow * SEA_SCALE / 28., 0., 1.);

  // True 3D centrality: 1.0 at the heavy central heart of the rock impact, tapering smoothly
  // toward 0.0 at the outer left/right wings, wide cone edges, and high soaring crown tips!
  float centerAlong = 1. - clamp(abs(along) / max(A.w * .5, .1), 0., 1.);
  float centerAngle = 1. - offAxis;
  float centerHeight = 1. - smoothstep(.32, .96, heightNorm);
  float coreFactor = clamp(
    pow(centerAlong * .52 + centerAngle * .48, 1.35) * (.32 + .68 * centerHeight) * (1. - .14 * age)
    + (kind > 2.5 ? .34 * centerAlong * (1. - .45 * age) : 0.),
    0., 1.
  );

  if (kind < .5) {
    // Larger, thicker, heavier solid breaking water core tapering smoothly to fine spray at outer edges!
    float bloom = (.70 + 1.0 * pow(age, .60)) * mix(1.15, .55, smoothstep(.05, .80, heightNorm));
    float edgeTaper = mix(.50, 1.20, coreFactor);
    size = SEA_SCALE * (.38 + .50 * r3) * (.88 + .42 * F.x) * bloom * edgeTaper * sqrt(flightScale);
    if (size < 1.6 * pixel) { coverage = size / (1.6 * pixel); size = 1.6 * pixel; }
    float downSurge = clamp(-vyNow * SEA_SCALE / 22., 0., 1.);
    float stretch = 1. + clamp(speed * .016 / max(size, .05), 0., 2.6) * (.45 + .55 * max(upSurge, downSurge));
    quad = mat2(dir2.y, -dir2.x, dir2.x, dir2.y) * vec2(quad.x * mix(.90, .74, upSurge), quad.y * stretch);
  } else if (kind < 1.5) {
    // Bold whipping liquid ribbons near the core, tapering to delicate fine droplets at the outer rim.
    float rimScale = mix(.64, 1.14, coreFactor) * mix(1.15, .55, smoothstep(.10, .85, heightNorm));
    float ribbonSize = 1.45 * SEA_SCALE * (.090 + .138 * r3) * (.85 + .35 * F.x) * (.70 + .78 * age) * rimScale;
    float dropSize = 2.1 * SEA_SCALE * (.018 + .046 * r3 * r3) * (.85 + .35 * F.x) * mix(.75, 1.12, coreFactor);
    size = mix(dropSize, ribbonSize, isRibbon);
    if (size < 1.35 * pixel) { coverage = size / (1.35 * pixel); size = 1.35 * pixel; }
    float maxLen = mix(3.4, 4.8, isRibbon);
    float len = 1. + clamp(speed * .015 / max(size, .025), 0., maxLen);
    float widthScale = mix(.80, .64, isRibbon);
    quad = mat2(dir2.y, -dir2.x, dir2.x, dir2.y) * vec2(quad.x * widthScale, quad.y * len);
    coverage /= pow(len, .18);
  } else if (kind < 2.5) {
    // Delicate atomized spray haze hugging the core (zero whiteout).
    size = SEA_SCALE * (.48 + .74 * r3) * (.85 + .28 * F.x) * (.62 + 1.15 * pow(age, .75));
    float rot = r1 * 6.283 + tReal * (r2 - .5) * .42;
    quad = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * quad;
  } else {
    // Thicker rock-collision impact boil densest right at the central boulders, feathering outward!
    size = .85 * SEA_SCALE * (.44 + .52 * r3) * (.88 + .40 * F.x) * (.70 + 1.18 * pow(age, .52)) * mix(.64, 1.16, centerAlong);
    float rot = r2 * 6.283 + tReal * (r1 - .5) * 1.1;
    quad = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * quad;
  }

  view.xy += quad * size;
  gl_Position = projectionMatrix * view;

  // Keep the body-density and self-shadow coordinates attached to the
  // expanding volume; wide jets must retain their dense inner water.
  vBurst = ((p - O.xyz) + transpose(mat3(viewMatrix)) * vec3(quad * size, 0.) / SEA_SCALE) / flightScale;
  vWorldPos = world + transpose(mat3(viewMatrix)) * vec3(quad * size, 0.);
  vExpand = 1. + .52 * pow(tReal, .85);
  vBurstSeed = F.z * 17.3;

  float underwater = smoothstep(WATER - .10, WATER + .34, y);
  // Soft perspective fade if a viewer walks right up against the glass so close quads stay graceful.
  float nearGlassFade = smoothstep(2.2, 7.8, -view.z);
  // Instant visceral collision snap (0.018s fade-in) so the rock hit feels explosive!
  float fadeIn = smoothstep(0., kind > 1.5 && kind < 2.5 ? .32 : .018, kind > 1.5 && kind < 2.5 ? age * life : tReal);
  float fadeOut = kind > 1.5 && kind < 2.5 ? 1. : (1. - smoothstep(.90, 1., age));
  vAlpha = underwater * nearGlassFade * fadeIn * fadeOut * coverage * clamp(F.x * 1.08, .45, 1.18);
  vUv = position.xy + .5;
  vKind = kind;
  vAge = age;
  vSeed = r3 + r1 * 7.;
  vLift = heightNorm;
  vCore = coreFactor;
  vSpeed = speed;
  vSpark = isRibbon;
  vRiseVel = upSurge;
  vGlassHit = 0.;
}
`;

const sprayFragment = `
uniform sampler2D field;
uniform sampler2D foam;
uniform sampler2D foamCells;
uniform vec3 moon;
varying vec2 vUv;
varying float vAlpha, vKind, vAge, vSeed, vLift, vSpeed, vCore, vExpand, vBurstSeed, vSpark, vRiseVel, vGlassHit;
varying vec3 vBurst, vWorldPos;

// Tidewater physical optical helpers: Henyey-Greenstein forward scattering, dielectric Fresnel & GGX
float sprayPhaseHG(float cosT, float g) {
  float g2 = g * g;
  return ((1. - g2) / 12.5663706) / pow(max(1. + g2 - cosT * 2. * g, 1e-4), 1.5);
}
float sprayFresnel(float cosI) {
  float c = clamp(cosI, 0., 1.);
  return .02 + .98 * pow(1. - c, 5.);
}
float sprayGGX(float ndh, float a2) {
  float d = ndh * ndh * (a2 - 1.) + 1.;
  return a2 / (3.1415926 * d * d + 1e-5);
}

void main() {
  if (vAlpha < .004) discard;
  vec2 c = vUv - .5;
  float r = length(c) * 2.;
  if (r > 1.) discard;

  vec3 col;
  float a;

  // View vector & Tidewater forward-scattering angle against the moon behind the bay!
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(moon);
  vec3 H = normalize(L + V);
  // Moonlight shining from behind the plume toward the camera drives dramatic translucent silver-cyan backlighting!
  float forwardScatter = clamp(sprayPhaseHG(dot(-V, L), .64) * 1.45, 0., 2.2);

  // Per-pixel 3D radial centrality from the burst's central impact axis (scaled for the thicker, larger 3D volume):
  float radialDist = length(vBurst.xz) / (2.85 + 2.65 * vLift);
  float axialCore = 1.0 - smoothstep(.18, 1.24, radialDist);
  float trueCore = clamp(vCore * .60 + axialCore * .40 * (1. - .12 * vAge), 0., 1.);

  if (vKind < .5 || vKind > 2.5) {
    // Tidewater-inspired physically shaded 3D breaking water volume:
    //  - Voronoi cellular foam webbing (foamCells) keeps razor-crisp frothy lace & open holes
    //  - Beer-Lambert optical absorption deepens the shadowed liquid heart into rich ocean-teal
    //  - Henyey-Greenstein moonlit backlighting sets the thinner rims & soaring crest ablaze in silver-cyan!
    bool isBoil = vKind > 2.5;
    vec3 q = vBurst / vExpand;
    float yStretch = isBoil ? 1.02 : mix(.94, .48, vRiseVel);
    vec2 qa = vec2(q.x + q.z * .55, q.y * yStretch) * (isBoil ? .74 : .62) + vec2(vBurstSeed, vBurstSeed * 1.37);

    // Sample the broad folds in burst space, shared by adjacent particles.
    // Their shaded pockets stay coherent while the little bubble skins tear.
    vec2 foldUV = vec2(q.x * .18 + .11*q.z, q.y * .11 - .07*q.z) + vBurstSeed;
    vec4 folds = texture2D(field, foldUV + vec2(.05*vAge, -.09*vAge));
    qa += .38 * (folds.rg - .5);
    float macroLace = texture2D(field, qa).a;
    float turb = folds.b;
    vec2 cellUV = mat2(.8,.6,-.6,.8) * qa;
    float fineLace = texture2D(field, cellUV * 1.35 + vec2(.19, .61)).a;
    float jetRibs = texture2D(field, vec2(qa.x * 1.65, qa.y * .46 - vAge * .32)).a;
    vec3  cellTex   = texture2D(foamCells, qa * 2.10 + vec2(vSeed * .11, -vAge * .42)).rgb;
    float microDrop = texture2D(foam, qa * 6.80 + vec2(vSeed * .13, -vAge * .55)).r;

    // Tidewater cellular foam webbing preserves crisp lacy breakup inside even thick breaking walls!
    float cellLace  = cellTex.r * mix(.45, 1.0, cellTex.g);
    float jetDetail = mix(fineLace * .62 + cellLace * .48, jetRibs * .68 + cellLace * .42, isBoil ? .15 : vRiseVel * .55);
    float n = macroLace * .22 + turb * .16 + jetDetail * .38 + microDrop * .26;

    // 3D volumetric plume normal: combines macro 3D column curvature + micro cellular billow bump gradient!
    float bumpY = (folds.g - .5) * 1.20;
    float bumpX = (folds.r - .5) * 1.20;
    vec3 macroN = normalize(vec3(vBurst.x * .38 + c.x * 1.1, .35 + vLift * .65 + c.y * 1.2, vBurst.z * .38 + .45));
    vec3 N = normalize(macroN + vec3(bumpX, bumpY, 0.));

    // Directional wrap moonlight + sky hemisphere + volumetric self-shadowing across the thick 3D body
    float ndl = clamp(dot(N, L) * .65 + .35, 0., 1.);
    float skyUp = clamp(N.y * .55 + .45, 0., 1.);
    float relief = clamp(.44 + bumpY * 1.15 + (vUv.y - .46) * .55, 0., 1.);

    // Organic domain-warped boundary (never circular balls!), heavier solid core tapering into lacy rim.
    float coreSolid = smoothstep(.20, .70, trueCore * (1. - vAge * .22));
    float warpAmt = mix(.56, .28, coreSolid);
    float rWarp = clamp(r + (turb - .50) * warpAmt + (cellTex.r - .48) * .28 + (microDrop - .48) * .16, 0., 1.25);
    float soft = exp(-mix(3.8, 2.2, coreSolid) * rWarp * rWarp) * (1. - smoothstep(.58, .95, rWarp));

    // Radial thickness gradient: heavy solid liquid heart -> wispy translucent Voronoi-laced outer rim!
    float tear = (isBoil ? .04 : .05) + .12 * pow(vAge, .92) + .42 * (1. - trueCore);
    float clot = smoothstep(tear, tear + .17, n);
    float fineEdge = smoothstep(.22, .72, cellLace * .55 + microDrop * .45);
    clot *= mix(fineEdge, 1.0, coreSolid);

    float density = isBoil
      ? mix(.30, .98, pow(trueCore, 1.0))
      : mix(.40, 1., pow(trueCore, .85)) * mix(1.10, .65, smoothstep(.15, .90, vLift)) * (1. - .38 * vGlassHit);
    a = soft * clot * density;

    // --- TIDEWATER OPTICAL WATER SHADING (Beer-Lambert absorption + HG moonlight backlighting + GGX glints!) ---
    float opticalDepth = trueCore * (1. - .45 * vLift) * (1. - .35 * vAge) * 2.2;
    vec3 beerTint = exp(-vec3(.44, .14, .08) * opticalDepth);
    vec3 deepLiquid   = vec3(.020, .18, .38) * (.55 + .45 * skyUp);
    vec3 scatteredMid = vec3(.16, .72, 1.00) * beerTint * (.58 + .55 * ndl + .26 * skyUp);
    vec3 moonCrest    = vec3(.94, 1.06, 1.15) * (.70 + .42 * ndl + .18 * relief);

    // Sculpted 3D light blend: dramatic dark marine crevices & belly shadows against bright moonlit ridges!
    float litFactor = clamp(ndl * .42 + skyUp * .26 + relief * .34 + vLift * .18 - (1. - clot) * .18, 0., 1.);
    col = mix(deepLiquid, scatteredMid, smoothstep(.08, .54, litFactor));
    col = mix(col, moonCrest, smoothstep(.46, .92, litFactor * (.65 + .35 * trueCore)));

    // Henyey-Greenstein translucent moonlight backlighting blazing through thin edges & soaring wave crown!
    float thinRim = (1. - coreSolid * .72) * (.35 + .65 * vLift) * smoothstep(.18, .85, clot);
    vec3 backLightCol = mix(vec3(.24, .82, 1.16), vec3(.88, 1.04, 1.22), smoothstep(.30, .90, vLift)) * beerTint;
    col += backLightCol * forwardScatter * thinRim * .46;

    // Crisp GGX + Fresnel micro-droplet moonlight glints dancing on aerated crest facets!
    float ndh = max(dot(N, H), 0.);
    float spec = sprayGGX(ndh, .045) * sprayFresnel(max(dot(V, H), 0.)) * .06;
    float microSparkle = pow(cellTex.b * .55 + microDrop * .45, 2.4) * smoothstep(.38, .88, clot);
    float impactFlash = (1. - smoothstep(.0, .26, vAge)) * .22;
    col += vec3(.52, .74, .96) * spec * (.35 + .65 * vLift);
    col += vec3(.38, .48, .58) * (microSparkle * (.45 + .55 * vLift) * (.6 + .5 * forwardScatter) + impactFlash * trueCore);

    // Bioluminescent turquoise surge glow right at the turbulent rock-collision base boil
    if (isBoil) col = mix(col, vec3(.66, .87, .93), .50 * (1. - vAge) * (.4 + .6 * trueCore));
    float exposed = smoothstep(.26,.70, folds.b + .16*dot(N,L) + .12*vLift);
    col = mix(col * vec3(.42,.55,.60), col * vec3(1.08,1.02,.98),
              mix(exposed, 1., .36*(1.-trueCore)));
    // Colour carries the density: the packed heart of the burst is opaque
    // white water; toward the flanks and the top it thins to translucent
    // cyan, and the outermost wisps to dark sea teal.
    float packed = smoothstep(.30, .85, trueCore) * (1. - .45 * smoothstep(.30, .95, vLift));
    float thinOut = (1. - smoothstep(.10, .55, trueCore)) * (.5 + .5 * vLift);
    vec3 whiteCore = vec3(.88, .98, 1.06) * (.72 + .30 * ndl + .12 * relief);
    vec3 thinTeal = vec3(.025, .30, .48) * (.70 + .45 * ndl) + backLightCol * forwardScatter * .18;
    col = mix(col, thinTeal, thinOut * .75);
    col = mix(col, whiteCore, packed * (.55 + .45 * clot));
    a *= mix(.55, 1., smoothstep(.15, .75, trueCore));
  } else if (vKind < 1.5) {
    // Ballistic layer: Tidewater backlit liquid ribbons (vSpark > .5) & GGX moon-glinting pinpoint droplets!
    if (vSpark > .5) {
      vec3 q = vBurst / vExpand;
      vec2 qa = vec2(q.x + q.z * .5, q.y * .72) * 2.2 + vec2(vSeed, vBurstSeed);
      float foamTex = texture2D(foam, qa).r * .52 + texture2D(foamCells, qa * 1.35).r * .48;
      float rWarp = clamp(r + (foamTex - .48) * .42, 0., 1.2);
      float body = exp(-4.2 * rWarp * rWarp) * (1. - smoothstep(.60, .94, rWarp));
      float clot = smoothstep(.18 + .10 * vAge + .18 * (1. - trueCore), .42 + .10 * vAge + .18 * (1. - trueCore), foamTex);
      a = body * clot * mix(.50, 1., pow(trueCore, .9));
      vec3 ribCol = mix(vec3(.16, .72, 1.06), vec3(.96, 1.12, 1.26), clamp(trueCore * .48 + foamTex * .30 + vLift * .28, 0., 1.));
      col = ribCol * (.88 + .26 * forwardScatter);
    } else {
      // Pinpoint glistening water droplet catching crisp moonlit GGX forward-scattered highlight!
      float core = exp(-8.2 * r * r);
      float glint = exp(-24. * length(c - vec2(-.08, .10)));
      a = (core * .88 + glint * .86) * (1. - smoothstep(.78, 1., r)) * mix(.55, 1., pow(trueCore, .9));
      col = mix(vec3(.24, .84, 1.20), vec3(1.14, 1.28, 1.44), clamp(trueCore * .44 + glint * .66 + vLift * .24, 0., 1.)) * (.90 + .22 * forwardScatter);
    }
  } else {
    // Feather-soft backlit moonlit sea-spray haze hugging the core, fading completely at the rim.
    vec2 q = vUv * 1.35 + vec2(vSeed, vSeed * 1.43);
    float n1 = texture2D(field, q + vec2(vAge * .16, -vAge * .11)).b;
    float n2 = texture2D(foamCells, q * 1.8 - vec2(vAge * .20, vAge * .08) + n1 * .28).r;
    float wisp = n1 * .55 + n2 * .45;
    float rWarp = clamp(r + (n1 - .5) * .45, 0., 1.2);
    float erode = smoothstep(.38 + .38 * vAge, .76 + .32 * vAge, wisp);
    float topLit = 1. - smoothstep(.15, .85, vUv.y);
    a = exp(-3.8 * rWarp * rWarp) * (1. - smoothstep(.64, .95, rWarp)) * erode * (1. - smoothstep(.46, 1., vAge)) * mix(.015, .062, trueCore);
    col = mix(vec3(.10, .46, .76), vec3(.56, .92, 1.16), topLit * .55 + wisp * .45) * (.70 + .35 * vLift + .25 * forwardScatter);
  }

  gl_FragColor = vec4(col, clamp(a * vAlpha, 0., .96));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function buildRockSurge(scene: THREE.Scene, ocean: OceanHandle["resources"], mobile: boolean) {
  let seed = 20261202;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // --- photorealistic PBR basalt reefs ----------------------------------------------------
  const loader = new THREE.TextureLoader().setCrossOrigin("anonymous");
  const loadTex = (path: string, srgb: boolean) => {
    const t = loader.load(cdn(path));
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const foamCells = tidewaterFoamCells();
  const scans = ["spire","ledge"].map(name => {
    const root = "/3d/wave-zone/" + name;
    return [loadTex(root + "-color.webp", true), loadTex(root + "-normal.webp", false), loadTex(root + "-arm.webp", false)] as const;
  });
  const reefs = scans.map((maps, i) => createReefRockMaterial(...maps, ocean.shoreFoam, i === 0));

  const coastFrame = new THREE.Group();
  coastFrame.position.set(0, -seaDrop, -seaPush);
  coastFrame.scale.setScalar(seaScale);
  scene.add(coastFrame);

  const sheets = reefs.map(() => [impactSheet(foamCells, mobile, 0), impactSheet(foamCells, mobile, 1)]);
  coastFrame.add(...sheets.flat().map(sheet => sheet.mesh));
  const swells = reefs.map(() => reefSwell(foamCells, ocean.moonDirection, mobile));
  coastFrame.add(...swells.map(swell => swell.mesh));
  // The simulated slam (Blender FLIP, pre-rendered from the lounge). While its
  // atlas loads, or if it fails, the GPU spray below stands in.
  const flipbooks = reefs.map(() => reefFlipbook(mobile, ocean.moonDirection));
  flipbooks.forEach((book, i) => { book.uniforms.flip.value = i; coastFrame.add(book.mesh); });
  // One render serves both reefs: the right one is mirrored, leans, stands
  // broader and plays a little slower, so the two never read as twins.
  flipbooks[1].vary({ lean: .30, zoomX: .84, shiftX: .05, rate: .9 });

  // The slams stand at half their rendered height: a smaller card (SLAM_SCALE)
  // squashed further (setSize's height), so they do not look flattened.
  const SLAM_SCALE = .72;
  const leftAt = new THREE.Vector2(-14, shoreZ(-14) - 8);
  const rightAt = new THREE.Vector2(1.2, shoreZ(1.2) - 11);
  // Each flipbook stands on its reef and turns to face the viewer.
  [leftAt, rightAt].forEach((at, i) => {
    const scale = (i === 0 ? 1 : .86) * SLAM_SCALE;
    flipbooks[i].anchorAt(at.x, WATER_Y + FLIPBOOK.centreUp * scale, at.y);
  });
  [leftAt,rightAt].forEach((at,i) => {
    const reefShape = reefGeometry(i === 0);
    // The front slam card must stand clear of the whole rock: its widest reach
    // from the centre, across the water.
    const p = reefShape.attributes.position;
    let reach = 0;
    for (let v = 0; v < p.count; v++) reach = Math.max(reach, Math.hypot(p.getX(v), p.getZ(v)));
    // The right reef stands nearer the lounge: its slam a little lower.
    flipbooks[i].setSize(FLIPBOOK.size * (i === 0 ? 1 : .86) * SLAM_SCALE, reach + .3, i === 0 ? .70 : .59);
    const mesh = new THREE.Mesh(reefShape, reefs[i].material);
    mesh.position.set(at.x, WATER_Y, at.y);
    mesh.rotation.y = i === 0 ? .32 : -.24;
    mesh.castShadow = mesh.receiveShadow = true;
    coastFrame.add(mesh);
  });

  // --- spray ------------------------------------------------------------------------------
  // Parent ribbons and the droplets they shed share a single instanced draw.
  const perSlot = mobile ? 2400 : 6000;
  const parents = perSlot * SLOTS;
  const count = parents + parents / 4;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  const slot = new Float32Array(count);
  const satellite = new Uint8Array(count);
  const rand = new Float32Array(count * 4);
  const rand2 = new Float32Array(count * 4);
  for (let i = 0; i < parents; i++) {
    slot[i] = Math.floor(i / perSlot);
    for (let k = 0; k < 4; k++) { rand[i * 4 + k] = random(); rand2[i * 4 + k] = random(); }
  }
  for (let i = parents; i < count; i++) {
    const parent = (i - parents) * 4;
    satellite[i] = 1;
    slot[i] = slot[parent];
    rand.copyWithin(4 * i, 4 * parent, 4 * parent + 4);
    rand2.copyWithin(4 * i, 4 * parent, 4 * parent + 4);
  }
  geometry.setAttribute("aSlot", new THREE.InstancedBufferAttribute(slot, 1));
  geometry.setAttribute("aSatellite", new THREE.InstancedBufferAttribute(satellite, 1));
  geometry.setAttribute("aRand", new THREE.InstancedBufferAttribute(rand, 4));
  geometry.setAttribute("aRand2", new THREE.InstancedBufferAttribute(rand2, 4));
  geometry.instanceCount = count;

  const vec4s = () => Array.from({ length: SLOTS }, () => new THREE.Vector4());
  const uniforms = {
    clock: { value: 0 },
    field: { value: ocean.field },
    foam: { value: ocean.shoreFoam },
    foamCells: { value: foamCells },
    moon: { value: ocean.moonDirection },
    slotOrigin: { value: vec4s() },
    slotFrame: { value: vec4s() },
    slotA: { value: vec4s() },
    slotB: { value: vec4s() },
    slotC: { value: vec4s() },
    slotD: { value: vec4s() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: sprayVertex,
    fragmentShader: sprayFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const spray = new THREE.Mesh(geometry, material);
  spray.frustumCulled = false;
  spray.renderOrder = -4;
  scene.add(spray);

  // Dynamic bioluminescent cyan-white flash illuminating the wet textured basalt & lounge floor on impact.
  const leftLight = new THREE.PointLight(0xb2e8fa, 0, 44, 1.48);
  leftLight.position.copy(coastFrame.localToWorld(new THREE.Vector3(leftAt.x - 2.0, WATER_Y + 2.8, leftAt.y + 2.8)));
  const rightLight = new THREE.PointLight(0xb2e8fa, 0, 38, 1.48);
  rightLight.position.copy(coastFrame.localToWorld(new THREE.Vector3(rightAt.x - 2.0, WATER_Y + 2.8, rightAt.y + 2.8)));
  scene.add(leftLight, rightLight);

  // Match the natural seaward orientation of each reef so the thick 3D spray erupts right over the rocks.
  const sides: Side[] = [
    { rock: leftAt, facing: .32, bag: [], last: -1, cycle: Number.NaN, slot: 0, energy: 0, lastImpact: -99, strength: waveSets(random, 1.02), pending: null },
    { rock: rightAt, facing: -.24, bag: [], last: -1, cycle: Number.NaN, slot: 0, energy: 0, lastImpact: -99, strength: waveSets(random, .94), pending: null },
  ];

  /** Send a swell toward the reef; it strikes SWELL_APPROACH seconds later. */
  function launch(sideIndex: number, now: number, forced?: number, pattern?: number) {
    const side = sides[sideIndex];
    const strength = forced ?? side.strength();
    const yaw = side.facing + (random() - .5) * .22;
    const x = side.rock.x + Math.sin(yaw) * -IMPACT_FACE_OFFSET + (random() - .5) * .55;
    const z = side.rock.y - Math.cos(yaw) * IMPACT_FACE_OFFSET;
    side.pending = { at: now + SWELL_APPROACH, strength, yaw, x, z, pattern };
    const swell = swells[sideIndex];
    swell.mesh.position.set(x, WATER_Y, z);
    swell.mesh.rotation.y = yaw;
    swell.uniforms.seed.value = random() * 19;
    swell.uniforms.strength.value = strength;
    swell.uniforms.age.value = 0;
  }

  const bookStart = [-99, -99];
  let sprayLive = false;

  function fire(sideIndex: number, now: number) {
    const side = sides[sideIndex];
    const hit = side.pending!;
    side.pending = null;
    if (hit.pattern !== undefined) side.bag.push(hit.pattern);
    if (!side.bag.length) side.bag = shuffled(random, side.last);
    const index = side.bag.pop()!;
    side.last = index;
    const pattern = PATTERNS[index];
    const s = sideIndex * SLOTS_PER_SIDE + side.slot;
    side.slot = (side.slot + 1) % SLOTS_PER_SIDE;
    const { strength, yaw, x: fx, z: fz } = hit;
    const simulated = flipbooks[sideIndex].ready;
    uniforms.slotOrigin.value[s].set(fx, WATER_Y, fz, now);
    // With the simulation playing, the GPU spray stays off for this hit.
    uniforms.slotFrame.value[s].set(strength, yaw, random(), simulated ? 0 : 1);
    if (!simulated) sprayLive = true;
    uniforms.slotA.value[s].fromArray(pattern.a);
    uniforms.slotB.value[s].fromArray(pattern.b);
    uniforms.slotC.value[s].fromArray(pattern.c);
    uniforms.slotD.value[s].fromArray(pattern.d);
    side.energy = Math.max(side.energy, strength);
    side.lastImpact = now;
    for (const sheet of sheets[sideIndex]) {
      sheet.mesh.position.set(fx, WATER_Y, fz);
      sheet.mesh.rotation.y = yaw;
      sheet.uniforms.seed.value = uniforms.slotFrame.value[s].z * 19. + sheet.uniforms.layer.value * 7.;
      sheet.uniforms.strength.value = strength * pattern.a[0];
    }
    ocean.reefImpacts[sideIndex].set(fx, fz, now, strength);
  }

  return {
    patterns: PATTERNS.map(p => p.name),
    /** Debug/testing: force the next burst on a side with a given pattern. */
    fireNow(sideIndex: number, pattern?: number, strength?: number) {
      launch(sideIndex, uniforms.clock.value, strength, pattern);
    },
    update(elapsed: number, dt: number) {
      uniforms.clock.value = elapsed;
      for (let i = 0; i < sides.length; i++) {
        const side = sides[i];
        const phase = wavePhase(side.rock.x - IMPACT_FACE_OFFSET * Math.sin(side.facing), side.rock.y - IMPACT_FACE_OFFSET * Math.cos(side.facing), elapsed);
        const cycle = Math.floor(phase / (Math.PI * 2));
        const manual = import.meta.env.DEV && (window as unknown as { __waveZoneManual?: boolean }).__waveZoneManual;
        // Let a simulated slam finish falling before this reef takes the next swell.
        const busy = flipbooks[i].ready && elapsed < bookStart[i] + flipbooks[i].life - 1.2;
        if (cycle > side.cycle && !side.pending && !manual && !busy) launch(i, elapsed);
        side.cycle = cycle;
        const lead = FLIPBOOK.contact / FLIPBOOK.fps;
        if (side.pending && flipbooks[i].ready && bookStart[i] < side.pending.at - lead - .01 && elapsed >= side.pending.at - lead) {
          bookStart[i] = side.pending.at - lead;
          flipbooks[i].uniforms.strength.value = side.pending.strength;
          flipbooks[i].start();
        }
        if (side.pending && elapsed >= side.pending.at) fire(i, side.pending.at);
        const swell = swells[i];
        swell.uniforms.age.value += dt;
        swell.mesh.visible = swell.uniforms.age.value < SWELL_APPROACH + 1.4;
        side.energy = Math.max(0, side.energy - dt * .40);
        const rock = reefs[i].uniforms;
        rock.uClock.value = elapsed;
        rock.uAge.value = elapsed - side.lastImpact;
        rock.uImpact.value = side.energy;
        const book = flipbooks[i];
        book.uniforms.age.value = elapsed - bookStart[i];
        // The video keeps its own clock; the card shows while it plays.
        book.mesh.visible = book.update();
        for (const sheet of sheets[i]) {
          sheet.uniforms.age.value = rock.uAge.value;
          sheet.mesh.visible = !book.ready && rock.uAge.value < SHEET_LIFE;
        }
      }
      // Once the simulated slams are loaded the GPU spray is only a fallback:
      // skip its 75k-instance draw entirely (after any hit it is still showing).
      spray.visible = !flipbooks.every(book => book.ready) || elapsed - Math.max(sides[0].lastImpact, sides[1].lastImpact) < 12 && sprayLive;
      leftLight.intensity = 19 + Math.pow(sides[0].energy, 1.3) * 28;
      rightLight.intensity = 19 + Math.pow(sides[1].energy, 1.3) * 22;
    },
    dispose() {
      scene.remove(spray, coastFrame, leftLight, rightLight);
      geometry.dispose();
      quad.dispose();
      material.dispose();
      reefs.forEach(reef => reef.material.dispose());
      sheets.flat().forEach(sheet => sheet.mesh.material.dispose());
      swells.forEach(swell => swell.mesh.material.dispose());
      flipbooks.forEach(book => book.dispose());
      scans.forEach(maps => maps.forEach(map => map.dispose()));
      foamCells.dispose();
      coastFrame.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    },
  };
}
