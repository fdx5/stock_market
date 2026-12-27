import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

type Run={shift:number;nx:number;ny:number;plane:number;axis:number;lo:number;hi:number};
type RGB=[number,number,number];

/** Slice the measured window surfaces in their own metre coordinates. A
 * return, courtyard or a missing floor interrupts the extrusion. The original
 * survey remains untouched. All trim shares the existing opaque batch. */
export function surveyOfficeTrim(walls:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance){
  const apartments=p.style==='apt' && p.finish===0 && p.floors>=7;
  const curtain=p.style==='office' && p.finish===4 && p.floors>=5;
  if(!walls||walls.index||(!apartments&&!curtain)||p.layout||!(p.bay>1&&p.storey>=2.4))return null;
  const pos=walls.getAttribute('position'),normal=walls.getAttribute('normal');
  if(!pos||!normal||pos.count>6000)return null;
  const original=walls.getAttribute('uv');
  // Match the shader's packed building seed at Float32 precision. A raised
  // pier frames the utility bay, never the centre of a glazed opening.
  const packed=Math.fround(p.variant+(p.lightSeed??0)*.99);
  const colour=Math.fround(Math.fround((packed-p.variant)*8192*Math.fround(.618034))+Math.fround(p.variant*.187))%1;
  const step=apartments?(colour>.81?6:colour>.49?5:4):3+p.variant%3;
  const phase=apartments?Math.floor(step*.5):0;
  const fins=new Map<string,Run[]>(),heads=new Map<string,Run[]>();
  const canopy=Math.min(3.75,Math.max(2.78,p.storey*.79));
  let pieces=0;
  for(let i=0;i+2<pos.count;i+=3){
    if(Math.abs(normal.getZ(i))>.002)continue;
    const len=Math.hypot(normal.getX(i),normal.getY(i));
    if(!(len>.99))continue;
    const nx=normal.getX(i)/len,ny=normal.getY(i)/len;
    const plane=pos.getX(i)*nx+pos.getY(i)*ny;
    const u=[],z=[];
    for(let j=i;j<i+3;j++){
      u.push(-ny*pos.getX(j)+nx*pos.getY(j));
      z.push(pos.getZ(j)-ground);
    }
    // The survey UVs predate the tile's translation into the view frame.
    // Recover that offset so metal and glass keep the same bay origin.
    const shift=original?original.getX(i)-u[0]:0;
    for(let j=0;j<3;j++)u[j]+=shift;
    const lo=Math.min(...u),hi=Math.max(...u);
    if(hi-lo<.02)continue;
    const key=Math.round(nx*1000)+','+Math.round(ny*1000)+','+Math.round(plane*50);
    function cut(a:number[],b:number[],axis:number,map:Map<string,Run[]>){
      const hits:number[]=[];
      for(let j=0;j<3;j++){
        const k=(j+1)%3;
        if((a[j]>axis)===(a[k]>axis))continue;
        hits.push(b[j]+(axis-a[j])*(b[k]-b[j])/(a[k]-a[j]));
      }
      if(hits.length!==2)return;
      const tag=key+':'+axis;
      const list=map.get(tag)??[];
      list.push({shift,nx,ny,plane,axis,lo:Math.min(...hits),hi:Math.max(...hits)});
      map.set(tag,list);pieces++;
    }
    if(curtain && Math.min(...z)<=canopy && Math.max(...z)>canopy)cut(z,u,canopy,heads);
    // Same repeat and phase as the primary curtain-wall mullions.
    const first=Math.ceil((lo/p.bay+p.variant-phase-(apartments?1:0))/step);
    const last=Math.floor((hi/p.bay+p.variant-phase)/step);
    if(last-first>64)return null;
    for(let k=first;k<=last;k++){
      const x=(k*step-p.variant+phase)*p.bay;
      cut(u,z,x,fins);
      if(apartments)cut(u,z,x+p.bay,fins);
    }
    if(pieces>600)return null;
  }
  function runs(map:Map<string,Run[]>){
    const merged:Run[]=[];
    for(const slices of map.values()){
      slices.sort((a,b)=>a.lo-b.lo);
      let active:Run|undefined;
      for(const slice of slices){
        if(active&&slice.lo<=active.hi+.008)active.hi=Math.max(active.hi,slice.hi);
        else {active=slice;merged.push(slice);}
      }
    }
    return merged;
  }
  const xyz:number[]=[],color:number[]=[],uv:number[]=[],facade:number[]=[];
  const bronze=p.variant===2||p.variant===5;
  const graphite=p.variant===0||p.variant===7;
  const metal:RGB=apartments?
    (colour<.21?[.124,.168,.212]:colour>.74?[.39,.315,.246]:[.48,.49,.475]):bronze?[.38,.25,.147]:graphite?[.12,.146,.163]:[.47,.49,.51];
  // A local rectangular extrusion without the buried back face. u runs
  // along the facade, h points up, d is the outward normal.
  function box(r:Run,u0:number,u1:number,h0:number,h1:number,d0:number,d1:number,canopy=false){
    const emit=(index:number,tone:number,code:number)=>{
      const u=(index&1?u1:u0)-r.shift,h=index&2?h1:h0,d=index&4?d1:d0;
      xyz.push(r.nx*(r.plane+d)-r.ny*u,r.ny*(r.plane+d)+r.nx*u,ground+h);
      uv.push(u+r.shift-u0,code===68?d:h);
      color.push(metal[0]*tone,metal[1]*tone,metal[2]*tone);
      facade.push(code,p.variant,1,1);
    };
    function side(a:number,b:number,c:number,d:number,tone:number,code=67){
      for(const index of [a,b,c,a,c,d])emit(index,tone,code);
    }
    side(4,5,7,6,1);
    side(0,4,6,2,.64);
    side(5,1,3,7,.64);
    side(6,7,3,2,.82);
    side(0,1,5,4,.39,canopy?68:67);
  }
  const deep=[1,4,6].includes(p.variant);
  const half=apartments ? .085 : deep ? .103 : bronze ? .076 : .041;
  const width=apartments ? .183+.108*colour : deep ? .32 : bronze ? .21 : .135;
  const start=p.storey*(apartments?2:1);
  const pillars=runs(fins).filter(r=>r.hi-Math.max(start,r.lo)>=p.storey*(apartments?3.9:1.8));
  if(pillars.length<=(apartments?32:64))for(const r of pillars){
    box(r,r.axis-half,r.axis+half,Math.max(start,r.lo)+.042,r.hi-.042,-.013,width);
  }
  // Only a single broad, continuous ground-storey bay gets the cantilever.
  // Leave setbacks intact and keep the soffit above pedestrian head height.
  const entrance=runs(heads).filter(r=>r.hi-r.lo>=6.4).sort((a,b)=>(b.hi-b.lo)-(a.hi-a.lo))[0];
  if(entrance&&p.storey>=3.08){
    const mid=(entrance.lo+entrance.hi)*.5;
    const u=Math.round(mid/p.bay)*p.bay;
    const w=Math.min(4.4,u-entrance.lo-.25,entrance.hi-u-.25);
    if(w>2.12){
      box(entrance,u-w,u+w,canopy-.11,canopy+.11,-.02,1.75,true);
      for(const side of [-1,1]){
        const jamb=u+side*p.bay;
        box(entrance,jamb-.082,jamb+.082,.025,canopy-.11,-.02,.13);
        const pull=u+side*.105;
        box(entrance,pull-.023,pull+.023,.79,1.61,-.012,.085);
      }
    }
  }
  if(!xyz.length)return null;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(color,3));
  g.setAttribute('facade',new THREE.Float32BufferAttribute(facade,4));
  g.computeVertexNormals();
  return g;
}

