import { useEffect, useMemo, useRef, useState } from "react";
import { MarketMapItem, StockBoard, StockBoardItem, api } from "../api/client";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";
import { API_POLL_MS } from "../apiPolling";
import { startVisibilityAwareInterval } from "../pollVisibility";
import { MARKET_LIMIT, marketStats, type Market } from "./bubble/marketStats";
import { Link, navigate } from "../router";
import { stockIconUrl } from "../stockIcon";
import { usCompanyLogoProxyUrl } from "../usLogo";
import { useDocumentTitle } from "../useDocumentTitle";
import { reportMarketBubbleEvent } from "../useActivityTracking";
import { BubbleDatum, BubbleEngine } from "./bubble/engine";
import { logoPalette } from "./bubble/assets";
import MarketBubbleDiscussion from "./MarketBubbleDiscussion";
import "./marketBubble.css";
import "./bubble/observatory.css";

/* 증시 물방울 — the market as an observatory.
 *
 * The top twenty names in a market float inside a glass chamber:
 * size is market value, the glass takes its colour from the company logo,
 * the rim shows the day's move, and the logo sits inside each sphere like a
 * medallion. A focused lens carries the stock’s recent price history.
 * The rendering lives in bubble/engine.ts; this file is the data and the instruments
 * around the glass — the pulse panel, sector focus, the hover card, the controls. */

const COUNT = 20;
const MARKETS: { key: Market; label: string; title: string }[] = [
  { key: "kospi", label: "코스피", title: "KOSPI" },
  { key: "kosdaq", label: "코스닥", title: "KOSDAQ" },
  { key: "nasdaq", label: "나스닥", title: "NASDAQ" },
];

const FPS_METER = (() => {
  const p = new URLSearchParams(window.location.search);
  return p.has("fps") && !["0", "off", "false", "no"].includes((p.get("fps") ?? "").toLowerCase());
})();

const FONT_HREF = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css";

function priceText(item: StockBoardItem, market: Market) {
  return market === "nasdaq"
    ? `$${item.close.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${Math.round(item.close).toLocaleString("ko-KR")}원`;
}

function capValue(item: StockBoardItem) {
  return Math.max(0, item.market_cap || item.marcap || 0);
}

function capText(item: StockBoardItem, market: Market) {
  if (market === "nasdaq") {
    const v = item.market_cap;
    if (!v || v <= 0) return null;
    return v >= 1e12 ? `시총 $${(v / 1e12).toFixed(2)}T` : `시총 $${(v / 1e9).toFixed(0)}B`;
  }
  if (!item.marcap || item.marcap <= 0) return null;
  return item.marcap >= 1e12 ? `시총 ${(item.marcap / 1e12).toFixed(item.marcap >= 100e12 ? 0 : 1)}조 원` : `시총 ${Math.round(item.marcap / 1e8).toLocaleString("ko-KR")}억 원`;
}

function shortName(item: Pick<StockBoardItem,"name"|"name_ko">, market: Market) {
  const name = market === "nasdaq" ? item.name_ko || item.name : item.name;
  return name.replace(/,?\s+(Inc\.?|Corporation|Corp\.?|Common Stock).*$/i, "");
}

function signed(v: number, digits = 2) {
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}

const tone = (v: number) => (v > 0.04 ? "up" : v < -0.04 ? "down" : "flat");

function useMarketStats(market: Market) {
  const [snapshot,setSnapshot] = useState<{market: Market; rows: MarketMapItem[]; stale: boolean}>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const fetchMap = { kospi: api.marketMap, kosdaq: api.kosdaqMap, nasdaq: api.nasdaqMap }[market];
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await fetchMap(MARKET_LIMIT[market], false, signal);
        if (!result?.items?.length) throw Error("Empty market");
        if (!signal.aborted) setSnapshot({market,rows:result.items,stale:false});
      } catch {
        if (!signal.aborted) setSnapshot(prev => ({ market, rows:prev?.market===market ? prev.rows : [], stale:true }));
      } finally { pending = false; }
    };
    void load();
    const stop = startVisibilityAwareInterval(load, API_POLL_MS);
    return () => { controller.abort(); stop(); };
  },[market]);
  return useMemo(() => snapshot?.market === market
    ? { ...marketStats(market,snapshot.rows), stale:snapshot.stale } : null, [snapshot,market]);
}

