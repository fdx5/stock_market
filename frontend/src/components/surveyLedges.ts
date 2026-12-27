import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

/** Thin drip edges inferred from storey spacing. Slice only actual window
 * wall triangles, so a courtyard, opening or podium setback stays empty.
 * No changes to the measured vertices, roof, footprint or collision mesh. */
export function surveyLedges(walls:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance){
  if(!walls||p.floors<4||p.storey<2||p.finish>3||p.style!=='apt')return null;
  const pos=walls.getAttribute('position'),norm=walls.getAttribute('normal');
  if(!pos||!norm||walls.index)return null;
  // Survey walls are triangulated. Neighbouring triangles on one plane
  // usually split each strip at a diagonal, often hundreds of times per
  // tower. Join overlapping or touching runs before emitting any vertices.
  type Span={nx:number;ny:number;z:number;lo:number;hi:number;x0:number;y0:number;x1:number;y1:number};
  const levels=new Map<string,Span[]>();
  let count=0;
  const xyz:number[]=[],uv:number[]=[];
  const a=new THREE.Vector3(),b=new THREE.Vector3(),left=new THREE.Vector3(),right=new THREE.Vector3();
  const emit=(v:THREE.Vector3,nx:number,ny:number,d:number,z:number)=>{
    xyz.push(v.x+nx*d,v.y+ny*d,z);
    uv.push(-ny*v.x+nx*v.y,z-ground);
  };
  for(let i=0;i<pos.count;i+=3){
    if(Math.abs(norm.getZ(i))>.01)continue;
    const nx=norm.getX(i),ny=norm.getY(i);
    const z0=pos.getZ(i),z1=pos.getZ(i+1),z2=pos.getZ(i+2);
    const bottom=Math.min(z0,z1,z2),top=Math.max(z0,z1,z2);
    const first=Math.max(1,Math.ceil((bottom-ground)/p.storey));
    const last=Math.min(p.floors-1,Math.floor((top-ground)/p.storey));
    for(let j=first;j<=last;j++){
      const z=ground+j*p.storey;
      let hits=0;
      for(let k=0;k<3;k++){
        a.fromBufferAttribute(pos,i+k);b.fromBufferAttribute(pos,i+(k+1)%3);
        if((a.z>z)===(b.z>z))continue;
        (hits++?right:left).lerpVectors(a,b,(z-a.z)/(b.z-a.z));
      }
      if(hits!==2||left.distanceToSquared(right)<.0001)continue;
      if((right.y-left.y)*nx-(right.x-left.x)*ny<0){a.copy(left);left.copy(right);right.copy(a);}
      if(++count>1920)return null;
      const key=j+','+Math.round(nx*1e5)+','+Math.round(ny*1e5)+','+Math.round((nx*left.x+ny*left.y)*1000);
      let spans=levels.get(key);
      if(!spans)levels.set(key,spans=[]);
      spans.push({nx,ny,z,lo:-ny*left.x+nx*left.y,hi:-ny*right.x+nx*right.y,
        x0:left.x,y0:left.y,x1:right.x,y1:right.y});
    }
  }
  for(const spans of levels.values()){
    spans.sort((a,b)=>a.lo-b.lo);
    for(let i=0;i<spans.length;i++){
      const run=spans[i];
      const {nx,ny,z}=run;
      while(i+1<spans.length&&spans[i+1].lo<=run.hi+.0005){
        const next=spans[++i];
        if(next.hi>run.hi){run.hi=next.hi;run.x1=next.x1;run.y1=next.y1;}
      }
      left.set(run.x0,run.y0,z);right.set(run.x1,run.y1,z);
      // Two chamfered faces. The upper face sheds water and the underside
      // receives its own grazing shadow, using the existing wall material.
      for(const sign of [-1,1]){
        const l=sign>0?left:right,r=sign>0?right:left,h=z+sign*.055;
        emit(l,nx,ny,.13,z);emit(r,nx,ny,.13,z);emit(r,nx,ny,0,h);
        emit(l,nx,ny,.13,z);emit(r,nx,ny,0,h);emit(l,nx,ny,0,h);
      }
      // Bound extra worker output on highly tessellated towers. Never
      // return a partial facade when the limit is reached.
      if(xyz.length>36*320)return null;
    }
  }
  if(!xyz.length)return null;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();return g;
}
