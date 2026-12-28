import * as THREE from 'three';
import type {RoadTriangleIndex} from './roadBvh';
import {gridNormals} from './sceneTerrain';

// Limit earthwork to surface roads and DEM-based motorway approaches.
// The cut is one-sided. It never fills the opening below a bridge or
// excavates the ground above a tunnel or a supplied survey profile.
export function roadCutsTerrain(r: {structure?:string|null;motorway?:boolean;structure_source?:string|null}) {
  return !['bridge','elevated','tunnel','underpass'].includes(r.structure??'') ||
    (r.structure==='bridge' && !!r.motorway && !!r.structure_source?.startsWith('OSM motorway bridge'));
}

type Point = [number, number];
const cross = (a: Point,b: Point,p: Point) => (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
function clip(polygon: Point[], triangle: Point[]) {
  const sign = Math.sign(cross(triangle[0],triangle[1],triangle[2]));
  for(let edge=0;edge<3&&polygon.length;edge++) {
    const a=triangle[edge],b=triangle[(edge+1)%3],out: Point[]=[];
    for(let i=0;i<polygon.length;i++) {
      const p=polygon[i],q=polygon[(i+1)%polygon.length],dp=cross(a,b,p)*sign,dq=cross(a,b,q)*sign;
      if(dp>=-1e-8)out.push(p);
      if((dp>=0)!==(dq>=0)){const t=dp/(dp-dq);out.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]);}
    }
    polygon=out;
  }
  return polygon;
}
function segment(axis: Float64Array,value: number,up: boolean) {
  let lo=0,hi=axis.length-1;
  while(hi-lo>1){const k=(lo+hi)>>1;if(up?axis[k]<=value:axis[k]>=value)lo=k;else hi=k;}
  return lo;
}
/** A drone clips a copy of the departure ground. Road grading can finish after
 * that copy was made. Transfer the exact source triangle height to the visible
 * copy, retaining any lower river/sea bed already applied to it. */
export async function syncGroundRelief(source:THREE.BufferGeometry,visible:THREE.BufferGeometry,pace:()=>Promise<boolean>){
 const grid=source.userData.grid as {xs:Float64Array;ys:Float64Array}|undefined;
 if(!grid||source===visible)return;
 const {xs,ys}=grid,row=xs.length,a=source.getAttribute('position'),p=visible.getAttribute('position');
 const normals=source.getAttribute('normal'),out=visible.getAttribute('normal');let changed=false;
 // Clipping emits triangles in grid order. Most vertices repeat one of
 // the preceding cells. Keep the exact interval convention at seams.
 let i=0,j=0;
 for(let k=0;k<p.count;k++){
  if(k%512===0&&!await pace())return;
  const x=p.getX(k),y=p.getY(k);
  if(x<xs[i]||x>=xs[i+1]){
    if(i+2<row&&x>=xs[i+1]&&x<xs[i+2])i++;
    else if(i&&x>=xs[i-1]&&x<xs[i])i--;
    else i=segment(xs,x,true);
  }
  if(y>ys[j]||y<=ys[j+1]){
    if(j+2<ys.length&&y<=ys[j+1]&&y>ys[j+2])j++;
    else if(j&&y<=ys[j-1]&&y>ys[j])j--;
    else j=segment(ys,y,false);
  }
  const fx=Math.max(0,Math.min(1,(x-xs[i])/(xs[i+1]-xs[i]))),fy=Math.max(0,Math.min(1,(y-ys[j])/(ys[j+1]-ys[j])));
  const tl=j*row+i,bl=tl+row,tr=tl+1,br=bl+1;
  // PlaneGeometry uses tl-bl-tr / bl-br-tr (rows run north to south).
  const top=fx+fy<=1,id0=top?tl:bl,id1=top?bl:br;
  const wa=top?1-fx-fy:1-fx,wb=top?fy:fx+fy-1,wc=top?fx:1-fy;
  const height=a.getZ(id0)*wa+a.getZ(id1)*wb+a.getZ(tr)*wc;
  if(p.getZ(k)<=height+1e-6)continue;
  p.setZ(k,height);changed=true;
  if(normals&&out)for(let c=0;c<3;c++)out.setComponent(k,c,
    normals.getComponent(id0,c)*wa+normals.getComponent(id1,c)*wb+normals.getComponent(tr,c)*wc);
 }
 if(changed){p.needsUpdate=true;if(out)out.needsUpdate=true;visible.computeBoundingSphere();}
}
/** The same visible asphalt supports tyres; a DEM sample can lie centimetres
 * below the tessellated road and bury the tyre's lower sidewall. */
