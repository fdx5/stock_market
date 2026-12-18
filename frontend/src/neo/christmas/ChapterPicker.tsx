import { useLayoutEffect, useRef, useState } from "react";
import { chapters, duration, mixLength } from "./carols";
import { Icon } from "./icons";

type Props = {
  index: number;
  lang: "ko" | "en";
  onSelect: (at: number) => void;
  onClose: () => void;
};

export default function ChapterPicker({ index, lang, onSelect, onClose }: Props) {
  const queue = useRef<HTMLDivElement>(null);
  const moving = useRef(false);
  const held = useRef(false);
  const timer = useRef(0);
  const [highlight, mark] = useState(index);
  const ko = lang === "ko";

  function settle() {
    const box = queue.current;
    if (!box || !moving.current || held.current) return;
    const row = (box.firstElementChild as HTMLElement).offsetHeight;
    const i = Math.max(0, Math.min(chapters.length - 1, Math.round(box.scrollTop / row)));
    moving.current = false;
    mark(i);
    if (i !== index) onSelect(chapters[i][0]);
  }

  function preview() {
    const box = queue.current;
    if (!moving.current || !box) return;
    const row = (box.firstElementChild as HTMLElement).offsetHeight;
    mark(Math.max(0, Math.min(chapters.length - 1, Math.round(box.scrollTop / row))));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, 360);
  }

  useLayoutEffect(() => {
    const box = queue.current!;
    const align = () => {
      // Use identical row heights for snap alignment, including both end stops.
      const height = (box.firstElementChild as HTMLElement).offsetHeight;
      const inset = Math.max(0, Math.min(height, (box.clientHeight - height) / 2));
      box.style.paddingTop = inset + "px";
      box.style.scrollPaddingTop = inset + "px";
      box.style.paddingBottom = Math.max(0, box.clientHeight - inset - height) + "px";
      if (!moving.current) {
        box.scrollTop = index * height;
        mark(index);
      }
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(box);
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", escape);
    return () => {
      observer.disconnect();
      window.removeEventListener("keydown", escape);
      window.clearTimeout(timer.current);
    };
  }, [index, onClose]);

  return <section className="cv-queue" aria-label={ko ? "캐롤 목록" : "Carols"}>
    <header><div><strong>Happy Christmas Pop</strong>
      <small>{ko ? "스크롤을 멈추거나 곡을 눌러 이동" : "Scroll to a song or tap to play"}</small></div>
      <button onClick={onClose} aria-label={ko ? "목록 닫기" : "Close playlist"}><Icon name="close" /></button>
    </header>
    <div ref={queue} onScroll={preview} onWheel={() => { moving.current = true; }}
      onPointerDown={e => { held.current = true; moving.current = true; (e.target as Element).setPointerCapture(e.pointerId); }}
      onPointerUp={() => { held.current = false; preview(); }}
      onPointerCancel={() => { held.current = false; preview(); }}
      onTouchEnd={() => { held.current = false; preview(); }}>
      {chapters.map(([at, title], i) => <button key={at} aria-current={index === i} data-choice={highlight === i}
        onClick={() => { moving.current = false; onSelect(at); onClose(); }}>
        <small>{String(i + 1).padStart(2, "0")}</small><span>{title}</span><small>{duration(at)}</small>
      </button>)}
    </div>
    <footer><span>© Soul Cafe · YouTube</span><span>{duration(mixLength)}</span></footer>
  </section>;
}
