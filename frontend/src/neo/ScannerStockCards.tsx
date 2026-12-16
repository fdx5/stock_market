import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api, US_SCANNER_MARKETS, type MarketMapItem, type ScannerStockMarket, type ScannerStockQuote, type ScannerStockRange } from "../api/client";
import StockLogo from "../components/StockLogo";
import { useLanguage } from "../i18n/LanguageContext";
import { startVisibilityAwareInterval } from "../pollVisibility";
import { Link } from "../router";
import { quoteChange, quotePct } from "./marketQuote";
import NeoIcon from "./NeoIcon";
import RollingQuote from "./RollingQuote";
import ScannerStockEditor from "./ScannerStockEditor";
import { KOSPI_SCANNER_STOCKS, readScannerPreferences, saveScannerPreferences, SCANNER_DEFAULT_COUNT, SCANNER_PREFS_KEY, type ScannerPreferences, type ScannerStock } from "./scannerStockPreferences";
import "./scannerStockCards.css";

const LEADER_REFRESH_MS = 50_000;
const QUOTE_REFRESH_MS = 20_000;
const RANGE_REFRESH_MS = 5 * 60_000;
const EMPTY_STOCKS: readonly ScannerStock[] = [];
const MARKET_TITLE = { kospi: "KOSPI", kosdaq: "KOSDAQ", nasdaq100: "NASDAQ 100", nasdaq: "NASDAQ", dow: "DOW" };

function positive(value?: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0;
}

function marketCap(quote: ScannerStockQuote | undefined, us: boolean): number | null {
  const value = us ? quote?.market_cap : quote?.marcap;
  return positive(value) ? value : null;
}

function formatMarketCap(value: number | null, us: boolean, korean: boolean) {
  if (!positive(value)) return "—";
  const compact = (number: number) => number.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (us) return `$${value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 })}`;
  if (!korean) return `${value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 })} KRW`;
  if (value >= 1e12) return `${compact(value / 1e12)}조원`;
  if (value >= 1e8) return `${Math.round(value / 1e8).toLocaleString("ko-KR")}억원`;
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function useScannerLeaders(market: ScannerStockMarket, enabled: boolean, retry: number) {
  const [items, setItems] = useState<ScannerStockQuote[]>([]);
  const [failed, setFailed] = useState(false);
  const [basis, setBasis] = useState<"turnover" | "marcap">("turnover");
  useEffect(() => {
    if (!enabled || market === "kospi") return;
    const controller = new AbortController();
    let inFlight = false;
    const load = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const response = await api.scannerLeaders(market, controller.signal);
        if (!controller.signal.aborted) {
          setItems(response.items.slice(0, SCANNER_DEFAULT_COUNT));
          setBasis(response.basis ?? "turnover");
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        inFlight = false;
      }
    };
    void load();
    const stop = startVisibilityAwareInterval(load, LEADER_REFRESH_MS);
    return () => { controller.abort(); stop(); };
  }, [enabled, market, retry]);
  return { items, failed, basis };
}

function useMissingQuotes(market: ScannerStockMarket, missingCodes: string) {
  const [quotes, setQuotes] = useState<Record<string, ScannerStockQuote>>({});
  useEffect(() => {
    if (!missingCodes) return;
    const controller = new AbortController();
    const codes = missingCodes.split(",");
    const fetchQuote = US_SCANNER_MARKETS.has(market) ? api.usStockQuote : api.quote;
    let inFlight = false;
    const load = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const responses = await Promise.allSettled(codes.map(code => fetchQuote(code, controller.signal)));
        if (controller.signal.aborted) return;
        setQuotes(previous => Object.fromEntries(codes.flatMap((code, index) => {
          const response = responses[index];
          const quote = response.status === "fulfilled" && positive(response.value?.close) ? response.value : previous[code];
          return quote ? [[code, quote]] : [];
        })));
      } finally {
        inFlight = false;
      }
    };
    // A map refresh can satisfy these quotes while the scanner first mounts.
    const first = window.setTimeout(load, 600);
    const stop = startVisibilityAwareInterval(load, QUOTE_REFRESH_MS);
    return () => { controller.abort(); window.clearTimeout(first); stop(); };
  }, [market, missingCodes]);
  return quotes;
}