export function roadSurfaceHeight(geometry:THREE.BufferGeometry,index?:RoadTriangleIndex){
 // Four tyres repeatedly sample the same road cell. Cache the broad phase and
 // immutable vertex reads, retaining the exact asphalt barycentric calculation.
 // BVH traversal order is retained, including reference-height ties on bridges.
 type Triangle = {ax:number;ay:number;bx:number;by:number;cx:number;cy:number;az:number;bz:number;cz:number;den:number;minX:number;minY:number;maxX:number;maxY:number;level?:number;profile?:number};
 type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
 type Cell={triangles:Triangle[];fine?:Map<number,Triangle[]>;references:number};
 const version=(a:Attribute|undefined)=>(a as THREE.InterleavedBufferAttribute)?.isInterleavedBufferAttribute?(a as THREE.InterleavedBufferAttribute).data.version:(a as THREE.BufferAttribute|undefined)?.version;
 // Tessellated asphalt can contain many small triangles. Two-metre cells avoid
 // rescanning unrelated triangles for every moving tyre; the source planes,
 // level/profile filters and reference-height tie order remain identical.
 // Local road coordinates stay in a compact integer range. Keep an
 // unambiguous fallback for projected or out-of-region coordinates.
 type CellKey=number|string;
 const cellKey=(i:number,j:number):CellKey=>i>=-16384&&i<16384&&j>=-16384&&j<16384
   ?(i+16384)*32768+j+16384:i+':'+j;
 const cells=new Map<CellKey,Cell>(),bins=new Map<CellKey,number[]>(),vertices=new Map<number,Triangle|null>(),cell=2;
 // Keep FIFO order separately. Restarting a Map iterator on each eviction
 // revisits all its previously vacated entries on long routes.
 const capacity=16384,order:CellKey[]=[];
 let first=0;
 const stats=typeof location!=='undefined'&&new URLSearchParams(location.search).get('dronedebug')==='1'?{samples:0,candidates:0,queries:0,fineBuilds:0,evictions:0}:null;
 if(stats)geometry.userData.roadSampling=stats;
 let references=0;
 let p:Attribute,levels:Attribute|undefined,profiles:Attribute|undefined,pv:number|undefined,lv:number|undefined,sv:number|undefined;
 const refresh=()=>{
  const next=geometry.attributes.position,nl=geometry.attributes.roadLevel,ns=geometry.attributes.roadProfile;
  const npv=version(next),nlv=version(nl),nsv=version(ns);
  if(next===p&&nl===levels&&ns===profiles&&npv===pv&&nlv===lv&&nsv===sv)return;
  p=next;levels=nl;profiles=ns;pv=npv;lv=nlv;sv=nsv;cells.clear();bins.clear();vertices.clear();references=0;order.length=0;first=0;
  if(!index)for(let k=0;k<p.count;k+=3){
   const ax=p.getX(k),bx=p.getX(k+1),cx=p.getX(k+2),ay=-p.getZ(k),by=-p.getZ(k+1),cy=-p.getZ(k+2);
   for(let i=Math.floor(Math.min(ax,bx,cx)/cell);i<=Math.floor(Math.max(ax,bx,cx)/cell);i++)for(let j=Math.floor(Math.min(ay,by,cy)/cell);j<=Math.floor(Math.max(ay,by,cy)/cell);j++){
    const key=cellKey(i,j),l=bins.get(key);if(l)l.push(k);else bins.set(key,[k]);
   }
  }
 };
 return (x:number,y:number,reference?:number,level?:number,profile?:string,requireProfile=false)=>{
  if(stats)stats.samples++;
  refresh();let h=-Infinity,best=Infinity;
  const profileIds=geometry.userData.roadProfiles as Map<string,number>|undefined,profileId=profile?profileIds?.get(profile):undefined;
  // A tyre can use its own visible asphalt directly. Missing ownership must
  // fall back to the analytic road, never to a crossing or neighbouring slab.
  if(requireProfile&&(profileId===undefined||!profiles))return undefined;
  const i=Math.floor(x/cell),j=Math.floor(y/cell),key=cellKey(i,j);let entry=cells.get(key);
  if(!entry){
   if(stats)stats.queries++;
   const triangles:Triangle[]=[];
   for(const k of index?.query(i*cell,j*cell,(i+1)*cell,(j+1)*cell)??bins.get(key)??[]){
    let t=vertices.get(k);
    if(t===undefined){
      const ax=p.getX(k),ay=-p.getZ(k),bx=p.getX(k+1),by=-p.getZ(k+1),cx=p.getX(k+2),cy=-p.getZ(k+2),den=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
      const minX=Math.min(ax,bx,cx),maxX=Math.max(ax,bx,cx),minY=Math.min(ay,by,cy),maxY=Math.max(ay,by,cy);
      const marginX=(maxX-minX)*2e-6+1e-5,marginY=(maxY-minY)*2e-6+1e-5;
      t=Math.abs(den)>=1e-9?{ax,ay,bx,by,cx,cy,az:p.getY(k),bz:p.getY(k+1),cz:p.getY(k+2),den,minX:minX-marginX,maxX:maxX+marginX,minY:minY-marginY,maxY:maxY+marginY,level:levels?.getX(k),profile:profiles?.getX(k)}:null;
      if(vertices.size>=131072)vertices.clear();vertices.set(k,t);
    }
    // BVH leaves also return nearby triangles. Reject their exact bounds once
    // per cell, preserving original candidate order and every tolerance edge.
    if(t&&t.maxX>=i*cell&&t.minX<=(i+1)*cell&&t.maxY>=j*cell&&t.minY<=(j+1)*cell)triangles.push(t);
   }
   // Bound this computed cache during a long flight; no scene or stored data is affected.
   entry={triangles,references:triangles.length};
   if(triangles.length<=262144){
    while(cells.size&&(cells.size>=capacity||references+triangles.length>262144)){
     const old=order[first],value=cells.get(old)!;
     first=(first+1)%capacity;
     references-=value.references;cells.delete(old);if(stats)stats.evictions++;
    }
    order[(first+cells.size)%capacity]=key;
    references+=triangles.length;cells.set(key,entry);
   }
  }
  let triangles=entry.triangles;
  if(triangles.length>24){
   // Dense tessellation needs a smaller narrow-phase bin, but querying a new
   // BVH cell for every moving tyre was slower. Subdivide the already cached
   // candidate list, preserving triangle order and the same exact edge margins.
   const sx=Math.min(3,Math.max(0,Math.floor((x-i*cell)*2))),sy=Math.min(3,Math.max(0,Math.floor((y-j*cell)*2))),sub=sx*4+sy;
   let fine=entry.fine?.get(sub);
   if(!fine){
    if(stats)stats.fineBuilds++;
    const x0=i*cell+sx*.5,y0=j*cell+sy*.5;
    fine=triangles.filter(t=>t.maxX>=x0&&t.minX<=x0+.5&&t.maxY>=y0&&t.minY<=y0+.5);
    // Parent and child references share one limit. Never evict the cell being
    // sampled merely to cache its finer list; compute without retaining if full.
    if(cells.get(key)===entry&&references+fine.length<=262144){(entry.fine??=new Map()).set(sub,fine);entry.references+=fine.length;references+=fine.length;}
   }
   triangles=fine;
  }
  if(stats)stats.candidates+=triangles.length;
  for(const t of triangles){
   if(x<t.minX||x>t.maxX||y<t.minY||y>t.maxY)continue;
   if(level!==undefined&&t.level!==undefined&&Math.abs(t.level-level)>.1)continue;
   if(profileId!==undefined&&t.profile!==undefined&&Math.abs(t.profile-profileId)>.1)continue;
   const u=((x-t.ax)*(t.cy-t.ay)-(y-t.ay)*(t.cx-t.ax))/t.den,v=((t.bx-t.ax)*(y-t.ay)-(t.by-t.ay)*(x-t.ax))/t.den;
   if(u>=-1e-6&&v>=-1e-6&&u+v<=1.000001){const z=t.az*(1-u-v)+t.bz*u+t.cz*v;if(reference===undefined)h=Math.max(h,z);else if(Math.abs(z-reference)<best){best=Math.abs(z-reference);h=z;}}
  }
  return Number.isFinite(h)?h:undefined;
 };
}

