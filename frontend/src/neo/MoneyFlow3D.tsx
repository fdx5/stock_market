import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { api, type EtfItem, type MarketMapItem } from "../api/client";
import StockLogo from "../components/StockLogo";
import { rankEtfs, rankStocks, type Row } from "../desk2/RankingDesk";
import { krwPrice, openEtf, openStock, pct, toneOf, turnoverOf, usd, usdPrice, won } from "../desk2/lib";
import { useLanguage, type Lang } from "../i18n/LanguageContext";
import { startVisibilityAwareInterval } from "../pollVisibility";
import { Link } from "../router";
import { useMarketSnapshot } from "../useMarketSnapshot";
import { useUsMarketSnapshot } from "../useUsMarketSnapshot";
import "./moneyFlow3d.css";

/* 관제홈 · 돈이 몰린 곳 3D (12-09).
 *
 * The four boards of /desk's 「돈이 몰린 곳, 많이 움직인 곳」 — 국내 주식, 국내 ETF,
 * 미국 주식, 미국 ETF — on the four sides of a turning prism. Each side holds for
 * five seconds, then the prism turns right-to-left onto the next while the camera
 * eases back and in, so the next board seems to come forward out of the screen.
 *
 * Desktop / tablet: the prism (`variant="cube"`) above the right-hand ad.
 * Phone: a full-width deck (`variant="deck"`) — four tabs that are also the timer,
 * the board swiped in from the right, larger type for the price.
 * Laptops & tablets (768–1679px): a full-width band (`variant="band"`) — the same
 * deck laid out sideways (#1 · ranks 2–10 in columns · movers), about 220px tall,
 * instead of a 760px column beside a short section (12-11).
 *
 * Cost: every motion is a transform or opacity on a few layers (compositor only);
 * the 5 s timer is a CSS animation, not a JS loop. The feed polls only while the
 * view is near the screen and the tab is visible; everything pauses off-screen. */

type BoardKey = "kr" | "kretf" | "us" | "usetf";
interface BoardRow extends Row { money: number }
interface Board { key: BoardKey; rows: BoardRow[]; up?: Row; down?: Row; basis: "amount" | "marcap"; ready: boolean }

const ORDER: BoardKey[] = ["kr", "kretf", "us", "usetf"];
const HOLD_MS = 5000;
const TURN_MS = 1150;
const TOP = 10;

const META: Record<BoardKey, { ko: string; en: string; sub: string; flag: string; us: boolean; etf: boolean; more: string }> = {
  kr: { ko: "국내 주식", en: "Korea · Stocks", sub: "KOSPI · KOSDAQ", flag: "KR", us: false, etf: false, more: "/desk#d2-rank" },
  kretf: { ko: "국내 ETF", en: "Korea · ETFs", sub: "KRX ETF", flag: "KR", us: false, etf: true, more: "/etf/kr" },
  us: { ko: "미국 주식", en: "US · Stocks", sub: "S&P 500", flag: "US", us: true, etf: false, more: "/global" },
  usetf: { ko: "미국 ETF", en: "US · ETFs", sub: "NYSE · NASDAQ ETF", flag: "US", us: true, etf: true, more: "/etf/us" },
};

const EMPTY: Record<BoardKey, Board> = {
  kr: { key: "kr", rows: [], basis: "amount", ready: false },
  kretf: { key: "kretf", rows: [], basis: "amount", ready: false },
  us: { key: "us", rows: [], basis: "amount", ready: false },
  usetf: { key: "usetf", rows: [], basis: "amount", ready: false },
};

/* ── data ─────────────────────────────────────────────────────────────── */

function stockBoard(key: BoardKey, items: (MarketMapItem & { board: string })[], us: boolean, lang: Lang, ready: boolean): Board {
  const traded = items.some(it => it.close > 0 && turnoverOf(it) > 0);
  const basis = traded ? "amount" : "marcap";
  const byCode = new Map(items.map(it => [it.code, it]));
  const rows = rankStocks(items, basis, us, lang).slice(0, TOP).map(r => {
    const it = byCode.get(r.code);
    return { ...r, money: it ? (basis === "amount" ? turnoverOf(it) : it.marcap ?? 0) : 0 };
  });
  return { key, rows, basis, ready, up: rankStocks(items, "up", us, lang)[0], down: rankStocks(items, "down", us, lang)[0] };
}