function useStockRanges(market: ScannerStockMarket, codesKey: string) {
  const [ranges, setRanges] = useState<Record<string, ScannerStockRange>>({});
  useEffect(() => {
    if (!codesKey) return;
    const codes = codesKey.split(",");
    const controller = new AbortController();
    let inFlight = false;
    const load = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const response = await api.scannerRanges(codes, US_SCANNER_MARKETS.has(market) ? "us" : "kr", controller.signal);
        if (!controller.signal.aborted) setRanges(previous => Object.fromEntries(codes.flatMap(code => {
          const value = response.items[code] ?? previous[code];
          return value ? [[code, value]] : [];
        })));
      } catch { /* A missing range does not hide the quote. */ }
      finally { inFlight = false; }
    };
    void load();
    const stop = startVisibilityAwareInterval(load, RANGE_REFRESH_MS);
    return () => { controller.abort(); stop(); };
  }, [codesKey, market]);
  return ranges;
}

function StockCard({ stock, quote, cap, range, us }: {
  stock: ScannerStock;
  quote?: ScannerStockQuote;
  cap: number | null;
  range?: ScannerStockRange;
  us: boolean;
}) {
  const { lang } = useLanguage();
  const digits = us ? 2 : 0;
  const price = (amount?: number | null) => positive(amount)
    ? amount.toLocaleString(lang === "ko" ? "ko-KR" : "en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    : "—";
  const movement = quote?.change_pct ?? quote?.change;
  const tone = movement != null && movement > 0 ? "up" : movement != null && movement < 0 ? "down" : "flat";
  const close = quote?.close;
  // Direction of the latest tick (not the day's change) colours the roll.
  const lastClose = useRef(close);
  const tick = useRef<"up" | "down" | undefined>(undefined);
  if (positive(close) && positive(lastClose.current) && close !== lastClose.current) tick.current = close > lastClose.current ? "up" : "down";
  lastClose.current = close;
  const low = range?.week52_low, high = range?.week52_high;
  const position = positive(close) && positive(low) && positive(high) && high > low
    ? Math.min(100, Math.max(0, (close - low) / (high - low) * 100))
    : null;

  return <Link to={`/stock/${encodeURIComponent(stock.code)}`} className={`sc-pin-card sc-pin-card--${tone}`}>
    <span className="sc-pin-identity">
      <StockLogo code={stock.code} name={stock.name} className="sc-pin-logo" />
      <span className="sc-pin-name"><strong title={stock.name}>{stock.name}</strong></span>
    </span>
    <span className="sc-pin-quote">
      <span className="sc-pin-price"><strong><RollingQuote text={price(close)} tick={tick.current} /></strong>{positive(close) && <small>{us ? "USD" : lang === "ko" ? "원" : "KRW"}</small>}</span>
      <span className="sc-pin-change" aria-label={lang === "ko" ? "전일 대비 등락" : "Change from previous close"}>
        <span><RollingQuote text={positive(close) ? quoteChange(quote?.change, digits) : "—"} tick={tick.current} /></span>
        <b><RollingQuote text={positive(close) ? quotePct(quote?.change_pct) : "—"} tick={tick.current} /></b>
      </span>
    </span>
    <span className="sc-pin-range">
      <span className="sc-pin-cap">
        <small>{lang === "ko" ? "시가총액" : "Market cap"}</small>
        <b>{formatMarketCap(cap, us, lang === "ko")}</b>
      </span>
      <span className="sc-pin-range-caption">{lang === "ko" ? "52주 범위" : "52-week range"}</span>
      <span className="sc-pin-range-track" aria-hidden="true">{position != null && <i style={{ insetInlineStart: `${position}%` }} />}</span>
      <span className="sc-pin-range-values">
        <span><small>{lang === "ko" ? "최저" : "Low"}</small><b>{price(low)}</b></span>
        <span><small>{lang === "ko" ? "최고" : "High"}</small><b>{price(high)}</b></span>
      </span>
    </span>
  </Link>;
}

export default function ScannerStockCards({ market, snapshot, comparison }: { comparison?: boolean; market: ScannerStockMarket; snapshot: MarketMapItem[] }) {
  const { lang } = useLanguage();
  const heading = useId();
  const body = useId();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const [preferences, setPreferences] = useState(readScannerPreferences);
  const { collapsed } = preferences;
  const saved = preferences.lists[market];
  const [editing, setEditing] = useState(false);
  const [retry, retryLeaders] = useState(0);
  const editButton = useRef<HTMLButtonElement>(null);
  const [memoryOnly, setMemoryOnly] = useState(false);
  const { items: leaders, failed, basis } = useScannerLeaders(market, saved === null && !collapsed, retry);
  const defaults = market === "kospi" ? KOSPI_SCANNER_STOCKS : leaders.length ? leaders : EMPTY_STOCKS;
  const stocks = saved ?? defaults;
  const us = US_SCANNER_MARKETS.has(market);
  const observed = useMemo(() => new Map(snapshot.filter(row => positive(row.close)).map(row => [row.code, row])), [snapshot]);
  const ranked = useMemo(() => new Map((saved === null ? leaders : []).filter(row => positive(row.close)).map(row => [row.code, row])), [leaders, saved]);
  const missingCodes = collapsed ? "" : stocks.filter(({ code }) => {
    const live = observed.get(code), leader = ranked.get(code);
    return (!live && !leader) || (marketCap(live, us) === null && marketCap(leader, us) === null);
  }).map(({ code }) => code).sort().join(",");
  const quotes = useMissingQuotes(market, missingCodes);
  const ranges = useStockRanges(market, collapsed ? "" : stocks.map(stock => stock.code).sort().join(","));
  const waiting = saved === null && !defaults.length;

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === SCANNER_PREFS_KEY || event.key === null) {
        setPreferences(readScannerPreferences());
        setMemoryOnly(false);
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const updatePreferences = (update: (current: ScannerPreferences) => ScannerPreferences) => {
    const result = saveScannerPreferences(update);
    setPreferences(result.preferences);
    setMemoryOnly(!result.persisted);
  };
  const save = (values: ScannerStock[] | null) => {
    updatePreferences(current => ({ ...current, lists: { ...current.lists, [market]: values } }));
    setEditing(false);
  };

  return <section className="sc-pins" aria-labelledby={heading} data-quote={US_SCANNER_MARKETS.has(market) ? "us" : undefined}>
    <header className="sc-pins-head">
      <div>
        <h3 id={heading}>{comparison ? L("관심 종목", "Watchlist") : L("종목 카드", "Stock cards")}</h3>
        <span>{saved !== null ? L("내 목록", "My list") : market === "kospi" ? L("기본 구성", "Default list") : US_SCANNER_MARKETS.has(market) ? (basis === "marcap" ? L("지수 비중 상위", "Top index weight") : L("정규장 거래대금 추정 상위", "Estimated regular-session turnover")) : L("거래대금 상위", "Top turnover")}</span>
      </div>
      <div className="sc-pins-actions">
        {!collapsed && <button ref={editButton} className="sc-pin-edit" type="button" onClick={() => setEditing(true)}>
          <NeoIcon name="settings" />{L("편집", "Edit")}
        </button>}
        <button className="sc-pin-toggle" type="button" aria-expanded={!collapsed} aria-controls={body}
          onClick={() => updatePreferences(current => ({ ...current, collapsed: !current.collapsed }))}>
          {collapsed ? L("펼치기", "Expand") : L("접기", "Collapse")}<NeoIcon name="chevron" />
        </button>
      </div>
    </header>
    <div id={body} hidden={collapsed}>{!collapsed && <>
      {stocks.length > 0 && <div className="sc-pin-grid">
        {stocks.map(stock => {
          const live = observed.get(stock.code), leader = ranked.get(stock.code), detail = quotes[stock.code];
          return <StockCard key={stock.code} stock={stock} quote={live ?? leader ?? detail}
            cap={marketCap(live, us) ?? marketCap(leader, us) ?? marketCap(detail, us)} range={ranges[stock.code]} us={us} />;
        })}
      </div>}
      {waiting && (failed
        ? <div className="sc-pin-empty" role="status">{L("거래대금 순위를 확인할 수 없습니다.", "Turnover rankings are unavailable.")} <button type="button" onClick={() => retryLeaders(value => value + 1)}>{L("다시 시도", "Retry")}</button></div>
        : <div className="sc-pin-grid" role="status" aria-label={L("거래대금 순위 불러오는 중", "Loading turnover rankings")}>
            {Array.from({ length: SCANNER_DEFAULT_COUNT }, (_, index) => <span className="sc-pin-card sc-pin-placeholder" key={index} aria-hidden="true"><i /><i /><i /></span>)}
          </div>)}
      {saved?.length === 0 && <div className="sc-pin-empty">
        {L("등록한 종목이 없습니다.", "You have no saved stocks.")}
        <button type="button" onClick={() => setEditing(true)}>{L("종목 추가", "Add stocks")}</button>
      </div>}
    </>}</div>
    {memoryOnly && <p className="sc-pin-status" role="status">{L("브라우저 저장을 사용할 수 없어 이번 방문에만 적용됩니다.", "Browser storage is unavailable. Changes apply to this visit only.")}</p>}
    {editing && <ScannerStockEditor market={market} marketTitle={MARKET_TITLE[market]} stocks={stocks} suggestions={US_SCANNER_MARKETS.has(market) ? leaders : snapshot} customized={saved !== null}
      onSave={save} onClose={() => setEditing(false)} returnFocus={editButton} />}
  </section>;
}
