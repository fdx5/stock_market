import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useLanguage } from "../i18n/LanguageContext";
import { Link } from "../router";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";
import { useKospiHeaderQuotes } from "../useKospiNight";
import { useFxLevel } from "../neo/settings";
import { boardStocks, usePulseBoardMarket, type BoardMarket } from "../neo/pulseBoardData";
import { hasReturn, quoteColor, quotePct, tickerChangePct } from "../neo/marketQuote";
import PulseCinemaView, { type CinemaCamPreset } from "../neo/PulseCinemaView";
import PulseInvestorFlow from "../neo/PulseInvestorFlow";
import PulseStockPanel, { STOCK_PANEL_QUERY } from "../neo/PulseStockPanel";
import StockLogo from "../components/StockLogo";
import Scene from "./Scene";
import { remote } from "./assets";
import "./sky.css";

const fmt = (n?: number | null, min = 0) =>
  n != null && n > 0 && Number.isFinite(n)
    ? n.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: 2 })
    : "—";
function useMedia(q: string) {
  const [ok, set] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q),
      update = () => set(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [q]);
  return ok;
}
function tone(n?: number | null, us = false) {
  return !n ? "#baa7ff" : us ? (n > 0 ? "#54ffc1" : "#ff6476") : n > 0 ? "#ff7383" : "#55baff";
}
const meter = (color: string) => ({ "--tint": color }) as CSSProperties;

