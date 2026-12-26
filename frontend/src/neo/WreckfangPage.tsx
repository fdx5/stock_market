import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type Hls from "hls.js";
import { useLanguage } from "../i18n/LanguageContext";
import { setDeskBgmOn } from "../desk2/deskBgmStore";
import { WF_CARS, WF_CIRCUITS, WF_COMPARE, WF_DAYS, WF_DECALS, WF_FILM, WF_FILM_1080, WF_GAME, WF_LEAPS, WF_MEDIA, WF_METHODS, WF_SKILLS, WF_STATS, WF_UPDATES, wfClip, wfImage, type Shot, type Text } from "./wreckfangStory";
import "./wreckfang.css";

type T = (text: Text) => string;

function Pic({ name, alt, sizes = "(max-width: 760px) 100vw, 1100px", eager }: { name: string; alt: string; sizes?: string; eager?: boolean }) {
  const src = wfImage(name);
  return <img src={src} srcSet={src === wfImage(name, true) ? undefined : `${wfImage(name, true)} 800w, ${wfImage(name)} 1600w`} sizes={sizes} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />;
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
      <span className="wf-film-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg><b>{t(["소개 영상 보기", "Watch the film"])}</b><small>{t(["12.25 · 53초 · 소리 켜짐 · 1080p60", "Dec 25 · 53 s · sound on · 1080p60"])}</small></span>
    </button>}
  </div>;
}

function PlayLink({ t, className, children }: { t: T; className: string; children?: React.ReactNode }) {
  return <a className={className} href={WF_GAME} target="_blank" rel="noopener noreferrer">{children ?? t(["게임 시작", "Play now"])}</a>;
}

function Gallery({ t, latest = false }: { t: T; latest?: boolean }) {
  const [index, setIndex] = useState(0);
  const scenes = latest ? WF_UPDATES : WF_COMPARE;
  const spot = scenes[index];
  const labels: [string, string] = latest ? [t(["수정 전", "Before"]), t(["수정 후", "After"])] : ["12.17", "12.25"];
  return <>
    <div className="wf-tabs" role="group" aria-label={latest ? t(["변경 장면 선택", "Choose a change"]) : t(["서킷 선택", "Choose a circuit"])}>
      {scenes.map((item, i) => <button key={item.key} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>{t(item.name)}</button>)}
    </div>
    <Compare key={spot.key} before={latest ? `d26-${spot.key}-Base` : `cmp-${spot.key}-a`}
      after={latest ? `d26-${spot.key}-Final` : `cmp-${spot.key}-b`} alt={t(spot.name)} labels={labels} />
    <p className="wf-note" aria-live="polite">{t(spot.note)}</p>
  </>;
}

function Notes({ t, items }: { t: T; items: typeof WF_METHODS }) {
  return <div className="wf-notes">{items.map(item => <article key={item.tag}>
    <span>{item.tag}</span><h3>{t(item.title)}</h3><p>{t(item.body)}</p>
  </article>)}</div>;
}

function jumpTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

