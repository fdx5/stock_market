import type * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';
import {onSceneMemoryRelease} from './sceneMemory';

/** A single robust sRGB swatch, not a texture or a map of the wall.
 * A colour is never evidence for a particular structural material. */
export type SurveySwatch=readonly [number,number,number];
const S=96;
// One CPU readback surface per JS realm. drawImage and readback are
// synchronous. There is no shared pixel state across an await boundary.
let scratch:OffscreenCanvasRenderingContext2D|null=null,generation=0;
onSceneMemoryRelease(()=>{generation++;scratch=null;});

/** Scan opaque material candidates on the measured triangles only.
 * Exclude rooftops, the tree/storefront zone, clipped highlights and
 * untextured triangles. Count each source texel at most once. */
export function wallSwatch(g:THREE.BufferGeometry,px:Uint8ClampedArray):SurveySwatch|undefined{
  const pos=g.getAttribute('position'),uv=g.getAttribute('uv'),ix=g.index;
  if(!pos||!uv||!ix||ix.count>9000||px.length!==S*S*4)return;
  let top=0,area=0,covered=0;
  for(let i=0;i<pos.count;i++)top=Math.max(top,pos.getZ(i));
  if(!(top>=5&&top<150))return;
  const samples:number[]=[],used=new Uint8Array(S*S);
  const luma=(o:number)=>px[o]*3+px[o+1]*6+px[o+2];
  for(let i=0;i<ix.count;i+=3){
    const a=ix.getX(i),b=ix.getX(i+1),c=ix.getX(i+2);
    const x=pos.getX(b)-pos.getX(a),y=pos.getY(b)-pos.getY(a),z=pos.getZ(b)-pos.getZ(a);
    const X=pos.getX(c)-pos.getX(a),Y=pos.getY(c)-pos.getY(a),Z=pos.getZ(c)-pos.getZ(a);
    const len=Math.hypot(y*Z-Y*z,z*X-x*Z);
    if(len<4||Math.abs(x*Y-y*X)>.23*len)continue;
    const u=uv.getX(a),v=uv.getY(a),du=uv.getX(b)-u,dv=uv.getY(b)-v;
    const DU=uv.getX(c)-u,DV=uv.getY(c)-v;
    const pixels=Math.abs(du*DV-DU*dv)*S*S;
    area+=len;
    if(!(pixels>=4))continue;
    covered+=len;
    const n=Math.min(54,Math.ceil(Math.sqrt(pixels)*2));
    for(let k=0;k<n;k++){
      const r=Math.sqrt((k+.5)/n),s=r*((k*.618034+.31)%1),t=r-s;
      const h=pos.getZ(a)+z*s+Z*t;
      if(h<Math.max(2.9,top*.14)||h>top-.8)continue;
      const col=Math.floor((u+du*s+DU*t)*S),row=Math.floor((v+dv*s+DV*t)*S);
      if(!(col>=0&&col<S&&row>=0&&row<S))continue;
      const index=S*row+col;
      if(used[index])continue;
      used[index]=1;
      const o=index*4,R=px[o],G=px[o+1],B=px[o+2];
      if(px[o+3]<250||luma(o)<340||luma(o)>2400||G>R+10&&G>B+4||Math.max(R,G,B)-Math.min(R,G,B)>108)continue;
      samples.push(o);
    }
  }
  if(samples.length<52||covered<area*.7)return;
  // Choose the brighter middle, not the brightest specular highlights.
  // Reject mixtures with no single consistent material colour.
  samples.sort((a,b)=>luma(a)-luma(b));
  const mid=samples.slice(Math.floor(samples.length*.61),Math.ceil(samples.length*.92));
  const channel=(i:number)=>mid.map(o=>px[o+i]).sort((a,b)=>a-b)[mid.length>>1];
  const R=channel(0),G=channel(1),B=channel(2);
  let agreement=0;
  for(const o of mid)if(Math.max(Math.abs(R-px[o]),Math.abs(G-px[o+1]),Math.abs(B-px[o+2]))<=25)agreement++;
  if(agreement<mid.length*.65||Math.min(R,G,B)<54||Math.max(R,G,B)>224)return;
  return [R,G,B];
}

/** A flat roof is sampled in the survey's own UV islands. A footprint
 * median can land on a tree, pavement or neighbouring tower. Require a
 * broad, coherent top surface, not just a single coloured triangle. */
