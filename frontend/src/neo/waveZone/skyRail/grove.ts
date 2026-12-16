import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";
import {randomStream, sheet, station, type DepthKit} from "./depthKit";
import {ledge, roof} from "./grotto";

const tau=2*Math.PI;

export function garden(kit:DepthKit) {
  const rnd=randomStream(431536);
  // A translucent cap with radial gills, a rolled edge and a flared root.
  const cap=sheet(kit.mobile?32:64,20,(u,v)=>{
    const a=tau*u;
    const r=Math.sin(v*Math.PI)**.68*(1+.048*Math.sin(a*6)+.026*Math.sin(a*11));
    const y=v<.5 ? 1.24-.27*v-.28*v*v : 1.035+.067*(v-.5);
    return [r*Math.cos(a),y+.023*r*Math.cos(a*4),r*Math.sin(a)];
  });
  const stalk=sheet(12,16,(u,v)=>{
    const r=.088+.18*Math.exp(-v*8)+.24*Math.exp((v-1)*11);
    return [Math.cos(u*tau)*r,v*1.102,Math.sin(u*tau)*r];
  });
  const uv=stalk.getAttribute("uv");
  for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)+2);
  const canopy=kit.batch("phosphor garden",mergeGeometries([cap,stalk]),`
    vec3 p=position;
    p.x+=.24*sin(p.y*3.+extent.w*15.);
    p.y+=.053*p.x*sin(extent.w*42.);
    place(p,normal);`,`
    void main(){
      float a=tex.x*6.283185, h=tex.y;
      float pulse=.8+.2*sin(stationS*.145+clock*1.7+seed);
      vec3 n=wn*inversesqrt(max(dot(wn,wn),.0001));
      float rim=pow(sat(1.-abs(dot(n,normalize(eye-wp)))),3.);
      vec3 grain=texture(noiseMap,wp.xz*.12+wp.y*.013).rgb;
      float ray=pow(.5+.5*sin(74.*a+grain.r*5.),4.);
      float ribs=pow(.5+.5*sin(28.*a+sin(9.*h)),3.);
      vec3 c;
      if(h>1.){
        float hot=smoothstep(2.3,3.,h);
        c=mix(vec3(.008,.038,.059),tint*.38,hot)*(.64+.41*ribs+.36*grain.r);
      }else{
        float gill=smoothstep(.44,.52,h);
        float edge=exp(-abs(h-.49)*31.);
        float spots=smoothstep(.72,.86,grain.b);
        float scales=texture(noiseMap,wp.xz*.26).a;
        spots*=.36+1.35*scales;
        float lum=mix(.041+.39*spots+.073*ray,.25+.37*ray+.28*ribs,gill);
        c=tint*(lum+edge*1.26+ribs*.064+grain.g*.13)*pulse;
        c+=vec3(.39,.78,.67)*(spots*edge+.53*rim+.28*shine(n,wp));
      }
      o=vec4(min(c,vec3(3.8)),1.);
    }`);
  cap.dispose();stalk.dispose();
  for(let i=0;i<38;i++){
    const s=17080+rnd()*261,side=i%2===0?-1:1;
    const x=side*(15+rnd()*14),height=6+rnd()**2*23;
    const colour=i%4===0?[1.6,.41,.096]:i%4===1?[.24,.73,1.5]:[.092,1.41,.63];
    for(let j=0;j<(kit.mobile?4:7);j++){
      const t=s+9*(rnd()-.5),dx=x+(rnd()-.5)*6;
      const base=ledge(t,dx)-3.6;
      const h=j===0?height:height*(.24+rnd()*.39);
      const r=Math.min(Math.abs(dx)-8,h*(.18+.14*rnd()));
      canopy.put(t,station(t).at(dx,base),rnd()*tau,r,h,r,colour,rnd());
    }
  }
  canopy.finish();
  const tendril=kit.batch("hanging vines",sheet(6,38,(u,v)=>[Math.sin(u*tau),-v,Math.cos(u*tau)]),`
    place(position,normal);
    float t=extent.w*32.+uv.y*extent.y*.4;
    wp.xz+=vec2(.52*sin(t),.27*cos(t*.72))+.4*uv.y*sin(clock*.63+t*.27);
    tex.y*=extent.y;`,`
    void main(){
      float lights=pow(.5+.5*sin(5.6*tex.y+seed*55.),9.);
      o=vec4(tint*(.08+lights*(.7+.39*sin(clock*.84+tex.y*.44))),1.);
    }`);
  for(let i=0;i<224;i++){
    const s=17098+rnd()*193,f=station(s);
    const x=(i%2?1:-1)*(11+20*rnd()),top=roof(s)+6;
    const l=top-8-26*rnd()+5*Math.sin(s*.12);
    const r=.041+.112*rnd();
    tendril.put(s,f.at(x,top),0,r,l,r,[.12,1.25,.54],rnd());
  }
  tendril.finish();
}
