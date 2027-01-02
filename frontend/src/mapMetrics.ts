import type { MarketMapItem } from "./api/client";

export type MapArea = "marcap" | "turnover" | "equal";
export type PriceBasis = "latest" | "regular";

// Session changes must not affect the source snapshot (also used by polling).
export function mapQuote(item: MarketMapItem, basis: PriceBasis): MarketMapItem | null {
  if (basis === "latest") return item;
  if (!item.extended_headline) {
    return item.regular_quote_time === undefined || item.regular_quote_time === item.quote_time
      ? item : { ...item, quote_time: item.regular_quote_time };
  }
  const { regular_close, regular_change_pct } = item;
  if (!regular_close || !Number.isFinite(regular_close) || regular_close <= 0 || !Number.isFinite(regular_change_pct) || !(item.close > 0)) return null;
  return {
    ...item, close: regular_close, change: regular_close - (item.close - item.change),
    change_pct: regular_change_pct!, marcap: item.marcap * (regular_close / item.close),
    turnover: item.regular_turnover ?? undefined,
    quote_time: item.regular_quote_time ?? null, extended_headline: false,
  };
}

export function mapWeight(item: MarketMapItem, area: MapArea) {
  return area === "equal" ? 1 : area === "turnover" ? item.integrated_turnover ?? 0 : item.marcap;
}

export function rankMapItems(items: MarketMapItem[], area: MapArea, limit: number) {
  const valid = items.filter(item => {
    const value = mapWeight(item, area);
    return Number.isFinite(value) && value > 0;
  });
  const rank = area === "equal" ? "marcap" : area;
  valid.sort((a,b) => mapWeight(b, rank) - mapWeight(a, rank) || a.code.localeCompare(b.code));
  return { rows: limit ? valid.slice(0,limit) : valid, excluded: items.length - valid.length };
}

// A single grid keeps cells equal even when sectors have different header sizes.
export function equalGrid(items: MarketMapItem[], width: number, height: number) {
  const n = items.length;
  if (!n || width <= 0 || height <= 0) return [];
  let best = Infinity, cols = 1;
  for (let c = 1; c <= n; ++c) {
    const rows = Math.ceil(n/c);
    if (width < 480 && n === 30 && height >= 440 && c !== 3) continue;
    const score = (n % c && n === 30 ? 1 : 0) + Math.abs(Math.log((width / c) / (height / rows) / 1.36)) + 6 * (rows*c-n)/n;
    if (score < best) { best = score; cols = c; }
  }
  const w = width / cols, h = height / Math.ceil(n / cols);
  return items.map((item,i) => ({ id:item.code, value:1, x:(i%cols)*w, y:Math.floor(i/cols)*h, w,h,item }));
}

export function lastMapTrade(items: MarketMapItem[], basis: PriceBasis = "latest") {
  const seconds = items.reduce((max,item) => Math.max(max, item.quote_time || 0),0);
  const day = basis === "regular" ? items.reduce((latest, item) =>
    item.regular_trade_date && !item.quote_time && item.regular_trade_date > latest ? item.regular_trade_date : latest, "") : "";
  if (!seconds || !Number.isFinite(seconds) || seconds < 0 || seconds > 253402214399) return day;
  // quote_time is Unix seconds. A response generated during a holiday is not a new trade.
  const stamp = new Date((seconds+9*3600)*1000).toISOString().slice(0,16).replace("T"," ");
  return day >= stamp.slice(0, 10) ? day : stamp;
}