/** markEntry selects one complete bay on an uninterrupted measured wall.
 * Use its actual UV-to-world transform, even on translated or rotated plots.
 * Avoid a second facade, coplanar trim, and additional material passes. */
export function surveyHouseEntry(wall:THREE.BufferGeometry,ground:number,p:BuildingAppearance){
  if(p.style!=='villa'||p.floors>5||wall.index)return null;
  const a=wall.attributes,pos=a.position,n=a.normal,f=a.facade,uv=a.uv;
  if(!pos||!n||!f||!uv||f.count>768)return null;
  for(let i=0;i<f.count;i+=3){
    const word=f.getX(i);
    if(word>=0)continue;
    const centre=Math.floor(-word/32)-4096+.5;
    let j=i+1;
    if(uv.getX(i)===uv.getX(j))j++;
    const delta=uv.getX(j)-uv.getX(i);
    if(Math.abs(delta)<1)continue;
    const ratio=(centre-uv.getX(i))/delta;
    const x=pos.getX(i)+(pos.getX(j)-pos.getX(i))*ratio;
    const y=pos.getY(i)+(pos.getY(j)-pos.getY(i))*ratio;
    const nx=n.getX(i),ny=n.getY(i);
    // The world-axis UV can run opposite to the trim tangent. Keep the
    // wall light on the negative-U side, across from the intercom.
    const along=nx*(pos.getY(j)-pos.getY(i))-ny*(pos.getX(j)-pos.getX(i));
    const lamp=along*delta>0?-.79:.79;
    const xyz:number[]=[],uvs:number[]=[],colors:number[]=[],facade:number[]=[];
    const frame:RGB=p.variant<3?[.096,.074,.052]:[.129,.156,.18];
    const stone:RGB=[.31,.29,.255];
    function box(l:number,r:number,b:number,t:number,depth:number,tint:RGB,code=69){
      function face(seq:number[],tone:number){
        for(const k of seq){
          const u=k&1?r:l,h=k&2?t:b,d=k&4?depth:-.012;
          xyz.push(x-ny*u+nx*d,y+nx*u+ny*d,ground+h);
          uvs.push(code===71?u-lamp+.788:u,code===70?depth-d+h-t:h);
          colors.push(tint[0]*tone,tint[1]*tone,tint[2]*tone);
          facade.push(code,p.variant,1,1);
        }
      }
      face([4,5,7,4,7,6],1);face([0,4,6,0,6,2],.77);face([5,1,3,5,3,7],.77);
      face([6,7,3,6,3,2],1.12);face([0,1,5,0,5,4],.45);
    }
    // Stone threshold, folded drip edge, recessed jambs and shielded light.
    const depth=.48+.09*(p.variant%4);
    box(-.805,.805,-.12,.178,.37,stone,70);
    box(-.696,-.59,.178,2.465,.092,frame);
    box(.59,.696,.178,2.465,.092,frame);
    box(-.89,.89,2.482,2.548,depth,frame);
    box(-.902,.902,2.465,2.482,depth+.021,frame);
    box(lamp-.054,lamp+.054,1.59,1.86,.072,frame,71);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
    g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    g.setAttribute('facade',new THREE.Float32BufferAttribute(facade,4));
    g.computeVertexNormals();
    return g;
  }
  return null;
}
