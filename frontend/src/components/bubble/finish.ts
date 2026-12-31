import { Color, SRGBColorSpace } from "three";

// Keep the dye stable through reordering and quote changes. Monochrome
// and unavailable marks have no useful hue, so use the symbol's seed.
export function glassTint(seed: number, logo?: Color) {
  const hue = seed / 10;
  const hsl = logo?.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
  // Separate similar brand colours by at most 15 degrees.
  const dye = hsl && hsl.s >= .45 ? hsl.h + (hue - .5) / 12 : hue;
  return new Color().setHSL(dye, .96, .53, SRGBColorSpace);
}

// The material belongs to the symbol, independent of quote order or price.
// x = optical family, y = orientation, z = polish, w = internal length scale.
export function finishFor(symbol: string): [number, number, number, number] {
  let state = 2166136261;
  for (const char of symbol) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  function sample() {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  }
  const family = Math.floor(5 * sample());
  const angle = -1.43 + 2.26 * sample();
  const polish = [.80, .14, .45, .32, .62][family] + .2 * sample();
  return [family, angle, polish, .69 + .77 * sample()];
}
