import * as THREE from 'three';
import { cdn } from '../../staticCdn';
import { beaconSeaGlsl, beaconUniforms } from './lighthouse';

// Finish textures come from the CDN (WAVE_STATIC_PIN), like the rest of Wave Zone.
const coastalNightUrl = cdn('/3d/wave-zone/finishes/coastal-night.webp');

const moonDirection = new THREE.Vector3(.18, .25, -1).normalize();

function randomSequence() {
  let seed = 8191;
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/**
 * High-resolution GPU-cache-friendly tileable ocean field (512x512 desktop / 256x256 mobile):
 *  R, G: filtered multi-octave capillary ripple normal slopes
 *  B:    multi-octave FBM turbulence / cloud density
 *  A:    crisp 3-scale warped frothy bubble-lace webbing (delicate spiderweb foam tendrils)
 */
function oceanField(random: () => number, size: number, maxAniso: number) {
  const pixels = new Uint8Array(size * size * 4);
  const noiseSize = 256;
  const noiseMask = noiseSize - 1;
  const noise = Float32Array.from({ length: noiseSize * noiseSize }, random);

  function sample(x: number, y: number, period: number) {
    x *= period;
    y *= period;
    const i = Math.floor(x), j = Math.floor(y), m = period - 1;
    const a = x - i, b = y - j;
    const u = a * a * a * (a * (a * 6 - 15) + 10);
    const v = b * b * b * (b * (b * 6 - 15) + 10);
    const i0 = (i & m) & noiseMask, i1 = ((i + 1) & m) & noiseMask;
    const j0 = (j & m) & noiseMask, j1 = ((j + 1) & m) & noiseMask;
    const n00 = noise[j0 * noiseSize + i0];
    const n10 = noise[j0 * noiseSize + i1];
    const n01 = noise[j1 * noiseSize + i0];
    const n11 = noise[j1 * noiseSize + i1];
    return (n00 + (n10 - n00) * u) * (1 - v) + (n01 + (n11 - n01) * u) * v;
  }

  const heights = new Float32Array(size * size);
  const mask = size - 1;
  const invSize = 1 / size;
  const octaves = size >= 512 ? 7 : 6;
  const slopeGain = size >= 512 ? 1680 : 1020;

  for (let j = 0; j < size; j++) {
    const y = j * invSize;
    for (let i = 0; i < size; i++) {
      const x = i * invSize, index = j * size + i;
      let h = 0;
      for (let k = 0; k < octaves; k++) h += sample(x, y, 4 << k) * Math.pow(0.54, k);
      heights[index] = h;
      pixels[index * 4 + 2] = Math.min(255, Math.round(h * 116));

      // Ultra-crisp, organically warped 3-scale bubble-froth lace (delicate realistic sea-foam strands & micro-bubbles)
      const warpX = sample(x + 0.13, y + 0.37, 8) * 0.72 + sample(x, y, 24) * 0.34;
      const warpY = sample(y + 0.29, x + 0.71, 8) * 0.72 + sample(y, x, 24) * 0.34;
      const microErode = sample(x + 0.41, y + 0.19, 32) * 0.60 + sample(x, y, 64) * 0.40;
      let lace = 0;
      for (let scaleIdx = 0; scaleIdx < 3; scaleIdx++) {
        const freq = scaleIdx === 0 ? 10 : scaleIdx === 1 ? 21 : 38;
        const warpAmt = scaleIdx === 0 ? 1.85 : scaleIdx === 1 ? 2.55 : 3.2;
        const px = x * freq + warpX * warpAmt;
        const py = y * freq + warpY * warpAmt;
        const ix = Math.floor(px), iy = Math.floor(py);
        let first = 20, second = 20;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const cx = ((ix + dx) % freq + freq) % freq;
            const cy = ((iy + dy) % freq + freq) % freq;
            const id = ((cy * freq + cx) * 2 + scaleIdx * 541) & 65534;
            const sx = ix + dx + noise[id] - px;
            const sy = iy + dy + noise[id + 1] - py;
            const d = sx * sx + sy * sy;
            if (d < first) { second = first; first = d; }
            else if (d < second) second = d;
          }
        }
        const sharp = scaleIdx === 0 ? 7.8 : scaleIdx === 1 ? 11.4 : 14.2;
        const weight = scaleIdx === 0 ? 0.56 : scaleIdx === 1 ? 0.42 : 0.26;
        const edge = Math.exp(-sharp * (Math.sqrt(second) - Math.sqrt(first)));
        lace += edge * weight;
      }
      const frothyLace = lace * (0.34 + 0.96 * microErode) * (0.46 + 0.72 * h);
      pixels[index * 4 + 3] = Math.min(255, Math.round(frothyLace * 255));
    }
  }

  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = heights[j * size + ((i + 1) & mask)] - heights[j * size + ((i + mask) & mask)];
      const dy = heights[((j + 1) & mask) * size + i] - heights[((j + mask) & mask) * size + i];
      const index = (j * size + i) * 4;
      pixels[index] = THREE.MathUtils.clamp(Math.round(128 + dx * slopeGain), 0, 255);
      pixels[index + 1] = THREE.MathUtils.clamp(Math.round(128 + dy * slopeGain), 0, 255);
    }
  }

  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = maxAniso;
  texture.needsUpdate = true;
  return texture;
}

/**
 * High-resolution Tidewater-inspired seamless 60-wave directional spectrum LEAN slope tile (512x512 desktop):
 *  R, G: linear-encoded wave slope (gx, gy) in [-3, +3]
 *  B, A: linear-encoded squared slopes (gx^2, gy^2) in [0, 12]
 * Hardware mipmaps linearly average both s and s^2, giving exact unresolved slope variance
 * E[s^2] - E[s]^2 (LEAN mapping) at any distance for razor-crisp liquid facets & alias-free moonlight GGX glints!
 */
function tidewaterSlopeTile(size: number, maxAniso: number) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const raw: [number, number, number, number][] = [];
  const waveCount = size >= 512 ? 60 : 44;
  const maxK = size >= 512 ? 44 : 26;
  for (let i = 0; i < waveCount; i++) {
    const k = 2 + Math.floor(Math.pow(rnd(), 1.55) * maxK);
    const spread = (rnd() - 0.5) * (rnd() < 0.78 ? 1.25 : 3.0);
    const nx = Math.round(Math.cos(spread) * k);
    const ny = Math.round(Math.sin(spread) * k);
    if (!nx && !ny) continue;
    raw.push([nx, ny, Math.pow(Math.hypot(nx, ny), -0.34) * (0.58 + rnd() * 0.84), rnd() * Math.PI * 2]);
  }
  const ms = raw.reduce((s, [, , a]) => s + a * a * 0.5, 0);
  const invRms = 1 / Math.sqrt(ms);

  const gx = new Float32Array(size * size);
  const gy = new Float32Array(size * size);
  const twoPiOverN = (Math.PI * 2) / size;

  // Fast angle-addition recurrence (zero Math.sin inside the inner pixel loop)
  for (let w = 0; w < raw.length; w++) {
    const [nx, ny, amp0, ph] = raw[w];
    const amp = amp0 * invRms;
    const invK = -amp / Math.hypot(nx, ny);
    const kx = nx * invK;
    const ky = ny * invK;
    const dx = nx * twoPiOverN;
    const dy = ny * twoPiOverN;
    const cdx = Math.cos(dx), sdx = Math.sin(dx);
    for (let j = 0; j < size; j++) {
      const rowPhase = ny * j * twoPiOverN + ph;
      let s = Math.sin(rowPhase);
      let c = Math.cos(rowPhase);
      const row = j * size;
      for (let i = 0; i < size; i++) {
        gx[row + i] += kx * s;
        gy[row + i] += ky * s;
        const ns = s * cdx + c * sdx;
        c = c * cdx - s * sdx;
        s = ns;
      }
    }
  }

  const pixels = new Uint8Array(size * size * 4);
  for (let idx = 0; idx < size * size; idx++) {
    const sx = gx[idx], sy = gy[idx];
    const o = idx * 4;
    pixels[o]     = THREE.MathUtils.clamp(Math.round((sx / 6.0 + 0.5) * 255), 0, 255);
    pixels[o + 1] = THREE.MathUtils.clamp(Math.round((sy / 6.0 + 0.5) * 255), 0, 255);
    pixels[o + 2] = THREE.MathUtils.clamp(Math.round(((sx * sx) / 12.0) * 255), 0, 255);
    pixels[o + 3] = THREE.MathUtils.clamp(Math.round(((sy * sy) / 12.0) * 255), 0, 255);
  }

  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = maxAniso;
  texture.needsUpdate = true;
  return texture;
}

const finishColor = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

const nightPhoto = `
  vec2 skyUV(vec3 direction){
    return vec2(fract(.60+(atan(direction.x,-direction.z)-.18)*.15915494),
                clamp(.65+.355*asin(clamp(direction.y,0.,1.)),.505,.995));
  }
  vec3 sampleNightSky(sampler2D pano, vec3 direction){
    vec2 uv = skyUV(direction);
    vec3 primary = texture2D(pano, uv).rgb;
    float moonPatch = 1. - smoothstep(.022, .078, length((uv - vec2(.600, .668)) * vec2(2.6, 1.0)));
    if (moonPatch > .001) {
      vec3 donorA = texture2D(pano, vec2(fract(uv.x + .095), uv.y)).rgb;
      vec3 donorB = texture2D(pano, vec2(fract(uv.x - .095), uv.y)).rgb;
      primary = mix(primary, .5 * (donorA + donorB), moonPatch);
    }
    return primary;
  }
`;

// A folded curtain in angular coordinates, shared by the sky and its reflection.
const polarLight = `
vec3 aurora(vec3 ray, float t) {
  float a = atan(ray.x, -ray.z);
  float fold = a + .11 * sin(5. * a + .05 * t) + .035 * sin(12. * a - .028 * t);
  float hem = .24 + .10 * sin(2.8 * fold + .24) + .045 * sin(7. * fold);
  float h = ray.y - hem;
  float envelope = smoothstep(-.025, .012, h) * exp(-max(h, 0.) * 14.);
  float fibres = texture2D(field, vec2(fold * 1.75 + h * .24, .43 + t * .002)).g;
  float coast = smoothstep(.01, .15, ray.y) * (1. - smoothstep(1.1, 2.35, abs(a + .46)));
  vec3 emission = mix(vec3(.035,.61,.41), vec3(.35,.13,.56), smoothstep(.028,.16,h));
  float folds = .55 + .45 * sin(fold * 6. + .14 * sin(t * .07));
  return emission * envelope * coast * (.12 + fibres * fibres * 1.32) * (.52 + .48 * folds);
}
`;

const skyVertex = `
varying vec3 bearing;
void main() {
  bearing = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position.z = gl_Position.w * .99999;
}`;

