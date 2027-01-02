import {useEffect,useState} from "react";
import {getSessionId} from "../session";
import {sessionAttribution} from "../useActivityTracking";
import {previousInternalPath} from "../router";
import {KEY,book,readBook,ZERO,type Cash,id,sample,type Bar,type Feed,type Holding,type Row} from "./model";

export const consentKey=KEY+".history";
export const storage=(key:string)=>{try{return localStorage.getItem(key)}catch{return null}};
export function loadBook(){
  try{
    const raw=localStorage.getItem(KEY);
    return {raw,...(raw===null?{items:[] as Holding[],cash:ZERO}:readBook(raw)),problem:""};
  }catch{
    return {raw:null,cash:ZERO,items:[] as Holding[],problem:"기존 목록을 읽을 수 없습니다. 브라우저 저장 권한과 백업을 확인하세요. 기존 자료를 보호하기 위해 저장을 중지했습니다."};
  }
}
export function persist(items:Holding[],before:string|null,cash:Cash){
  const raw=JSON.stringify(book(items,cash));
  if(localStorage.getItem(KEY)!==before)throw new Error("다른 탭에서 목록이 변경됐습니다. 새로고침 후 다시 시도하세요.");
  localStorage.setItem(KEY,raw);
  return raw;
}
function owner(){
  const key=KEY+".browser";
  let v=localStorage.getItem(key);
  if(!v || !/^[0-9a-f-]{36}$/i.test(v)){
    v=crypto.randomUUID();
    localStorage.setItem(key,v);
  }
  return v;
}
type Action="add"|"edit"|"remove"|"import"|"export"|"visit"|"snapshot";
export async function report(action:Action,items: Holding[],rows?:Row[]){
  try{
    const source=previousInternalPath()?"internal":sessionAttribution().source_channel;
    const counts=[0,0,0,0];
    items.forEach(x=>counts[(x.market==="US"?2:0)+(x.etf?1:0)]++);
    const consent=action==="snapshot" && storage(consentKey)==="1";
    if(action==="snapshot"&&!consent)return false;
    const body={event_id:crypto.randomUUID(),owner:owner(),session:getSessionId(),action,counts,
      automated:navigator.webdriver===true,device:innerWidth<900?"mobile":"desktop",
      source:["direct","internal","search","social","referral"].includes(source) ? source:"other",
      consent,details:consent?rows?.map(({h,quote})=>({market:h.market,code:h.code,avg:h.avg,pct:quote?.pct??null,at:quote?.at??null})):undefined};
    const r=await fetch("/api/my-invest/event",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),keepalive:true});
    return r.ok && (await r.json()).ok===true;
  }catch{return false;}
}

type Prices={feed:Feed|null; bars:Record<string,Bar[]>; offline:boolean; pending:boolean};
export function usePrices(items:Holding[],needFx:boolean){
  const request=JSON.stringify({...(needFx?{fx:true}:{}),items:items.map(({code,market})=>({code,market}))});
  const [state,set]=useState<Prices>({feed:null,bars:{},offline:false,pending:false});
  const [nonce,bump]=useState(0);
  useEffect(()=>{
    if(!items.length&&!needFx){set({feed:null,bars:{},offline:false,pending:false});return}
    let dead=false,busy=false,controller:AbortController|undefined,timer:number|undefined;
    let closedUntil=0;
    async function refresh(){
      if(dead || busy || document.hidden || Date.now()<closedUntil)return;
      busy=true;
      controller=new AbortController();
      const abort=window.setTimeout(()=>controller?.abort(),9500);
      set(s=>({...s,pending:true}));
      try {
        const response=await fetch("/api/my-invest/quotes",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:request,signal:controller.signal});
        if(!response.ok)throw Error();
        const feed:Feed=await response.json();
        if(!feed.checked||!feed.quotes||!feed.sessions)throw Error();
        if(dead)return;
        if(items.every(h=>["closed","pause"].includes(feed.sessions[h.market]) && feed.quotes[id(h)]) && ((!needFx&&!items.some(h=>h.market==="US")) || feed.fx)){
          closedUntil=(Math.floor(Date.now()/60000)+1)*60000;
        }
        set(s=>{
          const bars:Record<string,Bar[]>={};
          const quotes={...feed.quotes};
          items.forEach(h=>{
            const key=id(h), p=feed.quotes[key],last=s.feed?.quotes[key];
            if(p && last && last.at>p.at)delete quotes[key];
            if(p && quotes[key] && !["closed","pause"].includes(feed.sessions[h.market]) && feed.checked-p.at<180)
              bars[key]=sample(s.bars[key]||[],p,feed.checked);
          });
          return {bars,feed:{...feed,quotes},offline:false,pending:false};
        });
      }catch{
        if(!dead)set(s=>({...s,pending:false,offline:true}));
      }finally{
        clearTimeout(abort);
        busy=false;
      }
    }
    function resume(){
      closedUntil=0;
      clearInterval(timer);
      if(document.hidden){return;}
      void refresh();
      timer=window.setInterval(refresh,10000);
    }
    resume();
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("online",resume);
    return ()=>{dead=true;controller?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",resume);window.removeEventListener("online",resume)};
  },[request,nonce]);
  return {...state,refresh:()=>bump(n=>n+1)};
}