function useIndexQuotes() {
  const { kospi, kosdaq } = useMarketIndices();
  const nasdaq = useMarketTicker().find(item => item.symbol === "^IXIC");
  return MARKETS.map(m => {
    const quote = m.key === "nasdaq" ? nasdaq : m.key === "kospi" ? kospi : kosdaq;
    const value = m.key === "nasdaq" ? nasdaq?.price : m.key === "kospi" ? kospi?.close : kosdaq?.close;
    const change = quote?.change_pct;
    const available = value != null && Number.isFinite(value) && value > 0;
    const pct = available && change != null && Number.isFinite(change) ? change : null;
    return { ...m, price: available ? value.toLocaleString("en-US",{minimumFractionDigits:2, maximumFractionDigits:2}) : "—",
      change: pct == null ? "—" : signed(pct), tone: !pct ? "flat" : pct>0 ? "up" : "down" };
  });
}

function Spark({ points }: { points: number[] }) {
  const pts = points.filter((p) => Number.isFinite(p));
  if (pts.length < 2) return null;
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const d = pts.map((v, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * 100).toFixed(1)},${(30 - ((v - lo) / span) * 28).toFixed(1)}`).join("");
  return (
    <svg className={`ob-spark is-${tone(100 * (pts[pts.length - 1] / pts[0] - 1))}`} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d}L100,32L0,32Z`} className="ob-spark-area" />
      <path d={d} className="ob-spark-line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function BreadthDial({ up, flat, down }: { up: number; flat: number; down: number }) {
  const total = up + flat + down;
  return <svg className="ob-dial" viewBox="0 0 216 108" role="img" aria-label={`상승 ${up}, 보합 ${flat}, 하락 ${down}`}>
    <path d="M12 104 A96 96 0 0 1 204 104" fill="none" stroke="currentColor" opacity=".28" strokeDasharray="1 4" />
    <path d="M27 104 A81 81 0 0 1 189 104" fill="none" stroke="currentColor" opacity=".22" />
    {Array.from({length:total}, (_,i) => (
      <path key={i} d="M19 103 L19 95" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round"
        className={i < up ? "is-up" : i < up+flat ? "is-flat" : "is-down"}
        transform={`rotate(${(i+.5)*180/total-3} 108 104)`}/>
    ))}
  </svg>;
}

