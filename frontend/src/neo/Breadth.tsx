import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "../router";
import { useLanguage } from "../i18n/LanguageContext";
import { useMarketSnapshot } from "../useMarketSnapshot";
import type { UsMarketSnapshot } from "../useUsMarketSnapshot";
import {
  usSample,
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
import "./breadth.css";

type Board = "kospi" | "kosdaq";
type View = { page: "home" | "comparison" } | { page: "stock"; code: string };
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
function Stock({ q }: { q: Entry }) {
  return (
    <Link to={"/stock/" + q.code} title={q.name + " · " + q.code} className="br-name">
      {q.name}
    </Link>
  );
}
function Leaders({ label, rows }: { label: string; rows: Entry[] }) {
  const L = useLabels();
  return (
    <Panel label={label} aside={L("거래대금 · 억 원", "Value · ₩100M")}>
      <table>
        <thead>
          <tr>
            <th>{L("종목", "Stock")}</th>
            <th>{L("현재가", "Price")}</th>
            <th>{L("등락률", "Move")}</th>
            <th>{L("대금", "Value")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => (
            <tr key={q.code}>
              <td>
                <Stock q={q} />
              </td>
              <td>{val(q.close)}</td>
              <td>{pct(q.change_pct)}</td>
              <td>{amount(q.turnover)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <div className="br-caption">{L("해당 종목 없음", "No matches")}</div>}
    </Panel>
  );
}
function Sectors({ m, onSelect }: { m: Market; onSelect: (s: string) => void }) {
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
                <button type="button">{s.name}</button>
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
const columnKeys: Column[] = [
  "close",
  "change_pct",
  "turnover",
  "change",
  "volume",
  "marcap",
  "activity",
  "rank",
];
function value(q: Entry, key: Column) {
  switch (key) {
    case "change_pct":
      return pct(q.change_pct);
    case "change":
      return Number.isFinite(q.change) ? (
        <span className={q.change > 0 ? "br-up" : q.change < 0 ? "br-down" : ""}>
          {q.change > 0 ? "+" : ""}
          {fmt(q.change)}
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
function Home({ m, initialSector }: { m: Market; initialSector: string }) {
  const L = useLabels(),
    table = useRef<HTMLDivElement>(null);
  const [sector, setSector] = useState(initialSector),
    [bin, setBin] = useState(-1),
    [search, setSearch] = useState("");
  const [col, setCol] = useState<Column>("change_pct"),
    [asc, setAsc] = useState(false),
    [page, setPage] = useState(0);
  const columns: Record<Column, string> = {
    close: L("현재가", "Price"),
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
    col === "close" || col === "change_pct" ? "turnover" : col,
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
          [L("최저 등락률", "Bottom return"), pct(laggard.change_pct), <Stock q={laggard} />],
          [
            L("상승주 대금 비중", "Advancing value"),
            percent(m.total ? (100 * advancingValue) / m.total : null),
            L("집계 대금 대비", "Of known value"),
          ],
          [L("상승 우위 업종", "Strong sectors"), sectorRatio(m), L("상승 비율 > 50%", "Over 50% up")],
          [L("거래대금", "Traded value"), money(m.total, L), m.covered + " / " + m.n + L("종목", " covered")],
          [L("최고 등락률", "Top return"), pct(lead.change_pct), <Stock q={lead} />],
        ]}
      />
      <div className="br-trio">
        <div className="br-stack">
          <Overview s={m} label={L("시장 폭", "Breadth")} select={(i) => filter("", i)} active={bin} />
          <div className="br-note">
            <b>{best.name}</b>　{best.up} / {best.n} {L("상승", "up")}
            <br />
            {L("시장 상승 비율 대비", "vs market breadth")} {pct(best.breadth! - m.breadth!, "%p")}
          </div>
        </div>
        <Sectors m={m} onSelect={(s) => filter(s)} />
        <div className="br-stack br-winners">
          <Leaders
            label={L("상승 상위", "Top gainers")}
            rows={m.ordered.filter((x) => x.change_pct > 0).slice(0, 6)}
          />
          <Leaders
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
              <option key={s.name}>{s.name}</option>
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
                  <Stock q={q} />
                </td>
                <td className="br-wide">{q.sector}</td>
                {columnKeys.map((k) => (
                  <td key={k} className={compact.includes(k) ? "" : "br-wide"}>
                    {value(q, k)}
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
export default function Breadth(props: View) {
  const L = useLabels(),
    snap = useMarketSnapshot();
  const a = useMemo(() => buildMarket(snap.kospi), [snap.kospi]);
  const b = useMemo(() => buildMarket(snap.kosdaq), [snap.kosdaq]);
  const params = new URLSearchParams(window.location.search);
  const [selected, choose] = useState<Board>(params.get("board") === "kosdaq" ? "kosdaq" : "kospi");
  const [initialSector, clearSector] = useState(params.get("sector") || "");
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
  const board = code ? (b.ordered.some((q) => q.code === code) ? "kosdaq" : "kospi") : selected;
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
  const heading = x
    ? L("상대 강도", "Relative returns")
    : both
      ? L("코스피·코스닥 확산도", "Market breadth comparison")
      : L("시장 확산도", "Market breadth");
  return (
    <section className="br-root" aria-label={heading} data-mode={props.page}>
      <div className="br-top">
        <div>
          <small>BREADTH　/　{both ? "KOREA" : board.toUpperCase()}</small>
          <h2>{heading}</h2>
        </div>
        <div className="br-tools">
          {props.page === "home" && (
            <div className="br-switch">
              {(["kospi", "kosdaq"] as const).map((k) => (
                <button
                  type="button"
                  key={k}
                  aria-pressed={board === k}
                  onClick={() => {
                    clearSector("");
                    choose(k);
                  }}
                >
                  {title(k, L)}
                </button>
              ))}
            </div>
          )}
          {!x && (
            <button className="br-skip" onClick={() => jump(both ? "d2-front" : "breadth-scanner")}>
              {both ? L("시장 요약", "Summary") : L("시장 스캐너", "Scanner")} ↓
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
      {x ? (
        <Detail q={x} board={board} m={m} />
      ) : both ? (
        <Comparison a={a} b={b} />
      ) : (
        <Home
          key={board + initialSector}
          m={m}
          initialSector={m.sectors.some((s) => s.name === initialSector) ? initialSector : ""}
        />
      )}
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
