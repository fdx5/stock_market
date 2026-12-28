import type {PhotoBuilding} from './vworld3d';
import type {SurveyPart} from './droneSurveyWorker';

/** Point tests avoid painting neighbouring properties in the same block.
 * The tower and hotel are separate anchors, including when the register
 * contains a single podium shared by both. */
export function parnasFootprint(ring:number[][],lat:number,lon:number){
  if(!ring.length||Math.abs(lat-37.509)>.2||Math.abs(lon-127.061)>.25)return false;
  const kx=111320*Math.cos(lat*Math.PI/180);
  for(const [la,lo] of [[37.50913,127.06069],[37.50949,127.06127]]){
    const x=(lo-lon)*kx,y=(la-lat)*110540;
    let inside=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i],b=ring[j];
      if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    }
    if(inside)return true;
  }
  return false;
}

/** Keep the surveyed photo model intact. Copy cached arrays before sending
 * them across the worker boundary. No procedural UVs or rescaled storeys. */
export function towerShell(ph:PhotoBuilding,x:number,y:number,z:number,error:number,slot:number):SurveyPart|null{
  const geo=ph.geometry,{position:p,normal:n,uv}=geo.attributes;
  if(!ph.singleAtlas||!ph.src.img||!p||!n||!uv||!geo.index||uv.count!==p.count||n.count!==p.count||!p.count)return null;
  const position=new Float32Array(p.array),normal=new Float32Array(n.array);
  const index=new Uint32Array(geo.index.array),mapped=new Float32Array(uv.array);
  if(!index.length||index.some(i=>i>=p.count)||!mapped.every(Number.isFinite)||!normal.every(Number.isFinite))return null;
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(let i=0;i<position.length;i+=3){
    const a=position[i]+=x,b=position[i+1]+=y,c=position[i+2]+=z;
    x0=Math.min(x0,a);x1=Math.max(x1,a);y0=Math.min(y0,b);y1=Math.max(y1,b);z0=Math.min(z0,c);z1=Math.max(z1,c);
  }
  const r=.5*Math.hypot(x1-x0,y1-y0,z1-z0);
  if(!Number.isFinite(r)||r<=0)return null;
  return {material:-2-slot,models:[{key:ph.key,start:0,count:index.length,error}],position,normal,uv:mapped,
    index,color:new Float32Array(position.length).fill(1),paintSpans:new Uint32Array(),
    box:[x0,y0,z0,x1,y1,z1],sphere:[(x0+x1)/2,(y0+y1)/2,(z0+z1)/2,r]};
}
