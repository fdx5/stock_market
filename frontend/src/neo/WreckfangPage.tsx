import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type Hls from "hls.js";
import { useLanguage } from "../i18n/LanguageContext";
import { setDeskBgmOn } from "../desk2/deskBgmStore";
import { WF_CARS, WF_CIRCUITS, WF_COMPARE, WF_DAYS, WF_FILM, WF_FILM_1080, WF_GAME, WF_LEAPS, WF_MEDIA, WF_STATS, wfClip, wfImage, type Shot, type Text } from "./wreckfangStory";
import "./wreckfang.css";

type T = (text: Text) => string;

function Pic({ name, alt, sizes = "(max-width: 760px) 100vw, 1100px", eager }: { name: string; alt: string; sizes?: string; eager?: boolean }) {
  return <img src={wfImage(name)} srcSet={`${wfImage(name, true)} 800w, ${wfImage(name)} 1600w`} sizes={sizes} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />;
}

/** Drag, tap or use the arrow keys to move the line between two pictures of the same spot. */
function Compare({ before, after, alt, labels, sizes }: { before: string; after: string; alt: string; labels: [string, string]; sizes?: string }) {
  const [at, setAt] = useState(50);
  return <div className="wf-compare" style={{ "--at": `${at}%` } as CSSProperties}>
    <Pic name={after} alt={`${alt} — ${labels[1]}`} sizes={sizes} />
    <div className="wf-compare-old"><Pic name={before} alt={`${alt} — ${labels[0]}`} sizes={sizes} /></div>
    <span className="wf-tag">{labels[0]}</span><span className="wf-tag wf-tag--now">{labels[1]}</span>
    <i aria-hidden="true" />
    <input type="range" min={0} max={100} value={at} onChange={event => setAt(+event.target.value)} aria-label={`${alt}: ${labels[0]} / ${labels[1]}`} />
  </div>;
}

/** Muted loop that only runs while it is on screen. */
function Clip({ name, poster, label }: { name: string; poster: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { if (el) el.controls = true; return; }
    const seen = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) el.play().catch(error => { if (error?.name === "NotAllowedError") el.controls = true; }); else el.pause(); }, { threshold: .35 });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return <video ref={ref} src={wfClip(name)} poster={wfImage(poster, true)} muted loop playsInline preload="none" aria-label={label} />;
}

function Film({ t }: { t: T }) {
  const video = useRef<HTMLVideoElement>(null), hls = useRef<Hls | null>(null), alive = useRef(true);
  const [started, setStarted] = useState(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; hls.current?.destroy(); }; }, []);
  const start = useCallback(() => {
    const el = video.current;
    if (!el || started) return;
    setStarted(true);
    setDeskBgmOn(false, false); // one soundtrack at a time
    const play = () => { el.play().catch(() => {}); };
    const plain = () => { hls.current?.destroy(); hls.current = null; const at = el.currentTime; el.src = wfClip("film-720"); el.currentTime = at; play(); };
    void import("hls.js").then(({ default: Player }) => {
      if (!alive.current) return;
      if (Player.isSupported()) {
        const player = hls.current = new Player({ autoStartLoad: false, maxBufferLength: 60, maxBufferSize: 120_000_000 });
        let stalls = 0;
        player.on(Player.Events.MANIFEST_PARSED, () => {
          // Always 1080p from the first frame; only a connection that keeps stalling goes back to automatic.
          player.loadLevel = player.levels.findIndex(level => level.height === 1080);
          player.startLoad();
          play();
        });
        player.on(Player.Events.ERROR, (_event, data) => { if (data.fatal) plain(); else if (data.details === Player.ErrorDetails.BUFFER_STALLED_ERROR && ++stalls === 3) player.loadLevel = -1; });
        player.loadSource(WF_FILM);
        player.attachMedia(el);
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) { el.onerror = () => { el.onerror = null; plain(); }; el.src = WF_FILM_1080; play(); }
      else plain();
    }).catch(plain);
  }, [started]);
  return <div className="wf-film" data-started={started || undefined}>
    <video ref={video} controls={started} playsInline preload="none" aria-label={t(["WRECKFANG 게임 소개 영상", "WRECKFANG game film"])} />
    {!started && <button type="button" onClick={start}>
      <Pic name="poster" alt="" eager sizes="(max-width: 1240px) 100vw, 1240px" />
      <Clip name="preview" poster="poster" label="" />
      <span className="wf-film-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg><b>{t(["소개 영상 보기", "Watch the film"])}</b><small>{t(["53초 · 소리 켜짐 · 1080p 60프레임", "53 s · sound on · 1080p60"])}</small></span>
    </button>}
  </div>;
}

function PlayLink({ t, className, children }: { t: T; className: string; children?: React.ReactNode }) {
  return <a className={className} href={WF_GAME} target="_blank" rel="noopener noreferrer">{children ?? t(["게임 시작", "Play now"])}</a>;
}

