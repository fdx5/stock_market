import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLanguage } from "../i18n/LanguageContext";
import { Link, navigate } from "../router";
import { useDocumentTitle } from "../useDocumentTitle";
import { InArticleAd } from "./AdZone";
import { NeoEmptyState, NeoSkeleton } from "./NeoComponents";
import "./marketBrief.css";

/* 오늘의 브리핑 (12-09 rebuild) — the closing report in the neon terminal.
 *
 * Same addresses (/market-brief, /market-brief/latest/<slug>, /market-brief/<date>/<slug>),
 * same seven subjects and the same stored briefs. What the page now carries:
 *  - the written closing story for KOSPI/KOSDAQ (market_brief_story: why the market moved,
 *    drivers with sources, flows, sectors, the index's position, the next session's calendar);
 *  - the 16:00 "급등·급락 이유" edition's stocks with their reasons and 20-day lines;
 *  - the index's six-month line with MA20/MA60 and the 52-week range (index landing);
 *  - flows as a diverging chart, breadth, sector heat, turnover concentration and the
 *    previous session side by side. */

type Stock = { code: string; name: string; close: number; change_pct: number; volume?: number; sector?: string; turnover?: number };
type Source = { publisher: string; title: string; url: string };
type Story = {
  headline: string; dek: string; story: string[];
  drivers: { title: string; detail: string; impact: "상승 요인" | "하락 요인" | "혼재"; sources: Source[] }[];
  flows: string; sectors: { name: string; view: string }[]; movers: { code: string; name: string; reason: string }[];
  global: string; technical: string; tomorrow: { when: string; event: string; why: string }[];
  watch: { signal: string; read: string }[]; sources: Source[]; generated_at?: string;
};
type Brief = {
  date: string; market: string; target_type?: "market" | "stock"; code?: string; name?: string; created_at: string;
  index: { name?: string; close: number; change: number; change_pct: number; foreign_ratio?: number; per?: number; roe?: number; sector?: string };
  investor: { individual_amount: number | null; foreign_amount: number | null; institution_amount: number | null };
  breadth: { advance: number; decline: number; flat: number; advance_ratio: number };
  turnover_estimate: number; top_up: Stock[]; top_down: Stock[]; active: Stock[];
  sectors: { name: string; change_pct: number; marcap: number; count: number }[];
  headlines: { title: string; url?: string; stock: string; press?: string }[];
  summary: string; analysis: string[]; key_issues?: string[]; checkpoints?: string[]; disclaimer: string;
  story?: Story;
};
type Landing = { chart?: { date: string; close: number }[]; stats?: Record<string, number | null> };
type MoverStock = { code: string; name: string; market?: string; close: number; change_pct: number; limit?: string; reason?: string; theme?: string; line?: number[]; turnover_100m?: number };
type Movers = { headline?: string; dek?: string; stocks?: MoverStock[] };

const TABS = [
  { id: "KOSPI", slug: "kospi", ko: "코스피", en: "KOSPI" },
  { id: "KOSDAQ", slug: "kosdaq", ko: "코스닥", en: "KOSDAQ" },
  { id: "SAMSUNG", slug: "samsung", ko: "삼성전자", en: "Samsung", code: "005930" },
  { id: "HYNIX", slug: "hynix", ko: "SK하이닉스", en: "SK hynix", code: "000660" },
  { id: "HYUNDAI", slug: "hyundai", ko: "현대차", en: "Hyundai", code: "005380" },
  { id: "SKSQUARE", slug: "sksquare", ko: "SK스퀘어", en: "SK Square", code: "402340" },
  { id: "SEMCO", slug: "semco", ko: "삼성전기", en: "Samsung E-M", code: "009150" },
] as const;
const ALIAS: Record<string, string> = { "005930": "SAMSUNG", "000660": "HYNIX", SKHYNIX: "HYNIX", "005380": "HYUNDAI", "402340": "SKSQUARE", "009150": "SEMCO" };

