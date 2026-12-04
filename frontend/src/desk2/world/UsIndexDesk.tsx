import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { api, type IndexLanding, type MarketMapItem, type MarketTickerItem } from "../../api/client";
import { startVisibilityAwareInterval } from "../../pollVisibility";
import { Link } from "../../router";
import { SectionHead } from "../parts";
import { pct, toneOf, useL } from "../lib";
import "./usIndexDesk.css";

/* 뉴욕 3대 지수 — the Dow, the S&P 500 and the NASDAQ Composite side by side, the way
 * the news reads New York, plus the two boards behind them: the Dow's thirty names
 * and the breadth of the NASDAQ's 500 largest listings. Every figure links on to its
 * index page or map. Read-only; polls only while the tab is visible. */

const INDICES = [
  { symbol: "^DJI", ko: "다우", en: "Dow Jones", sub: "DJIA · 30", page: "/dow", map: "/dow-map", mapKo: "다우 30 맵", mapEn: "Dow 30 map" },
  { symbol: "^GSPC", ko: "S&P 500", en: "S&P 500", sub: "SPX · 500", page: "/sp500", map: "/sp500-map", mapKo: "S&P 500 맵", mapEn: "S&P 500 map" },
  { symbol: "^IXIC", ko: "나스닥", en: "NASDAQ", sub: "COMPOSITE", page: "/nasdaq", map: "/nasdaq-map", mapKo: "나스닥 맵", mapEn: "NASDAQ map" },
  { symbol: "^NDX", ko: "나스닥 100", en: "NASDAQ 100", sub: "NDX · 100", page: "/nasdaq100", map: "/nasdaq100-map", mapKo: "나스닥 100 맵", mapEn: "NASDAQ 100 map" },
] as const;
const REFRESH_MS = 30_000;
const level = (value?: number | null) => value != null && Number.isFinite(value) && value > 0
  ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";
