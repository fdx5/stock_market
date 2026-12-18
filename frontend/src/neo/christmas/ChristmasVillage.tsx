import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "../../i18n/LanguageContext";
import { Link } from "../../router";
import { useFxLevel } from "../settings";
import { animateVillage } from "./village";
import CarolPlayer from "./CarolPlayer";
import { Icon } from "./icons";
import artwork from "./village.webp";
import "./christmas.css";

export default function ChristmasVillage() {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const root = useRef<HTMLDivElement>(null);
  const horizon = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof animateVillage>>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const art = useRef<HTMLImageElement>(null);
  const [ready, loaded] = useState(false);
  const [expanded, expand] = useState(false);
  const [message, announce] = useState("");
  const fx = useFxLevel();
  const [still, pause] = useState(() => fx === "minimal" || matchMedia("(prefers-reduced-motion: reduce)").matches);
  const motion = still ? L("애니메이션 켜기", "Start animation") : L("애니메이션 멈추기", "Pause animation");
  const screen = expanded ? L("전체 화면 종료", "Exit fullscreen") : L("전체 화면", "Fullscreen");
  const share = L("산타마을 공유", "Share village");

  useLayoutEffect(() => {
    const view = horizon.current!;
    const resize = new ResizeObserver(() => {
      view.scrollLeft = Math.max(0, Math.min(view.scrollWidth - view.clientWidth, view.scrollWidth * .611 - view.clientWidth / 2));
    });
    resize.observe(view);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (!ready) return;
    const animation = animateVillage(canvas.current!, art.current!, still, fx === "full");
    scene.current = animation;
    return animation.dispose;
  }, [ready, still, fx]);
  useEffect(() => {
    const sync = () => expand(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => announce(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  async function send() {
    const url = location.origin + "/christmas";
    try {
      if (navigator.share) await navigator.share({ title: document.title, url });
      else {
        await navigator.clipboard.writeText(url);
        announce(L("산타마을 주소를 복사했어요", "Village link copied"));
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") announce(url);
    }
  }
  async function fullscreen() {
    try {
      if (expanded) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch { announce(L("이 브라우저에서는 전체 화면을 열 수 없어요", "Fullscreen is unavailable")); }
  }

  return <div className="cv" ref={root} data-still={still}>
    <div className="cv-view" ref={horizon}>
      <div className="cv-stage">
        <img src={artwork} draggable={false} onLoad={() => loaded(true)} ref={art}
          alt={L("1895년 알프스의 성탄 시장. 금빛 회전목마와 시계탑 아래 얼어붙은 강에서 아이들이 스케이트를 탑니다.", "An Alpine Christmas market in 1895. Skaters pass a stone bridge between a clock tower and a gilded carousel.")} />
        <canvas ref={canvas} aria-hidden="true" onClick={e => {
          const r = e.currentTarget.getBoundingClientRect();
          scene.current?.wish((e.clientX-r.left)*1672/r.width, (e.clientY-r.top)*941/r.height);
        }} />
        {!still && <>
          <button className="cv-gifts" aria-label={L("선물 열기 · 불꽃놀이", "Gifts · Fireworks")} title={L("선물 열기", "Open a present")} onClick={() => scene.current?.wish(1190,565)} />
          <button className="cv-friend" aria-label={L("여우의 친구 부르기", "Call the fox’s friend")} title={L("여우의 친구 부르기", "Call the fox’s friend")} onClick={() => scene.current?.wish(1450,712)} />
          <button className="cv-star" aria-label={L("산타 썰매 부르기", "Call Santa's sleigh")} title={L("산타 썰매 부르기", "Call Santa's sleigh")} onClick={() => scene.current?.wish(1231,78)} />
        </>}
      </div>
    </div>
    <h1><span lang="en">Merry Christmas</span><small>{L("산타마을의 겨울밤 · 1895", "ALPINE CHRISTMAS · 1895")}</small></h1>
    <Link className="cv-home" to="/?command"><Icon name="back" /> KOSPIMAP</Link>
    <nav aria-label={L("풍경 설정", "Scene controls")}>
      <button aria-label={motion} title={motion} aria-pressed={!still} onClick={() => pause(!still)}><Icon name={still ? "magic" : "snow"} /></button>
      <button aria-label={share} title={share} onClick={send}><Icon name="share" /></button>
      {document.fullscreenEnabled && <button aria-label={screen} title={screen} onClick={fullscreen}><Icon name={expanded ? "shrink" : "expand"} /></button>}
    </nav>
    {message && <div className="cv-toast" role="status">{message}</div>}
    <CarolPlayer lang={lang} still={still} />
  </div>;
}