const skyFragment = `
uniform sampler2D field;
uniform sampler2D lunarDisc;
uniform sampler2D coastalNight;
uniform vec3 moon;
uniform float clock;
varying vec3 bearing;

${polarLight}
// Living night clouds: a deck that drifts on the wind while its shapes slowly
// re-form (wisps, puffy banks and clear gaps come and go), silver-rimmed on the side
// facing the moon and thin enough to veil, never hide, the moon as they pass.
float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(cHash(i), cHash(i + vec2(1., 0.)), f.x), mix(cHash(i + vec2(0., 1.)), cHash(i + vec2(1., 1.)), f.x), f.y);
}
float cFbm(vec2 p) {
  float sum = 0., amp = .5;
  mat2 turn = mat2(.8, -.6, .6, .8);
  for (int i = 0; i < CLOUD_OCTAVES; i++) { sum += amp * cNoise(p); p = turn * p * 2.03 + vec2(1.7, 9.2); amp *= .5; }
  return sum;
}
float cloudDensity(vec2 uv, float t) {
  vec2 wind = vec2(.016, .006) * t;
  // A slowly evolving warp: the same patch of sky keeps changing its shape.
  vec2 q = vec2(cFbm(uv * .8 + wind * .5 + vec2(0., t * .011)),
                cFbm(uv * .8 - wind * .3 + vec2(5.2, 1.3) - t * .009));
  float base = cFbm(uv * 1.35 + 1.7 * q + wind);
  // Coverage wanders across the sky and over time: clear spells, scattered puffs, banks.
  float cover = .47 + .07 * sin(t * .021 + uv.x * .45) + .12 * (cNoise(uv * .22 + t * .004) - .5);
  return smoothstep(cover, cover + .24, base);
}

void main() {
  vec3 d = normalize(bearing);
  float altitude = max(0., d.y);
  float a = atan(d.x, -d.z);
  float sideBay = smoothstep(.18, .94, abs(a));
  // The photographed ridges rise along the flanks and dip below the open, central horizon.
  float latitude = asin(clamp(d.y, -1., 1.));
  vec2 plateUV = vec2(.44 + a / 3.14159265, mix(.29, .075, sideBay) + latitude * 1.30);
  vec3 captured = texture2D(coastalNight, plateUV).rgb;
  captured = mix(captured, vec3(dot(captured, vec3(.2126, .7152, .0722))), .24);
  vec3 col = mix(captured * vec3(.67, .73, .77), vec3(.002, .006, .019), smoothstep(.84, 1.20, plateUV.y));

  // Smooth Mie & Rayleigh moonlight halo with subtle nocturnal cyan atmosphere
  float separation = length(d - moon);
  float horizonGlow = exp(-6.2 * altitude) * exp(-2.2 * abs(a - atan(moon.x, -moon.z)));
  col += vec3(.018, .062, .098) * exp(-4.0 * separation);
  col += vec3(.076, .158, .235) * exp(-13.2 * separation);
  col += vec3(.28, .42, .54) * exp(-50. * separation);
  col += vec3(.012, .054, .084) * horizonGlow;
  col += aurora(d, clock);

  if (separation < .024) {
    vec3 east = normalize(cross(moon, vec3(0., 1., 0.)));
    vec3 north = cross(east, moon);
    vec2 uv = vec2(dot(d, east), dot(d, north)) / .044 + .5;
    vec4 disc = texture2D(lunarDisc, clamp(uv, 0., 1.));
    float r = separation / .0214;
    float limb = sqrt(max(0., 1. - r * r * .72));
    float rim = 1. - smoothstep(.0198, .0216, separation);
    vec3 lunarSurface = vec3(1.16, 1.30, 1.48) * (.56 + disc.r * 1.48) * (.74 + .26 * limb);
    col = mix(col, lunarSurface, rim);
  }

  // Clouds on a flat deck above the bay (perspective: smaller and denser toward the horizon),
  // kept off the low band where the photographed ridges and coast lights sit.
  float deck = smoothstep(.07 + .12 * sideBay, .20 + .16 * sideBay, altitude);
  if (deck > .001) {
    vec2 cuv = d.xz / (d.y + .06) * .42;
    float dens = cloudDensity(cuv, clock);
    if (dens > .002) {
      vec2 toMoon = normalize(moon.xz / (moon.y + .06) * .42 - cuv);
      float lit = clamp((dens - cloudDensity(cuv + toMoon * .07, clock)) * 2.6 + .18, 0., 1.);
      float moonNear = exp(-3.2 * separation);
      vec3 cloudCol = vec3(.085, .110, .155) * (.70 + .45 * altitude)
                    + vec3(.34, .42, .54) * lit * (.38 + 1.4 * moonNear)
                    + vec3(.26, .33, .42) * moonNear * (1. - .6 * dens) * (.55 + .45 * lit);
      float alpha = dens * .82 * deck * mix(1., .62, exp(-40. * separation));
      col = mix(col, cloudCol, alpha);
    }
  }

  float farCoast = smoothstep(.40, .75, abs(a));
  float nearCoast = smoothstep(.65, 1.10, abs(a));
  float detail = texture2D(field, vec2(a * .54 + .65, .63)).b;
  float cluster = texture2D(field, vec2(a * .77, .37)).b;
  float shoreLine = .0024 + .003 * detail + .0014 * sin(a * 13.);
  float lamps = 0.;
  for (int i = 0; i < 2; i++) {
    float row = float(i);
    float cell = a * (122. + row * 161.) + row * 38.1;
    float seed = fract(sin(floor(cell) * 95.27 + row * 38.9) * 85721.3);
    float lampX = (fract(cell) - (.18 + .65 * seed)) / (122. + row * 161.);
    float lampY = d.y - shoreLine - seed * (.0027 - row * .001);
    float lamp = exp(-length(vec2(lampX * 1.04, lampY)) * mix(1750., 2840., seed));
    float glimmer = .82 + .18 * sin(clock * (1. + 2. * seed) + seed * 43.);
    lamps += lamp * smoothstep(.35, .66, cluster) * smoothstep(.34, .7, seed) * glimmer;
  }
  float band = exp(-580. * abs(d.y - shoreLine));
  col += vec3(.38, .14, .028) * band * max(0., cluster - .34) * nearCoast * .42;
  col += vec3(1.42, .78, .30) * lamps * max(farCoast * .72, nearCoast);

  gl_FragColor = vec4(col, 1.);
  ${finishColor}
}`;

const coastProfile = `
float westBank(float x) {
  return smoothstep(11.4, 17.6, -x);
}
float westLandMask(float x, float z) {
  return smoothstep(11.8, 14.4, -x) * smoothstep(-10.8, -7.8, z);
}
float shore(float x) {
  return -10.5 - .023*x + .68*sin(x*.172+.72) + .31*sin(x*.40-1.3) - 2.8 * westBank(x);
}
float bed(float x, float z) {
  float distance = shore(x) - z;
  // Gentle multi-bar coastal slope so 3-4 staggered whitewater surf lines form naturally
  float slopeBed = -.92 - distance * .215 - .024 * max(0., distance - 6.0);
  float sandbar = .19 * exp(-pow((distance - 8.2) / 4.2, 2.));
  float micro = -.045 * sin(x * .63 + z * .27) - .024 * sin(x * 1.65 - z * .82);
  return min(-.22, slopeBed + sandbar + micro);
}
`;

const whitewaterAtlas = `
uniform sampler2D whitewater;
float foamFrame(vec2 coord, float frame) {
  vec2 cell = vec2(mod(frame, 8.), floor(frame / 8.));
  vec2 inner = vec2(.018, .032) + clamp(coord, 0., 1.) * vec2(.964, .936);
  return texture2D(whitewater, vec2((cell.x + inner.x) / 8., 1. - (cell.y + inner.y) / 6.)).r;
}
float filmedFoam(vec2 coord, float time) {
  float frame = mod(time * 4.2, 48.);
  return mix(foamFrame(coord, floor(frame)), foamFrame(coord, mod(floor(frame) + 1., 48.)), fract(frame));
}
`;

const foamCoordinates = `
  vec2 foamCoord(vec2 p) { return (p + vec2(26., 31.)) / vec2(52., 25.); }
  // Fast non-periodic 2D hash & 2-octave value noise (only used in low-rate 25Hz transport & sparse detail)
  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * .1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    float a = h21(i), b = h21(i + vec2(1., 0.));
    float c = h21(i + vec2(0., 1.)), d = h21(i + vec2(1., 1.));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  // Fast GPU-cached non-harmonic dual-rotated field lookup (6-octave detail at 1/3 the ALU cost of procedural fbm3!)
  float fastFbm(sampler2D fTex, vec2 p) {
    const mat2 rotA = mat2(.80, -.60, .60, .80);
    const mat2 rotB = mat2(.54, -.84, .84, .54);
    float a = texture2D(fTex, (rotA * p) * .193 + vec2(.11, .27)).b;
    float b = texture2D(fTex, (rotB * p) * .417 + vec2(a * .28 + .43, .61 - a * .22)).b;
    return a * .64 + b * .36;
  }
  float fbm2(vec2 p) {
    const mat2 m = mat2(.80, -.60, .60, .80);
    return .66 * vnoise(p) + .34 * vnoise(m * p * 2.09 + vec2(13.7, 7.3));
  }
`;

/**
 * High-resolution ping-pong surface foam & swash wetness transport (640x320 desktop / 384x192 mobile @ 30Hz).
 * Captures crisp multi-row surf advection, curling eddy filaments, and scalloped backwash drainage streaks.
 */
