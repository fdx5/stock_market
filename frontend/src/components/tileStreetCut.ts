import {sidewalkTracks,unpackTracks} from './sidewalkTracks';
import type {WalkPath} from './sceneWalkers';
import * as THREE from 'three';
import {excludeSurface} from './surfaceExclusion';
import {packRings,type PackedRings} from './nearBuildingTargets';
type Ring=[number,number][];

export type StreetArrays={position:Float32Array;normal:Float32Array;index:Uint32Array|Uint16Array;level?:Float32Array;uv?:Float32Array;color?:Float32Array};
export type TileStreetsArgs={walkPaths?:Float32Array;surface:StreetArrays|null;marks:StreetArrays|null;marksFar:StreetArrays|null;walks:StreetArrays|null;buildings:Ring[]};
/** ground: the ground asphalt's triangles, packed (thousands of little arrays were a long clone on the page) */
export type TileStreetsResult={tracks:WalkPath[];surface:StreetArrays|null;marks:StreetArrays|null;marksFar:StreetArrays|null;walks:StreetArrays|null;ground:PackedRings};

/** A streamed tile's street surfaces with its buildings' footprints taken out — the asphalt, both
 * lane paints, and the sidewalks also off the asphalt laid on the ground — and that ground asphalt's
 * triangles (the guard for the measured buildings that replace the coarse ones later). One job: in
 * the scene worker it is the whole of it (tileStreetSurfaces.ts), on the page in slices. */
export async function cutTileStreets(a:TileStreetsArgs,pace:()=>Promise<boolean>):Promise<TileStreetsResult|null>{
 type Obstacle=[number,number,number?][];
 const cut=async(s:StreetArrays|null,rings:Obstacle[],hasDecks=false):Promise<StreetArrays|null>=>{
  if(!s)return null;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(s.position,3));g.setAttribute('normal',new THREE.BufferAttribute(s.normal,3));
  if(s.uv)g.setAttribute('uv',new THREE.BufferAttribute(s.uv,2));
  if(s.color)g.setAttribute('color',new THREE.BufferAttribute(s.color,3));
  if(s.level)g.setAttribute('roadLevel',new THREE.BufferAttribute(s.level,1));
  g.setIndex(new THREE.BufferAttribute(s.index,1));
  await excludeSurface(g,rings,pace,true,hasDecks);
  const position=g.getAttribute('position').array as Float32Array,out:StreetArrays={position,normal:g.getAttribute('normal').array as Float32Array,
   index:g.index?g.index.array as Uint32Array|Uint16Array:Uint32Array.from({length:position.length/3},(_,i)=>i)};
  if(s.uv)out.uv=g.getAttribute('uv').array as Float32Array;
  if(s.color)out.color=g.getAttribute('color').array as Float32Array;
  if(s.level)out.level=g.getAttribute('roadLevel').array as Float32Array;
  g.dispose();
  return packStreet(out);
 };
 const surface=await cut(a.surface,a.buildings);
 if(!await pace())return null;
 const decks:Obstacle[]=[],ground:Ring[]=[],p=surface?.position,idx=surface?.index,levels=surface?.level;
 if(p&&idx)for(let k=0;k<idx.length;k+=3){
  if(k%1536===0&&!await pace())return null;
  if(levels?.[idx[k]]){
   // Include deck triangles only in the walk cut. Building guards and
   // street-level crossings must not inherit another elevation's paving.
   if(a.walks)decks.push([0,1,2].map(i=>{
    const v=3*idx[k+i];return [p[v],p[v+1],p[v+2]] as [number,number,number];
   }));
   continue;
  }
  ground.push([0,1,2].map(i=>[p[idx[k+i]*3],p[idx[k+i]*3+1]] as [number,number]));
 }
 const marks=await cut(a.marks,a.buildings),marksFar=await cut(a.marksFar,a.buildings);
 const walks=await cut(a.walks,[...a.buildings,...ground,...decks],decks.length>0);
 if(!await pace())return null;
 const tracks=a.walkPaths?.length&&walks?sidewalkTracks(unpackTracks(a.walkPaths),[{...walks,zUp:true}]):[];
 return {surface,marks,marksFar,walks,tracks,ground:packRings(ground)};
}

