import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type OpenSeadragonType from "openseadragon";
import { SPACE_HERO, SPACE_IMAGES, SPACE_MISSION, SPACE_SOURCE, SPACE_TELESCOPE, pixelCount, previewLevel, previewTiles, tileSource, type SpaceImage } from "./spaceGallery";
import "./spaceGallery.css";

type Viewer = OpenSeadragonType.Viewer;

/** A card preview built from the image's own Deep Zoom tiles (one level, ≤1024 px). */
function Thumb({ image }: { image: SpaceImage }) {
  const { width, height, tiles } = useMemo(() => previewTiles(image, previewLevel(image, 1024)), [image]);
  return <svg className="sg-thumb" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {tiles.map(tile => <image key={tile.href} href={tile.href} x={tile.x} y={tile.y} width={tile.w} height={tile.h} preserveAspectRatio="none" />)}
  </svg>;
}

const isFullscreen = () => !!(document.fullscreenElement || (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement);
function enterFullscreen(element: HTMLElement) {
  const el = element as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (el.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    else el.webkitRequestFullscreen?.();
  } catch { /* iPhone Safari: the stage still fills the window */ }
}
function exitFullscreen() {
  const doc = document as Document & { webkitExitFullscreen?: () => void };
  if (doc.exitFullscreen) doc.exitFullscreen().catch(() => {});
  else doc.webkitExitFullscreen?.();
}
function setImageParam(key: string | null) {
  const url = new URL(window.location.href);
  if (key) url.searchParams.set("img", key); else url.searchParams.delete("img");
  window.history.replaceState(window.history.state, "", url);
}

export default function SpaceGalleryPage() {
  const [index, setIndex] = useState<number | null>(() => {
    const key = new URLSearchParams(window.location.search).get("img");
    const found = SPACE_IMAGES.findIndex(image => image.key === key);
    return found >= 0 ? found : null;
  });
  const [full, setFull] = useState(false), [idle, setIdle] = useState(false), [loading, setLoading] = useState(true);
  const stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLDivElement>(null), viewer = useRef<Viewer | null>(null);
  const wentFull = useRef(false), idleTimer = useRef<number>();
  const image = index == null ? null : SPACE_IMAGES[index];

  /* Clicking a card is the user gesture full screen needs, so the request happens right in
     the click, before React re-renders; the stage is always in the DOM for that reason. */
  const open = useCallback((next: number) => {
    if (stage.current && !isFullscreen()) { wentFull.current = true; enterFullscreen(stage.current); }
    setIndex(next);
  }, []);
  const close = useCallback(() => {
    wentFull.current = false;
    if (isFullscreen()) exitFullscreen();
    setIndex(null);
  }, []);
  const step = useCallback((delta: number) => setIndex(current => current == null ? current : (current + delta + SPACE_IMAGES.length) % SPACE_IMAGES.length), []);
  const toggleFull = useCallback(() => {
    if (isFullscreen()) { wentFull.current = false; exitFullscreen(); }
    else if (stage.current) { wentFull.current = true; enterFullscreen(stage.current); }
  }, []);

  useEffect(() => {
    const onChange = () => {
      const now = isFullscreen();
      setFull(now);
      // Esc leaves full screen: that also closes the viewer it was opened for.
      if (!now && wentFull.current) { wentFull.current = false; setIndex(null); }
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => { document.removeEventListener("fullscreenchange", onChange); document.removeEventListener("webkitfullscreenchange", onChange); };
  }, []);

  // The viewer is created on first use and reused; tiles come straight from STScI.
  useEffect(() => {
    if (!image) { setImageParam(null); return; }
    setImageParam(image.key);
    setLoading(true);
    let cancelled = false;
    import("openseadragon").then(({ default: OpenSeadragon }) => {
      if (cancelled || !canvas.current) return;
      if (!viewer.current) {
        viewer.current = OpenSeadragon({
          element: canvas.current,
          showNavigationControl: false,
          showNavigator: true, navigatorPosition: "BOTTOM_LEFT", navigatorAutoFade: true,
          maxZoomPixelRatio: 2, visibilityRatio: 1, constrainDuringPan: true,
          animationTime: .9, blendTime: .25, zoomPerScroll: 1.4, zoomPerClick: 2,
          gestureSettingsMouse: { scrollToZoom: true, clickToZoom: false, dblClickToZoom: true },
          gestureSettingsTouch: { pinchToZoom: true, dblClickToZoom: true },
          crossOriginPolicy: false,
        });
        viewer.current.addHandler("open", () => setLoading(false));
        viewer.current.addHandler("open-failed", () => setLoading(false));
      }
      viewer.current.open(tileSource(image) as unknown as Parameters<Viewer["open"]>[0]);
    });
    return () => { cancelled = true; };
  }, [image]);
  useEffect(() => () => { viewer.current?.destroy(); viewer.current = null; }, []);

  useEffect(() => {
    if (!image) return;
    const zoom = (factor: number) => { const v = viewer.current; if (v) { v.viewport.zoomBy(factor); v.viewport.applyConstraints(); } };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
      else if (event.key === "ArrowRight") step(1);
      else if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "+" || event.key === "=") zoom(1.6);
      else if (event.key === "-" || event.key === "_") zoom(1 / 1.6);
      else if (event.key === "0") viewer.current?.viewport.goHome();
      else if (event.key === "f" || event.key === "F") toggleFull();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [image, close, step, toggleFull]);

  // Controls fade while you look and come back when the pointer moves.
  const wake = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 2600);
  }, []);
  useEffect(() => { if (image) wake(); return () => window.clearTimeout(idleTimer.current); }, [image, wake]);

  const zoomBy = (factor: number) => { const v = viewer.current; if (v) { v.viewport.zoomBy(factor); v.viewport.applyConstraints(); } };

  return <div className="sg-page">
    <section className="sg-hero" style={{ backgroundImage: `url("${SPACE_HERO}")` }}>
      <div className="sg-hero-inner">
        <p className="sg-eyebrow"><i aria-hidden="true" />DEEP FIELD · NASA ROMAN SPACE TELESCOPE</p>
        <h1>우주 힐링 갤러리</h1>
        <p className="sg-lede">시장에서 잠시 눈을 돌려, 수억 광년 너머를 천천히 확대해 보세요.<br />썸네일을 누르면 전체 화면으로 열리고, 휠·핀치로 끝없이 들어갈 수 있습니다.</p>
        <button type="button" className="sg-start" onClick={() => open(0)}>전체 화면으로 감상 시작 <span aria-hidden="true">›</span></button>
      </div>
    </section>

    <section className="sg-about" aria-labelledby="sg-about-title">
      <figure className="sg-scope">
        <img src={SPACE_TELESCOPE} alt="낸시 그레이스 로먼 우주망원경 상상도" loading="lazy" decoding="async" width={960} height={540} />
        <figcaption>로먼 우주망원경 상상도 · NASA</figcaption>
      </figure>
      <div className="sg-about-text">
        <p className="sg-eyebrow"><i aria-hidden="true" />ABOUT THE TELESCOPE</p>
        <h2 id="sg-about-title">낸시 그레이스 로먼 우주망원경</h2>
        <p>NASA의 차세대 대형 우주망원경으로, ‘허블의 어머니’로 불리는 NASA 첫 수석 천문학자 낸시 그레이스 로먼의 이름을 땄습니다. 허블과 같은 2.4m 주거울을 쓰지만 한 번에 담는 하늘은 허블보다 약 100배 넓어, 넓은 우주를 빠르게 훑는 ‘광시야 적외선 탐사’에 특화돼 있습니다.</p>
        <p>지구에서 약 150만 km 떨어진 L2 지점에서 우주를 팽창시키는 암흑에너지, 우리 은하 곳곳의 외계행성, 수십억 개의 은하를 관측합니다. 아래 이미지들은 로먼이 처음 공개한 사진으로, 원본 해상도 그대로 확대해 볼 수 있습니다.</p>
        <ul className="sg-facts">
          <li><b>2.4 m</b><span>주거울 지름</span></li>
          <li><b>≈100×</b><span>허블 대비 시야</span></li>
          <li><b>L2</b><span>관측 위치 · 150만 km</span></li>
          <li><b>적외선</b><span>광시야 탐사</span></li>
        </ul>
        <a className="sg-more" href={SPACE_MISSION} target="_blank" rel="noopener noreferrer">NASA 미션 페이지 ↗</a>
      </div>
    </section>

    <h2 className="sg-section-title"><span>FIRST LIGHT</span>첫 공개 이미지 {SPACE_IMAGES.length}장</h2>
    <ul className="sg-grid">
      {SPACE_IMAGES.map((item, i) => <li key={item.key}>
        <button type="button" className="sg-card" onClick={() => open(i)} aria-label={`${item.ko} (${item.name}) 전체 화면으로 보기`}>
          <span className="sg-frame"><Thumb image={item} /><span className="sg-hud" aria-hidden="true" /><span className="sg-open" aria-hidden="true">⛶ 전체 화면</span></span>
          <span className="sg-meta">
            <span className="sg-index">{String(i + 1).padStart(2, "0")}</span>
            <strong>{item.ko}</strong>
            <small>{item.name}</small>
            <span className="sg-blurb">{item.blurb}</span>
            <span className="sg-spec">{item.width.toLocaleString()} × {item.height.toLocaleString()} px · {pixelCount(item)}</span>
          </span>
        </button>
      </li>)}
    </ul>

    <p className="sg-credit">이미지: NASA, STScI · Roman Space Telescope 첫 공개 이미지(2026년 12월). 원본 타일은 NASA·STScI 서버에서 직접 불러옵니다. <a href={SPACE_SOURCE} target="_blank" rel="noopener noreferrer">NASA 원문 보기 ↗</a></p>

    <div ref={stage} className={`sg-stage${image ? " is-open" : ""}${idle ? " is-idle" : ""}`} role="dialog" aria-modal="true" aria-hidden={!image} aria-label={image ? `${image.ko} 확대 보기` : undefined} onPointerMove={wake} onPointerDown={wake}>
      <div ref={canvas} className="sg-canvas" />
      {image && loading && <div className="sg-loading" aria-live="polite">불러오는 중…</div>}
      {image && <>
        <header className="sg-bar">
          <div><span className="sg-index">{String((index ?? 0) + 1).padStart(2, "0")} / {String(SPACE_IMAGES.length).padStart(2, "0")}</span><strong>{image.ko}</strong><small>{image.name}</small></div>
          <div className="sg-actions">
            <button type="button" onClick={toggleFull} title="전체 화면 (F)">{full ? "⤡ 창 모드" : "⛶ 전체 화면"}</button>
            <button type="button" onClick={close} title="닫기 (Esc)" aria-label="닫기">✕</button>
          </div>
        </header>
        <button type="button" className="sg-nav is-prev" onClick={() => step(-1)} aria-label="이전 이미지">‹</button>
        <button type="button" className="sg-nav is-next" onClick={() => step(1)} aria-label="다음 이미지">›</button>
        <div className="sg-zoom">
          <button type="button" onClick={() => zoomBy(1.6)} aria-label="확대">＋</button>
          <button type="button" onClick={() => zoomBy(1 / 1.6)} aria-label="축소">－</button>
          <button type="button" onClick={() => viewer.current?.viewport.goHome()} aria-label="전체 보기">⌂</button>
        </div>
        <p className="sg-hint">휠·핀치 확대 · 드래그 이동 · ← → 다른 이미지 · Esc 닫기</p>
        <p className="sg-stage-credit">NASA, STScI</p>
      </>}
    </div>
  </div>;
}
