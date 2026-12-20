import { useCallback, useEffect, useRef, useState } from "react";
import { loadApi, type YtPlayer } from "../../youtubePlayer";
import { chapters, chapterAt, duration, mixLength, videoId } from "./carols";
import { Icon } from "./icons";
import CarolMeter from "./CarolMeter";
import ChapterPicker from "./ChapterPicker";

type Status = "idle" | "loading" | "playing" | "paused" | "blocked" | "error";
// A stream that has not moved for this long is reopened where it stopped, a few times at most.
const STALL_MS = 12000;
const MAX_RECOVERIES = 3;
type Props = { lang: "ko" | "en"; still: boolean };

export default function CarolPlayer({ lang, still }: Props) {
  const [status, setStatus] = useState<Status>("loading");
  const [seconds, setSeconds] = useState(0);
  const [list, showList] = useState(false);
  const [preview, setPreview] = useState<number>();
  const start = useRef(0);
  const seek = useRef<{ at: number; until: number }>();
  const [active, setActive] = useState(true);
  const [attempt, retry] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YtPlayer>();
  // Music is wanted until the visitor pauses it. `began`: the first play already happened.
  const wanted = useRef(true);
  const began = useRef(false);
  const recoveries = useRef(0);
  const moved = useRef(0);

  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const playing = status === "playing";
  const toggleLabel = playing ? L("일시 정지", "Pause") : L("캐롤 재생", "Play carols");
  const index = chapterAt(seconds);
  const next = chapters[(index + 1) % chapters.length];
  const closeList = useCallback(() => showList(false), []);

  function select(at: number) {
    start.current = at;
    setSeconds(at);
    wanted.current = true;
    recoveries.current = 0;
    moved.current = performance.now();
    if (player.current && status !== "error") {
      seek.current = { at, until: performance.now() + 10000 };
      player.current.seekTo?.(at, true);
      if (!playing) player.current.playVideo();
    } else {
      setStatus("loading");
      if (active) retry(n => n+1);
      else setActive(true);
    }
  }

  useEffect(() => {
    if (!active) return;
    const node = host.current!;
    let instance: YtPlayer | undefined;
    let disposed = false;
    let failed = false;
    let blocked = false;
    let state = -1;
    let pausedAt = -Infinity;
    moved.current = performance.now();
    // The carols play on behind other tabs and windows: Chrome also reports a page as hidden
    // when a window merely covers it. Only the very first play waits for a visible page.
    const sync = () => {
      if (!player.current || disposed || failed) return;
      if (document.hidden) {
        // Phones pause media themselves, sometimes just before the page is reported hidden.
        if (state === 2 && performance.now() - pausedAt < 1000) wanted.current = true;
        if (!began.current) return;
      }
      if (document.hidden ? state === -1 : state !== 1 && state !== 3) {
        if (!wanted.current || blocked) return;
        began.current = true;
        moved.current = performance.now();
        player.current.playVideo();
      }
    };
    const recover = () => {
      if (disposed || !wanted.current || recoveries.current >= MAX_RECOVERIES) return false;
      recoveries.current++;
      setStatus("loading");
      retry(n => n+1);
      return true;
    };
    const stop = () => { setStatus("idle"); setActive(false); };
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", stop);
    loadApi().then(YT => {
      if (disposed) return;
      const frame = document.createElement("iframe");
      frame.title = "YouTube · Soul Cafe · Happy Christmas Pop";
      frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      const params = new URLSearchParams({ enablejsapi: "1", controls: "1", playsinline: "1", rel: "0",
        start: String(Math.floor(start.current)), origin: location.origin });
      frame.src = "https://www.youtube.com/embed/" + videoId + "?" + params;
      node.appendChild(frame);
      instance = new YT.Player(frame, { events: {
        onReady: ({ target }) => {
          if (disposed) return;
          player.current = target;
          target.setVolume(45);
          sync();
        },
        onStateChange: ({ data, target }) => {
          if (disposed) return;
          state = data;
          moved.current = performance.now();
          if (data === 1) {
            failed = blocked = false;
            wanted.current = true;
            setStatus("playing");
          } else if (data === 0) {
            start.current = 0;
            setSeconds(0);
            target.loadVideoById(videoId);
          } else if (data === 2) {
            // Paused from the keyboard or a headset while visible: the visitor's choice.
            pausedAt = wanted.current ? performance.now() : -Infinity;
            if (!document.hidden) wanted.current = false;
            setStatus("paused");
          }
          else if (data === 3) setStatus("loading");
        },
        onAutoplayBlocked: () => { blocked = true; if (!disposed) setStatus("blocked"); },
        // 5 is a playback fault; the others mean the video itself is unavailable here.
        onError: ({ data }) => {
          if (disposed) return;
          failed = true;
          if (data !== 5 || !recover()) setStatus("error");
        },
      } });
    }).catch(() => { if (!disposed) setStatus("error"); });
    let clock = -1, steady = 0;
    const monitor = window.setInterval(() => {
      const t = player.current?.getCurrentTime?.();
      if (t != null && Number.isFinite(t) && began.current && !failed) {
        const now = performance.now();
        if (state === 1 || state === 3) {
          if (state === 1 && Math.abs(t - clock) > .05) {
            moved.current = now;
            if (clock >= 0) steady += Math.min(1, Math.max(0, t - clock));
            if (steady > 60) recoveries.current = 0;
          } else if (now - moved.current > STALL_MS && recover()) return;
          clock = t;
        }
        // A seek is asynchronous. Ignore the outgoing timestamp while the new chapter buffers.
        const goal = seek.current;
        if (goal && performance.now() < goal.until && (t < goal.at || t > goal.at + 10)) return;
        seek.current = undefined;
        start.current = t;
        setSeconds(Math.floor(t));
      }
    }, 400);
    return () => {
      disposed = true;
      seek.current = undefined;
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pagehide", stop);
      window.clearInterval(monitor);
      player.current = undefined;
      instance?.destroy();
      node.replaceChildren();
    };
  }, [active, attempt]);

  useEffect(() => {
    if (status !== "loading") return;
    const timeout = window.setTimeout(() => setStatus("error"), 15000);
    return () => window.clearTimeout(timeout);
  }, [status, attempt]);

  function toggle() {
    if (playing) {
      wanted.current = false;
      player.current?.pauseVideo();
    } else if (player.current && status !== "error") {
      wanted.current = true;
      began.current = true;
      player.current.playVideo();
    }
    else select(start.current);
  }
  const shown = preview ?? seconds;
  const label = L("곡 목록", "Playlist");
  const time = L("재생 위치", "Playback position");
  return <>
    {/* Owner decision (12-18): the YouTube player is not shown; the deck below controls it. */}
    {active && <aside className="cv-audio" aria-hidden="true">
      <div className="cv-frame" ref={host} />
    </aside>}
    {active && <button className="cv-upcoming" onClick={() => select(next[0])}>
      <i className="cv-record" data-spin={playing}><Icon name="snow" /></i>
      <small>{L("다음 곡", "NEXT TRACK")} · {duration(next[0])}</small>
      <strong>{next[1]}</strong>
    </button>}
    {list && <ChapterPicker index={index} lang={lang} onSelect={select} onClose={closeList} />}
    <section className="cv-deck" aria-label={L("크리스마스 캐롤 재생기", "Christmas player")}>
      <div className="cv-now">
        <i className="cv-record" data-spin={playing}><Icon name="snow" /></i>
        <div><strong>{seconds > 2829 ? "Happy Christmas Pop" : chapters[index][1]}</strong>
          <small role="status">{status === "error" ? L("재생 실패 · 다시 시도", "Playback failed · Retry")
          : status === "blocked" ? L("▶ 눌러 캐롤 듣기", "Tap ▶ for carols")
          : status === "loading" ? L("YouTube 연결 중…", "Connecting…")
          : status === "idle" ? "Soul Cafe"
          : "Soul Cafe · Happy Christmas Pop"}</small></div>
      </div>
      <div className="cv-controls">
        <button aria-label={L("이전 곡", "Previous")} onClick={() => select(chapters[seconds > 2829 ? chapters.length - 1 : (index + chapters.length - 1) % chapters.length][0])}><Icon name="prev" /></button>
        <button className="cv-play" title={toggleLabel} aria-label={toggleLabel} onClick={toggle} disabled={status === "loading"}><Icon name={playing ? "pause" : "play"} /></button>
        <button aria-label={L("다음 곡", "Next")} onClick={() => select(next[0])}><Icon name="next" /></button>
      </div>
      <div className="cv-tools">
        <CarolMeter player={player} running={playing && !still} />
        <button className="cv-list" aria-label={label} title={label} aria-expanded={list} onClick={() => showList(!list)}><Icon name="list" /></button>
      </div>
      <div className="cv-track">
        <span>{duration(shown)}</span>
        <input type="range" min="0" max={mixLength-1} value={shown} aria-label={time} aria-valuetext={duration(shown)}
          style={{ backgroundSize: (shown / mixLength * 100) + "% 3px, 100% 3px" }}
          onChange={e => setPreview(e.currentTarget.valueAsNumber)}
          onPointerUp={e => { select(e.currentTarget.valueAsNumber); setPreview(undefined); }}
          onPointerCancel={() => setPreview(undefined)}
          onKeyUp={e => { if (preview != null) { select(e.currentTarget.valueAsNumber); setPreview(undefined); } }} />
        <span>{duration(mixLength)}</span>
      </div>
    </section>
  </>;
}
