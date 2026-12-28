import * as THREE from 'three';
// A surveyed deck can occlude a pavement only at its own elevation.
// Ordinary footprints and ground-road cuts remain two-dimensional.
type Pt=[number,number,number?];
/** Exact convex subtraction in footprint x/y. Generated pieces preserve all
 * original vertex attributes, including paving UVs and kerb vertex colours. */
export async function excludeSurface(geometry:THREE.BufferGeometry,rings:readonly Pt[][],pace:()=>Promise<boolean>,zUp=false,hasDecks=false){
 // (the footprints' triangles and their bins: the same rings cut the asphalt and every paint mesh
 // in turn — triangulated once for them all)
 const {blockers,bins,boxes}=blockersOf(rings),cell=12;
 if(!blockers.length)return;
 const binKey=(x:number,y:number)=>(x+65536)*131072+(y+65536);
 // Inspect indexed triangles directly. Most road and paint triangles
 // survive whole, so retain only exceptions and materialise once on commit.
 const attributes=Object.entries(geometry.attributes),offsets:number[]=[];let stride=0;
 const index=geometry.index,vertex=(i:number)=>index?index.getX(i):i;
 const streams=attributes.map(([,a])=>'isInterleavedBufferAttribute' in a
  ? {array:a.array,stride:a.data.stride,offset:a.offset,width:a.itemSize}
  : {array:a.array,stride:a.itemSize,offset:0,width:a.itemSize});
 for(const[,a]of attributes){offsets.push(stride);stride+=a.itemSize;}
 const pi=attributes.findIndex(([name])=>name==='position'),po=offsets[pi],position=geometry.getAttribute('position');
 const size=index?.count??position.count,levels=geometry.getAttribute('roadLevel');
 const cuts=new Map<number,number[][]>();let count=size;
 const record=(k:number,values:number[][])=>{cuts.set(k,values);count+=values.length-3;};
 const north=(p:number[])=>zUp?p[po+1]:-p[po+2];
 const half=(poly:number[][],a:Pt,b:Pt,sign:number,inside:boolean)=>{
  const out:number[][]=[],dist=(p:number[])=>((b[0]-a[0])*(north(p)-a[1])-(b[1]-a[1])*(p[po]-a[0]))*sign;
  for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length],dp=dist(p),dq=dist(q),ip=inside?dp>=0:dp<=0,iq=inside?dq>=0:dq<=0;if(ip)out.push(p);if(ip!==iq){const t=dp/(dp-dq);out.push(p.map((v,k)=>v+(q[k]-v)*t));}}return out;
 };
 const candidates=new Set<number>();
 for(let k=0;k<size;k+=3){
  if(k%900===0&&!await pace())return;
  const ia=vertex(k),ib=vertex(k+1),ic=vertex(k+2);
  const ax=position.getX(ia),bx=position.getX(ib),cx=position.getX(ic);
  const ay=zUp?position.getY(ia):-position.getZ(ia),by=zUp?position.getY(ib):-position.getZ(ib),cy=zUp?position.getY(ic):-position.getZ(ic);
  const tx0=Math.min(ax,bx,cx),tx1=Math.max(ax,bx,cx),ty0=Math.min(ay,by,cy),ty1=Math.max(ay,by,cy);
  // Reject entire triangles before expanding UVs, normals, colour and road
  // profiles into polygons. A separating half-plane works for vertical
  // kerbs as well: a line on a boundary has no interior to subtract.
  const elevated=levels&&levels.getX(ia)>0&&levels.getX(ib)>0&&levels.getX(ic)>0;
  let blocked=false;
  candidates.clear();
  if(!elevated||hasDecks)outer:for(let x=Math.floor(tx0/cell);x<=Math.floor(tx1/cell);x++)for(let y=Math.floor(ty0/cell);y<=Math.floor(ty1/cell);y++){
   const l=bins.get(binKey(x,y));if(!l)continue;
   blocker:for(const id of l){
    const bb=boxes[id];if(bb[0]>tx1||bb[2]<tx0||bb[1]>ty1||bb[3]<ty0||candidates.has(id))continue;
    const t=blockers[id],sign=bb[4];if(!sign)continue;
    const deck=hasDecks&&t[0][2]!==undefined;
    if(elevated&&!deck)continue;
    let inside=!deck;
    for(let e=0;e<3;e++){
     const a=t[e],b=t[(e+1)%3],dx=(b[0]-a[0])*sign,dy=(b[1]-a[1])*sign;
     const p=dx*(ay-a[1])-dy*(ax-a[0]),q=dx*(by-a[1])-dy*(bx-a[0]),r=dx*(cy-a[1])-dy*(cx-a[0]);
     if(Math.max(p,q,r)<=0)continue blocker;
     if(Math.min(p,q,r)<=1e-8)inside=false;
    }
    if(inside){blocked=true;break outer;}
    candidates.add(id);
   }
  }
  if(blocked){record(k,[]);continue;}
  if(!candidates.size)continue;
  const original:number[][]=[[],[],[]];
  for(let j=0;j<attributes.length;j++){
   const a=streams[j];
   for(let i=0;i<3;i++){
    const start=vertex(k+i)*a.stride+a.offset;
    for(let c=0;c<a.width;c++)original[i].push(a.array[start+c]);
   }
  }
  const replacement:number[][]=[];
  let changed=false;
  let pieces=[original];
  for(const id of candidates){
   const t=blockers[id],sign=boxes[id][4];
   const next:number[][][]=[];
   for(const poly of pieces){let rest=poly;
    // A boundary touch with zero horizontal intersection area is not paving
    // over asphalt. Preserve vertical kerbs and avoid needless subdivisions.
    let overlap=poly;for(let edge=0;edge<3;edge++)overlap=half(overlap,t[edge],t[(edge+1)%3],sign,true);
    let area=0;for(let i=0;i<overlap.length;i++){const p=overlap[i],q=overlap[(i+1)%overlap.length];area+=p[po]*north(q)-q[po]*north(p);}
    // Compare heights on the actual overlap polygon. Sloping spans have
    // overlapping bounding boxes even when their decks never touch. The
    // difference of the two planes is affine: corner extrema bound it.
    if(hasDecks&&t[0][2]!==undefined&&overlap.length){
     const [a,b,c]=t,dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1];
     const det=dx*ey-dy*ex;
     if(Math.abs(det)<1e-9){next.push(poly);continue;}
     const dz=b[2]!-a[2]!,ez=c[2]!-a[2]!;
     const sx=(dz*ey-dy*ez)/det,sy=(dx*ez-dz*ex)/det;
     const grade=(v:number[])=>a[2]!+(v[po]-a[0])*sx+(north(v)-a[1])*sy;
     // A walk stands 15 cm above the slab. Keep a crossing on a
     // different level, including a walkway underneath a flyover.
     const rise=(v:number[])=>v[po+(zUp?2:1)]-grade(v)-.15;
     if(!overlap.every(v=>Math.abs(rise(v))<1.1)){next.push(poly);continue;}
    }
    // A vertical kerb has zero plan area. Remove its portion strictly inside a
    // crossing carriageway too, but preserve a kerb touching the road boundary.
    const centre=Math.abs(area)<1e-8&&overlap.length>=3?overlap[0].map((_,i)=>overlap.reduce((s,p)=>s+p[i]/overlap.length,0)):[];
    const vertical=Math.abs(area)<1e-8&&overlap.length>=3&&[...overlap,centre].some(p=>t.every((a,i)=>{const b=t[(i+1)%3];return ((b[0]-a[0])*(north(p)-a[1])-(b[1]-a[1])*(p[po]-a[0]))*sign>1e-8;}));
    if(Math.abs(area)<1e-8&&!vertical){next.push(poly);continue;}changed=true;
    for(let edge=0;edge<3&&rest.length>=3;edge++){const outside=half(rest,t[edge],t[(edge+1)%3],sign,false);if(outside.length>=3)next.push(outside);rest=half(rest,t[edge],t[(edge+1)%3],sign,true);}
   }pieces=next;if(!pieces.length)break;
  }
  for(const poly of pieces)for(let i=1;i+1<poly.length;i++){
   const a=poly[0],b=poly[i],c=poly[i+1],u=[0,1,2].map(k=>b[po+k]-a[po+k]),v=[0,1,2].map(k=>c[po+k]-a[po+k]);
   const twiceArea=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]),longest=Math.max(Math.hypot(...u),Math.hypot(...v),Math.hypot(...u.map((x,i)=>x-v[i])));
   // Float32 survey coordinates create sub-millimetre slivers at shared edges.
   // They carry no visible surface and needlessly split paving into triangles.
   if(twiceArea<Math.max(1e-9,longest*.0001)){changed=true;continue;}
   replacement.push(a,b,c);
  }
  if(changed)record(k,replacement);
 }
 if(!cuts.size)return;
 // A mid-copy cancellation must leave the original attributes and draw
 // order intact. All new buffers become visible in a single synchronous step.
 const outputs=attributes.map(([,a])=>new Float32Array(count*a.itemSize));
 let next=0;
 for(let k=0;k<size;k+=3){
  if(k%2700===0&&!await pace())return;
  const cut=cuts.get(k);
  if(cut){
   for(const v of cut){
    for(let j=0;j<attributes.length;j++){
     const n=attributes[j][1].itemSize;
     for(let c=0;c<n;c++)outputs[j][next*n+c]=v[offsets[j]+c];
    }
    next++;
   }
  }else for(let i=0;i<3;i++){
   const id=vertex(k+i);
   for(let j=0;j<attributes.length;j++){
    const a=streams[j],start=id*a.stride+a.offset,out=outputs[j],offset=next*a.width;
    for(let c=0;c<a.width;c++)out[offset+c]=a.array[start+c];
   }
   next++;
  }
 }
 geometry.setIndex(null);
 attributes.forEach(([name,a],i)=>geometry.setAttribute(name,new THREE.BufferAttribute(outputs[i],a.itemSize)));
 geometry.computeBoundingSphere();
}