/** Paint must clear the rendered asphalt plane, including interiors between
 * samples. A per-triangle vertical correction adds no triangles or draw calls. */
export async function raiseRoadPaint(paint:THREE.BufferGeometry,asphalt:THREE.BufferGeometry,pace:()=>Promise<boolean>,lift=.015,index?:RoadTriangleIndex){
 const p=paint.getAttribute('position'),a=asphalt.getAttribute('position'),paintLevels=paint.getAttribute('roadLevel'),asphaltLevels=asphalt.getAttribute('roadLevel'),paintProfiles=paint.getAttribute('roadProfile'),asphaltProfiles=asphalt.getAttribute('roadProfile'),bins=new Map<string,number[]>(),size=6;
 if(!index)for(let k=0;k<a.count;k+=3){
  if(k%1500===0&&!await pace())return;
  const x=[0,1,2].map(i=>a.getX(k+i)),y=[0,1,2].map(i=>-a.getZ(k+i));
  for(let i=Math.floor(Math.min(...x)/size);i<=Math.floor(Math.max(...x)/size);i++)for(let j=Math.floor(Math.min(...y)/size);j<=Math.floor(Math.max(...y)/size);j++){
   const key=i+':'+j,l=bins.get(key);if(l)l.push(k);else bins.set(key,[k]);
  }
 }
 for(let k=0;k<p.count;k+=3){
  if(k%900===0&&!await pace())return;
  const triangle:Point[]=[0,1,2].map(i=>[p.getX(k+i),-p.getZ(k+i)]),heights=[0,1,2].map(i=>p.getY(k+i)),area=cross(triangle[0],triangle[1],triangle[2]);if(Math.abs(area)<1e-9)continue;
  const candidates=new Set<number>();
  const x0=Math.min(...triangle.map(q=>q[0])),y0=Math.min(...triangle.map(q=>q[1])),x1=Math.max(...triangle.map(q=>q[0])),y1=Math.max(...triangle.map(q=>q[1]));
  if(index)for(const id of index.query(x0,y0,x1,y1))candidates.add(id);
  else for(let i=Math.floor(x0/size);i<=Math.floor(x1/size);i++)for(let j=Math.floor(y0/size);j<=Math.floor(y1/size);j++)for(const id of bins.get(i+':'+j)??[])candidates.add(id);
  let raise=0;
  for(const id of candidates){
   if(paintLevels&&asphaltLevels&&Math.abs(paintLevels.getX(k)-asphaltLevels.getX(id))>.1)continue;
   if(paintLevels?.getX(k)&&paintProfiles&&asphaltProfiles&&Math.abs(paintProfiles.getX(k)-asphaltProfiles.getX(id))>.1)continue;
   const surface:Point[]=[0,1,2].map(i=>[a.getX(id+i),-a.getZ(id+i)]),den=cross(surface[0],surface[1],surface[2]);if(Math.abs(den)<1e-9)continue;
   for(const q of clip(triangle,surface)){
    const u=cross(surface[0],q,surface[2])/den,v=cross(surface[0],surface[1],q)/den,pu=cross(triangle[0],q,triangle[2])/area,pv=cross(triangle[0],triangle[1],q)/area;
    const ground=a.getY(id)*(1-u-v)+a.getY(id+1)*u+a.getY(id+2)*v,original=heights[0]*(1-pu-pv)+heights[1]*pu+heights[2]*pv;
    raise=Math.max(raise,ground+lift-original);
   }
  }
  if(raise>0)for(let i=0;i<3;i++)p.setY(k+i,heights[i]+raise);
 }
 p.needsUpdate=true;paint.computeVertexNormals();paint.computeBoundingSphere();
}