const points = (value?: number | null) => value != null && Number.isFinite(value)
  ? `${value > 0 ? "+" : ""}${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";

function useUsBoards() {
  const [dow, setDow] = useState<MarketMapItem[]>([]);
  const [nasdaq, setNasdaq] = useState<IndexLanding | null>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const [d, n] = await Promise.allSettled([api.dowMap(30, true), api.indexLanding("nasdaq")]);
      if (!live) return;
      if (d.status === "fulfilled" && d.value.items?.length) setDow(d.value.items);
      if (n.status === "fulfilled") setNasdaq(n.value);
      setSettled(true);
    };
    void load();
    const stop = startVisibilityAwareInterval(() => { void load(); }, REFRESH_MS);
    return () => { live = false; stop(); };
  }, []);
  return { dow, nasdaq, settled };
}

/** A light inline sparkline (the index's intraday supplied points). */
function Trend({ values, tone }: { values: number[]; tone: string }) {
  const pts = values.filter(v => Number.isFinite(v) && v > 0);
  if (pts.length < 2) return <span className="us-ix-spark is-empty" aria-hidden="true" />;
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || hi * .001 || 1;
  const line = pts.map((v, i) => `${i ? "L" : "M"}${(i / (pts.length - 1) * 200).toFixed(1)},${(38 - (v - lo) / span * 34).toFixed(1)}`).join(" ");
  return <svg className={`us-ix-spark is-${tone}`} viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true">
    <path d={`${line}L200,40L0,40Z`} fill="currentColor" opacity=".12" />
    <path d={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
  </svg>;
}

/** One sentence on what the gap between the three says about the day. */
function reading(dow?: number, sp?: number, nas?: number, L?: (ko: string, en: string) => string) {
  if (!L || dow == null || nas == null || !Number.isFinite(dow) || !Number.isFinite(nas)) return null;
  const gap = nas - dow;
  const size = Math.abs(gap).toFixed(2);
  const all = [dow, sp, nas].filter((v): v is number => v != null && Number.isFinite(v));
  const same = all.every(v => v > 0) ? L("3대 지수 모두 상승", "All three up") : all.every(v => v < 0) ? L("3대 지수 모두 하락", "All three down") : L("3대 지수 혼조", "Mixed across the three");
  if (gap >= 0.5) return `${same} · ${L(`나스닥이 다우보다 ${size}%p 강해 기술·성장주 주도`, `NASDAQ ${size} pts ahead of the Dow: tech and growth lead`)}`;
  if (gap <= -0.5) return `${same} · ${L(`나스닥이 다우보다 ${size}%p 약해 기술주 부진, 우량·가치주 상대 강세`, `NASDAQ ${size} pts behind the Dow: tech lags, blue chips hold up`)}`;
  return `${same} · ${L("기술주와 우량주가 비슷한 흐름", "Tech and blue chips move together")}`;
}

export default function UsIndexDesk({ ticker, extended }: { ticker: MarketTickerItem[]; extended: boolean }) {
  const L = useL();
  const { dow, nasdaq, settled } = useUsBoards();
  const quote = (symbol: string) => ticker.find(item => item.symbol === symbol);
  const read = reading(quote("^DJI")?.change_pct, quote("^GSPC")?.change_pct, quote("^IXIC")?.change_pct, L);
  const dowRows = useMemo(() => [...dow].filter(item => item.code).sort((a, b) => b.marcap - a.marcap).slice(0, 30), [dow]);
  const dowUp = dowRows.filter(item => item.change_pct > 0).length, dowDown = dowRows.filter(item => item.change_pct < 0).length;
  const breadth = nasdaq?.breadth;
  const total = breadth ? breadth.up + breadth.down + breadth.flat : 0;
  return <section id="w-indices" className="d2-sec us-ix" aria-labelledby="w-indices-h">
    <SectionHead id="w-indices-h" no="IX" kicker={L("뉴욕 3대 지수", "New York benchmarks")}
      title={L("다우 · S&P 500 · 나스닥, 오늘의 성적", "Dow, S&P 500 and NASDAQ today")}
      note={extended ? L("정규장 밖에는 각 지수의 최근 정규장 값입니다. 선물은 위 요약을 참고하세요.", "Outside regular hours these are the last regular-session levels; see futures above.")
        : L("뉴스가 말하는 '나스닥'은 종합지수입니다. 각 지수를 누르면 상세 페이지로 이동합니다.", "The 'NASDAQ' in the news is the Composite. Tap an index for its page.")} />
    {read && <p className="us-ix-read" role="status"><i aria-hidden="true" />{read}</p>}
    <div className="us-ix-cards">{INDICES.map(index => {
      const q = quote(index.symbol), tone = toneOf(q?.change_pct);
      return <article key={index.symbol} className={`us-ix-card is-${tone}${index.symbol === "^NDX" ? " is-minor" : ""}`}>
        <Link to={index.page} className="us-ix-main" aria-label={L(`${index.ko} 지수 상세 보기`, `Open the ${index.en} page`)}>
          <span className="us-ix-name"><b>{L(index.ko, index.en)}</b><small>{index.sub}</small></span>
          <strong>{level(q?.price)}</strong>
          <span className={`us-ix-move is-${tone}`}><span>{points(q?.change)}</span><em>{pct(q?.change_pct)}</em></span>
          <Trend values={(q?.points ?? []).slice(-240)} tone={tone} />
        </Link>
        <footer><Link to={index.page}>{L("지수 상세", "Index page")} ↗</Link><Link to={index.map}>{L(index.mapKo, index.mapEn)} ↗</Link></footer>
      </article>;
    })}</div>
    <div className="us-ix-boards">
      <div className="us-ix-board">
        <header><div><span>DOW 30</span><h3>{L("다우 구성 30종목", "The Dow's 30 names")}</h3></div><p>{dowRows.length ? <><b className="is-up">↑ {dowUp}</b><b className="is-down">↓ {dowDown}</b></> : null}<Link to="/dow-map">{L("다우 30 맵", "Dow 30 map")} ↗</Link></p></header>
        {dowRows.length ? <ol className="us-ix-dow" aria-label={L("다우 30종목 등락, 지수 내 가격 비중 순", "Dow 30 moves, by price weight")}>{dowRows.map(item => {
          const strength = Math.min(1, Math.abs(item.change_pct || 0) / 3);
          return <li key={item.code}><Link to={`/stock/${encodeURIComponent(item.code)}`} className={`is-${toneOf(item.change_pct)}`} style={{ "--ix-a": (0.12 + strength * 0.55).toFixed(2) } as CSSProperties} title={`${item.name} · ${pct(item.change_pct)} · ${L("비중", "weight")} ${item.marcap.toFixed(2)}%`}>
            <b>{item.code}</b><em>{pct(item.change_pct)}</em>
          </Link></li>;
        })}</ol> : <p className="us-ix-wait">{settled ? L("다우 구성 종목 시세를 확인하고 있습니다.", "Dow quotes are unavailable.") : L("다우 30종목을 불러오는 중", "Loading the Dow 30")}</p>}
        <small className="us-ix-foot">{L("가격 가중 지수라 주가가 높은 종목일수록 영향이 큽니다 · 칸 순서는 지수 내 가격 비중순", "Price-weighted: higher-priced names move it more · ordered by price weight")}</small>
      </div>
      <div className="us-ix-board">
        <header><div><span>NASDAQ 500</span><h3>{L("나스닥 상위 500종목의 폭", "Breadth of the NASDAQ's 500 largest")}</h3></div><p><Link to="/nasdaq-map">{L("나스닥 맵", "NASDAQ map")} ↗</Link></p></header>
        {breadth && total ? <>
          <div className="us-ix-breadth"><div><b className="is-up">{L("상승", "Up")} {breadth.up}</b><b>{L("보합", "Flat")} {breadth.flat}</b><b className="is-down">{L("하락", "Down")} {breadth.down}</b></div>
            <div className="us-ix-bar" role="img" aria-label={`${breadth.up} up, ${breadth.flat} flat, ${breadth.down} down`}><i className="is-up" style={{ flex: breadth.up }} /><i className="is-flat" style={{ flex: breadth.flat }} /><i className="is-down" style={{ flex: breadth.down }} /></div>
            <small>{L(`상승 비율 ${(breadth.up / total * 100).toFixed(0)}%`, `${(breadth.up / total * 100).toFixed(0)}% advancing`)}</small></div>
          <div className="us-ix-movers">
            {([[L("많이 오른 종목", "Top gainers"), breadth.gainers], [L("많이 내린 종목", "Top losers"), breadth.losers]] as const).map(([title, rows]) => <div key={title}><h4>{title}</h4><ol>{rows.slice(0, 5).map(item => <li key={item.code}><Link to={`/stock/${encodeURIComponent(item.code)}`}><span><b>{item.code}</b><small>{item.name}</small></span><em className={`is-${toneOf(item.change_pct)}`}>{pct(item.change_pct)}</em></Link></li>)}</ol></div>)}
          </div>
        </> : <p className="us-ix-wait">{settled ? L("나스닥 종목 등락을 확인하고 있습니다.", "NASDAQ breadth is unavailable.") : L("나스닥 500종목을 불러오는 중", "Loading the NASDAQ 500")}</p>}
      </div>
    </div>
  </section>;
}
