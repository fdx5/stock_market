import type { MarketMapItem } from "../api/client";

export type Column =
  | "close"
  | "change_pct"
  | "change"
  | "turnover"
  | "volume"
  | "marcap"
  | "weight"
  | "activity"
  | "rank";
export interface Entry extends MarketMapItem {
  weight?: number;
  rank: number;
  capRank: number;
  valueRank: number | null;
  activity: number | null;
}
export const buckets = [-Infinity, -5, -3, -2, -1, 0, Number.MIN_VALUE, 1, 2, 3, 5];
export const bucketIndex = (n: number) => buckets.reduce((index, lower, i) => (n >= lower ? i : index), 0);
export const amountKnown = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const tick = (r: MarketMapItem) =>
  (r.extended_headline && r.extended_time) || r.quote_time || r.quote_received_at || 0;

// Preserve the map's headline session. The API can supply two rows for one code.
// A later valid quote wins; never combine price and turnover from different rows.
export function uniqueQuotes(rows: MarketMapItem[], us = false) {
  const byCode = new Map<string, MarketMapItem>();
  for (const r of rows) {
    const pattern = us ? /^[A-Z][A-Z0-9.-]{0,15}$/ : /^\d[A-Z0-9]{5}$/;
    if (
      !r ||
      !pattern.test(r.code) ||
      !r.name ||
      !Number.isFinite(r.change_pct) ||
      !amountKnown(r.close) ||
      r.close === 0
    )
      continue;
    const held = byCode.get(r.code);
    if (!held || tick(r) >= tick(held)) byCode.set(r.code, r);
  }
  return [...byCode.values()];
}

function ranks(rows: MarketMapItem[], key: "marcap" | "change_pct" | "turnover") {
  const list = rows
    .filter((x) => key === "change_pct" || amountKnown(x[key]))
    .sort((a, b) => b[key]! - a[key]!);
  let rank = 0;
  return new Map(
    list.map((q, i) => {
      if (i === 0 || q[key] !== list[i - 1][key]) rank = i + 1;
      return [q.code, rank];
    }),
  );
}

export function summarize(rows: Entry[]) {
  const ordered = [...rows].sort((a, b) => b.change_pct - a.change_pct || a.code.localeCompare(b.code));
  const n = ordered.length;
  const bins = buckets.map(() => 0);
  let up = 0,
    down = 0,
    total = 0,
    covered = 0,
    bp = 0;
  for (const q of ordered) {
    if (q.change_pct > 0) up++;
    if (q.change_pct < 0) down++;
    bins[bucketIndex(q.change_pct)]++;
    bp += q.change_pct * 100;
    if (amountKnown(q.turnover)) {
      total += q.turnover;
      covered++;
    }
  }
  const mid = n
    ? (ordered[Math.floor((n - 1) / 2)].change_pct + ordered[Math.floor(n / 2)].change_pct) / 2
    : null;
  return {
    ordered,
    n,
    mid,
    bins,
    up,
    down,
    flat: n - up - down,
    covered,
    total: covered ? total : null,
    mean: n ? bp / (100 * n) : null,
    breadth: n ? (100 * up) / n : null,
  };
}

export function buildMarket(raw: MarketMapItem[], us = false) {
  const unique = uniqueQuotes(raw, us);
  const price = ranks(unique, "change_pct");
  const cap = ranks(
    unique.filter((x) => x.marcap > 0),
    "marcap",
  );
  const val = ranks(unique, "turnover");
  const grouped = new Map<string, Entry[]>();
  const rows: Entry[] = unique.map((q) => {
    const entry = {
      ...q,
      sector: q.sector?.trim() || "기타",
      rank: price.get(q.code)!,
      capRank: cap.get(q.code) ?? 0,
      valueRank: val.get(q.code) ?? null,
      activity:
        amountKnown(q.turnover) && amountKnown(q.marcap) && q.marcap > 0
          ? (q.turnover / q.marcap) * 100
          : null,
    };
    const group = grouped.get(entry.sector) ?? [];
    group.push(entry);
    grouped.set(entry.sector, group);
    return entry;
  });
  const sectors = Array.from(grouped, ([name, items]) => ({ name, ...summarize(items) })).sort(
    (a, b) => b.breadth! - a.breadth! || b.n - a.n || a.name.localeCompare(b.name, "ko"),
  );
  return { ...summarize(rows), sectors, extended: rows.filter((q) => q.extended_headline).length };
}
export type Market = ReturnType<typeof buildMarket>;
export type Stats = ReturnType<typeof summarize>;
export function relative(m: Market, x: Entry) {
  const sector = m.sectors.find((s) => s.name === x.sector)!;
  const cohortStart = Math.floor((x.capRank - 1) / 50) * 50 + 1;
  const cohort = summarize(
    m.ordered.filter((q) => q.capRank > 0 && q.capRank >= cohortStart && q.capRank < cohortStart + 50),
  );
  return { sector, cohort, cohortStart };
}
export function standing(group: Stats, x: Entry) {
  return group.ordered.filter((q) => q.change_pct > x.change_pct).length + 1;
}
export function sorted(rows: Entry[], key: Column, asc: boolean) {
  return [...rows].sort((a, b) => {
    const l = a[key],
      r = b[key];
    const valid = (n: number | null | undefined): n is number =>
      key === "change" || key === "change_pct" ? Number.isFinite(n) : amountKnown(n);
    if (!valid(l)) return valid(r) ? 1 : a.code.localeCompare(b.code);
    if (!valid(r)) return -1;
    return (asc ? l - r : r - l) || a.code.localeCompare(b.code);
  });
}

// US map "marcap" is a percentage, not a monetary value. No substitutions
// for missing dollar caps or volume. Pre-market maps zero-fill untraded names.
export function usSample(rows: MarketMapItem[], pre: boolean) {
  return buildMarket(
    rows
      .filter((q) => !q.map_extra && (!pre || q.extended_headline === true))
      .map((q) => ({ ...q, marcap: q.market_cap ?? 0, turnover: undefined })),
    true,
  );
}

// Home uses the Composite and the Dow maps. Their weights represent
// capitalization share and price share respectively, never traded dollars.
export function homeUsSample(rows: MarketMapItem[]) {
  const pre = rows.some((q) => q.extended_headline === true);
  const sample = rows.filter(
    (q) =>
      !q.map_extra &&
      (pre
        ? q.extended_headline === true
        : q.change_pct !== 0 || !!q.quote_time || !!q.volume || !!q.quote_received_at),
  );
  const market = buildMarket(
    sample.map((q) => ({
      ...q,
      weight: amountKnown(q.marcap) ? q.marcap : undefined,
      marcap: q.market_cap ?? 0,
      turnover: undefined,
    })),
    true,
  );
  let weight = 0,
    up = 0,
    weighted = 0;
  for (const q of market.ordered) {
    if (!q.weight) continue;
    weight += q.weight;
    if (q.change_pct > 0) up += q.weight;
    weighted += q.weight * q.change_pct;
  }
  return {
    market,
    pre,
    upWeight: weight ? (100 * up) / weight : null,
    weightedMean: weight ? weighted / weight : null,
  };
}