export default function SkyBoard() {
  const { lang } = useLanguage(),
    L = (a: string, b: string) => (lang === "ko" ? a : b);
  const [market, select] = useState<BoardMarket>("kospi");
  const [code, focus] = useState<string | null>(null);
  const [cam, setCam] = useState<CinemaCamPreset>("auto");
  const [cinema, showCinema] = useState(false);
  const [paused, pause] = useState(false);
  const [more, expand] = useState(false);
  const [hidden, hide] = useState(false);
  const [sort, order] = useState<"cap" | "gain" | "loss">("cap");
  const fx = useFxLevel(),
    wide = useMedia(STOCK_PANEL_QUERY),
    small = useMedia("(max-width: 699px)");
  const still = useMedia("(prefers-reduced-motion: reduce)") || fx === "minimal";
  const indices = useMarketIndices(),
    ticker = useMarketTicker(),
    futures = useKospiHeaderQuotes();
  const ndx = ticker.find((q) => q.symbol === "^NDX");
  const markets = [
    { key: "kospi" as const, label: "KOSPI", price: indices.kospi?.close, change: indices.kospi?.change_pct },
    { key: "kosdaq" as const, label: "KOSDAQ", price: indices.kosdaq?.close, change: indices.kosdaq?.change_pct },
    { key: "nasdaq100" as const, label: "NASDAQ 100", price: ndx?.price, change: tickerChangePct(ndx) },
  ];
  const us = market === "nasdaq100";
  const index = markets.find((m) => m.key === market)!;
  const snapshot = usePulseBoardMarket(market);
  const stocks = useMemo(() => boardStocks(snapshot.items), [snapshot.items]);
  const known = stocks.filter(hasReturn);
  const up = known.filter((s) => s.change_pct > 0).length,
    down = known.filter((s) => s.change_pct < 0).length;
  const visible = useMemo(
    () =>
      sort === "cap"
        ? stocks
        : [...stocks].sort(
            (a, b) =>
              Number(hasReturn(b)) - Number(hasReturn(a)) ||
              (hasReturn(a) && hasReturn(b) ? (b.change_pct - a.change_pct) * (sort === "gain" ? 1 : -1) : 0),
          ),
    [stocks, sort],
  );
  const item = stocks.find((x) => x.code === code);
  const move = item && hasReturn(item) ? item.change_pct : index.change;
  const color = tone(move, us);
  const mood = !move ? "calm" : move > 0 ? (us ? "usUp" : "up") : us ? "usDown" : "down";
  const light = !move ? "#9664ff" : move > 0 ? (us ? "#13efaa" : "#ff5426") : us ? "#ff3058" : "#188cff";
  const limit = small ? 12 : wide ? 50 : 20;
  const switchMarket = (key: BoardMarket) => {
    select(key);
    focus(null);
    expand(false);
  };
  const toggleCinema = () => {
    showCinema((v) => !v);
    setCam("auto");
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.repeat ||
        (e.target as Element)?.closest("input,textarea,select,[contenteditable],[role=dialog]")
      )
        return;
      if (e.key.toLowerCase() === "c") {
        e.preventDefault();
        toggleCinema();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <main className={`sky-board${hidden ? " is-hidden" : ""}`} style={meter(color)}>
      <div className="sky-world">
        <Scene
          tide={{ key: market + (code ?? ""), move, color: light, cinema, camera: cam, fx, paused: paused && !cinema }}
          manual={() => setCam("manual")}
        />
        <div className="sky-caption">
          <h1>
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <circle cx="16" cy="16" r="10" />
              <path d="M16 0 19 13 32 16 19 19 16 32 13 19 0 16 13 13Z" />
            </svg>
            {L("증시 전광판", "MARKET PULSE")}
          </h1>
          <div className="sky-subject">{item ? (us ? item.code : item.name) : index.label}</div>
          <strong>{fmt(item ? item.close : index.price, item && !us ? 0 : 2)}</strong>
          <span>{item && !hasReturn(item) ? "—" : quotePct(move)}</span>
          {item && <button onClick={() => focus(null)}>{index.label} ↩</button>}
        </div>
        <div className="sky-controls">
          <button
            aria-label={L("장면 일시정지", "Pause scene")}
            aria-pressed={paused}
            disabled={still}
            onClick={() => pause(!paused)}
          >
            <svg viewBox="0 0 20 20">
              <path d={paused || still ? "M6 3L17 10 6 17Z" : "M5 4H8V16H5ZM12 4H15V16H12Z"} />
            </svg>
          </button>
          <button
            onClick={() => setCam(cam === "auto" ? "manual" : "auto")}
            aria-pressed={cam === "auto"}
            title={L(
              "드래그 회전 · Shift+휠 또는 핀치 확대 · 더블클릭 초기화",
              "Drag to orbit · Shift+wheel or pinch to zoom · Double-click to reset",
            )}
          >
            {cam === "auto" ? L("자동 시점", "Auto") : L("자유 시점", "Free")}
          </button>
          <button onClick={toggleCinema} aria-label={L("시네마뷰", "Cinema")} title={L("시네마뷰 (C)", "Cinema (C)")}>
            <svg viewBox="0 0 20 20">
              <path fill="none" stroke="currentColor" strokeWidth="1.6" d="M2 8V3H8M12 3H18V8M18 12V17H12M8 17H2V12" />
            </svg>
            {L("시네마뷰", "Cinema")}
          </button>
        </div>
      </div>
      <section className="sky-data" aria-label={L("시장 시세", "Markets")}>
        <div className="sky-tabs" role="group" aria-label={L("시장 선택", "Select market")}>
          {markets.map((m) => (
            <button
              key={m.key}
              style={meter(tone(m.change, m.key === "nasdaq100"))}
              aria-pressed={market === m.key}
              onClick={() => switchMarket(m.key)}
            >
              <b>{m.label}</b>
              <strong>{fmt(m.price, 2)}</strong>
              <span>{quotePct(m.change)}</span>
            </button>
          ))}
        </div>
        {!hidden && (
          <>
            <div className="sky-toolbar">
              <div className="sky-count">
                <b style={{ color: tone(1, us) }}>
                  {L("상승", "Up")} {up}
                </b>
                <div>
                  {[up, known.length - up - down, down].map((v, i) => (
                    <i key={i} style={{ flex: v, background: tone(1 - i, us) }} />
                  ))}
                </div>
                <b style={{ color: tone(-1, us) }}>
                  {L("하락", "Down")} {down}
                </b>
              </div>
              <div className="sky-sort">
                {(["cap", "gain", "loss"] as const).map((k, i) => (
                  <button key={k} aria-pressed={sort === k} onClick={() => order(k)}>
                    {
                      [us ? L("비중순", "Weight") : L("시총순", "Size"), L("상승순", "Gainers"), L("하락순", "Losers")][
                        i
                      ]
                    }
                  </button>
                ))}
              </div>
            </div>
            <div className="sky-grid">
              {visible.slice(0, more ? 100 : limit).map((s) => (
                <button
                  key={s.code}
                  data-code={s.code}
                  style={
                    {
                      ...meter(quoteColor(s)),
                      "--heat": hasReturn(s) ? Math.min(28, 6 + Math.abs(s.change_pct) * 3) + "%" : "0%",
                    } as CSSProperties
                  }
                  title={s.name + " · " + s.sector}
                  aria-pressed={code === s.code}
                  onClick={() => focus(s.code === code ? null : s.code)}
                >
                  <span>
                    <StockLogo code={s.code} name={s.name} className="sky-logo" />
                    <b>{us ? s.code : s.name}</b>
                  </span>
                  <strong>{hasReturn(s) ? quotePct(s.change_pct) : "—"}</strong>
                  <small>
                    {fmt(s.close)}{" "}
                    <em>
                      {us
                        ? s.marcap.toFixed(2) + "%"
                        : s.marcap >= 1e12
                          ? (s.marcap / 1e12).toFixed(1) + L("조", "T")
                          : (s.marcap / 1e8).toFixed(0) + L("억", "×100M")}
                    </em>
                  </small>
                  <i style={{ width: (100 * s.marcap) / stocks[0].marcap + "%" }} />
                </button>
              ))}
            </div>
            {!stocks.length && (
              <p role="status">
                {snapshot.settled
                  ? L("시세 수신을 기다리고 있습니다.", "Quotes unavailable")
                  : L("시세 불러오는 중…", "Loading…")}
              </p>
            )}
            <div className="sky-meta">
              <span>
                {L("전일 대비", "vs. previous close")} ·{" "}
                {us ? L("지수 비중", "Index weight") : L("시가총액", "Market cap")} ·{" "}
                {Math.min(more ? 100 : limit, stocks.length)} / {stocks.length}{" "}
                {snapshot.delayed && L(" · 갱신 지연", " · Delayed")}
              </span>
              {stocks.length > limit && (
                <button aria-expanded={more} onClick={() => expand(!more)}>
                  {more ? L("접기 −", "Collapse −") : L("전체 보기 ＋", "Show all +")}
                </button>
              )}
            </div>
            {market !== "nasdaq100" && (
              <PulseInvestorFlow
                key={market}
                market={market}
                source={market === "kospi" ? indices.kospiInvestor : indices.kosdaqInvestor}
                quote={indices[market]}
              />
            )}
            <div className="sky-futures">
              {futures.map((f) => (
                <span key={f.session} style={meter(tone(f.quote.change_pct))}>
                  {f.session === "day"
                    ? L("코스피200 선물", "KOSPI 200 FUT")
                    : L("코스피200 야간선물", "KOSPI 200 NIGHT")}{" "}
                  {fmt(f.quote.close, 2)} <b>{quotePct(f.quote.change_pct)}</b>{" "}
                  {f.reference ? L("참고", "Ref.") : f.quote.stale ? L("지연", "Delayed") : L("거래중", "Open")}
                </span>
              ))}
            </div>
          </>
        )}
        <div className="sky-links">
          <button onClick={() => hide(!hidden)}>
            {hidden ? L("종목 보이기", "Show stocks") : L("종목 감추기", "Hide stocks")}
          </button>
        </div>
        <nav className="voyage-cards" aria-label={L("다른 장면", "Other worlds")}>
          {[
            ["dive", "/pulse-board?world=deep", L("딥 다이브", "Deep Dive")],
            ["ship", "/pulse-board-ship", L("선박 전광판", "Ship board")],
            ["exchange", "/exchange", L("증권 거래소", "Stock exchange")],
          ].map(([key, to, name]) => {
            const path = "/3d/voyage/" + key + ".webp";
            return (
              <Link key={key} to={to}>
                <img
                  src={remote(path)}
                  loading="lazy"
                  alt=""
                  width="900"
                  height="294"
                  onError={(e) => {
                    if (e.currentTarget.getAttribute("src") !== path) e.currentTarget.src = path;
                  }}
                />
                <span>
                  {name}
                  <b aria-hidden="true">↗</b>
                </span>
              </Link>
            );
          })}
        </nav>
      </section>
      {!cinema &&
        item &&
        (wide ? (
          <PulseStockPanel
            key={item.code}
            item={item}
            market={market}
            stocks={stocks}
            indexChange={index.change}
            onClose={() => focus(null)}
            lang={lang}
          />
        ) : (
          <div className="sky-mobile" style={meter(quoteColor(item))}>
            <Link to={`/stock/${encodeURIComponent(item.code)}`}>
              {item.name} · {fmt(item.close)} {hasReturn(item) ? quotePct(item.change_pct) : "—"} ↗
            </Link>
            <button onClick={() => focus(null)} aria-label={L("닫기", "Close")}>
              ×
            </button>
          </div>
        ))}
      {cinema && (
        <PulseCinemaView
          open
          variant="deep"
          lang={lang}
          mood={mood}
          market={market}
          markets={markets}
          futures={futures}
          stocks={visible}
          up={up}
          down={down}
          knownCount={known.length}
          focusedCode={code}
          camPreset={cam}
          onCamPreset={setCam}
          onSelectMarket={switchMarket}
          onFocusStock={focus}
          onClose={toggleCinema}
        />
      )}
    </main>
  );
}
