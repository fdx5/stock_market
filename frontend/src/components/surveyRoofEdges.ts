import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

/** Find the boundary of each horizontal surveyed roof, including cut-outs.
 * Internal edges shared by triangles are never seams. The folded coping is
 * inferred; neither measured vertices nor collision elevations are edited. */
export function surveyRoofEdges(roof:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance){
  const pos=roof?.getAttribute('position');
  if(!pos||!roof||roof.index||pos.count>4608||pos.count%3)return null;
  type Edge={a:number;b:number;count:number};
  const edges=new Map<string,Edge>();
  const id=(i:number)=>[pos.getX(i),pos.getY(i),pos.getZ(i)].map(n=>Math.round(n*100)).join('/');
  for(let i=0;i<pos.count;i+=3){
    const z=pos.getZ(i);
    if(z-ground<2||Math.max(Math.abs(pos.getZ(i+1)-z),Math.abs(pos.getZ(i+2)-z))>.035)continue;
    const area=(pos.getX(i+1)-pos.getX(i))*(pos.getY(i+2)-pos.getY(i))
              -(pos.getX(i+2)-pos.getX(i))*(pos.getY(i+1)-pos.getY(i));
    if(Math.abs(area)<.001)continue;
    // Orient each boundary with the horizontal slab on the left.
    const corners=area>0?[i,i+1,i+2]:[i,i+2,i+1];
    const keys=corners.map(id);
    for(let j=0;j<3;j++){
      const k=(j+1)%3;
      const key=keys[j]<keys[k]?keys[j]+':'+keys[k]:keys[k]+':'+keys[j];
      const hit=edges.get(key);
      if(hit)hit.count++;
      else edges.set(key,{a:corners[j],b:corners[k],count:1});
    }
  }
  const xyz:number[]=[],uv:number[]=[],col:number[]=[],facade:number[]=[];
  const tint=p.finish===1?[.30,.24,.195]:p.variant%3===0?[.245,.273,.292]:[.38,.395,.397];
  for(const {a,b,count} of edges.values()){
    if(count!==1)continue;
    const dx=pos.getX(b)-pos.getX(a),dy=pos.getY(b)-pos.getY(a),len=Math.hypot(dx,dy);
    if(len<.48)continue;
    // 18 cm inward sill, with a folded lip dropping 9 cm down the
    // fascia. Break the specular edge at the bend, keep both windings.
    const nx=dy/len,ny=-dx/len;
    function emit(i:number,d:number,h:number,shade:number){
      xyz.push(pos!.getX(i)+nx*d,pos!.getY(i)+ny*d,pos!.getZ(i)+h);
      uv.push(i===a?0:len,h);
      col.push(tint[0]*shade,tint[1]*shade,tint[2]*shade);
      facade.push(64,p.variant,1,1);
    }
    const fold:[number,number,number][]=[[.023,-.092,.42],[.023,.028,.92],[-.18,.019,1.24]];
    for(let k=0;k<2;k++){
      const lo=fold[k],hi=fold[k+1];
      emit(a,...lo);emit(b,...lo);emit(b,...hi);
      emit(a,...lo);emit(b,...hi);emit(a,...hi);
    }
    // Skip the trim as a unit on complex roofs. The source is still used.
    if(xyz.length>36*96)return null;
  }
  if(!xyz.length)return null;
  const g=new THREE.BufferGeometry();
  for(const [key,values,n]of [['position',xyz,3],['uv',uv,2],['color',col,3],['facade',facade,4]] as const)
    g.setAttribute(key,new THREE.Float32BufferAttribute(values,n));
  g.computeVertexNormals();return g;
}
