import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/LanguageContext";
import { chapters, duration, themes } from "./route";
import { Ocean, type Tide } from "./ocean";
import { remote } from "./assets";

export default function Scene({ tide, manual }: { tide: Tide; manual: () => void }) {
  const { lang } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const ocean = useRef<Ocean>();
  const [failed, setFailed] = useState(false);
  const [time, clock] = useState(0);
  const [stopped, stop] = useState(false);
  const chapter = Math.floor(time / 100);
  const minutes = (s: number) =>
    Math.floor(s / 60)
      .toString()
      .padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0");
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const activate = useRef(manual);
  activate.current = manual;

  useEffect(() => {
    const el = canvas.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.shiftKey && !el.closest("html.pb-cinema")) return;
      e.preventDefault();
      activate.current();
      ocean.current?.dolly(Math.exp(0.001 * e.deltaY));
    };
    try {
      ocean.current = new Ocean(el, tide, () => setFailed(true), clock);
      el.addEventListener("wheel", wheel, { passive: false });
    } catch {
      setFailed(true);
    }
    return () => {
      ocean.current?.dispose();
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  useEffect(() => {
    ocean.current?.set(tide);
  }, [tide]);
  return (
    <div
      className={"pb2-deep sky-stage" + (failed ? " is-still" : "")}
      style={failed ? { backgroundImage: `url(${remote("/3d/celestial/elysium.webp")})` } : undefined}
    >
      <canvas
        ref={canvas}
        aria-hidden="true"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={(e) => {
          const points = fingers.current;
          const p = points.get(e.pointerId);
          if (!p) return;
          const dx = e.clientX - p.x,
            dy = e.clientY - p.y;
          if (Math.abs(dx) + Math.abs(dy) < 1) return;
          manual();
          if (points.size === 2) {
            const other = [...points.values()].find((q) => q !== p)!;
            ocean.current?.dolly(
              Math.max(1, Math.hypot(other.x - p.x, other.y - p.y)) /
                Math.max(1, Math.hypot(other.x - e.clientX, other.y - e.clientY)),
            );
          } else {
            const h = e.currentTarget.clientHeight;
            ocean.current?.orbit(dx / h, dy / h, e.shiftKey || e.buttons === 2);
          }
          p.x = e.clientX;
          p.y = e.clientY;
        }}
        onLostPointerCapture={(e) => fingers.current.delete(e.pointerId)}
        onClick={(e) => {
          if (e.detail === 1) ocean.current?.flare();
        }}
        onDoubleClick={() => ocean.current?.reset()}
        onContextMenu={(e) => e.preventDefault()}
      />
      {!failed && (
        <div className={"voyage-panel" + (tide.cinema ? " is-film" : "")}>
          <select
            aria-label={lang === "ko" ? "항로 선택" : "Chapter"}
            value={chapter}
            onChange={(e) => ocean.current?.seek(Number(e.target.value) * 100)}
          >
            {themes.map((theme, part) => (
              <optgroup key={theme.en} label={minutes(part * 200) + " · " + (lang === "ko" ? theme.ko : theme.en)}>
                {chapters.slice(part * 2, part * 2 + 2).map((c, i) => (
                  <option key={c.en} value={part * 2 + i}>
                    {String(part + 1).padStart(2, "0")}
                    {i === 0 ? "A" : "B"} · {lang === "ko" ? c.ko : c.en}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {tide.cinema && (
            <>
              <button
                type="button"
                aria-label={lang === "ko" ? "항해 일시정지" : "Pause voyage"}
                aria-pressed={stopped}
                onClick={() => {
                  ocean.current?.pauseFilm(!stopped);
                  stop(!stopped);
                }}
              >
                {stopped ? "▶" : "Ⅱ"}
              </button>
              <time>
                {minutes(time)}
                <span> / 20:00</span>
              </time>
              <input
                aria-label={lang === "ko" ? "항해 시간" : "Voyage time"}
                type="range"
                min={0}
                max={duration - 1}
                value={time}
                onKeyDown={(e) => {
                  if (e.key.startsWith("Arrow")) e.stopPropagation();
                }}
                onChange={(e) => ocean.current?.seek(Number(e.target.value))}
              />
            </>
          )}
        </div>
      )}
      {failed && (
        <small>
          {lang === "ko" ? "3D 장면을 불러올 수 없어 배경만 표시 중입니다." : "3D unavailable · showing still scenery"}
        </small>
      )}
    </div>
  );
}
