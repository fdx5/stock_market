import * as THREE from "three";
import { air } from "./air";
import { frameAt, progressAt } from "./route";
import type { loadLand } from "./land";

export const diveIn = progressAt(248.05).s, caveMouth = progressAt(290).s, caveExit = progressAt(330).s;
export const diveOut = progressAt(332.78).s;
export const smooth = THREE.MathUtils.smoothstep;
export const enclosure = (s: number) => smooth(s, caveMouth - 45, caveMouth + 20) * (1 - smooth(s, caveExit - 30, caveExit + 16));
// Surveyed sections in metres. Use smooth shoulders so changes in scale
// are continuous from both the cabin and the rear-facing exterior view.
const span = (s:number,a:number,b:number,c:number,d:number) => smooth(s,a,b)*(1-smooth(s,c,d));
export const ocean = (s:number) => span(s,14848,14996,15368,15544);
export const trench = (s:number) => span(s,15500,15621,15917,16072);
export const hall = (s:number) => span(s,16292,16402,16750,16872);
export const throat = (s:number) => span(s,16122,16178,16282,16353);
export const geode = (s:number) => span(s,16816,16908,17000,17098);
export const grove = (s:number) => span(s,17027,17148,17295,17442);
export const lakeDepth = (s:number,y:number) => {
  // The train dips to the lake, whose surface stays level across the hall.
  const water=span(s,16306,16426,16746,16868);
  return (15.3-3*grove(s))*(1-water)+(y+122)*water;
};
export const floorDepth = (s:number) => 18+2.3*Math.sin(s*.031)+1.2*Math.sin(s*.069)
  +93*ocean(s)+144*trench(s)+88*hall(s)-3*throat(s);

// Anchor habitats in metres along the tube, with a level lateral axis.
export function station(s: number) {
  const frame = frameAt(s, new THREE.Matrix4(), 0);
  const p = new THREE.Vector3().setFromMatrixPosition(frame);
  const x = new THREE.Vector3().setFromMatrixColumn(frame, 0);
  return { p, x, angle: Math.atan2(x.z, x.x),
    at: (side: number, up: number) => new THREE.Vector3(p.x+x.x*side, p.y+up, p.z+x.z*side) };
}
export function randomStream(seed: number) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
}