const tone = (v?: number | null) => (v == null || v === 0 ? "flat" : v > 0 ? "up" : "down");
const pct = (v?: number | null, d = 2) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const signed = (v: number, d = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR", { maximumFractionDigits: d })}`;
const jo = (won?: number | null) => (won == null ? "—" : `${(won / 1e12).toFixed(1)}조`);
/** 억원 → "−9,214억" / "1.2조". */
const eok = (v?: number | null) => {
  if (v == null) return "—";
  const a = Math.abs(v), s = v > 0 ? "+" : v < 0 ? "−" : "";
  return a >= 10000 ? `${s}${(a / 10000).toFixed(2)}조` : `${s}${Math.round(a).toLocaleString("ko-KR")}억`;
};
const hhmm = (iso?: string) => (iso ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "");
const dot = (d: string) => d.replace(/-/g, ".");

function Spark({ values, className = "" }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / span) * 28 - 1}`).join(" ");
  const t = tone(values[values.length - 1] - values[0]);
  return <svg className={`mb-spark is-${t} ${className}`} viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points={pts} /></svg>;
}

/** Six-month index line with MA20/MA60 and the last close marked. */
function IndexChart({ chart, stats }: { chart: { date: string; close: number }[]; stats?: Record<string, number | null> }) {
  const rows = chart.slice(-130);
  if (rows.length < 10) return null;
  const closes = rows.map(r => r.close);
  const ma = (n: number) => closes.map((_, i) => (i + 1 < n ? null : closes.slice(i + 1 - n, i + 1).reduce((a, b) => a + b, 0) / n));
  const ma20 = ma(20), ma60 = ma(60);
  const all = [...closes, ...ma20.filter((v): v is number => v != null), ...ma60.filter((v): v is number => v != null)];
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const W = 600, H = 170;
  const x = (i: number) => (i / (rows.length - 1)) * W;
  const y = (v: number) => H - 8 - ((v - min) / span) * (H - 22);
  const path = (vals: (number | null)[]) => vals.map((v, i) => (v == null ? "" : `${vals[i - 1] == null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join("");
  const last = closes[closes.length - 1];
  const area = `${path(closes)}L${W},${H}L0,${H}Z`;
  return <figure className="mb-chart">
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="최근 6개월 지수 흐름과 20·60일 이동평균">
      <defs><linearGradient id="mb-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#bf85ff" stopOpacity=".32" /><stop offset="1" stopColor="#bf85ff" stopOpacity="0" /></linearGradient></defs>
      <path d={area} fill="url(#mb-area)" />
      <path d={path(ma60)} className="mb-ma60" />
      <path d={path(ma20)} className="mb-ma20" />
      <path d={path(closes)} className="mb-close" />
      <circle cx={W} cy={y(last)} r="4" className="mb-last" />
    </svg>
    <figcaption>
      <span><i className="mb-key mb-key--close" />종가</span><span><i className="mb-key mb-key--ma20" />20일선 {stats?.ma20 != null ? Math.round(stats.ma20).toLocaleString() : ""}</span>
      <span><i className="mb-key mb-key--ma60" />60일선 {stats?.ma60 != null ? Math.round(stats.ma60).toLocaleString() : ""}</span>
      <span className="mb-chart-range">{dot(rows[0].date).slice(2)} ~ {dot(rows[rows.length - 1].date).slice(2)}</span>
    </figcaption>
  </figure>;
}

function Range52({ low, high, now }: { low: number; high: number; now: number }) {
  const at = Math.max(0, Math.min(100, ((now - low) / (high - low || 1)) * 100));
  return <div className="mb-range"><span>52주 최저 <b>{Math.round(low).toLocaleString()}</b></span>
    <i><em style={{ left: `${at}%` }} /></i><span>최고 <b>{Math.round(high).toLocaleString()}</b></span>
    <small>현재 위치 {at.toFixed(0)}%</small></div>;
}

function Flows({ investor }: { investor: Brief["investor"] }) {
  const rows = [["개인", investor.individual_amount], ["외국인", investor.foreign_amount], ["기관", investor.institution_amount]] as const;
  const max = Math.max(1, ...rows.map(([, v]) => Math.abs(v ?? 0)));
  return <ul className="mb-flows">{rows.map(([k, v]) => <li key={k}>
    <span>{k}</span>
    <i className="mb-flow-track"><i className="mb-flow-mid" /><i className={`mb-flow-bar is-${tone(v)}`} style={(v ?? 0) >= 0 ? { left: "50%", width: `${(Math.abs(v ?? 0) / max) * 50}%` } : { right: "50%", width: `${(Math.abs(v ?? 0) / max) * 50}%` }} /></i>
    <b className={`is-${tone(v)}`}>{eok(v)}</b>
  </li>)}</ul>;
}

