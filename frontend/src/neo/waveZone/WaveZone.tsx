import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { useLanguage } from "../../i18n/LanguageContext";
import { enterRoom } from "./scene";
import { Link } from "../../router";
import { marketNames, type MarketSelection, type WaveMarket } from "./marketWindows";
import "./waveZone.css";

const paths = {
  wave: "M1 10c4 0 4-6 8-6s4 6 8 6 5-5 7-5M1 16c4 0 4-6 8-6s4 6 8 6 5-5 7-5M1 22c4 0 4-6 8-6s4 6 8 6 5-5 7-5",
  screen: "M3 5h18v13H3zM8 21h8M12 18v3M6 9h3m2 0h2m2 0h3M6 13h6m2 0h4",
  seat: "M5 12V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5M5 11H2v7h20v-7h-3v4H5zM5 18v3m14-3v3",
  expand: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v5m0-9v.1",
};
export function Icon({name}:{name:keyof typeof paths}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
export default function WaveZone() {
  const canvas = useRef<HTMLCanvasElement | null>(null), viewport = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof enterRoom>>();
  const [failure, fail] = useState(false), [version, retry] = useState(0);
  const [status, setStatus] = useState(""), [led, setLed] = useState(true), [seated, sit] = useState(false);
  const [expanded, expand] = useState(false), [guide, showGuide] = useState(false);
  const [stock, selectStock] = useState<MarketSelection | null>(null);
  const [market, setMarket] = useState<WaveMarket>("KOSPI");
  const { lang } = useLanguage();
  const L = (ko:string,en:string) => lang === "ko" ? ko : en;
  useEffect(() => {
    const el = document.createElement("canvas");
    el.className = "wz-view";
    el.tabIndex = 0;
    el.setAttribute("aria-label", viewport.current!.getAttribute("aria-label")!);
    viewport.current!.appendChild(el);
    canvas.current = el;
    try {
      scene.current = enterRoom(el, setStatus, () => fail(true), selectStock, controls.current!);
      el.focus({preventScroll:true});
    } catch (error) { console.error("Wave Zone", error); fail(true); }
    return () => { scene.current?.dispose(); scene.current = undefined; canvas.current = null; el.remove(); };
  }, [version]);
  useEffect(() => { scene.current?.setLed(led); }, [led, version]);
  useEffect(() => { scene.current?.setMarket(market); }, [market, version]);
  useEffect(() => { scene.current?.setSeated(seated); }, [seated, version]);
  useEffect(() => {
    const escape = (e:KeyboardEvent) => { if (e.key === "Escape") { expand(false); showGuide(false); selectStock(null); } };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const stick = (event:PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const r = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX-r.left-r.width/2)/(r.width*.35), y = (event.clientY-r.top-r.height/2)/(r.height*.35);
    const scale = Math.max(1, Math.hypot(x,y));
    scene.current?.setStick(x/scale,y/scale);
    event.currentTarget.style.setProperty("--stick-x", (x/scale*18)+"px");
    event.currentTarget.style.setProperty("--stick-y", (y/scale*18)+"px");
  };
  return <section className="wz" data-expanded={expanded || undefined} aria-label="Wave Zone">
    <div ref={viewport} className="wz-viewport" aria-label={L("파도 라운지 3D 탐험. WASD 이동, 드래그로 둘러보기","Wave lounge. WASD to walk, drag to look.")}/>
    <div className="wz-window-controls" ref={controls} hidden={!led || failure} role="group" aria-label={L("중앙창 시장 선택", "Select a market on the center window")}>
      {marketNames.map(name => <button type="button" key={name} aria-pressed={market === name} onClick={() => {setMarket(name);selectStock(null);}}>{name}</button>)}
    </div>
    <header className="wz-head"><div className="wz-title"><Icon name="wave"/><h1>Wave Zone</h1></div>
      <div className="wz-options"><button aria-label={L("탐험 도움말","Controls")} aria-expanded={guide} onClick={()=>showGuide(!guide)}><Icon name="info"/></button><button aria-label={expanded?L("기본 화면","Exit immersive view"):L("몰입 화면","Immersive view")} aria-pressed={expanded} onClick={()=>expand(!expanded)}><Icon name="expand"/></button></div>
    </header>
    {guide && <aside className="wz-guide"><strong>{L("라운지 탐험","Lounge controls")}</strong><p>{L("WASD, 방향키 또는 왼쪽 터치 스틱으로 이동합니다. 화면을 드래그하거나 Q·E로 시야를 돌리세요. LED 종목을 누르면 등락률을 볼 수 있습니다.","Walk with WASD, arrow keys or the touch stick. Drag the view or press Q or E to look around. Select a tile to see its daily change.")}</p><small>{status}</small></aside>}
    {failure && <div className="wz-failure" role="alert"><strong>{L("3D 화면을 열 수 없습니다","3D rendering is unavailable")}</strong><p>{L("브라우저의 하드웨어 가속을 확인해 주세요.","Check hardware acceleration in your browser.")}</p><button onClick={()=>{ fail(false); retry(n=>n+1); }}>{L("다시 열기","Try again")}</button></div>}
    {!seated && <div className="wz-stick" aria-label={L("이동 스틱","Movement stick")} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId); stick(e);}} onPointerMove={stick} onLostPointerCapture={e=>{scene.current?.setStick(0,0); e.currentTarget.style.removeProperty("--stick-x"); e.currentTarget.style.removeProperty("--stick-y");}}><i/></div>}
    {stock && led && <aside className="wz-stock" aria-live="polite">
      <small>{stock.market} · {stock.code}</small>
      <Link to={"/stock/" + encodeURIComponent(stock.code.replace(".", "-"))}>{stock.name || stock.code}</Link>
      <strong>{stock.change}</strong>
      <button type="button" onClick={() => selectStock(null)} aria-label={L("종목 닫기", "Dismiss stock")}>×</button>
    </aside>}
    <div className="wz-dock">
      <button disabled={failure} aria-pressed={led} onClick={()=>{setLed(!led);selectStock(null);canvas.current?.focus();}}><Icon name="screen"/><span>LED</span><b className="wz-switch"/></button>
      <button disabled={failure} aria-pressed={seated} onClick={()=>{sit(!seated);canvas.current?.focus();}}><Icon name="seat"/><span>{seated?L("일어서기","Stand up"):L("소파에 앉기","Take a seat")}</span></button>
    </div>
  </section>;
}