function foamTransport(renderer: THREE.WebGLRenderer, field: THREE.Texture, clock: { value: number }, mobile: boolean) {
  const fw = mobile ? 384 : 640, fh = mobile ? 192 : 320;
  const target = () => new THREE.WebGLRenderTarget(fw, fh, {
    depthBuffer: false, stencilBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  });
  let read = target(), write = target(), previous = -1;
  const density = { value: read.texture };
  const uniforms = { clock, field: { value: field }, history: density, dt: { value: 0 }, hasHistory: { value: 0 } };
  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.ShaderMaterial({
    uniforms, depthWrite: false, depthTest: false, toneMapped: false,
    vertexShader: `
      varying vec2 at;
      void main(){ at = uv; gl_Position = vec4(position.xy, 0., 1.); }
    `,
    fragmentShader: `
      uniform sampler2D history, field;
      uniform float clock, dt, hasHistory;
      varying vec2 at;
      ${coastProfile}
      ${foamCoordinates}
      void main(){
        vec2 p = at * vec2(52., 25.) - vec2(26., 31.);
        float distance = shore(p.x) - p.y;
        float xWarpA = .76 * sin(p.x * .16) + .38 * sin(p.x * .36 + clock * .14);
        float phaseA = distance * .60 + xWarpA + clock * .96 + .20 * sin(clock * .38);
        float phaseB = distance * .88 - p.x * .19 + .54 * sin(p.x * .30 - clock * .16) + clock * 1.26 + 2.1;

        float surfZone = smoothstep(-1.1, 1.35, distance) * (1. - smoothstep(30.0, 46.0, distance));
        float packetA = .62 + .30 * sin(clock * .35 - p.x * .155) + .24 * sin(p.x * .39 + clock * .45);
        float packetB = .58 + .32 * cos(clock * .30 + p.x * .185) + .22 * sin(p.x * .51 - clock * .40);

        vec4 turb = texture2D(field, p * vec2(.16, .30) + clock * vec2(.018, -.014));
        vec4 fineTurb = texture2D(field, p * vec2(.42, .56) - clock * vec2(.024, .019));
        vec2 swirl = (turb.rg - .5) * 1.48 + (fineTurb.rg - .5) * .68;

        // Bidirectional swash run-up & strong backwash drainage velocity (drains seaward in organic cusps!)
        float swashRunup = cos(phaseA - .65) + .46 * cos(phaseB - .30);
        float cuspFlow = (fbm2(p * vec2(.24, .18) + vec2(clock * .06, 0.)) - .5) * 1.38;
        vec2 drift = vec2(
          .74 * sin(.21 * p.x + clock * .46) + swirl.x + cuspFlow * .82,
          .92 + 1.15 * cos(phaseA) + .50 * cos(phaseB) + swirl.y * .88
        );
        // Strong seaward backwash drainage streaks when wave recedes off the wet sand slope
        float backwashMask = (1. - smoothstep(.05, 4.4, distance)) * smoothstep(-.15, .75, -swashRunup);
        drift.y -= 2.45 * backwashMask * (.75 + .58 * turb.b);

        vec2 from = foamCoord(p - drift * dt);
        vec2 prev = texture2D(history, clamp(from, .002, .998)).rg * hasHistory;

        float crestA = pow(.5 + .5 * cos(phaseA + .42 * sin(phaseA)), 3.6) * smoothstep(.20, .74, packetA) * surfZone;
        float crestB = pow(.5 + .5 * cos(phaseB + .38 * sin(phaseB)), 3.5) * smoothstep(.24, .76, packetB) * surfZone * .84;
        float surge = (.40 * sin(phaseA - .72) + .16 * sin(phaseB - .32) + cuspFlow * .11) * smoothstep(-2.4, -.5, distance) * (1. - smoothstep(-1.1, 3.6, distance));
        float landBlock = westLandMask(p.x, p.y);
        float waterLevel = -.96 + (crestA * .78 + crestB * .46) + surge;
        float depth = waterLevel - (bed(p.x, p.y) + landBlock * 2.2);
        float waveEdge = smoothstep(-.06, .16, depth) * (1. - smoothstep(.18, .78, depth));

        // Irregular turbulent foam injection (rich passionate whitewater churn!)
        float breakPatch = smoothstep(.20, .74, fbm2(p * vec2(.19, .26) - vec2(clock * .04, clock * .08)));
        float collisionBoost = backwashMask * crestA * 3.4;
        float rate = (crestA * 5.2 * (.40 + .95 * breakPatch) + crestB * 3.8 * (.44 + .85 * turb.b) + waveEdge * 1.65 + collisionBoost) * (.48 + .96 * turb.b);
        float dissipation = .19 + .18 * max(0., distance) / 18. + (1. - smoothstep(-.28, .05, depth)) * 1.35;
        float foam = (prev.r * exp(-dissipation * dt) + rate * (1. - prev.r) * dt) * (1. - landBlock);

        float submerged = smoothstep(-.04, .08, depth);
        float wetPrev = texture2D(history, at).g * hasHistory;
        float wetness = max(wetPrev * exp(-.085 * dt), submerged) * (1. - landBlock);

        gl_FragColor = vec4(clamp(foam, 0., 1.), clamp(wetness, 0., 1.), 0., 1.);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  scene.add(mesh);
  return {
    density,
    tick(time: number) {
      if (previous >= 0 && time - previous < .033) return; // 30Hz crisp advection simulation
      uniforms.dt.value = previous < 0 ? .033 : Math.min(.055, time - previous);
      previous = time;
      const saved = renderer.getRenderTarget();
      renderer.setRenderTarget(write);
      renderer.render(scene, camera);
      renderer.setRenderTarget(saved);
      [read, write] = [write, read];
      density.value = read.texture;
      uniforms.hasHistory.value = 1;
    },
    dispose() { read.dispose(); write.dispose(); geometry.dispose(); material.dispose(); },
  };
}

const waveVertex = `
uniform float clock;
varying vec3 point;
varying vec2 slope;
varying vec4 crestDetail;
${coastProfile}

// Gerstner wave accumulating analytical slope AND horizontal Jacobian compression (Jxx, Jzz)
void gerstner(vec2 p, vec2 dir, float k, float amp, float speed, float steep, float phaseOff,
              inout vec3 disp, inout vec2 grad, inout float jComp) {
  float theta = dot(p, dir) * k - clock * speed + phaseOff;
  float s = sin(theta);
  float c = cos(theta);
  disp.y += amp * s;
  disp.xz += dir * (steep * amp * c);
  float ka = steep * k * amp;
  jComp += ka * s; // positive on steepening wave crest where surface compresses/folds
  float denom = max(.30, 1. - ka * s);
  grad += (amp * k * c / denom) * dir;
}

void main() {
  vec2 p = position.xz;
  vec3 waves = vec3(0.);
  slope = vec2(0.);
  float jComp = 0.;

  float distance = shore(p.x) - p.y;
  float offshore = smoothstep(9., 44., distance);
  float shallowDamp = smoothstep(-.3, 3.0, distance);
  float setEnergy = .68 + .25 * sin(.11 * p.x + .05 * p.y - clock * .12)
                        + .14 * sin(p.x * .28 - p.y * .21 + clock * .17);
  float farFalloff = 1. - smoothstep(48., 250., length(p));

  // 7-component rich directional ocean swell & chop with Jacobian crest compression
  // Open bay carries fluid rhythmic swells; waves steepen organically as they shoal toward the shore.
  float nearShoreV = 1. - smoothstep(20., 48., distance);
  float swellAmp = (.13 + .64 * nearShoreV) * setEnergy;
  gerstner(p, normalize(vec2(.22,  .97)), .34, .255 * swellAmp, .98, .50, .55 * sin(.09 * p.x), waves, slope, jComp);
  gerstner(p, normalize(vec2(-.38, .92)), .52, .165 * swellAmp, 1.20, .46, 1.8, waves, slope, jComp);
  gerstner(p, normalize(vec2(.52,  .85)), .88, .092 * shallowDamp, 1.68, .40, .36 * sin(p.y * .22), waves, slope, jComp);
  gerstner(p, normalize(vec2(-.70, .71)), 1.52, .034 * shallowDamp, 2.24, .36, 3.9, waves, slope, jComp);
  gerstner(p, normalize(vec2(.66,  .75)), 2.45, .016 * shallowDamp, 3.02, .30, .65 * sin(p.x * .35 + p.y * .39), waves, slope, jComp);
  gerstner(p, normalize(vec2(-.30, .95)), 3.85, .0085 * shallowDamp, 4.10, .25, 1.2, waves, slope, jComp);
  gerstner(p, normalize(vec2(.84,  .54)), 5.40, .0045 * shallowDamp, 4.95, .22, 2.7, waves, slope, jComp);

  // MULTI-ROW PASSIONATE ASYMMETRIC FOLDING SURF (powerful surging swell, dramatic concave pitching front!)
  float surfEnvA = smoothstep(-.95, 1.45, distance) * (1. - smoothstep(30.0, 46.0, distance));
  float xWarpA = .76 * sin(p.x * .16) + .38 * sin(p.x * .36 + clock * .14);
  float phaseA = distance * .60 + xWarpA + clock * .96 + .20 * sin(clock * .38);
  float sectionA = smoothstep(.12, .88, .58 + .32 * sin(clock * .34 - p.x * .14) + .26 * sin(p.x * .32 + clock * .42));

  // Powerful pitching wave shape: steep concave shoreward lip curling forward over dark trough
  float warpA = phaseA + .46 * sin(phaseA);
  float baseA = .5 + .5 * cos(warpA);
  float bumpA = pow(baseA, 2.90);
  float hA = surfEnvA * (.86 + .22 * sin(p.x * .24 + .4)) * sectionA * (.22 + .78 * pow(nearShoreV, .8));
  float frontPitchA = smoothstep(-.15, .85, sin(warpA)) * smoothstep(.34, .98, baseA);
  float curlA = (smoothstep(.42, 1.0, baseA) * .50 + frontPitchA * .48) * hA;
  float boreStep = smoothstep(.08, .66, sin(phaseA - .55)) * smoothstep(-.75, 1.4, distance) * (1. - smoothstep(4.0, 9.2, distance)) * .19 * sectionA;

  waves.y += hA * (bumpA - .17) + boreStep;
  waves.z += curlA - .12 * sin(phaseA) * surfEnvA;
  float dWarpA = 1. + .46 * cos(phaseA);
  float dBumpA = 2.90 * pow(baseA, 1.90) * .5 * sin(warpA) * dWarpA * hA;
  float frontSteepen = 1. + .52 * frontPitchA;
  slope.y += dBumpA * .64 * frontSteepen;
  slope.x -= dBumpA * (.13 * cos(p.x * .16) + .13 * cos(p.x * .36 + clock * .14));

  // Secondary staggered energetic surf train
  float surfEnvB = smoothstep(.4, 3.2, distance) * (1. - smoothstep(34.0, 50.0, distance));
  float phaseB = distance * .88 - p.x * .19 + .54 * sin(p.x * .30 - clock * .16) + clock * 1.26 + 2.1;
  float sectionB = smoothstep(.14, .88, .58 + .32 * cos(clock * .29 + p.x * .16) + .22 * sin(p.x * .40 - clock * .36));
  float warpB = phaseB + .40 * sin(phaseB);
  float baseB = .5 + .5 * cos(warpB);
  float bumpB = pow(baseB, 2.75);
  float hB = surfEnvB * .58 * sectionB * (.18 + .82 * nearShoreV);
  waves.y += hB * (bumpB - .15);
  waves.z += smoothstep(.44, 1.0, baseB) * hB * .50;
  float dBumpB = 2.75 * pow(baseB, 1.75) * .5 * sin(warpB) * (1. + .40 * cos(phaseB)) * hB;
  slope.y += dBumpB * .90;
  slope.x += dBumpB * .20;

  // Energetic oblique cross-wash chopping through the surf zone
  float crossPhase = distance * .78 + p.x * .34 + clock * .80 + .58 * sin(p.x * .27 - clock * .20) + 1.4;
  float crossCrest = .5 + .5 * cos(crossPhase);
  float crossCurl = crossCrest * crossCrest * crossCrest;
  float crossE = surfEnvA * (.08 + .12 * cos(p.x * .29 + clock * .22) * cos(p.x * .29 + clock * .22));
  waves.y += (crossCurl - .15) * crossE;
  waves.z += crossCurl * crossE * .48;
  float dCross = 1.5 * sin(crossPhase) * crossCrest * crossCrest * crossE;
  slope += vec2(-dCross * .36, dCross * .82);

  // Powerful scalloped swash run-up, SHORE-BREAK COLLISION BORE & rushing backwash along beach cusps!
  float cuspScallop = .16 * sin(p.x * .38 + .9) + .11 * sin(p.x * .87 - clock * .22) + .07 * cos(p.x * 1.45 + clock * .28);
  float swashOsc = .44 * sin(phaseA - .68) + .18 * sin(phaseB - .28) + cuspScallop;
  float shoreZone = smoothstep(-2.4, -.5, distance) * (1. - smoothstep(-1.25, 3.8, distance));
  float surge = swashOsc * shoreZone;

  // Dedicated SHORE-IMPACT BREAKING BORE: right where the wave slams into the wet sand (-1.0..+2.8m),
  // the leading wave front rears up into a churning foaming bore ledge instead of quietly fading away!
  float impactBand = smoothstep(-1.15, .15, distance) * (1. - smoothstep(1.35, 3.6, distance));
  float borePhase = phaseA - .42;
  float boreWave = pow(.5 + .5 * cos(borePhase + .48 * sin(borePhase)), 2.2);
  float borePush = smoothstep(-.18, .72, cos(borePhase - .35));
  float shoreBoreH = impactBand * boreWave * (.22 + .14 * borePush) * (.55 + .45 * sectionA);

  // Subtle natural coastal swell lift (keeps water surface calm & low-slung like the reference video!)
  float leftZoneX = smoothstep(-16.5, -11.2, p.x) * (1. - smoothstep(-5.8, -.8, p.x));
  float leftZoneZ = smoothstep(-17.0, -12.0, p.y) * (1. - smoothstep(-10.0, -8.2, p.y));
  float leftWaveMask = leftZoneX * leftZoneZ;
  float leftCrestPhase = phaseA - .18 + .44 * sin(phaseA - .18) + .26 * sin(p.x * .34 + .5);
  float leftSurgeShape = pow(.5 + .5 * cos(leftCrestPhase), 2.35);
  float leftSetEnv = .58 + .42 * sin(clock * .22 + .7);
  float leftTowerH = leftWaveMask * leftSurgeShape * (.24 * leftSetEnv);

  waves.y += surge * .72 + shoreBoreH + leftTowerH - offshore * .03;
  waves.z += shoreBoreH * .48 + leftTowerH * .55;
  // Gentle smooth wave slope
  slope.y += impactBand * sin(borePhase) * boreWave * .62
           + leftWaveMask * sin(leftCrestPhase) * leftSurgeShape * .38;

  // Keep wave surface tucked beneath the left forested headland & coastal walkway so water never spills onto the path
  float landBlock = westLandMask(p.x, p.y);
  waves *= (1. - landBlock);
  point = vec3(p.x, -.96 - landBlock * .65, p.y) + waves * farFalloff;
  // Combine shoaling crest peak, Jacobian surface folding, and active shore-break bore energy
  float jacobianFold = smoothstep(.22, .78, jComp * .95 + bumpA * .82 + bumpB * .62);
  float shoreImpact = clamp(shoreBoreH * 2.8 + leftTowerH * 1.4, 0., 1.);
  float combinedBump = clamp(max(max(bumpA * sectionA + bumpB * sectionB * .82, jacobianFold * .76), shoreImpact), 0., 1.);
  float combinedEnergy = clamp(max(max(surfEnvA * sectionA, surfEnvB * sectionB * .88), impactBand * (.55 + .45 * sectionA)), 0., 1.);
  float swashVel = clamp(.76 * cos(phaseA - .68) + .40 * cos(phaseB - .28), -1., 1.);
  crestDetail = vec4(combinedBump, combinedEnergy, phaseA, swashVel);
  gl_Position = projectionMatrix * viewMatrix * vec4(point * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), 1.);
}`;

const seaFragment = `
uniform sampler2D field;
uniform sampler2D waterNormal;
uniform sampler2D waveTile;
uniform sampler2D density;
uniform sampler2D foamLoop;
uniform float foamReady;
uniform sampler2D panorama;
uniform sampler2D sandColor;
uniform float clock;
uniform vec3 moon;
varying vec3 point;
varying vec2 slope;
varying vec4 crestDetail;
${coastProfile}
${nightPhoto}
${foamCoordinates}
${polarLight}
${beaconSeaGlsl}

// Exact dielectric air-water Fresnel (Tidewater WaterMaterial.js, eta = 1.333)
float waterFresnel(float cosI, float eta) {
  float c = clamp(cosI, 0., 1.);
  float g2 = eta * eta - 1. + c * c;
  if (g2 < 0.) return 1.;
  float g = sqrt(g2);
  float a = (g - c) / (g + c);
  float b = (c * (g + c) - 1.) / (c * (g - c) + 1.);
  return .5 * (a * a) * (b * b + 1.);
}

// Henyey-Greenstein forward scattering phase function (Tidewater optical scattering)
float waterPhaseHG(float cosT, float g) {
  float g2 = g * g;
  return ((1. - g2) / 12.5663706) / pow(max(1. + g2 - cosT * 2. * g, 1e-4), 1.5);
}

float waterDGGX(float ndh, float a2) {
  float d = ndh * ndh * (a2 - 1.) + 1.;
  return a2 / (3.1415926 * d * d + 1e-5);
}

float waterVSmith(float ndl, float ndv, float a2) {
  float gv = ndl * sqrt(ndv * ndv * (1. - a2) + a2);
  float gl = ndv * sqrt(ndl * ndl * (1. - a2) + a2);
  return .5 / max(gv + gl, 1e-5);
}

// Decode Tidewater LEAN slope tile: xy = mean slope E[s], zw = second moment E[s^2]
vec4 sampleLeanSlope(vec2 uv) {
  vec4 t = texture2D(waveTile, uv);
  return vec4((t.xy - .5) * 6.0, t.zw * 12.0);
}

void main() {
  vec2 p = point.xz;
  vec3 V = normalize(((cameraPosition + vec3(0., SEA_DROP, SEA_PUSH)) / SEA_SCALE) - point);
  float range = distance(((cameraPosition + vec3(0., SEA_DROP, SEA_PUSH)) / SEA_SCALE), point);
  float landBlock = westLandMask(p.x, p.y);
  float rawDepth = point.y - (bed(p.x, p.y) + landBlock * 2.2);
  float depth = max(0., rawDepth);
  float shoreRange = shore(p.x) - p.y;
  float nearDetail = 1. - smoothstep(45., 165., range);
  float antiAlias = 1. / (1. + range * .011);

  // Tidewater 3-cascade 44-wave spectrum + LEAN slope variance + Kaplanyan-Hoffman specular AA
  const mat2 rot1 = mat2(.8253, -.5646, .5646, .8253); // 34.4 deg
  const mat2 rot2 = mat2(.4536, .8912, -.8912, .4536); // -63 deg
  vec4 currents = texture2D(field, p * vec2(.046, .064) + clock * vec2(.003, -.011));
  vec2 eddy = (currents.rg - .5) * .20;

  // 4-cascade high-resolution Tidewater wave-spectrum + LEAN variance + drifting wind patches ("cat's paws")
  vec2 q = p * .42 + eddy * 1.45;
  float wt = clock * 1.24;
  float footprint = max(length(fwidth(q)), 1e-4);
  float near3 = smoothstep(.14, .026, footprint);
  float near4 = smoothstep(.055, .012, footprint);

  float gustN = sin(p.x * .085 - clock * .30 + sin(p.y * .072 + clock * .18) * 1.6)
              * sin(p.y * .092 + clock * .24 + cos(p.x * .064 - clock * .16) * 1.3);
  float gust = .56 + .64 * smoothstep(-.45, .55, gustN);

  vec4 w1 = sampleLeanSlope((q + vec2(wt * .18, wt * .76)) / 13.0);
  vec4 w2 = sampleLeanSlope((rot1 * q + vec2(wt * .50, wt * .20)) / 5.2);
  vec4 w3 = sampleLeanSlope((rot2 * q + vec2(-wt * .30, wt * .26)) / 1.95);
  vec4 w4 = sampleLeanSlope((rot1 * (rot2 * q) + vec2(wt * .22, -wt * .34)) / .78);

  // Rotate cascade 2, 3 & 4 gradients back into coast frame
  vec2 g2 = vec2(.8253 * w2.x + .5646 * w2.y, -.5646 * w2.x + .8253 * w2.y);
  vec2 g3 = vec2(.4536 * w3.x - .8912 * w3.y,  .8912 * w3.x + .4536 * w3.y);
  vec2 g4 = vec2(-.1287 * w4.x - .9917 * w4.y, .9917 * w4.x - .1287 * w4.y);

  // Crisp, tactile open-bay ripples & gleaming swell shoulders; swash edge calms smoothly over thin sand
  float swashCalm = smoothstep(.02, .26, depth);
  float farCalm = smoothstep(28., 120., range);
  float slopeK = .158 * gust * (.48 + .52 * swashCalm) * (1. - .16 * farCalm);
  float a1 = slopeK;
  float a2 = slopeK * .82;
  float a3 = slopeK * .68;
  float a4 = slopeK * .46;

  vec2 ripplesG = w1.xy * a1 + g2 * a2 + g3 * (a3 * near3) + g4 * (a4 * near4);
  // Dual-layer high-res 512px wet capillary micro-texture for gleaming liquid-glass realism up close & mid-bay
  vec4 ripples = texture2D(field, (rot1 * p) * vec2(.36, .28) + clock * vec2(-.042, .028) + eddy * .80);
  vec4 capillary = texture2D(field, (rot2 * p) * vec2(1.24, 1.58) + ripples.rg * .34 - clock * vec2(.032, .088));
  vec4 capFine = texture2D(field, p * vec2(2.65, 2.25) + capillary.rg * .26 + clock * vec2(.048, -.062));
  vec2 nA = texture2D(waterNormal, (rot1 * p) * vec2(.135, .195) + eddy + clock * vec2(-.016, -.048)).xy - .5;
  vec2 gW = ripplesG + (nA * .20 * (1. - .44 * farCalm)
          + ((capillary.rg - .5) * .16 + (capFine.rg - .5) * .10) * nearDetail) * antiAlias;

  // Unresolved slope variance from LEAN mips + screen-space derivative AA (Kaplanyan & Hoffman)
  vec2 v1 = max(w1.zw - w1.xy * w1.xy, vec2(0.));
  vec2 v2 = max(w2.zw - w2.xy * w2.xy, vec2(0.));
  vec2 v3 = max(w3.zw - w3.xy * w3.xy, vec2(0.));
  vec2 v4 = max(w4.zw - w4.xy * w4.xy, vec2(0.));
  float variance = (v1.x + v1.y) * a1 * a1 + (v2.x + v2.y) * a2 * a2
                 + ((v3.x + v3.y) * near3 + (1. - near3)) * a3 * a3
                 + ((v4.x + v4.y) * near4 + (1. - near4)) * a4 * a4;
  vec2 dG = fwidth(gW);
  float aa = min(dot(dG, dG), .072);
  float varAll = variance + aa * .42;
  vec2 gR = gW / (1. + aa * 82.);

  vec3 N = normalize(vec3(-slope.x + gR.x, 1., -slope.y + gR.y));
  float alpha2 = .00078 + varAll * 1.88;

  float ndv = max(dot(N, V), 1e-4);
  float fresnel = waterFresnel(ndv, 1.333);

  // Tidewater roughness-filtered reflection tilt: unresolved rough facets tilt reflection toward darker sky!
  vec3 Rraw = reflect(-V, N);
  float Rup = max(Rraw.y, .004) + sqrt(varAll) * 1.18 * (1. - max(Rraw.y, 0.));
  vec3 refl = normalize(vec3(Rraw.x, Rup, Rraw.z));

  // Deep nocturnal obsidian-cyan marine sky reflection with mystical cyan horizon aura & lunar halo
  float elevation = max(0., refl.y);
  vec3 skyRefl = mix(vec3(.009, .056, .088), vec3(.0014, .010, .024), smoothstep(0., .56, elevation));
  vec3 panoRefl = sampleNightSky(panorama, vec3(refl.x, max(.01, refl.y), refl.z));
  skyRefl = mix(skyRefl, panoRefl * vec3(.18, .44, .62), .52);
  skyRefl += aurora(refl, clock) * .75;
  skyRefl += vec3(.005, .086, .128) * exp(-5.6 * elevation);
  skyRefl += vec3(.085, .24, .34) * exp(-5.6 * length(refl - moon));
  skyRefl += vec3(.34, .54, .68) * exp(-30. * length(refl - moon));
  skyRefl = mix(vec3(.006, .034, .056) * .58, skyRefl, smoothstep(-.12, .08, Rraw.y));

  // ================= TIDEWATER VOLUMETRIC NEON-CYAN WATER OPTICS ALONG REFRACTED VIEW RAY =================
  vec3 Tr = refract(-V, N, 1. / 1.333);
  vec3 Tv = normalize(vec3(Tr.x, min(Tr.y, -.08), Tr.z));
  float worldDepth = depth * SEA_SCALE;
  float pathLen = worldDepth / max(-Tv.y, .08);

  // Refracted wet sand bed + luminous flowing underwater cyan caustics in clear shallows
  vec2 refractUV = (p + Tv.xz * min(depth, .55) * .65) * .56;
  vec3 bedSand = texture2D(sandColor, refractUV).rgb * vec3(.026, .064, .092);
  float causticA = texture2D(field, (p + Tv.xz * depth * .45) * .50 + vec2(clock * .055, -clock * .068)).a;
  float causticB = texture2D(field, (rot1 * p + Tv.xz * depth * .35) * .76 - vec2(clock * .044, clock * .056)).a;
  float caustic = pow(clamp(causticA * causticB * 3.1, 0., 1.), 1.7) * exp(-worldDepth * .58);
  bedSand += vec3(.02, .24, .36) * caustic * (.45 + .55 * smoothstep(.04, .32, depth));

  // Spectral Beer-Lambert absorption tuned for mystical Neon-Cyan optical clarity (matches Exchange Neon Night!)
  vec3 sigA = vec3(.78, .095, .072);
  vec3 sigS = vec3(.004, .054, .072);
  vec3 sigT = sigA + sigS;
  vec3 Tview = exp(-sigT * pathLen);

  vec3 Ls = -refract(-moon, vec3(0., 1., 0.), 1. / 1.333);
  float muS = max(Ls.y, .12);
  float muV = max(-Tv.y, .15);
  vec3 moonIn = vec3(.12, .44, .60) * (1. - waterFresnel(max(moon.y, .02), 1.333));
  vec3 kMoon = sigT * (1. + muV / muS);
  vec3 kAmb  = sigT * (1. + muV / .72);
  float hgPhase = waterPhaseHG(dot(Tv, Ls), .76) * .78 + .034;
  vec3 inMoon = moonIn * sigS * hgPhase * (1. - exp(-kMoon * pathLen)) / kMoon;
  vec3 inAmb  = vec3(.008, .088, .132) * sigS * .82 * (1. - exp(-kAmb * pathLen)) / kAmb;
  vec3 deepFloor = vec3(.0014, .019, .034) + vec3(.0032, .018, .028) * currents.b;
  vec3 bodyColor = max(bedSand * Tview + inMoon + inAmb, deepFloor * (1. - Tview.b));

  // ---- LAYERED MYSTICAL NEON-CYAN SUBSURFACE LUMINESCENCE & CAUSTIC VEINS ACROSS THE ENTIRE BAY ----
  // 1) Ethereal flowing underwater cyan silk currents & delicate caustic veins spanning open bay -> shore!
  float bayFade = 1. - smoothstep(85., 260., range);
  float auraA = .5 + .5 * sin(p.x * .078 - clock * .38 + sin(p.y * .062 + clock * .20) * 1.9);
  float auraB = .5 + .5 * sin(p.y * .086 + clock * .32 + cos(p.x * .070 - clock * .18) * 1.6);
  float auraSilk = smoothstep(.18, .88, auraA * .55 + auraB * .45);
  float veinA = .5 + .5 * sin(p.x * .26 - p.y * .14 - clock * .68 + gR.x * 16.);
  float veinB = .5 + .5 * sin(p.x * .19 + p.y * .24 - clock * .54 + gR.y * 16.);
  float causticVeins = pow(veinA * veinB, 2.2) * (1. - smoothstep(32., 145., range));
  float rippleSlopeMag = clamp(length(gR) * 5.2 + length(slope) * 1.8, 0., 1.);

  vec3 bayCyanGlow = vec3(.002, .105, .165) * (.18 + .72 * auraSilk)
                   + vec3(.014, .48, .66) * causticVeins * .34 * (.50 + .70 * auraSilk)
                   + vec3(.022, .56, .74) * smoothstep(.12, .85, rippleSlopeMag) * (.10 + .18 * auraSilk);
  bodyColor += bayCyanGlow * bayFade * (.32 + .28 * smoothstep(.04, .45, depth));

  // 2) Dramatic nearshore bioluminescent electric-cyan surge inside rolling swells & steep wave faces!
  float bioBand = 1. - smoothstep(32., 62., shoreRange);
  float nearShore = pow(1. - smoothstep(28., 68., shoreRange), 1.05);
  vec3 scatterDir = normalize(-moon + N * .44);
  float backLight = pow(clamp(dot(V, scatterDir), 0., 1.), 2.2);
  float concaveFace = smoothstep(.04, .48, -slope.y) * smoothstep(.14, .82, crestDetail.y);
  float crestGlow = smoothstep(.18, .90, crestDetail.x) * (.38 + .62 * crestDetail.y);
  float thinPeak = clamp((point.y + .90) * 1.15 + crestDetail.x * .62, 0., 1.) * smoothstep(.05, .44, length(slope));
  float swellTurbulence = smoothstep(.16, .84, currents.b * .55 + ripples.b * .45) * bioBand;
  float bloom = texture2D(field, p * vec2(.038, .052) + vec2(clock * .014, -clock * .010)).b;
  float flare = smoothstep(.28, .82, bloom * .70 + currents.b * .30);
  float pulse = .80 + .38 * flare;
  vec3 bioTeal = vec3(.003, .24, .40);
  vec3 bioCyan = vec3(.018, .64, .96);
  float glowDepth = .48 + .52 * smoothstep(.0, .65, thinPeak + crestGlow * .5);
  vec3 sssColor = bioTeal * (swellTurbulence * .32 + concaveFace * .48) * (.70 + .40 * flare) * glowDepth
                + bioCyan * (crestGlow * (.32 + .62 * backLight) + thinPeak * (.08 + .20 * backLight)) * (.38 + .62 * bioBand) * pulse;
  float heightGlow = .34 + .66 * smoothstep(-.88, -.18, point.y);
  sssColor *= heightGlow * (.18 + .82 * nearShore);
  bodyColor += sssColor;

  // Balanced Fresnel lets the deep obsidian-cyan water & glowing silk shine through across the entire bay
  // while crisp mirror reflections & lunar highlights dance over grazing wave facets!
  vec3 col = mix(bodyColor, skyRefl, clamp(fresnel * .82 + .018, 0., .94));

  // Subtle sculptural crest/trough liquid contrast (enhances wet 3D wave texture across open bay & surf!)
  float liquidRelief = .88 + .24 * smoothstep(-.16, .22, gR.y + ripples.b * .25 - .12);
  col *= liquidRelief;

  // Tidewater microfacet GGX + Smith visibility silvery-cyan moonlight glints (달빛 윤슬)
  vec3 H = normalize(moon + V);
  float ndh = max(dot(N, H), 0.);
  float ndl = max(dot(N, moon), 0.);
  float specMicro = waterDGGX(ndh, alpha2) * waterVSmith(ndl, ndv, alpha2) * waterFresnel(max(dot(V, H), 0.), 1.333) * ndl;
  float specBroad = waterDGGX(ndh, .020 + varAll * 1.75) * waterVSmith(ndl, ndv, .020 + varAll * 1.75) * ndl * .10;
  float broadPath = pow(max(dot(normalize(vec2(refl.x, refl.z)), normalize(vec2(moon.x, moon.z))), 0.), 18.);
  float liquidShoulder = smoothstep(.22, .76, crestDetail.x) * (1. - smoothstep(.78, .98, crestDetail.x)) * fresnel * (.48 + .52 * ndl);
  // Subtle sky & starlight-driven liquid diamond glints across the entire bay (wet gleaming ripple texture everywhere!)
  vec3 Hsky = normalize(normalize(vec3(0., .55, -.84)) + V);
  float bayGlitter = waterDGGX(max(dot(N, Hsky), 0.), alpha2 * 1.05) * .017 * fresnel * gust * (1. - .38 * farCalm);
  float starSparkle = pow(max(dot(N, normalize(vec3(-.28, .66, -.70) + V)), 0.), 260.) * fresnel * gust * (1. - .45 * farCalm);
  col += vec3(.80, 1.08, 1.26) * min(specMicro * .084 + specBroad, 2.30);
  col += vec3(.34, .84, 1.08) * liquidShoulder * .46;
  col += vec3(.22, .70, .92) * broadPath * fresnel * (.076 + .062 * currents.b) * smoothstep(.0, .18, ndv) * (1. - .40 * farCalm);
  col += vec3(.46, .98, 1.22) * min(bayGlitter, .62) + vec3(.74, 1.04, 1.32) * starSparkle * .55;

  // Subtle warm architectural spill light from our panoramic glass lounge onto the nearest wet swash!
  float loungeDist = max(0., -p.y - 7.5);
  float loungeX = exp(-pow(p.x / 10.5, 2.));
  float warmSpill = exp(-loungeDist * .36) * loungeX * (1. - smoothstep(.0, 1.4, depth));
  col += vec3(.24, .14, .068) * warmSpill * (.18 + .58 * fresnel);

  // The headland lighthouse's turning beam sweeping a warm glitter path across the bay.
  col += beaconOnSea(point * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), N, V, fresnel);

  // ================= HIGH-RES LIVING SURFACE FOAM: 3-layer shearing advection + bubbly relief =================
  float cycle = atan(sin(crestDetail.z), cos(crestDetail.z));
  float swashVel = crestDetail.w;
  float runupState = smoothstep(-.15, .65, swashVel);
  float backwashState = smoothstep(-.10, .75, -swashVel) * (1. - smoothstep(1.2, 7.5, shoreRange));

  // Foam rides the broken wave: surges shoreward on bore impact, curls along cusp eddies, and stretches
  // seaward into delicate lacy spiderweb strands during backwash without ever jumping on phase wrap.
  float age = max(cycle, 0.) / .96;
  float carry = 1.95 * (1. - exp(-age / 1.02)) * (1. - smoothstep(2.20, 3.10, cycle));
  float shearX = .18 * sin(p.y * .24 + clock * .55) + .10 * cos(p.x * .31 - clock * .42);
  vec2 flowP = p - vec2(shearX, carry) + eddy * 3.4;
  vec2 flowB = mat2(.80, -.60, .60, .80) * (p - vec2(-shearX * .65, carry * .76)) + eddy.yx * 2.7 + vec2(clock * .06, -clock * .04);
  vec2 flowC = mat2(.54, .84, -.84, .54) * (p - vec2(shearX * .4, carry * .52)) + vec2(-clock * .09, clock * .07);

  // Multi-scale crisp foam structure (512px frothy lace + baked FFT loop + counter-drifting micro-bubble fizz!)
  float hA = texture2D(foamLoop, flowP / 14.8).r;
  float hB = texture2D(foamLoop, flowB / 24.5 + vec2(.37, .11)).r;
  float bakedH = hA * .66 + hB * .34;
  float cellWall = texture2D(field, flowP * vec2(.24, .34)).a;
  float microWall = texture2D(field, flowB * .92).a;
  float ultraWall = texture2D(field, flowC * 2.15).a;
  float procH = cellWall * .54 + microWall * .32 + ultraWall * .14;
  float foamH = mix(procH, bakedH * .82 + (cellWall * .60 + ultraWall * .40) * .18, foamReady);
  // Broad patches of thicker and thinner foam; dynamic churning sections along each breaker.
  float macro = currents.b * .38 + bloom * .30 + texture2D(field, p * vec2(.090, .055) + vec2(clock * .009, -clock * .005)).b * .32;

  // How much foam each place should carry right now.
  float crestRow = smoothstep(.38, .88, crestDetail.x) * smoothstep(.14, .54, crestDetail.y);
  float tailRow = smoothstep(.0, .44, cycle) * (1. - smoothstep(1.35, 3.05, cycle)) * crestDetail.y;
  float wake = smoothstep(.05, .48, cycle) * (1. - smoothstep(1.08, 2.50, cycle)) * crestDetail.y;
  float foldLine = smoothstep(.54, .92, crestDetail.x) * smoothstep(.18, .58, crestDetail.y);
  vec2 densityUV = foamCoord(p);
  float inBounds = smoothstep(0., .04, densityUV.x) * smoothstep(0., .05, densityUV.y)
                 * (1. - smoothstep(.94, 1., max(densityUV.x, densityUV.y)));
  float carried = texture2D(density, densityUV).r * inBounds;
  float swashBand = (1. - smoothstep(.02, .52, depth)) * (1. - smoothstep(1.5, 6.2, shoreRange));
  float surfEnvelope = smoothstep(-.6, 1.2, shoreRange) * (1. - smoothstep(32., 48., shoreRange));
  // Residual: between breakers the surf zone keeps a living torn lace of draining foam strands.
  float residual = .52 * (1. - smoothstep(16., 44., shoreRange));
  float amount = crestRow * .82 + foldLine * .32 + tailRow * .80 + smoothstep(.08, .84, carried) * .58
               + residual + swashBand * (.46 + .36 * runupState) + backwashState * .32;
  amount *= smoothstep(.12, .62, macro) * 1.26 * (.35 + .65 * nearShore) * surfEnvelope;
  // Even the thickest breaker keeps open holes: foam never lies as a flat sheet.
  amount = .58 * (1. - exp(-2.25 * max(amount, 0.)));

  // On the sand the wash is only a thin film: the foam it carries spreads out
  // into a lace of strands and loose bubbles. As the backwash drains, the
  // films between bubbles pop, the holes widen and the lace disappears.
  float sandSheet = (1. - smoothstep(.02, .38, depth)) * (1. - smoothstep(2.5, 8.0, shoreRange));
  float drain = backwashState * smoothstep(.10, .90, 1. - runupState);
  float sandLace = .32 * (.55 + .45 * runupState) * (1. - .84 * drain);
  amount = mix(amount, sandLace, sandSheet);
  float popping = smoothstep(.28, .84, capillary.b * .65 + ultraWall * .35 + .55 * drain);

  // Packed bubbles scatter light at a breaking crest. As the crest passes,
  // thin films drain first in the cell interiors, leaving crisp connected strands.
  float fresh = clamp(foldLine + swashBand * runupState * .58, 0., 1.);
  float drained = (1. - fresh) * smoothstep(.15, .86, max(tailRow, carried) + residual);
  foamH += nearDetail * (.12 * fresh * (microWall * .65 + ultraWall * .35 - .28)
                       + drained * .32 * (cellWall * .74 + ultraWall * .26 - .44));
  // Strands along the bubble walls, broken organically where films have popped.
  float laceH = cellWall * .54 + microWall * .30 + ultraWall * .16 - .30 * popping * drain;
  foamH = mix(foamH, laceH, sandSheet * nearDetail);

  // Threshold the structure: lots of foam -> a sheet with holes; little -> crisp torn threads and specks.
  float edgeSoft = .024 + .075 * (1. - antiAlias) + .045 * (1. - nearDetail);
  // Threshold at the structure's quantile so 'amount' is the share of surface covered
  float level = .78 * pow(1. - amount, 1.3);
  float cover = smoothstep(level - edgeSoft, level + edgeSoft, foamH) * smoothstep(.02, .12, amount);
  float thick = clamp((foamH - level) * 3.1, 0., 1.) * cover * (1. - .78 * sandSheet);
  // Wet halo: water just outside the foam is darkened (bubbles under the surface, soaked film).
  float halo = smoothstep(level - edgeSoft * 3.4, level - edgeSoft, foamH) * (1. - cover) * smoothstep(.05, .3, amount);

  // Under-surface glow: plankton light in the turbulent water beneath breaking foam.
  float submergedPlume = clamp(wake * .60 + smoothstep(.10, .72, carried) * .62 + foldLine * .50 + crestDetail.x * .30 * bioBand, 0., 1.)
                       * (.40 + .60 * macro) * nearDetail * (1. - smoothstep(34., 50., shoreRange));
  vec3 plumeCol = (vec3(.012, .38, .62) * (.72 + .46 * ndl) + vec3(.02, .14, .22) * macro) * pulse * heightGlow;
  col = mix(col, mix(plumeCol, skyRefl, fresnel * .42), submergedPlume * .50 * (.20 + .80 * nearShore));

  // Deep trough shadow under the curling lip.
  float troughShade = smoothstep(-.92, -.18, cycle) * (1. - smoothstep(-.06, .28, cycle)) * crestDetail.y * (.55 + .45 * macro);
  col *= (1. - .50 * troughShade);
  col *= 1. - .34 * halo;

  // Swash: the thin leading sheet on the sand, its lip, and the contact meniscus.
  float fizzMicro = capillary.b;
  float rimThickness = mix(.14, .34, runupState);
  float swashRim = smoothstep(.002, .022, depth) * (1. - smoothstep(.055, rimThickness, depth));
  float swashEdge = swashRim * (.45 + .55 * smoothstep(.25, .75, foamH)) * (.64 + .56 * runupState);
  swashEdge *= 1. - .75 * drain;
  float meniscus = smoothstep(.002, .016, depth) * (1. - smoothstep(.020, .056, depth));
  vec3 meniscusN = normalize(N + vec3(0., .28, .75 * meniscus));
  float meniscusSpec = pow(max(0.0001, dot(meniscusN, H)), 96.) * meniscus * (.52 + .48 * runupState);
  float swashShadow = smoothstep(.002, .034, depth) * (1. - smoothstep(.034, .125, depth)) * clamp(swashEdge, 0., 1.) * .44;
  col *= (1. - swashShadow);

  // Foam surface: a raised, bubbly, effervescent layer with ultra-crisp micro-bubble relief.
  float relief = .082 * thick + .026 * cellWall + .014 * ultraWall;
  // Reconstruct the height gradient in the surface tangent plane, so the
  // same bubble edge stays moonlit as the viewer turns or changes zoom.
  vec3 dx = dFdx(point), dy = dFdy(point);
  vec3 tx = cross(dy, N), ty = cross(N, dx);
  float det = dot(dx, tx);
  vec3 grad = (tx * dFdx(relief) + ty * dFdy(relief)) * sign(det) / max(abs(det), .00001);
  vec3 foamN = normalize(N - grad / (1. + length(grad)));
  float foamMoon = max(dot(foamN, normalize(moon + vec3(0., .38, 0.))), 0.);
  float foamRim = pow(max(0.0001, 1. - clamp(dot(foamN, V), 0., 1.)), 2.0);
  float bubblePacking = smoothstep(.12, .82, thick + fresh * .26);
  // Thin foam is translucent and glows cyan; thick foam is bright icy white-cyan on top.
  vec3 thinTone = mix(vec3(.012, .11, .19), vec3(.08, .39, .52), smoothstep(.10, .70, thick + .25 * amount)) * pulse;
  vec3 thickTone = mix(vec3(.18, .48, .61), vec3(.65, .86, .94), smoothstep(.35, .95, thick)) * (.90 + .30 * flare);
  vec3 foamCol = mix(thinTone, thickTone, bubblePacking);
  foamCol *= (.70 + .34 * foamMoon + .22 * foamRim) * (.86 + .26 * foamH);
  foamCol += vec3(.12, .08, .05) * warmSpill * (.30 + .40 * thick);
  foamCol += vec3(.24, .76, 1.12) * pow(max(0.0001, dot(foamN, H)), 58.) * (thick * .38 + swashRim * .35);
  float foamAlpha = clamp(cover * (.36 + .57 * bubblePacking + .12 * cellWall) + swashEdge * .85, 0., .96);
  col = mix(col, foamCol, foamAlpha * nearDetail);
  // Plankton light spilling from the foam into the water around it (feeds the bloom pass).
  col += vec3(.01, .36, .66) * cover * (.25 + .55 * thick) * .80 * nearDetail;
  col += vec3(.005, .10, .19) * nearShore * smoothstep(.15, .6, amount) * nearDetail;
  float irregularFine = foamH;
  // Electric cyan-blue bioluminescent edge sparkle right along the shoreline & curving bay
  float distantShoreGlow = (1. - smoothstep(.02, .34, depth)) * smoothstep(.02, .22, rawDepth + .04) * smoothstep(14., 42., range) * (1. - smoothstep(65., 145., range));
  col += vec3(.10, .86, 1.28) * (meniscusSpec * .58 + distantShoreGlow * .82 * pulse);

  float fog = smoothstep(95., 315., range);
  col = mix(col, vec3(.009, .042, .066), fog * .80);

  // Crisp frothy shore-impact lip edge (stays bold & visible when slamming in, dissolves organically on retreat!)
  float edgeNoise = (fizzMicro - .5) * .022 + (irregularFine - .5) * .014;
  float edgeAlpha = smoothstep(-.012, .038, rawDepth + edgeNoise + clamp(swashEdge, 0., 1.) * .042) * (1. - smoothstep(.12, .55, landBlock));
  if (edgeAlpha < .004) discard;

  gl_FragColor = vec4(col, edgeAlpha);
  ${finishColor}
}`;

function waterGrid(segments: number) {
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const points = geometry.attributes.position;
  // Smooth high-density vertex allocation across the entire surf zone for fluid curved wave lines
  const remapX = (v: number) => Math.sign(v) * (20 * Math.abs(v) + 1100 * Math.pow(Math.abs(v), 5.6));
  const remapZ = (v: number) => Math.sign(v) * (15 * Math.abs(v) + 1100 * Math.pow(Math.abs(v), 5.9));
  for (let i = 0; i < points.count; i++) {
    points.setXYZ(i, remapX(points.getX(i)), -1.45, remapZ(points.getZ(i)) - 12.6);
  }
  geometry.computeBoundingSphere();
  return geometry;
}

function coast(
  field: THREE.DataTexture,
  sandColor: THREE.Texture,
  sandNormal: THREE.Texture,
  sandArm: THREE.Texture,
  shoreFoam: THREE.Texture,
  panorama: THREE.Texture,
  density: { value: THREE.Texture },
) {
  // Deep enough inland to carry the beach all the way back under the raised lounge.
  const geometry = new THREE.PlaneGeometry(160, 72, 144, 96);
  geometry.rotateX(-Math.PI / 2);
  const sand = new THREE.ShaderMaterial({
    uniforms: {
      field: { value: field },
      moon: { value: moonDirection },
      sandColor: { value: sandColor },
      sandNormal: { value: sandNormal },
      sandArm: { value: sandArm },
      shoreFoam: { value: shoreFoam },
      panorama: { value: panorama },
      density,
    },
    vertexShader: `
      varying vec3 point;
      varying vec3 surfNormal;
      ${coastProfile}
      void main(){
        float x = position.x;
        float z = position.z + 10.0;
        float y = bed(x, z);
        float eps = .14;
        float dx = (bed(x + eps, z) - bed(x - eps, z)) / (2. * eps);
        float dz = (bed(x, z + eps) - bed(x, z - eps)) / (2. * eps);
        surfNormal = normalize(vec3(-dx, 1., -dz));
        point = vec3(x, y, z);
        gl_Position = projectionMatrix * viewMatrix * vec4(point * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), 1.);
      }`,
    fragmentShader: `
      uniform sampler2D field;
      uniform sampler2D sandColor;
      uniform sampler2D sandNormal;
      uniform sampler2D sandArm;
      uniform sampler2D shoreFoam;
      uniform sampler2D panorama;
      uniform sampler2D density;
      uniform vec3 moon;
      varying vec3 point;
      varying vec3 surfNormal;
      ${coastProfile}
      ${nightPhoto}
      ${foamCoordinates}
      void main() {
        vec3 V = normalize(((cameraPosition + vec3(0., SEA_DROP, SEA_PUSH)) / SEA_SCALE) - point);
        float distanceToWater = point.z - shore(point.x);

        // Multi-scale tactile coastal sand (GPU-cached fastFbm cuts ALU by ~65% while sharpening detail!)
        vec4 grit = texture2D(field, point.xz * .52);
        vec4 fineGrit = texture2D(field, point.xz * 4.6 + grit.rg * .28);
        vec2 uv = point.xz * .85 + (grit.rg - .5) * .08;

        vec3 sColor = texture2D(sandColor, uv).rgb * .62
                    + texture2D(sandColor, uv * .36 + vec2(.31, .53)).rgb * .24
                    + texture2D(sandColor, uv * 2.45 + vec2(.17, .64)).rgb * .14;
        vec3 sArm = texture2D(sandArm, uv).rgb;
        vec2 gNor = texture2D(sandNormal, uv).rg - .5;
        vec2 mNor = texture2D(sandNormal, uv * 3.1 + .09 * grit.rg).rg - .5;

        // Wave-carved tidal sand ripples running organically parallel to the curved shoreline
        float macroSand = fastFbm(field, point.xz * vec2(.85, 1.35));
        float ripplePhase = distanceToWater * 9.6 + macroSand * 4.4;
        float rippleSlope = cos(ripplePhase) * .15 * smoothstep(-.2, .9, distanceToWater) * (1. - smoothstep(2.2, 5.8, distanceToWater));
        // Subtle seaward drainage rills etched by receding backwash
        float rillSlope = sin(point.x * 5.8 + grit.b * 4.2) * .085 * (1. - smoothstep(.0, 2.4, distanceToWater));

        // Scattered dark wet coastal pebbles & shell grit along the tideline & dry upper berm
        float pebbleSpot = smoothstep(.72, .88, fineGrit.b * .56 + grit.a * .48);
        float pebbleBand = smoothstep(-.4, .6, distanceToWater) * (1. - smoothstep(3.2, 7.5, distanceToWater));
        float pebbles = pebbleSpot * pebbleBand;

        vec2 dUV = foamCoord(point.xz);
        float inB = smoothstep(0., .04, dUV.x) * smoothstep(0., .05, dUV.y)
                  * (1. - smoothstep(.94, 1., max(dUV.x, dUV.y)));
        vec2 hist = texture2D(density, clamp(dUV, .002, .998)).rg * inB;
        float washed = hist.r;
        float swashWet = hist.g;

        // Crisp scalloped mirror-wet tideline separating obsidian glossy wet sand from dry matte sand
        float landBlock = westLandMask(point.x, point.z);
        float cuspLine = (macroSand - .5) * 1.15;
        float tideWet = 1. - smoothstep(.06, 1.95, distanceToWater + cuspLine + grit.b * .32 - 1.45 * max(washed * .85, swashWet * .95));
        float wet = clamp(max(tideWet, swashWet * .98), 0., 1.) * (1. - landBlock);
        float filmGloss = smoothstep(.26, .86, wet);
        // Crisp dark moisture absorption rim right along the high-water soak line
        float soakRim = smoothstep(.14, .44, wet) * (1. - smoothstep(.48, .82, wet));

        // Mirror-thin water film smooths micro-sand while preserving tidal ripples & wet pebbles
        float bumpScale = mix(1.22, .34, filmGloss);
        vec3 N = normalize(surfNormal + vec3(
          (gNor.x * .92 + mNor.x * .44) * bumpScale + rillSlope + (fineGrit.r - .5) * pebbles * 1.1,
          0.,
          (gNor.y * .92 + mNor.y * .44) * bumpScale + rippleSlope + (fineGrit.g - .5) * pebbles * 1.1
        ));

        float ndl = max(dot(N, moon), 0.);
        float ao = mix(.72, 1.0, sArm.r) * (1. - .22 * pebbles);
        // Dark grey-blue coastal sand and gravel, never ochre: keep the grain, drop the hue.
        float sandLum = dot(sColor, vec3(.30, .55, .15));
        vec3 dryAlbedo = vec3(sandLum) * vec3(.105, .118, .135);
        vec3 wetAlbedo = sColor * vec3(.026, .040, .062);
        vec3 baseSand = mix(dryAlbedo, wetAlbedo, wet);
        baseSand = mix(baseSand, baseSand * vec3(.36, .40, .46), pebbles * .72);
        baseSand *= (1. - .24 * soakRim);
        vec3 col = baseSand * (.54 + .46 * ndl) * ao * (.82 + .20 * grit.b + .12 * fineGrit.b);

        float ndv = max(dot(N, V), .001);
        float fresnel = .025 + .975 * pow(1. - ndv, 3.8);
        vec3 refl = reflect(-V, N);
        vec3 skyRefl = mix(vec3(.022, .042, .076), vec3(.003, .009, .026), smoothstep(0., .58, max(0., refl.y)));
        skyRefl = mix(skyRefl, sampleNightSky(panorama, vec3(refl.x, max(.01, refl.y), refl.z)) * vec3(.25, .40, .58), .54);
        skyRefl += vec3(.095, .155, .25) * exp(-6.0 * length(refl - moon));

        // Clean obsidian mirror-wet reflection (no blurry low-res grey haze band!)
        col = mix(col, skyRefl, filmGloss * clamp(fresnel * .90 + .06, 0., .88));

        vec3 H = normalize(moon + V);
        float ndh = max(dot(N, H), 0.);
        float sheen = pow(ndh, mix(24., 165., filmGloss)) * mix(.08, .74, filmGloss);
        col += vec3(.72, .84, 1.02) * sheen * (0.32 + 0.68 * fresnel);

        // Micro-crystalline quartz sand sparkle & wet pebble glints
        vec3 grainN = normalize(N + vec3(fineGrit.r - .5, .15, fineGrit.g - .5) * 1.4);
        float quartzGlint = pow(max(dot(grainN, H), 0.), 118.) * (.35 + .65 * wet) * smoothstep(.56, .92, fineGrit.b);
        col += vec3(.86, .93, 1.06) * quartzGlint * .52;

        // Warm architectural glass lounge spill light skimming across the mirror-wet sand & tidal ripples!
        float loungeDist = max(0., -point.z - 7.5);
        float loungeX = exp(-pow(point.x / 10.5, 2.));
        float warmSpill = exp(-loungeDist * .34) * loungeX;
        float rippleCatch = .65 + .55 * max(dot(N, normalize(vec3(0., .45, 1.))), 0.);
        col += vec3(.30, .18, .085) * warmSpill * (.18 + .58 * filmGloss * fresnel) * rippleCatch;

        // Bioluminescent electric-cyan surf bounce & glowing stranded micro-bubbles on mirror-wet sand
        float bioSandBounce = (1. - smoothstep(-.2, 2.8, distanceToWater)) * filmGloss * (1. - landBlock);
        col += vec3(.018, .28, .44) * bioSandBounce * (.35 + .65 * fresnel);

        vec2 sandFoam = texture2D(shoreFoam, point.xz * vec2(.42, .54) + grit.rg * .16).rg;
        float laceFiligree = smoothstep(.46, .84, sandFoam.x * .56 + fineGrit.a * .46 + grit.a * .24);
        float bubblePatch = smoothstep(.28, .78, washed) * smoothstep(.38, .76, macroSand * .62 + grit.b * .38);
        float stranded = bubblePatch * laceFiligree * (1. - smoothstep(-.2, 1.85, distanceToWater)) * (1. - landBlock);
        vec3 strandedCol = vec3(.14, .92, 1.24) + vec3(.12, .08, .04) * warmSpill;
        col = mix(col, strandedCol, stranded * .62);

        gl_FragColor = vec4(col, 1.);
        ${finishColor}
      }`,
  });
  const mesh = new THREE.Mesh(geometry, sand);
  mesh.renderOrder = -8;
  return mesh;
}

/**
 * Fluid, smoothly shaded 3D breaking-wave foam rollers (zero angular polygon facets!).
 * Uses smooth low-frequency curved geometry + analytical vertex normals while delegating
 * all fine frothy whitewater breakup to pixel-resolution shaders & filmed foam textures.
 */
function rollingSurf(
  clock: { value: number },
  field: THREE.DataTexture,
  foam: THREE.Texture,
  whitewater: THREE.Texture,
  phaseOffset: number,
  zScale: number,
  speedMul: number,
  freqZ: number,
  shoreImpactMode = false,
) {
  const geometry = new THREE.PlaneGeometry(42, 1, 192, 18);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      clock,
      field: { value: field },
      foam: { value: foam },
      whitewater: { value: whitewater },
      moon: { value: moonDirection },
      phaseOffset: { value: phaseOffset },
      zScale: { value: zScale },
      speedMul: { value: speedMul },
      freqZ: { value: freqZ },
      shoreMode: { value: shoreImpactMode ? 1.0 : 0.0 },
    },
    vertexShader: `
      uniform float clock, phaseOffset, zScale, speedMul, freqZ, shoreMode;
      varying vec3 point, surfNormal;
      varying vec2 stripe;
      varying float activeWave, barrelCavity;
      ${coastProfile}
      void main(){
        float x = position.x;
        float xWarp = .76 * sin(x * .16) + .38 * sin(x * .36 + clock * .14);
        float phase = xWarp + clock * (.96 * speedMul) + .20 * sin(clock * .38) + phaseOffset;
        float distance = mod(-phase, 6.2831853) / freqZ - shoreMode * 1.15;
        float section = smoothstep(.12, .86, .62 + .30 * sin(clock * .34 - x * .14 + phaseOffset)
                                               + .24 * sin(x * .32 + clock * .42));
        float envStart = mix(-.5, -1.35, shoreMode);
        float envPeak  = mix(1.45, .15, shoreMode);
        float height = (.78 + .20 * sin(x * .24 + phaseOffset)) * section * smoothstep(envStart, envPeak, distance) * zScale;
        float breakZone = shoreMode > .5
          ? (smoothstep(-1.15, -.15, distance) * (1. - smoothstep(1.15, 2.85, distance)))
          : (smoothstep(.35, 1.45, distance) * (1. - smoothstep(3.8, 7.6, distance)));
        float crashAge = 1. - smoothstep(.8, 5.2, distance);
        activeWave = breakZone * smoothstep(.16, .76, section);

        float t = uv.y;
        float turnover = sin(t * 3.1415926);
        barrelCavity = smoothstep(.18, .55, t) * (1. - smoothstep(.62, .95, t)) * (1. - crashAge * .45);

        // Smooth fluid rolling crest arch pitching passionately shoreward (or exploding into a tumbling shore bore!)
        float gentleSwell = (.11 * sin(x * .85 + clock * 1.9 + phaseOffset)
                           + .050 * cos(x * 1.75 - clock * 2.4)) * turnover;
        float baseElev = shoreMode > .5 ? (bed(x, shore(x) - distance) + .04) : -.96;
        float archY = shoreMode > .5
          ? (height * (.24 + (turnover * .68 - pow(t, 1.75) * .38) * breakZone) + gentleSwell * .85)
          : (height * (.66 + (turnover * .46 - pow(t, 1.85) * .54) * breakZone) + gentleSwell);
        float archZ = height * (.30 + breakZone * (turnover * .58 + t * (shoreMode > .5 ? 1.15 : .82)));

        // Analytical smooth surface normal along the curved barrel (eliminates flat-shaded triangle facets!)
        float dArchYdt = height * (3.1415926 * cos(t * 3.1415926) * .48 - 1.85 * pow(max(t, .001), .85) * .48) * breakZone;
        float dArchZdt = height * (3.1415926 * cos(t * 3.1415926) * .48 + .85) * breakZone;
        vec3 tanT = normalize(vec3(0., dArchYdt, max(.05, dArchZdt)));
        float dShoreDx = -.023 + .68 * .172 * cos(x * .172 + .72) + .31 * .40 * cos(x * .40 - 1.3);
        vec3 tanX = normalize(vec3(1., .08 * cos(x * .85 + clock * 1.9 + phaseOffset), dShoreDx));
        surfNormal = normalize(cross(tanT, tanX));
        if (surfNormal.y < -.4) surfNormal = -surfNormal;

        point = vec3(x, baseElev + archY, shore(x) - distance + archZ);
        activeWave *= (1. - smoothstep(.05, .45, westLandMask(point.x, point.z)));
        stripe = vec2(x, t);
        gl_Position = projectionMatrix * viewMatrix * vec4(point * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), 1.);
      }`,
    fragmentShader: `
      uniform float clock, phaseOffset;
      uniform vec3 moon;
      uniform sampler2D field;
      uniform sampler2D foam;
      varying vec3 point, surfNormal;
      varying vec2 stripe;
      varying float activeWave, barrelCavity;
      ${foamCoordinates}
      ${whitewaterAtlas}
      void main(){
        if (activeWave < .02) discard;
        float phaseSeed = phaseOffset * 3.7;

        // GPU-fast non-repeating irregular breakup along the breaking roller (never a uniform white band!)
        vec2 wWarp = vec2(
          fastFbm(field, vec2(stripe.x * .56 + clock * .14, stripe.y * 2.6 - clock * .36)),
          fastFbm(field, vec2(stripe.x * .86 - clock * .11, stripe.y * 3.8 + clock * .28) + vec2(4.7, 2.1))
        );
        float irregularBurst = fastFbm(field, vec2(stripe.x * .72, stripe.y * 3.1) + (wWarp - .5) * 3.8 - vec2(0., clock * .32));

        vec2 wUV = vec2(stripe.x * .20 + (wWarp.x - .5) * .65, stripe.y * .72 - clock * .11 + (wWarp.y - .5) * .25);
        vec4 breakup = texture2D(field, wUV);
        vec4 fineLace = texture2D(field, vec2(stripe.x * .62 + breakup.r * .30, stripe.y * 1.48 - clock * .20));
        vec2 captured = texture2D(foam, vec2(stripe.x * .24 + .22 * breakup.r, stripe.y * .86 - .080 * clock)).rg;

        // Dual phase-offset filmed foam samples so no horizontal mirror pattern ever appears
        float alongA = fract(stripe.x * .061 + wWarp.x * .52);
        float alongB = fract(stripe.x * .097 - wWarp.y * .48 + .31);
        float film = mix(
          filmedFoam(vec2(alongA, .20 + stripe.y * .74), clock * 1.04 + wWarp.x * 2.4),
          filmedFoam(vec2(alongB, .24 + stripe.y * .70), clock * 1.21 + 14.3),
          smoothstep(.25, .75, irregularBurst)
        );

        float frothDensity = breakup.b * .28 + captured.x * .30 + captured.y * .18 + film * .44 + fineLace.a * .32 + (irregularBurst - .42) * .52;
        float threads = smoothstep(.18, .86, frothDensity);

        // Organic frothy spray-lip curls fused seamlessly into the churning surf (zero solid whitewall!)
        float xFade = (1. - smoothstep(14.0, 20.0, stripe.x)) * (1. - smoothstep(11.6, 15.8, -stripe.x));
        float burstMask = smoothstep(.32, .82, irregularBurst * .88 + breakup.b * .34);
        float tailErode = smoothstep(.16 + .24 * (1. - irregularBurst), .48, stripe.y);
        float tipErode = 1. - smoothstep(.30 + .38 * irregularBurst + .16 * fineLace.b, .92, stripe.y);
        float opacity = activeWave * xFade * burstMask * tailErode * tipErode * (.18 + .82 * threads) * smoothstep(.26, .58, frothDensity);
        if (opacity < .010) discard;

        float relief = threads * .62 + fineLace.a * .38;
        vec3 rGrad = vec3(dFdx(relief), dFdy(relief), 0.);
        vec3 foamN = normalize(surfNormal + vec3((fineLace.r - .5) * .60 - rGrad.x * 6.8, (breakup.g - .5) * .40, (fineLace.g - .5) * .60 - rGrad.y * 6.8));
        vec3 V = normalize(((cameraPosition + vec3(0., SEA_DROP, SEA_PUSH)) / SEA_SCALE) - point);
        vec3 L = normalize(moon + vec3(0., .48, 0.));
        float ndl = max(dot(foamN, L), 0.);
        float topExposure = smoothstep(.14, .82, irregularBurst) * (1. - .46 * barrelCavity);
        float rimBacklight = pow(max(0.0001, 1. - abs(dot(foamN, V))), 2.1) * (.28 + .20 * (1. - stripe.y));

        // Night-glow roller: dark translucent water and moonlit froth; plankton light only where it churns.
        // Patches along the crest flare and fade over a few seconds, so no two breakers glow alike.
        float flare = smoothstep(.30, .78, fastFbm(field, vec2(stripe.x * .085 - clock * .045, clock * .060 + phaseSeed)));
        vec3 deepCavity = vec3(.008, .19, .35);
        vec3 moonFroth = vec3(.035, .76, 1.16);
        vec3 brightCrest = vec3(.36, 1.02, 1.32);

        vec3 color = mix(deepCavity, moonFroth, smoothstep(.10, .58, threads * .72 + topExposure * .38));
        color = mix(color, brightCrest, smoothstep(.52, .95, threads * .58 + ndl * .36 + topExposure * .36));
        color *= (.74 + .32 * ndl) * (.86 + .24 * irregularBurst) * (.78 + .40 * flare);

        float agitation = smoothstep(.42, .90, threads * .55 + irregularBurst * .40 + fineLace.a * .25) * (1. - .55 * barrelCavity);
        float sparks = smoothstep(.80, .97, fineLace.a * .55 + breakup.b * .45 + film * .20) * agitation;
        color += (vec3(.02, .30, .55) * agitation + vec3(.55, 1.05, 1.30) * sparks) * flare;
        color += vec3(.16, .76, 1.14) * rimBacklight * (.38 + .56 * threads);

        gl_FragColor = vec4(color, opacity * .54);
        ${finishColor}
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const sheet = new THREE.Mesh(geometry, material);
  sheet.frustumCulled = false;
  sheet.renderOrder = -6;
  return sheet;
}

