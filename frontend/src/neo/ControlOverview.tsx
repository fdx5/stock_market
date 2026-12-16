import { changeToRgb, rgbToCss, textColorForRgb, US_FULL_SATURATION_PCT } from "../treemap";
import { useTone } from "./settings";
import { useEffect, useMemo, useState, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { api, type MarketMapItem, type MoversEdition, type HotIssueEdition } from "../api/client";
import { Link } from "../router";
import StockLogo from "../components/StockLogo";
import { useLanguage } from "../i18n/LanguageContext";
import { useMarketTicker } from "../useMarketTicker";
import KospiNightBadge from "./KospiNightBadge";
import NasdaqFuturesBadges from "./NasdaqFuturesBadges";
import TreasuryHeaderBadge from "./TreasuryHeaderBadge";
import { useMarketIndices } from "../useMarketIndices";
import { isUsAtlas, type AtlasMarket, type AtlasMapSnapshot } from "./useAtlasMiniMaps";
import { marketScanner } from "./marketScannerModel";
import { hasReturn, quotePct, tradingValue } from "./marketQuote";
import { atlasMiniMap } from "./atlasMiniMapModel";
import { startVisibilityAwareInterval } from "../pollVisibility";
import "./controlOverview.css";

type Quote = { price?: number; change?: number; at?: string | number | null };
export interface OverviewProps {
  market: AtlasMarket;
  shown: AtlasMarket[];
  changeMarket: (m: AtlasMarket) => void;
  quotes: Record<AtlasMarket, Quote>;
  series: Record<AtlasMarket, number[]>;
  snapshot: AtlasMapSnapshot;
  edit: ReactNode;
}
const names = { kospi: "코스피", kosdaq: "코스닥", nasdaq: "나스닥", dow: "다우" };
const maps = { kospi: "/map", kosdaq: "/kosdaq-map", nasdaq: "/nasdaq-map", dow: "/dow-map" };
const detail = (code: string) => "/stock/" + encodeURIComponent(code);
const tone = (v?: number | null) => (!v ? "flat" : v > 0 ? "rise" : "fall");
const num = (v?: number) =>
  v != null && Number.isFinite(v)
    ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
function stamp(t?: number | string | null) {
  if (!t) return "—";
  const d = new Date(typeof t === "number" ? t * 1000 : t);
  if (!Number.isFinite(+d)) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(d)
    .replace(",", "");
}
function Line({ series }: { series: number[] }) {
  const id = useId().replace(/:/g, "");
  const data = series.filter((n) => n > 0 && Number.isFinite(n));
  if (data.length < 2) return null;
  const min = Math.min(...data),
    span = Math.max(...data) - min;
  const pts = data.map((v, i) => [(i * 104) / (data.length - 1) + 2, span ? 32 - (26 * (v - min)) / span : 19]);
  const d = "M" + pts.map((p) => p.join(",")).join(" L");
  return (
    <svg viewBox="0 0 110 40" className="cb-spark" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".37" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + " L106 40 L2 40Z"} fill={"url(#" + id + ")"} />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="106" cy={pts[pts.length - 1][1]} r="2.5" fill="currentColor" />
    </svg>
  );
}
function Meter({ score, ko }: { score: number | null; ko: boolean }) {
  return (
    <div
      className="cb-meter"
      title={ko ? "등락 확인 종목 중 상승 종목의 비율입니다." : "Advancers as a share of stocks with known returns."}
    >
      <svg viewBox="0 0 150 90" aria-hidden="true">
        {Array.from({ length: 41 }, (_, i) => (
          <path
            key={i}
            d="M75 6V18"
            strokeWidth="3.5"
            stroke={score != null && i < Math.round(score * 0.41) ? "currentColor" : "var(--cb-track)"}
            transform={"rotate(" + (-100 + i * 5) + " 75 74)"}
          />
        ))}
        {score !== null && (
          <path d="M71 1H79L75 6Z" fill="currentColor" transform={"rotate(" + (-100 + score * 2) + " 75 74)"} />
        )}
      </svg>
      <div>
        <strong>
          {score ?? "—"}
          <small>%</small>
        </strong>
        <span>{ko ? "상승 종목 비율" : "Advancers"}</span>
      </div>
    </div>
  );
}
function Heat({ market, stocks, ko }: { market: AtlasMarket; stocks: MarketMapItem[]; ko: boolean }) {
  const tileMode = useTone() === "light" ? "light" : "dark";
  const saturation = isUsAtlas(market) ? US_FULL_SATURATION_PCT : 5;
  const pole = (v: number) => rgbToCss(changeToRgb(v, tileMode, "us"));
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState([640, 246]);
  const [hover, setHover] = useState<string>();
  const [mode, setMode] = useState<"weight" | "trade">("weight");
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize([width, height]);
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const us = isUsAtlas(market);
  const canTrade = stocks.some((item) => tradingValue(item).value > 0);
  const trade = mode === "trade" && canTrade;
  const map = useMemo(
    () => atlasMiniMap(trade ? stocks.map((s) => ({ ...s, marcap: tradingValue(s).value })) : stocks, size[0], size[1]),
    [trade, size, stocks],
  );
  const current = stocks.find((s) => s.code === hover);
  return (
    <section className="cb-box cb-map">
      <header>
        <h3>
          <i className="cb-diamond" />
          {ko ? names[market] : market.toUpperCase()} {ko ? "히트맵" : "heatmap"}
        </h3>
        <div className="cb-tabs">
          <button aria-pressed={!trade} onClick={() => setMode("weight")}>
            {us ? (ko ? "비중" : "Weight") : ko ? "시총" : "Cap"}
          </button>
          {canTrade && (
            <button aria-pressed={trade} onClick={() => setMode("trade")}>
              {ko ? "거래대금" : "Turnover"}
            </button>
          )}
        </div>
        <Link to={maps[market]}>{ko ? "전체 맵" : "Full map"} ↗</Link>
      </header>
      <div ref={ref} className="cb-tiles" onMouseLeave={() => setHover(undefined)}>
        {map.tiles.map(({ x, y, w, h, item }) => {
          const value = hasReturn(item) ? item.change_pct : null;
          const caption = us ? item.code : item.name;
          const label = caption + " " + quotePct(value);
          const lg = w > 119 && h > 80,
            mid = w > 68 && h > 43;
          const rgb = us ? changeToRgb(value ?? 0, tileMode, "us") : null;
          const shade = value ? Math.min(85, 28 + Math.abs(value) * 10) : 10;
          return (
            <a
              key={item.code}
              href={detail(item.code)}
              title={label}
              aria-label={label}
              className={"cb-tile " + tone(value)}
              style={
                {
                  left: x,
                  top: y,
                  width: Math.max(0, w - 2),
                  height: Math.max(0, h - 2),
                  "--shade": shade + "%",
                  ...(rgb
                    ? { background: rgbToCss(rgb), color: textColorForRgb(rgb, tileMode), textShadow: "none" }
                    : {}),
                } as CSSProperties
              }
              onMouseEnter={() => setHover(item.code)}
              onFocus={() => setHover(item.code)}
              onBlur={() => setHover(undefined)}
            >
              {lg && h > 111 && <StockLogo code={item.code} name={item.name} className="cb-mark" />}
              {w > 39 && h > 19 && <b style={{ fontSize: lg ? 17 : mid ? 13 : 10 }}>{caption}</b>}
              {mid && <strong style={{ fontSize: lg ? 18 : 12 }}>{quotePct(value)}</strong>}
            </a>
          );
        })}
        {!map.count && <div className="cb-wait">{ko ? "표시할 시세를 확인 중입니다" : "Waiting for quotes"}</div>}
      </div>
      <footer>
        {current ? (
          <strong>
            {us ? current.code : current.name} · {us ? "$" : ""}
            {num(current.close)} · {hasReturn(current) ? quotePct(current.change_pct) : "—"}
          </strong>
        ) : (
          <span>
            {map.count}
            {ko ? "종목 · 전일 대비" : " stocks · daily change"}
            {trade && stocks.some((s) => tradingValue(s).estimated) && (ko ? " · 추정치 포함" : " · estimates")}
          </span>
        )}
        <span>
          −{saturation}%{" "}
          <i
            style={
              us
                ? { background: `linear-gradient(90deg,${pole(-saturation)},${pole(0)},${pole(saturation)})` }
                : undefined
            }
          />{" "}
          +{saturation}%
        </span>
      </footer>
    </section>
  );
}
type Row = ReturnType<typeof marketScanner>;
function Ranks({
  stocks,
  sectors,
  ko,
  us,
  edition,
}: {
  stocks: MarketMapItem[];
  sectors: Row["sectors"];
  ko: boolean;
  us: boolean;
  edition?: MoversEdition;
}) {
  const weighted = us && stocks.length > 0 && !stocks.some((s) => tradingValue(s).value > 0);
  const metric = (s: MarketMapItem) => (weighted ? s.marcap : tradingValue(s).value);
  const rows = stocks.filter((s) => metric(s) > 0).sort((a, b) => metric(b) - metric(a));
  const sum = rows.reduce((n, s) => n + metric(s), 0);
  const byVolume = stocks.filter((s) => s.volume && s.volume > 0).sort((a, b) => b.volume! - a.volume!);
  const [selected, setTab] = useState<number>();
  const tab = selected === 3 && !byVolume.length ? 0 : (selected ?? (rows.length ? 0 : 1));
  const labels = [
    weighted ? (ko ? "비중" : "Weight") : ko ? "거래대금" : "Turnover",
    ko ? "강세 업종" : "Sectors",
    ko ? "급등 이유" : "Movers",
  ];
  if (byVolume.length) labels.push(ko ? "거래량" : "Volume");
  const sectorsByChange = sectors.filter((s) => s.change != null).sort((a, b) => b.change! - a.change!);
  const movers = edition?.stocks.filter((s) => s.direction === "up") ?? [];
  const money = (n: number) =>
    us
      ? "$" + Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n)
      : n >= 1e12
        ? (n / 1e12).toFixed(2) + (ko ? "조" : "T")
        : (n / 1e8).toLocaleString("en", { maximumFractionDigits: 0 }) + (ko ? "억" : "×100M");
  return (
    <section className="cb-box cb-ranks">
      <header>
        <div className="cb-tabs">
          {labels.map((n, i) => (
            <button key={n} aria-pressed={i === tab} onClick={() => setTab(i)}>
              {n}
            </button>
          ))}
        </div>
      </header>
      <div className="cb-list">
        {tab === 0 &&
          rows.slice(0, 5).map((s, i) => (
            <Link key={s.code} to={detail(s.code)}>
              <small>{i + 1}</small>
              <StockLogo className="cb-logo" name={s.name} code={s.code} />
              <span>{us ? s.code : s.name}</span>
              <b>
                {tradingValue(s).estimated ? "≈" : ""}
                {weighted ? ((metric(s) / sum) * 100).toFixed(1) + "%" : money(metric(s))}
              </b>
              <strong className={tone(hasReturn(s) ? s.change_pct : null)}>
                {hasReturn(s) ? quotePct(s.change_pct) : "—"}
              </strong>
              <i style={{ width: (metric(s) / metric(rows[0])) * 100 + "%" }} />
            </Link>
          ))}
        {tab === 1 &&
          sectorsByChange.slice(0, 5).map((s, i) => (
            <details key={s.name}>
              <summary>
                <small>{i + 1}</small>
                <span>{s.name}</span>
                <b>
                  {s.count}
                  {ko ? "종목" : " stocks"}
                </b>
                <strong className={tone(s.change)}>{quotePct(s.change)}</strong>
              </summary>
              {stocks
                .filter((row) => (row.sector || "—") === s.name)
                .map((row) => (
                  <Link key={row.code} to={detail(row.code)}>
                    {us ? row.code : row.name} ↗
                  </Link>
                ))}
            </details>
          ))}
        {tab === 2 &&
          movers.slice(0, 5).map((s) => (
            <Link
              className="cb-reason"
              key={s.code}
              to={(us ? "/movers/us" : "/movers") + "#m-" + s.code}
              title={s.reason}
            >
              <span>{us ? s.code : s.name}</span>
              <b>{s.reason || s.theme}</b>
              <strong className="rise">{quotePct(s.change_pct)}</strong>
            </Link>
          ))}
        {tab === 3 &&
          byVolume.slice(0, 5).map((s, i) => (
            <Link key={s.code} to={detail(s.code)}>
              <small>{i + 1}</small>
              <span>{us ? s.code : s.name}</span>
              <b>{s.volume!.toLocaleString("en-US")}</b>
              <strong className={tone(hasReturn(s) ? s.change_pct : null)}>
                {hasReturn(s) ? quotePct(s.change_pct) : "—"}
              </strong>
            </Link>
          ))}
        {![rows, sectorsByChange, movers, byVolume][tab].length && (
          <div className="cb-wait">{ko ? "제공된 순위가 없습니다" : "No ranking available"}</div>
        )}
      </div>
      <footer>
        {tab === 3 ? (
          ko ? (
            "주요 종목 거래량 · 단위 주"
          ) : (
            "Volume · shares"
          )
        ) : tab === 2 ? (
          <>
            {us ? (ko ? "미국" : "US") : ko ? "국내" : "KR"} · {edition?.slot_label || stamp(edition?.generated_at)}{" "}
            <Link to={us ? "/movers/us" : "/movers"}>{ko ? "전체 보기" : "More"} ↗</Link>
          </>
        ) : tab === 1 ? (
          ko ? (
            "표본 내 시총·지수 비중 가중 평균 · 눌러서 종목 보기"
          ) : (
            "Weighted average · expand for stocks"
          )
        ) : weighted ? (
          ko ? (
            "표본 내 비중 · 거래대금 미제공"
          ) : (
            "Sample weight · no turnover feed"
          )
        ) : ko ? (
          "주요 종목 기준 · ≈ 종가 × 거래량 추정"
        ) : (
          "Sample only · ≈ close × volume"
        )}
      </footer>
    </section>
  );
}
const requests = new Map<boolean, Promise<MoversEdition | undefined>>();
function getMovers(us: boolean) {
  const pending = requests.get(us);
  if (pending) return pending;
  const next = api.movers(us ? "us" : "kr").catch(() => undefined);
  requests.set(us, next);
  void next.then(() =>
    window.setTimeout(() => {
      if (requests.get(us) === next) requests.delete(us);
    }, 5000),
  );
  return next;
}
function useEditions(us: boolean, showIssues = false) {
  const [data, setData] = useState<{ us: boolean; edition?: MoversEdition; issues?: HotIssueEdition }>({ us });
  useEffect(() => {
    let live = true,
      busy = false;
    async function get() {
      if (busy || document.hidden) return;
      busy = true;
      const [edition, issues] = await Promise.all([
        getMovers(us),
        showIssues ? api.hotIssues().catch(() => undefined) : undefined,
      ]);
      busy = false;
      if (live)
        setData((old) => ({
          us,
          edition: edition ?? (old.us === us ? old.edition : undefined),
          issues: issues ?? old.issues,
        }));
    }
    void get();
    const stop = startVisibilityAwareInterval(() => void get(), 300000);
    return () => {
      live = false;
      stop();
    };
  }, [us, showIssues]);
  return data.us === us ? data : { us };
}
function Events({ issues, ko }: { issues?: HotIssueEdition; ko: boolean }) {
  const articles =
    issues?.stories
      .map((s) => {
        const src = s.sources?.find((x) => x.published_at && /^https?:/.test(x.url));
        const raw = src?.published_at || "";
        const value = Date.parse(
          raw.replace(" EST", "-05:00").replace(" EDT", "-04:00").replace(" ", "T") +
            (/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(raw) ? "+09:00" : ""),
        );
        return { s, src, value };
      })
      .filter((row) => row.src && Number.isFinite(row.value))
      .sort((a, b) => b.value - a.value)
      .slice(0, 4) ?? [];
  return (
    <section className="cb-box cb-news">
      <header>
        <h3>{ko ? "시장 이벤트" : "Market events"}</h3>
        <Link to="/hot-issues">{ko ? "핫이슈" : "Headlines"} ↗</Link>
      </header>
      {articles.map(({ s, src, value }) => (
        <a key={s.id} href={src!.url} target="_blank" rel="noreferrer">
          <time>{src!.published_at.length === 10 ? src!.published_at.slice(5) : stamp(value / 1000)}</time>
          <span>{s.title}</span>
          <small>{src!.publisher} ↗</small>
        </a>
      ))}
      {!articles.length && <Link to="/hot-issues">{ko ? "최신 시장 이슈 확인하기" : "See market headlines"} ↗</Link>}
    </section>
  );
}
export default function ControlOverview({
  market,
  shown,
  changeMarket,
  quotes,
  snapshot,
  series,
  edit,
}: OverviewProps) {
  const { lang } = useLanguage(),
    ko = lang === "ko",
    us = isUsAtlas(market);
  const { edition } = useEditions(us);
  const fx = useMarketTicker().find((q) => q.symbol === "KRW=X");
  const L = (a: string, b: string) => (ko ? a : b);
  const indices = useMarketIndices();
  const inv = market === "kospi" ? indices.kospiInvestor : market === "kosdaq" ? indices.kosdaqInvestor : null;
  const model = useMemo(() => marketScanner(snapshot.items, "cap"), [snapshot.items]);
  const { up, down, flat, unknown, count, stocks, sectors } = model;
  const known = count - unknown,
    score = known ? Math.round((up / known) * 100) : null;
  const leading = sectors.filter((s) => s.change != null && s.count > 1).sort((a, b) => b.change! - a.change!)[0];
  const label = ko ? names[market] : market.toUpperCase();
  const q = quotes[market];
  const direction =
    q.change == null ? "" : q.change > 0 ? L("상승", "up") : q.change < 0 ? L("하락", "down") : L("보합", "flat");
  const breadth =
    up === down
      ? L("상승·하락 동수", "even breadth")
      : up > down
        ? L("상승 종목 우세", "more gainers")
        : L("하락 종목 우세", "more decliners");
  const total = stocks.reduce((v, s) => v + tradingValue(s).value, 0);
  const first = stocks.slice().sort((a, b) => tradingValue(b).value - tradingValue(a).value)[0];
  const relativeVolumes = stocks
    .filter((s) => s.average_volume && s.average_volume > 0 && Number.isFinite(s.volume))
    .sort((a, b) => b.volume! / b.average_volume! - a.volume! / a.average_volume!);
  const flow = [
    [L("개인", "Retail"), inv?.individual_amount],
    [L("외국인", "Foreign"), inv?.foreign_amount],
    [L("기관", "Funds"), inv?.institution_amount],
  ] as const;

  const [open, setOpen] = useState(false);
  const [prior] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem("cb-prior") || "{}") as Partial<Record<AtlasMarket, Quote>>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (!Object.values(quotes).some((q) => q.price)) return;
    try {
      sessionStorage.setItem("cb-prior", JSON.stringify(quotes));
    } catch {
      /* optional tab-local public quotes */
    }
  }, [quotes]);
  const previous = prior?.[market];
  const diff = q.price && previous?.price ? (q.price / previous.price - 1) * 100 : null;

  return (
    <div className="cb-overview" data-quote={us ? "us" : "kr"}>
      <section className="cb-hero cb-box">
        <div className="cb-copy">
          <div className="cb-kicker">
            <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">
              <path d="M0 7H5L8 1L12 13L15 5L18 7H22" stroke="currentColor" fill="none" strokeWidth="1.8" />
            </svg>
            {L("오늘의 시장", "MARKET BRIEF")}
            <span>{snapshot.delayed ? L("갱신 지연", "Delayed") : stamp(snapshot.generatedAt) + " KST"}</span>
          </div>
          <h2 id="sc-title">
            {label} {direction} <em className={tone(q.change)}>{quotePct(q.change)}</em>
            {known > 0 && <span>{breadth}</span>}
          </h2>
          <div className="cb-facts">
            {leading && (
              <Link to={maps[market]}>
                {L("업종 상위", "Top sector")} <b>{leading.name}</b>{" "}
                <strong className={tone(leading.change)}>{quotePct(leading.change)}</strong>
              </Link>
            )}
            {first && total > 0 && (
              <Link to={detail(first.code)}>
                {L("거래대금 1위", "Top turnover")} <b>{us ? first.code : first.name}</b> ↗
              </Link>
            )}
            {fx && (
              <Link to="/prices/usd-krw">
                {L("원/달러", "USD/KRW")} <b>{num(fx.price)}</b> ↗
              </Link>
            )}
            {diff !== null && (
              <span>
                {L("직전 조회 대비", "Since visit")} {quotePct(diff)}
              </span>
            )}
          </div>
        </div>
        <button
          className="cb-score"
          aria-label={L("시장 체력 계산 기준", "How breadth is measured")}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Meter score={score} ko={ko} />
          <div>
            <b>{L("시장 체력", "Breadth")} ⓘ</b>
            <span>
              {L("주요", "Top")} {count}
              {L("종목", " stocks")}
            </span>
            <span>
              {L("등락 확인", "Quoted")} {known}
            </span>
          </div>
        </button>
        {open && (
          <div className="cb-explain">
            {L(
              "시장 체력은 등락이 확인된 주요 종목 중 상승한 종목의 비율입니다. 보합을 포함하고 미확인은 제외합니다. 업종 상위는 표본에 2종목 이상 포함된 업종의 시가총액 또는 지수 비중 가중 등락률 기준입니다. 거래대금 미제공 시 종가와 거래량으로 추정합니다.",
              "Breadth = advancers / stocks with known returns. Sectors use weighted returns and at least two constituents. Turnover may use close × volume.",
            )}
          </div>
        )}
      </section>
      <div className="cb-indices" role="group" aria-label={L("시장 선택", "Market selection")}>
        {shown.map((key) => {
          const item = quotes[key],
            kr = key === "kospi" || key === "kosdaq",
            status = kr ? indices[key]?.market_status : null;
          const session =
            status === "OPEN"
              ? L("장중", "Open")
              : status === "CLOSE"
                ? L("장 마감", "Closed")
                : kr
                  ? L("최근", "Latest")
                  : L("美 최근", "US latest");
          return (
            <button
              key={key}
              aria-pressed={market === key}
              className={"cb-index " + tone(item.change)}
              data-quote={kr ? "kr" : "us"}
              onClick={() => changeMarket(key)}
              title={
                kr
                  ? L("최근 30거래일 종가", "Last 30 closes")
                  : L("제공 추세 · 간격 미제공", "Supplied series · interval unavailable")
              }
            >
              <div>
                <b>{key.toUpperCase()}</b>
                <small>{session}</small>
              </div>
              <strong>{num(item.price)}</strong>
              <span>{quotePct(item.change)}</span>
              <time>{stamp(item.at)}</time>
              <Line series={series[key]} />
            </button>
          );
        })}
      </div>
      <div className="cb-strip cb-box">
        {!us && (
          <div className="cb-flow">
            <small title={inv?.business_date}>
              {L("순매수", "Net buys")} <time>{inv?.business_date?.replace(/^(\d{4})(\d\d)(\d\d)$/, "$2/$3")}</time>
            </small>
            {flow.map(([key, value]) => (
              <span key={key}>
                {key}{" "}
                <b className={tone(value)}>
                  {value == null ? "—" : (value > 0 ? "+" : "") + value.toLocaleString("en-US") + L("억", "×100M")}
                </b>
              </span>
            ))}
          </div>
        )}
        <div className="cb-ratio">
          <span>
            {L("상승", "Up")} <b className="rise">{up}</b>
          </span>
          <i>
            <i className="rise" style={{ flex: up }} />
            <i style={{ flex: flat }} />
            <i className="fall" style={{ flex: down }} />
          </i>
          <span>
            {L("하락", "Down")} <b className="fall">{down}</b>
          </span>
          <span>
            {L("보합", "Flat")} {flat}
          </span>
        </div>
        <div className="cb-edit">
          <span className="cb-convention">
            {us ? L("미국", "US") : L("한국", "KR")} <b className="rise">▲ {L("상승", "Up")}</b>{" "}
            <b className="fall">▼ {L("하락", "Down")}</b>
          </span>
          {edit}
        </div>
      </div>
      <div className="cb-focus">
        <Heat market={market} stocks={stocks} ko={ko} />
        <Ranks key={market} stocks={stocks} sectors={sectors} ko={ko} us={us} edition={edition} />
      </div>
      {relativeVolumes.length > 0 && (
        <div className="cb-volume">
          <b>{L("평균 대비 거래량", "Relative volume")}</b>
          {relativeVolumes.slice(0, 4).map((s) => (
            <Link key={s.code} to={detail(s.code)}>
              {s.code} {(s.volume! / s.average_volume!).toFixed(1)}×
            </Link>
          ))}
        </div>
      )}
      <div className="cb-trend">
        <Link to={us ? "/movers/us" : "/movers"}>
          <b>{L(us ? "미국 급등락" : "국내 급등락", "Movers")}</b> ↗
        </Link>
        {edition?.stocks.slice(0, 6).map((s) => (
          <Link to={(us ? "/movers/us" : "/movers") + "#m-" + s.code} key={s.code} title={s.reason}>
            {us ? s.code : s.name} <strong className={tone(s.change_pct)}>{quotePct(s.change_pct)}</strong>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function HomeEvents({ market }: { market: AtlasMarket }) {
  const ko = useLanguage().lang === "ko",
    us = isUsAtlas(market);
  const { edition, issues } = useEditions(us, true);
  const [older, setOlder] = useState<Record<string, MoversEdition>>({});
  useEffect(() => {
    let live = true;
    if (!edition) return;
    const previous = (edition.day_slots ?? []).filter((s) => s.published && s.slot !== edition.slot).slice(-3);
    for (const slot of previous) {
      const day = slot.slot.slice(0, 10),
        time = slot.label.replace(":", "");
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^\d{4}$/.test(time)) continue;
      api
        .moversSlot(day, time, us ? "us" : "kr")
        .then((value) => {
          if (live) setOlder((o) => ({ ...o, [slot.slot]: value }));
        })
        .catch(() => {
          /* Keep the direct edition link available. */
        });
    }
    return () => {
      live = false;
    };
  }, [edition, us]);
  const base = us ? "/movers/us" : "/movers";
  return (
    <div className="cb-overview cb-bottom">
      <div className="cb-reports">
        <section className="cb-box cb-phases">
          <header>
            <h3>{ko ? (us ? "미국" : "국내") + " 시간대별 테마" : "Themes by edition"}</h3>
            <Link to={base}>{edition?.slot?.slice(5, 10)} ↗</Link>
          </header>
          {edition?.day_slots
            ?.filter((slot) => slot.published)
            .map((slot) => {
              const data = slot.slot === edition.slot ? edition : older[slot.slot];
              const titles = data?.themes
                ?.slice(0, 2)
                .map((t) => t.name)
                .join(" · ");
              return (
                <Link key={slot.slot} to={base + "/" + slot.slot.slice(0, 10) + "/" + slot.label.replace(":", "")}>
                  <time>{slot.label}</time>
                  <div>
                    <b>{slot.name}</b>
                    <span>{titles || data?.headline || (ko ? "발행본 보기" : "See edition")}</span>
                  </div>
                </Link>
              );
            })}
          {!edition?.day_slots?.some((s) => s.published) && (
            <Link to={base}>{ko ? "최신 급등락 분석" : "Latest movers"} ↗</Link>
          )}
        </section>
        <Events issues={issues} ko={ko} />
      </div>
      <div className="cb-global ng-map-quotes">
        <KospiNightBadge />
        <NasdaqFuturesBadges />
        <TreasuryHeaderBadge />
      </div>
    </div>
  );
}
