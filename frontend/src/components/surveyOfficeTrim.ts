import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';
import type {Fascia} from './droneFascia';

type Run={shift:number;nx:number;ny:number;plane:number;axis:number;lo:number;hi:number};
type RGB=[number,number,number];

/** A bent metal return under the measured sign band. Each run is the
 * intersection of three cross-sections of one wall, never a footprint's
 * bounding box. No posts or ground-level collision geometry are added. */
export function shopFrontCap(front:Fascia|undefined,p:BuildingAppearance,view:readonly number[]=[0,0,180]){
  if(!front||!p.business||p.style!=='shop'||p.storey<3.05||p.finish===4)return null;
  const xyz:number[]=[],uv:number[]=[],rgb:number[]=[],facade:number[]=[];
  const coat=p.variant%3===0?[.205,.143,.099]:p.variant%3===1?[.39,.43,.46]:[.124,.154,.181];
  for(const f of [front,...(front.sides??[])].slice(0,4)){
    const run=f.run??f.width;
    if(!(run>3.2&&run<=64&&Math.hypot(f.nx,f.ny)>.995))continue;
    const away=Math.hypot(f.x-view[0],f.y-view[1])-run*.5;
    if(away>Math.min(view[2],180))continue;
    const reach=.206+.034*(p.variant%4);
    const base=f.z-.106*p.storey;
    const n=Math.max(2,Math.round(run/2.04)),spacing=run/n;
    // Depth and height of the folded lower lip, front chamfer, upper
    // shoulder and sloping weather face. Underside stays above headroom.
    const profile=[[-.016,-.09],[reach-.03,-.09],[reach-.03,-.107],
      [reach-.012,-.107],[reach,-.092],[reach,-.021],[reach-.012,-.011],[-.016,0]];
    function vertex(end:number,k:number,tone:number,under=false){
      const along=(end-.5)*run,[d,h]=profile[k];
      xyz.push(f.x-f.ny*along+f.nx*d,f.y+f.nx*along+f.ny*d,base+h);
      rgb.push(coat[0]*tone,coat[1]*tone,coat[2]*tone);
      uv.push(end*run,under?d:h);
      facade.push(under?77:76,p.variant,spacing,reach);
    }
    for(let k=0;k<profile.length-1;k++){
      const shade=[.58,.21,.45,.68,.86,1.21,1][k];
      vertex(0,k,shade,k===0);vertex(1,k,shade,k===0);vertex(1,k+1,shade,k===0);
      vertex(0,k,shade,k===0);vertex(1,k+1,shade,k===0);vertex(0,k+1,shade,k===0);
    }
    // Split the concave section at the drip groove. A single triangle
    // fan would cover the reveal with a backwards-facing triangle.
    for(const end of [0,1])for(const [a,b,c] of [[0,1,7],[1,2,3],[1,3,4],[1,4,5],[1,5,6],[1,6,7]]){
      vertex(end,a,.72);vertex(end,end?c:b,.72);vertex(end,end?b:c,.72);
    }
  }
  if(!xyz.length)return null;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  g.setAttribute('facade',new THREE.Float32BufferAttribute(facade,4));
  g.computeVertexNormals();
  return g;
}

/** Local coordinates for a complete run of curtain wall. Shares only
 * physical spacing with the glass shader, never photographic UVs. */
export type Elevation={
  nx:number; ny:number; start:number; end:number;
  width:number; panes:number; groups:number; profile:number;
};

/** A large pane on a short elevation must not simply be a cropped copy
 * of the long elevation. Measure connected coplanar wall runs, sharing the
 * grid across the triangulation but never across an offset or a courtyard. */