function etfBoard(key: BoardKey, items: EtfItem[], region: "KR" | "US", lang: Lang, ready: boolean): Board {
  const byCode = new Map(items.map(it => [it.code, it]));
  const rows = rankEtfs(items, "amount", region, lang).slice(0, TOP).map(r => ({ ...r, money: byCode.get(r.code)?.turnover ?? 0 }));
  return { key, rows, basis: "amount", ready, up: rankEtfs(items, "up", region, lang)[0], down: rankEtfs(items, "down", region, lang)[0] };
}

/** Mounted only while the view is near the screen, so its polls stop when it is not. */
function Feed({ onBoards }: { onBoards: (b: Partial<Record<BoardKey, Board>>) => void }) {
  const { lang } = useLanguage();
  const kr = useMarketSnapshot();
  const us = useUsMarketSnapshot();
  useEffect(() => {
    if (kr.generatedAt === null) return;
    onBoards({ kr: stockBoard("kr", [...kr.kospi.map(it => ({ ...it, board: "KOSPI" })), ...kr.kosdaq.map(it => ({ ...it, board: "KOSDAQ" }))], false, lang, true) });
  }, [kr.kospi, kr.kosdaq, kr.generatedAt, lang, onBoards]);
  useEffect(() => {
    if (us.generatedAt === null) return;
    // S&P 500 alone: its weights share one scale (the NASDAQ 100 list weighs on its own).
    onBoards({ us: stockBoard("us", (us.sp500.length ? us.sp500 : us.all).map(it => ({ ...it, board: "US" })), true, lang, true) });
  }, [us.sp500, us.all, us.generatedAt, lang, onBoards]);
  useEffect(() => {
    let live = true;
    const load = () => (["KR", "US"] as const).forEach(region => api.etfs(region)
      .then(res => { if (live && res.items.length) onBoards({ [region === "KR" ? "kretf" : "usetf"]: etfBoard(region === "KR" ? "kretf" : "usetf", res.items, region, lang, true) }); })
      .catch(() => {}));
    load();
    const stop = startVisibilityAwareInterval(load, 30_000);
    return () => { live = false; stop(); };
  }, [lang, onBoards]);
  return null;
}

/* ── one side of the prism ────────────────────────────────────────────── */

const price = (r: Row, us: boolean, lang: Lang) => us ? usdPrice(r.close) : krwPrice(r.close, lang);
const money = (v: number, us: boolean, lang: Lang, weight = false) => weight ? `${v.toFixed(2)}%` : us ? usd(v) : won(v, lang);
const open = (r: Row) => r.etf ? openEtf(r.code) : openStock({ code: r.code });

