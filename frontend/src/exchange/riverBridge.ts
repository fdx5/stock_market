import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Group,
  Mesh, Quaternion, Vector3,
} from "three";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { attribute, float, mix, mod, positionLocal, positionWorld, sin, smoothstep, varying, vec3 } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// All dimensions are in atrium metres. Two cable planes, a box girder, a
// divided carriageway and flared concrete feet sit outside the actual glazing.
// Bake directional light into shared indexed geometry, no extra shadow maps.
export function buildRiverBridge(parent: Group, time: Node<'float'>, gold: Node<'float'>, night: Node<'float'>) {
  const root = new Group();
  root.name = "River / cable-stayed crossing";
  root.position.set(0, -6, -43);
  root.rotation.y = -.085;
  parent.add(root);
  const concrete = 0x9eafbb, steel = 0xd6e1ea, edge = 0x557185, trim = 0xc38b48;
  const amber = 0xffac46, pearl = 0xc0eeff;
  const axis = new Vector3(0,1,0), sun = new Vector3(.54,.76,.39).normalize();
  const delta = new Vector3(), q = new Quaternion(), normal = new Vector3();
  const block = new BoxGeometry(), unit = new CylinderGeometry(1,1,1,5);
  const pieces: BufferGeometry[] = [];
  const put = (g:BufferGeometry, paint:number, glow=0) => {
    const rgb = new Color(paint);
    const count = g.attributes.position.count;
    const colors = new Float32Array(count*4);
    for (let i=0;i<count;i++) {
      normal.fromBufferAttribute(g.attributes.normal,i);
      const shade = glow ? 1 : .35 + .18*normal.y + .91*Math.max(0,normal.dot(sun));
      colors[i*4] = rgb.r*shade;
      colors[i*4+1] = rgb.g*shade;
      colors[i*4+2] = rgb.b*shade;
      colors[i*4+3] = glow;
    }
    // Shading is baked above. Skip unused attributes in the merged GPU buffers.
    g.deleteAttribute("normal");
    g.deleteAttribute("uv");
    g.setAttribute("finish",new BufferAttribute(colors,4));
    pieces.push(g);
  };
  function box(x:number,y:number,z:number,w:number,h:number,d:number,color:number,glow=0) {
    put(block.clone().scale(w,h,d).translate(x,y,z), color, glow);
  }
  function strut(x:number,y:number,z:number, u:number,v:number,w:number, r:number,color:number,round=false,glow=0) {
    const len=delta.set(u-x,v-y,w-z).length();
    q.setFromUnitVectors(axis,delta.normalize());
    const g=(round?unit:block).clone().scale(r,len,r).applyQuaternion(q).translate((x+u)/2,(y+v)/2,(z+w)/2);
    put(g,color,glow);
  }
  const merge = () => {
    const geometry=mergeGeometries(pieces);
    for (const g of pieces) g.dispose();
    pieces.length=0;
    return geometry;
  };

  box(0,3.20,0,86,.44,2.96,0x344959);
  box(0,3.47,0,86,.10,3.44,0x363d47);
  box(0,3.58,0,86,.12,.064,concrete);
  for (const s of [-1,1]) {
    box(0,3.08,s*1.49,86,.12,.075,edge);
    box(0,3.43,s*1.69,86,.16,.10,steel);
    box(0,3.54,s*1.69,86,.038,.05,pearl,.58);
    box(0,3.67,s*1.665,86,.031,.04,steel);
    box(0,3.526,s*1.32,86,.008,.036,steel);
    for(let i=-42;i<=42;i++){
      box(i,3.59,s*1.665,.034,.17,.034,edge);
      box(i,3.527,s*.69,.48,.008,.025,steel);
      strut(i,3.07,s*1.49,i+.45,3.41,s*1.49,.055,concrete);
      strut(i+.45,3.41,s*1.49,i+1,3.07,s*1.49,.055,concrete);
    }
    for(let i=-40;i<=40;i+=4) {
      strut(i,3.54,s*1.46,i,4.33,s*1.42,.045,edge);
      strut(i,4.33,s*1.42,i,4.45,s*1.06,.034,steel);
      box(i,4.435,s*1.04,.085,.05,.22,amber,1.4);
    }
  }
  for (const x of [-39,-31,-20,20,31,39]) {
    const main=Math.abs(x)===20;
    const w=main?1.85:1.04;
    box(x,.20,0,w+.39,.40,main?5.3:3.05,0x3d5668);
    box(x,1.40,0,w,2.14,main?4.76:2.34,concrete);
    box(x,2.80,0,w+.16,.37,main?4.96:3.04,edge);
    for(const s of [-1,1]) {
      strut(x,1.94,s*.83,x,2.76,s*1.54,.63,concrete);
      box(x,.465,s*(main?2.39:1.18),w,.07,.04,trim);
    }
    if (!main) continue;
    // Raked pylons carry two rows of cable anchors above the roadway.
    for(const s of [-1,1]){
      const z=(y:number)=>s*(2.05-(y-2.94)*.112);
      strut(x,2.94,z(2.94),x,16.9,z(16.9),.66,steel);
      strut(x,3.07,z(3.07)+s*.337,x,16.9,z(16.9)+s*.337,.23,edge);
      strut(x,3.08,z(3.08)+s*.46,x,16.89,z(16.89)+s*.46,.045,pearl,false,.86);
      for(const dir of [-1,1]) for(let j=0;j<14;j++){
        const h=9.13+j*.51, end=x+dir*(2.59+j*1.226);
        strut(x+dir*.30,h,z(h),end,3.63,s*1.60,.033,steel,true);
        box(end,3.65,s*1.60,.18,.16,.14,edge);
        box(end,3.75,s*1.60,.093,.047,.09,amber,.84);
      }
    }
    box(x,8.56,0,.56,.41,2.95,edge);
    box(x,8.49,0,.59,.064,2.91,amber,.66);
    box(x,16.79,0,.78,.42,1.84,trim);
    box(x,17.07,0,.54,.16,1.23,pearl,.95);
    box(x,17.37,0,.07,.50,.07,edge);
    box(x,17.66,0,.12,.11,.12,0xff2a12,2);
  }
  const body = merge();
  // Keep all traffic in one draw. Offset the two lanes in the vertex shader.
  const origins: number[] = [];
  for(const s of [-1,1]) for(let i=0;i<14;i++){
    const x=-39+i*5.85+Math.sin(i*7.9+s)*1.35, z=(i%3===0?.39:1.02)*s;
    const first = pieces.length;
    const paint=[0xf4eee4,0x1e384c,0x9eaebc,0xaa4a31,0x45505e][i%5];
    box(x,3.65,z,.68,.15,.266,paint);
    box(x-.03*s,3.77,z,.38,.104,.235,0x2a4254);
    box(x-.03*s,3.83,z,.30,.022,.23,paint);
    box(x+.34*s,3.66,z,.035,.057,.227,0xffe8bf,1.55);
    box(x-.34*s,3.66,z,.035,.05,.23,0xff1708,1.7);
    for(let j=first;j<pieces.length;j++) {
      for(let k=0;k<pieces[j].attributes.position.count;k++) origins.push(x,z);
    }
  }
  const cars = merge();
  cars.setAttribute("origin",new BufferAttribute(new Float32Array(origins),2));
  block.dispose();
  unit.dispose();
  const surface=attribute<'vec4'>("finish","vec4");
  const lighting=mix(mix(vec3(.93,1,1.09),vec3(1.27,.72,.41),gold),vec3(.09,.18,.38),night);
  const power=gold.mul(1.75).add(night.mul(4.6)).add(.55);
  const lit=varying(surface.rgb.mul(lighting.add(surface.a.mul(power))));
  const fade = smoothstep(35,43,positionWorld.x.abs());
  const material = new MeshBasicNodeMaterial();
  material.colorNode = lit;
  const traffic = new MeshBasicNodeMaterial();
  traffic.colorNode = lit;
  const origin = attribute<'vec2'>("origin","vec2");
  const speed = origin.y.sign().mul(origin.y.abs().mul(.45).add(1.16));
  const dx = mod(origin.x.add(time.mul(speed)).add(42),84).sub(42).add(positionLocal.x.sub(origin.x));
  traffic.positionNode = vec3(dx,positionLocal.yz);

  // The mirrored mesh reuses the original buffers. Ripple the reflection only,
  // leaving the bridge, pier waterline and nearby verticals completely stable.
  const mirror = new MeshBasicNodeMaterial({transparent:true, depthWrite:false});
  const ripple = sin(positionLocal.y.mul(31).add(time.mul(1.85)).add(positionLocal.x.mul(3.6)));
  const sway = ripple.mul(smoothstep(0,4,positionLocal.y)).mul(.14);
  mirror.positionNode = vec3(positionLocal.x.add(sway),positionLocal.y,positionLocal.z.add(sway));
  mirror.colorNode = lit.mul(vec3(.58,.78,.94));
  mirror.opacityNode = float(.37).sub(smoothstep(0,12,positionLocal.y).mul(.34))
    .mul(sin(positionWorld.y.mul(36).add(time.mul(2.1)).add(positionWorld.x)).mul(.34).add(.66))
    .mul(float(1).sub(fade));
  const reflection = new Mesh(body,mirror);
  reflection.scale.y=-1;
  reflection.renderOrder=-10;
  root.add(new Mesh(body,material),new Mesh(cars,traffic),reflection);
  return {
    dispose() {
      parent.remove(root);
      body.dispose(); cars.dispose();
      material.dispose(); mirror.dispose(); traffic.dispose();
    },
  };
}
