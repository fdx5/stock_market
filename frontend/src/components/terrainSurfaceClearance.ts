/** Pure worker geometry. Ground is rendered as two planes per DEM cell, not
 * bilinear interpolation. Clip only unsafe road triangles at those exact edges;
 * the maximum of the two planes then clears the whole overlap, not just corners. */
export function terrainSurfaceClearance(){
 type P=[number,number];
 type Surface={position:Float32Array;normal:Float32Array;index:Uint32Array;uv?:Float32Array;color?:Float32Array;level?:Float32Array};
 type Grid={h:Float32Array;n:number;R:number;cell:number;ox:number;oy:number};
 const cross=(a:P,b:P,c:P)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const clip=(input:P[],triangle:P[])=>{
  let polygon=input;const sign=Math.sign(cross(triangle[0],triangle[1],triangle[2]));
  for(let i=0;i<3&&polygon.length;i++){const a=triangle[i],b=triangle[(i+1)%3],out:P[]=[];
   for(let j=0;j<polygon.length;j++){const p=polygon[j],q=polygon[(j+1)%polygon.length],dp=cross(a,b,p)*sign,dq=cross(a,b,q)*sign;
    if(dp>=-1e-8)out.push(p);if((dp>=0)!==(dq>=0)){const t=dp/(dp-dq);out.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]);}}
   polygon=out;
  }return polygon;
 };
 const weights=(triangle:P[],p:P)=>{const d=cross(triangle[0],triangle[1],triangle[2]),u=cross(triangle[0],p,triangle[2])/d,v=cross(triangle[0],triangle[1],p)/d;return[1-u-v,u,v];};
 /** Surface ownership follows tile bounds, including road width. Clipping just
  * the centreline leaves asphalt over a neighbour's independently graded DEM. */
 const clipBox=(input:Surface|null,box:readonly number[]):Surface|null=>{
  if(!input)return null;
  const p:number[]=[],n:number[]=[],c:number[]=[],l:number[]=[],idx:number[]=[],originals=new Map<number,number>();let changed=false;
  const uv:number[]=[];
  const xyz=input.position, normals=input.normal, colour=input.color, data=input.uv;
  const inside=(i:number)=>xyz[i*3]>=box[0]-1e-7&&xyz[i*3]<=box[2]+1e-7&&
    xyz[i*3+1]>=box[1]-1e-7&&xyz[i*3+1]<=box[3]+1e-7;
  // Interior triangles dominate. Copy unique vertices once, without
  // allocating subarray views and polygon arrays per triangle.
  const copy=(id:number,level:number)=>{
   const old=originals.get(id);
   if(old!==undefined){idx.push(old);return;}
   const b=id*3,next=p.length/3;
   originals.set(id,next);idx.push(next);
   p.push(xyz[b],xyz[b+1],xyz[b+2]);n.push(normals[b],normals[b+1],normals[b+2]);
   if(colour)c.push(colour[b],colour[b+1],colour[b+2]);
   if(data)uv.push(data[2*id],data[2*id+1]);
   if(input.level)l.push(level);
  };
  const vertex=(id:number)=>{
   const b=id*3,v=[xyz[b],xyz[b+1],xyz[b+2],normals[b],normals[b+1],normals[b+2]];
   if(colour)v.push(colour[b],colour[b+1],colour[b+2]);
   if(data)v.push(data[id*2],data[id*2+1]);
   return v;
  };
  const emit=(v:number[],level:number)=>{
   idx.push(p.length/3);p.push(v[0],v[1],v[2]);n.push(v[3],v[4],v[5]);
   if(colour)c.push(v[6],v[7],v[8]);
   if(data)uv.push(v[v.length-2],v[v.length-1]);
   if(input.level)l.push(level);
  };
  for(let k=0;k<input.index.length;k+=3){
   const a=input.index[k],b=input.index[k+1],d=input.index[k+2],level=input.level?.[a]??0;
   if(inside(a)&&inside(b)&&inside(d)){copy(a,level);copy(b,level);copy(d,level);continue;}
   changed=true;
   let poly=[vertex(a),vertex(b),vertex(d)];
   for(const [axis,bound,sign]of [[0,box[0],1],[0,box[2],-1],[1,box[1],1],[1,box[3],-1]]){
    const out:number[][]=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=(a[axis]-bound)*sign,db=(b[axis]-bound)*sign;
     if(da>=0)out.push(a);if((da>=0)!==(db>=0)){const t=da/(da-db);out.push(a.map((v,j)=>v+(b[j]-v)*t));}}
    poly=out;if(!poly.length)break;
   }
   for(let i=1;i+1<poly.length;i++){const a=poly[0],b=poly[i],c=poly[i+1],u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],v=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
    if(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])<1e-9)continue;
    for(const q of [a,b,c])emit(q,level);
   }
  }
  return changed?{position:new Float32Array(p),normal:new Float32Array(n),index:new Uint32Array(idx),...(input.uv?{uv:new Float32Array(uv)}:{}),...(input.color?{color:new Float32Array(c)}:{}),...(input.level?{level:new Float32Array(l)}:{})}:input;
 };
 // Road UV.y carries a discrete lane layout. Paving uses two continuous
 // coordinates, both of which must follow cuts across terrain triangles.
 const drape=(input:Surface|null,g:Grid,lift=.02,metricUV=false):Surface|null=>{
  if(!input)return null;
  const uv:number[]=[];
  const positions:number[]=[],normals:number[]=[],colours:number[]=[],levels:number[]=[],indices:number[]=[],originals=new Map<number,number>(),p=input.position,x0=g.ox-g.R,y0=g.oy-g.R;let changed=false;
  const emit=(q:P,z:number,w:number[],ids:number[])=>{const k=positions.length/3;positions.push(q[0],q[1],z);for(let n=0;n<3;n++){normals.push(ids.reduce((s,id,i)=>s+input.normal[id*3+n]*w[i],0));if(input.color)colours.push(ids.reduce((s,id,i)=>s+input.color![id*3+n]*w[i],0));}if(input.uv)uv.push(ids.reduce((s,id,i)=>s+input.uv![id*2]*w[i],0),metricUV?ids.reduce((s,id,i)=>s+input.uv![id*2+1]*w[i],0):input.uv[ids[0]*2+1]);if(input.level)levels.push(input.level[ids[0]]);indices.push(k);};
  for(let k=0;k<input.index.length;k+=3){
   const ids=Array.from(input.index.subarray(k,k+3)),triangle:P[]=ids.map(id=>[p[id*3],p[id*3+1]]),heights=ids.map(id=>p[id*3+2]);
   if(Math.abs(cross(triangle[0],triangle[1],triangle[2]))<1e-9)continue;
   const start=positions.length,parts:{polygon:P[];surface:P[];h:number[]}[]=[];let unsafe=false;
   // A confirmed deck owns its bank profile. Terrain beneath/alongside it
   // cannot stretch its triangles up a hillside or turn the slab into a ramp.
   if(input.level?.[ids[0]]){for(let i=0;i<3;i++)emit(triangle[i],heights[i],i===0?[1,0,0]:i===1?[0,1,0]:[0,0,1],ids);continue;}
   const ix0=Math.max(0,Math.floor((Math.min(...triangle.map(p=>p[0]))-x0)/g.cell)),ix1=Math.min(g.n-2,Math.floor((Math.max(...triangle.map(p=>p[0]))-x0)/g.cell));
   const iy0=Math.max(0,Math.floor((Math.min(...triangle.map(p=>p[1]))-y0)/g.cell)),iy1=Math.min(g.n-2,Math.floor((Math.max(...triangle.map(p=>p[1]))-y0)/g.cell));
   for(let j=iy0;j<=iy1;j++)for(let i=ix0;i<=ix1;i++){
    const a=j*g.n+i,b=a+1,c=a+g.n,d=c+1;
    // Same a-b-d / a-d-c diagonal and ascending y as DroneWorld.groundMesh.
    for(const gi of [[a,b,d],[a,d,c]]){const surface:P[]=gi.map(id=>[x0+(id%g.n)*g.cell,y0+Math.floor(id/g.n)*g.cell]),polygon=clip(triangle,surface);if(polygon.length<3)continue;
     const h=gi.map(id=>g.h[id]);parts.push({polygon,surface,h});
     for(const q of polygon){const w=weights(triangle,q),v=weights(surface,q);if(w.reduce((s,w,i)=>s+w*heights[i],0)<v.reduce((s,w,i)=>s+w*h[i],0)+lift-1e-5)unsafe=true;}
    }
   }
   if(!unsafe){for(let i=0;i<3;i++){const old=originals.get(ids[i]);if(old!==undefined)indices.push(old);else{originals.set(ids[i],positions.length/3);emit(triangle[i],heights[i],i===0?[1,0,0]:i===1?[0,1,0]:[0,0,1],ids);}}}
   else {changed=true;for(const {polygon,surface,h}of parts){
    // Each part is cut where its own plane meets the lifted ground's: on either side one of the
    // two is the higher everywhere, so each piece is exactly that plane. (The higher of the two
    // taken at a large part's corners only, and drawn straight between, stood up to decimetres
    // over both where they crossed — the asphalt over its own paint, a dash showing as a wedge.)
    const own=(q:P)=>weights(triangle,q).reduce((s,w,i)=>s+w*heights[i],0),ground=(q:P)=>weights(surface,q).reduce((s,w,i)=>s+w*h[i],0)+lift;
    const d=polygon.map(q=>own(q)-ground(q)),above:P[]=[],below:P[]=[];
    for(let i=0;i<polygon.length;i++){const j=(i+1)%polygon.length,dp=d[i],dq=d[j];
     if(dp>=0)above.push(polygon[i]);if(dp<=0)below.push(polygon[i]);
     if((dp>0&&dq<0)||(dp<0&&dq>0)){const t=dp/(dp-dq),m:P=[polygon[i][0]+(polygon[j][0]-polygon[i][0])*t,polygon[i][1]+(polygon[j][1]-polygon[i][1])*t];above.push(m);below.push(m);}}
    for(const piece of [above,below])for(let i=1;i+1<piece.length;i++){
     const t=[piece[0],piece[i],piece[i+1]];if(Math.abs(cross(t[0],t[1],t[2]))<1e-9)continue;
     for(const q of t)emit(q,Math.max(own(q),ground(q)),weights(triangle,q),ids);
    }
   }}
   // Road inputs are confined to the tile plus its margin. Preserve an input
   // outside a supplied grid rather than treating an absent overlap as a hole.
   if(positions.length===start)for(let i=0;i<3;i++)emit(triangle[i],heights[i],i===0?[1,0,0]:i===1?[0,1,0]:[0,0,1],ids);
  }
  return changed?{position:new Float32Array(positions),normal:new Float32Array(normals),index:new Uint32Array(indices),...(input.uv?{uv:new Float32Array(uv)}:{}),...(input.color?{color:new Float32Array(colours)}:{}),...(input.level?{level:new Float32Array(levels)}:{})}:input;
 };
 const index=(surface:Surface)=>{
  const bins=new Map<string,number[]>(),p=surface.position,size=8;
  for(let k=0;k<surface.index.length;k+=3){const ids=Array.from(surface.index.subarray(k,k+3)),xs=ids.map(i=>p[i*3]),ys=ids.map(i=>p[i*3+1]);for(let i=Math.floor(Math.min(...xs)/size);i<=Math.floor(Math.max(...xs)/size);i++)for(let j=Math.floor(Math.min(...ys)/size);j<=Math.floor(Math.max(...ys)/size);j++){const key=i+','+j,list=bins.get(key);if(list)list.push(k);else bins.set(key,[k]);}}
  const query=(triangle:P[])=>{const out=new Set<number>();for(let i=Math.floor(Math.min(...triangle.map(p=>p[0]))/size);i<=Math.floor(Math.max(...triangle.map(p=>p[0]))/size);i++)for(let j=Math.floor(Math.min(...triangle.map(p=>p[1]))/size);j<=Math.floor(Math.max(...triangle.map(p=>p[1]))/size);j++)for(const k of bins.get(i+','+j)??[])out.add(k);return out;};
  const height=(x:number,y:number,reference:number)=>{let height=reference,best=Infinity;const q:P=[x,y];for(const k of query([q])){const ids=Array.from(surface.index.subarray(k,k+3)),t:P[]=ids.map(i=>[p[i*3],p[i*3+1]]);if(Math.abs(cross(t[0],t[1],t[2]))<1e-9)continue;const w=weights(t,q);if(w.some(v=>v< -1e-6))continue;const h=w.reduce((s,w,i)=>s+w*p[ids[i]*3+2],0),d=Math.abs(h-reference);if(d<best){best=d;height=h;}}return height;};
  // Cars interpolate between path vertices. Insert pavement edges so a segment
  // follows every corrected plane, rather than sinking through its interior.
  const trace=(a:number[],b:number[])=>{
   const dx=b[0]-a[0],dy=b[1]-a[1],length2=dx*dx+dy*dy,cuts=[0,1];
   if(length2>1e-12)for(const k of query([[a[0],a[1]],[b[0],b[1]]])){
    const ids=Array.from(surface.index.subarray(k,k+3));for(let i=0;i<3;i++){
     const u=ids[i]*3,v=ids[(i+1)%3]*3,ex=p[v]-p[u],ey=p[v+1]-p[u+1],qx=p[u]-a[0],qy=p[u+1]-a[1],den=dx*ey-dy*ex;
     if(Math.abs(den)>1e-10){const t=(qx*ey-qy*ex)/den,s=(qx*dy-qy*dx)/den;if(t>1e-7&&t<1-1e-7&&s>=-1e-7&&s<=1+1e-7)cuts.push(t);}
     else if(Math.abs(qx*dy-qy*dx)<1e-7)for(const id of [u,v]){const t=((p[id]-a[0])*dx+(p[id+1]-a[1])*dy)/length2;if(t>1e-7&&t<1-1e-7)cuts.push(t);}
    }
   }
   cuts.sort((a,b)=>a-b);const out:number[]=[];let last=-1;
   for(const t of cuts)if(t-last>1e-7){last=t;const x=a[0]+dx*t,y=a[1]+dy*t;out.push(x,y,height(x,y,a[2]+(b[2]-a[2])*t));}
   return out;
  };
  return{query,height,trace};
 };
 // Each piece of paint (its triangles joined by shared corners: a dash's quad) is raised as one, by
 // the most any of its triangles needs. (Raised triangle by triangle, a corner two triangles share
 // went up twice: a 15 cm line stood up to 25 cm on one edge, a fin seen from the side as a wedge.)
 const raisePaint=(paint:Surface|null,surface:Surface,lookup:ReturnType<typeof index>,lift=.015)=>{
  if(!paint)return;
  const p=paint.position,a=surface.position,parent=new Int32Array(p.length/3).map((_,i)=>i),need=new Float32Array(p.length/3);
  const root=(i:number):number=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  for(let k=0;k<paint.index.length;k+=3){const r0=root(paint.index[k]);for(let j=1;j<3;j++){const r=root(paint.index[k+j]);if(r!==r0)parent[r]=r0;}}
  for(let k=0;k<paint.index.length;k+=3){const ids=Array.from(paint.index.subarray(k,k+3)),triangle:P[]=ids.map(id=>[p[id*3],p[id*3+1]]);if(Math.abs(cross(triangle[0],triangle[1],triangle[2]))<1e-9)continue;let raise=0;
   for(const n of lookup.query(triangle)){const ai=Array.from(surface.index.subarray(n,n+3));if(paint.level&&surface.level&&(paint.level[ids[0]]===0)!==(surface.level[ai[0]]===0))continue;const t:P[]=ai.map(id=>[a[id*3],a[id*3+1]]);if(Math.abs(cross(t[0],t[1],t[2]))<1e-9)continue;
    for(const q of clip(triangle,t)){const w=weights(triangle,q),v=weights(t,q),h=w.reduce((s,w,i)=>s+w*p[ids[i]*3+2],0),road=v.reduce((s,w,i)=>s+w*a[ai[i]*3+2],0);if(paint.level?.[ids[0]]&&Math.abs(road-h)>2)continue;raise=Math.max(raise,road+lift-h);}
   }if(raise>0){const r=root(ids[0]);need[r]=Math.max(need[r],raise);}
  }
  for(let i=0;i<need.length;i++){const r=need[root(i)];if(r>0)p[i*3+2]+=r;}
 };
 return{drape,index,raisePaint,clipBox};
}
