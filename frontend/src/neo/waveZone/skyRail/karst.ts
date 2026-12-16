import * as THREE from "three";
import {randomStream, sheet, station, type DepthKit} from "./depthKit";

// Form complete arches and eroded, lobed pillars in a local plane. They
// have independent silhouettes and overhangs instead of following the rail.
export function karst(kit:DepthKit, material:THREE.ShaderMaterial) {
  const rnd=randomStream(304938);
  const tau=2*Math.PI;
  function formation(s:number,fn:(u:number,v:number)=>number[],span:number) {
    const g=sheet(kit.mobile?32:64,kit.mobile?42:84,fn);
    const uv=g.getAttribute("uv");
    const along=new THREE.BufferAttribute(new Float32Array(uv.count),1);
    for(let i=0;i<along.count;i++)along.setX(i,s+(uv.getY(i)-.5)*span);
    g.setAttribute("along",along);
    kit.add("karst",g,material,s-span*.5,s+span*.5);
  }
  function stack(s:number,x:number,base:number,top:number,r:number,tilt:number) {
    const f=station(s),phase=rnd()*tau;
    formation(s,(u,v)=>{
      const a=u*tau;
      const skirt=1.8*Math.exp(-v*8)+1.54*Math.exp((v-1)*14);
      const layers=.072*Math.sin(v*57+Math.sin(a*4))+.039*Math.cos(v*101+a*3);
      const folds=.116*Math.cos(7*a+phase+3*v)+.063*Math.cos(13*a+phase);
      const bulge=.18*Math.sin(phase+v*11)+.11*Math.cos(phase+v*23);
      const cap=s<16000 ? Math.min(1,Math.sqrt(1-v)*2.3)*(1-.66*v**3) : 1;
      const rad=r*(.89+folds+layers+bulge+skirt)*cap;
      const p=f.at(x+rad*Math.cos(a)+tilt*v+2*Math.sin(v*8+phase),base+v*(top-base)+cap*1.4*Math.sin(a*3+v*18));
      const forward=rad*Math.sin(a)+r*.29*Math.sin(phase+v*6);
      p.x-=f.x.z*forward;p.z+=f.x.x*forward;
      return p.toArray();
    },r*3.5);
  }
  function bridge(s:number,span:number,base:number,rise:number,thickness:number,tilt:number){
    const f=station(s);
    formation(s,(u,v)=>{
      const a=u*tau,t=(v-.5)*Math.PI;
      const rock=thickness*(1+.19*Math.cos(v*27+a*3)+.085*Math.sin(v*128+a*9)+.082*Math.sin(14*a+80*v)+.17*Math.sin(a*6+v*6));
      const x=Math.sin(t)*(span+Math.cos(a)*rock);
      const p=f.at(x,base+Math.cos(t)*(rise+Math.cos(a)*rock)+1.8*Math.sin(v*13));
      const depth=rock*Math.sin(a)*1.2+tilt*Math.sin(t);
      p.x-=f.x.z*depth;p.z+=f.x.x*depth;
      return p.toArray();
    },Math.abs(tilt)*2+thickness*3);
  }
  // Distant seamounts and the broken limestone saddle into the kelp pass.
  for(const sign of [-1,1])for(let i=0;i<8;i++){
    const s=14960+54*i+32*rnd();
    stack(s,sign*(62+69*rnd()),-125,-28+rnd()*49,7+rnd()*12,sign*6);
  }
  bridge(15419,34,-17,39,7,-14);
  for(let i=0;i<7;i++){
    stack(15567+i*23,-33-i*2,-135,18+rnd()*17,6+4*rnd(),-6);
  }
  bridge(15478,51,-28,62,9,26);
  for(let i=0;i<10;i++){
    const side=i%2?1:-1;
    stack(15755+24*i,side*(40+32*rnd()),-171,-28+rnd()*32,5+rnd()*8,side*9);
  }
  // The lagoon has a single enormous span high across the water and
  // offset banks of fluted limestone stretching up to the ceiling.
  bridge(16565,92,-76,134,12,46);
  bridge(16762,68,-95,131,8,-49);
  for(const [s,x,r,lean] of [
    [16409,-68,13,-12],[16455,91,15,-21],[16472,57,6,7],[16533,-46,7,-8],
    [16561,102,16,13],[16594,-103,21,14],[16629,41,6,15],[16657,-78,16,5],
    [16700,-48,8,-19],[16726,94,14,-2],[16772,-69,9,3],
  ]) stack(s,x,-127,167,r,lean);
  bridge(17184,44,-38,72,9,24);
  stack(17279,-32,-23,88,7,-6);
  stack(17302,35,-22,85,9,-8);
}
