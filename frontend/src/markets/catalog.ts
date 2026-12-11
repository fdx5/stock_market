import entries from "./serviceCatalog.json";
export type ServiceGroup = "stocks" | "decision" | "funds" | "events" | "macro" | "crypto";
export type Service = typeof entries[number];
/** Owner decision 2026-12-11: 35 research pages drew bots only and were retired; only
 *  판단 근거 한 장 (/decision-brief) stays. Old URLs move to the closest live page
 *  (the server answers 301; this map covers in-app history). Mirrors discovery_catalog.RETIRED. */
export const RETIRED_SERVICES: Record<string, string> = {"/markets": "/desk", "/market-inside": "/desk", "/stock-tradeoffs": "/desk", "/recovery-lab": "/desk", "/market-radar": "/kospi-100", "/stock-screener": "/kospi-100", "/stock-compare": "/desk", "/sector-strength": "/desk", "/event-impact": "/news", "/liquidity-quality": "/desk", "/stock-context": "/desk", "/etf-overlap": "/etf/kr", "/etf-tradeoffs": "/etf/kr", "/dividend-reality": "/etf/kr", "/currency-lens": "/prices/usd-krw", "/rate-paths": "/world-markets", "/commodity-impact": "/prices/wti", "/event-collision": "/news", "/earnings-gap": "/desk", "/signal-crosscheck": "/desk", "/news-evidence": "/news", "/theme-evidence": "/themes", "/gap-context": "/desk", "/fundamental-gap": "/desk", "/macro-context": "/world-markets", "/yield-curve-lab": "/world-markets", "/bond-tradeoffs": "/world-markets", "/crypto-inside": "/prices/bitcoin", "/crypto-liquidity": "/prices/bitcoin", "/derivatives-context": "/desk", "/global-peers": "/global", "/sector-replay": "/desk", "/session-planner": "/world-markets", "/change-digest": "/desk", "/data-confidence": "/desk"};
export const SERVICES = entries;
export const SERVICE_GROUPS: { id: ServiceGroup; name: string; en: string }[] = [
  { id: "decision", name: "판단 · 실험", en: "Decision labs" }, { id: "stocks", name: "시장 · 종목", en: "Stocks & markets" },
  { id: "funds", name: "ETF · 배당", en: "Funds & income" }, { id: "events", name: "사건 · 근거", en: "Events & evidence" },
  { id: "macro", name: "환율 · 경제 · 채권", en: "Macro & bonds" }, { id: "crypto", name: "디지털 자산", en: "Digital assets" },
];
export const serviceForPath = (path: string) => SERVICES.find(s => s.path === path.split(/[?#]/)[0].replace(/\/$/, ""));
export function serviceLink(path: string, context: { code?: string; market?: string; region?: string } = {}) {
  const query = new URLSearchParams();
  if (context.code && /^[A-Za-z0-9.-]{1,16}$/.test(context.code)) query.set("code", context.code);
  if (context.market && ["kospi", "kosdaq", "nasdaq"].includes(context.market)) query.set("market", context.market);
  if (context.region && ["KR", "US"].includes(context.region)) query.set("region", context.region);
  return path + (query.size ? `?${query}` : "");
}
