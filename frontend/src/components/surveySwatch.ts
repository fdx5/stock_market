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
export function withWallSwatch(p:BuildingAppearance,swatch?:SurveySwatch):BuildingAppearance{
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
