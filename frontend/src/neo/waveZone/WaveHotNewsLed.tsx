import { useEffect, useMemo, useRef, useState } from "react";
import { api, type HotIssueEdition, type HotIssueStory } from "../../api/client";
import { reportHotIssue } from "../../useActivityTracking";

const CATEGORY: Record<string, string> = {
  global: "글로벌", korea: "국내", macro: "거시경제", policy: "정책", earnings: "실적", geopolitics: "지정학",
  tech: "기술", commodity: "원자재", fx: "환율", crypto: "가상자산",
};
const IMPACT_CLASS: Record<string, string> = { 호재: "is-good", 악재: "is-bad", 중립: "is-neutral", 혼재: "is-mixed" };
const MOOD: Record<string, [string, string]> = { "risk-on": ["위험선호", "is-good"], "risk-off": ["위험회피", "is-bad"], mixed: ["혼조", "is-mixed"] };
const LANG: Record<string, string> = { ko: "국내", en: "영문", ja: "일문", zh: "중문", other: "해외" };
const REFRESH_MS = 5 * 60 * 1000;

let cachedCurrent: HotIssueEdition | null = null;

const grouped = (v: string) => /^-?\d{4,}(\.\d+)?$/.test(v) ? Number(v).toLocaleString("en-US", { maximumFractionDigits: 4 }) : v;
const time = (iso?: string) => iso ? iso.slice(11, 16) : "";
const day = (iso?: string) => iso ? iso.slice(0, 10).replace(/-/g, ".") : "";

function Importance({ value }: { value: number }) {
  return (
    <span className="wz-hi-importance" role="img" aria-label={`중요도 ${value}/5`}>
      {[1, 2, 3, 4, 5].map(n => <i key={n} className={n <= value ? "is-on" : ""} />)}
    </span>
  );
}

function LedStoryMedia({ story }: { story: HotIssueStory }) {
  const [play, setPlay] = useState(false);
  if (story.video) {
    const v = story.video;
    return (
      <figure className="wz-hi-media wz-hi-media--video">
        {play ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${v.youtube_id}?autoplay=1&rel=0`}
            title={v.title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
        ) : (
          <button
            type="button"
            className="wz-hi-video-poster"
            onClick={() => { setPlay(true); reportHotIssue(`wave-video:${story.id}`, v.title); }}
            aria-label={`영상 재생: ${v.title}`}
          >
            <img src={`https://i.ytimg.com/vi/${v.youtube_id}/hqdefault.jpg`} alt="" loading="lazy" />
            <span className="wz-hi-play" aria-hidden="true" />
          </button>
        )}
        <figcaption>▶ {v.title}{v.channel && <> · {v.channel}</>}</figcaption>
      </figure>
    );
  }
  if (story.image) {
    const img = story.image;
    return (
      <figure className="wz-hi-media">
        <img src={img.url} alt={img.alt} loading="lazy" referrerPolicy="no-referrer" />
        <figcaption>
          {img.alt}
          {(img.credit || img.license) && (
            <> · <a href={img.source_url || img.url} target="_blank" rel="noopener noreferrer">{[img.credit, img.license].filter(Boolean).join(", ")}</a></>
          )}
        </figcaption>
      </figure>
    );
  }
  return null;
}