function SectorHeat({ sectors, views }: { sectors: Brief["sectors"]; views: Story["sectors"] }) {
  const max = Math.max(0.5, ...sectors.map(s => Math.abs(s.change_pct || 0)));
  const viewOf = (name: string) => views.find(v => v.name.replace(/\s/g, "").includes(name.split("/")[0]) || name.includes(v.name.split("/")[0]))?.view;
  return <ol className="mb-sectors">{sectors.slice(0, 10).map(s => {
    const v = s.change_pct || 0, view = viewOf(s.name);
    return <li key={s.name} title={view}>
      <span>{s.name}<small>{s.count}종목</small></span>
      <i className="mb-flow-track"><i className="mb-flow-mid" /><i className={`mb-flow-bar is-${tone(v)}`} style={v >= 0 ? { left: "50%", width: `${(Math.abs(v) / max) * 50}%` } : { right: "50%", width: `${(Math.abs(v) / max) * 50}%` }} /></i>
      <b className={`is-${tone(v)}`}>{pct(v)}</b>
      {view && <p>{view}</p>}
    </li>;
  })}</ol>;
}

function Section({ id, kicker, title, children, aside }: { id?: string; kicker: string; title: string; children: ReactNode; aside?: ReactNode }) {
  return <section className="mb-section" id={id}><header><small>{kicker}</small><h2>{title}</h2>{aside}</header>{children}</section>;
}

