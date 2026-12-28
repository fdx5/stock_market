import {useEffect,useMemo,useRef,useState} from 'react';
import {dronePlaceId,type DronePlace} from './dronePlaces';
import * as THREE from 'three';
import {clampTunnel as clamp,tunnelRoute,type UndergroundRoad} from './tunnelRoute';
import {tunnelScene,type FixtureKit} from './tunnelScene';
import './drone-underground.css';

export default function DroneUnderground({lat,lon,close,onExploreMove}:{lat:number;lon:number;close:()=>void;onExploreMove?:(place:DronePlace)=>void}){
 const ref=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null);
 const [data,setData]=useState<{roads:UndergroundRoad[];kit:FixtureKit}|null>(null);
 const [error,fail]=useState(''),[term,search]=useState(''),[route,choose]=useState<UndergroundRoad|null>(null);
 const [run,play]=useState(true),[speed,setSpeed]=useState(60),[meter,report]=useState(0);
 const controls=useRef({s:0,x:0,h:1.72,yaw:0,pitch:-.016,speed:60,auto:true,keys:new Set<string>()});
 const q=useMemo(()=>route&&tunnelRoute(route),[route]);
 useEffect(()=>{
  const d=ref.current!;d.showModal();
  const ac=new AbortController();
  const load=async(name:string)=>{const res=await fetch('/geo/underground/'+name+'-v1.json',{signal:ac.signal});if(!res.ok)throw Error();return res.json()};
  Promise.all([load('roads'),load('fixtures')]).then(([map,kit])=>{
   if(ac.signal.aborted)return;
   const roads:UndergroundRoad[]=map.roads;
   const rank=(r:UndergroundRoad)=>Math.hypot((r.line[0][0]-lon)*.79,r.line[0][1]-lat);
   const main=roads.find(r=>r.id===830250852)??roads[0],next=roads.find(r=>r.id===871551501);
   const near=roads.slice().sort((a,b)=>rank(a)-rank(b));
   const list=[...new Set([main,...(next?[next]:[]),...near])];
   setData({roads:list,kit});choose(near.length&&rank(near[0])*110990<65?near[0]:main);
  }).catch(()=>{if(!ac.signal.aborted)fail('지하 도로 자료를 불러오지 못했습니다. 다시 열어 주세요.')});
  return ()=>{ac.abort();d.close()};
 },[]);
 const list=useMemo(()=>{
  const key=term.trim().replace(/도로/g,'로').toLowerCase();
  return data?.roads.filter(r=>!key||(r.name+' '+r.street+' '+r.id).toLowerCase().includes(key)).slice(0,85)??[];
 },[term,data]);
 useEffect(()=>{
  if(!route||!data||!canvas.current)return;
  const el=canvas.current;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({canvas:el,antialias:true,alpha:false,powerPreference:'high-performance'})}
  catch{fail('3D 탐험에는 WebGL 2가 필요합니다.');return}
  const model=tunnelScene(route,data.kit),p=controls.current;
  const q=model.q;
  Object.assign(p,{s:-Math.min(q.ramp,30),x:route.one&&q.lanes%2===1?0:q.lanes===1?0:q.laneWidth*.5,h:1.72,yaw:0,pitch:-.016});
  p.keys.clear();
  let dirty=true;
  let prevS=NaN,prevX=NaN,prevH=NaN,prevYaw=NaN,prevPitch=NaN;
  const invalidate=()=>{dirty=true};
  el.addEventListener('webglcontextrestored',invalidate);
  const size=()=>{
   invalidate();
   const w=Math.max(1,el.clientWidth),h=Math.max(1,el.clientHeight);
   renderer.setPixelRatio(Math.min(devicePixelRatio,1.75,Math.sqrt(3456000/(w*h))));
   renderer.setSize(w,h,false);model.camera.aspect=w/h;model.camera.updateProjectionMatrix();
  };
  const watch=new ResizeObserver(size);watch.observe(el);size();
  const reset=()=>p.keys.clear();
  window.addEventListener('blur',reset);
  let prev=performance.now(),last=0,id=0;
  const tick=(now:number)=>{
   const dt=Math.min(.08,Math.max(0,(now-prev)/1000));prev=now;
   const k=(...keys:string[])=>Number(keys.some(v=>p.keys.has(v)));
   const travel=k('KeyW','ArrowUp')-k('KeyS','ArrowDown');
   const v=(travel||Number(p.auto))*p.speed/3.6;
   p.s=clamp(p.s+dt*v,-q.ramp-12,q.length+q.ramp+12);
   if(p.auto&&p.s>=q.length+q.ramp+12){p.auto=false;play(false)}
   p.x=clamp(p.x+dt*3.8*(k('KeyD','ArrowRight')-k('KeyA','ArrowLeft')),-q.half+.77,q.half-.77);
   p.h=clamp(p.h+dt*2.1*(k('KeyR')-k('KeyF')),.58,Math.min(q.clear-.5,q.crown(p.x)-.68));
   p.yaw+=dt*1.37*(k('KeyQ')-k('KeyE'));
   // The scene is static between inputs. Retain the composited canvas while
   // paused, but refresh after a resize, context restore or camera change.
   if(dirty||prevS!==p.s||prevX!==p.x||prevH!==p.h||prevYaw!==p.yaw||prevPitch!==p.pitch){
    model.pose(p.s,p.x,p.h,p.yaw,p.pitch);renderer.render(model.scene,model.camera);
    prevS=p.s;prevX=p.x;prevH=p.h;prevYaw=p.yaw;prevPitch=p.pitch;dirty=false;
   }
   if(now-last>90){report(p.s);last=now}
   id=requestAnimationFrame(tick);
  };
  id=requestAnimationFrame(tick);
  return ()=>{cancelAnimationFrame(id);watch.disconnect();el.removeEventListener('webglcontextrestored',invalidate);window.removeEventListener('blur',reset);model.dispose();renderer.dispose()};
 },[data,route]);
 const p=controls.current;
 const toggle=()=>{if(q&&p.s>=q.length+q.ramp+12)p.s=-q.ramp;p.auto=!p.auto;play(p.auto)};
 const key=(e:React.KeyboardEvent)=>{
  e.stopPropagation();if(e.key==='Escape'){e.preventDefault();close();return}
  if((e.target as HTMLElement).matches('select,input'))return;
  if(e.code==='Space'){e.preventDefault();if(!e.repeat)toggle();return}
  if(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','KeyR','KeyF','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)){
   e.preventDefault();p.keys.add(e.code);
   if(['KeyW','KeyS','ArrowUp','ArrowDown'].includes(e.code)){p.auto=false;play(false)}
  }
 };
 const hold=(code:string,title:string)=><button key={code} type="button" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);p.keys.add(code)}} onLostPointerCapture={()=>p.keys.delete(code)}>{title}</button>;
 const flyOut=()=>{
  if(!route||!onExploreMove)return;
  const [lon,lat]=route.line[route.line.length-1];
  close();onExploreMove({lon,lat,id:dronePlaceId({lon,lat}),kind:'도로',title:route.name+' 출구',address:route.street,parcel:''});
 };
 const jump=(s:number)=>{p.s=s;report(s);p.auto=false;play(false)};
 return <dialog ref={ref} className="drone-underground" aria-label="지하 비행" onCancel={e=>{e.preventDefault();close()}} onKeyDown={key} onKeyUp={e=>{p.keys.delete(e.code);e.stopPropagation()}} onPointerDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
  <canvas ref={canvas} tabIndex={0} aria-label="터널 내부 시야" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.focus()}}
   onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){p.yaw-=e.movementX*.004;p.pitch=clamp(p.pitch-e.movementY*.004,-1.24,1.24)}}}/>
  <div className="ug-toolbar">
   <strong>지하 비행</strong>
   <input type="search" placeholder="도로·터널 검색" aria-label="도로·터널 검색" value={term} onChange={e=>search(e.target.value)}/>
   <select aria-label="탐험 구간" value={route?.id??''} onChange={e=>{const r=data?.roads.find(x=>x.id===Number(e.target.value));if(r){choose(r);canvas.current?.focus()}}}>
    {route&&!list.includes(route)&&<option value={route.id}>{route.name}</option>}
    {list.map(r=><option key={r.id} value={r.id}>{r.name} {r.street} · {Math.round(tunnelRoute(r).total).toLocaleString()}m · {r.id}</option>)}
   </select>
   <button type="button" onClick={close}>지상 복귀 ×</button>
   {term&&!list.length&&<span role="status">검색 결과 없음</span>}
  </div>
  {error?<p role="alert">{error}</p>:!route||!q?<p>지하 도로와 설비를 준비하고 있습니다</p>:<>
   <div className="ug-facts">
    <b>{route.name}</b>　{route.box?'지하차도':'터널'} · {route.one?'편도':'양방향'} {q.lanes}차로 · 전체 모델 {Math.round(q.total).toLocaleString()} m
    <small>덮개 구간 {Math.round(q.length).toLocaleString()} m · 폭 {(2*q.half).toFixed(1)} m{q.surveyedWidth?' (지도)':' (추정)'} · 천장 {q.height.toFixed(1)} m (추정){route.limit>0?' · 제한 '+route.limit+' m':''}</small>
   </div>
   <div className="ug-drive">
    <div><b>{meter<0?'진입로':meter>q.length?'진출로':'내부'}　{Math.round(clamp(meter+q.ramp,0,q.total)).toLocaleString()} m</b>
    <input type="range" aria-label="이동 거리" min={-q.ramp} max={q.length+q.ramp} step=".25" value={meter} onChange={e=>jump(Number(e.target.value))}/>
    <button onClick={toggle}>{run?'정지':'전진'}</button>
    <select value={speed} aria-label="탐험 속도" onChange={e=>{p.speed=Number(e.target.value);setSpeed(p.speed)}}>{[10,30,60,90,120].map(n=><option key={n} value={n}>{n} km/h</option>)}</select></div>
    <div><button onClick={()=>jump(-q.ramp)}>입구</button><button onClick={()=>jump(q.length/2)}>중앙</button><button onClick={()=>jump(q.length+3)}>출구</button>
    {hold('KeyA','◀')}{hold('KeyD','▶')}{hold('KeyR','상승')}{hold('KeyF','하강')}
    <button onClick={()=>{p.yaw=0;p.pitch=-.016;canvas.current?.focus()}}>정면</button>
    {onExploreMove&&<button type="button" onClick={flyOut}>출구 상공</button>}</div>
    <small>W/S 전후 · A/D 좌우 · R/F 높이 · 드래그 시점 · 스페이스 정지　/　지도 선형 기반 재구성 · 경사와 설비 배치는 추정　/　<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap 기여자 · ODbL</a></small>
   </div>
  </>}
 </dialog>
}