export function curtainElevations(walls:THREE.BufferGeometry,p:BuildingAppearance){
  const result=new Map<number,Elevation>();
  const pos=walls.getAttribute('position'),norm=walls.getAttribute('normal');
  if(!pos||!norm||walls.index||pos.count>6000||p.style!=='office'||p.finish!==4||p.layout||p.floors<22)return result;
  type Slice={first:number;lo:number;hi:number;bottom:number;top:number};
  type Plane={nx:number;ny:number;slices:Slice[]};
  const planes=new Map<string,Plane>();
  for(let i=0;i+2<pos.count;i+=3){
    if(Math.abs(norm.getZ(i))>.002)continue;
    const len=Math.hypot(norm.getX(i),norm.getY(i));
    if(!(len>.99))continue;
    const nx=norm.getX(i)/len,ny=norm.getY(i)/len,d=nx*pos.getX(i)+ny*pos.getY(i);
    const key=Math.round(nx*1000)+','+Math.round(ny*1000)+','+Math.round(d*50);
    const plane=planes.get(key)??{nx,ny,slices:[] as Slice[]};
    const u=(k:number)=>plane.nx*pos.getY(k)-plane.ny*pos.getX(k);
    const lo=Math.min(u(i),u(i+1),u(i+2)),hi=Math.max(u(i),u(i+1),u(i+2));
    if(!(hi-lo>.02))continue;
    const bottom=Math.min(pos.getZ(i),pos.getZ(i+1),pos.getZ(i+2));
    const top=Math.max(pos.getZ(i),pos.getZ(i+1),pos.getZ(i+2));
    plane.slices.push({first:i,lo,hi,bottom,top});
    planes.set(key,plane);
  }
  for(const {nx,ny,slices} of planes.values()){
    slices.sort((a,b)=>a.lo-b.lo);
    for(let i=0,j=0;i<slices.length;i=j){
      const start=slices[i].lo;
      let end=slices[i].hi,top=slices[i].top,bottom=slices[i].bottom;
      for(j=i+1;j<slices.length&&slices[j].lo<=end+.012;j++){
        end=Math.max(end,slices[j].hi);
        top=Math.max(top,slices[j].top);bottom=Math.min(bottom,slices[j].bottom);
      }
      const span=end-start;
      if(span<18||span>155||top-bottom<12*p.storey)continue;
      // RSQUARE exterior reference, Gangnam Finance Center (listing
      // 105423206). Seven main spans, with a recessed centre on the
      // return. Pane pitch is estimated, wall extents are measured.
      const tall=p.curtainFamily==='blue-band'&&top-bottom>140;
      const face=tall&&span>=68&&span<=74;
      const side=tall&&span>=42&&span<=48;
      const groups=face?7:side?3:Math.max(2,Math.round(span/9.9));
      const panes=face?6:side?9:Math.max(4,Math.min(7,Math.round(span/(groups*p.bay))));
      const width=span/(groups*panes);
      if(!(width>=1.25&&width<=2.12))continue;
      const run={nx,ny,start,end,width,panes,groups,profile:face?30:side?31:29};
      for(let k=i;k<j;k++)result.set(slices[k].first,run);
    }
  }
  return result;
}

/** Slice the measured window surfaces in their own metre coordinates. A
 * return, courtyard or a missing floor interrupts the extrusion. The original
 * survey remains untouched. All trim shares the existing opaque batch. */
