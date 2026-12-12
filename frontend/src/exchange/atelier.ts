import {
  BoxGeometry, BufferGeometry, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group,
  Mesh, MeshStandardMaterial, RepeatWrapping, RingGeometry, SRGBColorSpace, Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cdn } from '../staticCdn';
import { FLOOR } from './market';

const names = ['arabescato','verde','brocade','meridian','harbour'] as const;
export type Atelier = Partial<Record<typeof names[number], Texture>>;

// Limit concurrent bitmap decodes on touch devices. A delayed CDN gets one
// same-origin retry. A missing finish always leaves the baked hall usable.
export async function loadAtelier(signal: AbortSignal, mobile: boolean, anisotropy: number) {
  const textures: Atelier = {};
  const pending = [...names];
  const next = async () => {
    while (!signal.aborted) {
      const key = pending.shift();
      if (!key) return;
      const path = '/3d/exchange-floor/atelier/' + key + '.webp';
      for (const url of new Set([cdn(path),path])) {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort',cancel,{once:true});
        const timer = setTimeout(cancel,3500);
        try {
          const response = await fetch(url,{ signal:controller.signal });
          if (!response.ok) throw Error('Finish unavailable');
          const bitmap = await createImageBitmap(await response.blob(),{colorSpaceConversion:'none'});
          if (signal.aborted) { bitmap.close(); return; }
          const map = new Texture(bitmap);
          map.colorSpace = SRGBColorSpace;
          map.flipY = false;
          if (key !== 'harbour' && key !== 'meridian') map.wrapS = map.wrapT = RepeatWrapping;
          map.anisotropy = anisotropy;
          map.needsUpdate = true;
          textures[key] = map;
          break;
        } catch {
          if (signal.aborted) return;
          if (url === path) console.warn('[exchange] original finish retained',key);
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort',cancel);
        }
      }
    }
  };
  await Promise.all(Array.from({length:mobile?2:4},next));
  return textures;
}

export function tailor(material:MeshStandardMaterial, maps:Atelier) {
  const name=material.name;
  if (/Calacatta light marble/i.test(name) && maps.arabescato) {
    material.map=maps.arabescato;
    material.color.set('#fffdf7');
    material.roughness=.35;
  } else if (/Emperador dark marble/i.test(name) && maps.verde) {
    material.map=maps.verde;
    material.color.set('#ffffff');
    material.roughness=.29;
  } else if (/throw cushion/i.test(name) && maps.brocade) {
    material.map=maps.brocade;
    material.color.set('#ffffff');
  } else if (/American walnut|Smoked walnut/i.test(name)) {
    material.color.multiply(new Color('#d5af92'));
    material.roughness=.43;
  } else if (/Ivory linen/i.test(name)) {
    material.color.set('#fbead2');
  } else if (/acoustic carpet|slate acoustic/i.test(name)) {
    material.color.set('#38747b');
  } else if (/saddle leather/i.test(name)) {
    material.color.set('#c38656');
  } else if (/champagne brushed/i.test(name)) {
    material.color.set('#f3c281');
    material.metalness=.87;
    material.roughness=.27;
  }
}

const tau=2*Math.PI, rad=tau/360;
type Finish=MeshStandardMaterial;

