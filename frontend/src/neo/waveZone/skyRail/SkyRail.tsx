import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import PulseStockPanel from "../../PulseStockPanel";
import WaveHotNewsLed from "../WaveHotNewsLed";
import { marketNames, type MarketSelection, type WaveIndexQuote, type WaveMarket } from "../marketWindows";
import type { SkyMode } from "../ocean";
import type { Ride, RideStage } from "./ride";
import { chapters, peakAltitude, peakKmh, timeAtDistance, rideSeconds, type ChapterId } from "./route";
import "./skyRail.css";
import { SKY_RAIL_BGM_ID } from "../../../bgmPlaylist";
import { playBgmTrack } from "../../../desk2/deskBgmStore";

const names: Record<ChapterId, [string, string, string, string]> = {
  depart: ["에테르 터미널", "Aether Terminal", "진공 튜브를 타고 밤바다 위로 발진합니다", "Launching through the vacuum tube over the sea"],
  shore: ["시안 해안", "The cyan shore", "빛나는 파도 위를 고속으로 가릅니다", "Skimming at speed over the luminous surf"],
  headland: ["등대 곶", "Lighthouse cape", "등대의 빛줄기를 스치며 선회합니다", "Banking through the sweeping beam"],
  fjord: ["대폭포의 피오르", "Fjord of the great fall", "거대한 폭포 협곡을 초고속으로 가릅니다", "Slicing through the great fall canyon"],
  summit: ["설산의 나선", "The snow spiral", "만년설 봉우리를 감아 오릅니다", "Spiraling up the glacier peak"],
  clouds: ["구름바다와 오로라", "Cloud sea and aurora", `구름 위로 솟아 해발 ${peakAltitude}m까지`, `Rising above the clouds to ${peakAltitude} m`],
  gate: ["차원의 문", "The gate between skies", `빛의 고래와 함께 최고 시속 ${peakKmh}km로`, `Up to ${peakKmh} km/h past whales of light`],
  city: ["미래의 도시", "City of tomorrow", "네온 마천루와 첨탑 사이를 활강합니다", "Gliding down the neon metropolis spire"],
  harbour: ["항구의 저녁", "Harbour evening", "절벽을 따라 항구의 불빛으로 급강하합니다", "Diving toward the glowing harbour"],
  bay: ["빛나는 만", "The glowing bay", "물결 가까이 낮게 달립니다", "Skimming the bay just above the waves"],
  reef: ["산호의 바다", "Coral sea", "혹등고래와 산호초를 지나 심해로 내려갑니다", "Dive past humpbacks and reefs into the deep"],
  cavern: ["빛의 동굴", "Luminous cavern", "지하 호수와 폭포를 지나 빛나는 숲으로", "Across the hidden lake to a glowing forest"],
  return: ["귀환", "Homecoming", "대저택과 에테르 터미널로 돌아갑니다", "Returning to the grand estate terminal"],
};
/** When each chapter begins, in seconds. */
const starts = chapters.map(({ id, s }) => ({ id, at: timeAtDistance(s) }));
// Give every chapter an equal touch target on narrow screens. Interpolate
// the scrubber within that chapter, preserving the real time readout.
const compactProgress = (time: number) => {
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1].at <= time) i++;
  const end = starts[i + 1]?.at ?? rideSeconds;
  return (i + (time - starts[i].at) / (end - starts[i].at)) / starts.length;
};
const stages: Record<RideStage, [string, string]> = {
  ground: ["피오르의 산과 해안을 펼치는 중", "Unfolding the fjord's mountains and shore"],
  sea: ["바다와 폭포를 흐르게 하는 중", "Setting the sea and the falls in motion"],
  train: ["객차를 띄우는 중", "Lifting the car off the line"],
  shaders: ["오로라와 구름을 밝히는 중", "Lighting the aurora and the clouds"],
  ready: ["문이 닫힙니다", "Doors are closing"],
};
const icons = {
  screen: "M3 5h18v13H3zM8 21h8M12 18v3M6 9h3m2 0h2m2 0h3M6 13h6m2 0h4",
  news: "M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 12h7M7 15h4",
  eye: "M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12Zm10 2.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z",
  orbit: "M12 3a9 9 0 1 0 9 9M12 3c2.5 2.4 4 5.5 4 9s-1.5 6.6-4 9M12 3c-2.5 2.4-4 5.5-4 9s1.5 6.6 4 9M3 12h18",
  seat: "M6 12V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6M4 12h16v5H4zM6 17v3m12-3v3",
  pause: "M8 5v14M16 5v14", play: "M7 4.5v15l12-7.5z", exit: "M10 4H5v16h5M14 8l4 4-4 4M18 12H9",
  move: "M4 7h11M12 4l3 3-3 3M20 17H9m3-3-3 3 3 3", hide: "M4 4l16 16M9.9 5.7A9.8 9.8 0 0 1 12 5.5c6 0 10 6.5 10 6.5a17 17 0 0 1-3 3.5M6.300 7.300A16 16 0 0 0 2 12s4 6.500 10 6.500c1.400 0 2.700-.300 3.900-.800",
} as const;
const Glyph = ({ name }: { name: keyof typeof icons }) => <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function SkyRail({ active = true, sky, lite, lang, indices, changeOf, onLite, onReturn }: {
  active?: boolean; sky: SkyMode; lite: number; lang: "ko" | "en"; indices: WaveIndexQuote[];
  changeOf(stock: MarketSelection): number | null | undefined;
  /** The device dropped the context: the level to remember and retry with. */
  onLite(): number | null;
  onReturn(arrived: boolean): void;
}) {
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const pick = (pair: readonly [string, string]) => lang === "ko" ? pair[0] : pair[1];
  const host = useRef<HTMLDivElement>(null), ride = useRef<Ride | null>(null), level = useRef(lite);
  const bar = useRef<HTMLDivElement>(null), alt = useRef<HTMLElement>(null), clearance = useRef<HTMLSpanElement>(null), pace = useRef<HTMLElement>(null), left = useRef<HTMLTimeElement>(null);
  const [attempt, retry] = useState(0), [progress, setProgress] = useState(.02), [stage, setStage] = useState<RideStage>("ground");
  const [phase, setPhase] = useState<"loading" | "riding" | "leaving" | "failed">("loading");
  const [below, setBelow] = useState(false);
  const [chapter, setChapter] = useState<ChapterId>("depart"), [card, showCard] = useState(false);
  const [paused, setPaused] = useState(false), [seated, setSeated] = useState(false), [exterior, setExterior] = useState(false), [cinema, setCinema] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches), [guiding, setGuiding] = useState(true);
  const [board, setBoard] = useState<WaveMarket | null>(null), [news, showNews] = useState(false), [focusNews, setFocusNews] = useState(false), [stock, setStock] = useState<MarketSelection | null>(null), [bare, setBare] = useState(false);
  const [idle, setIdle] = useState(false);
  const returning = useRef(onReturn); returning.current = onReturn;

  const leave = useCallback((arrived: boolean) => {
    setPhase(p => {
      if (p === "leaving") return p;
      ride.current?.leave();
      window.setTimeout(() => returning.current(arrived), 320);
      return "leaving";
    });
  }, []);

  // Boarding always opens with Best Trance (owner's request); later songs follow the session order.
  useEffect(() => { playBgmTrack(SKY_RAIL_BGM_ID); }, []);

  useEffect(() => {
    const stop = new AbortController(), canvas = document.createElement("canvas");
    canvas.className = "sr-view"; canvas.tabIndex = 0; canvas.setAttribute("aria-label", "Sky Rail");
    host.current!.appendChild(canvas); setPhase("loading"); setProgress(.02); setStage("ground");
    let built: Ride | undefined, timer = 0;
    const again = () => {
      const next = onLite();
      if (next === null) { setPhase("failed"); return; }
      level.current = next; timer = window.setTimeout(() => retry(n => n + 1), 500);
    };
    void import("./ride").then(m => m.boardRail(canvas, {
      lite: level.current, sky,
      onProgress(p, s) { setProgress(p); setStage(s); },
      onTick(info) {
        // Written straight to the page: no render for five updates a second.
        bar.current?.style.setProperty("--at", String(info.time / rideSeconds));
        bar.current?.style.setProperty("--compact", String(compactProgress(info.time)));
        if (alt.current) alt.current.textContent = String(Math.round(Math.abs(info.altitude)));
        if (clearance.current) clearance.current.textContent = String(Math.round(info.clearance));
        if (pace.current) {
          const kmh = Math.round(info.speed * 3.6);
          pace.current.textContent = String(kmh);
          pace.current.dataset.tier = kmh >= 245 ? "hyper" : kmh >= 175 ? "fast" : "cruise";
        }
        if (left.current) left.current.textContent = clock(Math.max(0, rideSeconds - info.time));
        setBelow(info.altitude < 0);
        setChapter(info.chapter);
      },
      onStock: setStock, onCinema: setGuiding, onArrive() { /* remain aboard */ }, onLost: again,
    }, stop.signal)).then(made => {
      built = made; if (stop.signal.aborted) { made.dispose(); return; }
      ride.current = made;
      timer = window.setTimeout(() => {
        setPhase("riding"); canvas.focus({ preventScroll: true }); made.start();
        const entry = new URLSearchParams(window.location.search).get("chapter");
        const stop = starts.find(({ id }) => id === entry);
        if (stop) made.seek(stop.at);
      }, 180);
    }).catch(error => { if (!stop.signal.aborted) { console.error("Sky Rail", error); setPhase("failed"); } });
    return () => { stop.abort(); clearTimeout(timer); ride.current = null; built?.dispose(); canvas.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    if (!ride.current) return;
    ride.current.setActive(active);
    if (active) { setPhase("riding"); ride.current.setPaused(paused); focus(); }
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phase === "riding") ride.current?.setIndices(indices); }, [indices, phase]);
  useEffect(() => { ride.current?.setBoard(exterior ? null : board); if (!board || exterior) setStock(null); }, [board, exterior, phase]);
  useEffect(() => { ride.current?.setCinema(cinema); }, [cinema, phase]);
  useEffect(() => { ride.current?.setSeated(seated); }, [seated, phase]);
  useEffect(() => { ride.current?.setExterior(exterior); if (exterior) setSeated(false); }, [exterior, phase]);
  useEffect(() => { ride.current?.setSky(sky); }, [sky]);
  useEffect(() => { if (phase === "riding") ride.current?.setPaused(paused); }, [paused, phase]);
  useEffect(() => {
    if (!active || phase !== "riding") return;
    showCard(true); const timer = window.setTimeout(() => showCard(false), 3000); return () => clearTimeout(timer);
  }, [chapter, phase, active]);
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return; e.stopImmediatePropagation();
      if (stock) setStock(null); else if (focusNews) setFocusNews(false); else if (news) showNews(false); else if (board) setBoard(null); else if (bare) setBare(false);
    };
    window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true);
  }, [stock, focusNews, news, board, bare, active]);
  // A tap reveals the controls. Never hide them during an active gesture, while
  // reading a market panel, or while navigating the controls with the keyboard.
  useEffect(() => {
    setIdle(false);
    if (!active || phase !== "riding" || paused || board || news) return;
    let timeout = 0;
    const down = new Set<number>();
    const controller = new AbortController();
    const opts = { signal: controller.signal, capture: true, passive: true };
    const wake = () => {
      setIdle(false);
      clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        if (!down.size && !document.querySelector(".sr button:focus-visible,.ng-audio-toolbar :focus-visible")) setIdle(true);
      }, 3400);
    };
    window.addEventListener("pointerdown", e => { down.add(e.pointerId); wake(); }, opts);
    for (const event of ["pointerup", "pointercancel"] as const)
      window.addEventListener(event, e => { down.delete(e.pointerId); wake(); }, opts);
    window.addEventListener("blur", () => { down.clear(); wake(); }, opts);
    for (const event of ["pointermove", "keydown", "focusin", "focusout", "wheel"]) window.addEventListener(event, wake, opts);
    wake();
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [active, phase, paused, board, news]);
  const stick = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.left - r.width / 2) / (r.width * .35), y = (e.clientY - r.top - r.height / 2) / (r.height * .35), k = Math.max(1, Math.hypot(x, y));
    ride.current?.setStick(x / k, y / k); e.currentTarget.style.setProperty("--stick-x", `${x / k * 18}px`); e.currentTarget.style.setProperty("--stick-y", `${y / k * 18}px`);
  };
  const focus = () => host.current?.querySelector<HTMLCanvasElement>(".sr-view")?.focus({ preventScroll: true });
  const pct = Math.round(progress * 100), index = chapters.findIndex(c => c.id === chapter);

  return <div className="sr" data-phase={phase} data-inactive={!active || undefined} data-idle={idle || undefined} data-bare={bare || undefined} role="region" aria-label={L("스카이 레일 탑승 중", "Aboard the Sky Rail")}>
    <div ref={host} className="sr-host" />
    {phase === "loading" && active && <div className="sr-loader" role="status" aria-live="polite">
      <div className="sr-loader-aurora" aria-hidden="true" />
      <div className="sr-loader-card">
        <div className="sr-loader-badge"><i /><span>KOSPIMAP · AETHER TERMINAL</span></div>
        <div className="sr-portal" aria-hidden="true">
          <svg viewBox="0 0 240 240">
            <defs>
              <linearGradient id="srProgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#46e8ff" />
                <stop offset="55%" stopColor="#b8f4ff" />
                <stop offset="100%" stopColor="#ffd294" />
              </linearGradient>
              <radialGradient id="srCoreGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#58eeff" stopOpacity=".45" />
                <stop offset="55%" stopColor="#1b6f99" stopOpacity=".14" />
                <stop offset="100%" stopColor="#040b16" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="120" cy="120" r="106" fill="url(#srCoreGlow)" />
            <circle className="sr-ring-outer" cx="120" cy="120" r="102" strokeDasharray="36 14 8 14" />
            <circle className="sr-ring-gold" cx="120" cy="120" r="88" strokeDasharray="52 24 12 24" />
            <circle className="sr-ring-track" cx="120" cy="120" r="74" />
            <circle className="sr-ring-prog" cx="120" cy="120" r="74" pathLength={100} style={{ strokeDashoffset: `${100 - progress * 100}` }} />
            <path className="sr-pod-glyph" d="M68 128 C82 110 104 104 134 104 C156 104 170 112 178 122 C164 126 146 128 120 128 Z" />
            <path className="sr-pod-stripe" d="M84 122 L168 122" />
            <path className="sr-pod-trail" d="M52 135 L188 135" />
          </svg>
          <div className="sr-portal-pct"><b>{pct}</b><small>%</small></div>
        </div>
        <div className="sr-loader-head">
          <strong>{L("에테르 진공 튜브 탑승 준비 중", "Preparing Aether Vacuum Sky Tube")}</strong>
          <p>{pick(stages[stage])}</p>
        </div>
        <div className="sr-loader-specs" aria-hidden="true">
          <div><span>{L("최고 속도", "MAX SPEED")}</span><b>{peakKmh} km/h</b></div>
          <div><span>{L("최고 고도", "PEAK ALT")}</span><b>{peakAltitude} m</b></div>
          <div><span>{L("비행 시간", "DURATION")}</span><b>{clock(rideSeconds).padStart(5, "0")}</b></div>
        </div>
        <div className="sr-meter" aria-hidden="true"><i style={{ transform: `scaleX(${progress})` }} /></div>
      </div>
    </div>}
    {phase === "failed" && <div className="sr-failed"><strong>{L("열차를 출발시키지 못했습니다", "The train could not depart")}</strong>
      <p>{L("연결이나 기기 메모리 문제일 수 있습니다.", "The connection or the device's memory may be short.")}</p>
      <div><button onClick={() => retry(n => n + 1)}>{L("다시 시도", "Try again")}</button><button onClick={() => onReturn(false)}>{L("라운지로 돌아가기", "Back to the lounge")}</button></div></div>}

    {phase === "riding" && <>
      <div className="sr-card" data-on={card || undefined} key={chapter}><small>{String(index + 1).padStart(2, "0")} / {chapters.length}</small><strong>{lang === "ko" ? names[chapter][0] : names[chapter][1]}</strong><p>{lang === "ko" ? names[chapter][2] : names[chapter][3]}</p></div>
      <div className="sr-top">
        <dl className="sr-gauges">
          <div className="sr-altitudes">
            <dt>{below ? L("수심", "Depth") : L("해발", "MSL")}</dt><dd><b ref={alt}>17</b>m</dd>
            <dt title={L("바로 아래 지형 또는 평균 수면까지의 높이", "Height above terrain or mean sea level over water")}>{L("지상고", "AGL")}</dt>
            <dd><span ref={clearance}>–</span> m</dd>
          </div>
          <div><dt>{L("속도", "Speed")}</dt><dd><b ref={pace}>0</b>km/h</dd></div>
        </dl>
        <div className="sr-buttons">
          <button aria-pressed={bare} title={L("화면 비우기", "Clear view")} aria-label={L("화면 비우기", "Clear view")} onClick={() => { setBare(!bare); setBoard(null); showNews(false); setFocusNews(false); focus(); }}><Glyph name={bare ? "eye" : "hide"} /></button>
          <button className="sr-exit" onClick={() => leave(false)}><Glyph name="exit" /><span>{L("라운지로", "Lounge")}</span></button>
        </div>
      </div>
      {board && <div className="sr-markets" role="group" aria-label={L("창문 시장 선택", "Market on the window")}>
        {marketNames.map(name => <button key={name} aria-pressed={board === name} onClick={() => { setBoard(name); setStock(null); }}>{name}</button>)}
        <button title={L("지금 보는 창으로 옮기기", "Move to the window in view")} onClick={() => { ride.current?.moveBoard(); focus(); }}><Glyph name="move" /><span>{L("이 창으로", "Here")}</span></button>
      </div>}
      <div className="sr-dock">
        <button aria-pressed={exterior} title={L("열차 밖에서 360° 드래그·확대하며 감상합니다", "Orbit 360° outside the train; drag & scroll to zoom")} onClick={() => { setExterior(!exterior); setBoard(null); focus(); }}><Glyph name="orbit" /><span>{exterior ? L("객실 내부", "Cabin") : L("외부 360°", "360° View")}</span></button>
        {!exterior && <button aria-pressed={!!board} onClick={() => { setBoard(board ? null : "KOSPI"); focus(); }}><Glyph name="screen" /><span>{L("지표 창문", "Markets")}</span></button>}
        <button aria-pressed={news} onClick={() => { showNews(!news); setFocusNews(false); }}><Glyph name="news" /><span>{L("핫 뉴스", "Hot news")}</span></button>
        {!exterior && <button aria-pressed={seated} onClick={() => { setSeated(!seated); focus(); }}><Glyph name="seat" /><span>{seated ? L("일어서기", "Stand") : L("앉기", "Sit")}</span></button>}
        <button aria-pressed={cinema} data-live={guiding && cinema || undefined} title={L("풍경을 따라 시선을 안내합니다. 드래그하면 언제든 직접 볼 수 있습니다.", "Guides your gaze along the scenery. Drag to look freely.")} onClick={() => { setCinema(!cinema); focus(); }}><Glyph name="eye" /><span>{L("시선 안내", "Guide")}</span></button>
        <button aria-pressed={paused} onClick={() => { setPaused(!paused); focus(); }}><Glyph name={paused ? "play" : "pause"} /><span>{paused ? L("출발", "Go") : L("정차", "Hold")}</span></button>
      </div>
      <div className="sr-line" ref={bar}>
        <div className="sr-track"><i />{starts.map(({ id, at }, i) => <button key={id} aria-current={id === chapter || undefined} data-stop={id} style={{ left: `${at / rideSeconds * 100}%`, "--stop": `${100 * i / starts.length}%` } as React.CSSProperties} title={pick([names[id][0], names[id][1]])} aria-label={L(`${names[id][0]}로 이동`, `Go to ${names[id][1]}`)} onClick={() => { ride.current?.seek(at + .5); focus(); }}><em>{lang === "ko" ? names[id][0] : names[id][1]}</em></button>)}</div>
        <time ref={left}>{clock(rideSeconds)}</time>
      </div>
      {!exterior && <div className="sr-stick" aria-label={L("객차 안 이동", "Walk in the car")} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setSeated(false); stick(e); }} onPointerMove={stick} onLostPointerCapture={e => { ride.current?.setStick(0, 0); e.currentTarget.style.removeProperty("--stick-x"); e.currentTarget.style.removeProperty("--stick-y"); }}><i /></div>}
      {news && <div className="wz-led-news sr-news" data-focused={focusNews || undefined}><WaveHotNewsLed active focused={focusNews} onToggleFocus={() => setFocusNews(v => !v)} lang={lang} /></div>}
      {stock && board && <PulseStockPanel key={`${stock.market}-${stock.item.code}`} item={stock.item} stocks={stock.stocks} market={stock.market} marketLabel={stock.label} indexChange={changeOf(stock)} onClose={() => setStock(null)} lang={lang} />}
    </>}
  </div>;
}
