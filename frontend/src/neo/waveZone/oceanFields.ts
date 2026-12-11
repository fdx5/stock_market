// Source for the packed ocean maps and the offline fallback. Run from frontend with
// node scripts/wave-zone/bake-ocean.mjs after changing the spectrum.
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function randomSequence() {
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
export function oceanField(random: () => number, size: number) {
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
      pixels[index] = clamp(Math.round(128 + dx * slopeGain), 0, 255);
      pixels[index + 1] = clamp(Math.round(128 + dy * slopeGain), 0, 255);
    }
  }

  return pixels;
}

/**
 * High-resolution Tidewater-inspired seamless 60-wave directional spectrum LEAN slope tile (512x512 desktop):
 *  R, G: linear-encoded wave slope (gx, gy) in [-3, +3]
 *  B, A: linear-encoded squared slopes (gx^2, gy^2) in [0, 12]
 * Hardware mipmaps linearly average both s and s^2, giving exact unresolved slope variance
 * E[s^2] - E[s]^2 (LEAN mapping) at any distance for razor-crisp liquid facets & alias-free moonlight GGX glints!
 */
export function tidewaterSlopeTile(size: number) {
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
    pixels[o]     = clamp(Math.round((sx / 6.0 + 0.5) * 255), 0, 255);
    pixels[o + 1] = clamp(Math.round((sy / 6.0 + 0.5) * 255), 0, 255);
    pixels[o + 2] = clamp(Math.round(((sx * sx) / 12.0) * 255), 0, 255);
    pixels[o + 3] = clamp(Math.round(((sy * sy) / 12.0) * 255), 0, 255);
  }

  return pixels;
}