function FpsMeter() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0, frames = 0, since = performance.now(), worst = 0, prev = since;
    const tick = (now: number) => {
      worst = Math.max(worst, now - prev);
      prev = now;
      frames += 1;
      if (now - since > 500 && ref.current) {
        const fps = (frames * 1000) / (now - since);
        ref.current.textContent = `${fps.toFixed(0)} FPS · worst ${worst.toFixed(1)}ms`;
        ref.current.dataset.tone = Math.round(fps) >= 60 ? "good" : fps >= 50 ? "fair" : "bad";
        frames = 0;
        since = now;
        worst = 0;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div className="ob-fps" ref={ref} />;
}

export default function MarketBubblePage() {
  useDocumentTitle("증시 물방울 · K-Stock Hub");
  const [market, setMarket] = useState<Market>(() => {
    const m = new URLSearchParams(window.location.search).get("market")?.toLowerCase();
    return m === "kosdaq" || m === "nasdaq" ? m : "kospi";
  });
  const [snapshot, setBoard] = useState<StockBoard | null>(null);
  const board = snapshot?.market === market ? snapshot : null;
  const stats = useMarketStats(market);
  const indices = useIndexQuotes();
  const coverage = !stats ? "집계 중" : !stats.count ? "시세 대기" :
    `${stats.stale ? "이전 " : ""}시총 상위 ${stats.count}개`;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hover, setHover] = useState<number | null>(null);
  const [selection, setSelection] = useState<StockBoardItem | MarketMapItem | null>(null);
  const panelCode = selection?.code;
  const [sector, setSector] = useState<string | null>(null);
  const [tracking,setTracking] = useState<string|null>(null);
  const [calm, setCalm] = useState(false);
  const [cinema, setCinema] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [paused, setPaused] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if(e.key==="Escape") { if (panelCode) setSelection(null); else if (tracking) setTracking(null); else setExpanded(false); } };
    document.addEventListener("keydown",escape);
    return () => document.removeEventListener("keydown",escape);
  }, [tracking,panelCode]);
  const [quality, setQuality] = useState("");
  const [palettes, setPalettes] = useState<Record<string, [string, string]>>({});
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<BubbleEngine | null>(null);
  const hoverRef = useRef<number | null>(null);
  const builtFor = useRef<string>("");

  useEffect(() => {
    if (!document.querySelector(`link[href="${FONT_HREF}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = FONT_HREF;
      document.head.appendChild(link);
    }
  }, []);

  const items = useMemo(() => board?.items.slice().sort((a, b) => a.rank - b.rank).slice(0, COUNT) ?? [], [board]);
  const panelIndex = items.findIndex(item => item.code === panelCode);
  const panel = panelIndex < 0 ? null : panelIndex;
  const panelItem = board && selection ? (panel === null ? stats?.movers.find(m => m.code === panelCode) ?? selection : items[panel]) : null;
  const logoOf = (item: StockBoardItem) => (market === "nasdaq" ? usCompanyLogoProxyUrl(item.code) : stockIconUrl(item.code));

  // data: full board on market change, the slim refresh every five seconds
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    setSelection(null);
    setTracking(null);
    setSector(null);
    api
      .stockBoard(market)
      .then((b) => alive && setBoard(b))
      .catch((e: Error) => alive && setError(e.message || "시장 데이터를 불러오지 못했습니다."))
      .finally(() => alive && setLoading(false));
    const id = window.setInterval(() => {
      if (document.hidden) return;
      api
        .stockBoardRefresh(market)
        .then((fresh) => {
          if (!alive) return;
          setBoard((prev) => (prev?.market === market ? { ...prev, ...fresh, spark_dates: prev.spark_dates, items: fresh.items.map((it) => ({ ...it, points: prev.items.find((o) => o.code === it.code)?.points ?? [] })) } : prev));
        })
        .catch(() => undefined);
    }, 5000);
    const params = new URLSearchParams(window.location.search);
    if (market === "kospi") params.delete("market");
    else params.set("market", market);
    const url = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
    window.history.replaceState(window.history.state, "", url);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [market]);

  useEffect(() => {
    let alive = true;
    items.forEach((it) =>
      logoPalette(logoOf(it), it.code).then((p) => alive && setPalettes((prev) => (prev[`${market}:${it.code}`] ? prev : { ...prev, [`${market}:${it.code}`]: p })))
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market, items.map((i) => i.code).join(",")]);

  // the engine lives as long as the page
  useEffect(() => {
    const stage = stageRef.current, canvas = canvasRef.current;
    if (!stage || !canvas) return;
    let engine: BubbleEngine;
    try {
      engine = new BubbleEngine(stage, canvas, {
        onHover: (i) => {
          hoverRef.current = i;
          setHover(i);
        },
        onSelect: (i) => { setTracking(null); setSelection(itemsRef.current[i] ?? null); },
        onOpen: (i) => {
          const it = itemsRef.current[i];
          if (!it) return;
          reportMarketBubbleEvent({ action: "stock_detail", market: marketRef.current, code: it.code, name: it.name });
          navigate(`/stock/${it.code}`);
        },
        onQuality: setQuality,
        onFrame: () => {
          const card = cardRef.current, i = hoverRef.current;
          if (!card || i === null) return;
          const a = engine.screenAnchor(i);
          if (!a) return;
          const w = stage.clientWidth;
          const x = Math.max(12, Math.min(w - 292, a.x + a.r * 0.75 + 18));
          const y = Math.max(70, Math.min(stage.clientHeight - card.offsetHeight - 14, a.y - a.r - 20));
          card.style.transform = `translate3d(${x.toFixed(0)}px,${y.toFixed(0)}px,0)`;
        },
      });
    } catch {
      setError("이 기기에서 3D 그래픽(WebGL)을 사용할 수 없습니다.");
      return;
    }
    engineRef.current = engine;
    const dev = window as Window & { __bubble?: BubbleEngine };
    if (import.meta.env.DEV) dev.__bubble = engine;
    return () => {
      if (import.meta.env.DEV && dev.__bubble === engine) delete dev.__bubble;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const itemsRef = useRef<StockBoardItem[]>([]);
  const marketRef = useRef<Market>(market);
  itemsRef.current = items;
  marketRef.current = market;

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!items.length) {
      if (builtFor.current) engine.setData([], true);
      builtFor.current = "";
      return;
    }
    const data: BubbleDatum[] = items.map((it) => ({
      key: `${market}:${it.code}`,
      code: it.code,
      rank: it.rank,
      name: shortName(it, market),
      sector: it.sector || "기타",
      cap: capValue(it),
      changePct: it.change_pct,
      price: priceText(it, market),
      capText: capText(it, market),
      logoUrl: logoOf(it),
    }));
    const key = data.map((d) => d.key).join(",");
    engine.setData(data, builtFor.current !== key);
    builtFor.current = key;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, market]);

  useEffect(() => {
    const present = items.some(it => (it.sector || "기타") === sector);
    engineRef.current?.setSectorFocus(present ? sector : null);
    if (!present && sector) setSector(null);
  }, [sector, items]);
  useEffect(() => {
    engineRef.current?.setCalm(calm);
  }, [calm]);
  useEffect(() => {
    engineRef.current?.setCinema(cinema);
  }, [cinema]);
  useEffect(() => {
    engineRef.current?.setPaused(paused);
  }, [paused]);
  // Closing a company's panel returns to the whole market.
  const trackIndex = items.findIndex(it=>it.code===tracking);
  const tracked = items[trackIndex];
  const inspecting = useRef(false);
  const moveTrack = (delta:number) => {
    if (!items.length) return;
    const index=trackIndex<0 ? 0 : (trackIndex+delta+items.length)%items.length;
    setSector(null);
    setTracking(items[index].code);
  };
  useEffect(()=>{
    if (tracked) {
      engineRef.current?.inspect(trackIndex,tracked.points ?? []);
      inspecting.current=true;
    } else if (inspecting.current) {
      engineRef.current?.inspect(null,[]);
      inspecting.current=false;
      if (panel!==null) engineRef.current?.focus(panel);
    }
  },[trackIndex,tracked,panel]);

  const hadPanel = useRef(false);
  useEffect(() => {
    if (panel !== null) { hadPanel.current = true; engineRef.current?.focus(panel); }
    else if (hadPanel.current) {
      hadPanel.current = false;
      engineRef.current?.resetCamera();
    }
  }, [panel]);

  const pulse = useMemo(() => {
    const up = items.filter((i) => i.change_pct > 0.04).length;
    const down = items.filter((i) => i.change_pct < -0.04).length;
    const totalCap = items.reduce((s, i) => s + capValue(i), 0);
    const weighted = totalCap ? items.reduce((s, i) => s + capValue(i) * i.change_pct, 0) / totalCap : 0;
    return { up, down, flat: items.length - up - down, weighted };
  }, [items]);

  const openPanel = (i: number) => {
    const it = items[i];
    if (!it) return;
    setTracking(null);
    engineRef.current?.focus(i);
    setSelection(it);
    reportMarketBubbleEvent({ action: "bubble_click", market, code: it.code, name: it.name });
  };

  const hovered = hover !== null ? items[hover] : null;
  const title = MARKETS.find((m) => m.key === market)!;

  return (
    <main className="ob" data-inspect={tracked ? true : undefined} data-expanded={expanded || undefined} data-mood={tone(pulse.weighted)} data-quote={market === "nasdaq" ? "us" : undefined}>
      <div ref={stageRef} className="ob-stage" aria-label={`${title.label} 시가총액 상위 ${COUNT}개 종목 3D 물방울`}>
        <canvas ref={canvasRef} className="ob-canvas" />
      </div>

      <header className="ob-top">
        <div className="ob-brand">
          <Link to="/desk" className="ob-back" aria-label="마켓 데스크로 돌아가기">
            <svg viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" strokeWidth="1.7" fill="none" aria-hidden="true"><path d="M20 12H4m7 7-7-7 7-7"/></svg>
          </Link>
          <span>
            <b>증시 물방울</b>
            <small>MARKET DROPS</small>
          </span>
        </div>
        <nav className="ob-markets" role="tablist" aria-label="시장 선택">
          {indices.map((m) => (
            <button
              key={m.key}
              type="button"
              role="tab"
              aria-selected={market === m.key}
              className={market === m.key ? "is-on" : ""}
              onClick={() => {
                if (market === m.key) return;
                reportMarketBubbleEvent({ action: "market_switch", market: m.key });
                setMarket(m.key);
              }}
            >
              {m.label}
              <small>{m.price} <b className={`is-${m.tone}`}>{m.change}</b></small>
            </button>
          ))}
        </nav>
        <div className="ob-live">
          <span className="ob-live-dot" />
          {board ? "시세" : "대기"}
          <time>{board ? new Date(board.generated_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "--:--:--"}</time>
          <Link to="/kospi-orbit" className="ob-orbit">
            증시궤도 ✦
          </Link>
        </div>
      </header>

      {items.length > 0 && (
        <aside className="ob-pulse" aria-label="시장 요약">
          <div className="ob-indices" role="group" aria-label="주요 지수">
            {indices.map(m => <Link key={m.key} to={`/${m.key}`}>
              <span>{m.label}</span><strong>{m.price}</strong><b className={`is-${m.tone}`}>{m.change}</b>
            </Link>)}
          </div>
          <p className="ob-kicker">
            <span>{title.title}</span><span>시총 상위 {items.length}</span>
          </p>
          <BreadthDial up={pulse.up} flat={pulse.flat} down={pulse.down} />
          <div className={`ob-big is-${tone(pulse.weighted)}`}>
            {signed(pulse.weighted)}
            <small>시총 가중 등락률</small>
          </div>
          <div className="ob-breadth" role="img" aria-label={`상승 ${pulse.up}, 보합 ${pulse.flat}, 하락 ${pulse.down}`}>
            <i className="is-up" style={{ flexGrow: pulse.up }} />
            <i className="is-flat" style={{ flexGrow: Math.max(pulse.flat, 0.4) }} />
            <i className="is-down" style={{ flexGrow: pulse.down }} />
          </div>
          <p className="ob-breadth-read">
            <span className="is-up">상승 {pulse.up}</span>
            <span>보합 {pulse.flat}</span>
            <span className="is-down">하락 {pulse.down}</span>
          </p>
          <h3>등락률 상위 <small>{coverage} · 절댓값</small></h3>
          <ol className="ob-movers">
            {stats?.movers.map((m) => {
              const i = items.findIndex(it => it.code === m.code);
              const card = board?.items.find(it => it.code === m.code);
              const name = shortName(card ?? m, market);
              return (
                <li key={m.code}>
                  <button type="button" onClick={() => {
                    if (i >= 0) return openPanel(i);
                    setTracking(null);
                    setSelection(m);
                  }}>
                    <span title={name}>{name}</span>
                    {card && card.points?.length > 1 ? <Spark points={card.points} /> : <small>{m.code}</small>}
                    <b className={`is-${tone(m.change_pct)}`}>{signed(m.change_pct)}</b>
                  </button>
                </li>
              );
            })}
          </ol>
          <h3>
            업종별 흐름 <small>{coverage} · 가중</small>
          </h3>
          <ul className="ob-sectors">
            {stats?.sectors.map((s) => {
              const canFocus = items.some(it => (it.sector || "기타") === s.sector);
              return (
              <li key={s.sector}>
                <button type="button" disabled={!canFocus}
                  title={`${s.sector} ${s.n}종목 · ${canFocus ? sector === s.sector ? "강조 해제" : "물방울 강조" : "상위 20개 물방울에 없음"}`}
                  className={sector === s.sector ? "is-on" : ""} aria-pressed={sector === s.sector} onClick={() => { setTracking(null); setSector(sector === s.sector ? null : s.sector); }}>
                  <span>{s.sector}</span>
                  <i className={`is-${tone(s.move)}`} style={{ width: `${Math.max(6, s.share * 100)}%` }} />
                  <b className={`is-${tone(s.move)}`}>{signed(s.move, 1)}</b>
                </button>
              </li>
            );})}
          </ul>
        </aside>
      )}

      {tracked && (
        <section className="ob-inspect" aria-label="종목 탐색">
          <button type="button" title="이전 종목" aria-label="이전 종목" onClick={()=>moveTrack(-1)}>‹</button>
          <div aria-live="polite">
            <small>{title.title}　{tracked.rank} / {items.length}　·　{tracked.sector}</small>
            <Link to={`/stock/${tracked.code}`}>{shortName(tracked,market)} <span>↗</span></Link>
            <p>{priceText(tracked,market)}　<b className={`is-${tone(tracked.change_pct)}`}>{signed(tracked.change_pct)}</b></p>
          </div>
          <button type="button" title="다음 종목" aria-label="다음 종목" onClick={()=>moveTrack(1)}>›</button>
          <button type="button" title="탐색 닫기" aria-label="탐색 닫기" onClick={()=>setTracking(null)}>×</button>
        </section>
      )}
      {tracked && (
        <div className="ob-history">
          {tracked.points?.length>1 ? <span>최근 {tracked.points.length}개 가격 추이{capText(tracked, market) && "　·　"}{capText(tracked, market)}</span> : <span>가격 이력 없음</span>}
          <button type="button" onClick={()=>openPanel(trackIndex)}>종목 토론 ↗</button>
        </div>
      )}
      <div className="ob-legend" aria-hidden="true">
        <span className="ob-scale">
          <i />
        </span>
        <span className="ob-scale-read">
          <b>−5%</b>
          <em>테두리 = 등락률</em>
          <b>+5%</b>
        </span>
        <span className="ob-legend-size">
          <i />
          <i />
          <i /> 크기 = 시가총액
        </span>
      </div>

      <div className="ob-tools">
        <button type="button" className="ob-travel" disabled={!items.length} aria-pressed={!!tracked} title="종목 탐색" onClick={()=>tracked ? setTracking(null) : moveTrack(1)}>
          <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 0v6m0 12v6M0 12h6m12 0h6"/></svg>
          <span>{tracked ? "탐색 종료" : "종목 탐색"}</span>
        </button>
        <button type="button" className="ob-mode" aria-pressed={calm} title={calm ? "활발하게 움직이기" : "잔잔하게 움직이기"} onClick={() => {
          setTracking(null);
          setCalm(v => !v);
          setPaused(false);
          engineRef.current?.resetCamera();
        }}>
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" strokeWidth="1.6" aria-hidden="true">
            <path d="M2 8 Q7 3 12 8 T22 8 M2 14 Q7 9 12 14 T22 14 M2 20 Q7 15 12 20 T22 20"/>
          </svg>
          <span>{calm ? "잔잔하게" : "활발하게"}</span>
        </button>
        <button type="button" onClick={() => {setTracking(null); engineRef.current?.resetCamera();}} title="처음 시점으로">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 8a9 9 0 1 1 0 8M4 2v6h6"/></svg><span>시점 초기화</span>
        </button>
        <button type="button" className={cinema ? "is-on" : ""} aria-pressed={cinema} title="시네마뷰" aria-label="시네마뷰" onClick={() => {
          if (!cinema) { setTracking(null); setPaused(false); }
          setCinema(v => !v);
        }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-4v12l-6-4z"/></svg><span>시네마뷰</span>
        </button>
        <button type="button" aria-pressed={paused} title={paused ? "움직임 재생" : "움직임 일시정지"} onClick={() => setPaused(v => !v)}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d={paused ? "M4 1l10 7-10 7Z" : "M3 2h3v12H3zM10 2h3v12h-3z"}/></svg><span>{paused ? "재생" : "정지"}</span>
        </button>
        <button type="button" className="ob-expand" aria-pressed={expanded} onClick={() => setExpanded(v => !v)} title={expanded ? "기본 화면으로" : "몰입 화면으로"}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d={expanded ? "M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" : "M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6"}/>
          </svg>
          <span>{expanded ? "나가기" : "몰입 보기"}</span>
        </button>
        {quality && <em title="출력 화질">{quality}</em>}
      </div>

      <p className="ob-hint">
        <b>물방울 드래그</b> 튕기기 · <b>빈 공간</b> 회전 · <b>클릭</b> 토론 · <b>더블클릭</b> 상세
      </p>

      {!tracked && hovered && hover !== null && (
        <div className="ob-card" ref={cardRef} role="status">
          <p>
            <span className="ob-card-rank">{hovered.rank}</span>
            <span className="ob-card-sector">{hovered.sector}</span>
          </p>
          <h4>{shortName(hovered, market)}</h4>
          <div className="ob-card-price">
            <b>{priceText(hovered, market)}</b>
            <em className={`is-${tone(hovered.change_pct)}`}>{signed(hovered.change_pct)}</em>
          </div>
          <Spark points={hovered.points} />
          <dl>
            <div>
              <dt>시가총액</dt>
              <dd>{capText(hovered, market)?.replace("시총 ", "") ?? "—"}</dd>
            </div>
            {hovered.week52_pos != null && (
              <div>
                <dt>52주 위치</dt>
                <dd>
                  <span className="ob-52">
                    <i style={{ left: `${hovered.week52_pos * 100}%` }} />
                  </span>
                </dd>
              </div>
            )}
          </dl>
          <small>클릭 토론 · 더블클릭 상세</small>
        </div>
      )}

      {loading && (
        <div className="ob-loading">
          <span className="ob-loading-orb" />
          관측소를 여는 중…
        </div>
      )}
      {error && <div className="ob-error">{error}</div>}

      {/* Keyboard and screen-reader access to the same twenty names. */}
      <ul className="ob-sr">
        {items.map((it, i) => (
          <li key={it.code}>
            <button type="button" onClick={() => openPanel(i)}>
              {shortName(it, market)} {priceText(it, market)} {signed(it.change_pct)} — 종목토론 열기
            </button>
          </li>
        ))}
      </ul>

      {panelItem && (
        <>
          <button className="bubble-panel-scrim ob-scrim" type="button" aria-label="종목토론 닫기" onClick={() => setSelection(null)} />
          <MarketBubbleDiscussion
            key={market + ":" + panelItem.code}
            item={panelItem}
            market={market}
            colors={palettes[`${market}:${panelItem.code}`] ?? ["#a9bfd2", "#58748d"]}
            onClose={() => setSelection(null)}
          />
        </>
      )}
      {FPS_METER && <FpsMeter />}
    </main>
  );
}