/**
 * 3-species explosive coastal crash spray:
 *  - Dense boiling foam impact puffs erupting directly from slamming wave lips
 *  - Wind-sheared spindrift mist veils lifting & drifting offshore off tall crests
 *  - Crisp sparkling ballistic water droplets catching silver moonlight
 */
function coastalMist(random: () => number, clock: { value: number }, field: THREE.DataTexture, count: number) {
  const origin = Float32Array.from({ length: count * 3 }, random);
  const kind = Float32Array.from({ length: count }, random); // 0..0.38=crash puff, 0.38..0.68=spindrift mist, 0.68..1=sparkling droplet
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(origin, 3));
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: { clock, field: { value: field } },
    vertexShader: `
      attribute float aKind;
      uniform float clock;
      varying float alpha, seed, particleAge, vKind;
      ${coastProfile}
      void main() {
        float x = position.x * 44. - 22.;
        // 36% of particles erupt directly along the beach-impact collision line (-0.45..+2.0m)!
        bool isShoreImpact = position.z < .36;
        float initial = isShoreImpact ? (-.45 + (position.z / .36) * 2.45) : (.85 + ((position.z - .36) / .64) * 11.4);
        float family = isShoreImpact ? 0.0 : step(.60, position.y);
        float speed = mix(.96, 1.26, family);
        float bias = .76 * sin(x * .16) + .38 * sin(x * .36 + clock * .14) + .20 * sin(clock * .38);
        float oblique = -x * .19 + .54 * sin(x * .30 - clock * .16) + 2.1;
        float delay = initial * mix(.60, .88, family) + mix(bias, oblique, family);
        float seedTime = .36 * fract(sin((x + position.y) * 33.91) * 4129.);
        float cycle = mod(clock * speed + delay - seedTime, 6.2831853) / speed;

        bool isCrashPuff = aKind < .45;
        bool isSpindrift = aKind >= .45 && aKind < .72;
        float life = isCrashPuff ? (.82 + position.y * .58) : (isSpindrift ? (1.42 + position.y * .92) : (.62 + position.y * .50));
        float t = cycle - position.y * .24;

        float impact = .64 + .28 * sin(clock * .35 - x * .155) + .26 * sin(x * .39 + clock * .45);
        float shelf = isShoreImpact ? 1.0 : (smoothstep(-.85, 1.25, initial) * (1. - smoothstep(11., 22., initial)));
        float baseY = isShoreImpact ? (bed(x, shore(x) - initial) + .12) : (-.96 + shelf * impact * (1.32 + .30 * sin(x * .31)) * (1. - family * .20));

        // Explosive shore-impact splashes erupt upward & forward (+Z onto beach!) + offshore crest plumes!
        float upVel = isCrashPuff ? (2.35 + 3.15 * position.y) : (isSpindrift ? (1.25 + 2.10 * position.y) : (2.25 + 4.45 * pow(position.y, 1.45)));
        if (isShoreImpact) upVel *= .82;
        float gravity = isCrashPuff ? 2.65 : (isSpindrift ? .64 : 4.45);
        float driftX = (.55 - position.z) * t * (isSpindrift ? 3.2 : 2.6);
        float driftZ = isShoreImpact
          ? (t * (1.35 + position.y * 2.15)) // splashes surge shoreward onto wet sand on impact!
          : (isSpindrift ? (-t * (.68 + position.z * 1.15)) : (t * (.98 + position.z * 2.2)));

        vec3 p = vec3(x + driftX, baseY + t * upVel - gravity * t * t, shore(x) - initial + .34 + driftZ);
        vec4 v = viewMatrix * vec4(p * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), 1.);
        gl_Position = projectionMatrix * v;

        particleAge = clamp(t / life, 0., 1.);
        vKind = aKind;
        alpha = smoothstep(0., .07, t) * (1. - smoothstep(.32, 1., particleAge)) * smoothstep(.20, .78, impact) * shelf
              * (1. - smoothstep(.05, .50, westLandMask(p.x, p.z)));

        float baseSize = isCrashPuff
          ? (42. + (52. + 64. * position.z) * pow(particleAge, .68))
          : (isSpindrift
              ? (34. + (52. + 68. * position.z) * particleAge)
              : (6.5 + pow(position.y, 1.8) * (14. + 22. * position.z) * (1. - .30 * particleAge)));
        float maxPt = isCrashPuff ? 56. : (isSpindrift ? 50. : 12.);
        gl_PointSize = clamp(baseSize / max(1.8, -v.z), 1., maxPt);
        seed = position.z;
        if (t <= 0. || t > life) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: `
      uniform sampler2D field;
      varying float alpha, seed, particleAge, vKind;
      void main(){
        vec2 c = gl_PointCoord - .5;
        float r = length(c);
        if (r > .49) discard;
        float falloff = 1. - smoothstep(.0, .48, r);
        vec4 tex = texture2D(field, gl_PointCoord * .72 + vec2(seed, seed * 1.7));
        if (vKind < .45) {
          // Soft nocturnal cyan-blue crashing-wave spray billow (reduced white clipping)
          float puff = falloff * falloff * falloff * (.28 + .72 * smoothstep(.24, .78, tex.b * .65 + tex.a * .55));
          float topLit = smoothstep(.75, .15, gl_PointCoord.y);
          vec3 col = mix(vec3(.02, .48, .84), vec3(.34, 1.12, 1.50), topLit);
          gl_FragColor = vec4(col, alpha * puff * .50 * mix(1.0, .32, particleAge));
        } else if (vKind < .72) {
          // Gossamer nocturnal cyan-blue spindrift veil
          float mistA = alpha * falloff * falloff * falloff * (.35 + .65 * tex.b) * .30 * mix(1.0, .35, particleAge);
          gl_FragColor = vec4(.08, .72, 1.12, mistA);
        } else {
          // Crisp sparkling cyan-blue spray droplet
          float core = exp(-16. * r) * falloff;
          float glint = .48 * exp(-26. * length(gl_PointCoord - vec2(.34, .34))) * falloff;
          float dropA = alpha * (core * .84 + glint) * mix(.92, .42, particleAge);
          gl_FragColor = vec4(.24 + glint * .55, .98 + glint * .55, 1.38 + glint * .55, dropA);
        }
        ${finishColor}
      }`,
    transparent: true, depthWrite: false,
  });
  const mist = new THREE.Points(geometry, material);
  mist.frustumCulled = false;
  mist.renderOrder = -5;
  return mist;
}

/**
 * Luminous HDR nocturnal starfield with real postprocessing bloom, organic twinkling scintillation,
 * soft radial optical haloes, and delicate 4-point diffraction starlight crosses on first-magnitude hero stars.
 */
function stars(random: () => number, dpr: number) {
  const count = 2800;
  const vectors = new Float32Array(count * 3);
  const flux = new Float32Array(count);
  const temp = new Float32Array(count);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const angle = random() * Math.PI * 2;
    const h = Math.pow(random(), 0.85);
    const r = Math.sqrt(Math.max(0, 1 - h * h));
    vectors.set([r * Math.cos(angle), h, r * Math.sin(angle)], i * 3);
    // Natural astronomical magnitude curve: dense pinpoint stardust + rare radiant first-magnitude stars
    flux[i] = .10 + .90 * Math.pow(random(), 5.6);
    temp[i] = random();
    phase[i] = random() * Math.PI * 2;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(vectors, 3));
  geometry.setAttribute('flux', new THREE.BufferAttribute(flux, 1));
  geometry.setAttribute('temp', new THREE.BufferAttribute(temp, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { moon: { value: moonDirection }, clock: { value: 0 }, uDpr: { value: dpr } },
    vertexShader: `
      attribute float flux, temp, aPhase;
      uniform vec3 moon;
      uniform float clock, uDpr;
      varying float vFlux, vBright, vTemp;
      void main(){
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position.z = gl_Position.w * .99998;
        float hero = smoothstep(.74, .99, flux);
        float twinkle = .78 + .22 * sin(clock * (1.4 + 3.6 * temp) + aPhase)
                            + .10 * sin(clock * (4.1 + 2.8 * flux) + aPhase * 2.1);
        float baseSize = mix(1.25 + 1.1 * flux, 2.7 + 2.8 * hero, hero);
        gl_PointSize = clamp(baseSize * uDpr, 1.3, 14.5);
        float skyMask = smoothstep(.052, .19, position.y) * smoothstep(.060, .25, length(position - moon));
        vFlux = flux;
        vBright = flux * twinkle * skyMask;
        vTemp = temp;
      }`,
    fragmentShader: `
      varying float vFlux, vBright, vTemp;
      void main(){
        vec2 c = gl_PointCoord - .5;
        float r = length(c);
        if (r > .5) discard;
        float hero = smoothstep(.74, .99, vFlux);
        // Razor-sharp pinpoint core + whisper-soft optical glow halo + hairline 4-point diffraction cross on hero stars
        float core = exp(-r * mix(24.0, 42.0, hero));
        float halo = exp(-r * mix(9.0, 7.6, hero)) * (.14 + .22 * hero);
        float crossX = exp(-abs(c.y) * 74.0) * exp(-abs(c.x) * 9.5);
        float crossY = exp(-abs(c.x) * 74.0) * exp(-abs(c.y) * 9.5);
        float spikes = (crossX + crossY) * hero * .34;
        float shape = core + halo + spikes;

        // Spectral star palette harmonized with Neon nocturnal sky: ice-cyan, diamond-white, warm champagne-gold
        vec3 cyanStar = vec3(.58, .94, 1.38);
        vec3 whiteStar = vec3(1.06, 1.14, 1.28);
        vec3 goldStar = vec3(1.32, 1.04, .74);
        vec3 starCol = vTemp < .52
          ? mix(cyanStar, whiteStar, smoothstep(.08, .52, vTemp))
          : mix(whiteStar, goldStar, smoothstep(.52, .96, vTemp));

        // Luminous pinpoint cores above Bloom threshold (0.96) create crisp, delicate real HDR starlight bloom!
        float hdrGain = mix(.92, 3.35, hero) * (.72 + .55 * vFlux);
        vec3 outCol = starCol * shape * vBright * hdrGain;
        if (max(outCol.r, max(outCol.g, outCol.b)) < .004) discard;
        gl_FragColor = vec4(outCol, 1.0);
        ${finishColor}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -10;
  return { points, clockUniform: material.uniforms.clock };
}