export default function WreckfangPage() {
  const { lang } = useLanguage();
  const t: T = text => text[lang === "ko" ? 0 : 1];
  const [course, setCourse] = useState(0), [today, setToday] = useState(WF_DAYS[0].date), [open, setOpen] = useState<Shot | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), rail = useRef<HTMLElement>(null);
  const labels: [string, string] = [t(["첫날", "Day one"]), t(["현재", "Now"])], steps: [string, string] = [t(["전", "Before"]), t(["후", "After"])];
  const spot = WF_COMPARE[course];

  useEffect(() => {
    const face = new FontFace("WF Anton", `url(${WF_MEDIA}anton.woff2)`, { display: "swap" });
    face.load().then(font => document.fonts.add(font)).catch(() => {});
    return () => { document.fonts.delete(face); };
  }, []);
  useEffect(() => {
    const seen = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) setToday((entry.target as HTMLElement).dataset.date!); }, { rootMargin: "-30% 0px -60% 0px" });
    document.querySelectorAll(".wf-day").forEach(el => seen.observe(el));
    return () => seen.disconnect();
  }, []);
  useEffect(() => { // keep the current date visible in the phone's scrolling rail
    const box = rail.current, chip = box?.querySelector<HTMLElement>("[aria-current]");
    if (box && chip) box.scrollTo({ left: chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2, behavior: "smooth" });
  }, [today]);
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);

  return <div className="wf-page">
    <PlayLink t={t} className="wf-banner">
      <img src={wfImage("circuit-ac", true)} alt="" />
      <strong>WRECKFANG</strong><span>{t(["설치 없이 브라우저에서 바로 달리세요", "Race in your browser, nothing to install"])}</span>
      <b>{t(["게임 시작", "Play now"])}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M12 5l7 7-7 7" /></svg></b>
    </PlayLink>

    <header className="wf-hero">
      <h1><span className="wf-display">WRECK<em>FANG</em></span><small>{t(["레크팽 제작기", "The making of a racing game"])}</small></h1>
      <p>{t(["고속도로에서 총을 쏘던 게임이 하늘을 달리는 전투 레이싱이 되기까지, 9일의 기록입니다.", "Nine days, from a highway shooter to combat racing on roads in the sky."])}</p>
      <Film t={t} />
      <dl className="wf-stats">{WF_STATS.map(({ value, label }) => <div key={value}><dt>{t(label)}</dt><dd className="wf-display">{value}</dd></div>)}</dl>
    </header>

    <section className="wf-section" aria-labelledby="wf-then">
      <h2 id="wf-then">{t(["첫날과 지금", "Day one and now"])}</h2>
      <p className="wf-lead">{t(["12월 17일 오전의 첫 버전과 현재 버전입니다. 둘 다 실제 게임 화면입니다.", "The first build, from the morning of 17 December, and the game today. Both are real gameplay."])}</p>
      <div className="wf-duel">
        <figure><Clip name="first" poster="d17-road" label={t(["첫 버전 주행 영상", "First build"])} /><figcaption><b>12.17</b>{t(["고속도로 전투 게임", "Highway shooter"])}</figcaption></figure>
        <figure><Clip name="now" poster="circuit-rr" label={t(["현재 버전 주행 영상", "Current build"])} /><figcaption><b>12.25</b>{t(["스카이웨이 전투 레이싱", "Combat racing on the skyway"])}</figcaption></figure>
      </div>
      <h3>{t(["같은 자리에서 본 여섯 서킷", "Six circuits from the same spot"])}</h3>
      <p className="wf-lead">{t(["출발선에서 같은 거리, 같은 차량 간격으로 찍은 게임 화면입니다. 가운데 선을 밀어 보세요.", "Game captures at the same distance from the start line with the same car spacing. Slide the line."])}</p>
      <div className="wf-tabs" role="group" aria-label={t(["서킷 선택", "Choose a circuit"])}>{WF_COMPARE.map((item, index) => <button key={item.key} type="button" aria-pressed={index === course} onClick={() => setCourse(index)}>{t(item.name)}</button>)}</div>
      <Compare key={spot.key} before={`cmp-${spot.key}-a`} after={`cmp-${spot.key}-b`} alt={t(spot.name)} labels={labels} />
      <p className="wf-note" aria-live="polite">{t(spot.note)}</p>
    </section>

    <section className="wf-section" aria-labelledby="wf-leaps">
      <h2 id="wf-leaps">{t(["기술이 만든 변화", "What the engineering changed"])}</h2>
      <p className="wf-lead">{t(["새로 만든 기술이 달리는 재미를 어떻게 바꿨는지 네 가지로 정리했습니다.", "Four advances, and what each one means when you drive."])}</p>
      <div className="wf-leaps">{WF_LEAPS.map(leap => <article key={leap.img}>
        <Pic name={leap.img} alt="" sizes="(max-width: 1000px) 100vw, 700px" />
        <div><h3>{t(leap.title)}</h3><p>{t(leap.how)}</p>
          <p className="wf-figure">{leap.from && <><s>{t(leap.from)}</s><svg viewBox="0 0 24 24" aria-label={t(["에서", "to"])}><path d="M4 12h15M13 6l6 6-6 6" /></svg></>}<strong>{t(leap.to)}</strong><small>{t(leap.unit)}</small></p></div>
      </article>)}</div>
    </section>

    <section className="wf-section" aria-labelledby="wf-days">
      <h2 id="wf-days">{t(["날짜별 업데이트", "Day by day"])}</h2>
      <nav className="wf-rail" ref={rail} aria-label={t(["날짜로 이동", "Jump to a date"])}>
        {WF_DAYS.map(({ date }) => <a key={date} href={`#wf-${date}`} aria-current={date === today ? "date" : undefined} onClick={event => { event.preventDefault(); document.getElementById(`wf-${date}`)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }}>{date}</a>)}
        <PlayLink t={t} className="wf-rail-play" />
      </nav>
      <ol className="wf-days">{WF_DAYS.map(day => <li key={day.date} className="wf-day" id={`wf-${day.date}`} data-date={day.date}>
        <div className="wf-day-text">
          <time className="wf-display" dateTime={`2026-${day.date.replace(".", "-")}`}>{day.date}<small>{t(day.day)}</small></time>
          <h3>{t(day.title)}</h3><p>{t(day.body)}</p>
          <p className="wf-result"><b>{t(["결과", "Result"])}</b>{t(day.result)}</p>
          <ul>{day.points.map(point => <li key={point[1]}>{t(point)}</li>)}</ul>
        </div>
        <div className="wf-shots" data-count={day.shots.length}>{day.shots.map(shot => <figure key={shot.img}>
          {shot.before ? <Compare before={shot.before} after={shot.img} alt={t(shot.cap)} labels={steps} sizes="(max-width: 900px) 100vw, 800px" />
            : <button type="button" onClick={() => setOpen(shot)} aria-label={`${t(shot.cap)} — ${t(["크게 보기", "enlarge"])}`}><Pic name={shot.img} alt={t(shot.cap)} sizes="(max-width: 900px) 100vw, 800px" /></button>}
          <figcaption>{t(shot.cap)}</figcaption></figure>)}</div>
      </li>)}</ol>
    </section>

    <section className="wf-section" aria-labelledby="wf-circuits">
      <h2 id="wf-circuits">{t(["여섯 서킷", "Six circuits"])}</h2>
      <p className="wf-lead">{t(["첫날 한 바퀴 2km대였던 서킷이 스카이웨이를 더해 6km를 넘습니다.", "Laps that began at just over 2 km now run past 6 km with the skyways."])}</p>
      <div className="wf-circuits">{WF_CIRCUITS.map(item => <figure key={item.key}><button type="button" onClick={() => setOpen({ img: `circuit-${item.key}`, cap: item.name })} aria-label={`${t(item.name)} — ${t(["크게 보기", "enlarge"])}`}><Pic name={`circuit-${item.key}`} alt="" sizes="(max-width: 700px) 100vw, 640px" /></button>
        <figcaption><strong>{t(item.name)}</strong><b className="wf-display">{item.lap}<small>km</small></b><span>{t(item.text)}</span></figcaption></figure>)}</div>
    </section>

    <section className="wf-section" aria-labelledby="wf-cars">
      <h2 id="wf-cars">{t(["여덟 차량", "Eight cars"])}</h2>
      <div className="wf-cars">{WF_CARS.map(car => <figure key={car.key}><Pic name={`car-${car.key}`} alt="" sizes="(max-width: 700px) 76vw, 340px" /><figcaption><strong className="wf-display">{car.name}</strong><span>{t(car.text)}</span></figcaption></figure>)}</div>
    </section>

    <PlayLink t={t} className="wf-final">
      <Pic name="circuit-sr" alt="" sizes="100vw" />
      <span><strong className="wf-display">{t(["이제 직접 달릴 차례", "Your turn to drive"])}</strong><small>{t(["PC, 태블릿, 휴대폰 브라우저에서 무료로 플레이할 수 있습니다.", "Free to play in a browser on PC, tablet or phone."])}</small><b>{t(["게임 시작", "Play now"])}</b></span>
    </PlayLink>
    <p className="wf-foot">{t(["화면과 영상은 모두 실제 게임에서 촬영했습니다. *RTX 3070 PC, Chrome 높은 화질에서 여섯 서킷을 180프레임씩 측정한 12월 25일 평균 59.98 FPS이며, 전투와 물리 연산은 제외한 값입니다. 12월 22일의 53 → 60 FPS는 같은 PC에서 출발 후 8초씩 실제로 달리며 측정했습니다.", "All pictures and footage come from the game. *59.98 FPS on average over 180 frames on each of six circuits, RTX 3070 PC, Chrome, high quality, 25 December; combat and physics excluded. The 53 → 60 FPS figures of 22 December were measured on the same PC over 8 seconds of driving from the start."])}</p>

    <dialog ref={dialog} className="wf-light" onClose={() => setOpen(null)} onClick={() => dialog.current?.close()}>
      {open && <><img src={wfImage(open.img)} alt={t(open.cap)} /><p>{t(open.cap)}</p><button type="button" aria-label={t(["닫기", "Close"])}>×</button></>}
    </dialog>
  </div>;
}
