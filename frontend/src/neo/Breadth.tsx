import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "../router";
import { useLanguage } from "../i18n/LanguageContext";
import { useMarketSnapshot } from "../useMarketSnapshot";
import type { UsMarketSnapshot } from "../useUsMarketSnapshot";
import {
  usSample,
  homeUsSample,
  amountKnown,
  buildMarket,
  bucketIndex,
  relative,
  sorted,
  standing,
  type Column,
  type Entry,
  type Market,
  type Stats,
} from "./breadthModel";
import { api, type MarketMapResponse } from "../api/client";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";
import { startVisibilityAwareInterval } from "../pollVisibility";
import { useAtlasMiniMaps, type AtlasMarket, isUsAtlas } from "./useAtlasMiniMaps";
import { quoteChange, quotePct, tickerChangePct } from "./marketQuote";
import { usSectorNames } from "./usSectorNames";
import "./breadth.css";

type Board = "kospi" | "kosdaq";
type View = { page: "comparison" } | { page: "stock"; code: string };
const useLabels = () => {
  const { lang } = useLanguage();
  return (ko: string, en: string) => (lang === "ko" ? ko : en);
};
const fmt = (x: number, d = 0) =>
  x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const val = (n: number | null | undefined) => (amountKnown(n) ? fmt(n) : "—");
const percent = (n: number | null, d = 1) => (n == null ? "—" : fmt(n, d) + "%");
const pct = (n: number | null, unit = "%") => {
  if (n == null || !Number.isFinite(n)) return "—";
  const rounded = (Math.sign(n) * Math.round((Math.abs(n) + 1e-10) * 100)) / 100;
  return (
    <span className={rounded > 0 ? "br-up" : rounded < 0 ? "br-down" : "br-even"}>
      {rounded > 0 ? "+" : ""}
      {fmt(rounded, 2)}
      {unit}
    </span>
  );
};
const amount = (n: number | null | undefined) =>
  !amountKnown(n) ? "—" : n > 0 && n < 1e8 ? "<1" : fmt(n / 1e8);
const money = (n: number | null, L: ReturnType<typeof useLabels>) =>
  n == null ? "—" : n >= 1e12 ? fmt(n / 1e12, 2) + L("조", "T") : amount(n) + L("억", "×100M");
const clock = (stamp: string | null) =>
  stamp
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Seoul",
        hourCycle: "h23",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date(stamp))
    : "—";
const route = (market: Board, sector?: string) =>
  "/?command&board=" + market + (sector ? "&sector=" + encodeURIComponent(sector) : "");
const title = (m: Board, L: ReturnType<typeof useLabels>) =>
  m === "kospi" ? L("코스피", "KOSPI") : L("코스닥", "KOSDAQ");