function LedStory({ story, lead = false }: { story: HotIssueStory; lead?: boolean }) {
  const [open, setOpen] = useState(lead || story.importance >= 4);
  return (
    <article className={`wz-hi-story${lead ? " is-lead" : ""}`} data-story-id={story.id}>
      <div className="wz-hi-rank" aria-hidden="true">{String(story.rank).padStart(2, "0")}</div>
      <div className="wz-hi-story-main">
        <div className="wz-hi-meta">
          <span className={`wz-hi-impact ${IMPACT_CLASS[story.impact] ?? "is-neutral"}`}>{story.impact}</span>
          <span className="wz-hi-tag">{story.region === "korea" ? "국내" : "해외"} · {CATEGORY[story.category] ?? story.category}</span>
          <Importance value={story.importance} />
        </div>
        <h3>{story.title}</h3>
        {story.original_title && <p className="wz-hi-original" lang="en"><span>원문</span>{story.original_title}</p>}
        <p className="wz-hi-summary">{story.summary}</p>
        {(story.image || story.video) && <div className="wz-hi-media-wrap"><LedStoryMedia story={story} /></div>}
        {open ? (
          <div className="wz-hi-body">
            {story.body.map((p, i) => <p key={i}>{p}</p>)}
            {story.why_it_matters && (
              <aside className="wz-hi-why">
                <b>왜 중요한가</b>
                <p>{story.why_it_matters}</p>
              </aside>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="wz-hi-more"
            onClick={() => { setOpen(true); reportHotIssue(`wave-open:${story.id}`, story.title); }}
          >
            자세히 읽기 <span aria-hidden="true">↓</span>
          </button>
        )}
        {story.affected.length > 0 && (
          <ul className="wz-hi-affected" aria-label="관련 종목">
            {story.affected.map(a => {
              const chip = (
                <>
                  <i className={`is-${a.direction}`} aria-hidden="true">{a.direction === "up" ? "▲" : a.direction === "down" ? "▼" : "◆"}</i>
                  {a.name}
                </>
              );
              return (
                <li key={a.name}>
                  {a.code ? (
                    <a
                      href={`/stock/${encodeURIComponent(a.code)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => reportHotIssue(`wave-stock:${a.code}`, a.name)}
                    >
                      {chip}
                    </a>
                  ) : <span>{chip}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {story.sources.length > 0 && (
          <ul className="wz-hi-sources" aria-label="출처">
            {story.sources.map(s => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer" onClick={() => reportHotIssue(`wave-source:${story.id}`, s.publisher)}>
                  <b>{s.publisher}</b>
                  <span>{s.title}</span>
                  {s.language !== "ko" && <em>{LANG[s.language] ?? "해외"} · 번역 요약</em>}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

export interface WaveHotNewsLedProps {
  active: boolean;
  focused: boolean;
  onToggleFocus: () => void;
  lang: "ko" | "en";
}

export default function WaveHotNewsLed({ active, focused, onToggleFocus, lang }: WaveHotNewsLedProps) {
  const [slotReq, setSlotReq] = useState<{ day: string; hhmm: string } | null>(null);
  const [data, setData] = useState<HotIssueEdition | null>(() => cachedCurrent);
  const [homeSlots, setHomeSlots] = useState<HotIssueEdition["today_slots"]>(cachedCurrent?.today_slots);
  const [loading, setLoading] = useState(!cachedCurrent);
  const [failed, setFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    let live = true;
    const load = () => {
      setLoading(prev => prev || !data);
      const req = slotReq ? api.hotIssueSlot(slotReq.day, slotReq.hhmm) : api.hotIssues();
      req
        .then(value => {
          if (!slotReq) {
            cachedCurrent = value;
            if (value.today_slots) setHomeSlots(value.today_slots);
          }
          if (!live) return;
          setData(value);
          setFailed(false);
          setLoading(false);
        })
        .catch(() => {
          if (!live) return;
          setFailed(true);
          setLoading(false);
        });
    };
    load();
    const timer = slotReq ? undefined : window.setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [active, slotReq]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [slotReq]);

  const tally = useMemo(() => {
    const out: Record<string, number> = { 호재: 0, 악재: 0, 중립: 0, 혼재: 0 };
    data?.stories.forEach(s => { out[s.impact] = (out[s.impact] ?? 0) + 1; });
    return out;
  }, [data]);

  const scrollToStory = (id: string) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const target = scroller.querySelector<HTMLElement>(`[data-story-id="${CSS.escape(id)}"]`);
    if (!target) return;
    const top = target.offsetTop - 12;
    scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };

  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const mood = data?.mood?.tone ? MOOD[data.mood.tone] : undefined;
  const [lead, ...rest] = data?.stories ?? [];
  const slots = homeSlots ?? data?.today_slots ?? [];

  return (
    <div
      className="wz-led-news-inner"
      lang="ko"
      onWheel={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      onTouchStart={e => e.stopPropagation()}
      onTouchMove={e => e.stopPropagation()}
    >
      <div className="wz-led-news-bar">
        <div className="wz-led-news-brand">
          <span className="wz-led-dot" aria-hidden="true" />
          <strong>{L("오늘의 핫 뉴스", "TODAY'S HOT NEWS")}</strong>
          {data?.slot && <span className="wz-led-stamp">{day(data.slot)} {data.slot_label}판</span>}
        </div>
        <div className="wz-led-news-actions">
          {slots.length > 0 && (
            <nav className="wz-led-editions" aria-label="핫이슈 판 선택">
              <button
                type="button"
                className={!slotReq ? "is-active" : ""}
                onClick={() => setSlotReq(null)}
              >
                최신
              </button>
              {slots.map(s => {
                const d = s.slot.slice(0, 10);
                const hhmm = s.label.replace(":", "");
                const isCurrent = slotReq?.day === d && slotReq?.hhmm === hhmm;
                return (
                  <button
                    key={s.slot}
                    type="button"
                    disabled={!s.published}
                    className={isCurrent ? "is-active" : ""}
                    onClick={() => {
                      setSlotReq({ day: d, hhmm });
                      reportHotIssue(`wave-edition:${s.label}`, `${s.label}판`);
                    }}
                  >
                    {s.label}
                  </button>
                );
              })}
            </nav>
          )}
          <button
            type="button"
            className={`wz-led-action${focused ? " is-active" : ""}`}
            onClick={onToggleFocus}
            aria-pressed={focused}
            title={focused ? L("3D LED 창으로 복귀", "Return to 3D LED window") : L("투명 전체 창으로 읽기", "Expand transparent LED reader")}
          >
            {focused ? L("3D 창", "3D LED") : L("확대 읽기", "Expand")}
          </button>
          <a href="/hot-issues" target="_blank" rel="noopener noreferrer" className="wz-led-ext" title={L("오늘의 핫이슈 페이지로 새 창 이동", "Open full Hot Issues page in new tab")}>
            {L("원본 ↗", "Page ↗")}
          </a>
        </div>
      </div>

      <div className="wz-led-news-scroll" ref={scrollRef}>
        {loading && !data ? (
          <div className="wz-hi-state">{L("오늘의 핫 뉴스 불러오는 중…", "Loading today's hot news…")}</div>
        ) : failed && !data ? (
          <div className="wz-hi-state">
            <p>{L("핫 뉴스를 불러오지 못했습니다.", "Failed to load hot news.")}</p>
            <button type="button" className="wz-hi-more" onClick={() => setSlotReq(prev => prev ? { ...prev } : null)}>
              {L("다시 시도", "Retry")}
            </button>
          </div>
        ) : !data || !data.stories.length ? (
          <div className="wz-hi-state">
            <p>{L("첫 판을 준비하고 있습니다.", "Preparing the next edition.")}</p>
            {data?.next_update && <small>07:00 · 12:00(평일) · 22:00 발행 · 다음 갱신 {time(data.next_update)}</small>}
          </div>
        ) : (
          <div className="wz-hi-content">
            <header className="wz-hi-mast">
              <div className="wz-hi-mast-meta">
                <span className="wz-hi-kicker">TODAY&apos;S HOT ISSUES</span>
                <span className="wz-hi-edition-info">
                  <b>{day(data.slot)} {data.slot_label}판</b>
                  {!slotReq && data.next_update && (
                    <> · 다음 갱신 {day(data.next_update) !== day(data.latest_slot) ? "내일 " : ""}{time(data.next_update)}</>
                  )}
                  {!slotReq && data.is_latest === false && <em className="wz-hi-late"> · 최신 판 준비 중</em>}
                </span>
              </div>
              <h2>{data.headline}</h2>
              {data.dek && <p className="wz-hi-dek">{data.dek}</p>}
              <div className="wz-hi-mood-row">
                {mood && (
                  <span className={`wz-hi-mood ${mood[1]}`}>
                    <b>{mood[0]}</b>
                    <span>{data.mood?.summary}</span>
                  </span>
                )}
                <span className="wz-hi-tally" aria-label="이슈 성격 분포">
                  {(["호재", "악재", "혼재", "중립"] as const).filter(k => tally[k]).map(k => (
                    <span key={k} className={IMPACT_CLASS[k]}>{k} {tally[k]}</span>
                  ))}
                </span>
              </div>
              {!!data.key_numbers?.length && (
                <dl className="wz-hi-numbers">
                  {data.key_numbers.map(n => {
                    const tone = /^[+▲]/.test(n.change) ? "is-up" : /^[-−▼]/.test(n.change) ? "is-down" : "";
                    return (
                      <div key={n.label}>
                        <dt>{n.label}</dt>
                        <dd><b>{grouped(n.value)}</b><span className={tone}>{n.change}</span></dd>
                        {n.note && <small>{n.note}</small>}
                      </div>
                    );
                  })}
                </dl>
              )}
            </header>

            <div className="wz-hi-layout">
              <div className="wz-hi-stories">
                {lead && <LedStory story={lead} lead />}
                {rest.map(story => <LedStory key={story.id} story={story} />)}
              </div>
              <aside className="wz-hi-side">
                <section className="wz-hi-panel">
                  <h4>이번 판 이슈 ({data.stories.length})</h4>
                  <ol className="wz-hi-index">
                    {data.stories.map(s => (
                      <li key={s.id}>
                        <button type="button" onClick={() => scrollToStory(s.id)}>
                          <span className={`wz-hi-dot ${IMPACT_CLASS[s.impact]}`} aria-hidden="true" />
                          <span>{s.title}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
                {!!data.takeaways?.length && (
                  <section className="wz-hi-panel">
                    <h4>핵심 정리</h4>
                    <ul className="wz-hi-takeaways">
                      {data.takeaways.map((t, i) => <li key={i}>{t}</li>)}
                    </ul>
                  </section>
                )}
                {!!data.watchlist?.length && (
                  <section className="wz-hi-panel">
                    <h4>다음에 볼 일정</h4>
                    <ol className="wz-hi-watch">
                      {data.watchlist.map((w, i) => (
                        <li key={i}>
                          <time>{w.when}</time>
                          <b>{w.event}</b>
                          {w.note && <span>{w.note}</span>}
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
              </aside>
            </div>

            <footer className="wz-hi-foot">
              <p>국내외 언론의 공개 보도를 바탕으로 AI가 요약·번역해 매일 07:00, 22:00(KST)에, 장이 서는 평일에는 12:00에도 새로 정리합니다. 정확한 수치와 전문은 각 출처에서 확인하세요.</p>
              {data.generated_at && <p className="wz-hi-foot-meta">작성 {data.generated_at.replace("T", " ").slice(0, 16)} KST</p>}
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}
