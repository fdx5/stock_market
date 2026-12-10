import { useEffect, useState } from "react";
import { AdminAuthError, authedGet } from "../adminApi";
import { navigate } from "../router";
import { startVisibilityAwareInterval } from "../pollVisibility";
import "./adminResearch.css";

type ClassRow = { class: string; label: string; views: number; sessions: number; devices: number };
type Visit = {
  at: string; session: string; owner: string | null; class: string; class_label: string; evidence: string[];
  arrival: string; arrival_label: string; from_path: string | null; referrer_host: string | null;
  source_kind: string; source_platform: string; source_program: string | null; source_evidence: string;
  device: string; user_agent: string | null; heatmaps_held: number;
};
type Data = {
  days: number; generated_at: string;
  rules: { class: string[]; arrival: string[] };
  classes: ClassRow[];
  arrivals: { arrival: string; label: string; views: number; sessions: number }[];
  sources: { kind: string; platform: string; views: number; sessions: number }[];
  from_paths: { path: string; views: number }[];
  devices: { device: string; sessions: number }[];
  trend: { day: string; views: number; sessions: number; devices: number; non_human: number }[];
  save_trend: { day: string; action: string; count: number; devices: number }[];
  holdings: { devices: number; heatmaps: number; stocks: number; deleted_in_period: number };
  by_index: { index: string; label: string; heatmaps: number; owners: number; stocks: number }[];
  top_stocks: { market: string; code: string; name: string; devices: number }[];
  heatmaps: { owner: string; heatmap_id: string; index_label: string; name: string; codes: { code: string; name: string }[]; stock_count: number; updated_at: string }[];
  changes: { at: string; owner: string; heatmap_id: string; action: string; index_label: string; name: string; stock_count: number; class: string }[];
  recent: Visit[];
};

const KIND: Record<string, string> = {
  direct: "직접 방문", search: "검색", sns_auto: "자동 SNS 게시물", sns_tagged: "SNS(태그 링크)", naver_blog: "네이버 블로그",
  share: "공유 링크", community: "커뮤니티·SNS", ai: "AI 서비스", referral: "외부 사이트", email: "이메일·알림",
};
const ACTION: Record<string, string> = { create: "생성", update: "수정", delete: "삭제" };
const DEVICE: Record<string, string> = { mobile: "모바일", desktop: "PC", tablet: "태블릿" };
const kst = (iso: string) => new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const n = (v: number) => v.toLocaleString("ko-KR");

