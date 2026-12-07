/** Which market (KR or US) the reader was last looking at, so a generic link to
 * 급등·급락 이유 opens that market's tab (2026-12-07, owner's call): coming from the
 * Nasdaq page, a US index on the command home or a US stock it opens 나스닥100;
 * from KOSPI/KOSDAQ pages or a Korean stock it opens 코스피·코스닥. */

export type MarketContext = "kr" | "us";
const KEY = "kstock:market-context";

export function marketOfUrl(url: string): MarketContext | null {
  const { pathname: path, searchParams } = new URL(url, window.location.origin);
  const market = (searchParams.get("market") || "").toLowerCase();
  if (/^(us|nasdaq|nasdaq100|sp500|dow|us_etf)$/.test(market)) return "us";
  if (/^(kr|kospi|kosdaq|kr_etf)$/.test(market)) return "kr";
  const stock = path.match(/^\/(?:stock|etf)\/([^/]+)/)?.[1];
  if (stock && stock !== "kr" && stock !== "us") return /^\d/.test(stock) ? "kr" : "us";
  if (/^\/(global|nasdaq|sp500|dow|nasdaq100|nasdaq-100|nasdaq-map|nasdaq100-map|sp500-map|dow-map|etf\/us|community\/global|movers\/us)(\/|$)/.test(path)
    || /^\/us[-/]/.test(path)) return "us";
  if (/^\/(desk|map|kospi|kosdaq|kospi-100|kosdaq-100|kosdaq-map|etf\/kr|community\/kr|themes|market-brief|movers)(\/|$)/.test(path)) return "kr";
  if (path === "/" && !searchParams.has("command")) return "kr"; // / is the KOSPI map
  return null;
}

export function rememberMarket(url: string): void {
  const market = marketOfUrl(url);
  if (!market) return;
  try { sessionStorage.setItem(KEY, market); } catch { /* private mode */ }
}

export function lastMarket(): MarketContext | null {
  try {
    const value = sessionStorage.getItem(KEY);
    return value === "kr" || value === "us" ? value : null;
  } catch {
    return null;
  }
}

const MOVERS = /^\/movers(?:\/us)?\/?$/;

/** The 급등·급락 tab to open for an in-app link to /movers or /movers/us. Switching tabs
 * on the movers page itself, archive editions and other links are left alone. */
export function moversForContext(target: string, from: string): string {
  const url = new URL(target, window.location.origin);
  if (!MOVERS.test(url.pathname) || /^\/movers(\/|$)/.test(new URL(from, window.location.origin).pathname)) return target;
  const market = lastMarket();
  if (!market) return target;
  url.pathname = market === "us" ? "/movers/us" : "/movers";
  return url.pathname + url.search + url.hash;
}
