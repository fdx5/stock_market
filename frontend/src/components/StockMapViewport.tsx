import { forwardRef, ReactNode, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";

/** Fit (100%) is the smallest view, as on finviz: the whole market is already on screen. */
export const MAP_MIN_SCALE = 1;
export const MAP_MAX_SCALE = 12;
const clamp = (s: number) => Math.min(MAP_MAX_SCALE, Math.max(MAP_MIN_SCALE, s));
/** Wheel: one notch (deltaY ≈ 100) zooms about 18%; trackpads send small deltas and zoom finely. */
const WHEEL_RATE = 0.0017;
/** Wait this long after the last wheel/button input before laying the tiles out again. */
const SETTLE_MS = 140;

export type StockMapViewportHandle = { zoomBy: (factor: number) => void; reset: () => void };

type Anchor = { sx: number; sy: number; u: number; v: number };

/**
 * Smooth zoom for the stock maps.
 *
 * While the wheel turns, the map already drawn is only scaled and moved on the GPU
 * (CSS transform), easing toward the target scale every frame, so nothing is laid out
 * again and the motion stays continuous. When the input stops, the committed `scale`
 * is set once: the surface takes that real size, the tiles are laid out at it (labels
 * appear in tiles that became large enough, text is sharp again) and the transform is
 * removed, with the scroll chosen so the point under the cursor does not move.
 */
const StockMapViewport = forwardRef<StockMapViewportHandle, {
  scale: number; setScale: (next: number) => void; children: ReactNode; label: string;
}>(function StockMapViewport({ scale, setScale, children, label }, ref) {
  const pan = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const live = useRef({ current: scale, target: scale, anchor: null as Anchor | null, frame: 0, settle: 0 });
  const pendingAnchor = useRef<Anchor | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  /** Anchor at a point of the pan box (client coordinates), in fractions of the laid-out surface. */
  const anchorAt = (clientX: number, clientY: number): Anchor => {
    const el = pan.current!, map = surface.current!;
    const outer = el.getBoundingClientRect();
    const sx = clientX - outer.left, sy = clientY - outer.top;
    return { sx, sy, u: (el.scrollLeft + sx - map.offsetLeft) / map.offsetWidth,
      v: (el.scrollTop + sy - map.offsetTop) / map.offsetHeight };
  };

  const paint = () => {
    const st = live.current, el = pan.current, map = surface.current;
    if (!el || !map || !st.anchor) return;
    const k = st.current / scaleRef.current;
    const { sx, sy, u, v } = st.anchor;
    // Keep the anchored map point under (sx, sy): screen = offset + t + k * local - scroll.
    const tx = sx + el.scrollLeft - map.offsetLeft - k * u * map.offsetWidth;
    const ty = sy + el.scrollTop - map.offsetTop - k * v * map.offsetHeight;
    map.style.transformOrigin = "0 0";
    map.style.willChange = "transform";
    map.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${k})`;
  };

  const commit = () => {
    const st = live.current;
    st.settle = 0;
    if (Math.abs(st.current - st.target) > 1e-3) { st.settle = window.setTimeout(commit, 40); return; }
    pendingAnchor.current = st.anchor;
    if (Math.abs(st.target - scaleRef.current) < 1e-3) { reflow(); return; }
    setScale(st.target);
  };

  const animate = () => {
    const st = live.current;
    st.frame = 0;
    // Ease a fixed share of the remaining distance per frame (in log space, so zooming
    // in and out feel alike), finishing exactly on the target.
    const gap = Math.log(st.target / st.current);
    st.current = Math.abs(gap) < 0.002 ? st.target : st.current * Math.exp(gap * 0.28);
    paint();
    if (st.current !== st.target) st.frame = requestAnimationFrame(animate);
  };

  const zoomTo = (target: number, anchor: Anchor) => {
    const st = live.current;
    const next = clamp(target);
    if (next === st.target && !st.frame) return;
    if (!st.frame && !st.settle) st.current = scaleRef.current;
    st.target = next;
    st.anchor = anchor;
    // Hover cards stay put while the map moves under them: hide them for the gesture.
    document.documentElement.dataset.mapZooming = "";
    if (!st.frame) st.frame = requestAnimationFrame(animate);
    window.clearTimeout(st.settle);
    st.settle = window.setTimeout(commit, SETTLE_MS);
  };

  /** After the real layout at the committed scale: drop the transform, keep the anchor still. */
  const reflow = () => {
    const el = pan.current, map = surface.current, a = pendingAnchor.current;
    if (!el || !map) return;
    map.style.transform = "";
    map.style.willChange = "";
    if (a) {
      el.scrollLeft = map.offsetLeft + a.u * map.offsetWidth - a.sx;
      el.scrollTop = map.offsetTop + a.v * map.offsetHeight - a.sy;
    }
    pendingAnchor.current = null;
    live.current.anchor = null;
    delete document.documentElement.dataset.mapZooming;
    live.current.current = live.current.target = scaleRef.current;
  };
  useLayoutEffect(reflow, [scale]);

  const centre = (): Anchor => {
    const r = pan.current!.getBoundingClientRect();
    return anchorAt(r.left + r.width / 2, r.top + r.height / 2);
  };
  useImperativeHandle(ref, () => ({
    zoomBy: factor => zoomTo((live.current.frame || live.current.settle ? live.current.target : scaleRef.current) * factor,
      live.current.anchor ?? centre()),
    reset: () => zoomTo(MAP_MIN_SCALE, centre()),
  }));

  useEffect(() => {
    const el = pan.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      const st = live.current;
      const base = st.frame || st.settle ? st.target : scaleRef.current;
      const dy = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
      const target = clamp(base * Math.exp(-dy * WHEEL_RATE));
      // At the limits the page scrolls as usual instead of swallowing the wheel.
      if (target === base && !st.frame) return;
      event.preventDefault();
      // A gesture keeps the point it started on; a new gesture takes the cursor's point.
      const anchor = st.anchor && (st.frame || st.settle)
        ? (() => { const a = anchorAt(event.clientX, event.clientY); return refit(a); })()
        : anchorAt(event.clientX, event.clientY);
      zoomTo(target, anchor);
    };
    /** Mid-gesture the surface is transformed: map the cursor through the current transform. */
    const refit = (a: Anchor): Anchor => {
      const st = live.current, map = surface.current!, el = pan.current!;
      const k = st.current / scaleRef.current;
      const old = st.anchor!;
      const tx = old.sx + el.scrollLeft - map.offsetLeft - k * old.u * map.offsetWidth;
      const ty = old.sy + el.scrollTop - map.offsetTop - k * old.v * map.offsetHeight;
      return { sx: a.sx, sy: a.sy,
        u: (a.sx + el.scrollLeft - map.offsetLeft - tx) / (k * map.offsetWidth),
        v: (a.sy + el.scrollTop - map.offsetTop - ty) / (k * map.offsetHeight) };
    };
    // Phones: a two-finger pinch on the map zooms the map itself (tiles re-laid out, names
    // appear), not the page. One finger still scrolls the zoomed map natively.
    let pinch: { d: number; s: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      event.preventDefault();
      const st = live.current;
      pinch = { d: Math.max(1, dist(event.touches)), s: st.frame || st.settle ? st.target : scaleRef.current };
    };
    const touchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const t = event.touches, st = live.current;
      const a = anchorAt((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
      zoomTo(pinch.s * dist(t) / pinch.d, st.anchor && (st.frame || st.settle) ? refit(a) : a);
    };
    const touchEnd = (event: TouchEvent) => { if (event.touches.length < 2) pinch = null; };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("touchstart", touchStart, { passive: false });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", touchEnd);
    el.addEventListener("touchcancel", touchEnd);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", touchEnd);
      cancelAnimationFrame(live.current.frame);
      window.clearTimeout(live.current.settle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={pan} className="stock-map-pan" role="region" tabIndex={0} aria-label={label}
    data-zoomed={scale > MAP_MIN_SCALE || undefined}
    onPointerDown={e => {
      suppressClick.current = false;
      if (scale <= MAP_MIN_SCALE || e.pointerType !== "mouse" || e.button !== 0) return;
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
    <div ref={surface} className="stock-map-surface" data-size={`${scale * 100}%`} style={{ width: `${scale * 100}%`, height: `${scale * 100}%` }}>{children}</div>
  </div>;
});

export default StockMapViewport;
