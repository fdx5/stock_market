import type {RealEstateRoad} from '../api/client';
import type {groundRoadHeight} from './roadGroundGrade';

type XY=[number,number];
export type DeckEvidence={way:number;level:number;ramp:boolean;line:XY[]};
const base='/geo/motorway-v1/';
const cache=new Map<string,Promise<unknown>>();
function asset(file:string){
 let value=cache.get(file);
 if(!value){
  value=fetch(base+file+'.json',{signal:AbortSignal.timeout(4000)}).then(r=>{
   if(!r.ok)throw new Error('No expressway layer');
   return r.json();
  }).catch(()=>{cache.delete(file);return null;});
  cache.set(file,value);
  if(cache.size>20)cache.delete(cache.keys().next().value!);
 }
 return value;
}

/** General OSM motorway bridge evidence. Preserve surveyed XY. An OSM
 * layer orders crossings and does not supply a deck elevation in metres. */
export async function nearbyExpresswayDecks(lat:number,lon:number,radius:number):Promise<DeckEvidence[]>{
 const kx=111320*Math.cos(lat*Math.PI/180),ky=110540;
 const index=await asset('index') as string[]|null;
 if(!Array.isArray(index))return [];
 const jobs:Promise<unknown>[]=[];
 for(let x=Math.floor((lon-radius/kx)*4);x<=Math.floor((lon+radius/kx)*4);x++)
  for(let y=Math.floor((lat-radius/ky)*4);y<=Math.floor((lat+radius/ky)*4);y++)
   if(index.includes(x+'-'+y))jobs.push(asset(x+'-'+y));
 const ways=new Map<number,DeckEvidence>();
 for(const chunk of await Promise.all(jobs)){
  if(!Array.isArray(chunk))continue;
  for(const row of chunk){
   if(!Array.isArray(row)||row.length<7||row.length%2===0||ways.has(row[0]))continue;
   const [way,level,ramp]=row,line:XY[]=[];
   if(!Number.isInteger(level)||level<1||level>6)continue;
   let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
   for(let i=3;i<row.length;i+=2){
    const x=(row[i]*1e-6-lon)*kx,y=(row[i+1]*1e-6-lat)*ky;
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    line.push([x,y]);
   }
   if(x0<=radius&&x1>=-radius&&y0<=radius&&y1>=-radius)ways.set(way,{way,level,ramp:!!ramp,line});
  }
 }
 return [...ways.values()];
}