export default function MarketBriefPage({ initialDate = "", initialMarket = "KOSPI" }: { initialDate?: string; initialMarket?: string }) {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => (lang === "en" ? en : ko);
  const market = ALIAS[(initialMarket || "KOSPI").toUpperCase()] ?? ((initialMarket || "KOSPI").toUpperCase());
  const tab = TABS.find(t => t.id === market) ?? TABS[0];
  const isStock = tab.id !== "KOSPI" && tab.id !== "KOSDAQ";
  const [data, setData] = useState<Brief | null>(null);
  const [prev, setPrev] = useState<Brief | null>(null);
  const [landing, setLanding] = useState<Landing | null>(null);
  const [movers, setMovers] = useState<Movers | null>(null);
  const [history, setHistory] = useState<{ date: string; market: string }[]>([]);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const title = data?.name || L(tab.ko, tab.en);
  const story = data?.story;
  useDocumentTitle(data ? `${story?.headline ? `${story.headline} — ` : ""}${data.date} ${title} 장 마감 브리핑 | K-Stock Hub` : "오늘 브리핑 | K-Stock Hub");

  useEffect(() => {
    fetch("/api/market-brief?limit=500").then(r => r.json()).then(r => setHistory(r.items || [])).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError("");
    const seed = document.getElementById("initial-market-brief")?.textContent;
    if (initialDate && seed) {
      try {
        const parsed = JSON.parse(seed) as { day: string; market: string; report: Brief };
        if (parsed.day === initialDate && parsed.market === tab.id) { setData(parsed.report); return; }
      } catch { /* fall back to the API */ }
    }
    fetch(initialDate ? `/api/market-brief/${initialDate}/${tab.slug}` : `/api/market-brief/latest/${tab.slug}`)
      .then(r => { if (!r.ok) throw Error(); return r.json(); })
      .then((b: Brief) => !cancelled && setData(b))
      .catch(() => !cancelled && setError(L("브리핑을 불러오지 못했습니다.", "Could not load this briefing.")));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDate, tab.slug]);

  // The index's six-month line and position (market subjects only).
  useEffect(() => {
    setLanding(null);
    if (isStock) return;
    let cancelled = false;
    fetch(`/api/market/index-landing/${tab.slug}`).then(r => (r.ok ? r.json() : null)).then(v => !cancelled && setLanding(v)).catch(() => {});
    return () => { cancelled = true; };
  }, [isStock, tab.slug]);

  // That session's 16:00 "급등·급락 이유" edition.
  useEffect(() => {
    setMovers(null);
    if (!data?.date) return;
    let cancelled = false;
    fetch(`/api/movers/${data.date}/1600`).then(r => (r.ok ? r.json() : null)).then(v => !cancelled && setMovers(v)).catch(() => {});
    return () => { cancelled = true; };
  }, [data?.date]);

  const dates = useMemo(() => [...new Set(history.filter(x => x.market === tab.id).map(x => x.date))], [history, tab.id]);
  const current = data?.date || initialDate;
  const i = dates.indexOf(current);
  const newer = i > 0 ? dates[i - 1] : "";
  const older = i >= 0 ? dates[i + 1] || "" : "";

  useEffect(() => {
    setPrev(null);
    if (!older) return;
    let cancelled = false;
    fetch(`/api/market-brief/${older}/${tab.slug}`).then(r => (r.ok ? r.json() : null)).then(b => !cancelled && setPrev(b)).catch(() => {});
    return () => { cancelled = true; };
  }, [older, tab.slug]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      if (e.key === "ArrowLeft" && older) navigate(`/market-brief/${older}/${tab.slug}`);
      if (e.key === "ArrowRight" && newer) navigate(`/market-brief/${newer}/${tab.slug}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [older, newer, tab.slug]);

  const go = (slug: string) => navigate(current ? `/market-brief/${current}/${slug}` : `/market-brief/latest/${slug}`);
  const share = async () => {
    const u = new URL(window.location.href);
    if (data?.date) u.pathname = `/market-brief/${data.date}/${tab.slug}`;
    u.search = new URLSearchParams({ utm_source: "native_share", utm_medium: "share", utm_campaign: `market_brief_${data?.date || "latest"}` }).toString();
    try {
      if (navigator.share) await navigator.share({ title: `${data?.date} ${title} 장 마감 브리핑`, text: story?.dek || data?.summary, url: u.toString() });
      else { await navigator.clipboard.writeText(u.toString()); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    } catch { /* closed */ }
  };

  const chg = data?.index.change_pct ?? 0;
  const mood = chg >= 2 ? "매수 심리 우세" : chg > 0.3 ? "상승 흐름" : chg <= -2 ? "위험 회피" : chg < -0.3 ? "하락 조정" : "방향 탐색";
  const marketLabel = tab.id === "KOSPI" ? "코스피" : tab.id === "KOSDAQ" ? "코스닥" : "";
  const moverRows = useMemo(() => {
    const all = movers?.stocks || [];
    const mine = isStock ? all.filter(s => s.code === tab.code) : all.filter(s => !marketLabel || s.market === marketLabel);
    // The story's picks first (with the brief's figures), then the 16:00 edition's names for this market.
    const known = new Map<string, MoverStock>();
    for (const x of [...(data?.active || []), ...(data?.top_up || []), ...(data?.top_down || [])]) known.set(x.code, { code: x.code, name: x.name, close: x.close, change_pct: x.change_pct });
    for (const x of all) known.set(x.code, x);
    const picked: MoverStock[] = (story?.movers || []).filter(m => known.has(m.code)).map(m => ({ ...known.get(m.code)!, reason: m.reason }));
    const seen = new Set(picked.map(x => x.code));
    return [...picked, ...mine.filter(s => !seen.has(s.code))].slice(0, 8);
  }, [movers, isStock, tab, marketLabel, story, data]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const storyPending = !isStock && !story && data?.date === today;
  const stats = landing?.stats || {};
  const top3 = data ? (data.active || []).slice(0, 3).reduce((a, x) => a + x.close * (x.volume || 0), 0) / Math.max(1, data.turnover_estimate) * 100 : 0;
  const compare = data && prev ? [
    { k: "종가", now: data.index.close.toLocaleString(), was: prev.index.close.toLocaleString(), d: data.index.close - prev.index.close, f: (v: number) => signed(v) },
    ...(!isStock ? [{ k: "상승 비중", now: `${data.breadth.advance_ratio.toFixed(1)}%`, was: `${prev.breadth.advance_ratio.toFixed(1)}%`, d: data.breadth.advance_ratio - prev.breadth.advance_ratio, f: (v: number) => `${signed(v, 1)}%p` }] : []),
    ...(data.investor.foreign_amount != null && prev.investor.foreign_amount != null ? [{ k: "외국인", now: eok(data.investor.foreign_amount), was: eok(prev.investor.foreign_amount), d: data.investor.foreign_amount - prev.investor.foreign_amount, f: eok }] : []),
    { k: "거래대금", now: jo(data.turnover_estimate), was: jo(prev.turnover_estimate), d: data.turnover_estimate - prev.turnover_estimate, f: (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${jo(Math.abs(v))}` },
  ] : [];

  return <main className="mb-page" lang={lang}>
    <nav className="mb-subjects" aria-label={L("브리핑 대상", "Subject")}>
      {TABS.map(t => <button key={t.slug} type="button" aria-pressed={t.slug === tab.slug} onClick={() => go(t.slug)}>{L(t.ko, t.en)}</button>)}
      <label className="mb-date"><span>{L("거래일", "Session")}</span>
        <select value={initialDate} onChange={e => navigate(e.target.value ? `/market-brief/${e.target.value}/${tab.slug}` : `/market-brief/latest/${tab.slug}`)}>
          <option value="">{L("최신", "Latest")}</option>
          {dates.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
      <span className="mb-tools">
        <button type="button" onClick={share}>{copied ? L("링크 복사됨", "Link copied") : L("공유", "Share")}</button>
        <button type="button" onClick={() => window.print()}>{L("인쇄", "Print")}</button>
      </span>
    </nav>

    {error && <NeoEmptyState title={error} error />}
    {!data && !error && <div className="mb-loading"><NeoSkeleton rows={6} /></div>}

    {data && <article className="mb-sheet">
      <header className={`mb-hero is-${tone(chg)}`}>
        <div className="mb-hero-copy">
          <p className="mb-kicker"><i />CLOSING BRIEF<span>{dot(data.date)}</span>{data.code && <span>{data.code}</span>}<span>{hhmm(story?.generated_at || data.created_at)} {L("작성", "filed")}</span></p>
          <h1>{story?.headline || <>{dot(data.date).slice(5)} {title} <em className={`is-${tone(chg)}`}>{pct(chg)}</em> {L("마감", "close")}</>}</h1>
          <p className="mb-dek">{story?.dek || data.summary}</p>
          {story && <p className="mb-byline">{L("AI 마감 기사 · 공개 보도와 시세·수급 데이터를 교차 확인해 작성", "AI closing story, cross-checked with public reports and market data")}</p>}
        </div>
        <div className="mb-quote">
          <small>{title}</small>
          <b>{data.index.close.toLocaleString(undefined, { maximumFractionDigits: 2 })}{isStock && <span>원</span>}</b>
          <em className={`is-${tone(chg)}`}>{data.index.change > 0 ? "▲" : data.index.change < 0 ? "▼" : "■"} {Math.abs(data.index.change).toLocaleString(undefined, { maximumFractionDigits: 2 })} ({pct(chg)})</em>
          <span className={`mb-mood is-${tone(chg)}`}>{mood}</span>
          {(story?.tomorrow?.length || data.checkpoints?.length) ? <Section kicker="NEXT SESSION" title={L("다음 거래일 일정과 체크포인트", "Next session")}>
            {story?.tomorrow?.length ? <ol className="mb-calendar">{story.tomorrow.map((t, n) => <li key={n}><time>{t.when}</time><b>{t.event}</b><p>{t.why}</p></li>)}</ol>
              : <ol className="mb-checks">{(data.checkpoints || []).map((c, n) => <li key={n}>{c}</li>)}</ol>}
          </Section> : null}

          {story?.watch?.length ? <Section kicker="WATCH" title={L("관전 포인트", "What to watch")}>
            <ul className="mb-watch">{story.watch.map((w, n) => <li key={n}><b>{w.signal}</b><p>{w.read}</p></li>)}</ul>
          </Section> : null}

          {!isStock && landing?.chart && <Spark values={landing.chart.slice(-20).map(r => r.close)} />}
        </div>
      </header>

      <section className="mb-kpis" aria-label={L("핵심 수치", "Key figures")}>
        {!isStock ? <div className="mb-kpi">
          <span>{L("상승 종목 비중", "Advancers")}</span><b>{data.breadth.advance_ratio.toFixed(1)}<small>%</small></b>
          <div className="mb-adbar" role="img" aria-label={`상승 ${data.breadth.advance} 보합 ${data.breadth.flat} 하락 ${data.breadth.decline}`}>
            <i className="is-up" style={{ flexGrow: data.breadth.advance }} /><i className="is-flat" style={{ flexGrow: Math.max(1, data.breadth.flat) }} /><i className="is-down" style={{ flexGrow: data.breadth.decline }} />
          </div>
          <em>▲{data.breadth.advance} · ■{data.breadth.flat} · ▼{data.breadth.decline}</em>
        </div> : <div className="mb-kpi"><span>{L("외국인 지분율", "Foreign holding")}</span><b>{data.index.foreign_ratio != null ? data.index.foreign_ratio.toFixed(1) : "—"}<small>%</small></b><em>PER {data.index.per ? data.index.per.toFixed(1) : "—"} · ROE {data.index.roe ? `${data.index.roe.toFixed(1)}%` : "—"}</em></div>}
        <div className="mb-kpi"><span>{isStock ? L("거래대금", "Turnover") : L("추정 거래대금", "Est. turnover")}</span><b>{jo(data.turnover_estimate)}</b>
          <em>{!isStock ? `${L("상위 3종목 집중도", "Top-3 share")} ${top3.toFixed(0)}%` : L("거래량 × 종가", "volume × close")}{prev && ` · ${L("전일", "prev")} ${jo(prev.turnover_estimate)}`}</em></div>
        <div className="mb-kpi mb-kpi--flows"><span>{L("투자자별 순매수", "Net buying by investor")}</span><Flows investor={data.investor} /></div>
        {!isStock && stats.return_1m != null && <div className="mb-kpi mb-kpi--returns"><span>{L("기간 수익률", "Returns")}</span>
          <ul className="mb-returns">{([["1주", stats.return_1w], ["1개월", stats.return_1m], ["3개월", stats.return_3m], ["연초 대비", stats.return_ytd]] as const).map(([k, v]) => <li key={k}><span>{k}</span><b className={`is-${tone(v)}`}>{pct(v ?? null, 1)}</b></li>)}</ul></div>}
      </section>

      <div className="mb-grid">
        <div className="mb-main">
          <Section id="story" kicker="WHY IT MOVED" title={story ? L("오늘 장, 왜 이렇게 움직였나", "Why the market moved") : L("장 마감 분석", "Closing analysis")}>
            {storyPending && <p className="mb-pending">{L("AI 마감 기사는 장 마감 뒤 16:20부터 작성돼 이 자리에 올라옵니다. 지금은 데이터 분석을 먼저 보여 드립니다.", "The written story arrives after 16:20 KST; the data analysis is shown meanwhile.")}</p>}
            <div className="mb-body">{(story?.story || data.analysis || []).map((p, n) => <p key={n}>{p}</p>)}</div>
          </Section>

          {story && story.drivers.length > 0 && <Section kicker="DRIVERS" title={L("오늘 시장을 움직인 요인", "What drove the session")}>
            <ol className="mb-drivers">{story.drivers.map((d, n) => <li key={n} className={d.impact === "상승 요인" ? "is-up" : d.impact === "하락 요인" ? "is-down" : "is-mixed"}>
              <header><span>{String(n + 1).padStart(2, "0")}</span><em>{d.impact}</em></header>
              <h3>{d.title}</h3><p>{d.detail}</p>
              <footer>{d.sources.map(s => <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener">{s.publisher || "출처"} ↗</a>)}</footer>
            </li>)}</ol>
          </Section>}

          <InArticleAd className="mb-ad" />

          {moverRows.length > 0 && <Section kicker="MOVERS" title={isStock ? L(`${title} 오늘 움직임의 이유`, "Why it moved") : L("오늘 시장을 흔든 종목과 이유", "Stocks that moved the market")}
            aside={data.date && <Link className="mb-more" to={`/movers/${data.date}/1600`}>{L("급등·급락 이유 전체", "All movers")} →</Link>}>
            <ul className="mb-movers">{moverRows.map(s => <li key={s.code} className={`is-${tone(s.change_pct)}`}>
              <div className="mb-mover-head">
                <Link to={`/stock/${s.code}`}><b>{s.name}</b><small>{s.code}</small></Link>
                {s.theme && <span className="mb-theme">{s.theme}</span>}
                <em className={`is-${tone(s.change_pct)}`}>{s.limit ? `${s.limit} ` : ""}{pct(s.change_pct)}</em>
              </div>
              {s.line && s.line.length > 1 && <Spark values={s.line} className="mb-mover-line" />}
              {s.reason && <p>{s.reason}</p>}
            </li>)}</ul>
          </Section>}

          <Section kicker="FLOWS & SECTORS" title={isStock ? L("수급과 피어그룹", "Flows and peers") : L("수급과 업종 온도", "Flows and sector heat")}>
            {story?.flows && <p className="mb-note">{story.flows}</p>}
            <SectorHeat sectors={data.sectors || []} views={story?.sectors || []} />
          </Section>

          <div className="mb-two">
            <Section kicker="TURNOVER" title={isStock ? L("관련 종목 거래대금", "Related turnover") : L("돈이 몰린 종목", "Where the money traded")}>
              <table className="mb-table"><tbody>{(data.active || []).slice(0, 8).map(x => {
                const value = x.close * (x.volume || 0);
                return <tr key={x.code}><td><Link to={`/stock/${x.code}`}>{x.name}</Link><small>{x.sector}</small></td>
                  <td className="mb-num">{jo(value)}<i className="mb-share" style={{ width: `${Math.min(100, (value / Math.max(1, data.turnover_estimate)) * 100 * 3)}%` }} /></td>
                  <td className={`mb-num is-${tone(x.change_pct)}`}>{pct(x.change_pct)}</td></tr>;
              })}</tbody></table>
            </Section>
            <Section kicker="EXTREMES" title={L("상승·하락 극점", "Biggest moves")}>
              <table className="mb-table"><tbody>{[...(data.top_up || []).slice(0, 4), ...(data.top_down || []).slice(0, 4)].map((x, n) => <tr key={`${x.code}-${n}`}>
                <td><Link to={`/stock/${x.code}`}>{x.name}</Link><small>{x.sector}</small></td>
                <td className="mb-num">{x.close.toLocaleString()}</td>
                <td className={`mb-num is-${tone(x.change_pct)}`}>{pct(x.change_pct)}</td></tr>)}</tbody></table>
            </Section>
          </div>

          {(data.headlines || []).length > 0 && <Section kicker="NEWS RADAR" title={isStock ? L(`${title} 마감 뉴스`, "Closing news") : L("마감 뉴스 레이더", "Closing news")}>
            <ol className="mb-news">{data.headlines.map((x, n) => <li key={n}><a href={x.url || "#"} target="_blank" rel="noreferrer noopener"><small>{x.press || x.stock}</small><b>{x.title}</b><span>↗</span></a></li>)}</ol>
          </Section>}
        </div>

        <aside className="mb-side">
          {(story?.tomorrow?.length || data.checkpoints?.length) ? <Section kicker="NEXT SESSION" title={L("다음 거래일 일정과 체크포인트", "Next session")}>
            {story?.tomorrow?.length ? <ol className="mb-calendar">{story.tomorrow.map((t, n) => <li key={n}><time>{t.when}</time><b>{t.event}</b><p>{t.why}</p></li>)}</ol>
              : <ol className="mb-checks">{(data.checkpoints || []).map((c, n) => <li key={n}>{c}</li>)}</ol>}
          </Section> : null}

          {story?.watch?.length ? <Section kicker="WATCH" title={L("관전 포인트", "What to watch")}>
            <ul className="mb-watch">{story.watch.map((w, n) => <li key={n}><b>{w.signal}</b><p>{w.read}</p></li>)}</ul>
          </Section> : null}

          {!isStock && landing?.chart && <Section kicker="POSITION" title={L("지수의 현재 위치", "Where the index stands")}>
            <IndexChart chart={landing.chart} stats={stats} />
            {stats.high_52w != null && stats.low_52w != null && <Range52 low={stats.low_52w} high={stats.high_52w} now={data.index.close} />}
            {story?.technical && <p className="mb-note">{story.technical}</p>}
          </Section>}

          {compare.length > 0 && prev && <Section kicker="VS PREVIOUS" title={L("전 거래일과 비교", "Against the previous session")}>
            <table className="mb-compare"><thead><tr><th /><th>{dot(prev.date).slice(5)}</th><th>{dot(data.date).slice(5)}</th><th>{L("변화", "Change")}</th></tr></thead>
              <tbody>{compare.map(r => <tr key={r.k}><th scope="row">{r.k}</th><td>{r.was}</td><td>{r.now}</td><td className={`is-${tone(r.d)}`}>{r.f(r.d)}</td></tr>)}</tbody></table>
          </Section>}

          {story?.global && <Section kicker="GLOBAL" title={L("해외·환율·금리 맥락", "Global context")}><p className="mb-note">{story.global}</p></Section>}

          <nav className="mb-links" aria-label={L("함께 보기", "Related")}>
            <Link to="/hot-issues">{L("오늘의 핫이슈", "Today's hot issues")}<span>→</span></Link>
            <Link to={data.date ? `/movers/${data.date}/1600` : "/movers"}>{L("급등·급락 이유", "Why stocks moved")}<span>→</span></Link>
            {isStock && data.code ? <Link to={`/stock/${data.code}`}>{data.name} {L("종목 분석", "stock page")}<span>→</span></Link>
              : <Link to={tab.id === "KOSPI" ? "/map" : "/kosdaq-map"}>{marketLabel} {L("시가총액 맵", "market map")}<span>→</span></Link>}
            <Link to={tab.id === "KOSDAQ" ? "/kosdaq-100" : "/kospi-100"}>{tab.id === "KOSDAQ" ? "코스닥" : "코스피"} TOP 100<span>→</span></Link>
            <Link to="/ai-prediction">{L("내일 AI 예측", "AI forecast")}<span>→</span></Link>
          </nav>
        </aside>
      </div>

      {story?.sources?.length ? <section className="mb-sources"><h2>{L("참고한 보도", "Sources")}</h2>
        <ol>{story.sources.map(s => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer noopener"><small>{s.publisher}</small>{s.title}</a></li>)}</ol></section> : null}

      {dates.length > 0 && <nav className="mb-archive" aria-label={L("지난 브리핑", "Archive")}>
        <span>{L("지난 브리핑", "Archive")}</span>
        {dates.slice(0, 14).map(d => <Link key={d} to={`/market-brief/${d}/${tab.slug}`} aria-current={d === current ? "page" : undefined}>{dot(d).slice(5)}</Link>)}
        <small>← → {L("키로 이동", "keys")}</small>
      </nav>}
      <nav className="mb-pager" aria-label={L("브리핑 날짜 이동", "Move between briefs")}>
        {older ? <Link to={`/market-brief/${older}/${tab.slug}`}>← {older} {L("이전", "earlier")}</Link> : <span />}
        {newer ? <Link to={`/market-brief/${newer}/${tab.slug}`}>{newer} {L("다음", "later")} →</Link> : <span />}
      </nav>
      <footer className="mb-foot">
        <p><b>{L("작성 방법", "Method")}</b> {story ? L("지수·종목 시세, 투자자별 순매수, 업종 시총가중 등락률과 16시 급등·급락 이유를 바탕으로, AI가 당일 국내외 보도를 교차 확인해 기사를 작성했습니다. 숫자는 사이트 집계값만 사용합니다.", "Written by AI from the site's figures and the day's public reports.")
          : L("공개 시세, 종목별 거래량, 시가총액 가중 업종 수익률, 투자자별 순매수와 당일 관련 기사를 자동으로 교차 집계했습니다.", "Public quotes, volumes, cap-weighted sector returns, investor flows and related news, cross-tabulated automatically.")}</p>
        <p>{data.disclaimer}</p>
      </footer>
    </article>}

    {!initialDate && history.length > 0 && <section className="mb-recent" aria-label={L("거래일별 마감 브리핑", "Briefings by date")}>
      <h2>{L("거래일별 코스피·코스닥 마감 브리핑", "KOSPI and KOSDAQ closing briefings")}</h2>
      <nav>{history.filter(r => r.market === "KOSPI" || r.market === "KOSDAQ").slice(0, 16).map(r => <Link key={`${r.date}-${r.market}`} to={`/market-brief/${r.date}/${r.market.toLowerCase()}`}>{r.date} {r.market === "KOSPI" ? "코스피" : "코스닥"}</Link>)}</nav>
    </section>}
  </main>;
}