export default function WreckfangPage() {
  const { lang } = useLanguage();
  const t: T = text => text[lang === "ko" ? 0 : 1];
  const [today, setToday] = useState(WF_DAYS[0].date), [open, setOpen] = useState<Shot | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), rail = useRef<HTMLElement>(null);
  const steps: [string, string] = [t(["전", "Before"]), t(["후", "After"])];
  const links = [
    ["wf-latest", t(["12.26 업데이트", "Dec 26 update"])],
    ["wf-method", t(["개발 방식과 기술", "Development"])],
    ["wf-skills", t(["주행 스킬", "Driving skills"])],
    ["wf-days", t(["날짜별 기록", "Timeline"])],
  ];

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
      <p>{t(["고속도로에서 시작해 하늘을 거꾸로 달리기까지, 브라우저 전투 레이싱 레크팽을 만든 열흘을 돌아봅니다.", "Ten days building a browser combat racer, from a highway shootout to driving upside down in the sky."])}</p>
      <nav className="wf-index" aria-label={t(["제작기 목차", "Story sections"])}>
        {links.map(([id, text]) => <a key={id} href={`#${id}`} onClick={event => { event.preventDefault(); jumpTo(id); }}>{text}</a>)}
      </nav>
      <Film t={t} />
      <dl className="wf-stats">{WF_STATS.map(({ value, label }) => <div key={value}><dt>{t(label)}</dt><dd className="wf-display">{value}</dd></div>)}</dl>
    </header>

    <section className="wf-section" aria-labelledby="wf-latest">
      <time className="wf-date" dateTime="2026-12-26">2026.12.26</time>
      <h2 id="wf-latest">{t(["출발 신호부터 실드까지", "From start lights to shield hits"])}</h2>
      <p className="wf-lead">{t(["오후 3시까지 12번 업데이트하며 같은 자리에서 촬영한 106쌍의 화면을 비교했습니다. 아래 네 장면에서 가운데 선을 움직여 보세요.", "By 3 pm we had shipped 12 updates and compared 106 pairs of captures from matching viewpoints. Drag the divider to explore four of them."])}</p>
      <Gallery t={t} latest />

      <h3>{t(["저녁 업데이트 · 새 데칼 10종", "Evening update · 10 new decals"])}</h3>
      <p className="wf-lead">{t(["상점에서 고를 수 있는 차체 도안이 20종으로 늘었습니다. 여덟 차종의 보닛과 문 크기에 맞춰 그림을 배치했습니다. 바이퍼 GT는 뒤쪽 통풍구 양옆으로 불꽃을 나눴고, 헬벤트 32는 노출된 엔진을 피해 뒤쪽에 문양을 넣었습니다.", "The shop now has 20 liveries. We fitted the artwork to the bonnets and doors of all eight cars. Flames split around the rear vents on the Viper GT, while the Hellbent 32 carries its emblem on the rear deck, clear of the exposed engine."])}</p>
      <div className="wf-decals">{WF_DECALS.map((cap, index) => {
        const img = `d26-vinyl-${index + 11}`;
        return <figure key={img}>
          <button type="button" onClick={() => setOpen({ img, cap })} aria-label={`${t(cap)} — ${t(["크게 보기", "enlarge"])}`}>
            <Pic name={img} alt="" />
          </button>
          <figcaption>{t(cap)}</figcaption>
        </figure>;
      })}</div>
    </section>

    <section className="wf-section" aria-labelledby="wf-method">
      <h2 id="wf-method">{t(["개발 방식과 기술", "How we built WRECKFANG"])}</h2>
      <p className="wf-lead">{t(["개발 과정에서 AI와 협업했습니다. 12월 22일의 팽 모드와 출발 타이밍 구현, 24일의 스카이웨이 철탑 보강에는 Claude Opus 5.6이 공동 작성자로 기록돼 있습니다. 변경 결과는 같은 위치에서 찍은 화면과 실제 주행으로 확인했습니다.", "The project used AI-assisted development. The commits for FANG mode and launch timing on 22 December and the skyway towers on 24 December credit Claude Opus 5.6 as a co-author. We checked changes with matched captures and driving tests."])}</p>
      <Notes t={t} items={WF_METHODS} />
      <aside className="wf-test">
        <h3>{t(["12월 26일 주행 검사", "26 December driving tests"])}</h3>
        <p>{t(["오후 3시 버전은 자동 테스트 331개를, 저녁 데칼 버전은 333개를 통과했습니다. 오후 3시 버전으로 PC 고화질에서 여섯 코스를 한 바퀴씩 달린 결과, 코스별 평균은 59.9~60.0 FPS였습니다. 총 34,127프레임 중 4프레임이 33.34ms를 넘었고 WebGL 오류는 없었습니다.", "The 3 pm build passed 331 automated tests and the evening decal build passed 333. On the 3 pm build, one lap of each circuit on PC at high quality averaged 59.9–60.0 FPS per circuit. Four of 34,127 frames took over 33.34 ms. There were no WebGL errors."])}</p>
        <p>{t(["* 오후 3시 기준 배포본으로 RTX 3070 PC의 Chrome에서 고화질로 각 코스의 출발 후 5초를 따로 측정했습니다. 여섯 코스 모두 평균 60 FPS였습니다. 기기와 주행 구간에 따라 결과는 달라집니다.", "* On the build live at 3 pm, we timed the first five seconds of each circuit separately in Chrome on an RTX 3070 PC at high quality. Each averaged 60 FPS. Results vary by device and section of track."])}</p>
      </aside>
    </section>

    <section className="wf-section" aria-labelledby="wf-skills">
      <h2 id="wf-skills">{t(["첫 레이스에서 써 볼 주행 스킬", "Skills for your first race"])}</h2>
      <p className="wf-lead">{t(["AI 라이벌 7명과 세 바퀴를 달립니다. 라이벌을 따라붙으면 클린 추월을, 일반 차량을 만나면 아찔한 통과를 노려 보세요.", "Race seven AI rivals over three laps. Line up behind a rival for a clean pass, or skim past ordinary traffic for a near miss."])}</p>
      <Notes t={t} items={WF_SKILLS} />
    </section>

    <section className="wf-section" aria-labelledby="wf-then">
      <h2 id="wf-then">{t(["고속도로에서 스카이웨이까지", "From highway to skyway"])}</h2>
      <p className="wf-lead">{t(["12월 17일 오전의 첫 버전과 25일 버전을 실제 주행 영상으로 비교해 보세요.", "Compare gameplay from the first build on the morning of 17 December with the 25 December build."])}</p>
      <div className="wf-duel">
        <figure><Clip name="first" poster="d17-road" label={t(["첫 버전 주행 영상", "First build"])} /><figcaption><b>12.17</b>{t(["고속도로 전투 게임", "Highway shooter"])}</figcaption></figure>
        <figure><Clip name="now" poster="circuit-rr" label={t(["12월 25일 주행 영상", "25 December build"])} /><figcaption><b>12.25</b>{t(["스카이웨이 전투 레이싱", "Combat racing on the skyway"])}</figcaption></figure>
      </div>
      <h3>{t(["같은 자리에서 본 여섯 서킷", "Six circuits from the same spot"])}</h3>
      <p className="wf-lead">{t(["출발선에서 같은 거리, 같은 차량 간격으로 찍은 게임 화면입니다. 가운데 선을 밀어 보세요.", "Game captures at the same distance from the start line with the same car spacing. Slide the line."])}</p>
      <Gallery t={t} />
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
        {WF_DAYS.map(({ date }) => <a key={date} href={`#wf-${date}`} aria-current={date === today ? "date" : undefined} onClick={event => { event.preventDefault(); jumpTo(`wf-${date}`); }}>{date}</a>)}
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
    <p className="wf-foot">{t(["모든 화면과 영상은 실제 게임에서 촬영했습니다. *12월 22일 아이언 밸리의 53 → 60 FPS는 RTX 3070 PC에서 수정 전후로 출발 후 8초씩 주행한 측정값입니다.", "All pictures and footage come from the game. *The 53 → 60 FPS comparison at Iron Valley on 22 December covers eight seconds of driving from the start on an RTX 3070 PC before and after the change."])}</p>

    <dialog ref={dialog} className="wf-light" onClose={() => setOpen(null)} onClick={() => dialog.current?.close()}>
      {open && <><img src={wfImage(open.img)} alt={t(open.cap)} /><p>{t(open.cap)}</p><button type="button" aria-label={t(["닫기", "Close"])}>×</button></>}
    </dialog>
  </div>;
}