export function supplementExpresswayDecks(roads:RealEstateRoad[],evidence:DeckEvidence[],ground:(x:number,y:number)=>number,grade:typeof groundRoadHeight,context?:RealEstateRoad[]){
 if(!evidence.length)return roads;
 type Segment={a:XY;dx:number;dy:number;length:number;way:DeckEvidence};
 const cells=new Map<string,Segment[]>();
 for(const way of evidence)for(let i=1;i<way.line.length;i++){
  const a=way.line[i-1],b=way.line[i],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  if(length<.1)continue;
  const seg={a,dx:dx/length,dy:dy/length,length,way};
  for(let x=Math.floor((Math.min(a[0],b[0])-25)/32);x<=Math.floor((Math.max(a[0],b[0])+25)/32);x++)
   for(let y=Math.floor((Math.min(a[1],b[1])-25)/32);y<=Math.floor((Math.max(a[1],b[1])+25)/32);y++){
    const id=x+','+y,l=cells.get(id);
    if(l)l.push(seg);else cells.set(id,[seg]);
   }
 }
 const out:RealEstateRoad[]=[];
 for(const r of roads){
  if(r.rddv!=='RDD001'||r.profile_z||r.layer||r.lift_line||r.line.length<2||
     (r.structure&&r.structure!=='unknown'&&r.structure!=='ground')){out.push(r);continue;}
  // Wide median-centre surveys can represent both carriageways. Never
  // turn one of these into a one-way road from a single directed way.
  const paired=r.width>=28||r.lanes>=6;
  const p=r.line,s=[0],hits:({way:DeckEvidence;dir:number}|undefined)[]=[];
  for(let i=1;i<p.length;i++){
   const a=p[i-1],b=p[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
   const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
   s.push(s[i-1]+len);
   let best=Infinity,hit:typeof hits[number];
   for(const q of cells.get(Math.floor(x/32)+','+Math.floor(y/32))??[]){
    if(len<.01||q.way.ramp&&(paired||r.width>22)||!q.way.ramp&&r.lanes<=2&&r.width<12)continue;
    const dir=(dx*q.dx+dy*q.dy)/len;
    if(Math.abs(dir)<.915)continue;
    const u=(x-q.a[0])*q.dx+(y-q.a[1])*q.dy;
    const t=Math.min(q.length,Math.max(0,u));
    const d=Math.hypot(x-q.a[0]-q.dx*t,y-q.a[1]-q.dy*t);
    if(d>Math.min(paired?24:10,r.width*.5+3)||Math.abs(u-t)>4)continue;
    const cost=d+30*(1-Math.abs(dir))+(q.way.ramp&&r.lanes>=4?3:0);
    if(cost<best){best=cost;hit={way:q.way,dir:paired?1:dir};}
   }
   hits.push(hit);
  }
  // Fill brief survey offsets only between consistent segments of one
  // bridge, never by proximity to a crossing road.
  for(let i=1;i<hits.length;i++)if(!hits[i]&&hits[i-1]){
   let j=i+1;
   while(j<hits.length&&!hits[j])j++;
   if(s[j]-s[i]<=24&&hits[j]?.way===hits[i-1]!.way)
    for(let k=i;k<j;k++)hits[k]=hits[i-1];
  }
  const runs:{i:number;j:number;level:number;dir:number;id:number}[]=[];
  for(let i=0;i<hits.length;){
   const h=hits[i];if(!h){i++;continue;}
   let j=i+1;
   while(j<hits.length&&hits[j]?.way.level===h.way.level&&hits[j]!.dir*h.dir>0)j++;
   // A short connector may itself be an entire mapped span.
   const full=i===0&&j===p.length-1&&j>=3&&s[j]>=20&&h.way.ramp;
   if(full||s[j]-s[i]>=40&&j-i>=4)runs.push({i,j,level:h.way.level,dir:h.dir,id:h.way.way});
   i=j;
  }
  if(!runs.length){out.push(r);continue;}
  // Do not change travel direction if the evidence conflicts.
  if(runs.some(a=>a.dir*runs[0].dir<0)||(r.oneway&&runs[0].dir<0)){out.push(r);continue;}
  // An upper ramp may reach a lower deck almost at the mapped end.
  // Allow the approach to use the remaining length of this continuous
  // ramp. Never extend through a junction or a different mapped span.
  if(runs.length===1&&r.width<23){
   const reach=runs[0].level>1?(r.width<14?135:40):18;
   const run=runs[0];
   if(s[run.i]<=reach)run.i=0;
   if(s[s.length-1]-s[run.j]<=reach)run.j=p.length-1;
  }
  // Carry a ramp grade past a near-bank undercrossing only on an
  // uninterrupted continuation of the same surveyed road.
  if(runs.length===1&&r.width<23&&runs[0].level>1){
   const one=runs[0],left=s[one.i],right=s[one.j];
   while(one.i>0&&left-s[one.i-1]<=45)one.i--;
   while(one.j<p.length-1&&s[one.j+1]-right<=45)one.j++;
  }
  const reverse=runs[0].dir<0;
  const slice=(i:number,j:number)=>{const line=p.slice(i,j+1);return reverse?line.reverse():line;};
  const part=(i:number,j:number):RealEstateRoad=>({...r,line:slice(i,j),oneway:paired?r.oneway:true,motorway:true,structure:'ground',layer:0});
  let start=0;
  for(const run of runs){
   const {i,j,level}=run;
   if(i>start)out.push(part(start,i));
   const line=slice(i,j),st=[0];
   for(let k=1;k<line.length;k++)st.push(st[k-1]+Math.hypot(line[k][0]-line[k-1][0],line[k][1]-line[k-1][1]));
   const total=st[st.length-1],a=grade(line,0,ground),b=grade(line,total,ground);
   // Estimate a bank-to-bank profile. In a valley a chord between
   // abutments may already clear the floor. Do not add height per layer.
   const mid=grade(line,total*.5,ground);
   const lift=Math.min(.048*total,Math.max(0,6.6+mid-(a+b)*.5));
   const z=st.map(t=>{
    const u=Math.min(1,Math.min(t,total-t)/(lift/.088+5));
    const crest=u<.84?u:.92-(1-u)*(1-u)/.32;
    return a+(b-a)*t/total+lift*crest/.92;
   });
   out.push({...r,line,oneway:paired?r.oneway:true,motorway:true,structure:'bridge',structure_source:'OSM motorway bridge · estimated DEM profile',
    layer:level,profile_line:line,profile_s:st,profile_z:z,id:(r.id??'road')+':osm:'+run.id+':'+i});
   start=j;
  }
  if(start<p.length-1)out.push(part(start,p.length-1));
 }
 // Respect the relative order at actual crossings, including existing
 // surveyed lower structures. Propagate each local clearance constraint
 // out along the upper deck, keeping its bank heights unchanged.
 // A short connector inside an interchange may have too few samples
 // to match in isolation. Require mapped decks of the same level at
 // both physical ends, a continuous direction, and no ground branch.
 // A planar survey may split both the motorway and the street at a
 // crossing. Treat it as two through roads only when both pairs line
 // up, the cross street keeps its width and no third ground arm joins.
 const generated=(r:RealEstateRoad)=>r.motorway&&r.structure_source?.startsWith('OSM motorway bridge');
 const confirmed=out.filter(r=>generated(r)&&r.profile_z&&r.layer);
 const local=context?[...out,...context]:out;
 const crossingAt=(p:XY,arms:RealEstateRoad[],skip?:RealEstateRoad)=>{
  const dir=(r:RealEstateRoad)=>{
   const line=r.line,end=Math.hypot(line[0][0]-p[0],line[0][1]-p[1])>1.5;
   const a=line[end?line.length-1:0],b=line[end?line.length-2:1];
   const u=b[0]-a[0],v=b[1]-a[1],len=Math.hypot(u,v)||1;
   return [u/len,v/len];
  };
  const streets=local.filter(o=>o!==skip&&!o.layer&&o.line.length>=2&&
   [o.line[0],o.line[o.line.length-1]].some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<1.5));
  if(!streets.length)return 0;
  if(streets.length!==2||arms.length!==2||streets.some(o=>o.rddv==='RDD001'||o.motorway||o.profile_z||
    (o.structure&&o.structure!=='unknown'&&o.structure!=='ground'))||
    Math.abs(streets[0].width-streets[1].width)>1.5)return -1;
  const [a,b]=arms.map(dir),[u,v]=streets.map(dir);
  if(a[0]*b[0]+a[1]*b[1]>-.94||u[0]*v[0]+u[1]*v[1]>-.94||
    Math.abs(u[0]*a[1]-u[1]*a[0])<.42)return -1;
  return 1;
 };
 for(let index=0;index<out.length;index++){
  const r=out[index];
  if(r.rddv!=='RDD001'||r.layer||r.profile_z||r.motorway||r.width>=14||r.line.length<2||
    r.lift_line||(r.structure&&r.structure!=='unknown'&&r.structure!=='ground'))continue;
  const p=r.line,s=[0];
  for(let i=1;i<p.length;i++)s.push(s[i-1]+Math.hypot(p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]));
  if(s[s.length-1]>42||s[s.length-1]<2)continue;
  const ends=[p[0],p[p.length-1]];
  const adjacent=ends.map(([x,y])=>confirmed.filter(o=>[o.line[0],o.line[o.line.length-1]].some(q=>Math.hypot(q[0]-x,q[1]-y)<.1)));
  const a=adjacent[0][0],b=adjacent[1][0];
  if(!a||!b||a===b||a.layer!==b.layer||a.layer!<2)continue;
  if(ends.some((p,i)=>crossingAt(p,[r,...adjacent[i]],r)<0))continue;
  if(!adjacent[0].some(o=>Math.hypot(o.line[o.line.length-1][0]-p[0][0],o.line[o.line.length-1][1]-p[0][1])<.1)||
     !adjacent[1].some(o=>Math.hypot(o.line[0][0]-ends[1][0],o.line[0][1]-ends[1][1])<.1))continue;
  const z=s.map(t=>grade(p,t,ground));
  out[index]={...r,structure:'bridge',structure_source:'OSM motorway bridge · inferred connection',motorway:true,oneway:true,layer:a.layer,
   profile_line:p,profile_s:s,profile_z:z};
 }
 const decks=out.filter(r=>r.profile_z&&r.profile_line&&r.profile_s&&(r.layer??0)>0);
 // Across a change of road width the two mapped decks can still be the
 // same ramp. Carry the grade through their shared endpoint instead of
 // forcing both halves down to the underlying road.
 const joins=decks.filter(generated).flatMap(r=>[false,true].map(end=>{
  const line=r.line,i=end?line.length-1:0,a=line[i],b=line[end?i-1:1];
  return {r,i,a,u:b[0]-a[0],v:b[1]-a[1]};
 }));
 const coupled:(typeof joins)[]=[];
 for(let i=0;i<joins.length;i++){
  const a=joins[i],group=joins.filter(b=>Math.hypot(a.a[0]-b.a[0],a.a[1]-b.a[1])<.05);
  if(group.length<2||group[0]!==a)continue;
  const b=group[1];
  if(a.r===b.r)continue;
  const crossing=crossingAt(a.a,group.map(e=>e.r));
  if(crossing<0||crossing>0&&a.r.layer!==b.r.layer)continue;
  coupled.push(group);
  // A continuous ramp can change width and mapped layer at a bend.
  // Both strips must terminate on the same cross-section, even when
  // a level-filtered junction hull cannot be used. Keep forks separate.
  if(group.length===2 && a.r.oneway && b.r.oneway && !!a.i!==!!b.i &&
     Math.max(a.r.width,b.r.width)<=1.65*Math.min(a.r.width,b.r.width)){
   const al=Math.hypot(a.u,a.v),bl=Math.hypot(b.u,b.v);
   const dot=(a.u*b.u+a.v*b.v)/(al*bl);
   if(al>.01&&bl>.01&&dot<-.91){
    const dx=(a.u/al-b.u/bl)/(1-dot),dy=(a.v/al-b.v/bl)/(1-dot);
    const sign=a.i?-1:1;
    for(const e of group){
     (e.r.deckJoins??=[]).push([e.a[0],e.a[1],-dy*sign,dx*sign,Math.max(a.r.width,b.r.width),a.r.width>b.r.width?a.r.lanes:b.r.lanes]);
    }
   }
  }
  const h=Math.max(...group.map(e=>e.r.profile_z![e.i]));
  const rise=Math.min(6.7,.075*Math.max(...group.map(e=>e.r.profile_s![e.r.profile_s!.length-1])));
  // The grade limit also applies across a survey split on a hillside.
  const continuation=Math.max(...group.map(e=>{
   const z=e.r.profile_z!,s=e.r.profile_s!;
   return z[e.i?0:z.length-1]-.085*s[s.length-1];
  }));
  for(const e of group){
   const z=e.r.profile_z!,s=e.r.profile_s!;
   const other=e.i?0:s.length-1;
   const target=Math.max(h+rise,continuation,crossing>0?ground(...a.a)+6.9:-Infinity);
   for(let k=0;k<s.length;k++){
    const blend=Math.abs(s[k]-s[e.i])/s[s.length-1];
    z[k]=Math.max(z[k],target*(1-blend)+z[other]*blend);
   }
  }
 }
 // Index surface streets independently. A valley-wide midpoint alone
 // misses a service road crossing near the far end of a bridge.
 const streets=(context??out).filter(o=>!o.layer&&o.line.length>1&&
   (!o.structure||o.structure==='ground'||o.structure==='unknown')).map(o=>{
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(const [x,y] of o.line){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
    return {o,x0,x1,y0,y1};
   });
 const targets=new Map<RealEstateRoad,number[]>();
 const upper=decks.filter(generated).sort((a,b)=>a.layer!-b.layer!);
 for(const r of upper){
  const z=r.profile_z!,s=r.profile_s!,p=r.profile_line!,last=z.length-1;
  const lower=decks.filter(o=>o.layer!<r.layer!);
  const floor=z.slice();
  // Keep a rise in the terrain between the banks from engulfing the
  // approach. Account for the full carriageway on the inside of a bend.
  for(let i=1;i<last;i++){
   const [x,y]=p[i],dx=p[i+1][0]-p[i-1][0],dy=p[i+1][1]-p[i-1][1];
   const step=r.width*.5/(Math.hypot(dx,dy)||1);
   const high=Math.max(ground(x,y),ground(x+step*dy,y-step*dx),ground(x-step*dy,y+step*dx));
   floor[i]=Math.max(floor[i],high+.45);
  }
  for(let i=1;i<=last;i++){
   const [x,y]=p[i-1],[x2,y2]=p[i],dx=x2-x,dy=y2-y,L=s[i]-s[i-1];
   for(const {o,x0,x1,y0,y1} of streets){
    if(x0>Math.max(x,x2)||x1<Math.min(x,x2)||y0>Math.max(y,y2)||y1<Math.min(y,y2))continue;
    let station=0;
    for(let j=1;j<o.line.length;j++){
     const [ax,ay]=o.line[j-1],[bx,by]=o.line[j],u=bx-ax,v=by-ay,l=Math.hypot(u,v);
     const det=dx*v-dy*u,from=station;station+=l;
     if(!det||Math.abs(det)<.3*l*L)continue;
     const t=((ax-x)*v-(ay-y)*u)/det,f=((ax-x)*dy-(ay-y)*dx)/det;
     if(t<0||t>1||f<0||f>1)continue;
     const pos=s[i-1]+t*L;
     if(pos<18||pos>s[last]-18)continue;
     const h=grade(o.line,from+f*l,ground)+6.9;
     for(let k=1;k<last;k++)if(Math.abs(s[k]-pos)<o.width*.5+7)floor[k]=Math.max(floor[k],h);
    }
   }
  }
  for(let i=1;i<last;i++){
   const [x,y]=p[i];
   for(const o of lower){
    const q=o.profile_line!,h=o.profile_z!,t=o.profile_s!,margin=o.width*.5+3;
    for(let j=1;j<q.length;j++){
     const [a,b]=q[j-1],[c,d]=q[j];
     if(x<Math.min(a,c)-margin||x>Math.max(a,c)+margin||y<Math.min(b,d)-margin||y>Math.max(b,d)+margin)continue;
     const dx=c-a,dy=d-b,len=Math.hypot(dx,dy);
     if(len<.01)continue;
     const k=((x-a)*dx+(y-b)*dy)/(len*len);
     if(k<0||k>1||Math.abs((x-a)*dy-(y-b)*dx)>margin*len)continue;
     const u=p[i+1][0]-p[i-1][0],v=p[i+1][1]-p[i-1][1];
     if(Math.abs(u*dy-v*dx)<.24*Math.hypot(u,v)*len)continue;
     // A sampled profile may have many more stations than XY knots.
     let along=0;
     for(let m=1;m<j;m++)along+=Math.hypot(q[m][0]-q[m-1][0],q[m][1]-q[m-1][1]);
     const at=along+k*len;
     let m=1;while(m<t.length-1&&t[m]<at)m++;
     const v0=h[m-1]+(h[m]-h[m-1])*Math.min(1,(at-t[m-1])/(t[m]-t[m-1]||1));
     floor[i]=Math.max(floor[i],v0+6.9);
    }
   }
  }
  targets.set(r,floor);
  for(let i=1;i<last;i++)floor[i]=Math.max(floor[i],floor[i-1]-.085*(s[i]-s[i-1]));
  for(let i=last-1;i>0;i--)floor[i]=Math.max(floor[i],floor[i+1]-.085*(s[i+1]-s[i]));
  for(let i=1;i<last;i++){
   const smooth=.25*(floor[i-1]+2*floor[i]+floor[i+1]);
   const limit=Math.min(z[0]+.118*s[i],z[last]+.118*(s[last]-s[i]));
   z[i]=Math.max(z[i],Math.min(limit,smooth));
  }
 }
 // An interior join is not an abutment. Carry the clearance envelope
 // through that join without moving a true ground endpoint.
 for(const group of coupled){
  let shared=-Infinity;
  for(const e of group){
   const s=e.r.profile_s!,floor=targets.get(e.r)!;
   shared=Math.max(shared,floor[e.i]);
   for(let k=1;k<floor.length-1;k++)shared=Math.max(shared,floor[k]-.075*Math.abs(s[k]-s[e.i]));
  }
  for(const e of group){
   const s=e.r.profile_s!,z=e.r.profile_z!,floor=targets.get(e.r)!;
   z[e.i]=shared;
   const last=s.length-1;
   for(let i=1;i<last;i++){
    const limit=Math.min(z[0]+.118*s[i],z[last]+.118*(s[last]-s[i]));
    z[i]=Math.max(z[i],Math.min(limit,Math.max(floor[i],shared-.075*Math.abs(s[i]-s[e.i]))));
   }
  }
 }
 return out;
}