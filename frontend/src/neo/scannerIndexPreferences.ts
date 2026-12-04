import type { AtlasMarket } from "./useAtlasMiniMaps";

/** Which indices the home scanner shows, and in what order. The first shown index
 * is the one the home opens on. At least one index always stays shown.
 *
 * Tied to the browser profile only; no account identifier or quote is stored. */
export type ScannerIndexPreferences = { order: AtlasMarket[]; hidden: AtlasMarket[] };

export const SCANNER_INDEX_KEY = "kospimap.scanner.indices.v1";
export const SCANNER_INDEX_EVENT = "kospimap:scanner-indices";
export const ALL_SCANNER_INDICES: readonly AtlasMarket[] = ["kospi", "kosdaq", "nasdaq", "dow"];
const DEFAULTS: ScannerIndexPreferences = { order: [...ALL_SCANNER_INDICES], hidden: [] };
let memory: ScannerIndexPreferences | null = null;

const isMarket = (value: unknown): value is AtlasMarket => ALL_SCANNER_INDICES.includes(value as AtlasMarket);
/** A choice saved before the Composite replaced the Nasdaq-100 carries over to it. */
const migrate = (value: unknown) => value === "nasdaq100" ? "nasdaq" : value;

/** A valid preference: every index once in `order`, and never all of them hidden. */
export function normalizeIndexPreferences(value: unknown): ScannerIndexPreferences {
  const raw = (value ?? {}) as Partial<Record<keyof ScannerIndexPreferences, unknown>>;
  const order = [...new Set(Array.isArray(raw.order) ? raw.order.map(migrate).filter(isMarket) : [])];
  for (const market of ALL_SCANNER_INDICES) if (!order.includes(market)) order.push(market);
  const hidden = [...new Set(Array.isArray(raw.hidden) ? raw.hidden.map(migrate).filter(isMarket) : [])];
  return hidden.length >= order.length ? { order, hidden: [] } : { order, hidden };
}

export function readIndexPreferences(): ScannerIndexPreferences {
  try {
    const raw = localStorage.getItem(SCANNER_INDEX_KEY);
    if (raw) return normalizeIndexPreferences(JSON.parse(raw));
  } catch { /* storage or JSON unavailable */ }
  return memory ?? DEFAULTS;
}

export function isCustomIndexPreferences(): boolean {
  try { if (localStorage.getItem(SCANNER_INDEX_KEY)) return true; } catch { /* storage unavailable */ }
  return memory !== null;
}

/** Shown indices in priority order. */
export function shownIndices(preferences: ScannerIndexPreferences): AtlasMarket[] {
  return preferences.order.filter(market => !preferences.hidden.includes(market));
}

/** Saves (or with null, restores the defaults); returns whether it outlives this visit. */
export function saveIndexPreferences(value: ScannerIndexPreferences | null): boolean {
  memory = value && normalizeIndexPreferences(value);
  let persisted = true;
  try {
    if (memory) localStorage.setItem(SCANNER_INDEX_KEY, JSON.stringify(memory));
    else localStorage.removeItem(SCANNER_INDEX_KEY);
  } catch { persisted = false; }
  window.dispatchEvent(new Event(SCANNER_INDEX_EVENT));
  return persisted;
}
