import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadApi, type YtPlayer } from "../../youtubePlayer";
import { carols, duration, totalSeconds } from "./carols";
import { Icon } from "./icons";

type Status = "idle" | "loading" | "playing" | "paused" | "blocked" | "error";
type Props = { lang: "ko" | "en"; active: boolean; setActive: (on: boolean) => void };

export default function CarolPlayer({ lang, active, setActive }: Props) {
  const [status, setStatus] = useState<Status>(active ? "loading" : "idle");
  const [index, setIndex] = useState(0);
  const [list, showList] = useState(false);
  const [attempt, retry] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const queue = useRef<HTMLDivElement>(null);
  const current = useRef(0);
  const player = useRef<YtPlayer>();
  const track = carols[index];
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const playing = status === "playing";
  const toggleLabel = playing ? L("일시 정지", "Pause") : L("캐롤 재생", "Play carols");

  function select(i: number) {
    current.current = (i + carols.length) % carols.length;
    setIndex(current.current);
    setStatus("loading");
    if (!active) setActive(true);
    else if (player.current && status !== "error") player.current.loadVideoById(carols[current.current].id);
    else retry(n => n + 1);
  }

  // The player lives exclusively inside this route. Only the API loader is shared.
  useLayoutEffect(() => {
    if (!active) { setStatus("idle"); return; }
    const node = host.current!;
    let closed = false;
    let instance: YtPlayer | undefined;
    let ended = false;
    let unavailable = 0;
    let skip = 0;
    const next = () => {
      if (closed) return;
      if (document.hidden) { ended = true; setStatus("paused"); return; }
      current.current = (current.current + 1) % carols.length;
      setIndex(current.current);
      setStatus("loading");
      instance?.loadVideoById(carols[current.current].id);
    };
    // Only the first visible visit should start playback. Switching tabs after
    // a pause must never override the listener's decision.
    let pendingStart = true;
    const syncVisibility = () => {
      if (closed || !player.current) return;
      if (document.hidden || !node.isConnected) {
        if (!pendingStart) player.current.pauseVideo();
      } else if (pendingStart) {
        pendingStart = false;
        player.current.playVideo();
      }
    };
    const leave = () => setActive(false);
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("pagehide", leave);
    loadApi().then(YT => {
      if (closed) return;
      const frame = document.createElement("iframe");
      frame.title = "YouTube · Kevin MacLeod";
      frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      const params = new URLSearchParams({ enablejsapi: "1", controls: "1", playsinline: "1", rel: "0", origin: location.origin });
      frame.src = "https://www.youtube.com/embed/" + carols[current.current].id + "?" + params;
      node.appendChild(frame);
      instance = new YT.Player(frame, { events: {
        onReady: ({ target }) => {
          if (closed) return;
          player.current = target;
          target.setVolume(45);
          syncVisibility();
        },
        onStateChange: ({ data, target }) => {
          if (closed) return;
          if (data === 1) {
            window.clearTimeout(skip);
            unavailable = 0;
            ended = false;
            if (document.hidden) target.pauseVideo();
            else setStatus("playing");
          } else if (data === 0 && !ended) {
            ended = true;
            next();
          } else if (data === 2) setStatus("paused");
        },
        onAutoplayBlocked: () => { if (!closed) setStatus("blocked"); },
        onError: () => {
          if (closed) return;
          window.clearTimeout(skip);
          if (++unavailable >= 3 || !player.current) setStatus("error");
          else skip = window.setTimeout(next, 1200);
        },
      } });
    }).catch(() => { if (!closed) setStatus("error"); });
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("pagehide", leave);
      window.clearTimeout(skip);
      player.current = undefined;
      instance?.destroy();
      node.replaceChildren();
    };
  }, [active, attempt, setActive]);

  useEffect(() => {
    if (status !== "loading") return;
    const timeout = window.setTimeout(() => setStatus(player.current ? "blocked" : "error"), 14000);
    return () => window.clearTimeout(timeout);
  }, [status, index, attempt]);

  useEffect(() => {
    if (!list) return;
    const box = queue.current!;
    const selected = box.querySelector<HTMLElement>('[aria-current="true"]');
    if (selected) box.scrollTop = selected.offsetTop - box.clientHeight / 3;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") showList(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [list, index]);

  function toggle() {
    if (playing) player.current?.pauseVideo();
    else if (status === "paused" && player.current?.getPlayerState?.() === 0) select(index + 1);
    else if (player.current && status !== "error") player.current.playVideo();
    else select(index);
  }

  return <>
    {active && <div className="cv-video">
      <div><span>YouTube · Kevin MacLeod</span>
        <button aria-label={L("재생 종료", "Stop listening")} onClick={() => setActive(false)}><Icon name="close" /></button>
      </div>
      <div className="cv-frame" ref={host} />
    </div>}
    {list && <section className="cv-queue" aria-label={L("캐롤 목록", "Carols")}>
      <header><strong>{L("겨울밤의 캐롤", "Winter carols")}</strong>
        <span>{carols.length}{L("곡", " tracks")} · {totalSeconds / 3600}{L("시간", " hours")}</span>
        <button onClick={() => showList(false)} aria-label={L("목록 닫기", "Close playlist")}><Icon name="close" /></button>
      </header>
      <div ref={queue}>{carols.map((c, i) => <button key={i} aria-current={index === i} onClick={() => { showList(false); select(i); }}>
        <small>{String(i + 1).padStart(2, "0")}</small><span>{c[lang]}</span><small>{duration(c.seconds)}</small>
      </button>)}</div>
      <footer><a href={track.source} target="_blank" rel="noreferrer">{track.en} · Kevin MacLeod ↗</a>
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Incompetech · CC BY 4.0 ↗</a></footer>
    </section>}
    <section className="cv-deck" aria-label={L("크리스마스 캐롤 재생기", "Christmas player")}>
      <div className="cv-now" aria-live="polite">
        <i className="cv-record" data-spin={playing}><Icon name="snow" /></i>
        <div><strong>{track[lang]}</strong><small>{status === "error" ? L("재생 실패 · 다시 시도", "Playback failed · Retry")
          : status === "blocked" ? L("▶ 눌러 캐롤 듣기", "Tap ▶ for carols")
          : status === "loading" ? L("YouTube 연결 중…", "Connecting…")
          : lang === "ko" ? track.en : "Kevin MacLeod"}</small></div>
      </div>
      <div className="cv-controls">
        <button aria-label={L("이전 곡", "Previous")} onClick={() => select(index - 1)}><Icon name="prev" /></button>
        <button className="cv-play" title={toggleLabel} aria-label={toggleLabel} onClick={toggle} disabled={status === "loading"}><Icon name={playing ? "pause" : "play"} /></button>
        <button aria-label={L("다음 곡", "Next")} onClick={() => select(index + 1)}><Icon name="next" /></button>
      </div>
      <button className="cv-list" aria-label={L("캐롤 목록", "Playlist")} aria-expanded={list} onClick={() => showList(!list)}>
        <span>{L("캐롤 목록", "Playlist")}<small>{String(index + 1).padStart(2, "0")} / {carols.length} · 2{L("시간", "h")}</small></span><Icon name="list" />
      </button>
    </section>
  </>;
}