/** Partition asphalt at the rendered ground's triangle edges, not merely DEM posts.
 * On each piece both surfaces are planes. Interpolating their maximum keeps the
 * entire road piece above ground, including its interior, with shared edge heights.
 * Ground coordinates are footprint x/y/z; road coordinates are x/up/-y.
 */
export async function drapeRoadSurface(road: THREE.BufferGeometry,ground: THREE.BufferGeometry,pace:()=>Promise<boolean>,lift=.015) {
  const grid=ground.userData.grid as {xs:Float64Array;ys:Float64Array}|undefined;
  if(!grid)return;
  const input=road.index?road.toNonIndexed():road;
  const {xs,ys}=grid,row=xs.length,P=ground.getAttribute('position'),source=input.getAttribute('position'),sourceUv=input.getAttribute('uv');
  const extras=Object.entries(input.attributes).filter(([key])=>!['position','normal','uv','roadLevel','roadProfile'].includes(key)).map(([key,a])=>({key,a,out:[] as number[]}));
  const positions:number[]=[],uv:number[]=[],levels:number[]=[],sourceLevels=input.getAttribute('roadLevel'),profiles:number[]=[],sourceProfiles=input.getAttribute('roadProfile');
  const copy=(k:number)=>{for(let i=0;i<3;i++){positions.push(source.getX(k+i),source.getY(k+i),source.getZ(k+i));uv.push(sourceUv?sourceUv.getX(k+i):source.getX(k+i)/4,sourceUv?sourceUv.getY(k+i):-source.getZ(k+i)/4);for(const e of extras)for(let c=0;c<e.a.itemSize;c++)e.out.push(e.a.getComponent(k+i,c));if(sourceLevels)levels.push(sourceLevels.getX(k+i));if(sourceProfiles)profiles.push(sourceProfiles.getX(k+i));}};
  for(let k=0;k<source.count;k+=3){
    if(k%300===0&&!await pace()){if(input!==road)input.dispose();return;}
    const triangle:Point[]=[0,1,2].map(i=>[source.getX(k+i),-source.getZ(k+i)]);
    const heights=[0,1,2].map(i=>source.getY(k+i)),area=cross(triangle[0],triangle[1],triangle[2]);
    if(Math.abs(area)<1e-9){copy(k);continue;}
    if(sourceLevels?.getX(k)){
      copy(k);
      continue;
    }
    const roadAt=(p:Point)=>{
      const u=cross(triangle[0],p,triangle[2])/area,v=cross(triangle[0],triangle[1],p)/area;
      return heights[0]*(1-u-v)+heights[1]*u+heights[2]*v;
    };
    const start=positions.length,startUv=uv.length,extraStarts=extras.map(e=>e.out.length);
    const emit=(p:Point,z:number)=>{
      const u=cross(triangle[0],p,triangle[2])/area,v=cross(triangle[0],triangle[1],p)/area,w=[1-u-v,u,v];
      positions.push(p[0],z,-p[1]);
      uv.push(sourceUv?w.reduce((s,a,i)=>s+a*sourceUv.getX(k+i),0):p[0]/4,sourceUv?w.reduce((s,a,i)=>s+a*sourceUv.getY(k+i),0):p[1]/4);
      for(const e of extras)for(let c=0;c<e.a.itemSize;c++)e.out.push(w.reduce((s,a,i)=>s+a*e.a.getComponent(k+i,c),0));
    };
    let needsDrape=false;
    const i0=segment(xs,Math.min(...triangle.map(p=>p[0])),true),i1=segment(xs,Math.max(...triangle.map(p=>p[0])),true);
    const j0=segment(ys,Math.max(...triangle.map(p=>p[1])),false),j1=segment(ys,Math.min(...triangle.map(p=>p[1])),false);
    // A linear triangle cannot rise above its highest vertex. When the
    // lowest deck corner clears every post of the overlapping DEM cells,
    // the exact clip below would prove the entire triangle unchanged.
    const clearance=Math.min(heights[0],heights[1],heights[2])-lift-1e-5;
    let above=true;
    check:for(let j=j0;j<=j1+1;j++)for(let i=i0;i<=i1+1;i++){
      if(!(P.getZ(j*row+i)<clearance)){above=false;break check;}
    }
    if(above){copy(k);continue;}
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const ids=[j*row+i,(j+1)*row+i,(j+1)*row+i+1,j*row+i+1];
      for(const indices of [[ids[0],ids[1],ids[3]],[ids[1],ids[2],ids[3]]]){
        const surface:Point[]=indices.map(id=>[P.getX(id),P.getY(id)]),polygon=clip(triangle,surface);
        if(polygon.length<3)continue;
        const a=cross(surface[0],surface[1],surface[2]);
        const height=(p:Point)=>{
          const u=cross(surface[0],p,surface[2])/a,v=cross(surface[0],surface[1],p)/a;
          const original=roadAt(p),raised=P.getZ(indices[0])*(1-u-v)+P.getZ(indices[1])*u+P.getZ(indices[2])*v+lift;
          if(original<raised-1e-5)needsDrape=true;
          return Math.max(original,raised);
        };
        for(let q=1;q+1<polygon.length;q++){
          const points=[polygon[0],polygon[q],polygon[q+1]];
          if(Math.abs(cross(...points as [Point,Point,Point]))<1e-9)continue;
          for(const p of points)emit(p,height(p));
        }
      }
    }
    // Clipped polygon vertices prove the clearance throughout every plane pair.
    // Keep the original triangle when safe, so ordinary roads gain no geometry.
    if(!needsDrape){
      positions.length=start;uv.length=startUv;
      extras.forEach((e,i)=>e.out.length=extraStarts[i]);
      for(let i=0;i<3;i++)emit(triangle[i],heights[i]);
    }
    if(sourceLevels)while(levels.length<positions.length/3)levels.push(sourceLevels.getX(k));
    if(sourceProfiles)while(profiles.length<positions.length/3)profiles.push(sourceProfiles.getX(k));
  }
  if(!await pace()){if(input!==road)input.dispose();return;}
  road.setIndex(null);
  if(sourceLevels)road.setAttribute('roadLevel',new THREE.Float32BufferAttribute(levels,1));
  if(sourceProfiles)road.setAttribute('roadProfile',new THREE.Float32BufferAttribute(profiles,1));
  road.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  road.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  for(const e of extras)road.setAttribute(e.key,new THREE.Float32BufferAttribute(e.out,e.a.itemSize));
  road.computeVertexNormals();road.computeBoundingSphere();
  if(input!==road)input.dispose();
}

