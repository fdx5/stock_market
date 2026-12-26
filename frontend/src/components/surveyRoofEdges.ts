import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

/** Find the boundary of each horizontal surveyed roof, including cut-outs.
 * Add caps only on opposing pitched faces of small houses. The trim is
 * inferred; neither measured vertices nor collision elevations are edited. */
export function surveyRoofEdges(roof:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance,
  sides?:readonly (THREE.BufferGeometry|null)[]){
  const pos=roof?.getAttribute('position');
  if(!pos||!roof||roof.index||pos.count>4608||pos.count%3)return null;
  type Edge={a:number;b:number;count:number;grade:number;opposite?:number};
  const small=p.floors<=5;
  const edges=new Map<string,Edge>();
  const id=(i:number)=>Math.round(pos.getX(i)*100)+'/'+Math.round(pos.getY(i)*100)+'/'+Math.round(pos.getZ(i)*100);
  for(let i=0;i<pos.count;i+=3){
    const z=pos.getZ(i);
    const flat=Math.max(Math.abs(pos.getZ(i+1)-z),Math.abs(pos.getZ(i+2)-z))<=.035;
    if(z-ground<2||(!flat&&!small))continue;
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
      const a=corners[j],b=corners[k],c=corners[(j+2)%3];
      let grade=0;
      if(!flat){
        // A level edge between descending planes is a ridge. A valley
        // or a triangulation seam must not receive a ridge cap.
        if(Math.abs(pos.getZ(a)-pos.getZ(b))>.05)continue;
        const len=Math.hypot(pos.getX(b)-pos.getX(a),pos.getY(b)-pos.getY(a));
        grade=(pos.getZ(c)-(pos.getZ(a)+pos.getZ(b))*.5)*len/Math.abs(area);
      }
      if(hit){
        hit.count++;
        if(hit.grade<-.12&&grade<-.12&&id(hit.a)===keys[k])hit.opposite=grade;
      }else edges.set(key,{a,b,count:1,grade});
    }
  }
  // A pitched adjoining face, T-junction or centimetre survey error can
  // leave an unmatched diagonal. Require a real wall below a candidate
  // edge. The wall may be subdivided differently from the roof.
  const supports:number[]=[];
  if(!edges.size)return null;
  if(sides)for(const side of sides){
    const v=side?.getAttribute('position');
    if(!v)continue;
    for(let i=0;i+2<v.count;i+=3){
      for(let j=0;j<3;j++){
        const a=i+j,b=i+(j+1)%3;
        const z=v.getZ(a);
        if(Math.abs(v.getZ(b)-z)>.06||v.getZ(i+(j+2)%3)>=z-.02)continue;
        supports.push(v.getX(a),v.getY(a),v.getX(b),v.getY(b),z);
      }
    }
  }
  function supported(a:number,b:number,dx:number,dy:number,len:number){
    const x=pos!.getX(a),y=pos!.getY(a),z=(pos!.getZ(a)+pos!.getZ(b))*.5;
    for(let i=0;i<supports.length;i+=5){
      if(Math.abs(supports[i+4]-z)>.09)continue;
      const ax=supports[i]-x,ay=supports[i+1]-y,bx=supports[i+2]-x,by=supports[i+3]-y;
      if(Math.abs(dx*ay-dy*ax)>.06*len||Math.abs(dx*by-dy*bx)>.06*len)continue;
      const l=ax*dx+ay*dy,r=bx*dx+by*dy;
      if(Math.min(l,r)<=len*len*.5&&Math.max(l,r)>=len*len*.5)return true;
    }
    return false;
  }
  const xyz:number[]=[],uv:number[]=[],col:number[]=[],facade:number[]=[];
  const tint=p.finish===1?[.30,.24,.195]:p.variant%3===0?[.245,.273,.292]:[.38,.395,.397];
  for(const {a,b,count,grade,opposite} of edges.values()){
    const ridge=count===2&&grade<-.12&&opposite!==undefined&&opposite<-.12;
    const eave=count===1&&grade>.12;
    if(!ridge&&(count!==1||(!eave&&grade!==0)))continue;
    const dx=pos.getX(b)-pos.getX(a),dy=pos.getY(b)-pos.getY(a),len=Math.hypot(dx,dy);
    if(len<.48||(!ridge&&sides&&!supported(a,b,dx,dy,len)))continue;
    // 18 cm inward sill, with a folded lip dropping 9 cm down the
    // fascia. Break the specular edge at the bend, keep both windings.
    const nx=dy/len,ny=-dx/len;
    function emit(i:number,d:number,h:number,shade:number){
      xyz.push(pos!.getX(i)+nx*d,pos!.getY(i)+ny*d,pos!.getZ(i)+h);
      uv.push(i===a?0:len,h);
      col.push(tint[0]*shade,tint[1]*shade,tint[2]*shade);
      facade.push(ridge?65:64,p.variant,1,1);
    }
    // Seat both sides of the cap on their measured pitch. The outer
    // eave uses a dark gutter lip in the same shared geometry.
    const fold:[number,number,number][]=ridge
      ? [[.108,.108*opposite!-.006,.54],[.052,.065,.82],[-.052,.065,1.04],[-.108,.108*grade-.006,.68]]
      : eave ? [[0,-.13,.36],[.105,-.095,.44],[.13,.015,.66],[0,.018,.48]]
      : [[.023,-.092,.42],[.023,.028,.92],[-.18,.019,1.24]];
    for(let k=0;k<fold.length-1;k++){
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
