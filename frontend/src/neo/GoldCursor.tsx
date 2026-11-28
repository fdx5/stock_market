import { useEffect } from "react";
import "./goldCursor.css";

const HAND="data-neon-hand";
const ARROW="data-neon-arrow";

// Components that set their own cursor (cursor:pointer on a card, cursor:default on a label)
// get the matching gold cursor: read the authored cursor on hover and tag the element.
function tagCursor(event: PointerEvent){
  const el=event.target;
  if(!(el instanceof Element))return;
  el.removeAttribute(HAND);el.removeAttribute(ARROW);
  const cursor=getComputedStyle(el).cursor;
  if(cursor==="pointer")el.setAttribute(HAND,"");
  else if(cursor==="default"||cursor==="auto")el.setAttribute(ARROW,"");
}

export default function GoldCursor() {
  useEffect(() => {
    const root=document.documentElement;
    const previous=root.dataset.neonCursor;
    const media=matchMedia("(any-hover: hover) and (any-pointer: fine)");
    let listening=false;
    const sync=()=>{
      if(media.matches)root.dataset.neonCursor="gold";else delete root.dataset.neonCursor;
      if(media.matches!==listening){
        listening=media.matches;
        if(listening)document.addEventListener("pointerover",tagCursor,{passive:true});
        else document.removeEventListener("pointerover",tagCursor);
      }
    };
    sync();media.addEventListener("change",sync);
    return ()=>{media.removeEventListener("change",sync);document.removeEventListener("pointerover",tagCursor);if(previous)root.dataset.neonCursor=previous;else delete root.dataset.neonCursor;};
  },[]);
  return null;
}