// The insert, ceiling lamps and desk trim are cut in hall coordinates and
// joined by finish once. No new point lights, frame passes or screen meshes.
export function furnishAtrium(group:Group, maps:Atelier) {
  const batches=new Map<Finish,BufferGeometry[]>();
  const brass=new MeshStandardMaterial({color:0xeac287,metalness:.82,roughness:.27,envMapIntensity:1.45,emissive:0x49321d});
  const onyx=new MeshStandardMaterial({map:maps.verde??null,color:maps.verde?0xffffff:0x134041,roughness:.25,metalness:.12});
  const pearl=new MeshStandardMaterial({color:0xfff2d9,emissive:new Color(3.6,2.12,.93)});
  const ice=new MeshStandardMaterial({color:0xdbffff,emissive:new Color(.53,2.65,2.72)});
  const crest=new MeshStandardMaterial({map:maps.meridian??null,color:0xfff3db,roughness:.31,metalness:.28,
    emissiveMap:maps.meridian??null,emissive:0x897659});
  const braid=new MeshStandardMaterial({map:maps.brocade??null,color:0xdecdb6,roughness:.91});
  const materials=[brass,onyx,pearl,ice,crest,braid];
  const add=(mat:Finish,g:BufferGeometry) => {
    let parts=batches.get(mat);
    if (!parts) { parts=[]; batches.set(mat,parts); }
    parts.push(g);
  };
  function box(mat:Finish,a:number,r:number,y:number,w:number,h:number,d:number,side=0) {
    add(mat,new BoxGeometry(w,h,d).translate(side,y,r).rotateY(a));
  }
  function arc(mat:Finish,r:number,y:number,h:number,a=0,length=tau) {
    const g=new CylinderGeometry(r,r,h,Math.ceil(224*length/tau),1,true,a,length);
    const uv=g.attributes.uv;
    for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*length*r/2.8,uv.getY(i)*h/2.8);
    add(mat,g.translate(0,y,0));
  }
  function band(mat:Finish,r:number,w:number,y:number,a=0,length=tau) {
    const g=new RingGeometry(r-w/2,r+w/2,Math.max(8,Math.ceil(288*length/tau)),1,a-Math.PI/2,length);
    const p=g.attributes.position,uv=g.attributes.uv;
    for(let i=0;i<p.count;i++) uv.setXY(i,p.getX(i)*.33,p.getY(i)*.33);
    add(mat,g.rotateX(-Math.PI/2).translate(0,y,0));
  }
  // Radiating marble ribbons flanking each of the six aisles.
  for (const degrees of FLOOR.aisles) {
    const a=degrees*rad;
    for(const sign of [-1,1]){
      const b=a+sign*.080;
      box(onyx,b,12.08,.013,.155,.007,9.56);
      for(const k of [-1,1]) box(brass,b,12.08,.017,.024,.006,9.57,k*.091);
      box(ice,b,12.08,.018,.014,.004,9.51);
    }
    if(maps.meridian && !FLOOR.elevators.some(lift=>lift.t===degrees)) {
      const dial=new CircleGeometry(1.49,96);
      const uv=dial.attributes.uv;
      for(let i=0;i<uv.count;i++) uv.setY(i,1-uv.getY(i));
      add(crest,dial.rotateX(-Math.PI/2).translate(0,.012,19.2).rotateY(a));
      add(brass,new RingGeometry(1.49,1.55,96).rotateX(-Math.PI/2).translate(0,.013,19.2).rotateY(a));
    }
  }
  // Match the baked stone border radii.
  for(const r of [5.68,6.76,17.155,21.60]) band(brass,r,.023,.019);
  for(const desk of FLOOR.desks) {
    const a=(desk.a0+.2)*rad, length=(desk.a1-desk.a0-.4)*rad;
    arc(onyx,desk.r+.811,.746,.084,a,length);
    arc(brass,desk.r+.814,.784,.012,a,length);
    arc(pearl,desk.r+.815,.715,.011,a,length);
    for(const end of [desk.a0,desk.a1]) {
      const angle=end*rad;
      for(let j=-3;j<=3;j++) box(brass,angle,desk.r+.348+j*.097,.385,.023,.595,.017);
      box(ice,angle,desk.r+.35,.102,.022,.013,.77);
    }
  }

  // Keep fascia panels out of every LED band, including the scroll
  // across north which wraps past 360 degrees.
  onyx.side=brass.side=pearl.side=ice.side=DoubleSide;
  for(const y of FLOOR.levels) {
    const tickers=FLOOR.screens.filter(s=>s.kind==='band' && Math.abs(s.y-y)<1);
    const inUse=(angle:number)=>tickers.some(s=>
      (angle-(s.a0??0)+360)%360 <= (s.a1??360)-(s.a0??0));
    let start=-1;
    for(let degree=0;degree<=360;degree++){
      if(degree<360 && !inUse(degree+.5)){
        if(start<0) start=degree;
      }else if(start>=0){
        const a=start*rad, span=(degree-start)*rad;
        arc(onyx,21.71,y-.53,.49,a,span);
        arc(brass,21.677,y-.26,.046,a,span);
        for(let mark=start+1.25;mark<degree;mark+=2.5)
          box(brass,mark*rad,21.678,y-.53,.031,.48,.036);
        start=-1;
      }
    }
    band(onyx,23.91,.43,y+.008);
    for(const r of [23.663,24.158]) band(brass,r,.035,y+.01);
    arc(pearl,21.673,y-.944,.026);
    arc(brass,21.675,y-.986,.043);
  }

  // Crown pendants. Each double scallop follows a pair of adjacent roof ribs.
  for(let i=0;i<240;i++) {
    const a=i*tau/240, fold=.5+.5*Math.cos(12*a);
    const r=8.85+.72*Math.sin(12*a);
    const end=15.63-2.75*fold+.19*Math.cos(a*24);
    const h=.50+1.04*fold;
    box(brass,a,r,(18.35+end+h)/2,.019,18.35-end-h,.019);
    box(brass,a,(r+8.03)/2,18.33,.029,.04,r-8.01);
    box(brass,a,r,end+h,.105,.15,.105);
    box(i%5===0?ice:pearl,a,r,end+h*.5,.068,h,.068);
    box(brass,a,r,end,.09,.106,.09);
  }
  for(const r of [8.03,9.67]){
    arc(brass,r,18.32,.16);
    arc(pearl,r,18.22,.032);
  }
  for(let i=0;i<48;i++)box(brass,i*tau/48,8.84,18.33,.038,.062,1.69);

  // Anchor the suspension to the vaulted roof and finish the oculus.
  for(let j=0;j<24;j++){
    const a=tau*j/24;
    box(brass,a,8.85,19.03,.048,1.44,.048);
    box(brass,a,8.85,18.53,.118,.36,.118);
  }
  band(onyx,4.66,.47,18.599);
  for(let j=0;j<120;j++) box(j%5===0?ice:brass,tau*j/120,4.66,18.575,.04,.054,.37);

  // Raised fluting and opal ticks on the underside of the trading drums.
  for(const ring of FLOOR.tower.rings){
    const y=ring.y-ring.h/2-.152;
    band(onyx,ring.r-.155,.59,y);
    for(const offset of [-.445,.122]) band(brass,ring.r+offset,.042,y-.011);
    arc(ice,ring.r+.185,y+.033,.036);
    for(let i=0;i<96;i++)box(i%4?brass:pearl,i*tau/96,ring.r-.17,y-.026,.029,.033,i%4?.19:.51);
  }

  // Pair the uplights with the stone piers, clear of the LED tickers.
  for(const degrees of FLOOR.columnAngles){
    const a=degrees*rad;
    for(const sign of [-1,1]){
      box(brass,a,21.59,2.05,.134,3.98,.13,sign*.47);
      box(pearl,a,21.507,2.08,.043,3.65,.056,sign*.47);
      for(const y of [5.7,10.2,14.7]) box(brass,a,21.61,y,.078,1.24,.084,sign*.47);
    }
  }

  for(const lounge of FLOOR.lounges){
    const a=lounge.t*rad;
    if(maps.brocade) band(braid,18.9,2.46,.17,a-.123,.246);
    for(const sign of [-1,1]){
      const t=a+sign*.152;
      const x=Math.sin(t)*19.67,z=Math.cos(t)*19.67;
      const vessel=(mat:Finish,y:number,rt:number,rb:number,h:number)=>{
        add(mat,new CylinderGeometry(rt,rb,h,24).translate(x,y,z));
      };
      vessel(onyx,.465,.203,.268,.63);
      vessel(brass,.813,.229,.229,.068);
      vessel(brass,1.147,.031,.045,.613);
      vessel(pearl,1.567,.22,.306,.36);
      vessel(brass,1.379,.314,.314,.023);
      vessel(brass,1.755,.225,.225,.023);
      vessel(onyx,1.789,.048,.071,.055);
      for(let j=0;j<16;j++){
        const rib=new CylinderGeometry(.004,.006,.381,5);
        rib.rotateX(-.233).translate(0,1.567,.265).rotateY(j*tau/16).translate(x,0,z);
        add(brass,rib);
      }
    }
  }

  const meshes:Mesh[]=[];
  for(const [material,pieces] of batches){
    const geometry=mergeGeometries(pieces);
    pieces.forEach(part=>part.dispose());
    if (!geometry) throw Error('Exchange trim batch failed');
    const mesh=new Mesh(geometry,material);
    mesh.name='Atrium inlay';
    mesh.matrixAutoUpdate=false;
    group.add(mesh);
    meshes.push(mesh);
  }
  return () => {
    for (const mesh of meshes) {group.remove(mesh);mesh.geometry.dispose();}
    materials.forEach(m=>m.dispose());
  };
}