/** The ground cut to the roads at grade (pure geometry on the view's ground grid): every post under
 * a road — its carriageway, sidewalks and half a metre more — no higher than the road's surface,
 * 12 cm under it. The road is laid smooth (roadLevels.roadHeight) and the relief made to meet it:
 * never the road draped onto the relief's every post in bumps. */
export async function cutGroundToRoads(ground: THREE.BufferGeometry, roads: readonly {line:readonly (readonly number[])[];width:number}[], heightAt:(i:number,x:number,y:number)=>number|null, pace:()=>Promise<boolean>) {
  const grid=ground.userData.grid as {xs:Float64Array;ys:Float64Array}|undefined;
  if(!grid)return;
  const {xs,ys}=grid,row=xs.length,P=ground.getAttribute('position');
  const xi=(v:number)=>{let lo=0,hi=xs.length-1;while(lo<hi){const m=(lo+hi)>>1;if(xs[m]<v)lo=m+1;else hi=m;}return lo;};
  const desc=ys.length>1&&ys[0]>ys[1];
  const yi=(v:number)=>{let lo=0,hi=ys.length-1;while(lo<hi){const m=(lo+hi)>>1;if(desc?ys[m]>v:ys[m]<v)lo=m+1;else hi=m;}return lo;};
  let changed=false;
  for(let ri=0;ri<roads.length;ri++){
    if(ri%20===0&&!await pace())return;
    const r=roads[ri],w=r.width,half=w/2+(w>=30?5:w>=20?4:w>=12?3:2.25)+.5;
    for(let k=1;k<r.line.length;k++){
      const a=r.line[k-1],b=r.line[k],ex=b[0]-a[0],ey=b[1]-a[1],L2=ex*ex+ey*ey||1;
      const i0=Math.max(0,xi(Math.min(a[0],b[0])-half)-1),i1=Math.min(xs.length-1,xi(Math.max(a[0],b[0])+half)+1);
      const ya=desc?Math.max(a[1],b[1])+half:Math.min(a[1],b[1])-half,yb=desc?Math.min(a[1],b[1])-half:Math.max(a[1],b[1])+half;
      const j0=Math.max(0,yi(ya)-1),j1=Math.min(ys.length-1,yi(yb)+1);
      for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
        const id=j*row+i,x=P.getX(id),y=P.getY(id),t=Math.max(0,Math.min(1,((x-a[0])*ex+(y-a[1])*ey)/L2));
        if(Math.hypot(a[0]+ex*t-x,a[1]+ey*t-y)>half)continue;
        const z=heightAt(ri,a[0]+ex*t,a[1]+ey*t);if(z===null)continue;
        if(P.getZ(id)>z-.12){P.setZ(id,z-.12);changed=true;}
      }
    }
  }
  if(changed){gridNormals(ground);P.needsUpdate=true;ground.computeBoundingSphere();}
}
