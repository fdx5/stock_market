import type { MarketMapItem, MarketSession, MarketTickerItem } from "../../api/client";

/** Futures are separate instruments: never apply their moves to the cash index. */
export function usOverviewQuotes(ticker: MarketTickerItem[], session?: MarketSession | null, english = false) {
  // The three benchmarks the news quotes — Dow, S&P 500, NASDAQ Composite — each
  // opening its own index page. Futures: each index's own contract (the Nasdaq one
  // trades on the Nasdaq-100, as every US index future does).
  const cash = [
    { symbol: "^DJI", name: english ? "DOW" : "다우", url: "/dow", futures: false },
    { symbol: "^GSPC", name: "S&P 500", url: "/sp500", futures: false },
    { symbol: "^IXIC", name: english ? "NASDAQ" : "나스닥", url: "/nasdaq", futures: false },
  ];
  const futures = [
    { symbol: "YM=F", name: english ? "Dow futures" : "다우 선물", url: "/dow", futures: true },
    { symbol: "ES=F", name: english ? "S&P 500 futures" : "S&P 500 선물", url: "/sp500", futures: true },
    { symbol: "NQ=F", name: english ? "NASDAQ 100 futures" : "나스닥100 선물", url: "/nasdaq100", futures: true },
  ];
  const extended = session === "pre" || session === "post" || session === "overnight";
  return (extended ? [...futures, ...cash] : [...cash, ...futures]).map(entry => {
    const quote = ticker.find(item => item.symbol === entry.symbol);
    return { ...entry, price: quote?.price, change: quote?.change_pct, points: quote?.points ?? [],
      basis: entry.futures ? (english ? "Futures · may be delayed" : "선물 · 지연 가능") : (english ? "Cash index · regular session" : "현물지수 · 정규장 기준"),
      time: quote?.quote_time ? new Date(quote.quote_time * 1000).toISOString() : undefined };
  });
}

/** Exclude untraded regular/older-session rows from extended-session aggregates. */
export function usSessionItems(items: MarketMapItem[], session?: MarketSession | null) {
  return session === "pre" || session === "post" || session === "overnight" ? items.filter(item => item.session === session) : items;
}
