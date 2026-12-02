import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { useLanguage } from "../../i18n/LanguageContext";
import { useMarketIndices } from "../../useMarketIndices";
import { useMarketTicker } from "../../useMarketTicker";
import { tickerChangePct } from "../marketQuote";
import PulseStockPanel from "../PulseStockPanel";
import { enterRoom } from "./scene";
import { marketNames, type MarketSelection, type WaveMarket } from "./marketWindows";
import WaveHotNewsLed from "./WaveHotNewsLed";
import "./waveZone.css";

type WavePanelMode = WaveMarket | "HOT_NEWS";

const paths = {
  wave: "M1 10c4 0 4-6 8-6s4 6 8 6 5-5 7-5M1 16c4 0 4-6 8-6s4 6 8 6 5-5 7-5M1 22c4 0 4-6 8-6s4 6 8 6 5-5 7-5",
  screen: "M3 5h18v13H3zM8 21h8M12 18v3M6 9h3m2 0h2m2 0h3M6 13h6m2 0h4",
  seat: "M5 12V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5M5 11H2v7h20v-7h-3v4H5zM5 18v3m14-3v3",
  expand: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v5m0-9v.1",
  zoomReset: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35M8 11h6",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
function isMobileOrTablet(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const narrow = window.innerWidth <= 1024;
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  const ipadDesktopUa = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return mobileUa || ipadDesktopUa || coarse || narrow;
}

export default function WaveZone() {
  const canvas = useRef<HTMLCanvasElement | null>(null), viewport = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const newsOverlay = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof enterRoom>>();
  const [failure, fail] = useState(false), [version, retry] = useState(0);
  const [status, setStatus] = useState(""), [led, setLed] = useState(false), [seated, sit] = useState(false);
  const [expanded, expand] = useState(isMobileOrTablet), [guide, showGuide] = useState(false);
  const [stock, selectStock] = useState<MarketSelection | null>(null);
  const [mode, setMode] = useState<WavePanelMode>("KOSPI");
  const [focusNews, setFocusNews] = useState(false);
  const [zoom, setZoom] = useState(1);
  const hotNewsActive = led && !failure && mode === "HOT_NEWS";
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const indices = useMarketIndices();
  const ticker = useMarketTicker();
  const ndx = ticker.find(item => item.symbol === "^NDX");
  const indexChange = stock
    ? stock.market === "kospi"
      ? indices.kospi?.change_pct
      : stock.market === "kosdaq"
        ? indices.kosdaq?.change_pct
        : tickerChangePct(ndx)
    : undefined;

  useEffect(() => {
    const el = document.createElement("canvas");
    el.className = "wz-view";
    el.tabIndex = 0;
    el.setAttribute("aria-label", viewport.current!.getAttribute("aria-label")!);
    viewport.current!.appendChild(el);
    canvas.current = el;
    try {
      scene.current = enterRoom(el, setStatus, () => fail(true), selectStock, controls.current!, setZoom, newsOverlay.current);
      el.focus({ preventScroll: true });
    } catch (error) { console.error("Wave Zone", error); fail(true); }
    return () => { scene.current?.dispose(); scene.current = undefined; canvas.current = null; el.remove(); };
  }, [version]);
  useEffect(() => { scene.current?.setLed(led && mode !== "HOT_NEWS"); }, [led, mode, version]);
  useEffect(() => { scene.current?.setLedFrame(led && !failure); }, [led, failure, version]);
  useEffect(() => { if (mode !== "HOT_NEWS") scene.current?.setMarket(mode); }, [mode, version]);
  useEffect(() => { scene.current?.setSeated(seated); if (!seated) setZoom(1); }, [seated, version]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (focusNews) { setFocusNews(false); return; }
      expand(false); showGuide(false); selectStock(null);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focusNews]);
  const stick = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const r = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - r.left - r.width / 2) / (r.width * .35), y = (event.clientY - r.top - r.height / 2) / (r.height * .35);
    const scale = Math.max(1, Math.hypot(x, y));
    scene.current?.setStick(x / scale, y / scale);
    event.currentTarget.style.setProperty("--stick-x", (x / scale * 18) + "px");
    event.currentTarget.style.setProperty("--stick-y", (y / scale * 18) + "px");
  };
  return <section className="wz" data-expanded={expanded || undefined} aria-label="Wave Zone">
    <div ref={viewport} className="wz-viewport" aria-label={L("파도 라운지 3D 탐험. WASD 이동, 드래그로 둘러보기, 착석 시 스크롤·핀치 확대", "Wave lounge. WASD to walk, drag to look, scroll or pinch to zoom while seated.")} />
    <div
      ref={newsOverlay}
      className={`wz-led-news${focusNews ? " is-focused" : ""}`}
      data-focused={focusNews ? "true" : undefined}
      hidden={!hotNewsActive}
      aria-label={L("투명 LED 오늘의 핫 뉴스", "Transparent LED Today's Hot News")}
    >
      <WaveHotNewsLed
        active={hotNewsActive}
        focused={focusNews}
        onToggleFocus={() => setFocusNews(f => !f)}
        lang={lang}
      />
    </div>
    <div className="wz-window-controls" ref={controls} hidden={!led || failure} role="group" aria-label={L("중앙창 시장 및 핫 뉴스 선택", "Select a market or hot news on the center window")}>
      {marketNames.map(name => (
        <button
          type="button"
          key={name}
          aria-pressed={mode === name}
          onClick={() => { setMode(name); setFocusNews(false); selectStock(null); }}
        >
          {name}
        </button>
      ))}
      <button
        type="button"
        className="wz-window-news-btn"
        aria-pressed={mode === "HOT_NEWS"}
        onClick={() => { setMode("HOT_NEWS"); selectStock(null); }}
      >
        {L("오늘의 핫 뉴스", "Hot News")}
      </button>
    </div>
    <header className="wz-head"><div className="wz-title"><Icon name="wave" /><h1>Wave Zone</h1></div>
      <div className="wz-options"><button aria-label={L("탐험 도움말", "Controls")} aria-expanded={guide} onClick={() => showGuide(!guide)}><Icon name="info" /></button><button aria-label={expanded ? L("기본 화면", "Exit immersive view") : L("몰입 화면", "Immersive view")} aria-pressed={expanded} onClick={() => expand(!expanded)}><Icon name="expand" /></button></div>
    </header>
    {guide && <aside className="wz-guide">
      <strong>{L("라운지 탐험", "Lounge controls")}</strong>
      <p>{L("WASD, 방향키 또는 왼쪽 터치 스틱으로 이동합니다. 소파에 앉아 마우스 휠·드래그 또는 두 손가락 핀치로 LED 맵 곳곳을 확대해 볼 수 있으며, 종목을 클릭하면 상세 패널이 열립니다.", "Walk with WASD, arrow keys or the touch stick. While seated, scroll or pinch to zoom and drag to pan the LED map. Click any stock tile to open its detail panel.")}</p>
      <small>{status}</small>
      <p className="wz-material-credit">
        <a href="https://commons.wikimedia.org/wiki/File:Overhead_view_of_waves_on_the_shore.webm" target="_blank" rel="noreferrer">{L("포말 원본 영상", "Foam footage")}</a> · MGA Photography · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a> · {L("잘라 색과 명암을 변환함", "Cropped and tone-mapped")}
      </p>
    </aside>}
    {failure && <div className="wz-failure" role="alert"><strong>{L("3D 화면을 열 수 없습니다", "3D rendering is unavailable")}</strong><p>{L("브라우저의 하드웨어 가속을 확인해 주세요.", "Check hardware acceleration in your browser.")}</p><button onClick={() => { fail(false); retry(n => n + 1); }}>{L("다시 열기", "Try again")}</button></div>}
    {!seated && <div className="wz-stick" aria-label={L("이동 스틱", "Movement stick")} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); stick(e); }} onPointerMove={stick} onLostPointerCapture={e => { scene.current?.setStick(0, 0); e.currentTarget.style.removeProperty("--stick-x"); e.currentTarget.style.removeProperty("--stick-y"); }}><i /></div>}
    {stock && led && (
      <PulseStockPanel
        key={`${stock.market}-${stock.item.code}`}
        item={stock.item}
        stocks={stock.stocks}
        market={stock.market}
        indexChange={indexChange}
        onClose={() => selectStock(null)}
        lang={lang}
      />
    )}
    <div className="wz-dock">
      <button disabled={failure} aria-pressed={led} onClick={() => { setLed(!led); selectStock(null); canvas.current?.focus(); }}><Icon name="screen" /><span>LED</span><b className="wz-switch" /></button>
      <button disabled={failure} aria-pressed={seated} onClick={() => { sit(!seated); canvas.current?.focus(); }}><Icon name="seat" /><span>{seated ? L("일어서기", "Stand up") : L("소파에 앉기", "Take a seat")}</span></button>
      {seated && zoom > 1.05 && (
        <button disabled={failure} onClick={() => { scene.current?.resetZoom(); canvas.current?.focus(); }} title={L("확대 초기화 (더블클릭)", "Reset zoom (double-click)")}>
          <Icon name="zoomReset" /><span>{zoom.toFixed(1)}×</span>
        </button>
      )}
    </div>
  </section>;
}
