import * as THREE from "three";
import { cdn } from "../../staticCdn";
import type { OceanHandle } from "./ocean";
import { seaDrop, seaPush, seaScale, windowFace } from "./roomDimensions";

/**
 * Photorealistic wet coastal basalt reefs battered by heavy, high-volume breaking waves:
 *  - Reefs: stratified craggy basalt geometry with seamless triplanar PBR rock photography
 *    (rocky_terrain_02 diff/normal/ARM), tidal wetness gloss, clinging sea-foam waterline,
 *    and dynamic splash-drenched sheen that flashes wet whenever a wave slams the rock.
 *  - Surface Shock Collar: horizontal churning whitewater shock-ring exploding across the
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
// Grand, heavy peak height (~20.5 m above lounge floor -> ~35.4 m total rise) with thick 3D width & depth.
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
  firedInitial: boolean;
  strength: () => number;
};

function waveSets(random: () => number, scale: number) {
  let untilSet = 1, inSet = 0;
  return () => {
    if (inSet > 0) { inSet--; return scale * (.98 + random() * .16); }
    if (--untilSet <= 0) { inSet = 1 + Math.floor(random() * 2); untilSet = 3 + Math.floor(random() * 3); return scale * (1.02 + random() * .14); }
    return scale * (.72 + random() * .22);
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

/**
 * Craggy, stratified coastal volcanic/basalt rock geometry with cleaved ledges, horizontal bedding
 * seams, sharp fractures, and a naturally broad seated base.
 */