export function surveyOfficeTrim(walls:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance,floorDatum=ground){
  const apartments=p.style==='apt' && p.finish===0 && p.floors>=7;
  const curtain=p.style==='office' && p.finish===4 && p.floors>=5;
  if(!walls||walls.index||(!apartments&&!curtain)||p.layout||!(p.bay>1&&p.storey>=2.4))return null;
  const pos=walls.getAttribute('position'),normal=walls.getAttribute('normal');
  if(!pos||!normal||pos.count>6000)return null;
  const original=walls.getAttribute('uv');
  const fitted=curtain?curtainElevations(walls,p):null;
  // Temporary fit data is consumed during facade finalisation. It never
  // becomes a GPU attribute or part of a worker transfer.
  if(fitted?.size)walls.userData.curtainGrid=fitted;
  // Match the shader's packed building seed at Float32 precision. A raised
  // pier frames the utility bay, never the centre of a glazed opening.
  const packed=Math.fround(p.variant+(p.lightSeed??0)*.99);
  const colour=Math.fround(Math.fround((packed-p.variant)*8192*Math.fround(.618034))+Math.fround(p.variant*.187))%1;
  const step=apartments?(colour>.81?6:colour>.49?5:4):3+p.variant%3;
  const phase=apartments?Math.floor(step*.5):0;
  const fins=new Map<string,Run[]>(),heads=new Map<string,Run[]>();
  const galleries=new Map<string,Run[]>(),corners=new Map<string,Run[]>();
  const canopy=Math.min(3.75,Math.max(2.78,p.storey*.79));
  let pieces=0;
  for(let i=0;i+2<pos.count;i+=3){
    if(Math.abs(normal.getZ(i))>.002)continue;
    const len=Math.hypot(normal.getX(i),normal.getY(i));
    if(!(len>.99))continue;
    // Cut every triangle of a fitted wall in one metric frame. Adding
    // per-vertex, rounded UV shifts to an axis made almost-identical
    // cuts distinct Map keys on tall, translated, tessellated walls.
    const fit=fitted?.get(i);
    const nx=fit?.nx??normal.getX(i)/len,ny=fit?.ny??normal.getY(i)/len;
    const plane=pos.getX(i)*nx+pos.getY(i)*ny;
    const u=[],z=[];
    for(let j=i;j<i+3;j++){
      u.push(-ny*pos.getX(j)+nx*pos.getY(j));
      z.push(pos.getZ(j)-ground);
    }
    // The survey UVs predate the tile's translation into the view frame.
    // Recover that offset so metal and glass keep the same bay origin.
    const shift=!fit&&original?original.getX(i)-u[0]:0;
    for(let j=0;j<3;j++)u[j]+=shift;
    const lo=Math.min(...u),hi=Math.max(...u);
    if(hi-lo<.02)continue;
    const key=Math.round(nx*1000)+','+Math.round(ny*1000)+','+Math.round(plane*50);
    function cut(a:number[],b:number[],axis:number,map:Map<string,Run[]>,left=-Infinity,right=Infinity){
      const hits:number[]=[];
      for(let j=0;j<3;j++){
        const k=(j+1)%3;
        if((a[j]>axis)===(a[k]>axis))continue;
        hits.push(b[j]+(axis-a[j])*(b[k]-b[j])/(a[k]-a[j]));
      }
      if(hits.length!==2)return;
      const from=Math.max(left,Math.min(...hits)),to=Math.min(right,Math.max(...hits));
      if(to<=from)return;
      const tag=key+':'+axis;
      const list=map.get(tag)??[];
      list.push({shift,nx,ny,plane,axis,lo:from,hi:to});
      map.set(tag,list);pieces++;
    }
    if(curtain && Math.min(...z)<=canopy && Math.max(...z)>canopy)cut(z,u,canopy,heads);
    if(fit){
      // Recover each triangle's survey coordinates before cutting fins,
      // but measure all panes from one origin for the entire facade.
      const origin=fit.start+shift;
      if(fit.profile===30||fit.profile===31){
        // Keep both legs of a folded corner within their measured face.
        // Permit the top/bottom of a setback to clip each independently.
        for(const x of [origin+.269,origin+fit.width*fit.panes*fit.groups-.269]){
          if(x>=lo&&x<=hi)cut(u,z,x,corners);
        }
      }
      for(let group=1;group<fit.groups;group++){
        const x=origin+group*fit.width*fit.panes;
        if(x>=lo&&x<=hi)cut(u,z,x,fins);
      }
      if(fit.profile===31){
        const bay=fit.width*fit.panes;
        // The floor datum used in the shader can differ from the
        // surveyed basement. The blades and recessed slots share it.
        for(let k=0;k<32;k++){
          const h=floorDatum-ground+(2+k*1.5)*p.storey;
          if(h>Math.max(...z))break;
          if(h>=Math.min(...z))cut(z,u,h,galleries,origin+bay+.19,origin+2*bay-.19);
        }
      }
      if(pieces>600)return null;
      continue;
    }
    // Narrow setbacks and roof returns cannot take full-height fins.
    // Keep the measured runs inside the same fixed work budget even if
    // hundreds of small service faces precede them in the triangle list.
    if(fitted?.size)continue;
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
  const blueBand=p.curtainFamily==='blue-band';
  const bronze=p.variant===2||p.variant===5;
  const graphite=p.variant===0||p.variant===7;
  const metal:RGB=blueBand?[.16,.19,.222]:apartments?
    (colour<.21?[.124,.168,.212]:colour>.74?[.39,.315,.246]:[.48,.49,.475]):bronze?[.38,.25,.147]:graphite?[.12,.146,.163]:[.47,.49,.51];
  // A local rectangular extrusion without the buried back face. u runs
  // along the facade, h points up, d is the outward normal.
  function box(r:Run,u0:number,u1:number,h0:number,h1:number,d0:number,d1:number,canopy=false,pressure=false){
    const emit=(index:number,tone:number,code:number)=>{
      const u=(index&1?u1:u0)-r.shift,h=index&2?h1:h0,d=index&4?d1:d0;
      xyz.push(r.nx*(r.plane+d)-r.ny*u,r.ny*(r.plane+d)+r.nx*u,ground+h);
      uv.push(u+r.shift-u0,code===68?d:code===78?h+ground-floorDatum:h);
      color.push(metal[0]*tone,metal[1]*tone,metal[2]*tone);
      facade.push(code,p.variant,code===78?u1-u0:1,code===78?p.storey:1);
    };
    function side(a:number,b:number,c:number,d:number,tone:number,code=67){
      for(const index of [a,b,c,a,c,d])emit(index,tone,code);
    }
    side(4,5,7,6,1,pressure?78:67);
    side(0,4,6,2,.64);
    side(5,1,3,7,.64);
    side(6,7,3,2,.82);
    side(0,1,5,4,.39,canopy?68:67);
  }
  const deep=[1,4,6].includes(p.variant);
  const half=blueBand ? .185 : apartments ? .085 : deep ? .103 : bronze ? .076 : .041;
  const width=blueBand ? .27 : apartments ? .183+.108*colour : deep ? .32 : bronze ? .21 : .135;
  const start=p.storey*(apartments?2:1);
  const pillars=runs(fins).filter(r=>r.hi-Math.max(start,r.lo)>=p.storey*(apartments?3.9:1.8));
  if(pillars.length<=(apartments?32:64))for(const r of pillars){
    box(r,r.axis-half,r.axis+half,Math.max(start,r.lo)+.042,r.hi-.042,-.013,width,false,blueBand);
  }
  const returns=runs(corners).filter(r=>r.hi-Math.max(start,r.lo)>2*p.storey+.042);
  if(returns.length<=16)for(const r of returns){
    const bottom=Math.max(start,r.lo)+.042;
    box(r,r.axis-.24,r.axis+.24,bottom,r.hi-.042,-.009,.135,false,true);
  }
  for(const r of runs(galleries)){
    if(r.hi-r.lo>.42)box(r,r.lo,r.hi,r.axis-.091,r.axis+.016,-.012,.32);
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


/** Horizontal sections of the measured wall, one for each inhabited storey.
 * Keep each section in its source plane, including offsets and the original
 * UV phase after a tile translation. A break in the mesh breaks the flashing.
 * No additional transparent draw or depth bias is needed. */
export function surveySillFlashings(walls:THREE.BufferGeometry|null,ground:number,p:BuildingAppearance,view:[number,number,number]=[0,0,235]){
  const housing=p.style==='apt'&&!p.layout&&p.floors>=5;
  if(!walls||walls.index||(!housing&&p.style!=='office')||p.finish>=4||p.floors<3||
     p.layout===2||p.layout===4||!(p.bay>1&&p.storey>=2.4))return null;
  const pos=walls.getAttribute('position'),n=walls.getAttribute('normal'),uv=walls.getAttribute('uv');
  if(!pos||!n||!uv||pos.count>6000)return null;
  // At 235 m a 6 cm fold spans less than one pixel at 4K. Keep
  // the shader treatment in the distance without loading subpixel
  // geometry into all regional tiles. Test the closest wall bounds,
  // not a parcel centroid which may be behind a courtyard.
  let loX=Infinity,loY=Infinity,hiX=-Infinity,hiY=-Infinity;
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),y=pos.getY(i);
    loX=Math.min(loX,x);hiX=Math.max(hiX,x);loY=Math.min(loY,y);hiY=Math.max(hiY,y);
  }
  if(Math.hypot(Math.max(0,loX-view[0],view[0]-hiX),Math.max(0,loY-view[1],view[1]-hiY))>view[2])return null;
  const ribbon=p.layout===3;
  const sill=housing?.101:.544-(ribbon?.245+.023*(p.variant%4):.318);
  const packed=Math.fround(p.variant+(p.lightSeed??0)*.99);
  const enamel=Math.fround(Math.fround((packed-p.variant)*8192*Math.fround(.618034))+Math.fround(p.variant*.187))%1;
  const dwelling=enamel>.81?6:enamel>.49?5:4;
  type Pt={x:number;y:number;u:number};
  type Piece={a:Pt;b:Pt;nx:number;ny:number;h:number;pitch:number};
  const observed=walls.userData.observedWidths as ReadonlyMap<number,number>|undefined;
  const levels=new Map<number,Piece[]>();
  let count=0;
  for(let i=0;i+2<pos.count;i+=3){
    if(Math.abs(n.getZ(i))>.012)continue;
    const len=Math.hypot(n.getX(i),n.getY(i));
    if(!(len>.99))continue;
    const nx=n.getX(i)/len,ny=n.getY(i)/len;
    // Short returns with punched or paired openings cannot support
    // the primary elevation's continuous ribbon flashing.
    const plan=p.plan;
    if(!housing&&plan&&(plan[2]>1.36||plan[3]===1)&&Math.abs(nx*plan[0]+ny*plan[1])>.85)continue;
    const z=[pos.getZ(i)-ground,pos.getZ(i+1)-ground,pos.getZ(i+2)-ground];
    const pitch=observed?.get(i)??p.bay;
    const min=Math.max(1,Math.ceil(Math.min(...z)/p.storey-sill));
    const max=Math.min(p.floors-1,Math.floor(Math.max(...z)/p.storey-sill));
    if(max-min>90)return null;
    for(let k=min;k<=max;k++){
      const h=(k+sill)*p.storey;
      const cuts:Pt[]=[];
      for(let j=0;j<3;j++){
        const m=(j+1)%3;
        if((z[j]>h)===(z[m]>h))continue;
        const t=(h-z[j])/(z[m]-z[j]);
        const mix=(a:number,b:number)=>a+(b-a)*t;
        cuts.push({x:mix(pos.getX(i+j),pos.getX(i+m)),y:mix(pos.getY(i+j),pos.getY(i+m)),u:mix(uv.getX(i+j),uv.getX(i+m))});
      }
      if(cuts.length!==2)continue;
      let [a,b]=cuts;
      if((b.y-a.y)*nx-(b.x-a.x)*ny<0)[a,b]=[b,a];
      const l=Math.hypot(b.x-a.x,b.y-a.y);
      if(l<.001||Math.abs(Math.abs(b.u-a.u)*pitch/p.bay-l)>.018+.023*l)continue;
      const slices=levels.get(k)??[];
      slices.push({a,b,nx,ny,h,pitch});levels.set(k,slices);
      // A triangle can cross many storeys. Bound temporary slices
      // independently of the much smaller final draw budget below.
      if(++count>4096)return null;
    }
  }
  const pieces:Piece[]=[];
  for(const slices of levels.values()){
    // Merge triangle seams, never bridge a courtyard or a change of plane.
    if(slices.length>128)return null;
    const touch=(u:Piece,v:Piece)=>Math.hypot(u.b.x-v.a.x,u.b.y-v.a.y)<.008&&
      Math.abs(u.b.u-v.a.u)<.012&&Math.abs(u.pitch-v.pitch)<.001&&u.nx*v.nx+u.ny*v.ny>.999998;
    while(slices.length){
      const r=slices.pop()!;
      for(let i=slices.length-1;i>=0;i--){
        const q=slices[i];
        if(touch(r,q))r.b=q.b;
        else if(touch(q,r))r.a=q.a;
        else continue;
        slices.splice(i,1);i=slices.length;
      }
      if(Math.abs(r.b.u-r.a.u)<=1.15)continue;
      if(!housing){pieces.push(r);continue;}
      // The built-up nose only projects at balcony bays. Window jambs,
      // utility rooms and the gaps between two apartments remain free.
      const first=Math.ceil(Math.min(r.a.u,r.b.u)/p.bay-.06);
      const last=Math.floor(Math.max(r.a.u,r.b.u)/p.bay+.06)-1;
      const at=(u:number)=>{
        const t=Math.min(1,Math.max(0,(u-r.a.u)/(r.b.u-r.a.u)));
        return {x:r.a.x+t*(r.b.x-r.a.x),y:r.a.y+t*(r.b.y-r.a.y),u:r.a.u+t*(r.b.u-r.a.u)};
      };
      if(last-first>96)return null;
      for(let bay=first;bay<=last;bay++){
        const stack=((bay+p.variant)%dwelling+dwelling)%dwelling;
        if(stack!==0&&stack!==dwelling-1&&!(dwelling===6&&stack===1))continue;
        const a=at((bay+.014)*p.bay),b=at((bay+.986)*p.bay);
        pieces.push({...r,a:r.b.u>r.a.u?a:b,b:r.b.u>r.a.u?b:a});
      }
    }
  }
  if(!pieces.length)return null;
  // Prefer complete broad faces to tiny returns. Complex towers with
  // many setbacks used to lose even their primary street elevations.
  const stacks=new Map<string,Piece[]>();
  for(const r of pieces){
    const k=[r.a.x,r.a.y,r.b.x,r.b.y].map(x=>Math.round(x*2)).join(',');
    const stack=stacks.get(k)??[];stack.push(r);stacks.set(k,stack);
  }
  const width=(r:Piece)=>Math.abs(r.b.u-r.a.u)*r.pitch/p.bay;
  const selected:Piece[]=[];
  for(const stack of [...stacks.values()].sort((a,b)=>width(b[0])-width(a[0]))){
    if(width(stack[0])<(housing?1.5:4.2)||stack.length+selected.length>112)continue;
    selected.push(...stack);
  }
  if(!selected.length)return null;
  const xyz:number[]=[],uvs:number[]=[],colors:number[]=[],facade:number[]=[];
  const tint:RGB=p.variant%3===1?[.35,.365,.38]:p.variant%3===2?[.205,.169,.133]:[.219,.242,.253];
  // A sloped cap, chamfered folded edge and recessed underside. The nose
  // projects beyond the wall, keeping rain clear of the stone below.
  const reach=housing?.186:ribbon?.144:.111;
  const section=housing?[[-.012,-.124],[reach-.022,-.124],[reach,-.103],[reach,-.018],[reach-.018,-.007],[-.012,.002]]:[[-.018,-.064],[reach-.008,-.064],[reach,-.055],[reach,-.021],[reach-.01,-.012],[-.018,.002]];
  for(const {a,b,nx,ny,h,pitch} of selected){
    const length=Math.hypot(b.x-a.x,b.y-a.y);
    const point=(end:number,k:number,tone:number)=>{
      const t=end?1-.035/length:.035/length;
      const [d,dh]=section[k];
      xyz.push(a.x+(b.x-a.x)*t+nx*d,a.y+(b.y-a.y)*t+ny*d,ground+h+dh);
      colors.push(tint[0]*tone,tint[1]*tone,tint[2]*tone);
      uvs.push((a.u+(b.u-a.u)*t)*pitch/p.bay,dh);
      facade.push(housing?75:74,p.variant,pitch,reach);
    };
    for(let i=0;i<section.length-1;i++){
      const tone=[.42,.66,1,1.19,1.08][i];
      point(0,i,tone);point(1,i,tone);point(1,i+1,tone);
      point(0,i,tone);point(1,i+1,tone);point(0,i+1,tone);
    }
    for(const end of [0,1])for(let i=1;i<section.length-1;i++){
      point(end,0,.71);point(end,end?i+1:i,.71);point(end,end?i:i+1,.71);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setAttribute('facade',new THREE.Float32BufferAttribute(facade,4));
  g.computeVertexNormals();
  return g;
}
