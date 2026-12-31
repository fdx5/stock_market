import type { MarketMapItem } from "../../api/client";
import { usSectorNames } from "../../neo/usSectorNames";

export const MARKET_LIMIT = { kospi: 500, kosdaq: 200, nasdaq: 200 };
export type Market = keyof typeof MARKET_LIMIT;

// Match the Korean GICS labels on the twenty board lenses.
const sectorsKo: Record<string,string> = {
  ...usSectorNames, Technology: "정보기술", Healthcare: "헬스케어", "Consumer Discretionary": "임의소비재",
};

export function marketStats(market: Market, rows: MarketMapItem[]) {
  // Maps already come in cap order. NASDAQ marcap is a percentage of the
  // roster's combined market cap, so it also gives consistent weights.
  const ranked = rows.filter(row => !row.map_extra).slice(0, MARKET_LIMIT[market]);
  const valid = ranked.filter(row => Number.isFinite(row.change_pct) && row.close > 0);
  const movers = [...valid].sort((a,b) => Math.abs(b.change_pct) - Math.abs(a.change_pct)).slice(0,3);
  const groups = new Map<string, { n: number; cap: number; total: number }>();
  let all = 0;
  for (const row of valid) {
    const sector = (market === "nasdaq" ? sectorsKo[row.sector] : null) || row.sector || "기타";
    const cap = row.marcap;
    if (!Number.isFinite(cap) || cap <= 0) continue;
    const group = groups.get(sector) ?? { n: 0, cap: 0, total: 0 };
    group.n++;
    group.cap += cap;
    group.total += cap * row.change_pct;
    groups.set(sector, group);
    all += cap;
  }
  const sectors = [...groups].map(([sector, g]) => ({
    sector, n: g.n, share: g.cap / all, move: g.total / g.cap,
  })).sort((a,b) => b.share - a.share);
  return { movers, sectors, count: valid.length };
}
