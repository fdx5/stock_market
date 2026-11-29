import { useEffect, useRef, useState } from "react";
import { loadApi, type YtPlayer } from "../../youtubePlayer";
import { envelopeLevel, loadBgmEnvelope } from "../../bgmEnvelope";
import { setDeskBgmOn } from "../../desk2/deskBgmStore";

const track = "TZgFg0Ok7W0";
const song = "Deep work music";
export default function WaveMusic({lang}:{lang:"en"|"ko"}) {
  const [open, setOpen] = useState(false), [playing, setPlaying] = useState(false), [error, setError] = useState(false);
  const host = useRef<HTMLDivElement>(null), bars = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open || !host.current) return;
    const target = host.current;
    const iframe = document.createElement("iframe");
    iframe.title = song;
    iframe.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.src = "https://www.youtube.com/embed/" + track + "?enablejsapi=1&playsinline=1&autoplay=1&origin=" + encodeURIComponent(location.origin);
    target.appendChild(iframe);
    let active = true, player: YtPlayer | undefined;
    const openingTimeout = window.setTimeout(() => { if (active) setError(true); }, 15000);
    let timer = 0, update = 0;
    const doc = loadBgmEnvelope(track);
    const sync = async (run:boolean) => {
      const ticket = ++update;
      clearInterval(timer);
      const envelope = await doc;
      if (!active || ticket !== update || !bars.current) return;
      const elements = Array.from(bars.current.children) as HTMLElement[];
      const draw = () => {
        const time = player?.getCurrentTime?.() ?? 0;
        elements.forEach((bar,i)=>{ bar.style.transform = "scaleY(" + (run && envelope ? Math.max(.10,envelopeLevel(envelope,time,i,elements.length)) : .1) + ")"; });
      };
      draw();
      if (run && envelope) timer = window.setInterval(draw, 80);
    };
    loadApi().then(api => {
      if (!active) return;
      player = new api.Player(iframe, {events:{
        onReady: e => { if (active) { clearTimeout(openingTimeout); setError(false); e.target.setVolume(42); e.target.playVideo(); } },
        onStateChange: e => { if (active) { setPlaying(e.data===1); void sync(e.data===1); } },
        onError: () => { if (active) { setError(true); setPlaying(false); void sync(false); } }
      }});
    }).catch(()=>{if(active) setError(true);});
    return () => { active=false; clearTimeout(openingTimeout); clearInterval(timer); player?.destroy(); iframe.remove(); };
  },[open]);
  return <div className="wz-music">
    <button aria-expanded={open} onClick={()=>{if (!open) setDeskBgmOn(false,false); setOpen(!open);setError(false);setPlaying(false);}}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 17V6l11-3v11M9 17a3 3 0 1 1-3-3h3m11 0a3 3 0 1 1-3-3h3"/></svg>{lang==="ko"?"음악":"Music"}
    </button>
    {open && <aside className="wz-player"><div className="wz-track"><strong>{song}</strong><span className="wz-eq" ref={bars} aria-label={lang==="ko"?"주파수 레벨":"Frequency levels"} data-playing={playing}>{Array.from({length:12},(_,i)=><i key={i}/>)}</span></div>
      <div className="wz-video" ref={host}/>
      {error && <p>{lang==="ko"?"플레이어 연결을 확인해 주세요.":"Check the player connection."} <a href={"https://www.youtube.com/watch?v="+track} target="_blank" rel="noreferrer">YouTube ↗</a></p>}
    </aside>}
  </div>;
}