const Face = memo(function Face({ board, lang, active }: { board: Board; lang: Lang; active: boolean }) {
  const meta = META[board.key];
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const [hero, ...rest] = board.rows;
  const max = Math.max(1, ...board.rows.map(r => r.money));
  const basis = board.basis === "amount" ? L("거래대금", "Turnover") : L("시가총액", "Market cap");
  // US stock feeds carry index weights, not dollars: say what the figure is.
  const weight = board.key === "us" && board.basis === "marcap";
  const quote = meta.us ? { "data-quote": "us" as const } : {};
  return <article className={`mf3-face mf3-face--${board.key}`} data-active={active} aria-hidden={!active} {...quote}>
    <header className="mf3-face-head">
      <span className="mf3-flag" aria-hidden="true">{meta.flag}</span>
      <div><h3>{L(meta.ko, meta.en)}</h3><small>{meta.sub}</small></div>
      <em>{basis} TOP {TOP}</em>
    </header>
    {!board.ready || !hero ? <div className="mf3-wait" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <i key={i} style={{ ["--i" as string]: i }} />)}</div> : <>
      <button type="button" className={`mf3-hero is-${toneOf(hero.change_pct)}`} tabIndex={active ? 0 : -1} onClick={() => open(hero)} title={`${hero.name} (${hero.code})`}>
        <span className="mf3-hero-rank">1</span>
        <StockLogo code={hero.code} name={hero.name} className="mf3-logo mf3-logo--hero" assetType={hero.etf ? "etf" : "stock"} />
        <span className="mf3-hero-name">{hero.name}</span>
        <span className="mf3-hero-quote"><b className="mf3-hero-price">{price(hero, meta.us, lang)}</b><span className="mf3-chg">{toneOf(hero.change_pct) === "up" ? "▲" : toneOf(hero.change_pct) === "down" ? "▼" : "■"} {pct(hero.change_pct)}</span></span>
        <span className="mf3-bar" aria-hidden="true"><i style={{ transform: `scaleX(${hero.money / max})` }} /></span>
        <small className="mf3-hero-money">{weight ? L("S&P 500 비중", "S&P 500 weight") : basis} {money(hero.money, meta.us, lang, weight)}</small>
      </button>
      <ol className="mf3-list">
        {rest.map((r, i) => <li key={r.code} style={{ ["--i" as string]: i + 1 }}>
          <button type="button" className={`is-${toneOf(r.change_pct)}`} tabIndex={active ? 0 : -1} onClick={() => open(r)} title={`${r.name} (${r.code})`}>
            <span className="mf3-rank">{i + 2}</span>
            <StockLogo code={r.code} name={r.name} className="mf3-logo" assetType={r.etf ? "etf" : "stock"} />
            <span className="mf3-id"><b>{r.name}</b><span className="mf3-bar" aria-hidden="true"><i style={{ transform: `scaleX(${r.money / max})` }} /></span></span>
            <span className="mf3-fig"><b>{price(r, meta.us, lang)}</b><small>{pct(r.change_pct)}</small></span>
          </button>
        </li>)}
      </ol>
    </>}
    <footer className="mf3-movers">
      {board.up ? <button type="button" className="is-up" tabIndex={active ? 0 : -1} onClick={() => open(board.up!)}><span>{L("최대 상승", "Top gain")}</span><b>{board.up.name}</b><em>{pct(board.up.change_pct)}</em></button> : <span className="mf3-mover-empty">{L("상승 집계 전", "No gainers yet")}</span>}
      {board.down ? <button type="button" className="is-down" tabIndex={active ? 0 : -1} onClick={() => open(board.down!)}><span>{L("최대 하락", "Top loss")}</span><b>{board.down.name}</b><em>{pct(board.down.change_pct)}</em></button> : <span className="mf3-mover-empty">{L("하락 집계 전", "No decliners yet")}</span>}
    </footer>
  </article>;
});

/* ── the view ─────────────────────────────────────────────────────────── */

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)"), on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

