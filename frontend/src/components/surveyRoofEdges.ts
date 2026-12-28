import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

/** Find the boundary of each horizontal surveyed roof, including cut-outs.
 * Add caps only on opposing pitched faces of small houses. The trim is
 * inferred; neither measured vertices nor collision elevations are edited. */
export function surveyRoofEdges(roof:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance,
  sides?:readonly (THREE.BufferGeometry|null)[],view:readonly number[]=[0,0,140]){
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
  let frontage:{a:number;tx:number;ty:number;len:number;eave:boolean}|undefined;
  // The drip edge and the inner return meet on a shared mitre. Only
  // join paired, supported ends on the same plane. Never bridge gaps,
  // T-junctions or a change of pitch in the survey.
  type End={start:boolean;nx:number;ny:number;len:number;index:number};
  const joins=new Map<string,End[]>();
  const accepted:{a:number;b:number;len:number;nx:number;ny:number;ridge:boolean;eave:boolean;
    grade:number;opposite?:number;start?:End;end?:End}[]=[];
  function register(index:number,start:boolean,nx:number,ny:number,len:number){
    const end={index,start,nx,ny,len},key=id(index),pair=joins.get(key);
    if(pair)pair.push(end);else joins.set(key,[end]);
    return end;
  }
  for(const {a,b,count,grade,opposite} of edges.values()){
    const ridge=count===2&&grade<-.12&&opposite!==undefined&&opposite<-.12;
    const eave=count===1&&grade>.12;
    if(!ridge&&(count!==1||(!eave&&grade!==0)))continue;
    const dx=pos.getX(b)-pos.getX(a),dy=pos.getY(b)-pos.getY(a),len=Math.hypot(dx,dy);
    if(len<.48||(!ridge&&sides&&!supported(a,b,dx,dy,len)))continue;
    // 18 cm inward sill, with a folded lip dropping 9 cm down the
    // fascia. Break the specular edge at the bend, keep both windings.
    const nx=dy/len,ny=-dx/len;
    if(!ridge && sides && small && p.style==='villa' && p.finish<4 && len>(frontage?.len??3.6)) {
      frontage={a,tx:dx/len,ty:dy/len,len,eave};
    }
    const flat=!ridge&&!eave;
    accepted.push({a,b,nx,ny,len,ridge,eave,grade,opposite,
      start:flat?register(a,true,nx,ny,len):undefined,
      end:flat?register(b,false,nx,ny,len):undefined});
    if(accepted.length>96)return null;
  }
  for(const ends of joins.values()){
    if(ends.length!==2)continue;
    const [a,b]=ends;
    if(a.start===b.start)continue;
    const cos=a.nx*b.nx+a.ny*b.ny;
    if(cos<-.76)continue;
    const x=(a.nx+b.nx)/(1+cos),y=(a.ny+b.ny)/(1+cos);
    // Keep each corner on its half of a short run, even on acute turns.
    if(.18*Math.abs(a.nx*y-a.ny*x)+.01>.48*Math.min(a.len,b.len))continue;
    a.nx=b.nx=x;a.ny=b.ny=y;
    b.index=a.index;
  }
  for(const {a,b,nx,ny,len,ridge,eave,grade,opposite,start,end} of accepted){
    function emit(i:number,d:number,h:number,shade:number){
      const joint=i===a?start:end,anchor=joint?.index??i;
      const x=joint?.nx??nx,y=joint?.ny??ny;
      xyz.push(pos!.getX(anchor)+x*d,pos!.getY(anchor)+y*d,pos!.getZ(anchor)+h);
      // Keep the standing joints square to the wall after mitring.
      uv.push((i===a?0:len)+d*(nx*y-ny*x),h);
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
  if(frontage && sides && xyz.length<36*92) {
    addDownpipe(frontage,pos,sides,p,ground,xyz,uv,col,facade);
  }
  if(sides)roofPlant(pos,edges.values(),ground,p,xyz,uv,col,facade,view);
  if(!xyz.length)return null;
  const g=new THREE.BufferGeometry();
  for(const [key,values,n]of [['position',xyz,3],['uv',uv,2],['color',col,3],['facade',facade,4]] as const)
    g.setAttribute(key,new THREE.Float32BufferAttribute(values,n));
  g.computeVertexNormals();return g;
}


/** One inferred downpipe per simple, low residential roof at most. Check a
 * vertical section of the original survey, including openings and setbacks,
 * before connecting the folded lip to the base. Remain in the trim batch. */
function addDownpipe(edge:{a:number;tx:number;ty:number;len:number;eave:boolean},
  roof:THREE.BufferAttribute|THREE.InterleavedBufferAttribute,sides:readonly (THREE.BufferGeometry|null)[],
  p:BuildingAppearance,ground:number,xyz:number[],uv:number[],col:number[],facade:number[]) {
  const {a,tx,ty,len,eave}=edge,nx=ty,ny=-tx;
  const top=roof.getZ(a)-(eave?.081:.045),bottom=ground+.21;
  if(top-bottom<2 || top-bottom>19 || !(p.bay>0))return;
  const x=roof.getX(a),y=roof.getY(a);
  // Seek a continuous strip of masonry near a corner. Wall U is still
  // in metres before applyBuildingAppearance normalises it by bay width.
  const margin=.24+.035*(p.variant%4);
  const stations=p.variant%2?[margin,len-margin]:[len-margin,margin];
  for(const along of stations) {
    const bx=x+tx*along,by=y+ty*along;
    const intervals:[number,number][]=[];
    let obstructed=false;
    for(let face=0;face<sides.length;face++) {
      const side=sides[face],v=side?.getAttribute('position'),u=side?.getAttribute('uv');
      if(!side || !v)continue;
      if(side.index || v.count>2048)return;
      for(let i=0;i+2<v.count;i+=3) {
        const dist=(j:number)=>(v.getX(j)-bx)*nx+(v.getY(j)-by)*ny;
        if(Math.abs(dist(i))>.04||Math.abs(dist(i+1))>.04||Math.abs(dist(i+2))>.04)continue;
        let low=Infinity,high=-Infinity;
        for(let k=0;k<3;k++){
          const j=i+k,l=i+(k+1)%3;
          const da=(v.getX(j)-bx)*tx+(v.getY(j)-by)*ty;
          const db=(v.getX(l)-bx)*tx+(v.getY(l)-by)*ty;
          if((da>0)===(db>0))continue;
          const t=da/(da-db);
          const z=v.getZ(j)+(v.getZ(l)-v.getZ(j))*t;
          low=Math.min(low,z);high=Math.max(high,z);
          if(face===0) {
            if(!u)return;
            const col=(u.getX(j)+(u.getX(l)-u.getX(j))*t)/p.bay;
            if(Math.abs(col-Math.round(col))>.105)obstructed=true;
          }
        }
        if(high>low)intervals.push([low,high]);
      }
    }
    if(obstructed)continue;
    intervals.sort((a,b)=>a[0]-b[0]);
    let covered=bottom;
    for(const [lo,hi] of intervals) {
      if(lo>covered+.04)break;
      covered=Math.max(covered,hi);
    }
    if(covered<top-.04)continue;
    const shade=p.variant%3===0?[.125,.118,.105]:[.32,.305,.281];
    const emit=(i:number,z:number,out:number,r:number)=>{
      const angle=i*Math.PI/3;
      const u=Math.cos(angle)*r,v=out+Math.sin(angle)*r;
      xyz.push(bx+tx*u+nx*v,by+ty*u+ny*v,z);
      uv.push(i/6,z-bottom);
      col.push(shade[0],shade[1],shade[2]);
      facade.push(66,p.variant,1,1);
    };
    // Recessed spigot at the fascia and a short outward shoe at grade.
    // The shoe tip stays within 18 cm of the wall.
    const rings=[[bottom,.125,.052],[bottom+.14,.069,.052],[top-.09,.069,.052],[top,eave?.067:.038,.063]];
    for(let row=0;row<3;row++){
      const [lo,d0,r0]=rings[row],[hi,d1,r1]=rings[row+1];
      for(let i=0;i<6;i++){
        emit(i,lo,d0,r0);emit(i,hi,d1,r1);emit(i+1,hi,d1,r1);
        emit(i,lo,d0,r0);emit(i+1,hi,d1,r1);emit(i+1,lo,d0,r0);
      }
    }
    return;
  }
}

// Keep the service bank in the measured trim batch. A flat roof supports
// it only when its whole perimeter clears the bank and the centre is over
// solid slab. A second surface above the slab excludes penthouses and steps.
function roofPlant(pos:THREE.BufferAttribute|THREE.InterleavedBufferAttribute,
    edges:Iterable<{a:number;b:number;count:number;grade:number}>,
    ground:number,p:BuildingAppearance,xyz:number[],uv:number[],col:number[],facade:number[],view:readonly number[]){
  if(!(p.floors>=4)||pos.count>1536||p.style==='villa'&&p.floors<5)return;
  const slabs=new Map<number,number>();
  const zKey=(k:number)=>Math.round(pos.getZ(k)*20);
  for(let i=0;i<pos.count;i+=3){
    const z=zKey(i);
    if(z/20-ground<8||z!==zKey(i+1)||z!==zKey(i+2))continue;
    const area=Math.abs((pos.getX(i+1)-pos.getX(i))*(pos.getY(i+2)-pos.getY(i))
      -(pos.getY(i+1)-pos.getY(i))*(pos.getX(i+2)-pos.getX(i)))*.5;
    slabs.set(z,(slabs.get(z)??0)+area);
  }
  const deck=[...slabs].sort((a,b)=>b[1]-a[1])[0];
  if(!deck||deck[1]<138)return;
  const [z,area]=deck;
  const outer=[...edges].filter(e=>e.count===1&&e.grade===0&&zKey(e.a)===z&&zKey(e.b)===z)
    .map(({a,b})=>{
      const x=pos.getX(a),y=pos.getY(a),dx=pos.getX(b)-x,dy=pos.getY(b)-y,len=Math.hypot(dx,dy);
      return {x,y,dx,dy,len};
    }).sort((a,b)=>b.len-a.len);
  if(!outer.length||outer.length>100)return;
  const count=Math.min(p.style==='office'?6:4,Math.max(2,Math.floor(Math.sqrt(area)*.19)));
  const rows=area>580&&p.variant%3!==0?2:1;
  const length=1.6*count;
  const hw=length*.5+.55,hd=rows===1?1.52:2.37;
  for(const e of outer.slice(0,7)){
    if(e.len<2*hw)break;
    const tx=e.dx/e.len,ty=e.dy/e.len;
    for(const mid of [.5,.28,.72]){
      const x=e.x+mid*e.dx-ty*(hd+1.1),y=e.y+mid*e.dy+tx*(hd+1.1);
      const u=(px:number,py:number)=>(px-x)*tx+(py-y)*ty;
      const v=(px:number,py:number)=>(py-y)*tx-(px-x)*ty;
      // Reject boundary crossings on all four sides, including a courtyard
      // wholly inside the rectangle. Edges are oriented with slab on left.
      if(outer.some(o=>{
        const a=u(o.x,o.y),b=v(o.x,o.y),c=u(o.x+o.dx,o.y+o.dy),d=v(o.x+o.dx,o.y+o.dy);
        if(Math.min(a,c)>hw||Math.max(a,c)<-hw||Math.min(b,d)>hd||Math.max(b,d)<-hd)return false;
        return Math.abs(a*d-b*c)<=hw*Math.abs(d-b)+hd*Math.abs(c-a);
      }))continue;
      let solid=false,blocked=false;
      for(let i=0;i<pos.count;i+=3){
        const maxZ=Math.max(zKey(i),zKey(i+1),zKey(i+2));
        if(maxZ<z)continue;
        const a=u(pos.getX(i),pos.getY(i)),b=v(pos.getX(i),pos.getY(i));
        const c=u(pos.getX(i+1),pos.getY(i+1)),d=v(pos.getX(i+1),pos.getY(i+1));
        const f=u(pos.getX(i+2),pos.getY(i+2)),g=v(pos.getX(i+2),pos.getY(i+2));
        if(maxZ>z){
          if(Math.min(a,c,f)<hw&&Math.max(a,c,f)>-hw&&Math.min(b,d,g)<hd&&Math.max(b,d,g)>-hd){blocked=true;break;}
        }else if(zKey(i)===z&&zKey(i+1)===z&&zKey(i+2)===z){
          const ab=a*d-b*c,bc=c*g-d*f,ca=f*b-g*a;
          if(Math.abs(ab+bc+ca)>.001&&(Math.min(ab,bc,ca)>=0||Math.max(ab,bc,ca)<=0))solid=true;
        }
      }
      if(!solid||blocked)continue;
      const detailed=Math.hypot(x-view[0],y-view[1])<=Math.min(140,view[2]);
      // Pressed fan shroud on the existing condenser lid. The lid
      // remains the bottom of the recess. Adjacent faces share every
      // ring position, with no coplanar disc and no extra draw call.
      function shroud(cx:number,cy:number,base:number){
        const steps=16;
        const ring=(k:number,r:number,dz:number,brightness:number)=>{
          const phi=(k%steps)*(2*Math.PI/steps);
          const a=cx+Math.cos(phi)*r,b=cy+Math.sin(phi)*r;
          xyz.push(x+tx*a-ty*b,y+ty*a+tx*b,z/20+base+dz);
          uv.push(k/steps,dz);
          col.push(brightness,brightness*1.02,brightness*1.04);
          facade.push(79,p.variant,r,.073);
        };
        const section=[[.408,-.005,.21],[.394,.068,.43],[.364,.073,.61],[.354,-.005,.056]];
        for(let k=0;k<steps;k++)for(let s=0;s<3;s++){
          for(const index of [0,1,3,0,3,2]){
            const row=section[s+(index>>1)];
            ring(k+(index&1),row[0],row[1],row[2]);
          }
        }
      }
      const box=(cx:number,cy:number,w:number,d:number,bottom:number,h:number,code:number,tone:number)=>{
        const points=[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]];
        const vertex=(k:number,high:boolean,s:number,t:number,sx:number,sy:number)=>{
          const a=cx+points[k][0],b=cy+points[k][1];
          xyz.push(x+tx*a-ty*b,y+ty*a+tx*b,z/20+bottom+(high?h:0));
          uv.push(s,t);facade.push(code,p.variant,sx,sy);
          const shade=high?tone:tone*.48;
          col.push(shade,shade*1.018,shade*1.04);
        };
        for(let k=0;k<4;k++){
          const l=k%2?d:w;
          for(const j of [0,1,2,0,2,3]){
            const right=j===1||j===2;
            vertex(right?(k+1)%4:k,j>1,right?l/2:-l/2,j>1?h:0,l,h);
          }
        }
        for(const j of [0,1,2,0,2,3])vertex(j,true,points[j][0],points[j][1],w,d);
      };
      box(0,0,length,2*hd-.9,-.04,.22,64,.235);
      box(0,0,length-.16,.38,.18,.35,64,.4);
      for(let row=0;row<rows;row++){
        const y0=rows===1?-.46:row?1.03:-1.03;
        for(let k=0;k<count;k++){
          const cx=(k-(count-1)*.5)*1.6,h=1.12+(p.variant%3)*.17;
          box(cx,y0,1.32,.93,.18,h,72,.73);
          if(detailed)shroud(cx-.148,y0,.18+h);
        }
      }
      if(rows===1)box(0,.68,length-.36,.47,.18,.51,64,.425);
      return;
    }
  }
}
