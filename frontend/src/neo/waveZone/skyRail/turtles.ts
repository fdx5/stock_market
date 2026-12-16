import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { sheet, station, type DepthKit } from "./depthKit";

const tau=2*Math.PI;
// One continuous swim cycle for the body, foreflippers and steering fins.
export function turtles(kit:DepthKit) {
  const shell=sheet(54,28,(u,v)=>{
    const a=u*tau, r=Math.sin(v*Math.PI), x=r*Math.cos(a);
    return [x*.48,.15*Math.cos(v*Math.PI)+(v<.5 ? .053:0)*Math.cos(v*Math.PI),r*Math.sin(a)*.344*(1+.17*x)];
  });
  const head=sheet(32,18,(u,v)=>{
    const a=u*tau,r=Math.sin(Math.PI*v)**.48*(1-.48*Math.sin(Math.PI*v*1.44));
    return [.298+.421*v,.028+.065*v+.087*Math.cos(a)*r-.048*v**8,.088*r*Math.sin(a)];
  });
  const parts=[shell,head];
  for(const side of [-1,1]){
    for(const front of [true,false]){
      parts.push(sheet(20,24,(u,v)=>{
        const a=u*tau,r=Math.sin(Math.PI*v)**.64;
        return [front ? .264-.25*v*v+.115*r*Math.cos(a):-.256-.28*v+.08*r*Math.cos(a),
          -.048+.026*r*Math.sin(a)+.058*v*v,side*((front ? .185:.144)+(front ? .54:.226)*v)];
      }));
    }
    const eye=new THREE.SphereGeometry(.019,12,8);
    eye.translate(.648,.105,side*.098);parts.push(eye);
  }
  for(const [i,g] of parts.entries()){
    const uv=g.getAttribute("uv");
    const id=[0,1,2,3,4,2,3,4][i];
    for(let k=0;k<uv.count;k++)uv.setX(k,uv.getX(k)+2*id);
  }
  const shape=mergeGeometries(parts);
  parts.forEach(g=>g.dispose());
  const batch=kit.batch("hawksbill turtles",shape,`
    vec3 p=position;
    float phase=clock*(1.75+extent.w*.43)+extent.w*14.;
    if(uv.x>3.5 && uv.x<5.5){
      p.yz=rot(sign(p.z)*(.64*sin(phase-.86*uv.y)-.23)*uv.y)*p.yz;
      p.x+=.13*uv.y*cos(phase);
    }else if(uv.x>5.5 && uv.x<7.5)p.y+=.054*uv.y*sin(phase+.8);
    p.xy=rot(.128*sin(phase*.53))*p.xy;
    p.yz=rot(.18*cos(phase*.38))*p.yz;
    place(p,normal);
    wp.y+=.81*sin(phase*.52);
    wp.xz+=rot(anchor.w)*vec2(4.*sin(phase*.24),1.28*cos(phase*.21));`,`
    float plates(vec2 p){
      vec2 a=vec2(1.,1.73205);
      vec2 q=mod(p,a)-.5*a, r=mod(p-.5*a,a)-.5*a;
      vec2 f=abs(dot(q,q)<dot(r,r)?q:r);
      return max(f.x,dot(f,vec2(.5,.866025)));
    }
    void main(){
      float a=tex.x*6.283185, v=tex.y;
      vec3 n=normalize(cross(dFdx(wp),dFdy(wp)));
      vec3 view=normalize(eye-wp);
      vec3 noise=texture(noiseMap,tex*.8+seed).rgb;
      vec2 q=vec2(cos(a),sin(a))*sin(v*3.14159);
      float scute=plates(q*vec2(3.55,2.84)+noise.rg*.07);
      float edge=smoothstep(.43,.5,scute);
      float rings=pow(.5+.5*cos(53.*scute+noise.r*13.),2.);
      vec3 horn=mix(vec3(.064,.044,.017),vec3(.63,.34,.053),noise.b)*(.66+.29*rings);
      vec3 c=mix(horn,vec3(.78,.63,.31),edge);
      if(v>.5)c=mix(vec3(.84,.76,.52),horn,edge*.63);
      if(tex.x>1.5){
        float scale=plates(tex*vec2(16.,9.)+noise.rg*.26);
        c=mix(vec3(.057,.113,.064),vec3(.84,.81,.55),smoothstep(.29,.448,scale));
        if(tex.x<3.5 && cos(a)<-.1)c=mix(c,vec3(.63,.58,.36),.72);
      }
      if(tex.x>7.5)c=vec3(.021,.008,.004)+.81*shine(n,wp);
      float rim=pow(sat(1.-abs(dot(n,view))),3.);
      o=vec4(c*(.37+.53*sat(n.y)+.54*caustic(wp))+vec3(.31,.56,.72)*(.44*rim+.71*shine(n,wp)),1.);
    }`);
  for(const [s,x,y,a,l,seed] of [
    [14792,14,4,2.66,4.7,.2],[14815,19,8,2.81,3.3,.46],[14845,-15,-3,.32,3.7,.07],
    [15442,-13,4,.45,4.1,.94],[15478,-21,6,.62,2.6,.69],
  ]){
    const f=station(s);
    batch.put(s,f.at(x,y),f.angle+a,l,l,l,[1,1,1],seed);
  }
  batch.finish();
}
