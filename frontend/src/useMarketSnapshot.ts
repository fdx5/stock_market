import { useEffect, useState } from "react";
import { MarketMapItem, api } from "./api/client";
import { uniqueQuotes } from "./neo/breadthModel";
import { startVisibilityAwareInterval } from "./pollVisibility";

/* One pull of the two market maps, however many things are reading them.
 *
 * These two responses are the richest thing the frontend can get in a single
 * round trip: every listed name in the KOSPI 500 and the KOSDAQ 200 with its
 * code, sector, cap, shares, today's move, volume, PER, ROE and foreign
 * holding. The backend already warms both for the treemap pages, so they are
 * cached reads.
 *
 * Two panels on the market desk are built entirely out of them — the breadth
 * gauge and the spotlight board — and the API client has no request dedupe, so
 * without this each would fetch both maps on its own timer. Same refcounted
 * singleton shape as useMarketIndices: first subscriber starts the poll, last
 * one stops it, everyone shares the snapshot.
 *
 * Poll alongside the overview's live quotes. The server still shares its source
 * caches, and HTTP revalidation avoids transferring unchanged maps. */

export interface MarketSnapshot {
  kospi: MarketMapItem[];
  kosdaq: MarketMapItem[];
  /** When the backend generated the KOSPI side. Null until the first response. */
  generatedAt: string | null;
  kosdaqAt: string | null;
  failed: boolean;
}

const EMPTY: MarketSnapshot = { kospi: [], kosdaq: [], generatedAt: null, kosdaqAt: null, failed: false };
const REFRESH_MS = 20_000;

let snapshot: MarketSnapshot = EMPTY;
const listeners = new Set<(value: MarketSnapshot) => void>();
let stopPolling: (() => void) | null = null;
let inFlight = false;

function load() {
  if (inFlight) return;
  inFlight = true;
  Promise.all([api.marketMap(500, false), api.kosdaqMap(200, false)])
    .then(([kospi, kosdaq]) => {
      const main = uniqueQuotes(kospi.items), secondary = uniqueQuotes(kosdaq.items);
      const stamps = [kospi.generated_at, kosdaq.generated_at].map(Date.parse);
      // Commit both sides together. Don't publish a false zero or mix refresh cycles.
      if (!main.length || !secondary.length || !stamps.every(Number.isFinite)
          || Math.abs(stamps[0] - stamps[1]) > 60_000
          || (snapshot.generatedAt && stamps[0] < Date.parse(snapshot.generatedAt))
          || (snapshot.kosdaqAt && stamps[1] < Date.parse(snapshot.kosdaqAt))) {
        throw new Error("Incomplete or out-of-order market snapshot");
      }
      snapshot = { kospi: main, kosdaq: secondary, generatedAt: kospi.generated_at,
        kosdaqAt: kosdaq.generated_at, failed: false };
      for (const listener of listeners) listener(snapshot);
    })
    .catch(() => {
      if (!snapshot.failed) {
        snapshot = { ...snapshot, failed: true };
        for (const listener of listeners) listener(snapshot);
      }
    })
    .finally(() => { inFlight = false; });
}

/** Null-ish state is `generatedAt === null`, which is what callers test to know
 * whether to draw a skeleton. */
export function useMarketSnapshot(): MarketSnapshot {
  const [value, setValue] = useState<MarketSnapshot>(snapshot);

  useEffect(() => {
    listeners.add(setValue);
    // Hand a newcomer whatever is already known, rather than leaving it on
    // skeletons until the next tick of a poll that is already running.
    if (snapshot !== EMPTY) setValue(snapshot);

    if (listeners.size === 1) {
      load();
      stopPolling = startVisibilityAwareInterval(load, REFRESH_MS);
    }

    return () => {
      listeners.delete(setValue);
      if (listeners.size === 0 && stopPolling) {
        stopPolling();
        stopPolling = null;
      }
    };
  }, []);

  return value;
}
