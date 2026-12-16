import type { ComponentType } from "react";
import type { OverviewProps } from "./ControlOverview";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useEnglishNames } from "./useEnglishNames";
import { api, type IndicatorPoint } from "../api/client";
import { Link, navigate } from "../router";
import { useLanguage } from "../i18n/LanguageContext";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";
import { pct, toneOf } from "../desk2/lib";
import { isUsAtlas, useAtlasMiniMaps, type AtlasMarket } from "./useAtlasMiniMaps";
import { hasReturn, quoteChange, quoteColor, quotePct, tickerChangePct, tradingValue } from "./marketQuote";
import { marketScanner, type ScannerOrder } from "./marketScannerModel";
import { useFxLevel } from "./settings";
import StockLogo from "../components/StockLogo";
import PulseInvestorFlow from "./PulseInvestorFlow";
import ScannerStockCards from "./ScannerStockCards";
import ScannerIndexEditor from "./ScannerIndexEditor";
import NeoIcon from "./NeoIcon";
import { useScannerIndices } from "./useScannerIndices";
import { normalizeIndexPreferences, shownIndices } from "./scannerIndexPreferences";
import { useContentScroll } from "../useContentScroll";
import { pinnedScrollOffset } from "../scrollNavigation";
import "./marketScanner.css";
import "./marketScannerFx.css";
import "./marketScannerNeon.css";
import "./scannerIndexCards.css";

