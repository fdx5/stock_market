import { useEffect, useMemo, useState } from "react";
import { Link } from "../router";
import { useLanguage } from "../i18n/LanguageContext";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";
import { useKospiHeaderQuotes } from "../useKospiNight";
import { useTreasuryHeadlines } from "../useTreasuryHeadlines";
import { useNasdaqFutures } from "./NasdaqFuturesBadges";
import "./marketQuoteRoller.css";

type Tone = "up" | "down" | "flat";
interface Slide {
  key: string; tag: string; name: string; value: string; change: string; tone: Tone;
  us?: boolean; to?: string; state?: string; live?: boolean; title?: string;
}

const toneOf = (value: number | null | undefined): Tone => value == null || !Number.isFinite(value) ? "flat" : value > 0 ? "up" : value < 0 ? "down" : "flat";
const num = (value: number | null | undefined, digits = 2) => value != null && Number.isFinite(value) && value > 0
  ? value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
const pctText = (value: number | null | undefined) => value != null && Number.isFinite(value)
  ? `${value > 0 ? "▲ " : value < 0 ? "▼ " : ""}${Math.abs(value).toFixed(2)}%` : "—";

/** Map header: indices, KOSPI 200 / NASDAQ 100 futures and US Treasury yields in one card,
 * the next sliding up from below every few seconds. Hover or focus pauses it; the arrows
 * step by hand. Same feeds as the command home's quote chips. */
export default function MarketQuoteRoller({ usFirst = false, interval = 3600 }: { usFirst?: boolean; interval?: number }) {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const { kospi, kosdaq } = useMarketIndices();
  const ticker = useMarketTicker();
  const kospiFutures = useKospiHeaderQuotes();
  const nasdaq = useNasdaqFutures();
  const treasury = useTreasuryHeadlines();

  const slides = useMemo<Slide[]>(() => {
    const quote = (symbol: string) => ticker.find(item => item.symbol === symbol);
    const dow = quote("^DJI"), ixic = quote("^IXIC");
    const kr: Slide[] = [
      { key: "kospi", tag: "KOSPI", name: L("코스피 지수", "KOSPI index"), value: num(kospi?.close), change: pctText(kospi?.change_pct), tone: toneOf(kospi?.change_pct), to: "/kospi" },
      { key: "kosdaq", tag: "KOSDAQ", name: L("코스닥 지수", "KOSDAQ index"), value: num(kosdaq?.close), change: pctText(kosdaq?.change_pct), tone: toneOf(kosdaq?.change_pct), to: "/kosdaq" },
      ...kospiFutures.map(({ session, quote: q, reference }): Slide => ({
        key: `k200-${session}`, tag: "K200 FUT", name: session === "day" ? L("코스피200 선물", "KOSPI 200 futures") : L("코스피200 야간선물", "KOSPI 200 night"),
        value: num(q.close), change: pctText(q.change_pct), tone: toneOf(q.change_pct),
        state: reference ? L("참고", "Ref.") : q.stale ? L("지연", "Delayed") : L("거래중", "Open"), live: !reference && !q.stale,
      })),
    ];
    const us: Slide[] = [
      { key: "dow", tag: "DOW", name: L("다우존스", "Dow Jones"), value: num(dow?.price), change: pctText(dow?.change_pct), tone: toneOf(dow?.change_pct), us: true, to: "/dow" },
      { key: "nasdaq", tag: "NASDAQ", name: L("나스닥 종합", "Nasdaq Composite"), value: num(ixic?.price), change: pctText(ixic?.change_pct), tone: toneOf(ixic?.change_pct), us: true, to: "/nasdaq" },
      ...(["day", "night"] as const).filter(window => nasdaq.trading(window)).map((window): Slide => {
        const q = nasdaq.quotes[window]!;
        return { key: `nq-${window}`, tag: "NQ FUT", name: window === "day" ? L("나스닥100 선물", "NASDAQ 100 futures") : L("나스닥100 야간선물", "NASDAQ 100 night"),
          value: num(q.close), change: pctText(q.change_pct), tone: toneOf(q.change_pct), us: true,
          state: q.stale ? L("지연", "Delayed") : L("거래중", "Open"), live: !q.stale };
      }),
      ...(["2", "10"] as const).map((tenor): Slide => {
        const q = treasury.find(item => item.tenor === tenor);
        const bp = q?.change_bp;
        return { key: `ust${tenor}`, tag: `US ${tenor}Y`, name: L(`미국 ${tenor}년 국채금리`, `US ${tenor}-year yield`),
          value: q?.yield_pct != null && Number.isFinite(q.yield_pct) ? `${q.yield_pct.toFixed(3)}%` : "—",
          change: bp != null && Number.isFinite(bp) ? `${bp > 0 ? "▲ " : bp < 0 ? "▼ " : ""}${Math.abs(bp).toFixed(1)}bp` : "—",
          tone: toneOf(bp), us: true, state: q?.stale ? L("지연", "Delayed") : undefined,
          title: L("전일 종가 대비 · 1bp = 0.01%p · CNBC / Tradeweb", "Vs. previous close · 1bp = 0.01pp · CNBC / Tradeweb") };
      }),
    ];
    return usFirst ? [...us, ...kr] : [...kr, ...us];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kospi, kosdaq, ticker, kospiFutures, nasdaq.quotes, nasdaq.trading, treasury, usFirst, lang]);

  const [index, setIndex] = useState(0);
  const [previous, setPrevious] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const current = count ? index % count : 0;
  const go = (delta: number) => { if (!count) return; setPrevious(current); setIndex((current + delta + count) % count); };
  useEffect(() => {
    if (paused || count < 2) return;
    const timer = window.setTimeout(() => go(1), interval);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, paused, count, interval]);

  if (!count) return null;
  return <div className={`ng-roller${paused ? " is-paused" : ""}`} role="group" aria-roledescription="carousel" aria-label={L("지수·선물·국채 시세", "Indices, futures and Treasury yields")}
    onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
    style={{ ["--roll-ms" as string]: `${interval}ms` }}>
    <div className="ng-roller-viewport" aria-live={paused ? "polite" : "off"}>
      {slides.map((slide, i) => {
        const state = i === current ? "on" : i === previous ? "off" : undefined;
        const body = <>
          <span className="ng-roller-label"><b>{slide.tag}</b><small>{slide.name}</small></span>
          <strong className="ng-roller-value">{slide.value}</strong>
          <span className="ng-roller-change">{slide.change}</span>
          {slide.state && <span className="ng-roller-state">{slide.live && <i aria-hidden="true" />}{slide.state}</span>}
        </>;
        return <div key={slide.key} className={`ng-roller-slide is-${slide.tone}`} data-roll={state} data-quote={slide.us ? "us" : "kr"} aria-hidden={i !== current} title={slide.title}>
          {slide.to ? <Link className="ng-roller-hit" to={slide.to} tabIndex={i === current ? 0 : -1}>{body}</Link> : <div className="ng-roller-hit">{body}</div>}
        </div>;
      })}
      <span key={`${current}-${paused}`} className="ng-roller-progress" aria-hidden="true" />
    </div>
    <div className="ng-roller-nav">
      <button type="button" aria-label={L("이전 시세", "Previous quote")} onClick={() => go(-1)}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 6.5 5 3.5 8 6.5" /></svg></button>
      <span className="ng-roller-count" aria-hidden="true">{current + 1}<i>/</i>{count}</span>
      <button type="button" aria-label={L("다음 시세", "Next quote")} onClick={() => go(1)}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" /></svg></button>
    </div>
  </div>;
}
