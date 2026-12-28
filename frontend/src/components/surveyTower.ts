import type {BuildingAppearance} from './buildingAppearance';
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

/**
 * Some photo shells ship normals in a different basis from their vertices.
 * Accumulate area vectors from the actual indexed local faces. Keep authored
 * smoothing when it agrees within 15 degrees, including curved cladding.
 * Reuse the outgoing buffer. Never touch the worker cache or weld a UV seam.
 */
export function orientTowerNormals(p:Float32Array,ix:Uint32Array,src:ArrayLike<number>,out:Float32Array){
  out.fill(0);
  for(let i=0;i+2<ix.length;i+=3){
    const a=ix[i]*3,b=ix[i+1]*3,c=ix[i+2]*3;
    const ax=p[b]-p[a],ay=p[b+1]-p[a+1],az=p[b+2]-p[a+2];
    const bx=p[c]-p[a],by=p[c+1]-p[a+1],bz=p[c+2]-p[a+2];
    const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx;
    for(let j=i;j<i+3;j++){
      const k=ix[j]*3;
      out[k]+=x;out[k+1]+=y;out[k+2]+=z;
    }
  }
  for(let i=0;i<out.length;i+=3){
    const x=out[i],y=out[i+1],z=out[i+2],length=Math.sqrt(x*x+y*y+z*z);
    const u=src[i],v=src[i+1],w=src[i+2],l=Math.sqrt(u*u+v*v+w*w);
    if(l>1e-7&&(length<1e-7||u*x+v*y+w*z>=length*l*.9659258)){
      out[i]=u/l;out[i+1]=v/l;out[i+2]=w/l;
    }else if(length>1e-7){
      out[i]=x/length;out[i+1]=y/length;out[i+2]=z/length;
    }else out[i+2]=1;
  }
}

/** Keep the surveyed photo model intact. Copy cached arrays before sending
 * them across the worker boundary. No procedural UVs or rescaled storeys. */
export function towerShell(ph:PhotoBuilding,x:number,y:number,z:number,error:number,slot:number):SurveyPart|null{
  const geo=ph.geometry,{position:p,normal:n,uv}=geo.attributes;
  if(!ph.singleAtlas||!ph.src.img||!p||!n||!uv||!geo.index||uv.count!==p.count||n.count!==p.count||!p.count)return null;
  const position=new Float32Array(p.array),normal=new Float32Array(n.array);
  const index=new Uint32Array(geo.index.array),mapped=new Float32Array(uv.array);
  if(!index.length||index.length%3||index.some(i=>i>=p.count)||!mapped.every(Number.isFinite)||!normal.every(Number.isFinite))return null;
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(let i=0;i<position.length;i+=3){
    const a=position[i]+=x,b=position[i+1]+=y,c=position[i+2]+=z;
    x0=Math.min(x0,a);x1=Math.max(x1,a);y0=Math.min(y0,b);y1=Math.max(y1,b);z0=Math.min(z0,c);z1=Math.max(z1,c);
  }
  orientTowerNormals(position,index,n.array,normal);
  const r=.5*Math.hypot(x1-x0,y1-y0,z1-z0);
  if(!Number.isFinite(r)||r<=0)return null;
  return {material:-2-slot,models:[{key:ph.key,start:0,count:index.length,error}],position,normal,uv:mapped,
    index,color:new Float32Array(position.length).fill(1),paintSpans:new Uint32Array(),
    box:[x0,y0,z0,x1,y1,z1],sphere:[(x0+x1)/2,(y0+y1)/2,(z0+z1)/2,r]};
}

/** Area-weighted axes of the main elevations, including chamfered corners.
 * Fit the eighth circular moment of wall tangents. Parallel, perpendicular
 * and 45-degree faces contribute to the same axis. A round tower has no
 * dominant axis, so it retains its measured tangents. Never rotate the
 * mesh or the normals used for the lighting. */
export function towerPanelAxis(part:Pick<SurveyPart,'position'|'index'>){
  const p=part.position,ix=part.index;
  let u=0,v=0,area=0;
  for(let i=0;i+2<ix.length;i+=3){
    const a=ix[i]*3,b=ix[i+1]*3,c=ix[i+2]*3;
    const ax=p[b]-p[a],ay=p[b+1]-p[a+1],az=p[b+2]-p[a+2];
    const bx=p[c]-p[a],by=p[c+1]-p[a+1],bz=p[c+2]-p[a+2];
    // East/south components of (-N.z,N.x) in the renderer.
    let x=az*bx-ax*bz,y=ay*bz-az*by;
    const weight=Math.sqrt(x*x+y*y);
    if(weight<2||Math.abs(ax*by-ay*bx)>.32*weight)continue;
    x/=weight;y/=weight;
    for(let k=0;k<3;k++){
      const next=x*x-y*y;y=2*x*y;x=next;
    }
    u+=weight*x;v+=weight*y;area+=weight;
  }
  if(!area||u*u+v*v<.64*area*area)return [0,0];
  const angle=Math.atan2(v,u)/8;
  return [Math.cos(angle),Math.sin(angle)];
}

/** Two different records can share a podium. Use the shell height to
 * distinguish Parnas Tower (38 levels) from the hotel's registered 33.
 * The register does not describe individual mullions: spacings inferred. */
export function towerGlazing(part:SurveyPart,registered:number,apartment:boolean,parnas:boolean,preview:boolean,
  appearance?:BuildingAppearance,swatch?:readonly number[]){
  const [x0,y0,z0,x1,y1,z1]=part.box,h=z1-z0;
  const office=parnas&&h>=170&&h<=203;
  const hotel=parnas&&h>=102&&h<128;
  const floors=office?38:hotel?33:registered;
  // Tall office podiums and mechanical floors may raise the mean pitch.
  // Do not stretch a window grid onto short annexes or rooftop equipment.
  const compatible=Number.isInteger(floors)&&floors>=18&&h/floors>=2.36&&h/floors<(appearance?.style==='office'?6:5.6);
  // Derive one diffuse reflectance for the whole model. A validated wall
  // swatch contributes chromaticity only, never the exposure of the capture.
  const finish=office?4:hotel?2:appearance?.finish??(apartment?0:4);
  const base=appearance?.wall??(apartment?[.57,.55,.51]:[.29,.34,.39]);
  const wall=base.slice();
  if(!appearance?.wallKnown&&swatch?.length===3){
    const mean=(swatch[0]+swatch[1]+swatch[2])/3;
    if(mean>50)for(let i=0;i<3;i++)wall[i]*=1+Math.max(-.17,Math.min(.17,(swatch[i]-mean)/mean));
  }
  const family=office?3:hotel?2:apartment?1:0;
  const width=office?1.48:hotel?1.82:apartment?3.18:1.55;
  // Uniforms use east, up, south. A roof house or an incompatible
  // annex gets the native photo alone, even if its parent is a tower.
  // The register identity survives tile reloads and different launch points.
  const axis=part.position&&part.index?towerPanelAxis(part):[0,0];
  const seed=appearance?.lightSeed??.5;
  const frame=[...axis,seed,appearance?.variant??0];
  return {frame,finish:[...wall,finish],origin:[(x0+x1)*.5,z0,-(y0+y1)*.5,h],layout:[width,compatible?floors:0,family,preview?1:0]};
}