const MARKETS=[{key:"kospi",label:"KOSPI",to:"/map",symbol:""},{key:"kosdaq",label:"KOSDAQ",to:"/kosdaq-map",symbol:""},{key:"nasdaq",label:"NASDAQ",to:"/nasdaq-map",symbol:"^IXIC"},{key:"dow",label:"DOW",to:"/dow-map",symbol:"^DJI"}] as const;
const DEFAULT_STOCK_LIMIT=32;
const histories=new Map<string,Promise<IndicatorPoint[]>>();
const price=(value?:number|null)=>value!=null&&Number.isFinite(value)&&value>0?value.toLocaleString("en-US",{maximumFractionDigits:2}):"—";
function quoteTime(value?:string|number|null) {
  if(!value)return "—";
  const date=new Date(typeof value==="number"?value*1000:value);
  return Number.isFinite(+date)?date.toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false})+" KST":"—";
}
function MiniTrend({values,label,tone}:{values:number[];label:string;tone:string}) {
  const id=useId().replace(/:/g,"");
  const points=values.filter(value=>Number.isFinite(value)&&value>0);
  if(points.length<2)return <span className="sc-trend-pending">—</span>;
  const low=Math.min(...points),high=Math.max(...points),spread=high-low||Math.abs(low)*.01||1;
  const path=points.map((value,i)=>`${i?"L":"M"}${(2+i/(points.length-1)*126).toFixed(2)},${(31-(value-low)/spread*26).toFixed(2)}`).join(" ");
  return <svg className={`sc-trend is-${tone}`} viewBox="0 0 130 36" role="img" aria-label={label}>
    <defs><linearGradient id={`${id}-field`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".32"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient><filter id={`${id}-light`} x="-15%" y="-50%" width="130%" height="200%"><feGaussianBlur stdDeviation="1.6"/></filter></defs>
    <path d={`${path}L128 36L2 36Z`} fill={`url(#${id}-field)`}/>
    <path d={path} fill="none" stroke="currentColor" strokeWidth="3.5" opacity=".65" filter={`url(#${id}-light)`}/>
    <path key={path} className="sc-trend-line" pathLength="1" d={path} fill="none" stroke="currentColor" strokeWidth="1.45" vectorEffect="non-scaling-stroke"/>
    <circle className="sc-trend-head" cx="128" cy={31-(points[points.length-1]-low)/spread*26} r="1.6" fill="#fff4f6"/>
  </svg>;
}

/** A compact quote board. Equal reading space; size differences use an explicit bar. */
export default function MarketScanner({market,onMarketChange,overview:Overview}:{overview?:ComponentType<OverviewProps>|null;market:AtlasMarket;onMarketChange:(market:AtlasMarket)=>void}) {
  const {lang}=useLanguage(),L=(ko:string,en:string)=>lang==="ko"?ko:en;
  const gridId=useId();
  const [order,setOrder]=useState<ScannerOrder>("cap"),[sector,setSector]=useState<string|null>(null);
  const [selected,setSelected]=useState<string|null>(null),[expanded,setExpanded]=useState(false),[columns,setColumns]=useState(8);
  const indexPrefs=useScannerIndices(),[editingIndices,setEditingIndices]=useState(false),indexEditButton=useRef<HTMLButtonElement>(null);
  const shownMarkets=indexPrefs.shown.map(key=>MARKETS.find(item=>item.key===key)!);
  const [history,setHistory]=useState<Record<string,IndicatorPoint[]>>({});
  const [reducedMotion,setReducedMotion]=useState(()=>matchMedia("(prefers-reduced-motion: reduce)").matches);
  const gridRef=useRef<HTMLDivElement>(null),positions=useRef(new Map<string,{x:number;y:number}>());
  const fieldRef=useRef<HTMLDivElement>(null),sectionRef=useRef<HTMLElement>(null);
  const quoteLedger=useRef(new Map<string,string>());
  const lastRefresh=useRef<{market:AtlasMarket;version:number;count:number}|null>(null);
  const lastLit=useRef(new Set<string>());
  const controlsRef=useRef<HTMLDivElement>(null);
  const alignControls=useContentScroll(controlsRef);
  const animations=useRef<Animation[]>([]),fx=useFxLevel();
  const indices=useMarketIndices(),ticker=useMarketTicker(),snapshots=useAtlasMiniMaps();
  const ixic=ticker.find(item=>item.symbol==="^IXIC"),dji=ticker.find(item=>item.symbol==="^DJI"),snapshot=snapshots[market];
  const us=isUsAtlas(market);
  const quotes={kospi:{price:indices.kospi?.close,change:indices.kospi?.change_pct,points:indices.kospi?.change,at:indices.kospi?.updated_at},kosdaq:{price:indices.kosdaq?.close,change:indices.kosdaq?.change_pct,points:indices.kosdaq?.change,at:indices.kosdaq?.updated_at},nasdaq:{price:ixic?.price,change:tickerChangePct(ixic),points:ixic?.change,at:ixic?.quote_time},dow:{price:dji?.price,change:tickerChangePct(dji),points:dji?.change,at:dji?.quote_time}};
  const usTrend={nasdaq:ixic?.points??[],dow:dji?.points??[]};
  const model=useMemo(()=>marketScanner(snapshot.items,order,sector),[snapshot.items,order,sector]);
  const en=useEnglishNames(useMemo(()=>snapshot.items.flatMap(item=>[item.name,item.sector]),[snapshot.items]));
  const visible=expanded?model.stocks:model.stocks.slice(0,DEFAULT_STOCK_LIMIT);
  const active=visible.find(item=>item.code===selected)??visible[0];
  const remaining=model.stocks.length-DEFAULT_STOCK_LIMIT;
  const config=MARKETS.find(item=>item.key===market)!;
  const money=(n:number)=>us?`$${Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1}).format(n)}`:n>=1e12?`${(n/1e12).toFixed(1)}${L("조","T KRW")}`:`${(n/1e8).toFixed(0)}${L("억"," ×100M KRW")}`;
  useEffect(()=>{
    let live=true;
    for(const key of ["kospi","kosdaq"] as const){
      let request=histories.get(key);
      if(!request){request=api.indexHistory(key==="kospi"?"KOSPI":"KOSDAQ",1).then(response=>response.points.filter(p=>Number.isFinite(p.close)&&p.close>0).sort((a,b)=>a.date.localeCompare(b.date)).slice(-30));histories.set(key,request);request.catch(()=>histories.delete(key));}
      request.then(points=>{if(live)setHistory(old=>({...old,[key]:points}));}).catch(()=>{});
    }
    return()=>{live=false;};
  },[]);
  useEffect(()=>{
    // Ambient neon runs only while the board is on screen.
    const section=sectionRef.current;if(!section)return;
    const observer=new IntersectionObserver(([entry])=>{section.dataset.live=entry.isIntersecting?"on":"off";});
    observer.observe(section);return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const media=matchMedia("(prefers-reduced-motion: reduce)");
    const update=()=>setReducedMotion(media.matches);media.addEventListener("change",update);
    return()=>media.removeEventListener("change",update);
  },[]);
  useEffect(()=>{
    const grid=gridRef.current;if(!grid)return;
    const observer=new ResizeObserver(entries=>{
      const width=entries[0].contentRect.width;
      const cellWidth=width<=480?112:139;
      setColumns(Math.max(2,Math.min(8,Math.floor(width/cellWidth))));
    });observer.observe(grid);return()=>observer.disconnect();
  },[]);
  const layoutKey=`${market}:${sector}:${order}:${visible.map(item=>item.code).join(",")}:${columns}`;
  useLayoutEffect(()=>{
    const grid=gridRef.current;if(!grid)return;
    animations.current.forEach(animation=>animation.cancel());animations.current=[];
    const next=new Map<string,{x:number;y:number}>(),reduced=reducedMotion||fx==="minimal";
    let introduced=false;
    for(const element of grid.querySelectorAll<HTMLButtonElement>(".sc-stock")){
      const key=element.dataset.code!,point={x:element.offsetLeft,y:element.offsetTop},previous=positions.current.get(key);
      next.set(key,point);
      if(!reduced&&previous&&(previous.x!==point.x||previous.y!==point.y))animations.current.push(element.animate([{transform:`translate(${previous.x-point.x}px,${previous.y-point.y}px)`,opacity:.6},{transform:"translate(0,0)",opacity:1}],{duration:420,easing:"cubic-bezier(.2,.75,.25,1)"}));
      if(!previous)introduced=true;
    }
    if(!reduced&&introduced&&!document.hidden&&fieldRef.current)animations.current.push(fieldRef.current.animate([{transform:"translate3d(0,-110px,0)",opacity:0},{opacity:.85,offset:.18},{transform:`translate3d(0,${grid.clientHeight+40}px,0)`,opacity:0}],{duration:850,easing:"cubic-bezier(.18,.6,.3,1)"}));
    positions.current=next;
    return()=>{animations.current.forEach(animation=>animation.cancel());animations.current=[];};
  },[layoutKey,fx,reducedMotion]);
  const quoteKey=`${market}:${snapshot.generatedAt}:${snapshot.refreshVersion??0}:${visible.map(item=>`${item.code}:${item.close}:${item.change_pct}`).join("|")}`;
  useEffect(()=>{
    const next=new Map<string,string>(),effects:Animation[]=[];
    const grid=gridRef.current,changed:HTMLButtonElement[]=[];
    const allowed=fx!=="minimal"&&!reducedMotion&&!document.hidden&&!!grid&&grid.getBoundingClientRect().bottom>0&&grid.getBoundingClientRect().top<innerHeight;
    for(const item of visible){
      const key=`${market}:${item.code}`,signature=`${item.close}:${item.change_pct}`;
      next.set(key,signature);
      if(allowed&&quoteLedger.current.has(key)&&quoteLedger.current.get(key)!==signature){
        const element=gridRef.current?.querySelector<HTMLButtonElement>(`[data-code="${CSS.escape(item.code)}"]`);
        if(element)changed.push(element);
        const meter=element?.querySelector<HTMLElement>(".sc-stock-meter>i");
        if(meter)effects.push(meter.animate([{opacity:1,transform:"scaleY(3)"},{opacity:.65,transform:"scaleY(1)"}],{duration:750,easing:"ease-out"}));
      }
    }
    const previous=lastRefresh.current;
    const refreshed=previous?.market===market&&previous.count>0&&previous.version!==(snapshot.refreshVersion??0);
    if(allowed&&refreshed&&grid){
      // Keep the random refresh heartbeat alongside all actual quote changes.
      const candidates=[...grid.querySelectorAll<HTMLButtonElement>(".sc-stock")].filter(element=>!changed.includes(element));
      for(let i=candidates.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[candidates[i],candidates[j]]=[candidates[j],candidates[i]];}
      candidates.sort((a,b)=>Number(lastLit.current.has(a.dataset.code!))-Number(lastLit.current.has(b.dataset.code!)));
      const lit=candidates.slice(0,Math.min(fx==="full"?8:6,Math.max(2,Math.ceil(visible.length*.13))));
      lastLit.current=new Set(lit.map(element=>element.dataset.code!));
      lit.forEach(element=>{
        const glow=element.animate([{opacity:0},{opacity:.95,offset:.1},{opacity:.85,offset:.28},{opacity:.12,offset:.43},{opacity:1,offset:.58},{opacity:.8,offset:.72},{opacity:0}],{pseudoElement:"::after",duration:1400+Math.random()*200,delay:Math.random()*350,easing:"ease-out"});
        glow.id="scanner-refresh-glow";effects.push(glow);
      });
    }
    if(allowed&&changed.length){
      // Every actual quote change gets a distinct, immediate two-beat flash.
      changed.forEach(element=>{
        const glow=element.animate([{opacity:0},{opacity:1,offset:.08},{opacity:1,offset:.25},{opacity:.08,offset:.4},{opacity:1,offset:.55},{opacity:.95,offset:.72},{opacity:0}],{pseudoElement:"::after",duration:1400,easing:"ease-out"});
        glow.id="scanner-change-flash";effects.push(glow);
        const light=element.animate([{filter:"brightness(1)"},{filter:"brightness(1.65)",offset:.08},{filter:"brightness(1.4)",offset:.25},{filter:"brightness(1)",offset:.4},{filter:"brightness(1.6)",offset:.55},{filter:"brightness(1.35)",offset:.72},{filter:"brightness(1)"}],{duration:1400,easing:"ease-out"});
        light.id="scanner-change-light";effects.push(light);
      });
    }
    lastRefresh.current={market,version:snapshot.refreshVersion??0,count:visible.length};
    const stopHidden=()=>{if(document.hidden)effects.forEach(effect=>effect.cancel());};
    document.addEventListener("visibilitychange",stopHidden);
    quoteLedger.current=next;return()=>{document.removeEventListener("visibilitychange",stopHidden);effects.forEach(effect=>effect.cancel());};
  },[quoteKey,fx,reducedMotion]);
  const switchMarket=(key:AtlasMarket)=>{onMarketChange(key);setSector(null);setSelected(null);setExpanded(false);positions.current.clear();};
  // A hidden index never stays on screen: fall back to the top shown one.
  useEffect(()=>{if(!indexPrefs.shown.includes(market))switchMarket(indexPrefs.shown[0]);},[indexPrefs.shown.join(),market]);
  const toggleExpanded=()=>{
    if(expanded&&controlsRef.current&&controlsRef.current.getBoundingClientRect().top<pinnedScrollOffset())alignControls();
    setExpanded(value=>!value);
  };
  const filters:[ScannerOrder,string][]=[["cap",L("시총순","Size")],["return",L("등락순","Return")],["activity",L("거래대금순","Turnover")],["sector",L("업종별","Sector")]];
  return <section ref={sectionRef} className="sc-scanner" aria-labelledby="sc-title" data-market={market} data-quote={us?"us":undefined} data-live="off">
    {Overview ? <Overview market={market} changeMarket={switchMarket} quotes={quotes} snapshot={snapshot}
      shown={indexPrefs.shown} series={{kospi:history.kospi?.map(p=>p.close)??[],kosdaq:history.kosdaq?.map(p=>p.close)??[],...usTrend}}
      edit={<button type="button" ref={indexEditButton} onClick={()=>setEditingIndices(true)} aria-haspopup="dialog"><NeoIcon name="settings"/>{L("지수 편집","Edit")}</button>} /> : <>
    <i className="sc-hud-corner is-tl" aria-hidden="true"/><i className="sc-hud-corner is-tr" aria-hidden="true"/><i className="sc-hud-corner is-bl" aria-hidden="true"/><i className="sc-hud-corner is-br" aria-hidden="true"/>
    <header className="sc-heading"><h2 id="sc-title" key={market} data-text={L("시장 스캐너","Market scanner")}><i className="sc-live-dot" aria-hidden="true"/>{L("시장 스캐너","Market scanner")}<span className="sc-hud-tag" aria-hidden="true">SCAN//{market==="nasdaq"?"US-NASDAQ":market==="dow"?"US-DOW":market==="kospi"?"KR-KOSPI":"KR-KOSDAQ"}</span></h2><p>{L("최근 제공 시세 · 전일 대비","Latest supplied quotes · vs. previous close")}<span>{quoteTime(snapshot.generatedAt)}</span>{snapshot.delayed&&<b>{L("갱신 지연","Delayed")}</b>}<button ref={indexEditButton} type="button" className="sc-index-edit" onClick={()=>setEditingIndices(true)} aria-haspopup="dialog" title={L("표시할 지수와 우선순위 편집","Choose indices and their priority")}><NeoIcon name="settings"/>{L("편집","Edit")}</button></p></header>
    <div className="sc-markets sc-index-deck" role="group" aria-label={L("시장 선택","Select market")} style={{"--sc-market-count":shownMarkets.length} as CSSProperties}>{shownMarkets.map(config=>{
      const quote=quotes[config.key],points=config.key==="nasdaq"||config.key==="dow"?usTrend[config.key]:(history[config.key]??[]).map(point=>point.close);
      const description=isUsAtlas(config.key)?L("제공 추세. 시간 간격 미제공.","Supplied trend; time intervals unavailable."):L("최근 30거래일 종가","Last 30 daily closes");
      const moveTone=toneOf(quote.points??quote.change),active=market===config.key;
      return <button type="button" key={config.key} className={`sc-index-card is-${toneOf(quote.change)}`} data-quote={isUsAtlas(config.key)?"us":"kr"} aria-pressed={active} onClick={()=>switchMarket(config.key)} title={`${description} · ${quoteTime(quote.at)}`}><i className="sc-ic-hud" aria-hidden="true"/><span>{config.label}<small>{isUsAtlas(config.key)?"US":"KR"}</small><em className="sc-ic-state" aria-hidden="true">{active?L("보는 중","VIEWING"):L("보기","VIEW")}<i>›</i></em></span><div><strong>{price(quote.price)}</strong><b className={`sc-index-move is-${moveTone}`}><i className="sc-ic-arrow" aria-hidden="true">{moveTone==="up"?"▲":moveTone==="down"?"▼":"■"}</i><span>{quoteChange(quote.points)}{quote.points!=null&&Number.isFinite(quote.points)&&<span className="sc-index-unit">P</span>}</span><span>{quotePct(quote.change)}</span></b></div><MiniTrend values={points} tone={toneOf(quote.change)} label={`${config.label} · ${description}`}/></button>;
    })}</div>
    <div className="sc-breadth"><div><span>{L("등락 분포","Breadth")}</span><b className="sc-up">↑ {model.up}</b><b className="sc-down">↓ {model.down}</b><small>{L("보합","Flat")} {model.flat}</small>{model.unknown>0&&<small>{L("미확인","Unknown")} {model.unknown}</small>}</div><div className="sc-breadth-track" role="img" aria-label={`${model.up} up, ${model.down} down, ${model.flat} flat, ${model.unknown} unknown`}>{[[model.up,"up"],[model.flat,"flat"],[model.down,"down"],[model.unknown,"unknown"]].map(([count,tone])=><i key={tone} className={`sc-${tone}`} style={{flex:Number(count)}}/>)}</div><Link to={config.to}>{L("전체 맵","Full map")} ↗</Link></div>
    {!us && (market === "kospi" || market === "kosdaq") && <PulseInvestorFlow key={`flow-${market}`} market={market} inline
      source={market === "kospi" ? indices.kospiInvestor : indices.kosdaqInvestor}
      quote={market === "kospi" ? indices.kospi : indices.kosdaq} />}
    </>}
    <ScannerStockCards comparison={!!Overview} key={`cards-${market}`} market={market} snapshot={snapshot.items} />
    <div ref={controlsRef} className="sc-controls"><div className="sc-count"><strong>{L("주요 종목","Leading stocks")}</strong><span>{visible.length}<small> / {model.stocks.length}</small></span></div><div role="group" aria-label={L("종목 정렬","Sort stocks")}>{filters.map(([key,label])=><button key={key} aria-pressed={order===key} onClick={()=>setOrder(key)}>{label}</button>)}</div><label className="sc-sector-filter"><span className="sc-sr-only">{L("업종 선택","Select sector")}</span><select aria-label={L("업종 선택","Select sector")} value={sector??""} onChange={event=>{setSector(event.target.value||null);setSelected(null);setExpanded(false);}}><option value="">{L("전체 업종","All sectors")}</option>{model.sectors.map(group=><option key={group.name} value={group.name}>{en(group.name)} ({group.count})</option>)}</select></label></div>
    <div id={gridId} ref={gridRef} className="sc-grid" style={{"--sc-columns":columns} as CSSProperties} role="group" aria-label={L("종목 시세","Stock quotes")}>
      {visible.map(item=>{
        const known=hasReturn(item),color=quoteColor(item),turnover=tradingValue(item);
        const meter=order==="activity"?turnover.value/model.maxTrade:item.marcap/model.maxCap;
        return <button className={`sc-stock${item.code===active?.code?" is-selected":""}`} key={item.code} data-code={item.code} aria-current={item.code===active?.code?"true":undefined} onClick={()=>navigate(`/stock/${encodeURIComponent(item.code)}`)} onPointerEnter={event=>{if(event.pointerType==="mouse")setSelected(item.code);}} onFocus={()=>setSelected(item.code)} title={`${L("상세 보기","Open details")} · ${en(item.name)} · ${item.sector?en(item.sector):"—"} · ${price(item.close)} · ${known?pct(item.change_pct):L("등락 미확인","Return unavailable")}`} style={{"--sc-color":color,"--sc-strength":known?Math.min(Math.abs(item.change_pct)/8,.75):0} as CSSProperties}>
          <span className="sc-stock-name"><StockLogo code={item.code} name={item.name} className="sc-stock-logo"/><span>{us?item.code:en(item.name)}</span></span><b className="sc-stock-return">{known?pct(item.change_pct):"—"}</b><span className="sc-stock-price">{price(item.close)}</span><small>{order==="activity"?(turnover.value?money(turnover.value)+(turnover.estimated?"*":""):"—"):us?`${item.marcap.toFixed(2)}%`:money(item.marcap)}</small><i className="sc-stock-meter" aria-hidden="true"><i style={{width:`${meter*100}%`}}/></i>
        </button>;
      })}
      {!model.stocks.length&&<div className="sc-empty">{snapshot.settled?L("시장 데이터를 확인하고 있습니다.","Market data is unavailable."):L("시장 데이터를 불러오는 중입니다.","Loading market data.")}</div>}
      <div ref={fieldRef} className="sc-scan-field" aria-hidden="true"/>
      <div className="sc-ambient-scan" aria-hidden="true"/>
    </div>
    <div className="sc-board-footer"><span>{order==="activity"?L("막대: 상대 거래대금 · * 종가×거래량 추정","Bar: relative turnover · * estimated close × volume"):market==="dow"?L("막대: 상대 가격 비중","Bar: relative price weight"):us?L("막대: 상대 시가총액 비중","Bar: relative market-cap share"):L("막대: 상대 시가총액","Bar: relative market cap")}</span>{remaining>0&&<button type="button" className="sc-expand" onClick={toggleExpanded} aria-expanded={expanded} aria-controls={gridId}>{expanded?L("접기","Show less"):L(`더보기 · ${remaining}종목`, `Show ${remaining} more`)}<b aria-hidden="true">{expanded?"−":"+"}</b></button>}</div>
    {active&&<div className="sc-selected" style={{"--sc-color":quoteColor(active)} as CSSProperties}><div><i/><strong>{en(active.name)}</strong><span>{active.code}</span><span>{active.sector?en(active.sector):"—"}</span></div><div><strong>{price(active.close)}</strong><b className={`is-${toneOf(hasReturn(active)?active.change_pct:undefined)}`}>{hasReturn(active)?pct(active.change_pct):"—"}</b><Link to={`/stock/${encodeURIComponent(active.code)}`}>{L("상세","Details")} ↗</Link></div></div>}
    {editingIndices&&<ScannerIndexEditor value={indexPrefs.preferences} customized={indexPrefs.customized} returnFocus={indexEditButton} onClose={()=>setEditingIndices(false)}
      onSave={value=>{indexPrefs.save(value);setEditingIndices(false);switchMarket(shownIndices(value??normalizeIndexPreferences(null))[0]);}}/>}
    {!indexPrefs.persisted&&<p className="sc-pin-status" role="status">{L("브라우저 저장을 사용할 수 없어 이번 방문에만 적용됩니다.","Browser storage is unavailable. Changes apply to this visit only.")}</p>}
  </section>;
}