function Panel({
  label,
  aside,
  children,
  cls = "",
}: {
  label: string;
  aside?: ReactNode;
  children: ReactNode;
  cls?: string;
}) {
  return (
    <section className={"br-panel " + cls}>
      <div className="br-heading">
        <h3>{label}</h3>
        <small>{aside}</small>
      </div>
      {children}
    </section>
  );
}
function Strip({ data }: { data: [string, ReactNode, ReactNode][] }) {
  return (
    <dl className="br-strip">
      {data.map(([name, value, sub]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
          <dd>{sub}</dd>
        </div>
      ))}
    </dl>
  );
}
function Rail({ s }: { s: Stats }) {
  return (
    <div className="br-scale" aria-hidden>
      <i style={{ width: s.breadth + "%" }} />
      <i style={{ width: (100 * s.flat) / s.n + "%" }} />
      <i style={{ width: (100 * s.down) / s.n + "%" }} />
    </div>
  );
}
const ticks = ["<−5", "−5", "−3", "−2", "−1", "0", "0⁺", "+1", "+2", "+3", "≥5"];
const ranges = [
  "< −5%",
  "[−5, −3)%",
  "[−3, −2)%",
  "[−2, −1)%",
  "[−1, 0)%",
  "0%",
  "(0, 1)%",
  "[1, 2)%",
  "[2, 3)%",
  "[3, 5)%",
  "≥ 5%",
];
function Histogram({ s, select, active }: { s: Stats; select?: (i: number) => void; active?: number }) {
  const max = Math.max(1, ...s.bins);
  const L = useLabels();
  return (
    <div className="br-hist" role="group" aria-label={L("등락률 분포", "Return distribution")}>
      {s.bins.map((n, i) => {
        const inner = (
          <>
            <span>{n}</span>
            <i style={{ height: (n ? Math.max(2, (n / max) * 72) : 0) + "%" }} />
            <small>{ticks[i]}</small>
          </>
        );
        const props = {
          className: (i < 5 ? "fall" : i > 5 ? "rise" : "flat") + (i === active ? " marked" : ""),
          title: ranges[i] + " · " + n,
        };
        return select ? (
          <button
            type="button"
            key={i}
            {...props}
            aria-label={props.title}
            disabled={!n}
            onClick={() => select(i)}
          >
            {inner}
          </button>
        ) : (
          <div key={i} {...props}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
function Overview({
  label,
  s,
  select,
  active,
}: {
  label: string;
  s: Stats;
  select?: (i: number) => void;
  active?: number;
}) {
  const L = useLabels();
  return (
    <Panel label={label} aside={s.n + L("종목", " stocks")}>
      <div className="br-big">
        <b>{percent(s.breadth)}</b>
        <span>
          {L("상승 종목 비율", "Advancing")}
          <br />
          {L("순상승", "Net")} {s.up > s.down ? "+" : ""}
          {s.up - s.down}
        </span>
      </div>
      <Rail s={s} />
      <div className="br-leg">
        <span className="br-up">
          {L("상승", "Up")} {s.up}
        </span>
        <span>
          {L("보합", "Flat")} {s.flat}
        </span>
        <span className="br-down">
          {L("하락", "Down")} {s.down}
        </span>
      </div>
      <Histogram s={s} select={select} active={active} />
      <div className="br-caption">
        {select
          ? L("구간을 눌러 종목 보기", "Select a bin to filter")
          : L("등락률 구간별 종목 수", "Stocks by return")}{" "}
        · %
      </div>
      <dl className="br-facts">
        <div>
          <dt>{L("상승 / 하락", "Up / down")}</dt>
          <dd>{s.down ? fmt(s.up / s.down, 2) + "×" : "—"}</dd>
        </div>
        <div>
          <dt>{L("중앙값", "Median")}</dt>
          <dd>{pct(s.mid)}</dd>
        </div>
        <div>
          <dt>≥ +3%</dt>
          <dd>{s.bins[9] + s.bins[10]}</dd>
        </div>
        <div>
          <dt>≤ −3%</dt>
          <dd>{s.ordered.filter((x) => x.change_pct <= -3).length}</dd>
        </div>
      </dl>
    </Panel>
  );
}
function Stock({ q, us }: { q: Entry; us?: boolean }) {
  return (
    <Link to={"/stock/" + q.code} title={q.name + " · " + q.code} className="br-name">
      {us ? q.code : q.name}
    </Link>
  );
}
function Leaders({ label, rows, us }: { label: string; rows: Entry[]; us?: boolean }) {
  const L = useLabels();
  return (
    <Panel label={label} aside={us ? L("가격 · USD", "Price · USD") : L("거래대금 · 억 원", "Value · ₩100M")}>
      <table>
        <thead>
          <tr>
            <th>{L("종목", "Stock")}</th>
            <th>{L("현재가", "Price")}</th>
            <th>{L("등락률", "Move")}</th>
            <th>{us ? L("맵 비중", "Weight") : L("대금", "Value")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => (
            <tr key={q.code}>
              <td>
                <Stock q={q} us={us} />
              </td>
              <td>{us ? fmt(q.close, 2) : val(q.close)}</td>
              <td>{pct(q.change_pct)}</td>
              <td>{us ? percent(q.weight ?? null, 2) : amount(q.turnover)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <div className="br-caption">{L("해당 종목 없음", "No matches")}</div>}
    </Panel>
  );
}
function Sectors({
  m,
  onSelect,
  sectorLabel,
}: {
  m: Market;
  onSelect: (s: string) => void;
  sectorLabel: (s: string) => string;
}) {
  const L = useLabels();
  return (
    <Panel
      label={L("업종별 상승 확산도", "Sector breadth")}
      aside={L("상승 비율순", "By advance ratio")}
      cls="br-sectors"
    >
      <table>
        <thead>
          <tr>
            <th>{L("업종", "Sector")}</th>
            <th>{L("상승/전체", "Up/all")}</th>
            <th>{L("상승 비율", "Advancing")}</th>
            <th>{L("평균", "Mean")}</th>
          </tr>
        </thead>
        <tbody>
          {m.sectors.map((s) => (
            <tr key={s.name} onClick={() => onSelect(s.name)}>
              <td>
                <button type="button" title={sectorLabel(s.name)}>
                  {sectorLabel(s.name)}
                </button>
              </td>
              <td>
                {s.up}/{s.n}
              </td>
              <td>
                <div className="br-meter">
                  <Rail s={s} />
                  {percent(s.breadth)}
                </div>
              </td>
              <td>{pct(s.mean)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
const usColumns: Column[] = ["close", "change_pct", "weight", "change", "rank"];
const krColumns: Column[] = [
  "close",
  "change_pct",
  "turnover",
  "change",
  "volume",
  "marcap",
  "activity",
  "rank",
];
function value(q: Entry, key: Column, us = false) {
  switch (key) {
    case "weight":
      return percent(q.weight ?? null, 2);
    case "close":
      return us ? fmt(q.close, 2) : val(q.close);
    case "change_pct":
      return pct(q.change_pct);
    case "change":
      return Number.isFinite(q.change) ? (
        <span className={q.change > 0 ? "br-up" : q.change < 0 ? "br-down" : ""}>
          {q.change > 0 ? "+" : ""}
          {fmt(q.change, us ? 2 : 0)}
        </span>
      ) : (
        "—"
      );
    case "turnover":
    case "marcap":
      return amount(q[key]);
    case "activity":
      return percent(q.activity, 2);
    default:
      return val(q[key]);
  }
}
function Home({
  m,
  initialSector,
  usa,
}: {
  m: Market;
  initialSector: string;
  usa?: ReturnType<typeof homeUsSample>;
}) {
  const us = !!usa;
  const columnKeys = us ? usColumns : krColumns;
  const L = useLabels(),
    table = useRef<HTMLDivElement>(null);
  const [sector, setSector] = useState(initialSector),
    [bin, setBin] = useState(-1),
    [search, setSearch] = useState("");
  const [col, setCol] = useState<Column>("change_pct"),
    [asc, setAsc] = useState(false),
    [page, setPage] = useState(0);
  const sectorLabel = (s: string) => (us ? L(usSectorNames[s] ?? s, s) : s);
  const columns: Record<Column, string> = {
    weight: L("맵 비중", "Weight"),
    close: us ? L("현재가($)", "Price($)") : L("현재가", "Price"),
    change_pct: L("등락률", "Move"),
    turnover: L("대금(억)", "Value"),
    change: L("전일비", "Change"),
    volume: L("거래량", "Volume"),
    marcap: L("시총(억)", "Cap"),
    activity: L("대금/시총", "Value/cap"),
    rank: L("등락 순위", "Rank"),
  };
  const filter = (s: string, i = -1, scroll = true) => {
    setSector(s);
    setBin(i);
    setSearch("");
    setPage(0);
    if (scroll) requestAnimationFrame(() => table.current?.scrollIntoView({ block: "start" }));
  };
  const sort = (k: Column) => {
    setCol(k);
    setAsc(col === k ? !asc : k === "rank");
    setPage(0);
  };
  const filtered = sorted(
    m.ordered.filter(
      (q) =>
        (!sector || q.sector === sector) &&
        (bin < 0 || bucketIndex(q.change_pct) === bin) &&
        (q.name + q.code).toLowerCase().includes(search.trim().toLowerCase()),
    ),
    col,
    asc,
  );
  const last = Math.max(0, Math.ceil(filtered.length / 12) - 1),
    pos = Math.min(page, last);
  const move = (n: number) => {
    setPage(n);
    table.current?.scrollIntoView({ block: "start" });
  };
  const compact: Column[] = [
    "close",
    "change_pct",
    col === "close" || col === "change_pct" ? (us ? "weight" : "turnover") : col,
  ];
  const laggard = m.ordered[m.n - 1];
  const advancingValue = m.ordered.reduce(
    (sum, q) => sum + (q.change_pct > 0 && amountKnown(q.turnover) ? q.turnover : 0),
    0,
  );
  const lead = m.ordered[0],
    best = m.sectors[0];
  return (
    <>
      <Strip
        data={[
          [L("동일가중 평균", "Equal weight"), pct(m.mean), m.n + L("종목", " stocks")],
          [L("최저 등락률", "Bottom return"), pct(laggard.change_pct), <Stock q={laggard} us={us} />],
          usa
            ? [
                L("상승주 비중", "Advancing weight"),
                percent(usa.upWeight),
                L("표본 가중치 기준", "Of sample weight"),
              ]
            : [
                L("상승주 대금 비중", "Advancing value"),
                percent(m.total ? (100 * advancingValue) / m.total : null),
                L("집계 대금 대비", "Of known value"),
              ],
          [L("상승 우위 업종", "Strong sectors"), sectorRatio(m), L("상승 비율 > 50%", "Over 50% up")],
          usa
            ? [L("가중 평균", "Weighted mean"), pct(usa.weightedMean), L("맵 비중 기준", "Map weights")]
            : [
                L("거래대금", "Traded value"),
                money(m.total, L),
                m.covered + " / " + m.n + L("종목", " covered"),
              ],
          [L("최고 등락률", "Top return"), pct(lead.change_pct), <Stock q={lead} us={us} />],
        ]}
      />
      <div className="br-trio">
        <div className="br-stack">
          <Overview s={m} label={L("시장 폭", "Breadth")} select={(i) => filter("", i)} active={bin} />
          <div className="br-note">
            <b>{sectorLabel(best.name)}</b>　{best.up} / {best.n} {L("상승", "up")}
            <br />
            {L("시장 상승 비율 대비", "vs market breadth")} {pct(best.breadth! - m.breadth!, "%p")}
          </div>
        </div>
        <Sectors m={m} sectorLabel={sectorLabel} onSelect={(s) => filter(s)} />
        <div className="br-stack br-winners">
          <Leaders
            us={us}
            label={L("상승 상위", "Top gainers")}
            rows={m.ordered.filter((x) => x.change_pct > 0).slice(0, 6)}
          />
          <Leaders
            us={us}
            label={L("하락 상위", "Top losers")}
            rows={m.ordered
              .filter((x) => x.change_pct < 0)
              .reverse()
              .slice(0, 6)}
          />
        </div>
      </div>
      <div className="br-panel br-ledger" ref={table}>
        <div className="br-toolbar">
          <h3>
            {L("종목별 강도", "Stocks")} · {filtered.length}
          </h3>
          {!!(sector || bin >= 0 || search) && (
            <button type="button" onClick={() => filter("", -1, false)}>
              {bin >= 0 ? ranges[bin] : L("전체", "Reset")} ×
            </button>
          )}
          <input
            type="search"
            value={search}
            placeholder={L("종목 · 코드", "Name / code")}
            aria-label={L("표본 내 검색", "Filter stocks")}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
          <select
            aria-label={L("업종 선택", "Sector")}
            value={sector}
            onChange={(e) => filter(e.target.value, -1, false)}
          >
            <option value="">{L("전체 업종", "All sectors")}</option>
            {m.sectors.map((s) => (
              <option key={s.name} value={s.name}>
                {sectorLabel(s.name)}
              </option>
            ))}
          </select>
          <select
            aria-label={L("정렬 기준", "Sort")}
            value={col}
            onChange={(e) => sort(e.target.value as Column)}
          >
            {columnKeys.map((k) => (
              <option key={k} value={k}>
                {columns[k]}
              </option>
            ))}
          </select>
        </div>
        <table>
          <thead>
            <tr>
              <th>{L("종목명", "Stock")}</th>
              <th className="br-wide">{L("업종", "Sector")}</th>
              {columnKeys.map((k) => (
                <th
                  key={k}
                  className={compact.includes(k) ? "" : "br-wide"}
                  aria-sort={col !== k ? "none" : asc ? "ascending" : "descending"}
                >
                  <button onClick={() => sort(k)}>
                    {columns[k]}
                    {col === k ? (asc ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(pos * 12, pos * 12 + 12).map((q) => (
              <tr key={q.code}>
                <td>
                  <Stock q={q} us={us} />
                </td>
                <td className="br-wide">{sectorLabel(q.sector)}</td>
                {columnKeys.map((k) => (
                  <td key={k} className={compact.includes(k) ? "" : "br-wide"}>
                    {value(q, k, us)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length ? (
          <div className="br-caption">{L("일치하는 종목이 없습니다.", "No matching stocks")}</div>
        ) : (
          <div className="br-pages">
            <button disabled={!pos} onClick={() => move(pos - 1)}>
              ← {L("이전", "Previous")}
            </button>
            {pos + 1} / {last + 1}
            <button disabled={pos === last} onClick={() => move(pos + 1)}>
              {L("다음", "Next")} →
            </button>
          </div>
        )}
      </div>
    </>
  );
}
function sectorRatio(m: Market) {
  return m.sectors.filter((s) => s.up * 2 > s.n).length + " / " + m.sectors.length;
}
function Comparison({ a, b }: { a: Market; b: Market }) {
  const L = useLabels(),
    sectors = [...new Set([...a.sectors, ...b.sectors].map((s) => s.name))];
  return (
    <>
      <Strip
        data={[
          [L("코스피 강세 업종", "KOSPI sectors"), sectorRatio(a), L("상승 비율 > 50%", "Over 50% up")],
          [L("코스닥 강세 업종", "KOSDAQ sectors"), sectorRatio(b), L("상승 비율 > 50%", "Over 50% up")],
          [
            L("상승 비율 차이", "Spread"),
            pct(a.breadth! - b.breadth!, "%p"),
            L("코스피 − 코스닥", "KOSPI − KOSDAQ"),
          ],
          [L("코스피 평균", "KOSPI mean"), pct(a.mean), L("동일가중", "Equal weight")],
          [L("코스닥 평균", "KOSDAQ mean"), pct(b.mean), L("동일가중", "Equal weight")],
          [
            L("합산 거래대금", "Combined value"),
            money(a.total != null && b.total != null ? a.total + b.total : null, L),
            a.covered + b.covered + " / " + (a.n + b.n) + L("종목", " covered"),
          ],
        ]}
      />
      <div className="br-pair">
        {[a, b].map((m, i) => {
          const board = i ? "kosdaq" : "kospi";
          return (
            <div key={board}>
              <Overview s={m} label={title(board, L)} />
              <Link to={route(board)} className="br-next">
                {title(board, L)} {L("관제홈", "dashboard")} ↗
              </Link>
            </div>
          );
        })}
      </div>
      <Panel
        label={L("양 시장 업종 비교", "Sector comparison")}
        aside={L("상승 비율 · 평균 등락률 · 표본 수", "Up % · mean · count")}
      >
        <table className="br-compare">
          <thead>
            <tr>
              <th>{L("업종", "Sector")}</th>
              <th>KOSPI</th>
              <th>KOSDAQ</th>
              <th>{L("비율 차이", "Spread")}</th>
            </tr>
          </thead>
          <tbody>
            {sectors.map((name) => {
              const left = a.sectors.find((s) => s.name === name),
                right = b.sectors.find((s) => s.name === name);
              return (
                <tr key={name}>
                  <td>{name}</td>
                  {[left, right].map((s, i) => (
                    <td key={i}>
                      {s ? (
                        <Link to={route(i ? "kosdaq" : "kospi", name)}>
                          <span className="br-compare-bar">
                            <Rail s={s} />
                          </span>
                          {percent(s.breadth)}{" "}
                          <small>
                            {pct(s.mean)} · {s.n}
                          </small>
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                  <td>{left && right ? pct(left.breadth! - right.breadth!, "%p") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
function Detail({ m, q, board }: { m: Market; q: Entry; board: Board }) {
  const L = useLabels(),
    { sector, cohort, cohortStart } = relative(m, q);
  const groups: [string, Stats][] = [
    [L("시장 표본", "Market"), m],
    [sector.name, sector],
  ];
  if (q.capRank)
    groups.push([
      L("시총 ", "Cap ") + cohortStart + "–" + Math.min(cohortStart + 49, m.n) + L("위", ""),
      cohort,
    ]);
  const keyFacts: [string, ReactNode][] = [
    [L("맵 기준가", "Map price"), val(q.close)],
    [L("전일비", "Change"), value(q, "change")],
    [L("거래량", "Volume"), val(q.volume)],
    [L("대금 / 시총", "Value/cap"), percent(q.activity, 3)],
  ];
  return (
    <>
      <Strip
        data={[
          [L("시장 내 순위", "Market rank"), q.rank + L("위", ""), m.n + L("종목 중", " stocks")],
          [
            L("업종 내 순위", "Sector rank"),
            standing(sector, q) + L("위", ""),
            sector.n + L("종목 중", " stocks"),
          ],
          [L("업종 평균 대비", "vs sector"), pct(q.change_pct - sector.mean!, "%p"), sector.name],
          [L("시장 평균 대비", "vs market"), pct(q.change_pct - m.mean!, "%p"), title(board, L)],
          [
            L("거래대금", "Value"),
            money(q.turnover ?? null, L),
            q.valueRank ? L("시장 ", "Rank ") + q.valueRank + L("위", "") : "—",
          ],
          [
            L("시가총액", "Market cap"),
            money(q.marcap, L),
            q.capRank ? L("시장 ", "Rank ") + q.capRank + L("위", "") : "—",
          ],
        ]}
      />
      <div className="br-trio">
        <Panel label={L("등락률의 상대 위치", "Relative return")} aside={pct(q.change_pct)}>
          {groups.map(([label, g]) => {
            const rank = standing(g, q);
            return (
              <div className="br-position" key={label}>
                <div>
                  <b>{label}</b>
                  <span>
                    {rank} / {g.n}
                  </span>
                </div>
                <div className="br-track">
                  <i style={{ width: (100 * (g.n - rank + 1)) / g.n + "%" }} />
                </div>
                <div>
                  <small>
                    {L("중앙값", "Median")} {pct(g.mid)}
                  </small>
                  <small>
                    {L("상위", "Top")} {percent((100 * rank) / g.n)}
                  </small>
                </div>
              </div>
            );
          })}
          <div className="br-caption">
            {L("막대가 길수록 등락률 순위가 높습니다.", "Longer bars indicate higher ranks.")}
          </div>
        </Panel>
        <Panel
          label={L("업종 내 등락률 분포", "Sector distribution")}
          aside={ranges[bucketIndex(q.change_pct)]}
        >
          <Histogram s={sector} active={bucketIndex(q.change_pct)} />
          <div className="br-caption">
            {q.name} · {L("강조 구간", "Highlighted bin")}
          </div>
          <dl className="br-facts">
            {keyFacts.map(([label, content]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{content}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <div>
          <Leaders label={sector.name + " TOP 10"} rows={sector.ordered.slice(0, 10)} />
          <Link className="br-next" to={route(board, sector.name)}>
            {L("업종 전체 보기", "View sector")} ↗
          </Link>
        </div>
      </div>
    </>
  );
}
const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ block: "start" });
const boards = ["kospi", "kosdaq", "nasdaq", "dow"] as const;
const boardNames = { kospi: "코스피", kosdaq: "코스닥", nasdaq: "나스닥", dow: "다우" };
const asOfIndex = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Seoul",
  hourCycle: "h23",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

// The scanner shares the Dow 30 feed. Fetch the larger Composite roster only
// while that tab is visible. Never replace another market with a late reply.
function useComposite(active: boolean) {
  const [data, setData] = useState<MarketMapResponse | null>(null);
  const received = useRef(0);
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function load() {
      if (pending || signal.aborted || document.hidden) return;
      pending = true;
      try {
        const next = await api.nasdaqMap(500, true, signal);
        if (signal.aborted) return;
        if (!next.items?.length || !Number.isFinite(Date.parse(next.generated_at))) {
          setDelayed(true);
          return;
        }
        received.current = Date.now();
        setData(next);
        setDelayed(false);
      } catch {
        if (!signal.aborted) setDelayed(true);
      } finally {
        pending = false;
      }
    }
    // A rapid return to this tab can reuse the sample from this refresh cycle.
    if (Date.now() - received.current >= 20000) {
      if (received.current) setDelayed(true);
      void load();
    }
    const stop = startVisibilityAwareInterval(() => void load(), 20000);
    return () => {
      controller.abort();
      stop();
    };
  }, [active]);
  return { data, delayed };
}

function IndexReading({ board }: { board: AtlasMarket }) {
  const L = useLabels();
  const indices = useMarketIndices(),
    tickers = useMarketTicker();
  const kr = board === "kospi" || board === "kosdaq" ? indices[board] : null;
  const ticker = isUsAtlas(board)
    ? tickers.find((t) => t.symbol === (board === "dow" ? "^DJI" : "^IXIC"))
    : undefined;
  const level = kr?.close ?? ticker?.price;
  const change = kr?.change ?? ticker?.change;
  const pctMove = kr?.change_pct ?? tickerChangePct(ticker);
  const time = kr?.updated_at ? Date.parse(kr.updated_at) : (ticker?.quote_time ?? 0) * 1000;
  const hasLevel = level != null && Number.isFinite(level) && level > 0;
  const sign = change || pctMove || 0;
  const label =
    board === "nasdaq"
      ? L("나스닥 종합", "NASDAQ Composite")
      : board === "dow"
        ? L("다우 산업", "Dow Jones")
        : title(board, L);
  return (
    <div className="br-index-reading" role="status" aria-atomic="true">
      <div className="br-index-line">
        <b>{label}</b>
        <strong>{hasLevel ? fmt(level, 2) : "—"}</strong>
        <span className={!hasLevel || !sign ? "br-even" : sign > 0 ? "br-up" : "br-down"}>
          {hasLevel && Number.isFinite(change) ? quoteChange(change) + "P" : "—"}
          <em>{hasLevel ? quotePct(pctMove) : "—"}</em>
        </span>
      </div>
      <small>
        {hasLevel ? L("전일 대비", "vs previous close") : L("지수 시세 확인 중", "Waiting for index")}
        {hasLevel && time > 0 && Number.isFinite(time) && (
          <>
            {" "}
            ·{" "}
            <time dateTime={new Date(time).toISOString()}>{asOfIndex.format(time).replace(",", "")} KST</time>
          </>
        )}
      </small>
    </div>
  );
}

export function HomeBreadth() {
  const L = useLabels();
  const params = new URLSearchParams(window.location.search);
  const [board, choose] = useState<AtlasMarket>(
    () => boards.find((b) => b === params.get("board")) ?? "kospi",
  );
  const [sector, clearSector] = useState(params.get("sector") || "");
  const kr = useMarketSnapshot();
  const { dow } = useAtlasMiniMaps();
  const composite = useComposite(board === "nasdaq");
  const us = isUsAtlas(board);
  const raw = board === "nasdaq" ? composite.data?.items : board === "dow" ? dow.items : kr[board];
  const stamp =
    board === "nasdaq"
      ? composite.data?.generated_at
      : board === "dow"
        ? dow.generatedAt
        : board === "kosdaq"
          ? kr.kosdaqAt
          : kr.generatedAt;
  const delayed = board === "nasdaq" ? composite.delayed : board === "dow" ? dow.delayed : kr.failed;
  const usa = useMemo(() => (us ? homeUsSample(raw ?? []) : undefined), [raw, us]);
  const m = useMemo(() => usa?.market ?? buildMarket(raw ?? []), [raw, usa]);
  const heading = L("시장 확산도", "Market breadth");
  const source =
    board === "nasdaq"
      ? L("나스닥 시총 상위 500", "NASDAQ top 500")
      : board === "dow"
        ? L("다우 30", "Dow 30")
        : board.toUpperCase();
  return (
    <section
      className={"br-root" + (us ? " br-us" : "")}
      aria-label={heading}
      data-mode="home"
      data-quote={us ? "us" : "kr"}
    >
      <div className="br-home-head">
        <h2>{heading}</h2>
        <IndexReading board={board} />
        <div className="br-switch" role="group" aria-label={L("확산도 지수 선택", "Breadth index")}>
          {boards.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={k === board}
              onClick={() => {
                if (k !== board) {
                  clearSector("");
                  choose(k);
                }
              }}
            >
              {L(boardNames[k], k.toUpperCase())}
            </button>
          ))}
        </div>
        <button type="button" className="br-skip" onClick={() => jump("breadth-scanner")}>
          {L("시장 스캐너", "Scanner")} ↓
        </button>
      </div>
      {m.n ? (
        <>
          <div className="br-time">
            {delayed && (
              <strong role="status">{L("갱신 지연 · 직전 표본", "Delayed · last sample")}　</strong>
            )}
            {source} · {L("맵 표본", "Map sample")} {m.n}
            {L("종목", " stocks")} · {L("집계", "As of")} {clock(stamp ?? null)} KST
            {usa ? (
              <span>
                {" "}
                · {usa.pre
                  ? L("프리마켓 체결분", "Pre-market prints")
                  : L("정규장 기준", "Regular session")}{" "}
                · USD
              </span>
            ) : (
              !!m.extended && (
                <span>
                  {" "}
                  · {L("시간외 대표가 포함", "Extended prices included")} {m.extended}
                </span>
              )
            )}
          </div>
          <Home
            key={board}
            m={m}
            usa={usa}
            initialSector={m.sectors.some((s) => s.name === sector) ? sector : ""}
          />
        </>
      ) : (
        <div className="br-state" role="status">
          {delayed
            ? L("시세를 가져오지 못했습니다. 자동으로 다시 확인합니다.", "Quotes unavailable. Retrying.")
            : L("유효한 종목 시세를 확인하고 있습니다.", "Waiting for valid quotes.")}
        </div>
      )}
      <details className="br-info">
        <summary>{L("집계 시각과 산출 기준", "Timing & methodology")}</summary>
        <p>
          {L(
            "상단 지수는 최근 제공된 지수 시세입니다. 아래 통계는 맵의 유효 시세를 종목 코드별로 한 번씩 집계하며 각 종목의 체결 시각은 다를 수 있습니다. 상승 비율의 분모에는 보합을 포함합니다. 동일가중 평균은 표본 등락률의 단순 평균입니다.",
            "The index is the latest supplied quote. Statistics use one valid quote per map ticker. Flat names count in breadth. The equal-weight mean is the arithmetic average of returns.",
          )}
        </p>
        {us ? (
          <p>
            {L(
              "나스닥은 시가총액 상위 500종목의 시총 비중, 다우는 30종목의 주가 비중을 사용합니다. 상승주 비중과 가중 평균은 유효 표본의 비중 합계를 기준으로 계산합니다. 프리마켓 체결분은 지수와 기준 시각이 다를 수 있습니다.",
              "NASDAQ uses capitalization weights of its 500 largest listings. Dow uses price weights of its 30 stocks. Advancing weight and weighted returns use the sum of eligible weights. Pre-market trades may differ in time from the index.",
            )}
          </p>
        ) : (
          <p>
            {L(
              "미제공 거래대금은 합산과 순위에서 제외합니다.",
              "Missing turnover is excluded from totals and ranks.",
            )}
          </p>
        )}
        <p>
          {L(
            "같은 등락률은 같은 순위입니다. 분포는 표시한 하한부터 다음 구간 미만이며 0은 보합, 0⁺는 0 초과 1% 미만입니다.",
            "Ties share rank. Bins include the lower bound. Zero is flat, 0⁺ is strictly between 0 and 1%.",
          )}
        </p>
      </details>
    </section>
  );
}

export default function Breadth(props: View) {
  const L = useLabels(),
    snap = useMarketSnapshot();
  const a = useMemo(() => buildMarket(snap.kospi), [snap.kospi]);
  const b = useMemo(() => buildMarket(snap.kosdaq), [snap.kosdaq]);
  if (!a.n || !b.n)
    return (
      <div className="br-state" role="status">
        {snap.failed
          ? L(
              "시장 표본을 가져오지 못했습니다. 자동으로 다시 확인합니다.",
              "Market data unavailable. Retrying.",
            )
          : L("시장 표본 집계 중…", "Loading market breadth…")}
      </div>
    );
  const code = props.page === "stock" ? props.code : null;
  const board = b.ordered.some((q) => q.code === code) ? "kosdaq" : "kospi";
  const m = board === "kospi" ? a : b,
    x = code ? m.ordered.find((q) => q.code === code) : undefined;
  if (code && !x)
    return (
      <div className="br-state">
        {L(
          "이 종목은 현재 맵 표본에 없어 시장 순위를 산출하지 않습니다.",
          "This symbol is outside the current map sample.",
        )}
      </div>
    );
  const both = props.page === "comparison";
  const session = both ? a.extended + b.extended : m.extended;
  const heading = both
    ? L("코스피·코스닥 확산도", "Market breadth comparison")
    : L("상대 강도", "Relative returns");
  return (
    <section className="br-root" aria-label={heading} data-mode={props.page}>
      <div className="br-top">
        <div>
          <small>BREADTH　/　{both ? "KOREA" : board.toUpperCase()}</small>
          <h2>{heading}</h2>
        </div>
        <div className="br-tools">
          {both && (
            <button className="br-skip" onClick={() => jump("d2-front")}>
              {L("시장 요약", "Summary")} ↓
            </button>
          )}
        </div>
      </div>
      <div className="br-time">
        {snap.failed && (
          <strong role="status">{L("갱신 지연 · 직전 표본", "Delayed · last sample")}　</strong>
        )}
        {L("집계", "As of")}{" "}
        {both
          ? "KOSPI " + clock(snap.generatedAt) + " · KOSDAQ " + clock(snap.kosdaqAt)
          : clock(board === "kospi" ? snap.generatedAt : snap.kosdaqAt)}{" "}
        KST　·　{L("맵 표본", "Map sample")} {both ? a.n + b.n : m.n}
        {L("종목", " stocks")}
        {!!session && (
          <span>
            　·　{L("시간외 대표가 포함", "Extended prices included")} {session}
          </span>
        )}
      </div>
      {x ? <Detail q={x} board={board} m={m} /> : <Comparison a={a} b={b} />}
      <details className="br-info">
        <summary>{L("집계 시각과 산출 기준", "Timing & methodology")}</summary>
        <p>
          {L(
            "맵에 포함된 유효 시세를 종목 코드별로 한 번씩 집계합니다. 집계 시각은 서버 응답 생성 기준이며 각 종목의 체결 시각은 다를 수 있습니다. 표본 평균은 등락률의 단순 평균으로 공식 지수 수익률과 다릅니다.",
            "One quote per code. The server snapshot time can differ from trade times. Equal-weight returns are not index returns.",
          )}
        </p>
        <p>
          {L(
            "상승 비율은 보합을 포함한 전체 표본 중 상승 종목의 비율입니다. 순위는 같은 값에 같은 순위를 부여합니다. 상승 비율 차이는 코스피에서 코스닥을 뺍니다. 시총 비교군은 50위 단위입니다. 미제공 거래대금은 합산과 순위에서 제외합니다.",
            "Advancing share includes flat stocks in the denominator. Ties share rank. Spread is KOSPI minus KOSDAQ. Cap ranks are grouped by 50. Missing turnover is excluded from totals and ranks.",
          )}
        </p>
        <p>
          {L(
            "분포 막대는 표시한 하한부터 다음 구간 미만이며 0은 보합, 0⁺는 0 초과 1% 미만입니다.",
            "Bins include the lower bound. Zero is flat, 0⁺ is strictly between 0 and 1%.",
          )}
        </p>
      </details>
    </section>
  );
}

export function UsBreadth({
  snapshot,
  sectorName,
}: {
  snapshot: UsMarketSnapshot;
  sectorName: (name: string) => string;
}) {
  const L = useLabels(),
    { sp500, nasdaq, pair, failed } = snapshot;
  const pre =
    pair?.session === "pre" &&
    (sp500.some((x) => x.extended_headline) || nasdaq.some((x) => x.extended_headline));
  const a = useMemo(() => usSample(sp500, pre), [sp500, pre]);
  const b = useMemo(() => usSample(nasdaq, pre), [nasdaq, pre]);
  const [selected, setSelected] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const selectSector = (name: string) => {
    setSelected(selected === name ? "" : name);
    if (selected !== name)
      requestAnimationFrame(() => {
        results.current?.focus({ preventScroll: true });
        results.current?.scrollIntoView({ block: "start" });
      });
  };
  if (!pair || !a.n || !b.n)
    return (
      <div className="br-state" role="status">
        {failed
          ? L(
              "같은 거래 세션의 두 지수 시세를 기다리고 있습니다.",
              "Waiting for both markets in the same session.",
            )
          : L("두 지수의 유효 시세를 확인하고 있습니다.", "Waiting for valid quotes for both indices.")}
      </div>
    );
  const sectors = [...new Set([...a.sectors, ...b.sectors].map((s) => s.name))];
  const total = new Set([...a.ordered, ...b.ordered].map((q) => q.code)).size;
  const overlap = a.n + b.n - total;
  return (
    <section
      data-quote="us"
      className="br-root br-us"
      aria-label={L("미국 지수 확산도", "US market breadth")}
    >
      <div className="br-top">
        <div>
          <small>BREADTH　/　USA</small>
          <h2>{L("미국 지수 확산도", "US index breadth")}</h2>
        </div>
        <button className="br-skip" onClick={() => jump("w-front")}>
          {L("시장 요약", "Market summary")} ↓
        </button>
      </div>
      <div className="br-time">
        {pre ? L("프리마켓 체결분", "Pre-market prints") : L("정규장 기준", "Regular session")} · USD　/　
        {L("집계", "As of")} S&P {clock(pair.spTime)} · NASDAQ {clock(pair.nqTime)} KST
      </div>
      <Strip
        data={[
          [L("S&P 강세 업종", "S&P sectors"), sectorRatio(a), L("상승 비율 > 50%", "Over 50% up")],
          [L("NDX 강세 업종", "NDX sectors"), sectorRatio(b), L("상승 비율 > 50%", "Over 50% up")],
          [L("상승 비율 차이", "Spread"), pct(a.breadth! - b.breadth!, "%p"), "S&P − NDX"],
          [L("S&P 평균", "S&P mean"), pct(a.mean), L("동일가중", "Equal weight")],
          [L("나스닥100 평균", "NDX mean"), pct(b.mean), L("동일가중", "Equal weight")],
          [L("중복 제외", "Unique tickers"), total, L("공통 ", "Overlap ") + overlap + L("종목", "")],
        ]}
      />
      <div className="br-pair">
        <Overview label="S&P 500" s={a} />
        <Overview label="NASDAQ 100" s={b} />
      </div>
      <Panel
        label={L("양 지수 업종 비교", "Sector comparison")}
        aside={L("상승 비율 · 평균 등락률 · 종목 수", "Up % · mean · count")}
        cls="br-us-sector"
      >
        <table className="br-compare">
          <thead>
            <tr>
              <th>{L("업종", "Sector")}</th>
              <th>S&P 500</th>
              <th>NASDAQ 100</th>
              <th>{L("비율 차이", "Spread")}</th>
            </tr>
          </thead>
          <tbody>
            {sectors.map((name) => {
              const left = a.sectors.find((s) => s.name === name),
                right = b.sectors.find((s) => s.name === name);
              return (
                <tr key={name} onClick={() => selectSector(name)}>
                  <td>
                    <button aria-expanded={selected === name}>
                      {sectorName(name)} {selected === name ? "−" : "+"}
                    </button>
                  </td>
                  {[left, right].map((s, i) => (
                    <td key={i}>
                      {s ? (
                        <>
                          <span className="br-compare-bar">
                            <Rail s={s} />
                          </span>
                          {percent(s.breadth)}{" "}
                          <small>
                            {pct(s.mean)} · {s.n}
                          </small>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                  <td>{left && right ? pct(left.breadth! - right.breadth!, "%p") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {selected && sectors.includes(selected) && (
          <div className="br-pair" ref={results} tabIndex={-1} aria-label={sectorName(selected)}>
            {[a, b].map((m, i) => (
              <div key={i}>
                <h3>
                  {sectorName(selected)}　·　{i ? "NASDAQ 100" : "S&P 500"}
                </h3>
                <table>
                  <thead>
                    <tr>
                      <th>{L("종목", "Ticker")}</th>
                      <th>USD</th>
                      <th>{L("등락률", "Return")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.ordered
                      .filter((q) => q.sector === selected)
                      .map((q) => (
                        <tr key={q.code}>
                          <td>
                            <Link className="br-name" to={"/stock/" + q.code} title={q.name}>
                              {q.code}
                            </Link>
                          </td>
                          <td>{fmt(q.close, 2)}</td>
                          <td>{pct(q.change_pct)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {!m.sectors.some((s) => s.name === selected) && L("해당 종목 없음", "No matches")}
              </div>
            ))}
          </div>
        )}
      </Panel>
      <details className="br-info">
        <summary>{L("미국 시장 산출 기준", "US methodology")}</summary>
        <p>
          {L(
            "지수 맵에서 별도로 추가한 타일을 제외한 표본입니다. 복수 의결권 주식은 해당 맵의 병합 기준을 따릅니다. 공통 종목은 두 표본에 각각 포함하고 중복 제외 수에서는 한 번만 셉니다. 표본 평균은 달러 기준 등락률의 단순평균이며 공식 지수 수익률이 아닙니다.",
            "Map samples exclude extra tiles and retain the map’s share class grouping. Shared tickers count once per index and once in the union. Equal-weight USD returns are not official index returns.",
          )}
        </p>
        <p>
          {L(
            "프리마켓에는 체결된 종목만 전 정규장 종가와 비교합니다. 그 외에는 정규장 등락률을 사용합니다. 상승 비율은 보합 포함 표본 기준이며 차이는 S&P 500에서 나스닥 100을 뺀 값입니다.",
            "Pre-market includes prints versus the regular close. Otherwise regular returns apply. Flat stocks count in the denominator. Spread is S&P 500 minus NASDAQ 100.",
          )}
        </p>
      </details>
    </section>
  );
}