const blockerCache=new WeakMap<readonly Pt[][],{blockers:Pt[][];bins:Map<number,number[]>;boxes:number[][]}>();
function blockersOf(rings:readonly Pt[][]){
 let hit=blockerCache.get(rings);if(hit)return hit;
 const blockers:Pt[][]=[],bins=new Map<number,number[]>(),cell=12,binKey=(x:number,y:number)=>(x+65536)*131072+(y+65536);
 for(const ring of rings){if(ring.length<3)continue;
  const pts=ring.map(p=>new THREE.Vector2(p[0],p[1]));
  for(const tri of THREE.ShapeUtils.triangulateShape(pts,[])){
   const p=tri.map(i=>ring[i]),id=blockers.length;blockers.push(p);
   for(let x=Math.floor(Math.min(...p.map(q=>q[0]))/cell);x<=Math.floor(Math.max(...p.map(q=>q[0]))/cell);x++)for(let y=Math.floor(Math.min(...p.map(q=>q[1]))/cell);y<=Math.floor(Math.max(...p.map(q=>q[1]))/cell);y++){const key=binKey(x,y),l=bins.get(key);if(l)l.push(id);else bins.set(key,[id]);}
  }
 }
 const boxes=blockers.map(p=>[Math.min(p[0][0],p[1][0],p[2][0]),Math.min(p[0][1],p[1][1],p[2][1]),Math.max(p[0][0],p[1][0],p[2][0]),Math.max(p[0][1],p[1][1],p[2][1]),
  Math.sign((p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[1][1]-p[0][1])*(p[2][0]-p[0][0]))]);
 hit={blockers,bins,boxes};blockerCache.set(rings,hit);return hit;
}
