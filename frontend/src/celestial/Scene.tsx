import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/LanguageContext";
import { Ocean, type Tide } from "./ocean";

export default function Scene({ tide, manual }: { tide: Tide; manual: () => void }) {
  const { lang } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const ocean = useRef<Ocean>();
  const [failed, setFailed] = useState(false);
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
      ocean.current = new Ocean(el, tide, () => setFailed(true));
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
    <div className={"pb2-deep sky-stage" + (failed ? " is-still" : "")}>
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
      {failed && (
        <small>
          {lang === "ko" ? "3D 장면을 불러올 수 없어 배경만 표시 중입니다." : "3D unavailable · showing still scenery"}
        </small>
      )}
    </div>
  );
}
