import { ReactNode, useLayoutEffect, useRef } from "react";

export const MAP_ZOOM = [0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16] as const;
export const MAP_FIT = MAP_ZOOM.indexOf(1);
type ZoomAnchor = { x: number; y: number; u: number; v: number };

/** Use the same base rectangle at every scale so the stock under the pointer stays put. */
export default function StockMapViewport({ level, setLevel, children, label }: {
  level: number; setLevel: (next: number) => void; children: ReactNode; label: string;
}) {
  const pan = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const anchor = useRef<ZoomAnchor | null>(null);
  const previous = useRef(level);
  const lastWheel = useRef(-Infinity);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  useLayoutEffect(() => {
    const el = pan.current!, map = surface.current!;
    const from = MAP_ZOOM[previous.current];
    if (previous.current !== level) {
      const p = anchor.current;
      const ratio = MAP_ZOOM[level] / from;
      el.scrollLeft = p ? map.offsetLeft + p.u * map.offsetWidth - p.x : (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2;
      el.scrollTop = p ? map.offsetTop + p.v * map.offsetHeight - p.y : (el.scrollTop + el.clientHeight / 2) * ratio - el.clientHeight / 2;
    }
    anchor.current = null;
    previous.current = level;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      const next = Math.max(0, Math.min(MAP_ZOOM.length - 1, level - Math.sign(event.deltaY)));
      if (next === level) return;
      event.preventDefault();
      if (event.timeStamp - lastWheel.current < 70) return;
      lastWheel.current = event.timeStamp;
      const outer = el.getBoundingClientRect(), inner = map.getBoundingClientRect();
      anchor.current = { x: event.clientX - outer.left, y: event.clientY - outer.top,
        u: (event.clientX - inner.left) / inner.width, v: (event.clientY - inner.top) / inner.height };
      setLevel(next);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [level, setLevel]);

  return <div ref={pan} className="stock-map-pan" role="region" tabIndex={0} aria-label={label}
    data-zoomed={level > MAP_FIT || undefined}
    onPointerDown={e => {
      suppressClick.current = false;
      if (level <= MAP_FIT || e.pointerType !== "mouse" || e.button !== 0) return;
      drag.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop, moved: false };
    }}
    onPointerMove={e => {
      const start = drag.current;
      if (!start || !e.buttons) { drag.current = null; return; }
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) < 4) return;
      if (!start.moved) e.currentTarget.setPointerCapture(e.pointerId);
      start.moved = true;
      e.currentTarget.scrollTo(start.left - dx, start.top - dy);
    }}
    onPointerUp={() => { suppressClick.current = !!drag.current?.moved; drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onClickCapture={e => { if (suppressClick.current) { e.stopPropagation(); suppressClick.current = false; } }}>
    <div ref={surface} className="stock-map-surface" style={{ width: `${MAP_ZOOM[level] * 100}%`, height: `${MAP_ZOOM[level] * 100}%` }}>{children}</div>
  </div>;
}
