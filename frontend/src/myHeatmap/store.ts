/** "나만의 히트맵" (/my-heatmap): heatmaps a visitor builds from one index's stocks.
 *
 * Everything lives in this browser's localStorage; nothing is sent to the server
 * except the codes to quote. The settings file is the same JSON, so a set built on a
 * PC can be carried to a phone (and back) by downloading and uploading it. */

export type HeatmapIndex = "kospi" | "kosdaq" | "sp500" | "nasdaq" | "nasdaq100" | "dow";

export interface IndexInfo {
  key: HeatmapIndex;
  market: "kr" | "us";
  ko: string;
  en: string;
  /** What decides a tile's area within this index's data. */
  basisKo: string;
  basisEn: string;
}

export const HEATMAP_INDICES: readonly IndexInfo[] = [
  { key: "kospi", market: "kr", ko: "코스피", en: "KOSPI", basisKo: "시가총액", basisEn: "Market cap" },
  { key: "kosdaq", market: "kr", ko: "코스닥", en: "KOSDAQ", basisKo: "시가총액", basisEn: "Market cap" },
  { key: "sp500", market: "us", ko: "S&P 500", en: "S&P 500", basisKo: "지수 내 비중", basisEn: "Index weight" },
  { key: "nasdaq", market: "us", ko: "나스닥", en: "NASDAQ", basisKo: "시가총액 비중", basisEn: "Market-cap share" },
  { key: "nasdaq100", market: "us", ko: "나스닥 100", en: "NASDAQ 100", basisKo: "지수 내 비중", basisEn: "Index weight" },
  { key: "dow", market: "us", ko: "다우 30", en: "Dow 30", basisKo: "지수 내 가격 비중", basisEn: "Price weight" },
];

export const indexInfo = (key: HeatmapIndex) => HEATMAP_INDICES.find(info => info.key === key)!;

export const MAX_STOCKS = 200;
export const MAX_HEATMAPS = 30;
export const MAX_NAME = 30;

export interface HeatmapStock {
  code: string;
  name: string;
}

export interface MyHeatmap {
  id: string;
  name: string;
  index: HeatmapIndex;
  stocks: HeatmapStock[];
  createdAt: string;
  updatedAt: string;
}

export interface HeatmapLibrary {
  version: 1;
  activeId: string | null;
  heatmaps: MyHeatmap[];
}

const STORAGE_KEY = "kstock.myHeatmaps.v1";
const FILE_KIND = "kospimap.my-heatmaps";
const INDEX_KEYS = new Set<string>(HEATMAP_INDICES.map(info => info.key));

export const emptyLibrary = (): HeatmapLibrary => ({ version: 1, activeId: null, heatmaps: [] });

export function newId(): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
    : Math.random().toString(36).slice(2, 14);
  return `hm_${random}`;
}

/** A KRX code (6 characters starting with a digit) for KR indices, a ticker for US. */
export function validCode(code: string, index: HeatmapIndex): boolean {
  return indexInfo(index).market === "kr" ? /^\d[0-9A-Z]{5}$/.test(code) : /^[A-Z][A-Z0-9.\-]{0,9}$/.test(code);
}

const cleanName = (value: unknown, fallback: string) => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "";
  return text || fallback;
};

/** Accepts anything (storage, an uploaded file) and returns only well-formed heatmaps. */
function sanitizeHeatmap(raw: unknown, seen: Set<string>): MyHeatmap | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const index = typeof value.index === "string" && INDEX_KEYS.has(value.index) ? value.index as HeatmapIndex : null;
  if (!index) return null;
  const stocks: HeatmapStock[] = [];
  const codes = new Set<string>();
  for (const entry of Array.isArray(value.stocks) ? value.stocks : []) {
    if (!entry || typeof entry !== "object") continue;
    const code = String((entry as Record<string, unknown>).code ?? "").trim().toUpperCase();
    if (!validCode(code, index) || codes.has(code)) continue;
    codes.add(code);
    stocks.push({ code, name: cleanName((entry as Record<string, unknown>).name, code) });
    if (stocks.length >= MAX_STOCKS) break;
  }
  let id = typeof value.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value.id) ? value.id : newId();
  while (seen.has(id)) id = newId();
  seen.add(id);
  const now = new Date().toISOString();
  const date = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : now;
  return {
    id,
    name: cleanName(value.name, `${indexInfo(index).ko} 히트맵`),
    index,
    stocks,
    createdAt: date(value.createdAt),
    updatedAt: date(value.updatedAt),
  };
}

