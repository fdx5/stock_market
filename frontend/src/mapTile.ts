/** Tile-legibility metrics shared by every treemap surface in the app: the full-page
 * market maps (MarketMapPage, which renders these both as DOM tiles and again onto a
 * canvas for its PNG export) and the dashboard's per-sector map (SectorMapPanel).
 *
 * These thresholds decide what a tile is big enough to say. Duplicating them per
 * surface is what lets a map's export silently drift from what it displays, so they
 * live in one place and every caller reads the same answer.
 */

export const TILE_FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', sans-serif";

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Used to decide whether a tile has room to show its company icon: only when the name
 * still fits at full length (no CSS ellipsis) after making room for the icon, so the
 * icon never pushes a name into truncation. */
// Tile layout asks for the same names at the same sizes over and over (a line split
// tries every cut, at every font step): measured once each.
const widthCache = new Map<string, number>();
let measureFont = "";
export function measureTextWidth(text: string, fontSizePx: number, weight = 700): number {
  // Measured once per text at a 100 px reference and scaled: glyph advances scale with the
  // size, and every new size used to set the context's font (parsed again each time) — a
  // map's first layout of a few hundred tiles at fractional sizes held the page ~0.2 s.
  const key = `${weight}|${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return (hit * fontSizePx) / 100;
  if (measureCtx === undefined) {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (!measureCtx) return text.length * fontSizePx * 0.6;
  const font = `${weight} 100px ${TILE_FONT_FAMILY}`;
  if (font !== measureFont) { measureCtx.font = font; measureFont = font; }
  const width = measureCtx.measureText(text).width;
  if (widthCache.size > 20000) widthCache.clear();
  widthCache.set(key, width);
  return (width * fontSizePx) / 100;
}

/** Scales name/pct text with how much area the tile actually has, instead of a single
 * fixed size for every tile that clears the "show text" threshold — a tile many times
 * larger than another (e.g. Samsung vs. a mid-cap name) reads noticeably larger too. */
export function tileFontSizes(w: number, h: number): { name: number; pct: number } {
  const minDim = Math.min(w, h);
  const name = Math.min(26, 11 + Math.max(0, minDim - 30) * 0.09);
  const pctSize = Math.min(19, 10 + Math.max(0, minDim - 30) * 0.07);
  return { name, pct: pctSize };
}

export function tileDisplayInfo(w: number, h: number, name: string) {
  const showName = w >= 46 && h >= 30;
  const showPctOnly = !showName && w >= 24 && h >= 16;
  const fontSizes = tileFontSizes(w, h);
  const iconSize = Math.round(fontSizes.name);
  const TILE_H_PADDING = 10; // .kospi-map-tile's 5px left/right padding
  const ICON_GAP = 4;
  const availableWithIcon = w - TILE_H_PADDING - iconSize - ICON_GAP;
  // Only worth showing the icon when the name still fits at full length afterward —
  // a truncated "Sam… 🏷" reads worse than no icon at all.
  const showIcon = showName && measureTextWidth(name, fontSizes.name) <= availableWithIcon;
  return { showName, showPctOnly, fontSizes, showIcon, iconSize, iconGap: ICON_GAP };
}

const LABEL_LINE = 1.1; // the tiles' CSS line-height
const MIN_NAME_PX = 8;
const MIN_PCT_PX = 7;

/** The cut that gives two most nearly equal lines: at a space when the name has one
 * (US company names), otherwise between any two characters (Korean names). */
function splitName(name: string): [string, string] | null {
  const chars = [...name];
  if (chars.length < 4) return null;
  const spaces = chars.flatMap((ch, i) => ch === " " && i > 0 && i < chars.length - 1 ? [i] : []);
  const cuts = spaces.length ? spaces : chars.slice(2, -1).map((_, i) => i + 2);
  let best: [string, string] | null = null, widest = Infinity;
  for (const cut of cuts) {
    const a = chars.slice(0, cut).join("").trim(), b = chars.slice(cut).join("").trim();
    const w = Math.max(measureTextWidth(a, 1), measureTextWidth(b, 1));
    if (w < widest) { widest = w; best = [a, b]; }
  }
  return best;
}

export interface StockMapLabel {
  nameSize: number; pctSize: number; showName: boolean; showPct: boolean;
  /** One line, or two when the name only fits a narrow tile broken in half. */
  nameLines: string[];
}

/** Label sizes for the full stock maps. Every line shown fits the actual rectangle.
 * Like finviz, a tile says as much as its area allows: name and change; else a name
 * broken onto two lines; else the name alone; else the change alone. Large tiles still
 * scale with their area, small ones keep a legible floor instead of vanishing. */
export function stockMapLabel(w: number, h: number, name: string, change: string): StockMapLabel {
  const room = Math.max(0, w - 4);
  const height = Math.max(0, h - 2);
  const target = Math.sqrt(w * h);
  const namePref = Math.min(36, Math.max(12, target * 0.15));
  const pctPref = Math.min(23, Math.max(10, target * 0.105));
  const nameFit = room / Math.max(0.1, measureTextWidth(name, 1));
  const pctFit = room / Math.max(0.1, measureTextWidth(change, 1, 600));
  const none: StockMapLabel = { nameSize: 0, pctSize: 0, showName: false, showPct: false, nameLines: [] };

  /** Fit `lines` name lines above the change line, shrinking both together if tall. */
  const stack = (nameMax: number, lines: number, withPct: boolean) => {
    let n = Math.min(namePref, nameMax);
    let p = withPct ? Math.min(pctPref, pctFit, n) : 0;
    const need = (n * lines + p) * LABEL_LINE;
    if (need > height) { const k = height / need; n *= k; p *= k; }
    return { n: Math.floor(n), p: Math.floor(p) };
  };

  const one = stack(nameFit, 1, true);
  const split = splitName(name);
  const halves = split ? room / Math.max(0.1, ...split.map(part => measureTextWidth(part, 1))) : 0;
  const two = split ? stack(halves, 2, true) : { n: 0, p: 0 };
  // Two name lines only when they read clearly larger than one squeezed line.
  if (split && two.n >= MIN_NAME_PX && two.p >= MIN_PCT_PX && two.n >= Math.max(one.n * 1.25, one.n + 2))
    return { nameSize: two.n, pctSize: two.p, showName: true, showPct: true, nameLines: split };
  if (one.n >= MIN_NAME_PX && one.p >= MIN_PCT_PX)
    return { nameSize: one.n, pctSize: one.p, showName: true, showPct: true, nameLines: [name] };

  const alone = stack(nameFit, 1, false);
  const aloneTwo = split ? stack(halves, 2, false) : { n: 0, p: 0 };
  if (split && aloneTwo.n >= MIN_NAME_PX && aloneTwo.n >= Math.max(alone.n * 1.25, alone.n + 2))
    return { ...none, nameSize: aloneTwo.n, showName: true, nameLines: split };
  if (alone.n >= MIN_NAME_PX) return { ...none, nameSize: alone.n, showName: true, nameLines: [name] };

  const pctAlone = Math.floor(Math.min(pctPref, pctFit, height / LABEL_LINE));
  return pctAlone >= MIN_PCT_PX ? { ...none, pctSize: pctAlone, showPct: true } : none;
}

export function pct(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}