export default function AdminMyHeatmapPanel() {
  const [days, setDays] = useState(7), [revision, refresh] = useState(0);
  const [result, setResult] = useState<Data | null>(null), [error, setError] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  useEffect(() => {
    let alive = true, pending = false;
    const load = async () => {
      if (pending) return; pending = true;
      try { const data = await authedGet<Data>(`/my-heatmap/stats?days=${days}`); if (alive) { setResult(data); setError(""); } }
      catch (e) { if (alive) { if (e instanceof AdminAuthError) navigate("/admin"); else setError(e instanceof Error ? e.message : "나만의 히트맵 통계를 불러오지 못했습니다."); } }
      finally { pending = false; }
    };
    void load(); const stop = startVisibilityAwareInterval(() => void load(), 120_000);
    return () => { alive = false; stop(); };
  }, [days, revision]);
  const data = result?.days === days ? result : null;
  const human = data?.classes.find(c => c.class === "human");
  const nonHuman = data ? data.classes.filter(c => c.class !== "human").reduce((s, c) => s + c.views, 0) : 0;
  const saves = (action: string) => data ? data.save_trend.filter(r => r.action === action).reduce((s, r) => s + r.count, 0) : 0;
  const saveByDay = new Map<string, Record<string, number>>();
  data?.save_trend.forEach(r => saveByDay.set(r.day, { ...(saveByDay.get(r.day) ?? {}), [r.action]: r.count }));
  const visits = data ? data.recent.filter(r => classFilter === "all" || r.class === classFilter) : [];

  return <section className="admin-panel ars-panel" aria-label="나만의 히트맵 분석">
    <header className="ars-head"><div><small>MY HEATMAP / 방문·저장 데이터</small><h2>나만의 히트맵 · 방문자와 저장된 히트맵</h2>
      <p>페이지 진입마다 사람/봇/자동화 판정과 그 근거, 진입 방식, 세션 유입 경로를 남기고, 기기별(익명 ID) 저장 히트맵을 추가 기록 방식으로 보관합니다.</p></div>
      <div className="ars-controls"><label>기간<select value={days} onChange={e => setDays(Number(e.target.value))}>{[1, 7, 30, 90].map(d => <option key={d} value={d}>최근 {d}일</option>)}</select></label>
        <button type="button" onClick={() => refresh(v => v + 1)}>새로고침</button><a href="/my-heatmap" target="_blank" rel="noopener">페이지 열기 ↗</a></div></header>
    {error && <p role="alert">{error}</p>}{!data && !error && <p role="status">통계 불러오는 중…</p>}
    {data && <>
      <div className="ars-metrics">{([
        ["사람 페이지 진입", human?.views ?? 0], ["사람 방문 세션", human?.sessions ?? 0], ["사람 방문 기기", human?.devices ?? 0],
        ["봇·자동화·의심 진입(제외)", nonHuman], ["히트맵 보유 기기(현재)", data.holdings.devices], ["저장된 히트맵(현재)", data.holdings.heatmaps],
        ["담긴 종목 수(현재)", data.holdings.stocks], ["기간 내 생성·수정", saves("create") + saves("update")], ["기간 내 삭제", data.holdings.deleted_in_period],
      ] as [string, number][]).map(([name, value]) => <article key={name}><small>{name}</small><strong>{n(value)}</strong></article>)}</div>
      <p className="ars-note">한국시간 기준 · 요약 수치는 "사람" 판정만 셉니다. 기기 = 브라우저 저장소의 익명 ID(개인정보 없음). 보유 현황은 기간과 무관한 전체 최신 상태입니다.</p>

      <div className="ars-split">
        <div className="ars-table"><table><caption>트래픽 구분 (전체 진입)</caption><thead><tr><th>판정</th><th>진입</th><th>세션</th><th>기기</th></tr></thead>
          <tbody>{data.classes.map(c => <tr key={c.class}><th>{c.label}</th><td>{n(c.views)}</td><td>{n(c.sessions)}</td><td>{n(c.devices)}</td></tr>)}</tbody></table></div>
        <div className="ars-table"><table><caption>판정 규칙 (위에서부터 먼저 적용)</caption><tbody>
          {data.rules.class.map(r => <tr key={r}><td style={{ whiteSpace: "normal" }}>{r}</td></tr>)}
          {data.rules.arrival.map(r => <tr key={r}><td style={{ whiteSpace: "normal" }}>{r}</td></tr>)}</tbody></table></div>
      </div>

      <div className="ars-split">
        <div className="ars-table"><table><caption>진입 방식 (사람)</caption><thead><tr><th>방식</th><th>진입</th><th>세션</th></tr></thead>
          <tbody>{data.arrivals.map(a => <tr key={a.arrival}><th>{a.label}</th><td>{n(a.views)}</td><td>{n(a.sessions)}</td></tr>)}</tbody></table>{!data.arrivals.length && <p>기록이 없습니다.</p>}</div>
        <div className="ars-table"><table><caption>사이트 내 이동 · 직전 페이지 (사람)</caption><thead><tr><th>직전 페이지</th><th>진입</th></tr></thead>
          <tbody>{data.from_paths.map(p => <tr key={p.path}><th>{p.path}</th><td>{n(p.views)}</td></tr>)}</tbody></table>{!data.from_paths.length && <p>기록이 없습니다.</p>}</div>
      </div>

      <div className="ars-split">
        <div className="ars-table"><table><caption>세션 유입 경로 (세션 첫 페이지의 utm·referrer 기준, 사람)</caption><thead><tr><th>유형</th><th>플랫폼</th><th>진입</th><th>세션</th></tr></thead>
          <tbody>{data.sources.map(s => <tr key={s.kind + s.platform}><th>{KIND[s.kind] ?? s.kind}</th><td>{s.platform}</td><td>{n(s.views)}</td><td>{n(s.sessions)}</td></tr>)}</tbody></table>{!data.sources.length && <p>기록이 없습니다.</p>}</div>
        <div className="ars-table"><table><caption>기기 유형 (사람 세션)</caption><thead><tr><th>기기</th><th>세션</th></tr></thead>
          <tbody>{data.devices.map(d => <tr key={d.device}><th>{DEVICE[d.device] ?? d.device}</th><td>{n(d.sessions)}</td></tr>)}</tbody></table>{!data.devices.length && <p>기록이 없습니다.</p>}</div>
      </div>

      <div className="ars-table"><table><caption>일별 추이</caption><thead><tr><th>날짜</th><th>사람 진입</th><th>사람 세션</th><th>사람 기기</th><th>제외(봇 등)</th><th>생성</th><th>수정</th><th>삭제</th></tr></thead>
        <tbody>{data.trend.map(r => { const s = saveByDay.get(r.day) ?? {}; return <tr key={r.day}><th>{r.day}</th><td>{n(r.views)}</td><td>{n(r.sessions)}</td><td>{n(r.devices)}</td><td>{n(r.non_human)}</td><td>{n(s.create ?? 0)}</td><td>{n(s.update ?? 0)}</td><td>{n(s.delete ?? 0)}</td></tr>; })}</tbody></table>
        {!data.trend.length && <p>선택 기간에 기록이 없습니다.</p>}</div>

      <div className="ars-split">
        <div className="ars-table"><table><caption>지수별 저장 현황 (현재, 사람)</caption><thead><tr><th>지수</th><th>히트맵</th><th>기기</th><th>담긴 종목</th></tr></thead>
          <tbody>{data.by_index.map(b => <tr key={b.index}><th>{b.label}</th><td>{n(b.heatmaps)}</td><td>{n(b.owners)}</td><td>{n(b.stocks)}</td></tr>)}</tbody></table>{!data.by_index.length && <p>저장된 히트맵이 없습니다.</p>}</div>
        <div className="ars-table"><table><caption>많이 담긴 종목 TOP 50 (담은 기기 수)</caption><thead><tr><th>종목</th><th>시장</th><th>기기</th></tr></thead>
          <tbody>{data.top_stocks.map(s => <tr key={s.market + s.code}><th>{s.name}<small>{s.code}</small></th><td>{s.market === "kr" ? "국내" : "미국"}</td><td>{n(s.devices)}</td></tr>)}</tbody></table>{!data.top_stocks.length && <p>기록이 없습니다.</p>}</div>
      </div>

      <details className="ars-recent" open><summary>저장된 히트맵 {n(data.heatmaps.length)}개 (최근 수정순, 최대 300)</summary>
        <div className="ars-table"><table><thead><tr><th>수정 시각</th><th>기기</th><th>지수</th><th>이름</th><th>종목 수</th><th>담긴 종목</th></tr></thead>
          <tbody>{data.heatmaps.map(h => <tr key={h.owner + h.heatmap_id}><td>{kst(h.updated_at)}</td><td><code>{h.owner}</code></td><td>{h.index_label}</td><th>{h.name}</th><td>{h.stock_count}</td>
            <td style={{ whiteSpace: "normal", minWidth: 280 }}>{h.codes.slice(0, 40).map(c => c.name).join(", ")}{h.codes.length > 40 ? ` 외 ${h.codes.length - 40}` : ""}</td></tr>)}</tbody></table></div></details>

      <details className="ars-recent"><summary>저장 변경 로그 {n(data.changes.length)}건</summary>
        <div className="ars-table"><table><thead><tr><th>한국시간</th><th>기기</th><th>동작</th><th>지수</th><th>이름</th><th>종목 수</th><th>판정</th></tr></thead>
          <tbody>{data.changes.map((c, i) => <tr key={i}><td>{kst(c.at)}</td><td><code>{c.owner}</code></td><td>{ACTION[c.action] ?? c.action}</td><td>{c.index_label}</td><td>{c.name}</td><td>{c.stock_count}</td><td>{c.class}</td></tr>)}</tbody></table></div></details>

      <details className="ars-recent" open><summary>방문 근거 로그 {n(visits.length)}건 (최근 300건 중)</summary>
        <label className="ars-note" style={{ display: "inline-flex", gap: 8, alignItems: "center", marginTop: 10 }}>판정 필터
          <select value={classFilter} onChange={e => setClassFilter(e.target.value)}><option value="all">전체</option>{data.classes.map(c => <option key={c.class} value={c.class}>{c.label}</option>)}</select></label>
        <div className="ars-table"><table><thead><tr><th>한국시간</th><th>세션·기기</th><th>판정</th><th>판정 근거</th><th>진입 방식</th><th>세션 유입</th><th>유입 근거</th><th>기기</th><th>보유</th><th>User-Agent</th></tr></thead>
          <tbody>{visits.map((r, i) => <tr key={i}><td>{kst(r.at)}</td><td><code>{r.session}</code><small>{r.owner ?? "기기 ID 없음"}</small></td><td>{r.class_label}</td>
            <td style={{ whiteSpace: "normal", minWidth: 220 }}>{r.evidence.map(e => <small key={e}>{e}</small>)}</td>
            <td>{r.arrival_label}{r.from_path && <small>← {r.from_path}</small>}{r.referrer_host && <small>{r.referrer_host}</small>}</td>
            <td>{KIND[r.source_kind] ?? r.source_kind}<small>{r.source_platform}{r.source_program ? ` · ${r.source_program}` : ""}</small></td>
            <td style={{ whiteSpace: "normal", minWidth: 200 }}><small>{r.source_evidence}</small></td><td>{r.device}</td><td>{r.heatmaps_held}</td>
            <td style={{ whiteSpace: "normal", minWidth: 260, maxWidth: 420 }}><small>{r.user_agent ?? "—"}</small></td></tr>)}</tbody></table></div></details>
    </>}
  </section>;
}