function rockGeometry(random: () => number, radius: number, stretch: THREE.Vector3) {
  const geometry = new THREE.IcosahedronGeometry(radius, 4);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const phase = [random() * 12, random() * 12, random() * 12];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    // Broad cleaved rock faces (Voronoi-like angular planes from abs-sin ridges)
    const cleaveA = Math.abs(Math.sin(v.x * 2.6 + v.z * 1.9 + phase[0]));
    const cleaveB = Math.abs(Math.sin(v.y * 3.1 - v.x * 2.2 + phase[1]));
    const cleaveC = Math.abs(Math.sin(v.z * 2.9 + v.y * 1.7 + phase[2]));
    const macro = (cleaveA * .44 + cleaveB * .32 + cleaveC * .24) * .28;
    // Coastal geological strata (subtle horizontal stepped shelves carved by waves)
    const strata = Math.sin(v.y * 11.5 + cleaveA * 2.2 + phase[0]) * .042;
    // Sharp fracture ridges & weathered stone crags
    const crags = Math.abs(Math.sin(v.x * 8.4 + v.z * 6.8 + phase[1])) * .075
                + Math.sin(v.x * 18. + phase[2]) * Math.sin(v.y * 16. + phase[0]) * Math.sin(v.z * 17.) * .028;
    // Broad flared base gripping the seafloor; craggy tapered upper ledges
    const baseFlare = v.y < 0 ? 1.12 - v.y * .18 : 1.0 - v.y * .08;
    const r = radius * (.76 + macro + strata + crags) * baseFlare;
    const yMul = v.y < 0 ? stretch.y * .78 : stretch.y;
    pos.setXYZ(i, v.x * r * stretch.x, v.y * r * yMul, v.z * r * stretch.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Photorealistic wet coastal basalt reef material using triplanar-mapped PBR rock photography
 * (rocky_terrain_02 diff/normal/ARM), tidal wetness sheen, clinging shoreline whitewater foam,
 * and dynamic wave-impact splash highlight.
 */
function createReefRockMaterial(
  rockDiff: THREE.Texture,
  rockNor: THREE.Texture,
  rockArm: THREE.Texture,
  shoreFoam: THREE.Texture,
) {
  const uniforms = {
    uClock: { value: 0 },
    uImpact: { value: 0 },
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
      uniform float uClock, uImpact;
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
         vec3 pMacro = vRockWorldPos * .13;
         vec3 pDetail = vRockWorldPos * .42 + vec3(.37, .19, .53);
         vec3 albedoMacro = rockTriDiff(pMacro, triW);
         vec3 albedoFine  = rockTriDiff(pDetail, triW);
         vec3 armSample   = rockTriArm(pDetail, triW);
         float stoneAO    = mix(.55, 1.0, armSample.r);

         // Authentic dark coastal basalt / weathered granite mineral tone (cool silver-charcoal highlights + deep crevices)
         vec3 stoneCol = mix(albedoMacro, albedoFine, .48) * vec3(.62, .68, .76) * stoneAO;
         // Subtle moss/mineral weathering on drier upward-facing ledges
         float dryTop = smoothstep(.65, 1.45, vRockCoastY - (${WATER_Y.toFixed(2)})) * smoothstep(.45, .88, rN.y);
         stoneCol = mix(stoneCol, stoneCol * vec3(1.12, 1.15, 1.10), dryTop * .45);

         // Height above waterline in coast units: tidal zone + wave-splash drenched height
         float hAbove = vRockCoastY - (${WATER_Y.toFixed(2)});
         float tideWave = .14 * sin(vRockWorldPos.x * .38 + uClock * 1.4) + .08 * cos(vRockWorldPos.z * .52 - uClock * 1.1);
         float wetReach = .95 + uImpact * .85 + tideWave;
         float wetness = 1.0 - smoothstep(wetReach - .45, wetReach + .35, hAbove);

         // Wet coastal stone darkens noticeably in diffuse albedo (classic PBR water film absorption)
         stoneCol *= mix(1.0, .46, wetness);

         // Clinging real sea-foam lace around the waterline & streaming down seaward crevices on impact!
         float foamTexA = texture2D(uFoam, vRockWorldPos.xz * .26 + vec2(uClock * .02, -uClock * .03)).r;
         float foamTexB = texture2D(uFoam, vec2(vRockWorldPos.x + vRockWorldPos.z, vRockWorldPos.y) * .35 - vec2(0., uClock * .08)).r;
         float foamLace = smoothstep(.34, .76, foamTexA * .55 + foamTexB * .45);
         float waterLineBand = (1.0 - smoothstep(-.05, .42 + uImpact * .35, hAbove + tideWave * .5)) * foamLace;
         float impactDrench = smoothstep(.20, .85, uImpact) * (1.0 - smoothstep(.15, 1.55, hAbove)) * smoothstep(.42, .80, foamTexB) * .65;
         float foamMask = clamp(waterLineBand * .82 + impactDrench, 0., .88);

         diffuseColor.rgb = mix(stoneCol, vec3(.52, .94, 1.12), foamMask);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
         vec3 rNr = normalize(vRockWorldNorm);
         vec3 triWr = pow(abs(rNr), vec3(4.5));
         triWr /= max(triWr.x + triWr.y + triWr.z, 1e-4);
         vec3 armR = rockTriArm(vRockWorldPos * .42 + vec3(.37, .19, .53), triWr);
         float hR = vRockCoastY - (${WATER_Y.toFixed(2)});
         float wetR = 1.0 - smoothstep(.50 + uImpact * .85, 1.30 + uImpact * .85, hR);
         // Dry basalt top stays rugged matte stone (~0.78); wet surf-battered stone gleams glossily (~0.16)!
         roughnessFactor = mix(clamp(armR.g * .95, .58, .92), .15, wetR);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
         vec3 rNn = normalize(vRockWorldNorm);
         vec3 triWn = pow(abs(rNn), vec3(4.5));
         triWn /= max(triWn.x + triWn.y + triWn.z, 1e-4);
         vec3 worldBump = rockTriNormal(vRockWorldPos * .42 + vec3(.37, .19, .53), triWn, rNn);
         vec3 worldMacro = rockTriNormal(vRockWorldPos * .13, triWn, rNn);
         vec3 blendedWorldN = normalize(mix(rNn, normalize(worldBump * .65 + worldMacro * .35), .82));
         normal = normalize((viewMatrix * vec4(blendedWorldN, 0.0)).xyz);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
         // Subtle bioluminescent ocean bounce on wet lower ledges + impact flash shimmer
         float hE = vRockCoastY - (${WATER_Y.toFixed(2)});
         float lowerGlow = 1.0 - smoothstep(-.1, 1.05 + uImpact * .6, hE);
         float foamE = texture2D(uFoam, vRockWorldPos.xz * .30 + vec2(uClock * .02, -uClock * .03)).r;
         totalEmissiveRadiance += vec3(.03, .20, .30) * lowerGlow * (.45 + .85 * uImpact);
         totalEmissiveRadiance += vec3(.14, .58, .78) * (1.0 - smoothstep(-.05, .36 + uImpact * .28, hE)) * smoothstep(.42, .80, foamE) * (.55 + 1.1 * uImpact);`,
      );
  };
  return { material, uniforms };
}

function buildReef(group: THREE.Group, random: () => number, at: THREE.Vector2, facing: number, scale: number, material: THREE.Material) {
  const reef = new THREE.Group();
  reef.position.set(at.x, WATER_Y, at.y);
  reef.rotation.y = facing;
  // Natural clustered volcanic basalt outcrop: towering central crag + jagged flanking ledges + half-submerged sea teeth.
  const pieces: [number, number, number, number, number, number, number][] = [
    // x, y, z, radius, sx, sy, sz (reef local, -z faces the sea)
    [0, .32, .05, 1.32, 1.38, 1.02, 1.02],
    [-1.48, .10, .42, 1.02, 1.15, .82, 1.02],
    [1.40, .14, .32, 1.06, 1.08, .90, 1.08],
    [.52, -.08, -1.08, .86, 1.28, .68, .86],
    [-.82, -.16, -1.24, .70, 1.08, .62, 1.02],
    [2.38, -.18, -.22, .62, 1.15, .58, 1.04],
    [-2.48, -.22, -.28, .64, 1.08, .55, 1.12],
    [.15, -.28, -1.95, .52, 1.35, .44, .75],
    [-1.65, -.26, -.92, .56, 1.12, .48, .92],
  ];
  for (const [x, y, z, r, sx, sy, sz] of pieces) {
    const mesh = new THREE.Mesh(rockGeometry(random, r * scale, new THREE.Vector3(sx, sy, sz)), material);
    mesh.position.set(x * scale, y * scale, z * scale);
    mesh.rotation.set(random() * .35, random() * Math.PI * 2, random() * .25);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    reef.add(mesh);
  }
  group.add(reef);
}

/**
 * Dynamic horizontal ocean-surface shock-collar sitting around each reef at waterline:
 * violently explodes outward into churning white-cyan whitewater when a wave slams the boulders,
 * then blooms again as the heavy spray rains back down into the sea.
 */
const shockRingVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const shockRingFragment = `
uniform float uClock, uImpactAge, uStrength;
uniform sampler2D uField, uFoam;
varying vec2 vUv;
void main() {
  if (uImpactAge < 0.0 || uImpactAge > 3.2) discard;
  vec2 p = (vUv - .5) * 2.0;
  float rawDist = length(p);
  if (rawDist > 1.0) discard;
  float ang = atan(p.y, p.x);

  float t1 = clamp(uImpactAge / 1.35, 0., 1.);
  vec2 uvFlow = p * (1.55 - .32 * t1) + vec2(cos(ang), sin(ang)) * (-uImpactAge * .28);
  float laceA = texture2D(uFoam, uvFlow * 1.85 + vec2(uClock * .04, -uClock * .05)).r;
  float laceB = texture2D(uFoam, uvFlow * 3.60 - vec2(uClock * .06, uClock * .03)).r;
  float turb  = texture2D(uField, uvFlow * 1.15 - vec2(uClock * .07, uClock * .04)).a;

  // Strongly warp radial distance so the surface surge reads as ragged, organic ocean froth — NEVER an oval disc!
  float dist = clamp(rawDist + (turb - .50) * .42 + (laceA - .48) * .28, 0., 1.2);

  float r1 = .26 + .56 * pow(t1, .52);
  float ring1 = exp(-pow((dist - r1) / (.12 + .12 * t1), 2.0)) * (1.0 - smoothstep(.38, 1.0, t1));

  float t2 = clamp((uImpactAge - .75) / 2.1, 0., 1.);
  float r2 = .32 + .48 * pow(t2, .60);
  float ring2 = smoothstep(0., .15, t2) * exp(-pow((dist - r2) / (.16 + .14 * t2), 2.0)) * (1.0 - smoothstep(.32, 1.0, t2)) * .65;

  float baseBoil = exp(-dist * dist * 5.2) * (1.0 - smoothstep(.30, 1.0, t1)) * .70;
  float tex = smoothstep(.42, .84, laceA * .52 + laceB * .32 + turb * .30);

  float edgeFade = 1.0 - smoothstep(.58, .96, dist);
  float intensity = (ring1 + ring2 + baseBoil) * tex * edgeFade * clamp(uStrength, .5, 1.2);
  if (intensity < .01) discard;

  vec3 col = mix(vec3(.12, .72, 1.02), vec3(.88, 1.04, 1.14), smoothstep(.30, .88, intensity + ring1 * .35));
  gl_FragColor = vec4(col, clamp(intensity * .62, 0., .72));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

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
attribute vec4 aRand;
attribute vec4 aRand2;
varying vec2 vUv;
varying float vAlpha, vKind, vAge, vSeed, vLift, vSpeed, vCore, vExpand, vBurstSeed, vSpark, vRiseVel, vGlassHit;
varying vec3 vBurst, vWorldPos;

const float G = 9.81 / SEA_SCALE;
const float WATER = ${WATER_Y.toFixed(2)};
const float TOP = ${TOP_RISE.toFixed(3)};
const float WINDOW_SAFE_Z = ${WINDOW_SAFE_Z.toFixed(2)};
// Explosive slam off the rock face with heavy, weighty hang-time & forceful downward crash.
const float SPEEDUP = 1.48;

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
  if (F.w < .5) { hide(); return; }

  float r0 = fract(aRand.x + F.z), r1 = fract(aRand.y + F.z * 1.7), r2 = fract(aRand.z + F.z * 2.3), r3 = aRand.w;

  // Heavy-volume 4-layer architecture for unmistakable liquid mass + crisp fine spray detail:
  //  kind 3 (~16%): violent opaque rock-collision shock boil exploding across the reef boulders
  //  kind 0 (~42%): thick, heavy, opaque surging water wall & sculpted billowing foam core
  //  kind 1 (~37%): whipping liquid filaments (44%) & thousands of sparkling flying droplets (56%)
  //  kind 2 (~5%):  delicate atomized moonlit sea-spray haze (never foggy whiteout)
  float mistCut = 1. - clamp(C.w * .22, .04, .065);
  float boilCut = .16;
  float plumeCut = boilCut + (mistCut - boilCut) * .53;
  float kind = r0 < boilCut ? 3. : (r0 < plumeCut ? 0. : (r0 < mistCut ? 1. : 2.));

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
  float pulseLift = B.y > 1.5 ? .62 + .38 * (pulse + 1.) / B.y : 1.;
  float tReal = clock - O.w - delay;
  if (tReal <= 0.) { hide(); return; }

  // Violent pressurized shock-thrust off the basalt face in the first 0.2s, then heavy gravity arc!
  float t = (tReal + .17 * (1. - exp(-tReal * 7.2))) * SPEEDUP;

  // Thick central liquid wall + 11 distinct jagged roaring water spears.
  float offAxis = pow(r1, 1.38);
  float rise = TOP * A.x * F.x * twin * pulseLift * (1. - .32 * offAxis * offAxis) * (.70 + .34 * r2);

  float fingerId = floor(fract(aRand.x * 17.3 + F.z * 3.1) * 11.);
  float fh = fract(sin(fingerId * 78.233 + F.z * 51.7) * 43758.5);
  bool inFinger = fract(aRand2.y * 7.13) < .42;
  if (inFinger && kind < .5) rise *= .80 + .26 * fh;
  else if (inFinger && kind < 2.5) rise *= .78 + .44 * fh;

  if (kind > 2.5) {
    // Explosive rock-engulfing collision collar bursting thick and bright right over the boulders.
    rise = TOP * (.18 + .28 * r2) * F.x * C.z * (1. - .22 * offAxis);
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
  if (kind > 2.5) {
    vh *= .86;
    ringOff += vec2(cos(ringAng) * 1.65, .45 + sin(ringAng) * 1.45) * (.22 + .78 * r1);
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
    float v = vy;
    for (int i = 0; i < 4; i++) {
      float f = (v - G / kv * log(1. + kv * v / G)) / kv - hTarget;
      v -= f / max(v / (G + kv * v), 1e-3);
    }
    vy = v;
    float ev = exp(-kv * t);
    y = WATER - .08 + (vy + G / kv) * (1. - ev) / kv - G * t / kv;
    float tApex = log(1. + kv * vy / G) / kv;
    float yApex = WATER - .08 + hTarget;
    float vt = G / kv;
    life = tApex + min(sqrt(2. * (yApex - WATER + .48) / G) * 1.15, (yApex - WATER + .48) / vt + 1. / kv);
    if (kind > 2.5) life *= 1.22;
    age = t / life;
    vNow = (vh * e + wind * (1. - e)) * SPEEDUP;
    vyNow = ((vy + vt) * ev - vt) * SPEEDUP;
  }
  if (age >= 1.) { hide(); return; }

  float cy = cos(F.y), sy = sin(F.y);
  // Local x = along the rock, local z = landward (+) / seaward (-)
  vec3 p = O.xyz + vec3(hLocal.x * cy - hLocal.y * sy, y - WATER, hLocal.x * sy + hLocal.y * cy);

  vec3 world = p * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH);
  if (world.z > WINDOW_SAFE_Z) {
    world.z = WINDOW_SAFE_Z;
  }
  vec4 view = viewMatrix * vec4(world, 1.);

  vec3 vel = vec3(vNow.x * cy - vNow.y * sy, vyNow, vNow.x * sy + vNow.y * cy) * SEA_SCALE;
  vec3 vView = mat3(viewMatrix) * vel;
  vec2 dir2 = length(vView.xy) > 1e-4 ? normalize(vView.xy) : vec2(0., 1.);
  float speed = length(vel);
  float pixel = 2. * -view.z / (projectionMatrix[1][1] * 1000.);

  float size;
  float coverage = 1.;
  vec2 quad = position.xy;
  // Within kind 1: 44% thick shredding liquid filaments/ribbons, 56% crisp glistening pinpoint droplets!
  float isRibbon = step(.56, fract(r1 * 11.3 + r2 * 5.7));
  float heightNorm = clamp((y - WATER) / TOP, 0., 1.);
  float upSurge = clamp(vyNow * SEA_SCALE / 28., 0., 1.);

  // True 3D centrality: 1.0 at the heavy central heart of the rock impact, tapering smoothly
  // toward 0.0 at the outer left/right wings, wide cone edges, and high soaring crown tips!
  float centerAlong = 1. - clamp(abs(along) / max(A.w * .5, .1), 0., 1.);
  float centerAngle = 1. - offAxis;
  float centerHeight = 1. - smoothstep(.32, .96, heightNorm);
  float coreFactor = clamp(
    pow(centerAlong * .52 + centerAngle * .48, 1.35) * (.32 + .68 * centerHeight) * (1. - .38 * age)
    + (kind > 2.5 ? .34 * centerAlong * (1. - .45 * age) : 0.),
    0., 1.
  );

  if (kind < .5) {
    // Larger, thicker, heavier solid breaking water core tapering smoothly to fine spray at outer edges!
    float bloom = .62 + 1.34 * pow(age, .60);
    float edgeTaper = mix(.50, 1.20, coreFactor);
    size = SEA_SCALE * (.38 + .50 * r3) * (.88 + .42 * F.x) * bloom * edgeTaper;
    if (size < 1.6 * pixel) { coverage = size / (1.6 * pixel); size = 1.6 * pixel; }
    float stretch = 1. + clamp(speed * .010 / max(size, .06), 0., 1.90) * (.45 + .55 * upSurge);
    quad = mat2(dir2.y, -dir2.x, dir2.x, dir2.y) * vec2(quad.x * mix(.90, .74, upSurge), quad.y * stretch);
  } else if (kind < 1.5) {
    // Bold whipping liquid ribbons near the core, tapering to delicate fine droplets at the outer rim.
    float rimScale = mix(.64, 1.14, coreFactor);
    float ribbonSize = SEA_SCALE * (.090 + .138 * r3) * (.85 + .35 * F.x) * (.70 + .78 * age) * rimScale;
    float dropSize = SEA_SCALE * (.018 + .046 * r3 * r3) * (.85 + .35 * F.x) * mix(.75, 1.12, coreFactor);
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
    size = SEA_SCALE * (.44 + .52 * r3) * (.88 + .40 * F.x) * (.70 + 1.18 * pow(age, .52)) * mix(.64, 1.16, centerAlong);
    float rot = r2 * 6.283 + tReal * (r1 - .5) * 1.1;
    quad = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * quad;
  }

  view.xy += quad * size;
  gl_Position = projectionMatrix * view;

  vBurst = (p - O.xyz) + transpose(mat3(viewMatrix)) * vec3(quad * size, 0.) / SEA_SCALE;
  vWorldPos = world + transpose(mat3(viewMatrix)) * vec3(quad * size, 0.);
  vExpand = 1. + .52 * pow(tReal, .85);
  vBurstSeed = F.z * 17.3;

  float underwater = smoothstep(WATER - .10, WATER + .34, y);
  // Soft perspective fade if a viewer walks right up against the glass so close quads stay graceful.
  float nearGlassFade = smoothstep(2.2, 7.8, -view.z);
  // Instant visceral collision snap (0.018s fade-in) so the rock hit feels explosive!
  float fadeIn = smoothstep(0., kind > 1.5 && kind < 2.5 ? .32 : .018, kind > 1.5 && kind < 2.5 ? age * life : tReal);
  float fadeOut = kind > 1.5 && kind < 2.5 ? 1. : (1. - smoothstep(.66, 1., age));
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
  float trueCore = clamp(vCore * .60 + axialCore * .40 * (1. - .32 * vAge), 0., 1.);

  if (vKind < .5 || vKind > 2.5) {
    // Tidewater-inspired physically shaded 3D breaking water volume:
    //  - Voronoi cellular foam webbing (foamCells) keeps razor-crisp frothy lace & open holes
    //  - Beer-Lambert optical absorption deepens the shadowed liquid heart into rich ocean-teal
    //  - Henyey-Greenstein moonlit backlighting sets the thinner rims & soaring crest ablaze in silver-cyan!
    bool isBoil = vKind > 2.5;
    vec3 q = vBurst / vExpand;
    float yStretch = isBoil ? 1.02 : mix(.94, .48, vRiseVel);
    vec2 qa = vec2(q.x + q.z * .55, q.y * yStretch) * (isBoil ? .74 : .62) + vec2(vBurstSeed, vBurstSeed * 1.37);

    float macroLace = texture2D(field, qa).a;
    float turb      = texture2D(field, qa * 1.40 - vec2(vAge * .15, vAge * .38)).b;
    float fineLace  = texture2D(foam, qa * 2.95 + vec2(.19, .61)).r;
    float jetRibs   = texture2D(foam, vec2(qa.x * 5.2 + vBurstSeed * .3, qa.y * 1.55 - vAge * 1.15)).r;
    vec3  cellTex   = texture2D(foamCells, qa * 2.10 + vec2(vSeed * .11, -vAge * .42)).rgb;
    float microDrop = texture2D(foam, qa * 6.80 + vec2(vSeed * .13, -vAge * .55)).r;

    // Tidewater cellular foam webbing preserves crisp lacy breakup inside even thick breaking walls!
    float cellLace  = cellTex.r * mix(.45, 1.0, cellTex.g);
    float jetDetail = mix(fineLace * .62 + cellLace * .48, jetRibs * .68 + cellLace * .42, isBoil ? .15 : vRiseVel * .55);
    float n = macroLace * .22 + turb * .16 + jetDetail * .38 + microDrop * .26;

    // 3D volumetric plume normal: combines macro 3D column curvature + micro cellular billow bump gradient!
    float dTop   = texture2D(foam, qa * 2.95 + vec2(.22, .69)).r * .55 + texture2D(foamCells, qa * 2.10 + vec2(vSeed * .11, -vAge * .42 + .06)).r * .45;
    float dRight = texture2D(foam, qa * 2.95 + vec2(.26, .61)).r * .55 + texture2D(foamCells, qa * 2.10 + vec2(vSeed * .11 + .06, -vAge * .42)).r * .45;
    float bumpY = (dTop - (fineLace * .55 + cellTex.r * .45)) * 2.4;
    float bumpX = (dRight - (fineLace * .55 + cellTex.r * .45)) * 2.2;
    vec3 macroN = normalize(vec3(vBurst.x * .38 + c.x * 1.1, .35 + vLift * .65 + c.y * 1.2, vBurst.z * .38 + .45));
    vec3 N = normalize(macroN + vec3(bumpX, bumpY, 0.));

    // Directional wrap moonlight + sky hemisphere + volumetric self-shadowing across the thick 3D body
    float ndl = clamp(dot(N, L) * .65 + .35, 0., 1.);
    float skyUp = clamp(N.y * .55 + .45, 0., 1.);
    float relief = clamp(.44 + bumpY * 1.15 + (vUv.y - .46) * .55, 0., 1.);

    // Organic domain-warped boundary (never circular balls!), heavier solid core tapering into lacy rim.
    float coreSolid = smoothstep(.20, .70, trueCore * (1. - vAge * .50));
    float warpAmt = mix(.56, .28, coreSolid);
    float rWarp = clamp(r + (turb - .50) * warpAmt + (cellTex.r - .48) * .28 + (microDrop - .48) * .16, 0., 1.25);
    float soft = exp(-mix(3.8, 2.2, coreSolid) * rWarp * rWarp) * (1. - smoothstep(.58, .95, rWarp));

    // Radial thickness gradient: heavy solid liquid heart -> wispy translucent Voronoi-laced outer rim!
    float tear = (isBoil ? .04 : .05) + .30 * pow(vAge, .92) + .42 * (1. - trueCore);
    float clot = smoothstep(tear, tear + .17, n);
    float fineEdge = smoothstep(.22, .72, cellLace * .55 + microDrop * .45);
    clot *= mix(fineEdge, 1.0, coreSolid);

    float density = isBoil
      ? mix(.16, .98, pow(trueCore, 1.08))
      : mix(.08, .98, pow(trueCore, 1.18)) * (1. - .38 * vGlassHit);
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
    if (isBoil) col = mix(col, vec3(.22, .92, 1.20), .34 * (1. - vAge) * (.4 + .6 * trueCore));
    col *= .92 + .20 * vLift;
  } else if (vKind < 1.5) {
    // Ballistic layer: Tidewater backlit liquid ribbons (vSpark > .5) & GGX moon-glinting pinpoint droplets!
    if (vSpark > .5) {
      vec3 q = vBurst / vExpand;
      vec2 qa = vec2(q.x + q.z * .5, q.y * .72) * 2.2 + vec2(vSeed, vBurstSeed);
      float foamTex = texture2D(foam, qa).r * .52 + texture2D(foamCells, qa * 1.35).r * .48;
      float rWarp = clamp(r + (foamTex - .48) * .42, 0., 1.2);
      float body = exp(-4.2 * rWarp * rWarp) * (1. - smoothstep(.60, .94, rWarp));
      float clot = smoothstep(.18 + .24 * vAge + .18 * (1. - trueCore), .42 + .24 * vAge + .18 * (1. - trueCore), foamTex);
      a = body * clot * mix(.18, .94, pow(trueCore, 1.15));
      vec3 ribCol = mix(vec3(.16, .72, 1.06), vec3(.96, 1.12, 1.26), clamp(trueCore * .48 + foamTex * .30 + vLift * .28, 0., 1.));
      col = ribCol * (.88 + .26 * forwardScatter);
    } else {
      // Pinpoint glistening water droplet catching crisp moonlit GGX forward-scattered highlight!
      float core = exp(-8.2 * r * r);
      float glint = exp(-24. * length(c - vec2(-.08, .10)));
      a = (core * .88 + glint * .86) * (1. - smoothstep(.78, 1., r)) * mix(.22, .96, pow(trueCore, 1.05));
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
    float topLit = smoothstep(.85, .15, vUv.y);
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
  const rockDiff = loadTex("/3d/walk/out/rocky_terrain_02_diff.webp", true);
  const rockNor  = loadTex("/3d/walk/out/rocky_terrain_02_nor.webp", false);
  const rockArm  = loadTex("/3d/walk/out/rocky_terrain_02_arm.webp", false);
  const foamCells = tidewaterFoamCells();
  const { material: rockMaterial, uniforms: rockUniforms } = createReefRockMaterial(rockDiff, rockNor, rockArm, ocean.shoreFoam);

  const coastFrame = new THREE.Group();
  coastFrame.position.set(0, -seaDrop, -seaPush);
  coastFrame.scale.setScalar(seaScale);
  scene.add(coastFrame);

  const leftAt = new THREE.Vector2(-14, shoreZ(-14) - 8);
  const rightAt = new THREE.Vector2(1.2, shoreZ(1.2) - 11);
  buildReef(coastFrame, random, leftAt, .32, 1.05, rockMaterial);
  buildReef(coastFrame, random, rightAt, -.24, .88, rockMaterial);

  // --- dynamic surface impact shock rings around each reef --------------------------------
  const shockGeo = new THREE.PlaneGeometry(1, 1);
  shockGeo.rotateX(-Math.PI / 2);
  const createShockRing = (at: THREE.Vector2, radius: number) => {
    const uniforms = {
      uClock: { value: 0 },
      uImpactAge: { value: 99 },
      uStrength: { value: 1 },
      uField: { value: ocean.field },
      uFoam: { value: ocean.shoreFoam },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: shockRingVertex,
      fragmentShader: shockRingFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(shockGeo, mat);
    mesh.position.set(at.x, WATER_Y + .07, at.y);
    mesh.scale.setScalar(radius * 2);
    mesh.renderOrder = -6;
    coastFrame.add(mesh);
    return { mesh, mat, uniforms };
  };
  const shockRings = [
    createShockRing(leftAt, 6.2),
    createShockRing(rightAt, 5.4),
  ];

  // --- spray ------------------------------------------------------------------------------
  // High-volume GPU-stateless ocean detonation (1 draw call: 48,000 particles desktop / 19,200 mobile).
  const perSlot = mobile ? 2400 : 6000;
  const count = perSlot * SLOTS;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  const slot = new Float32Array(count);
  const rand = new Float32Array(count * 4);
  const rand2 = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    slot[i] = Math.floor(i / perSlot);
    for (let k = 0; k < 4; k++) { rand[i * 4 + k] = random(); rand2[i * 4 + k] = random(); }
  }
  geometry.setAttribute("aSlot", new THREE.InstancedBufferAttribute(slot, 1));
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
  const leftLight = new THREE.PointLight(0x2ce8ff, 0, 44, 1.48);
  leftLight.position.set(-12.5, 3.6, -10.5);
  const rightLight = new THREE.PointLight(0x2ce8ff, 0, 38, 1.48);
  rightLight.position.set(8.6, 3.2, -10.5);
  scene.add(leftLight, rightLight);

  // Match the natural seaward orientation of each reef so the thick 3D spray erupts right over the rocks.
  const sides: Side[] = [
    { rock: leftAt, facing: .32, bag: [], last: -1, cycle: Number.NaN, slot: 0, energy: 0, lastImpact: -99, firedInitial: false, strength: waveSets(random, 1.02) },
    { rock: rightAt, facing: -.24, bag: [], last: -1, cycle: Number.NaN, slot: 0, energy: 0, lastImpact: -99, firedInitial: false, strength: waveSets(random, .94) },
  ];

  function fire(sideIndex: number, now: number, forced?: number) {
    const side = sides[sideIndex];
    if (!side.bag.length) side.bag = shuffled(random, side.last);
    const index = side.bag.pop()!;
    side.last = index;
    const pattern = PATTERNS[index];
    const s = sideIndex * SLOTS_PER_SIDE + side.slot;
    side.slot = (side.slot + 1) % SLOTS_PER_SIDE;
    const strength = forced ?? side.strength();
    // Directly on the seaward rock face & crest where the incoming wave slams into the reef.
    const yaw = side.facing + (random() - .5) * .22;
    const fx = side.rock.x + Math.sin(yaw) * -.45 + (random() - .5) * .55;
    const fz = side.rock.y - Math.cos(yaw) * .45;
    uniforms.slotOrigin.value[s].set(fx, WATER_Y, fz, now);
    uniforms.slotFrame.value[s].set(strength, yaw, random(), 1);
    uniforms.slotA.value[s].fromArray(pattern.a);
    uniforms.slotB.value[s].fromArray(pattern.b);
    uniforms.slotC.value[s].fromArray(pattern.c);
    uniforms.slotD.value[s].fromArray(pattern.d);
    side.energy = Math.max(side.energy, strength);
    side.lastImpact = now;
    shockRings[sideIndex].uniforms.uStrength.value = strength;
  }

  return {
    patterns: PATTERNS.map(p => p.name),
    /** Debug/testing: force the next burst on a side with a given pattern. */
    fireNow(sideIndex: number, pattern?: number, strength?: number) {
      if (pattern !== undefined) sides[sideIndex].bag.push(pattern);
      fire(sideIndex, uniforms.clock.value, strength);
    },
    update(elapsed: number, dt: number) {
      uniforms.clock.value = elapsed;
      rockUniforms.uClock.value = elapsed;
      for (let i = 0; i < sides.length; i++) {
        const side = sides[i];
        const phase = wavePhase(side.rock.x, side.rock.y - 1, elapsed) + (i ? Math.PI * .9 : 0);
        const cycle = Math.floor(phase / (Math.PI * 2));
        if (!side.firedInitial && elapsed > (i === 0 ? .35 : 2.15)) {
          side.firedInitial = true;
          fire(i, elapsed, i === 0 ? 1.10 : 1.00);
        } else if (!Number.isNaN(side.cycle) && cycle > side.cycle && elapsed > 1.2 + i * 1.4) {
          side.firedInitial = true;
          fire(i, elapsed);
        }
        side.cycle = cycle;
        side.energy = Math.max(0, side.energy - dt * .40);
        shockRings[i].uniforms.uClock.value = elapsed;
        shockRings[i].uniforms.uImpactAge.value = elapsed - side.lastImpact;
      }
      leftLight.intensity = Math.pow(sides[0].energy, 1.3) * 28;
      rightLight.intensity = Math.pow(sides[1].energy, 1.3) * 22;
      rockUniforms.uImpact.value = Math.min(1.2, Math.max(sides[0].energy, sides[1].energy));
    },
    dispose() {
      scene.remove(spray, coastFrame, leftLight, rightLight);
      geometry.dispose();
      quad.dispose();
      shockGeo.dispose();
      material.dispose();
      rockMaterial.dispose();
      rockDiff.dispose();
      rockNor.dispose();
      rockArm.dispose();
      foamCells.dispose();
      for (const r of shockRings) r.mat.dispose();
      coastFrame.traverse(o => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry !== shockGeo) (o as THREE.Mesh).geometry.dispose(); });
    },
  };
}