export default function MoneyFlow3D({ variant }: { variant: "cube" | "deck" | "band" }) {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const root = useRef<HTMLElement>(null);
  const dolly = useRef<HTMLDivElement>(null);
  const [boards, setBoards] = useState(EMPTY);
  const onBoards = useCallback((b: Partial<Record<BoardKey, Board>>) => setBoards(prev => ({ ...prev, ...b })), []);
  /* `turn` counts quarter turns and only ever grows or shrinks by the step taken,
     so the prism never spins back through 360° to wrap around. */
  const [turn, setTurn] = useState(0);
  const [last, setLast] = useState<number | null>(null);
  const [dir, setDir] = useState<1 | -1>(1);
  const [moving, setMoving] = useState(false);
  const [near, setNear] = useState(false);
  const [inView, setInView] = useState(false);
  const [hover, setHover] = useState(false);
  const [held, setHeld] = useState(false);
  const reduced = useReducedMotion();
  const face = ((turn % 4) + 4) % 4;
  const paused = held || hover || !inView;

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") { setNear(true); setInView(true); return; }
    const nearIo = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "600px 0px" });
    const viewIo = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.35 });
    nearIo.observe(el); viewIo.observe(el);
    return () => { nearIo.disconnect(); viewIo.disconnect(); };
  }, []);

  const go = useCallback((step: number) => {
    if (!step) return;
    setTurn(t => { setLast(((t % 4) + 4) % 4); return t + step; });
    setDir(step > 0 ? 1 : -1);
    setMoving(true);
    // The camera eases back and in while the prism turns: the next side seems to come forward.
    if (!reduced && variant === "cube") dolly.current?.animate(
      [{ transform: "translateZ(0) rotateX(0deg)" }, { transform: "translateZ(-96px) rotateX(5deg)", offset: 0.46 }, { transform: "translateZ(0) rotateX(0deg)" }],
      { duration: TURN_MS, easing: "cubic-bezier(.45,0,.25,1)" },
    );
  }, [reduced, variant]);
  const next = useCallback(() => go(1), [go]);
  const pick = (k: number) => { const d = (k - face + 4) % 4; go(d === 3 ? -1 : d); };

  // Turn finished: the layers drop will-change so the board re-rasterises crisp at rest.
  useEffect(() => {
    if (!moving) return;
    const t = window.setTimeout(() => setMoving(false), reduced ? 420 : TURN_MS + 40);
    return () => window.clearTimeout(t);
  }, [moving, turn, reduced]);

  // Swipe / drag: left = next, right = previous.
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const down = (e: ReactPointerEvent) => { if (e.pointerType !== "mouse") drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; };
  const up = (e: ReactPointerEvent) => {
    const d = drag.current; drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) go(dx < 0 ? 1 : -1);
  };

  const active = ORDER[face];
  const chips = <div className="mf3-tabs" role="tablist" aria-label={L("시장 선택", "Choose a board")}>
    {ORDER.map((k, i) => <button key={k} type="button" role="tab" aria-selected={i === face} className={`mf3-tab mf3-tab--${k}`} onClick={() => pick(i)}>
      <span>{L(META[k].ko, META[k].en)}</span>
      {i === face && <i key={turn} className="mf3-timer" style={{ animationDuration: `${HOLD_MS}ms`, animationDelay: `${turn === 0 ? 0 : reduced ? 400 : TURN_MS}ms` }} onAnimationEnd={next} aria-hidden="true" />}
    </button>)}
  </div>;

  const head = <header className="mf3-head">
    <div className="mf3-title">
      <span className="mf3-kicker"><i className="mf3-live" aria-hidden="true" />MONEY FLOW · 3D</span>
      <h2 id={`mf3-h-${variant}`}>{L("지금 돈이 몰린 곳", "Where the money is now")}</h2>
    </div>
    <button type="button" className="mf3-hold" aria-pressed={held} onClick={() => setHeld(h => !h)} aria-label={held ? L("자동 회전 재개", "Resume rotation") : L("자동 회전 멈춤", "Pause rotation")} title={held ? L("자동 회전 재개", "Resume rotation") : L("자동 회전 멈춤", "Pause rotation")}>
      {held ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5.5h3v13h-3zM13.5 5.5h3v13h-3z" /></svg>}
    </button>
  </header>;

  const faces = ORDER.map((k, i) => <div key={k} className="mf3-side" style={{ ["--k" as string]: i }} data-pos={i === face ? "cur" : i === last && moving ? (dir > 0 ? "out-left" : "out-right") : "off"}>
    <Face board={boards[k]} lang={lang} active={i === face} />
  </div>);

  return <section ref={root} className={`mf3 mf3--${variant}`} aria-labelledby={`mf3-h-${variant}`} aria-roledescription={L("회전 패널", "carousel")}
    data-paused={paused} data-moving={moving} data-reduced={reduced} data-dir={dir}
    onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onFocus={() => setHover(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setHover(false); }}>
    {near && <Feed onBoards={onBoards} />}
    {head}
    {chips}
    <div className="mf3-stage" onPointerDown={down} onPointerUp={up} onPointerCancel={() => { drag.current = null; }}>
      {variant === "cube"
        ? <div ref={dolly} className="mf3-dolly"><div className="mf3-prism" style={{ transform: `translateZ(calc(var(--mf3-w) / -2)) rotateY(${turn * -90}deg)` }}>{faces}</div></div>
        : <div className="mf3-deck">{faces}</div>}
      {variant === "cube" && <i className="mf3-floor" aria-hidden="true" />}
    </div>
    <Link to={META[active].more} className="mf3-more">{L(`${META[active].ko} 전체 순위`, `All ${META[active].en}`)} <span aria-hidden="true">↗</span></Link>
  </section>;
}
