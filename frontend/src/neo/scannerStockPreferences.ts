import { US_SCANNER_MARKETS, type ScannerStockMarket } from "../api/client";

export type ScannerStock = { code: string; name: string };
export type ScannerPreferences = {
  collapsed: boolean;
  lists: Record<ScannerStockMarket, ScannerStock[] | null>;
};
export const SCANNER_DEFAULT_COUNT = 6;
export const SCANNER_CARD_LIMIT = 12;
export const KOSPI_SCANNER_STOCKS: readonly ScannerStock[] = [
  { code: "005930", name: "삼성전자" },
  { code: "000660", name: "SK하이닉스" },
  { code: "402340", name: "SK스퀘어" },
  { code: "009150", name: "삼성전기" },
  { code: "006400", name: "삼성SDI" },
  { code: "005380", name: "현대차" },
];

// This list is tied to the browser profile. Neither an account identifier
// nor any quote data is stored with it.
export const SCANNER_PREFS_KEY = "kospimap.scanner.cards.v1";
const markets: ScannerStockMarket[] = ["kospi", "kosdaq", "nasdaq100", "nasdaq", "dow"];
const defaults: ScannerPreferences = { collapsed: false, lists: { kospi: null, kosdaq: null, nasdaq100: null, nasdaq: null, dow: null } };
let memory = defaults;
let memoryOnly = false;

export function validScannerCode(code: string, market: ScannerStockMarket) {
  return US_SCANNER_MARKETS.has(market) ? /^[A-Z][A-Z0-9.-]{0,11}$/.test(code) : /^\d[A-Z0-9]{5}$/.test(code);
}

function parseScannerStocks(value: unknown, market: ScannerStockMarket): ScannerStock[] | null {
  if (!Array.isArray(value)) return null;
  const stocks = new Map<string, ScannerStock>();
  for (const row of value) {
    if (typeof row?.code !== "string" || typeof row?.name !== "string") continue;
    const code = row.code.trim().toUpperCase();
    const name = row.name.trim().slice(0, 100);
    if (validScannerCode(code, market) && name && !stocks.has(code)) stocks.set(code, { code, name });
    if (stocks.size === SCANNER_CARD_LIMIT) break;
  }
  return value.length && !stocks.size ? null : [...stocks.values()];
}

function parseJson(raw: string | null): unknown {
  try { return JSON.parse(raw ?? "null"); } catch { return null; }
}

export function readScannerPreferences(): ScannerPreferences {
  if (memoryOnly) return memory;
  try {
    const stored = parseJson(localStorage.getItem(SCANNER_PREFS_KEY)) as Partial<ScannerPreferences> | null;
    const lists = { ...defaults.lists };
    for (const market of markets) {
      // Import any lists saved in the first local preview.
      const value = stored?.lists ? stored.lists[market] : parseJson(localStorage.getItem(`${SCANNER_PREFS_KEY}.${market}`));
      lists[market] = parseScannerStocks(value, market);
    }
    // A US list saved for the Nasdaq-100 board carries over to the Composite.
    if (!lists.nasdaq && lists.nasdaq100) lists.nasdaq = lists.nasdaq100;
    return { collapsed: stored?.collapsed === true, lists };
  } catch {
    return memory;
  }
}

export function saveScannerPreferences(update: (previous: ScannerPreferences) => ScannerPreferences) {
  const preferences = update(readScannerPreferences());
  memory = preferences;
  try {
    localStorage.setItem(SCANNER_PREFS_KEY, JSON.stringify(preferences));
    memoryOnly = false;
    return { preferences, persisted: true };
  } catch {
    memoryOnly = true;
    return { preferences, persisted: false };
  }
}