export type OceanHandle = {
  (timeSeconds: number): void;
  resources: {
    field: THREE.DataTexture;
    shoreFoam: THREE.Texture;
    whitewater: THREE.Texture;
    panorama: THREE.Texture;
    moonDirection: THREE.Vector3;
  };
};

export function buildOcean(scene: THREE.Scene, renderer: THREE.WebGLRenderer, mobile: boolean, manager?: THREE.LoadingManager): OceanHandle {
  const random = randomSequence();
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const field = oceanField(random, mobile ? 256 : 512, maxAniso);
  const waveTile = tidewaterSlopeTile(mobile ? 256 : 512, maxAniso);
  const loader = new THREE.TextureLoader(manager).setCrossOrigin('anonymous');

  const lunarDisc = loader.load(cdn('/3d/moon.webp'));
  lunarDisc.colorSpace = THREE.SRGBColorSpace;

  const panorama = loader.load(cdn('/3d/wave-zone/night-panorama.webp'));
  panorama.colorSpace = THREE.SRGBColorSpace;
  panorama.wrapS = THREE.RepeatWrapping;

  const waterNormal = loader.load(cdn('/3d/wave-zone/water-detail.webp'));
  const whitewater = loader.load(cdn('/3d/wave-zone/coastal-whitewater.webp'));
  whitewater.minFilter = THREE.LinearFilter;
  whitewater.generateMipmaps = false;

  const shoreFoam = loader.load(cdn('/3d/wave-zone/shore-foam.webp'));
  const sandColor = loader.load(cdn('/3d/walk/out/coast_sand_01_diff.webp'));
  sandColor.colorSpace = THREE.SRGBColorSpace;
  const sandNormal = loader.load(cdn('/3d/walk/out/coast_sand_01_nor.webp'));
  const sandArm = loader.load(cdn('/3d/walk/out/coast_sand_01_arm.webp'));

  for (const map of [waterNormal, shoreFoam, sandColor, sandNormal, sandArm]) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = maxAniso;
  }

  // Baked looping foam structure (scripts/wave-zone/fft_bake.py). Muted inline video so mobile browsers autoplay it; until it
  // actually plays the sea keeps its procedural foam (foamReady = 0).
  const foamVideo = document.createElement('video');
  foamVideo.crossOrigin = 'anonymous';
  const foamPath = '/3d/wave-zone/wave-foam.mp4';
  const foamCdn = cdn(foamPath);
  foamVideo.src = foamCdn;
  if (foamCdn !== foamPath) {
    foamVideo.addEventListener('error', () => {
      foamVideo.src = foamPath;
      foamVideo.load();
      foamVideo.play().catch(() => { /* stays procedural */ });
    }, { once: true });
  }
  foamVideo.muted = true;
  foamVideo.loop = true;
  foamVideo.playsInline = true;
  foamVideo.autoplay = true;
  foamVideo.preload = 'auto';
  foamVideo.setAttribute('playsinline', '');
  const foamReady = { value: 0 };
  foamVideo.addEventListener('playing', () => { foamReady.value = 1; });
  foamVideo.play().catch(() => { /* stays procedural */ });
  const foamLoop = new THREE.VideoTexture(foamVideo);
  foamLoop.wrapS = foamLoop.wrapT = THREE.RepeatWrapping;
  foamLoop.colorSpace = THREE.NoColorSpace;
  foamLoop.minFilter = THREE.LinearFilter;
  foamLoop.generateMipmaps = false;

  const clock = { value: 0 };
  const carried = foamTransport(renderer, field, clock, mobile);
  const shared = { clock, field: { value: field }, moon: { value: moonDirection }, panorama: { value: panorama } };

  // Independent sky plate: water and wet sand continue sampling their original environment.
  const coastalNight = loader.load(coastalNightUrl);
  coastalNight.colorSpace = THREE.SRGBColorSpace;
  coastalNight.wrapS = THREE.MirroredRepeatWrapping;
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: { ...shared, coastalNight: { value: coastalNight }, lunarDisc: { value: lunarDisc } },
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    // Phones draw the cloud deck one octave coarser: the finest detail is sub-pixel there anyway.
    defines: { CLOUD_OCTAVES: mobile ? 4 : 5 },
    side: THREE.BackSide,
    depthWrite: false,
  });
  skyMaterial.addEventListener('dispose', () => {
    for (const map of [coastalNight, field, waveTile, lunarDisc, panorama, waterNormal, whitewater, shoreFoam, sandColor, sandNormal, sandArm]) {
      map.dispose();
    }
    carried.dispose();
    foamLoop.dispose();
    foamVideo.pause();
    foamVideo.removeAttribute('src');
    foamVideo.load();
  });

  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 18), skyMaterial);
  dome.frustumCulled = false;
  dome.renderOrder = 10;
  const starField = stars(random, renderer.getPixelRatio());
  scene.add(dome, starField.points);

  const sea = new THREE.Mesh(
    waterGrid(mobile ? 160 : 224),
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        waterNormal: { value: waterNormal },
        waveTile: { value: waveTile },
        sandColor: { value: sandColor },
        density: carried.density,
        foamLoop: { value: foamLoop },
        foamReady,
        ...beaconUniforms,
      },
      vertexShader: waveVertex,
      fragmentShader: seaFragment,
      transparent: true,
      depthWrite: true,
    }),
  );
  sea.renderOrder = -7;

  const beach = coast(field, sandColor, sandNormal, sandArm, shoreFoam, panorama, carried.density);
  // Dramatic plunging 3D spray-lip curls: offshore breaker + mid breaker + dedicated SHORE-IMPACT crashing bore!
  const breakerShore = rollingSurf(clock, field, shoreFoam, whitewater, -0.45, 0.72, 1.0, 0.60, true);
  const breakerNear  = rollingSurf(clock, field, shoreFoam, whitewater, 0.0, 1.12, 1.0, 0.60, false);
  const breakerMid   = rollingSurf(clock, field, shoreFoam, whitewater, 2.35, 0.92, 1.14, 0.72, false);
  const spray = coastalMist(random, clock, field, mobile ? 1100 : 2200);

  scene.add(sea, beach, breakerShore, breakerNear, breakerMid, spray);

  const update = ((seconds: number) => {
    clock.value = seconds;
    starField.clockUniform.value = seconds;
    carried.tick(seconds);
  }) as OceanHandle;
  update.resources = {
    field,
    shoreFoam,
    whitewater,
    panorama,
    moonDirection,
  };
  return update;
}