export function sheet(nx: number, ny: number, at: (u: number, v: number) => number[]) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j=0; j<=ny; j++) for (let i=0; i<=nx; i++) {
    const u=i/nx, v=j/ny, k=j*(nx+1)+i;
    pos.push(...at(u,v)); uv.push(u,v);
    if (i && j) idx.push(k-nx-2,k-nx-1,k,k-nx-2,k,k-1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export const deepCommon = `
uniform sampler2D noiseMap;
uniform float clock, passage, cave, pixels;
uniform vec3 eye;
uniform vec3 skylight[3];
// Vertical distance to each sun shaft is measured along its fixed axis.
vec2 shaftOffset(vec3 p,vec3 source){
  return (p.xz-source.xz)-vec2(.28,-.16)*(p.y-source.y);
}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float sat(float v){return clamp(v,0.,1.);}
vec3 lamp(float s){
  vec3 col=mix(vec3(.052,.36,1.),vec3(.034,.99,.69),smoothstep(16270.,16416.,s));
  col=mix(col,vec3(.66,.077,1.),smoothstep(16708.,16895.,s));
  col=mix(col,vec3(.022,.79,.63),smoothstep(17000.,17145.,s));
  return mix(col,vec3(1.,.48,.115),smoothstep(17218.,17384.,s));
}
`;
const deepLight = `
float caustic(vec3 w){
  vec2 uv=(w.xz-w.y*vec2(.42,.23))*.007;
  uv+=texture(noiseMap,uv*.46-clock*.001).rg*.19;
  vec2 curl=texture(noiseMap,uv*1.8+clock*.004).rg-.5;
  float a=texture(noiseMap,uv+curl*.123+clock*vec2(.002,-.003)).a;
  float b=texture(noiseMap,rot(.83)*uv*1.42-curl*.058+clock*.002).a;
  return pow(max(0.,1.-abs(a-b)*3.),5.);
}
float shine(vec3 n,vec3 w){
  vec3 h=normalize(normalize(vec3(.38,.82,.17))+normalize(eye-w));
  return pow(sat(dot(n,h)),37.);
}
`;
const instanced = `
in vec4 anchor, extent, dye;
out vec3 wp,wn,tint; out vec2 tex; out float seed,stationS;
void place(vec3 p,vec3 n){
  vec3 q=p*extent.xyz;
  q.xz=rot(anchor.w)*q.xz;
  wp=q+anchor.xyz;
  wn=n/extent.xyz;
  wn.xz=rot(anchor.w)*wn.xz;
  wn*=inversesqrt(max(dot(wn,wn),1e-12));
  tex=uv; tint=dye.rgb; seed=extent.w; stationS=dye.a;
}
`;

export function depthKit(scene: THREE.Scene, land: Awaited<ReturnType<typeof loadLand>>, mobile: boolean) {
  const passage = {value:0}, cave = {value:0}, pixels = {value:1};
  const skylight = {value:[station(16478).at(11,104),station(16596).at(-2,102),station(16714).at(59,98)]};
  const uniforms = {skylight,clock:air.clock,noiseMap:air.noiseMap,eye:air.eye,rocks:{value:land.surfaces},passage,cave,pixels};
  const batches: {mesh:THREE.Mesh; start:number; end:number}[]=[];
  const materials = new Set<THREE.ShaderMaterial>();
  const geometries = new Set<THREE.BufferGeometry>();
  function material(vertex:string, fragment:string, options:THREE.ShaderMaterialParameters={}) {
    const mat = new THREE.ShaderMaterial({
      glslVersion:THREE.GLSL3,side:THREE.DoubleSide,uniforms,
      vertexShader:deepCommon+vertex,fragmentShader:deepCommon+deepLight+"out vec4 o;\n"+fragment,...options,
    });
    materials.add(mat);
    return mat;
  }
  function add(name:string,g:THREE.BufferGeometry,mat:THREE.ShaderMaterial,start:number,end:number,order=0) {
    const mesh = new THREE.Mesh(g,mat);
    mesh.name="Sky Rail "+name; mesh.layers.set(mat.transparent ? 2 : 1); mesh.renderOrder=order; mesh.frustumCulled=true;
    scene.add(mesh); geometries.add(g);
    batches.push({mesh,start,end});
  }
  // Share one indexed shape per species. Each 100 m cell has its own instance buffer.
  function batch(name:string, shape:THREE.BufferGeometry, vertex:string, fragment:string, options:THREE.ShaderMaterialParameters={},order=0) {
    const mat=material(instanced+"void main(){"+vertex+"\ngl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}",
      "in vec3 wp,wn,tint; in vec2 tex; in float seed,stationS;\n"+fragment,options);
    const bins=new Map<number,number[]>();
    const span=100;
    geometries.add(shape);
    return {
      put(s:number,p:THREE.Vector3,angle:number,w:number,h:number,d:number,colour:number[],seed:number) {
        const k=Math.floor(s/span);
        let list=bins.get(k);
        if(!list){ list=[];bins.set(k,list); }
        list.push(p.x,p.y,p.z,angle,w,h,d,seed,...colour,s);
      },
      finish(){
        for(const [i,data] of bins) {
          const g = new THREE.InstancedBufferGeometry();
          g.setIndex(shape.index);
          for(const [k,a] of Object.entries(shape.attributes)) g.setAttribute(k,a);
          const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(data),12);
          ["anchor","extent","dye"].forEach((k,j)=>g.setAttribute(k,new THREE.InterleavedBufferAttribute(buffer,4,j*4)));
          // Bound the animated instances, including swimming and tendrils.
          // The base geometry alone is at the origin, outside the view.
          const box=new THREE.Box3(), point=new THREE.Vector3();
          let pad=0;
          for(let n=0;n<data.length;n+=12) {
            box.expandByPoint(point.fromArray(data,n));
            pad=Math.max(pad,4*Math.max(data[n+4],Math.abs(data[n+5]),data[n+6])+8);
          }
          g.boundingSphere=box.expandByScalar(pad).getBoundingSphere(new THREE.Sphere());
          g.instanceCount=data.length/12;
          add(name,g,mat,i*span,(i+1)*span,order);
        }
        bins.clear();
      }
    };
  }
  return {mobile,uniforms,material,add,batch,
    update(s:number,height:number,fov:number) {
      passage.value=s;cave.value=enclosure(s);pixels.value=height/(2*Math.tan(fov*Math.PI/360));
      for(const {mesh,start,end} of batches) mesh.visible=s>=start-302 && s<=end+302;
    },
    dispose(){
      for(const {mesh} of batches) scene.remove(mesh);
      for(const g of geometries) g.dispose();
      for(const mat of materials) mat.dispose();
    }};
}
export type DepthKit = ReturnType<typeof depthKit>;