export function sanitizeLibrary(raw: unknown): HeatmapLibrary {
  const library = emptyLibrary();
  if (!raw || typeof raw !== "object") return library;
  const value = raw as Record<string, unknown>;
  const seen = new Set<string>();
  for (const entry of Array.isArray(value.heatmaps) ? value.heatmaps : []) {
    const heatmap = sanitizeHeatmap(entry, seen);
    if (heatmap) library.heatmaps.push(heatmap);
    if (library.heatmaps.length >= MAX_HEATMAPS) break;
  }
  const active = typeof value.activeId === "string" ? value.activeId : null;
  library.activeId = library.heatmaps.some(h => h.id === active) ? active : library.heatmaps[0]?.id ?? null;
  return library;
}

export function loadLibrary(): HeatmapLibrary {
  try {
    const text = window.localStorage.getItem(STORAGE_KEY);
    return text ? sanitizeLibrary(JSON.parse(text)) : emptyLibrary();
  } catch {
    return emptyLibrary();
  }
}

/** False when the browser refused (private mode, storage full). */
export function saveLibrary(library: HeatmapLibrary): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}

export function exportText(library: HeatmapLibrary): string {
  return JSON.stringify({ kind: FILE_KIND, exportedAt: new Date().toISOString(), ...library }, null, 2);
}

export function exportFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `my-heatmaps_${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

export type ImportResult = { ok: true; library: HeatmapLibrary } | { ok: false; reason: string };

/** Parses an uploaded settings file. Files from this page carry `kind`; a bare
 * `{heatmaps: [...]}` is accepted too, so a hand-edited file still loads. */
export function parseImport(text: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "JSON 형식의 설정 파일이 아닙니다." };
  }
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as Record<string, unknown>).heatmaps)) {
    return { ok: false, reason: "나만의 히트맵 설정 파일이 아닙니다." };
  }
  const kind = (raw as Record<string, unknown>).kind;
  if (kind !== undefined && kind !== FILE_KIND) return { ok: false, reason: "나만의 히트맵 설정 파일이 아닙니다." };
  const library = sanitizeLibrary(raw);
  if (!library.heatmaps.length) return { ok: false, reason: "파일에 불러올 히트맵이 없습니다." };
  return { ok: true, library };
}

/** Adds imported heatmaps after the current ones. An imported heatmap identical to an
 * existing one (same index, name and stocks) is skipped rather than duplicated. */
export function mergeLibraries(current: HeatmapLibrary, incoming: HeatmapLibrary): { library: HeatmapLibrary; added: number } {
  const signature = (h: MyHeatmap) => `${h.index}|${h.name}|${h.stocks.map(s => s.code).join(",")}`;
  const existing = new Set(current.heatmaps.map(signature));
  const ids = new Set(current.heatmaps.map(h => h.id));
  const added: MyHeatmap[] = [];
  for (const heatmap of incoming.heatmaps) {
    if (existing.has(signature(heatmap))) continue;
    if (current.heatmaps.length + added.length >= MAX_HEATMAPS) break;
    let id = heatmap.id;
    while (ids.has(id)) id = newId();
    ids.add(id);
    added.push({ ...heatmap, id });
  }
  return {
    library: { ...current, heatmaps: [...current.heatmaps, ...added], activeId: added[0]?.id ?? current.activeId },
    added: added.length,
  };
}

export function defaultName(index: HeatmapIndex, heatmaps: readonly MyHeatmap[], lang: "ko" | "en"): string {
  const info = indexInfo(index);
  const base = lang === "ko" ? `나의 ${info.ko}` : `My ${info.en}`;
  const taken = new Set(heatmaps.map(h => h.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}
