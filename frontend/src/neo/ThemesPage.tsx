import { Fragment, useEffect, useState } from "react";
import { api, type MoverTheme, type MoverThemeSummary } from "../api/client";
import StockLogo from "../components/StockLogo";
import { Link } from "../router";
import { reportHotIssue } from "../useActivityTracking";
import { useDocumentTitle } from "../useDocumentTitle";
import { NeoEmptyState, NeoSkeleton } from "./NeoComponents";
import AdZone, { InArticleAd, useMediaQuery } from "./AdZone";
import "./movers.css";
import "./themes.css";

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const dotDay = (iso: string) => iso.replace(/-/g, ".");
const report = (action: string, label = "") => reportHotIssue(`themes:${action}`, label);

function Move({ value }: { value: number }) {
  return <span className={`mv-move mv-move--sm ${value >= 0 ? "is-up" : "is-down"}`}><i aria-hidden="true">{value >= 0 ? "▲" : "▼"}</i>{Math.abs(value).toFixed(2)}%</span>;
}
function Logo({ code, name, size }: { code: string; name: string; size: number }) {
  return <span className="mv-logo" style={{ width: size, height: size }}><StockLogo code={code} name={name} className="mv-logo-img" /></span>;
}

/** 테마주 급등 이유 이력 — 저장된 국내 급등·급락 정리에서 모은 것만 보여줍니다. */
export default function ThemesPage({ slug }: { slug?: string }) {
  const [list, setList] = useState<MoverThemeSummary[] | null>(null);
  const [data, setData] = useState<MoverTheme | null>(null);
  const [failed, setFailed] = useState(false);
  const phone = useMediaQuery("(max-width: 767px)");
  useDocumentTitle(data ? `${data.name} 관련주·급등 이유 날짜별 정리 | KOSPIMAP`
    : slug ? document.title : "테마주 급등 이유, 언제 왜 올랐나 | KOSPIMAP");
  useEffect(() => {
    let live = true;
    api.moverThemes().then(r => { if (live) setList(r.themes); }).catch(() => { if (live && !slug) setFailed(true); });
    if (slug) api.moverTheme(slug).then(r => { if (live) setData(r); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [slug]);

  const tabs = !!list?.length && <nav className="th-tabs" aria-label="테마 선택">
    <Link to="/themes" aria-current={!slug ? "page" : undefined}>전체</Link>
    {list.map(t => <Link key={t.slug} to={`/themes/${t.slug}`} aria-current={t.slug === slug ? "page" : undefined}>{t.name}</Link>)}
  </nav>;
  if (failed) return <main className="mv-page">{tabs}<NeoEmptyState title="테마 기록을 불러오지 못했습니다" error /></main>;
  if (slug ? !data : !list) return <main className="mv-page"><NeoSkeleton rows={8} /></main>;

  // In-article units: after the first day, then about every fourth card; five in all, none at the very end.
  const adAfter = new Set<string>();
  let since = 0;
  data?.days.forEach((day, d) => day.stocks.forEach((s, i) => {
    since += 1;
    const last = i === day.stocks.length - 1;
    const here = last ? (d === 0 || since >= 3) && d < data.days.length - 1 : i % 2 === 1 && since >= 4;
    if (here && adAfter.size < 5) { adAfter.add(`${day.day}:${s.code}`); since = 0; }
  }));
  return <main className="mv-page" lang="ko">
    {tabs}
    {!data ? <>
      <header className="mv-mast">
        <span className="mv-kicker"><i aria-hidden="true" />테마주 급등 이유</span>
        <h1 className="th-title">테마주 급등 이유, 언제 왜 올랐나</h1>
        <p className="mv-dek">급등·급락 정리에 오른 국내 종목을 테마별로 모았습니다. 날짜마다 움직인 종목과 이유, 근거 뉴스를 볼 수 있습니다.</p>
      </header>
      {list!.length === 0 && <NeoEmptyState title="아직 모인 기록이 적습니다">기록이 쌓이면 테마별로 정리합니다.</NeoEmptyState>}
      <AdZone kind="break" ready={list!.length > 0} />
      <div className="th-grid">{list!.map((t, i) => <Fragment key={t.slug}><Link to={`/themes/${t.slug}`} className="th-card" onClick={() => report("open", t.name)}>
        <b>{t.name}</b>
        <small>최근 {dotDay(t.updated)} · 상승 {t.up} · 하락 {t.down}</small>
        <span className="th-card-rows">{t.stocks.map(s => <span key={s.code}><Logo code={s.code} name={s.name} size={22} />{s.name}<Move value={s.change_pct} /></span>)}</span>
        <em>{t.stock_count}종목 · {t.day_count}일 기록</em>
      </Link>{phone && i === 3 && i < list!.length - 1 && <InArticleAd className="mv-ad" />}</Fragment>)}</div>
      {list!.length > 0 && !(phone && list!.length > 4) && <InArticleAd className="mv-ad" />}
    </> : <>
      <header className="mv-mast">
        <span className="mv-kicker"><i aria-hidden="true" />테마주 급등 이유</span>
        <p className="mv-stamp">최근 기록 {dotDay(data.updated)}</p>
        <h1>{data.name} 급등 이유와 관련주</h1>
        <p className="mv-dek">{data.name} 종목이 급등·급락 정리에 오른 {data.days.length}일의 기록입니다. 최근에는 {data.days[0].stocks[0].name}({pct(data.days[0].stocks[0].change_pct)}){data.days[0].stocks.length > 1 ? ` 등 ${data.days[0].stocks.length}종목이` : "이"} 움직였습니다.</p>
      </header>
      <section className="mv-themes th-stocks" aria-label="관련 종목">
        <h2>관련 종목 {data.stocks.length}</h2>
        <ul>{data.stocks.map(s => <li key={s.code}><Link to={`/stock/${s.code}`} onClick={() => report("stock", s.name)}>
          <Logo code={s.code} name={s.name} size={28} /><b>{s.name}</b><small>{s.days}일</small><Move value={s.best} /></Link></li>)}</ul>
        <p>숫자는 정리에 오른 날 수와 그중 가장 큰 등락률입니다.</p>
      </section>
      <AdZone kind="break" />
      {data.days.map(day => <Fragment key={day.day}><section className="th-day" aria-labelledby={`th-${day.day}`}>
        <h2 id={`th-${day.day}`} className="mv-split">{dotDay(day.day)}<small>상승 {day.up} · 하락 {day.down}</small></h2>
        <div className="th-moves">{day.stocks.map((s, i) => <Fragment key={s.code}><article className="mv-card">
          <header className="mv-card-head">
            <Logo code={s.code} name={s.name} size={40} />
            <div className="mv-card-id"><h3><Link to={`/stock/${s.code}`} onClick={() => report("stock", s.name)}>{s.name}</Link></h3>{s.theme && <span className="mv-tag">{s.theme}</span>}</div>
            <div className="mv-card-move"><Move value={s.change_pct} /></div>
          </header>
          <section className="mv-why"><h4>{s.change_pct >= 0 ? "왜 올랐을까" : "왜 내렸을까"}</h4><p>{s.reason}</p></section>
          {s.news.length > 0 && <section className="mv-news"><h4>관련 뉴스</h4><ul>{s.news.map(n =>
            <li key={n.url}><a href={n.url} target="_blank" rel="noopener noreferrer" onClick={() => report("news", s.name)}><span>{n.title}</span></a></li>)}</ul></section>}
          <nav className="mv-card-links"><Link to={`/stock/${s.code}`}>차트·수급</Link><Link to={`${s.path}#m-${s.code}`}>{s.slot_label} 정리 보기</Link></nav>
        </article>{i < day.stocks.length - 1 && adAfter.has(`${day.day}:${s.code}`) && <InArticleAd className="mv-ad" />}</Fragment>)}</div>
      </section>
      {adAfter.has(`${day.day}:${day.stocks[day.stocks.length - 1].code}`) && <InArticleAd className="mv-ad" />}</Fragment>)}
    </>}
    <nav className="mv-more" aria-label="더 보기"><Link to="/movers">오늘의 급등·급락 이유</Link><Link to="/hot-issues">오늘의 핫이슈</Link><Link to="/map">코스피 히트맵</Link></nav>
    <footer className="mv-foot"><p>이유는 공개 뉴스를 바탕으로 정리한 급등·급락 기록에서 가져왔습니다. 투자 판단의 근거가 아닌 참고 정보입니다.</p></footer>
  </main>;
}
