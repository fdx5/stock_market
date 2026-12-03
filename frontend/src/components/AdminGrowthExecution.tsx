import { useState } from "react";
import type { GrowthControl } from "../adminApi";
import AdminGrowthUtm from "./AdminGrowthUtm";

const n = (v: number | null | undefined) => v == null ? "—" : v.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
const SOURCES = ["threads", "x", "bluesky", "naver_blog", "kakaotalk"];

export default function AdminGrowthExecution({ data }: { data: GrowthControl }) {
  const plan = data.acquisition;
  const [source, setSource] = useState("threads");
  const [variant, setVariant] = useState("a");
  const [status, setStatus] = useState("");
  const day = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  if (!plan) return <p className="gc-empty">서버에서 성장 실행 집계를 준비하고 있습니다.</p>;
  return <>
    <section className="gc-panel gc-acquisition">
      <header className="gc-panel-head"><div><span className="gc-label">GROWTH EXECUTION</span><h2>현재 기준 20배 실행 목표</h2></div><span className="gc-sub">실행 시작 {plan.started_at} · 고정 기준</span></header>
      <div className="gc-channel-cards">
        <article><span>출발 기준 / 일</span><strong>{n(plan.baseline)}</strong><small>{plan.baseline_from} ~ {plan.baseline_to} · 검증 {plan.baseline_days}/7일</small></article>
        <article><span>20배 목표 / 일</span><strong>{n(plan.target_daily)}</strong><small>기준값 × 20</small></article>
        <article><span>최근 완료 7일 / 일</span><strong>{n(plan.current)}</strong><small>{plan.current_from} ~ {plan.current_to} · 검증 {plan.current_days}/7일</small></article>
        <article><span>현재 배수 / 추가 필요</span><strong>{plan.multiplier == null ? "—" : `${plan.multiplier}배`}</strong><small>하루 {n(plan.gap)}세션 추가 필요</small></article>
      </div>
      <p className="gc-hint">봇·자동화 의심을 제외한 세션 기준이며 사람 수와 다릅니다. 7일이 모두 검증돼야 기준·현재 평균을 표시합니다. 기존 목표 이력은 보존합니다. 이번 실행 목표는 12월 3일 이전 7일로 고정되며, 검증 일정은 20배 달성 보장이 아닙니다.</p>
      <div className="gc-checks">{plan.milestones.map(m => <article className="gc-check gc-check--info" key={m.day}><i>{m.day}</i><b>{m.title}</b><p>{m.action}</p></article>)}</div>
    </section>
    <AdminGrowthUtm data={data} />
    <section className="gc-panel">
      <header className="gc-panel-head"><div><span className="gc-label">REACH EVIDENCE</span><h2>실제 게시 성과 · 목표 달성 근거</h2></div></header>
      <p className="gc-hint">현재 20배 달성을 뒷받침하는 유입 확장 실측은 없습니다. 게시 성공·UTM 적용은 방문 증가의 증거가 아닙니다. 아래 플랫폼 수치는 사이트 도착 세션과 다르며, 비용·신규 방문당 단가 자료도 아직 없습니다.</p>
      {data.link_audit?.performance && <><p className="gc-sub">플랫폼 집계 기간 {data.link_audit.performance.from.slice(0, 10)} ~ {data.link_audit.performance.to.slice(0, 10)} UTC · 시점별 점검 자료, 자동 갱신 아님</p><div className="gc-table-wrap"><table className="gc-table"><thead><tr><th>플랫폼</th><th>게시 수</th><th>노출</th><th>조회</th><th>플랫폼 클릭</th><th>갱신 시각 KST</th></tr></thead><tbody>{Object.entries(data.link_audit.performance.channels).map(([platform, p]) => <tr key={platform}><td>{platform}</td><td>{n(p.values.postCount)}</td><td>{n(p.values.impressions)}</td><td>{n(p.values.views)}</td><td>{n(p.values.clicks)}</td><td>{p.updated_at ? new Date(p.updated_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : "미제공"}</td></tr>)}</tbody></table></div></>}
      <p className="gc-hint">—는 미제공이며 0이 아닙니다. X의 클릭은 게시물 또는 링크 클릭을 포함해 사이트 방문과 동일하지 않습니다. 노출·조회는 고유 인원 수가 아니며 최신 데이터가 약 24시간 지연될 수 있습니다.</p>
      <p className="gc-hint">확대 조건: 같은 기간의 채널별 실제 도착 세션과 신규 브라우저 증가가 확인되어야 합니다. 이어보기율, 도착 수, 필요 추가 유입을 함께 비교합니다. 자연 유입만으로 부족하면 광고·제휴의 도달 규모·비용·단가를 별도 실측해야 하며 집행 예산은 아직 정해지지 않았습니다.</p>
    </section>
    <section className="gc-panel gc-acquisition">
      <header className="gc-panel-head"><div><span className="gc-label">FOCUS & EXPERIMENTS</span><h2>핵심 도착 페이지 · 홍보 문안과 측정 링크</h2></div></header>
      <p className="gc-hint">최근 완료 7일의 일별 상위 랜딩 집계입니다. 표 밖의 페이지는 누락될 수 있습니다. 이어보기는 2페이지 이상 탐색한 세션이며 실제 도구 이용·재방문과는 구분합니다.</p>
      <div className="gc-table-wrap"><table className="gc-table"><thead><tr><th>도착 페이지</th><th>유입 세션</th><th>이어보기</th><th>이어보기 비율</th></tr></thead><tbody>{plan.focus.map(f => <tr key={f.key}><td><a href={f.path} target="_blank" rel="noreferrer">{f.label}</a></td><td>{n(f.sessions)}</td><td>{n(f.continued_sessions)}</td><td>{f.continuation_rate == null ? "—" : `${f.continuation_rate}%`}</td></tr>)}</tbody></table></div>
      <div className="gc-utm-builder"><label>게시 플랫폼<select value={source} onChange={e => setSource(e.target.value)}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></label><label>소재 구분<select value={variant} onChange={e => setVariant(e.target.value)}><option value="a">A · 질문형</option><option value="b">B · 확인할 정보</option></select></label></div>
      <div className="gc-grid2">{plan.focus.map(f => {
        const url = new URL(f.path, "https://kospimap.com");
        url.searchParams.set("utm_source", source);
        url.searchParams.set("utm_medium", source === "naver_blog" ? "blog" : source === "kakaotalk" ? "share" : "social");
        url.searchParams.set("utm_campaign", `sprint_${f.key}_${variant}-${day}`);
        const text = `${variant === "a" ? f.caption : `${f.label}: 데이터의 기준 시점과 함께 직접 확인하세요.`}\n${url.href}`;
        return <article key={f.key}><h3>{f.label}</h3><textarea className="gc-draft" aria-label={`${f.label} 홍보 문안`} readOnly value={text} onFocus={e => e.currentTarget.select()} /><button type="button" className="gc-btn" onClick={async () => { try { await navigator.clipboard.writeText(text); setStatus(`${f.label} 문안을 복사했습니다.`); } catch { setStatus("문안 전체를 선택해 직접 복사해 주세요."); } }}>문안·측정 링크 복사</button></article>;
      })}</div>
      <p role="status">{status}</p>
      <p className="gc-hint">복사만으로 게시되지 않습니다. 동일 기간·플랫폼의 소재를 비교하세요. 게시 횟수·노출수 자료가 없으므로 CTR이나 통계적 우승은 계산하지 않습니다.</p>
      <h3>실험 링크 유입 성과</h3>
      {plan.campaigns.length ? <div className="gc-table-wrap"><table className="gc-table"><thead><tr><th>플랫폼</th><th>실험 태그</th><th>유입</th><th>이어보기</th></tr></thead><tbody>{plan.campaigns.map(c => <tr key={`${c.source}|${c.medium}|${c.campaign}`}><td>{c.source}</td><td>{c.campaign}</td><td>{n(c.sessions)}</td><td>{n(c.continued_sessions)}</td></tr>)}</tbody></table></div> : <p className="gc-empty">아직 수집된 sprint_ 실험 링크 유입이 없습니다. 현재 일자 유입은 완료 일 집계 이후 반영됩니다.</p>}
    </section>
    <section className="gc-panel"><h2>검색 노출 · 재방문 확인</h2><p className="gc-hint">검색 채널 유입·랜딩 성과와 고유 브라우저는 기존 유입·채널 탭과 일별 원장에서 확인합니다. Search Console의 노출·클릭·검색어와 정확한 재방문 코호트는 현재 연결되지 않아 이 화면에서 성과로 추정하지 않습니다. 검색 노출이 있는 페이지의 클릭과 실제 이용을 함께 확인한 뒤 제목·본문을 개선합니다.</p></section>
  </>;
}
