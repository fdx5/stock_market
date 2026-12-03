import type { GrowthControl } from "../adminApi";

const n = (v: number | null | undefined) => v == null ? "—" : v.toLocaleString("ko-KR");
const pct = (v: number | null | undefined) => v == null ? "측정 대기" : `${v.toFixed(1)}%`;
const time = (v: string) => new Date(v).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });

export default function AdminGrowthUtm({ data }: { data: GrowthControl }) {
  const audit = data.link_audit;
  const quality = data.traffic?.tagging.quality;
  const recent = data.traffic?.tagging.recent;
  return <section className="gc-panel gc-acquisition">
    <header className="gc-panel-head"><div><span className="gc-label">UTM AUDIT</span><h2>게시 링크 적용률 · 방문 태그 식별률</h2></div></header>
    <div className="gc-grid2">
      <article><h3>실제 게시된 링크</h3><strong className="gc-acquisition-value">{audit ? pct(audit.links ? audit.complete / audit.links * 100 : null) : "점검 대기"}</strong>
        {audit ? <><p>{n(audit.complete)}/{n(audit.links)}개 링크에 source·medium·campaign 3종 확인</p>
          <p className="gc-sub">{audit.scope}<br />게시 기간 {time(audit.from)} ~ {time(audit.to)} KST<br />점검 {time(audit.checked_at)} KST · {audit.automatic ? "일일 자동 점검 결과" : "초기 실측 표본"}. 다음 점검은 기존 SNS 작업에서 매일 17시 KST에 시도합니다. 작업 지연·실패 시 이전 결과를 유지합니다.</p>
          <div className="gc-table-wrap"><table className="gc-table"><thead><tr><th>플랫폼</th><th>점검 게시물</th><th>3종 적용 링크</th></tr></thead><tbody>{Object.entries(audit.platforms).map(([name, p]) => <tr key={name}><td>{name}</td><td>{n(p.posts)}</td><td>{n(p.complete)}/{n(p.links)}</td></tr>)}</tbody></table></div>
          <p className="gc-hint">{audit.note}</p></> : <p>실제 게시물 점검 결과가 없습니다.</p>}
      </article>
      <article><h3>사이트 도착 시 실제 태그</h3><strong className="gc-acquisition-value">최근 완료 7일 {pct(recent?.share)}</strong>
        <p>선택 기간 {pct(quality?.share)} · 3종 완전 {n(quality?.complete)} · 일부 누락 {n(quality?.partial)} · 태그 없음 {n(quality?.missing)}</p>
        <p className="gc-hint">정밀 집계 {quality?.days ?? 0}/{quality?.range_days ?? 0}일{quality?.from ? ` · ${quality.from}부터` : ""}. 기존 집계 {n(quality?.legacy_sessions)}세션은 태그 원문을 복원할 수 없어 비율에서 제외합니다.</p>
        <p className="gc-hint">SNS·블로그·공유로 식별된 유입만 분모에 포함합니다. 출처가 지워진 직접 방문은 SNS인지 알 수 없습니다. 최근 7일에 정밀 집계된 날짜가 적으면 해당 날짜만의 비율입니다.</p>
      </article>
    </div>
    {!!quality?.platforms.length && <div className="gc-table-wrap"><table className="gc-table"><thead><tr><th>도착 플랫폼</th><th>3종 완전</th><th>일부 누락</th><th>태그 없음</th><th>완전 식별률</th></tr></thead><tbody>{quality.platforms.map(p => <tr key={p.platform}><td>{p.platform}</td><td>{n(p.complete)}</td><td>{n(p.partial)}</td><td>{n(p.missing)}</td><td>{pct(p.complete + p.partial + p.missing ? p.complete / (p.complete + p.partial + p.missing) * 100 : null)}</td></tr>)}</tbody></table></div>}
    <p className="gc-hint">게시 링크 적용률이 높아도 과거 링크·프로필·수동 공유, 앱의 URL 변경, 같은 탭의 최초 유입 유지에 따라 도착 식별률은 달라집니다. 낮은 비율만으로 자동 게시 누락이라고 판단하지 않습니다.</p>
  </section>;
}
