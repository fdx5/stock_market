import { useSyncExternalStore } from "react";
import { api, type MarketMapItem } from "../api/client";
import { startVisibilityAwareInterval } from "../pollVisibility";

/** The home's indices. The NASDAQ Composite replaced the Nasdaq-100 here (2026-12-05). */
export type AtlasMarket = "kospi" | "kosdaq" | "nasdaq" | "dow";
export const isUsAtlas = (market: AtlasMarket) => market === "nasdaq" || market === "dow";
export interface AtlasMapSnapshot {
  items: MarketMapItem[];
  generatedAt: string | null;
  settled: boolean;
  delayed: boolean;
  /** Successful response count, distinct from the upstream quote timestamp. */
  refreshVersion?: number;
}
const empty = (): AtlasMapSnapshot => ({ items: [], generatedAt: null, settled: false, delayed: false });
const EMPTY = { kospi: empty(), kosdaq: empty(), nasdaq: empty(), dow: empty() };
let snapshot = EMPTY;
const listeners = new Set<() => void>();
let inFlight = false;
let stopPolling: (() => void) | null = null;
const markets: AtlasMarket[] = ["kospi", "kosdaq", "nasdaq", "dow"];
const REFRESH_MS = 20_000;

async function load() {
  if (inFlight || document.visibilityState === "hidden") return;
  inFlight = true;
  try {
    // Wait for expired shared quote caches so each poll receives the refreshed data.
    const results = await Promise.allSettled([api.marketMap(60, true), api.kosdaqMap(60, true), api.nasdaqMap(60, true), api.dowMap(30, true)]);
    const next = { ...snapshot };
    results.forEach((result, i) => {
      const key = markets[i];
      const response = result.status === "fulfilled" ? result.value : null;
      const oldTime = Date.parse(snapshot[key].generatedAt ?? "");
      const newTime = Date.parse(response?.generated_at ?? "");
      if (response && Array.isArray(response.items) && response.items.length &&
          !(Number.isFinite(oldTime) && Number.isFinite(newTime) && newTime < oldTime)) {
        next[key] = { items: response.items, generatedAt: response.generated_at ?? null, settled: true, delayed: false, refreshVersion:(snapshot[key].refreshVersion ?? 0)+1 };
      } else {
        // A failure of one market must not blank the others or its last good map.
        next[key] = { ...snapshot[key], settled: true, delayed: true };
      }
    });
    snapshot = next;
    listeners.forEach(listener => listener());
  } finally { inFlight = false; }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void load();
    stopPolling = startVisibilityAwareInterval(() => { void load(); }, REFRESH_MS);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stopPolling?.(); stopPolling = null; }
  };
}
export function useAtlasMiniMaps() {
  return useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
}
