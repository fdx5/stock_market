import {
  BoxGeometry, BufferGeometry, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group,
  Float32BufferAttribute, OctahedronGeometry, Vector3, TubeGeometry, CatmullRomCurve3,
  Mesh, MeshStandardMaterial, RepeatWrapping, RingGeometry, NoColorSpace, SRGBColorSpace, Texture,
} from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, mix, positionWorld, sin, smoothstep, uniform, varying, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cdn } from '../staticCdn';
import { FLOOR } from './market';

const names = ['calcite-4k-v1','honing-4k-v1','verde','brocade','meridian'] as const;
const highFinish = { 'calcite-4k-v1': 'calcite-8k-v2', 'honing-4k-v1': 'honing-4k-v2' };
export type Atelier = Partial<Record<typeof names[number], Texture>>;

// Limit concurrent bitmap decodes on touch devices. A delayed CDN gets one
// same-origin retry. A missing finish always leaves the baked hall usable.
export async function loadAtelier(signal: AbortSignal, mobile: boolean, anisotropy: number, high = false) {
  const textures: Atelier = {};
  const pending = names.filter(key => !mobile || key !== 'honing-4k-v1');
  const next = async () => {
    while (!signal.aborted) {
      const key = pending.shift();
      if (!key) return;
      const stone = key === 'calcite-4k-v1' || key === 'honing-4k-v1';
      const file = high && stone ? highFinish[key] : key;
      const path = '/3d/exchange-floor/atelier/' + file + '.webp';
      for (const url of new Set(key.includes('-4k-') ? [path] : [cdn(path),path])) {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort',cancel,{once:true});
        const timer = setTimeout(cancel,key.includes('-4k-') ? 9000 : 3500);
        try {
          const response = await fetch(url,{ signal:controller.signal });
          if (!response.ok) throw Error('Finish unavailable');
          const bitmap = await createImageBitmap(await response.blob(),{colorSpaceConversion:'none'});
          if (signal.aborted) { bitmap.close(); return; }
          const map = new Texture(bitmap);
          map.colorSpace = key === 'honing-4k-v1' ? NoColorSpace : SRGBColorSpace;
          map.flipY = false;
          if (key !== 'meridian') map.wrapS = map.wrapT = RepeatWrapping;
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
  // Never pair the legacy veins with the new mineral relief.
  if (high && !signal.aborted && !textures['calcite-4k-v1']) {
    const orphan = textures['honing-4k-v1'];
    if (orphan?.image instanceof ImageBitmap) orphan.image.close();
    orphan?.dispose();
    delete textures['honing-4k-v1'];
    pending.push('calcite-4k-v1', 'honing-4k-v1');
    high = false;
    await next();
  }
  return textures;
}

export function tailor(material:MeshStandardMaterial, maps:Atelier) {
  const name=material.name;
  if (/Calacatta light marble/i.test(name) && maps['calcite-4k-v1']) {
    material.map=maps['calcite-4k-v1'];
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
type Finish=MeshStandardMaterial | MeshBasicNodeMaterial;

// Scene-linear HDR stops. Shared by the core, sconces, desk lamps and pendants.
// Interpolate four colours per frame regardless of the number of fixtures.
const spectra = {
  domesticUp: [new Color(4.6,.008,.025), new Color(4.9,.84,.009), new Color(4.6,.10,.28), new Color(3.9,.018,1.34)],
  domesticDown: [new Color(.01,.70,4.9), new Color(.006,.04,3.45), new Color(.27,.025,4.5), new Color(1.6,.023,4.3)],
  usUp: [new Color(1.52,3.95,.012), new Color(.038,3.4,.018), new Color(.003,1.95,.19), new Color(.001,.78,.105)],
  usDown: [new Color(4.3,.012,1.36), new Color(4.8,.008,.019), new Color(4.9,.77,.004), new Color(4.2,2.6,.006)],
};

export function marketLights() {
  const clock = uniform(0), active = uniform(0), strength = uniform(0);
  const stops = spectra.domesticUp.map(c => uniform(c.clone()));
  const spectrum = (t: import('three/webgpu').Node<'float'>) => {
    const cycle = sin(t).mul(.5).add(.5);
    const left = mix(stops[0], stops[1], smoothstep(.01,.34,cycle));
    const right = mix(stops[2], stops[3], smoothstep(.67,.99,cycle));
    return mix(left, right, smoothstep(.34,.67,cycle));
  };
  const lamp = attribute<'vec3'>('lamp','vec3');
  const time = clock.mul(lamp.y);
  const pulse = sin(time.mul(.73).add(lamp.x.mul(2))).mul(.135).add(.935);
  const neutral = mix(vec3(3.45,2.05,.86),vec3(.45,2.25,2.52),lamp.z);
  const energy = pulse.mul(strength.mul(.40).add(.88));
  const emission = mix(neutral, spectrum(time.add(lamp.x)).mul(energy), active);
  const material = new MeshBasicNodeMaterial({side:DoubleSide});
  material.colorNode = varying(emission);

  // World coordinates keep the gradient seamless over instanced and baked
  // geometry. Use fragment interpolation along the full-height energy rod.
  const phase = positionWorld.y.mul(1.04).add(positionWorld.x.mul(.82))
    .add(positionWorld.z.mul(.51)).sub(clock.mul(1.18));
  const core = mix(vec3(.30,.79,1), spectrum(phase).mul(.27), active);
  const highlight = mix(vec3(.74,.94,1), spectrum(phase.add(1.05)).mul(.29), active);
  let initialized = false;
  return {
    material, core, highlight,
    tick(dt:number, change:number, us:boolean, reduced:boolean) {
      const on = Math.abs(change) >= .01;
      const colors = us ? (change > 0 ? spectra.usUp : spectra.usDown)
                        : (change > 0 ? spectra.domesticUp : spectra.domesticDown);
      const blend = reduced || !initialized ? 1 : 1-Math.exp(-dt*5);
      if (on) {
        for (let i=0;i<4;i++) stops[i].value.lerp(colors[i], active.value < .001 ? 1 : blend);
      }
      active.value += (Number(on)-active.value)*blend;
      strength.value += (Math.min(1,Math.abs(change)/3.5)-strength.value)*blend;
      if (!reduced) clock.value += dt*(.72+.64*strength.value);
      initialized = true;
    },
  };
}

// The insert, ceiling lamps and desk trim are cut in hall coordinates and
// joined by finish once. No new point lights, frame passes or screen meshes.
export function furnishAtrium(group:Group, maps:Atelier, pearl:MeshBasicNodeMaterial) {
  const batches=new Map<Finish,BufferGeometry[]>();
  const brass=new MeshStandardMaterial({color:0xeac287,metalness:.82,roughness:.27,envMapIntensity:1.45,emissive:0x49321d});
  const onyx=new MeshStandardMaterial({map:maps.verde??null,color:maps.verde?0xffffff:0x134041,roughness:.25,metalness:.12});
  // Marker for cool-white neutral lamps. They join the same light batch.
  const ice=new MeshStandardMaterial();
  const crest=new MeshStandardMaterial({map:maps.meridian??null,color:0xfff3db,roughness:.31,metalness:.28,
    emissiveMap:maps.meridian??null,emissive:0x897659});
  const braid=new MeshStandardMaterial({map:maps.brocade??null,color:0xdecdb6,roughness:.91});
  const materials=[brass,onyx,pearl,ice,crest,braid];
  let index=0;
  const add=(mat:Finish,g:BufferGeometry) => {
    if(mat===pearl || mat===ice) {
      g.computeBoundingBox();
      const centre=g.boundingBox!.getCenter(new Vector3());
      const phase=6*Math.atan2(centre.x,centre.z)+centre.y*.91+index*.19;
      const rate=.84+.32*((index*37)%53)/53;
      const count=g.attributes.position.count;
      const values=new Float32Array(count*3);
      for(let i=0;i<count;i++) {
        values[i*3]=phase;
        values[i*3+1]=rate;
        values[i*3+2]=mat===ice ? 1 : 0;
      }
      g.setAttribute('lamp',new Float32BufferAttribute(values,3));
      index++;
      mat=pearl;
    }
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

  // Interlaced champagne rails carry the crystal drops. Avoid the central
  // billboard volume and keep all pendants clear of the gallery walkways.
  for(const sign of [-1,1]){
    const points=Array.from({length:240},(_,i)=>{
      const a=tau*i/240, r=8.85+.72*Math.sin(12*a);
      const y=15.63-2.75*(.5+.5*Math.cos(12*a))+.19*Math.cos(a*24);
      return new Vector3(Math.sin(a)*r,y+.075+sign*.086,Math.cos(a)*r);
    });
    const curve=new CatmullRomCurve3(points,true);
    add(brass,new TubeGeometry(curve,480,.029,6,true));
  }
  for(let j=0;j<60;j++){
    const a=tau*j/60,r=8.85+.72*Math.sin(12*a);
    const y=15.63-2.75*(.5+.5*Math.cos(12*a))+.19*Math.cos(a*24);
    const h=j%5===0?.42:.22;
    box(brass,a,r,y-.105,.03,.21,.03);
    const gem=new OctahedronGeometry(1).scale(.11,h,.11).translate(0,y-.19-h,r).rotateY(a);
    gem.setIndex(Array.from({length:gem.attributes.position.count},(_,i)=>i));
    add(ice,gem);
  }
  // Recessed flutes and inset sconces frame the museum bays. The centre
  // of each art wall stays unlit so its original colours remain readable.
  for(const wall of FLOOR.artWalls){
    const height=(FLOOR.levels[wall.level]??19.14)-wall.y-1.32;
    for(const sign of [-1,1]){
      const a=(wall.t+sign*3.79)*rad;
      box(onyx,a,26.026,wall.y+.21+height/2,.24,height,.076);
      for(const dx of [-.10,.10]) box(brass,a,25.977,wall.y+.21+height/2,.019,height,.025,dx);
      box(brass,a,25.93,wall.cy,.12,1.17,.105);
      box(pearl,a,25.869,wall.cy,.058,1.017,.042);
      for(const h of [-.55,.55]) box(brass,a,25.863,wall.cy+h,.147,.035,.096);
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
  return {
    dispose() {
      for (const mesh of meshes) {group.remove(mesh);mesh.geometry.dispose();}
      materials.forEach(m=>m.dispose());
    },
  };
}