export function roofSwatch(g:THREE.BufferGeometry,px:Uint8ClampedArray):SurveySwatch|undefined{
  const pos=g.getAttribute('position'),uv=g.getAttribute('uv'),ix=g.index;
  if(!pos||!uv||!ix||ix.count>2400||px.length!==S*S*4)return;
  let top=0;
  for(let i=0;i<pos.count;i++)top=Math.max(top,pos.getZ(i));
  if(!(top>4&&top<146))return;
  const candidates:number[]=[],seen=new Set<number>();
  let area=0,usable=0,faces=0;
  for(let i=0;i<ix.count;i+=3){
    const a=ix.getX(i),b=ix.getX(i+1),c=ix.getX(i+2),h=pos.getZ(a);
    if(h<Math.max(top*.58,top-6)||Math.max(Math.abs(pos.getZ(b)-h),Math.abs(pos.getZ(c)-h))>.18)continue;
    const cross=(pos.getX(b)-pos.getX(a))*(pos.getY(c)-pos.getY(a))-
      (pos.getX(c)-pos.getX(a))*(pos.getY(b)-pos.getY(a));
    if(cross<3)continue;
    area+=cross;
    const u=uv.getX(a),v=uv.getY(a),du=uv.getX(b)-u,dv=uv.getY(b)-v;
    const U=uv.getX(c)-u,V=uv.getY(c)-v;
    const pixels=Math.abs(du*V-dv*U)*S*S;
    if(!(pixels>=14))continue;
    let support=0;
    const count=Math.min(56,Math.ceil(Math.sqrt(pixels)*2));
    for(let k=0;k<count&&seen.size<384;k++){
      // Shrink around the centre, avoiding JPEG bleed from atlas seams.
      const r=Math.sqrt((k+.5)/count),s=r*((k*.618034+.16)%1);
      const t=.066+.802*s,q=.066+.802*(r-s);
      const x=Math.floor((u+t*du+q*U)*S),y=Math.floor((v+t*dv+q*V)*S);
      if(!(x>=0&&x<S&&y>=0&&y<S))continue;
      const o=(y*S+x)*4;
      if(seen.has(o))continue;
      seen.add(o);
      const R=px[o],G=px[o+1],B=px[o+2],L=R*3+G*6+B;
      if(px[o+3]<250||L<400||L>2320||G>R+6&&G>B+6||
        Math.min(R,G)>B+26&&G>=R-5||Math.max(R,G,B)-Math.min(R,G,B)>92)continue;
      candidates.push(o);support++;
    }
    if(support>=4){usable+=cross;faces++;}
  }
  if(faces<2||usable<Math.max(56,area*.65)||candidates.length<32||candidates.length<seen.size*.66)return;
  const channel=(i:number)=>candidates.map(o=>px[o+i]).sort((a,b)=>a-b)[candidates.length>>1];
  const r=channel(0),g0=channel(1),b=channel(2);
  let support=0;
  for(const o of candidates)if(Math.max(Math.abs(r-px[o]),Math.abs(g0-px[o+1]),Math.abs(b-px[o+2]))<32)support++;
  if(support<candidates.length*.63||g0>r+5&&g0>b+5||b>r+42)return;
  return [r,g0,b];
}

/** Only the small JPEG already carried by a single-atlas survey is used.
 * Reject oversized inputs before decoding. Do not enqueue work or retain
 * a bitmap, pixel copy, image URL or decoder if the scene is cancelled. */
export async function readWallSwatch(g:THREE.BufferGeometry,data:ArrayBuffer,signal?:AbortSignal,
  analyse?:(pixels:Uint8ClampedArray,size:number)=>void){
  if(signal?.aborted||data.byteLength<250||data.byteLength>32768||!g.index||g.index.count>9000||
     typeof createImageBitmap!=='function'||typeof OffscreenCanvas==='undefined')return;
  const jpeg=new DataView(data);
  if(jpeg.getUint16(0)!==0xffd8)return;
  let small=false;
  for(let i=2;i+9<data.byteLength&&jpeg.getUint8(i)===255;){
    const tag=jpeg.getUint8(i+1),size=jpeg.getUint16(i+2);
    if(size<2||i+2+size>data.byteLength)return;
    if(tag===192||tag===194){
      const w=jpeg.getUint16(i+7),h=jpeg.getUint16(i+5);
      small=w>=96&&h>=96&&w<=256&&h<=256;
      break;
    }
    if(tag===218)break;
    i+=size+2;
  }
  if(!small)return;
  let bitmap:ImageBitmap|undefined;
  const scene=generation;
  try{
    bitmap=await createImageBitmap(new Blob([data],{type:'image/jpeg'}),{imageOrientation:'none'});
    if(signal?.aborted||scene!==generation||bitmap.width>256||bitmap.height>256)return;
    const ctx=scratch??=new OffscreenCanvas(S,S).getContext('2d',{willReadFrequently:true});
    if(!ctx)return;
    try{
      ctx.drawImage(bitmap,0,0,S,S);
      const pixels=ctx.getImageData(0,0,S,S).data;
      analyse?.(pixels,S);
      return wallSwatch(g,pixels);
    }finally{ctx.clearRect(0,0,S,S);}
  }catch{return;}finally{bitmap?.close();}
}

/** Remove most of the exposure and blue shade cast. Retain the prior's
 * brightness and blend only a bounded estimate of the diffuse tint.
 * Neither a registered colour nor an all-glass tower is inferred here. */
export function withWallSwatch(p:BuildingAppearance,swatch?:SurveySwatch,deck?:SurveySwatch):BuildingAppearance{
  if(deck&&p.inferred&&!p.roofKnown&&!p.curtainFamily){
    const roof=deck.map((v,i)=>{
      const exposed=Math.min(.83,Math.max(.235,(v+16)/255));
      return p.roof[i]*.24+.76*((exposed+.055)/1.055)**2.4;
    }) as [number,number,number];
    p={...p,roof};
  }
  if(!swatch||p.wallKnown||p.finish===4||p.curtainFamily||!p.inferred)return p;
  const [r,g,b]=swatch,level=(3*r+6*g+b)/10;
  if(!(level>=72&&level<=214)||b>r+32||g>Math.max(r,b)+8)return p;
  const srgb=(x:number)=>1.055*Math.pow(Math.max(.004,x),1/2.4)-.055;
  const base=p.wall.map(srgb),brightness=.3*base[0]+.6*base[1]+.1*base[2];
  const diffuse=Math.max(.34,Math.min(.86,(level+44)/255));
  const amount=p.style==='apt'?.34:p.finish===1?.42:.64;
  const wall=base.map((channel,i)=>{
    const chroma=(swatch[i]-level)/255*(b>r+9?.62:1.17);
    const target=.53*brightness+.47*diffuse+chroma;
    const value=Math.max(.09,Math.min(.94,channel+(target-channel)*amount));
    return ((value+.055)/1.055)**2.4;
  }) as [number,number,number];
  return {...p,wall};
}
