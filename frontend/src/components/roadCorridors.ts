import type {RealEstateRoad} from '../api/client';
type Pt=[number,number];
/** Some urban widths include the whole right of way. Reserve the excess
 * for the two pavements on unusually wide, surveyed surface boulevards.
 * Leave the source, centreline, lane count, decks and normal streets intact. */
export function cityCarriageway(road:RealEstateRoad):RealEstateRoad {
 const n=road.lanes;
 if(n<4 || road.width<24 || road.width<=n*4.1 || road.oneway || road.layer ||
    (road.structure && road.structure!=='ground' && road.structure!=='unknown'))return road;
 return {...road,width:Math.max(road.width-12,n*3.5+1)};
}
/** Self-contained rules also serialized into the streamed-road worker. */
export function roadCorridorRules(){
function inside(p:Pt,r:Pt[]){let hit=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[i],b=r[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;}
function pointSegment(p:Pt,a:Pt,b:Pt){const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dy*t);}
function segments(a:Pt,b:Pt,c:Pt,d:Pt){const dx=b[0]-a[0],dy=b[1]-a[1],ux=d[0]-c[0],uy=d[1]-c[1],den=dx*uy-dy*ux;
 if(Math.abs(den)>1e-9){const t=((c[0]-a[0])*uy-(c[1]-a[1])*ux)/den,u=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/den;if(t>=0&&t<=1&&u>=0&&u<=1)return 0;}
 return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));
}
/** Conservative boxes accelerate exact polygon tests; large rings stay in a
 * bounded overflow list rather than allocating an unbounded spatial grid. */
function footprintQuery(footprints:readonly Pt[][]){
 type Entry={r:Pt[];box:number[]};
 const cells=new Map<string,Entry[]>(),wide:Entry[]=[],all:Entry[]=[];let references=0;
 for(const r of footprints){
  if(r.length<3)continue;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const [x,y]of r){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
  const e={r,box:[x0,y0,x1,y1]},a=Math.floor(x0/32),b=Math.floor(y0/32),c=Math.floor(x1/32),d=Math.floor(y1/32),count=(c-a+1)*(d-b+1);
  all.push(e);
  if(!Number.isFinite(count)||count>512||references+count>200000){wide.push(e);continue;}
  references+=count;
  for(let x=a;x<=c;x++)for(let y=b;y<=d;y++){const key=x+','+y,list=cells.get(key);if(list)list.push(e);else cells.set(key,[e]);}
 }
 return(x0:number,y0:number,x1:number,y1:number)=>{
  const a=Math.floor(x0/32),b=Math.floor(y0/32),c=Math.floor(x1/32),d=Math.floor(y1/32),count=(c-a+1)*(d-b+1);
  // A very long surveyed segment must not expand an enormous empty cell walk.
  // The fallback applies the same conservative box test to every original ring.
  if(!Number.isFinite(count)||count>4096)return all.filter(e=>e.box[0]<=x1&&e.box[2]>=x0&&e.box[1]<=y1&&e.box[3]>=y0);
  const found=new Set<Entry>(wide);
  for(let x=a;x<=c;x++)for(let y=b;y<=d;y++)for(const e of cells.get(x+','+y)??[])found.add(e);
  return [...found].filter(e=>e.box[0]<=x1&&e.box[2]>=x0&&e.box[1]<=y1&&e.box[3]>=y0);
 };
}
/** Keep measured buildings and surveyed centrelines fixed. A registered width
 * is a ceiling, not permission to pave through a building. Narrow only when
 * physical clearance proves that width impossible; exclude impossible portions
 * instead of inventing a straight road or moving a measured building. */
return function constrainRoadCorridors(roads:readonly RealEstateRoad[],footprints:readonly Pt[][]):RealEstateRoad[]{
 const query=footprintQuery(footprints);
 const spanClearance=(a:Pt,b:Pt,pad:number)=>{
  let gap=Infinity;
  for(const {r}of query(Math.min(a[0],b[0])-pad,Math.min(a[1],b[1])-pad,Math.max(a[0],b[0])+pad,Math.max(a[1],b[1])+pad)){
   if(inside(a,r)||inside(b,r))return 0;
   for(let j=0;j<r.length;j++){
    gap=Math.min(gap,segments(a,b,r[j],r[(j+1)%r.length]));
    if(!gap)return 0;
   }
  }
  return gap;
 };
 const out:RealEstateRoad[]=[];
 for(const road of roads){
  if(road.line.length<2)continue;
  // These blockers contain XY footprints only. A pier or a building beneath an
  // official elevated road is not evidence that its deck must be cut away.
  // Elevated collision exclusion needs measured vertical bounds as well.
  if((road.structure==='bridge'||road.structure==='elevated')&&road.structure_source){out.push(road);continue;}
  const pad=road.width/2+1;let clearance=Infinity;
  for(let i=1;i<road.line.length&&clearance>0;i++){
   clearance=Math.min(clearance,spanClearance(road.line[i-1],road.line[i],pad));
  }
  if(clearance>=road.width/2+.25){out.push(road);continue;}
  // A registered alley can carry a pedestrian strip beside a house
  // even when the full width of a traffic lane will not fit. Use the
  // exact gap along the segment, never a sampled point inside the house.
  const narrow=!!road.pvqt && road.width<5.6 && road.lanes<=1 &&
    !road.layer && (!road.structure||road.structure==='ground'||road.structure==='unknown');
  const minimum=Math.min(road.width,narrow?1.25:Math.max(1,road.lanes)*2.8);
  if(clearance>.25+minimum/2){out.push({...road,width:Math.min(road.width,2*(clearance-.25))});continue;}
  if(narrow){
   let strip:Pt[]=[],span=0,available=road.width;
   const finish=()=>{
    if(span>=1.5)out.push({...road,line:strip,width:available});
    strip=[];span=0;available=road.width;
   };
   for(let i=1;i<road.line.length;i++){
    const a=road.line[i-1],b=road.line[i],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
    if(length<1e-5)continue;
    const n=Math.max(1,Math.ceil(length/1.5));
    let start=a;
    for(let j=1;j<=n;j++){
     const end:Pt=j===n?b:[a[0]+dx*j/n,a[1]+dy*j/n];
     const width=Math.min(road.width,2*(spanClearance(start,end,pad)-.25));
     if(width<minimum)finish();
     else{
      if(!strip.length)strip.push(start);
      strip.push(end);available=Math.min(available,width);span+=length/n;
     }
     start=end;
    }
   }
   finish();continue;
  }
  const width=Math.min(road.width,Math.max(1,road.lanes)*3.3),half=width/2+.75;
  const safe=(p:Pt)=>!query(p[0]-half,p[1]-half,p[0]+half,p[1]+half).some(({r})=>inside(p,r)||r.some((a,i)=>pointSegment(p,a,r[(i+1)%r.length])<half));
  let run:Pt[]=[];
  const flush=()=>{if(run.length>=2){const length=run.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-run[i][0],p[1]-run[i][1]),0);if(length>3)out.push({...road,width,line:run});}run=[];};
  for(let i=1;i<road.line.length;i++){
   const a=road.line[i-1],b=road.line[i],len=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.max(1,Math.ceil(len));
   for(let j=i===1?0:1;j<=n;j++){const p:Pt=[a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n];if(safe(p))run.push(p);else flush();}
  }flush();
 }
 return out;
}
}
export const constrainRoadCorridors=roadCorridorRules();
