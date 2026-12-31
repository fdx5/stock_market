import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { useLanguage } from "../../i18n/LanguageContext";
import { useMarketIndices } from "../../useMarketIndices";
import { useMarketTicker } from "../../useMarketTicker";
import { tickerChangePct } from "../marketQuote";
import PulseStockPanel from "../PulseStockPanel";
import { cdn } from "../../staticCdn";
import { fetchGitAsset, gitSources } from "../../gitAssets";
import type { SkyMode } from "./ocean";
import { enterRoom, type WaveLoadProgress, type WaveLoadStage } from "./scene";
import { TIDE_SIGNALS, type TideEvent, type TideSignal } from "./tideSignals";
import { marketNames, panoramaMarkets, type PanoramaMarket, type MarketSelection, type WaveMarket } from "./marketWindows";
import WaveHotNewsLed from "./WaveHotNewsLed";
import "./waveZone.css";

const SkyRail = lazy(() => import("./skyRail/SkyRail"));

type WavePanelMode = WaveMarket | "HOT_NEWS";

const paths = {
  wave: "M1 10c4 0 4-6 8-6s4 6 8 6 5-5 7-5M1 16c4 0 4-6 8-6s4 6 8 6 5-5 7-5M1 22c4 0 4-6 8-6s4 6 8 6 5-5 7-5",
  horizon: "M2 15h20M6 12a6 6 0 0 1 12 0M4 18h16M8 21h8M12 1v2M3 4l2 2m16-2-2 2",
  observatory: "M2 20h20M4 20v-7a8 8 0 1 1 16 0v7M3 13h18M10 20v-4h4v4M12 5v8",
  moon: "M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12ZM17 3v6m-3-3h6",
  screen: "M3 5h18v13H3zM8 21h8M12 18v3M6 9h3m2 0h2m2 0h3M6 13h6m2 0h4",
  seat: "M5 12V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5M5 11H2v7h20v-7h-3v4H5zM5 18v3m14-3v3",
  expand: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
  rail: "M6 17V9a6 6 0 0 1 12 0v8zM6 12h12M12 3v9M3 21h18M9 21l1-4m5 4-1-4",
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

// A device whose GPU dropped the room opens straight at the lite level that worked for
// it, for a month ("level:time"; ?wzlite=0|1|2 forces a level).
const LITE_KEY = "wz-gpu-lite";
const LITE_DAYS = 30;
const LITE_MAX = 2;
function rememberedLite() {
  try {
    const forced = new URLSearchParams(location.search).get("wzlite");
    if (forced && /^[0-2]$/.test(forced)) return Number(forced);
    const [level, at] = (localStorage.getItem(LITE_KEY) || "").split(":").map(Number);
    return at > 0 && Date.now() - at < LITE_DAYS * 864e5 ? Math.min(LITE_MAX, level || 0) : 0;
  } catch { return 0; }
}

function wantsDirectRail(autoRail?: boolean): boolean {
  if (autoRail) return true;
  if (typeof window === "undefined") return false;
  const p = window.location.pathname.replace(/\/+$/, "");
  if (p === "/wave-zone/rail") return true;
  const q = new URLSearchParams(window.location.search);
  const flag = (q.get("rail") || q.get("mode") || "").toLowerCase();
  return flag === "1" || flag === "true" || flag === "rail";
}

function syncWaveUrl(toRail: boolean) {
  try {
    const u = new URL(window.location.href);
    u.pathname = toRail ? "/wave-zone/rail" : "/wave-zone";
    u.searchParams.delete("rail");
    if (!toRail) u.searchParams.delete("chapter");
    if ((u.searchParams.get("mode") || "").toLowerCase() === "rail") u.searchParams.delete("mode");
    const next = u.pathname + (u.search ? u.search : "") + (u.hash ? u.hash : "");
    if (next !== window.location.pathname + window.location.search + window.location.hash) {
      window.history.replaceState(window.history.state, "", next);
    }
  } catch { /* ignore */ }
}

export default function WaveZone({ autoRail = false }: { autoRail?: boolean }) {
  const initialRail = useRef(wantsDirectRail(autoRail));
  const canvas = useRef<HTMLCanvasElement | null>(null), viewport = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const newsOverlay = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof enterRoom>>();
  const [failure, fail] = useState(false), [version, retry] = useState(0);
  const [failReason, setFailReason] = useState("");
  const liteRef = useRef(rememberedLite());
  const [status, setStatus] = useState(""), [led, setLed] = useState(true), [seated, sit] = useState(false);
  const [expanded, expand] = useState(() => initialRail.current || isMobileOrTablet()), [guide, showGuide] = useState(false);
  const [stock, selectStock] = useState<MarketSelection | null>(null);
  const [tide, setTide] = useState<TideEvent>({ found: [], complete: false });
  const [tideCard, showTideCard] = useState<{ signal: TideSignal; complete: boolean } | null>(null);
  const [scenic, setScenic] = useState(false);
  const [sky, setSky] = useState<SkyMode>("aurora");
  const [skyOpen, showSky] = useState(false);
  const [mode, setMode] = useState<WavePanelMode>("KOSPI");
  const [panorama, setPanorama] = useState(false), [west, setWest] = useState(false);
  const [frontMarket, setFrontMarket] = useState<PanoramaMarket>("KOSPI");
  const [playing, setPlaying] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [focusNews, setFocusNews] = useState(false);
  // Aboard the Sky Rail the room pauses; on desktop Sky Rail stays warm in memory so re-boarding is instant (0ms reload!).
  // Direct /wave-zone/rail or ?rail=1 entry skips loading the lounge first and launches straight into the departing train!
  const [riding, ride] = useState(() => initialRail.current);
  const [railMounted, mountRail] = useState(() => initialRail.current);
  const [cleared, clearRoom] = useState(() => initialRail.current);
  const [atGate, setAtGate] = useState(false);
  const wasExpanded = useRef(isMobileOrTablet()), fromGate = useRef(false), prefetchedRail = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [loadInfo, setLoadInfo] = useState<WaveLoadProgress>({ progress: 0.06, stage: "init", loaded: 0, total: 0, files: [] });
  const [displayProgress, setDisplayProgress] = useState(0.06);
  const [loaderPhase, setLoaderPhase] = useState<"loading" | "leaving" | "done">("loading");
  const targetProgressRef = useRef(0.06);
  const readyRef = useRef(false);
  const ledVisible = led && !scenic;
  const hotNewsActive = ledVisible && !failure && !west && !panorama && mode === "HOT_NEWS";
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const indices = useMarketIndices();
  const ticker = useMarketTicker();
  const usQuote = (symbol: string) => ticker.find(item => item.symbol === symbol);
  const US_SYMBOL: Record<string, string> = { "S&P 500": "^GSPC", NASDAQ: "^IXIC", "DOW 30": "^DJI" };
  const indexChange = stock
    ? stock.market === "kospi"
      ? indices.kospi?.change_pct
      : stock.market === "kosdaq"
        ? indices.kosdaq?.change_pct
        : tickerChangePct(usQuote(US_SYMBOL[stock.label] ?? "^IXIC"))
    : undefined;
  // The LED's benchmark strip: New York's three, then Seoul's two.
  const dji = usQuote("^DJI"), spx = usQuote("^GSPC"), ixic = usQuote("^IXIC");
  const benchmarks = useMemo(() => [
    { label: "DOW", value: dji?.price, change: tickerChangePct(dji) },
    { label: "S&P 500", value: spx?.price, change: tickerChangePct(spx) },
    { label: "NASDAQ", value: ixic?.price, change: tickerChangePct(ixic) },
    { label: "KOSPI", value: indices.kospi?.close, change: indices.kospi?.change_pct },
    { label: "KOSDAQ", value: indices.kosdaq?.close, change: indices.kosdaq?.change_pct },
  ], [dji?.price, dji?.change_pct, spx?.price, spx?.change_pct, ixic?.price, ixic?.change_pct, indices.kospi?.close, indices.kospi?.change_pct, indices.kosdaq?.close, indices.kosdaq?.change_pct]);

  useEffect(() => {
    if (cleared) return;
    targetProgressRef.current = 0.06;
    readyRef.current = false;
    setLoadInfo({ progress: 0.06, stage: "init", loaded: 0, total: 0, files: [] });
    setDisplayProgress(0.06);
    setLoaderPhase("loading");
    setWest(false); setPanorama(false);
    const el = document.createElement("canvas");
    el.className = "wz-view";
    el.tabIndex = 0;
    el.setAttribute("aria-label", viewport.current!.getAttribute("aria-label")!);
    viewport.current!.appendChild(el);
    canvas.current = el;
    try {
      const lostContext = () => {
        if (liteRef.current < LITE_MAX) {
          // Out of GPU memory: rebuild one lite level lower, and remember it for this device.
          liteRef.current += 1;
          try { localStorage.setItem(LITE_KEY, `${liteRef.current}:${Date.now()}`); } catch { /* private mode */ }
          window.setTimeout(() => retry(n => n + 1), 400);
          return;
        }
        setFailReason(`GPU context lost (lite ${liteRef.current})`);
        fail(true);
      };
      scene.current = enterRoom(el, setStatus, lostContext, selectStock, controls.current!, setPanorama, setFrontMarket, setWest, setZoom, newsOverlay.current, info => {
        targetProgressRef.current = Math.max(targetProgressRef.current, info.progress);
        if (info.stage === "ready") readyRef.current = true;
        setLoadInfo(info);
      }, event => {
        setTide(event);
        if (event.latest) showTideCard({ signal: event.latest, complete: event.complete });
      }, liteRef.current, event => {
        if (event === "board") boardRef.current(); else setAtGate(event === "near");
      });
      if (fromGate.current) { fromGate.current = false; scene.current.toGate(true); }
      el.focus({ preventScroll: true });
    } catch (error) {
      console.error("Wave Zone", error);
      setFailReason(error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 140) : String(error).slice(0, 140));
      fail(true);
    }
    return () => { scene.current?.dispose(); scene.current = undefined; canvas.current = null; el.remove(); };
  }, [version, cleared]);

  const board = () => {
    if (riding || failure) return;
    wasExpanded.current = expanded; expand(true); selectStock(null); setFocusNews(false); showGuide(false); showSky(false); sit(false); setScenic(false); showTideCard(null);
    mountRail(true);
    ride(true);
    syncWaveUrl(true);
    if (matchMedia("(pointer: coarse)").matches) clearRoom(true); else scene.current?.setPaused(true);
  };
  const boardRef = useRef(board); boardRef.current = board;
  useEffect(() => {
    if (autoRail && !riding) boardRef.current();
  }, [autoRail]); // eslint-disable-line react-hooks/exhaustive-deps
  const goHome = () => {
    ride(false); expand(wasExpanded.current); setAtGate(false);
    syncWaveUrl(false);
    if (cleared) {
      if (matchMedia("(pointer: coarse)").matches) mountRail(false);
      fromGate.current = true;
      clearRoom(false);
    } else {
      scene.current?.setPaused(false);
      scene.current?.toGate(true);
    }
  };

  // Silently warm Sky Rail JS chunk & static assets in browser cache once the lounge is ready, so boarding is fast & seamless!
  useEffect(() => {
    if (loaderPhase !== "done" || prefetchedRail.current || matchMedia("(pointer: coarse)").matches) return;
    prefetchedRail.current = true;
    const timer = window.setTimeout(() => {
      void import("./skyRail/SkyRail");
      void import("./skyRail/ride");
      void import("./skyRail/land").then(({ railFile }) => {
        for (const f of ["height-near.bin", "height-far.bin", "light-near.webp", "light-far.webp", "cover.webp", "trees.bin", "falls.json", "lamps.json", "facade-color-2048.webp", "facade-detail-2048.webp"]) {
          fetchGitAsset(railFile(f), { priority: "low" } as RequestInit).catch(() => {});
        }
      });
    }, 1400);
    return () => clearTimeout(timer);
  }, [loaderPhase]);

  useEffect(() => {
    if (!tideCard) return;
    const timer = window.setTimeout(() => showTideCard(null), tideCard.complete ? 9000 : 6200);
    return () => clearTimeout(timer);
  }, [tideCard]);

  useEffect(() => {
    if (failure) { setLoaderPhase("done"); return; }
    if (loaderPhase === "leaving") {
      const timer = window.setTimeout(() => setLoaderPhase("done"), 640);
      return () => clearTimeout(timer);
    }
    if (loaderPhase !== "loading") return;
    let raf = 0;
    let current = 0.06;
    let holdTimer = 0;
    const tick = () => {
      const target = readyRef.current ? 1 : targetProgressRef.current;
      const gap = target - current;
      const step = readyRef.current ? Math.max(0.025, gap * 0.22) : Math.max(0.0025, gap * 0.14);
      if (gap > 0.001) {
        current = Math.min(target, current + step);
        setDisplayProgress(current);
      }
      if (readyRef.current && current >= 0.996) {
        setDisplayProgress(1);
        holdTimer = window.setTimeout(() => {
          setLoaderPhase("leaving");
        }, 220);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(holdTimer);
    };
  }, [version, failure, loaderPhase]);
  useEffect(() => { scene.current?.setPlaying(playing); }, [playing, version]);
  useEffect(() => { scene.current?.setStockOpen(Boolean(stock)); }, [stock, version]);
  useEffect(() => { scene.current?.setLed(ledVisible && mode !== "HOT_NEWS"); }, [ledVisible, mode, version]);
  useEffect(() => { scene.current?.setLedFrame(ledVisible && !failure); }, [ledVisible, failure, version]);
  useEffect(() => { if (mode !== "HOT_NEWS") scene.current?.setMarket(mode); }, [mode, version]);
  useEffect(() => { scene.current?.setIndices(benchmarks); }, [benchmarks, version]);
  useEffect(() => { scene.current?.setSeated(seated || scenic, scenic); setZoom(1); }, [seated, scenic, version]);
  useEffect(() => { scene.current?.setSky(sky); }, [sky, version]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || riding) return;
      if (skyOpen) { showSky(false); return; }
      if (guide) { showGuide(false); return; }
      if (scenic) { setScenic(false); return; }
      if (stock) { selectStock(null); canvas.current?.focus(); return; }
      if (panorama) { scene.current?.setViewing(false); return; }
      if (focusNews) { setFocusNews(false); return; }
      expand(false); showGuide(false); selectStock(null);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focusNews, panorama, stock, scenic, skyOpen, guide, riding]);
  const stick = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const r = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - r.left - r.width / 2) / (r.width * .35), y = (event.clientY - r.top - r.height / 2) / (r.height * .35);
    const scale = Math.max(1, Math.hypot(x, y));
    scene.current?.setStick(x / scale, y / scale);
    event.currentTarget.style.setProperty("--stick-x", (x / scale * 18) + "px");
    event.currentTarget.style.setProperty("--stick-y", (y / scale * 18) + "px");
  };
  const loadStageLabel = (stage: WaveLoadStage) => {
    switch (stage) {
      case "init": return L("네온 밤바다 셰이더 초기화", "Initializing nocturnal ocean shaders");
      case "ocean": return L("파도 광학 · 텍스처 스트리밍", "Streaming ocean optics & textures");
      case "assets": return L("라운지 3D 오브젝트 · 해안 조경 배치", "Placing lounge 3D props & coastal flora");
      case "shaders": return L("달빛 반사 · 블룸 효과 준비", "Warming moonlight reflections & bloom");
      case "ready": return L("라운지 입장 준비 완료", "Ready to enter Wave Zone");
    }
  };
  const pct = Math.min(100, Math.max(0, Math.round(displayProgress * 100)));

  return <section className="wz" data-expanded={expanded || panorama || undefined} data-panorama={panorama || undefined} aria-label="Wave Zone">
    <div onPointerDown={() => showSky(false)} ref={viewport} className="wz-viewport" aria-label={L("파도 라운지 3D 탐험. WASD 이동, 드래그로 둘러보기, 착석 시 스크롤·핀치 확대", "Wave lounge. WASD to walk, drag to look, scroll or pinch to zoom while seated.")} />
    {loaderPhase !== "done" && !failure && !riding && (
      <div
        className={`wz-loader${loaderPhase === "leaving" ? " is-leaving" : ""}`}
        role="status"
        aria-live="polite"
        aria-label={L("Wave Zone 3D 라운지 로딩 중", "Loading Wave Zone 3D lounge")}
      >
        <div className="wz-loader-bg" aria-hidden="true">
          <img crossOrigin="anonymous" src={cdn("/3d/wave-zone/fjord.webp")} alt="" onError={event => {
            const backup = gitSources(event.currentTarget.src)[1];
            if (backup) event.currentTarget.src = backup;
          }} />
          <i className="wz-loader-mullion is-l" />
          <i className="wz-loader-mullion is-r" />
          <span className="wz-loader-moon-glow" />
          <span className="wz-loader-sea-glow" />
        </div>
        <div className="wz-loader-card">
          <div className="wz-loader-scene" aria-hidden="true">
            <svg viewBox="0 0 360 112" preserveAspectRatio="none" className="wz-loader-svg">
              <defs>
                <radialGradient id="wzMoonOrb" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#f0fbff" stopOpacity="0.96" />
                  <stop offset="48%" stopColor="#bae8ff" stopOpacity="0.58" />
                  <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="wzWaveGradA" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#22e6ff" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="#041524" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="wzWaveGradB" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#020b14" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="wzMoonPath" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#e0f7ff" stopOpacity="0.72" />
                  <stop offset="45%" stopColor="#22e6ff" stopOpacity="0.36" />
                  <stop offset="100%" stopColor="#22e6ff" stopOpacity="0" />
                </linearGradient>
              </defs>
              <circle cx="180" cy="30" r="30" fill="url(#wzMoonOrb)" opacity="0.48" />
              <circle cx="180" cy="30" r="10.5" fill="#eef9ff" opacity="0.94" />
              <rect x="164" y="54" width="32" height="44" rx="16" fill="url(#wzMoonPath)" opacity="0.58" />
              <g className="wz-wave-track is-back">
                <path d="M0 64 Q45 54 90 64 T180 64 T270 64 T360 64 T450 64 T540 64 L540 112 L0 112 Z" fill="url(#wzWaveGradB)" />
                <path d="M0 64 Q45 54 90 64 T180 64 T270 64 T360 64 T450 64 T540 64" fill="none" stroke="rgba(125,211,252,0.48)" strokeWidth="1.2" />
              </g>
              <g className="wz-wave-track is-mid">
                <path d="M0 76 Q45 66 90 76 T180 76 T270 76 T360 76 T450 76 T540 76 L540 112 L0 112 Z" fill="url(#wzWaveGradA)" />
                <path d="M0 76 Q45 66 90 76 T180 76 T270 76 T360 76 T450 76 T540 76" fill="none" stroke="rgba(34,230,255,0.82)" strokeWidth="1.5" />
              </g>
              <g className="wz-wave-track is-front">
                <path d="M0 90 Q45 81 90 90 T180 90 T270 90 T360 90 T450 90 T540 90" fill="none" stroke="rgba(186,246,255,0.68)" strokeWidth="1.25" />
              </g>
            </svg>
          </div>
          <div className="wz-loader-head">
            <span className="wz-loader-kicker">KOSPIMAP · NOCTURNAL LOUNGE</span>
            <div className="wz-loader-brand">
              <Icon name="wave" />
              <strong>Wave Zone</strong>
            </div>
            <p className="wz-loader-sub">{L("네온 밤바다 3D 라운지를 준비하고 있습니다", "Preparing the nocturnal 3D ocean lounge")}</p>
          </div>
          <div className="wz-loader-meter">
            <div className="wz-loader-track" aria-hidden="true">
              <div className="wz-loader-fill" style={{ width: `${pct}%` }} />
              <span className="wz-loader-tip" style={{ left: `${pct}%` }} />
            </div>
            <div className="wz-loader-meta">
              <span className="wz-loader-stage">
                <i className="wz-loader-dot" aria-hidden="true" />
                <span>{loadStageLabel(loadInfo.stage)}</span>
                {loadInfo.total > 0 && loadInfo.stage !== "ready" && (
                  <em>{Math.min(loadInfo.loaded, loadInfo.total)}/{loadInfo.total}</em>
                )}
              </span>
              <strong className="wz-loader-pct">{pct}%</strong>
            </div>
            {loadInfo.files.length > 0 && (
              <ul className="wz-loader-files" aria-label={L("로딩 중인 리소스 목록", "Loading assets")}>
                {loadInfo.files.map(file => (
                  <li key={file.name} className={file.done ? "is-done" : "is-active"}>
                    <b className={`wz-loader-kind${file.kind === "3D" ? " is-3d" : ""}`}>{file.kind}</b>
                    <span>{file.name}</span>
                    <i>{file.done ? "✓" : "···"}</i>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="wz-loader-hint">
            {L("WASD 이동 · 드래그 둘러보기 · 소파 착석 시 LED 맵 확대", "WASD move · Drag to look · Sit on sofa to zoom LED map")}
          </p>
        </div>
      </div>
    )}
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
    <div className="wz-window-controls" ref={controls} hidden={!ledVisible || failure || west || panorama || riding} role="group" aria-label={L("중앙창 시장 및 핫 뉴스 선택", "Select a market or hot news on the center window")}>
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
    {!panorama && <header className="wz-head"><div className="wz-title"><Icon name="wave" /><h1>Wave Zone</h1>
        {!failure && <span className="wz-tide-count" data-complete={tide.complete || undefined} title={L("공간 곳곳의 조수 신호를 찾아보세요", "Find the tide signals around the halls")}>
          <i aria-hidden="true" />{L("조수 신호", "Tide signals")} <b>{tide.found.length}/{TIDE_SIGNALS.length}</b>
        </span>}
      </div>
      <div className="wz-options">
        <button className="wz-sky-toggle" aria-label={L("하늘 선택", "Choose sky")} aria-expanded={skyOpen}
          onClick={() => { showSky(!skyOpen); showGuide(false); }}>
          <Icon name="moon" /><span>{sky === "aurora" ? L("오로라", "Aurora") : sky === "moon" ? L("달빛", "Moonlight") : L("노을", "Dusk")}</span>
        </button>
        {skyOpen && <div className="wz-sky-list" role="group" aria-label={L("하늘 선택", "Choose sky")}>
          {(["aurora", "moon", "dusk"] as const).map((key, i) => <button key={key} data-sky={key} aria-pressed={sky === key}
            onClick={() => { setSky(key); showSky(false); canvas.current?.focus(); }}>
            <i />{[L("오로라", "Aurora"), L("달빛", "Moonlight"), L("노을", "Dusk")][i]}
          </button>)}
        </div>}
        <button aria-label={L("탐험 도움말", "Controls")} aria-expanded={guide} onClick={() => { showGuide(!guide); showSky(false); }}><Icon name="info" /></button><button aria-label={expanded ? L("기본 화면", "Exit immersive view") : L("몰입 화면", "Immersive view")} aria-pressed={expanded} onClick={() => expand(!expanded)}><Icon name="expand" /></button></div>
    </header>}
    {panorama && <header className="wz-pan-head"><h1>{L("360° 히트맵", "360° heatmap")}</h1><button onClick={() => scene.current?.setViewing(false)}>{L("관측실로 돌아가기", "Back to observatory")} ×</button></header>}
    {tideCard && !panorama && <div className="wz-tide-card" role="status" data-complete={tideCard.complete || undefined} key={tideCard.signal.id}>
      <small>{tideCard.complete ? L("모든 조수 신호 발견", "Every tide signal found") : L(`조수 신호 ${tide.found.length}/${TIDE_SIGNALS.length}`, `Tide signal ${tide.found.length}/${TIDE_SIGNALS.length}`)}</small>
      <strong>{lang === "ko" ? tideCard.signal.ko[0] : tideCard.signal.en[0]}</strong>
      <p>{tideCard.complete ? L("오큘러스가 깨어났습니다. 빛기둥과 홀로그램 링이 금빛으로 바뀝니다.", "The oculus wakes: its shaft and the holographic ring turn gold.") : (lang === "ko" ? tideCard.signal.ko[1] : tideCard.signal.en[1])}</p>
    </div>}
    {guide && !panorama && <aside className="wz-guide">
      <strong>{L("라운지 탐험", "Lounge controls")}</strong>
      <p>{L("WASD, 방향키 또는 왼쪽 터치 스틱으로 이동합니다. 소파에 앉아 마우스 휠·드래그 또는 두 손가락 핀치로 LED 맵 곳곳을 확대해 볼 수 있으며, 종목을 클릭하면 상세 패널이 열립니다.", "Walk with WASD, arrow keys or the touch stick. While seated, scroll or pinch to zoom and drag to pan the LED map. Click any stock tile to open its detail panel.")}</p>
      <p>{L("바다 보기에서 창가로 이동합니다. 달 아이콘을 눌러 오로라, 달빛, 노을을 바꿔 보세요.", "Choose Ocean view to move to the window. Use the moon icon to switch between Aurora, Moonlight and Dusk.")}</p>
      <p>{L("서쪽 관측실과 라운지에 숨은 조수 신호 7개를 찾아보세요. 관측실 중앙의 링을 누르면 세 시장의 360° 히트맵이 열립니다.", "Seven tide signals hide in the west observatory and the lounge. Select the ring in the observatory court to explore the three markets in 360°.")}</p>
      <small>{status}</small>
      <p className="wz-material-credit">
        <a href="https://commons.wikimedia.org/wiki/File:Overhead_view_of_waves_on_the_shore.webm" target="_blank" rel="noreferrer">{L("포말 원본 영상", "Foam footage")}</a> · MGA Photography · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a> · {L("잘라 색과 명암을 변환함", "Cropped and tone-mapped")}
      </p>
    </aside>}
    {failure && <div className="wz-failure" role="alert"><strong>{L("3D 화면을 열 수 없습니다", "3D rendering is unavailable")}</strong><p>{L("브라우저의 하드웨어 가속을 확인해 주세요.", "Check hardware acceleration in your browser.")}</p>{failReason && <small className="wz-failure-reason">{failReason}</small>}<button onClick={() => { fail(false); setFailReason(""); retry(n => n + 1); }}>{L("다시 열기", "Try again")}</button></div>}
    {!seated && !scenic && !panorama && <div className="wz-stick" aria-label={L("이동 스틱", "Movement stick")} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); stick(e); }} onPointerMove={stick} onLostPointerCapture={e => { scene.current?.setStick(0, 0); e.currentTarget.style.removeProperty("--stick-x"); e.currentTarget.style.removeProperty("--stick-y"); }}><i /></div>}
    {!riding && stock && (led || panorama) && (
      <PulseStockPanel
        key={`${stock.market}-${stock.item.code}`}
        item={stock.item}
        stocks={stock.stocks}
        market={stock.market}
        marketLabel={stock.label}
        indexChange={indexChange}
        onClose={() => selectStock(null)}
        lang={lang}
      />
    )}
    {panorama && <div className="wz-pan-controls">
      <p>{L("드래그로 둘러보기 · 휠/핀치로 확대하면 작은 종목도 이름·등락률 표시 · 더블클릭 원래대로", "Drag to look · Scroll or pinch to zoom into smaller stocks · Double-click to reset")}</p>
      <nav aria-label={L("파노라마 시장", "Panorama markets")}>
        {panoramaMarkets.map(name => <button key={name} aria-pressed={frontMarket === name} onClick={() => { selectStock(null); scene.current?.faceMarket(name); }}>{name}</button>)}
        <span className="wz-pan-zoom" role="group" aria-label={L("확대·축소", "Zoom")}>
          <button aria-label={L("축소", "Zoom out")} onClick={() => scene.current?.zoomPanorama(1 / 1.6)}>−</button>
          <button aria-label={L("확대", "Zoom in")} onClick={() => scene.current?.zoomPanorama(1.6)}>+</button>
        </span>
        <button aria-pressed={playing} onClick={() => setPlaying(v => !v)}>{playing ? L("Ⅱ 정지", "Ⅱ Pause") : L("▷ 회전", "▷ Play")}</button>
      </nav>
    </div>}
    {atGate && !seated && !scenic && !panorama && !riding && loaderPhase === "done" && <div className="wz-gate-call">
      <p><b>{L("스카이 레일", "Sky Rail")}</b>{L("6분 20초 · 최고 500km/h · 해발 522m", "6 min 20 sec · up to 500 km/h · 522 m")}</p>
      <button onClick={board}>{L("탑승하기", "Board")}</button>
    </div>}
    {railMounted && <Suspense fallback={null}><SkyRail active={riding} sky={sky} lite={liteRef.current} lang={lang} indices={benchmarks}
      changeOf={s => s.market === "kospi" ? indices.kospi?.change_pct : s.market === "kosdaq" ? indices.kosdaq?.change_pct : tickerChangePct(usQuote(US_SYMBOL[s.label] ?? "^IXIC"))}
      onLite={() => {
        if (liteRef.current >= LITE_MAX) return null;
        liteRef.current += 1;
        try { localStorage.setItem(LITE_KEY, `${liteRef.current}:${Date.now()}`); } catch { /* private mode */ }
        return liteRef.current;
      }}
      onReturn={goHome} /></Suspense>}
    <div className="wz-dock" hidden={panorama}>
      {!scenic && <>
        <button disabled={failure} aria-pressed={led} onClick={() => { setLed(!led); selectStock(null); canvas.current?.focus(); }}><Icon name="screen" /><span>LED</span><b className="wz-switch" /></button>
        <button disabled={failure} aria-pressed={seated} onClick={() => { sit(!seated); canvas.current?.focus(); }}><Icon name="seat" /><span>{seated ? L("일어서기", "Stand up") : L("소파에 앉기", "Take a seat")}</span></button>
        {!seated && <button disabled={failure} onClick={() => { selectStock(null); scene.current?.visitOtherRoom(); }}><Icon name="observatory" />{west ? L("LED 라운지", "LED lounge") : L("관측실", "Observatory")}</button>}
        {west && !seated && <button disabled={failure} onClick={() => scene.current?.setViewing(true)}><Icon name="expand" />{L("360° 히트맵", "360° map")}</button>}
      </>}
      {!scenic && !seated && !west && <button disabled={failure} className="wz-board-rail" onClick={board}><Icon name="rail" /><span>{L("스카이 레일", "Sky Rail")}</span></button>}
      {!west && <button disabled={failure} aria-pressed={scenic} className="wz-ocean-view" onClick={() => {
        setScenic(!scenic); selectStock(null); setFocusNews(false); showSky(false); canvas.current?.focus();
      }}><Icon name="horizon" />{scenic ? L("돌아가기", "Return") : L("바다 보기", "Ocean view")}</button>}
      {(seated || scenic) && zoom > 1.05 && (
        <button disabled={failure} onClick={() => { scene.current?.resetZoom(); canvas.current?.focus(); }} title={L("확대 초기화 (더블클릭)", "Reset zoom (double-click)")}>
          <Icon name="zoomReset" /><span>{zoom.toFixed(1)}×</span>
        </button>
      )}
    </div>
  </section>;
}
