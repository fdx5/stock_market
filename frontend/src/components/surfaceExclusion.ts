import * as THREE from 'three';
type Pt=[number,number];
/** Exact convex subtraction in footprint x/y. Generated pieces preserve all
 * original vertex attributes, including paving UVs and kerb vertex colours. */
export async function excludeSurface(geometry:THREE.BufferGeometry,rings:readonly Pt[][],pace:()=>Promise<boolean>,zUp=false){
 // (the footprints' triangles and their bins: the same rings cut the asphalt and every paint mesh
 // in turn — triangulated once for them all)
 const {blockers,bins,boxes}=blockersOf(rings),cell=12;
 const binKey=(x:number,y:number)=>(x+65536)*131072+(y+65536);
 const source=geometry.index?geometry.toNonIndexed():geometry,attributes=Object.entries(source.attributes),offsets:number[]=[];let stride=0;
 for(const[,a]of attributes){offsets.push(stride);stride+=a.itemSize;}
 const pi=attributes.findIndex(([name])=>name==='position'),po=offsets[pi],position=source.getAttribute('position'),outputs=attributes.map(()=>[] as number[]);let changed=false;
 const north=(p:number[])=>zUp?p[po+1]:-p[po+2];
 const half=(poly:number[][],a:Pt,b:Pt,sign:number,inside:boolean)=>{
  const out:number[][]=[],dist=(p:number[])=>((b[0]-a[0])*(north(p)-a[1])-(b[1]-a[1])*(p[po]-a[0]))*sign;
  for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length],dp=dist(p),dq=dist(q),ip=inside?dp>=0:dp<=0,iq=inside?dq>=0:dq<=0;if(ip)out.push(p);if(ip!==iq){const t=dp/(dp-dq);out.push(p.map((v,k)=>v+(q[k]-v)*t));}}return out;
 };
 const candidates=new Set<number>();
 for(let k=0;k<position.count;k+=3){
  if(k%900===0&&!await pace()){if(source!==geometry)source.dispose();return;}
  const ax=position.getX(k),bx=position.getX(k+1),cx=position.getX(k+2);
  const ay=zUp?position.getY(k):-position.getZ(k),by=zUp?position.getY(k+1):-position.getZ(k+1),cy=zUp?position.getY(k+2):-position.getZ(k+2);
  const tx0=Math.min(ax,bx,cx),tx1=Math.max(ax,bx,cx),ty0=Math.min(ay,by,cy),ty1=Math.max(ay,by,cy);
  // Reject entire triangles before expanding UVs, normals, colour and road
  // profiles into polygons. A separating half-plane works for vertical
  // kerbs as well: a line on a boundary has no interior to subtract.
  const levels=source.getAttribute('roadLevel');
  const elevated=levels&&levels.getX(k)>0&&levels.getX(k+1)>0&&levels.getX(k+2)>0;
  let blocked=false;
  candidates.clear();
  if(!elevated)outer:for(let x=Math.floor(tx0/cell);x<=Math.floor(tx1/cell);x++)for(let y=Math.floor(ty0/cell);y<=Math.floor(ty1/cell);y++){
   const l=bins.get(binKey(x,y));if(!l)continue;
   blocker:for(const id of l){
    const bb=boxes[id];if(bb[0]>tx1||bb[2]<tx0||bb[1]>ty1||bb[3]<ty0||candidates.has(id))continue;
    const t=blockers[id],sign=bb[4];if(!sign)continue;
    let inside=true;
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
  if(blocked){changed=true;continue;}
  if(!candidates.size){
   for(let j=0;j<attributes.length;j++){
    const a=attributes[j][1],o=outputs[j],n=a.itemSize,arr=a.array;
    for(let v=k*n,e=(k+3)*n;v<e;v++)o.push(arr[v]);
   }
   continue;
  }
  const original:number[][]=[[],[],[]];
  for(let j=0;j<attributes.length;j++){
   const a=attributes[j][1],n=a.itemSize,arr=a.array;
   for(let i=0;i<3;i++)for(let c=0;c<n;c++)original[i].push(arr[(k+i)*n+c]);
  }
  let pieces=[original];
  for(const id of candidates){
   const t=blockers[id],sign=boxes[id][4];
   const next:number[][][]=[];
   for(const poly of pieces){let rest=poly;
    // A boundary touch with zero horizontal intersection area is not paving
    // over asphalt. Preserve vertical kerbs and avoid needless subdivisions.
    let overlap=poly;for(let edge=0;edge<3;edge++)overlap=half(overlap,t[edge],t[(edge+1)%3],sign,true);
    let area=0;for(let i=0;i<overlap.length;i++){const p=overlap[i],q=overlap[(i+1)%overlap.length];area+=p[po]*north(q)-q[po]*north(p);}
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
   for(const p of [a,b,c])attributes.forEach(([,a],j)=>{for(let v=0;v<a.itemSize;v++)outputs[j].push(p[offsets[j]+v]);});
  }
 }
 if(changed){geometry.setIndex(null);attributes.forEach(([name,a],i)=>geometry.setAttribute(name,new THREE.Float32BufferAttribute(outputs[i],a.itemSize)));geometry.computeBoundingSphere();}
 if(source!==geometry)source.dispose();
}

const blockerCache=new WeakMap<readonly Pt[][],{blockers:Pt[][];bins:Map<number,number[]>;boxes:number[][]}>();
function blockersOf(rings:readonly Pt[][]){
 let hit=blockerCache.get(rings);if(hit)return hit;
 const blockers:Pt[][]=[],bins=new Map<number,number[]>(),cell=12,binKey=(x:number,y:number)=>(x+65536)*131072+(y+65536);
 for(const ring of rings){if(ring.length<3)continue;
  const pts=ring.map(p=>new THREE.Vector2(...p));
  for(const tri of THREE.ShapeUtils.triangulateShape(pts,[])){
   const p=tri.map(i=>ring[i]),id=blockers.length;blockers.push(p);
   for(let x=Math.floor(Math.min(...p.map(q=>q[0]))/cell);x<=Math.floor(Math.max(...p.map(q=>q[0]))/cell);x++)for(let y=Math.floor(Math.min(...p.map(q=>q[1]))/cell);y<=Math.floor(Math.max(...p.map(q=>q[1]))/cell);y++){const key=binKey(x,y),l=bins.get(key);if(l)l.push(id);else bins.set(key,[id]);}
  }
 }
 const boxes=blockers.map(p=>[Math.min(p[0][0],p[1][0],p[2][0]),Math.min(p[0][1],p[1][1],p[2][1]),Math.max(p[0][0],p[1][0],p[2][0]),Math.max(p[0][1],p[1][1],p[2][1]),
  Math.sign((p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[1][1]-p[0][1])*(p[2][0]-p[0][0]))]);
 hit={blockers,bins,boxes};blockerCache.set(rings,hit);return hit;
}
