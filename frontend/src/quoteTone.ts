/* Which colour convention a quote is painted in.
 *
 * Korea paints a rise red and a fall blue; the US paints a rise green and a fall red.
 * The site is Korean, so Korean securities keep the Korean colours everywhere, and
 * every US security, US ETF, US index and US index future is painted the American
 * way, on every surface: pages, the 3D rooms, map tiles and the social images.
 *
 * DOM surfaces opt in with `data-quote="us"` (see quoteTone.css), which re-points the
 * site's shared tone tokens (--market-up, --up-color, --up, …) at the US palette for
 * everything inside it. Canvas and WebGL surfaces read the palette from here. */
export type QuoteConvention = "kr" | "us";

/** US benchmarks and their futures, as the ticker and the world-index feeds name them. */
const US_SYMBOLS = new Set([
  "^GSPC", "^SPX", "^IXIC", "^DJI", "^NDX", "^RUT", "^VIX", "^SOX", "^DJT", "^NYA", "^XAX",
  "NQ=F", "ES=F", "YM=F", "RTY=F", "MNQ=F", "MES=F", "MYM=F",
  "SPX", "IXIC", "DJI", "NDX", "RUT", "SOX", "DJIA", "COMP", "NASDAQ", "S&P500", "SP500", "DOW",
]);

/** True for a US-listed stock or ETF code (AAPL, BRK.B, BF-B) or a US index/future.
 * Korean codes are six characters starting with a digit (005930, 0126Z0). Crypto
 * pairs (BTC-USD), FX (KRW=X) and commodity futures (CL=F) are not US securities. */
export function isUsQuote(code?: string | null): boolean {
  const c = String(code ?? "").trim().toUpperCase();
  if (!c) return false;
  if (US_SYMBOLS.has(c)) return true;
  if (/^\d/.test(c) || c.includes("=") || c.startsWith("^") || /-(USD|KRW|USDT)$/.test(c)) return false;
  return /^[A-Z][A-Z0-9]{0,6}([.-][A-Z0-9]{1,3})?$/.test(c);
}

export const quoteConvention = (code?: string | null): QuoteConvention => isUsQuote(code) ? "us" : "kr";

/** Spread onto an element: `<li {...quoteScope(code)}>`. Korean quotes add nothing. */
export const quoteScope = (us: boolean | string | null | undefined): { "data-quote"?: "us" } =>
  (typeof us === "string" ? isUsQuote(us) : us) ? { "data-quote": "us" } : {};

/* Canvas / WebGL palette. Neon (dark) and light. */
export const QUOTE_COLORS = {
  kr: { dark: { up: "#ff6c83", down: "#64aaff", flat: "#a99db2" }, light: { up: "#a42946", down: "#21579f", flat: "#6e6680" } },
  us: { dark: { up: "#3ddc84", down: "#ff5a6a", flat: "#a99db2" }, light: { up: "#13804b", down: "#c0283f", flat: "#6e6680" } },
} as const;

export function toneColor(change: number | null | undefined, convention: QuoteConvention = "kr", mode: "dark" | "light" = "dark"): string {
  const p = QUOTE_COLORS[convention][mode];
  if (change == null || !Number.isFinite(change) || change === 0) return p.flat;
  return change > 0 ? p.up : p.down;
}