/** Each array's own buffer, to hand over rather than copy (each once: a shared buffer is copied). */
export function streetTransfer(sets:(StreetArrays|null)[]):Transferable[]{
 const seen=new Set<ArrayBufferLike>(),out:Transferable[]=[];
 for(const s of sets)if(s)for(const v of [s.position,s.normal,s.index,s.level,s.uv,s.color])if(v&&v.byteOffset===0&&v.byteLength===v.buffer.byteLength&&!seen.has(v.buffer)&&Object.prototype.toString.call(v.buffer)==='[object ArrayBuffer]'){seen.add(v.buffer);out.push(v.buffer);}
 return out;
}

// Drape and boundary clipping split a triangle into fans. Their corners
 // are often identical but can't be shared until all height and paint
 // corrections finish. Compact only the final, worker-owned output.
export function packStreet(input:StreetArrays|null):StreetArrays|null{
  if(!input)return null;
  const {position,normal,color,level,uv,index}=input,n=position.length/3;
  const narrow=(vertices:number)=>vertices<=65535?new Uint16Array(index):index;
  if(n<96)return {...input,index:narrow(n)};
  // No spatial tolerance. Keep opposite normals, seams, paint, deck
  // levels and even the sign of zero intact. Compare every word on hits.
  const words=(a:Float32Array)=>new Uint32Array(a.buffer,a.byteOffset,a.length);
  const p=words(position),a=words(normal),c=color&&words(color),u=uv&&words(uv),l=level&&words(level);
  let cap=1;while(cap<n*1.5)cap*=2;
  const table=new Uint32Array(cap),remap=new Uint32Array(n);
  let count=0;
  for(let i=0;i<n;i++){
   const j=3*i;
   let hash=Math.imul(p[j],73856093)^Math.imul(p[j+1],19349663)^Math.imul(p[j+2],83492791);
   hash=Math.imul(hash^(hash>>>16),0x7feb352d);
   let k=(hash^(hash>>>15))&(cap-1);
   while(table[k]){
    const b=table[k]-1,t=b*3;
    if(p[j]===p[t]&&p[j+1]===p[t+1]&&p[j+2]===p[t+2]&&
       a[j]===a[t]&&a[j+1]===a[t+1]&&a[j+2]===a[t+2]&&
       (!l||l[i]===l[b])&&(!u||(u[i*2]===u[b*2]&&u[i*2+1]===u[b*2+1]))&&
       (!c||(c[j]===c[t]&&c[j+1]===c[t+1]&&c[j+2]===c[t+2])))break;
    k=(k+1)&(cap-1);
   }
   if(!table[k])table[k]=i+1;
   remap[i]=table[k]-1;
   if(remap[i]===i)count++;
  }
  // Reusing a nearly unique array is cheaper than copying every channel.
  if(count>n*.96)return {...input,index:narrow(n)};
  const out={position:new Float32Array(count*3),normal:new Float32Array(count*3),
    ...(color?{color:new Float32Array(count*3)}:{}),...(uv?{uv:new Float32Array(count*2)}:{}),
    ...(level?{level:new Float32Array(count)}:{}),index:count<=65535?new Uint16Array(index.length):new Uint32Array(index.length)};
  let next=0;
  for(let i=0;i<n;i++){
   if(remap[i]!==i){remap[i]=remap[remap[i]];continue;}
   const j=next++;
   remap[i]=j;
   for(let d=0;d<3;d++){
    out.position[j*3+d]=position[i*3+d];
    out.normal[j*3+d]=normal[i*3+d];
    if(color)out.color![j*3+d]=color[i*3+d];
   }
   if(uv){out.uv![j*2]=uv[i*2];out.uv![j*2+1]=uv[i*2+1];}
   if(level)out.level![j]=level[i];
  }
  for(let i=0;i<index.length;i++)out.index[i]=remap[index[i]];
  return out;
 }
