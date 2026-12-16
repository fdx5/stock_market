import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { caveExit, caveMouth, diveIn, randomStream, sheet, station, type DepthKit } from "./depthKit";

const tau=Math.PI*2;
const additive={transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.FrontSide};
const billboard=`
  place(vec3(0.),normal);
  vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
  vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
  wp+=(right*position.x+up*position.y)*max(extent.x,3.*distance(eye,anchor.xyz)/pixels);
`;
const flutter=`
  float beat=clock*(1.4+seed*.42)+seed*47.;
  wp+=vec3(1.26*cos(beat),.71*sin(beat*1.43)+.12*sin(beat*4.),1.23*sin(beat*.93));
`;
export function lanterns(kit:DepthKit){
  const rnd=randomStream(492724);
  const wing=sheet(28,12,(u,v)=>{
    const x=2*u-1, t=Math.abs(x);
    const outline=Math.sin(Math.PI*v)**.46*(.72+.34*Math.cos(v*7.6-1.9)+.045*Math.sin(v*24));
    return [x*outline,.56*t*t-.14*v,(v-.48)*(.47+.78*t)+t*.09];
  });
  const body=sheet(7,10,(u,v)=>{
    const r=.076*Math.sin(v*Math.PI)**.51;
    return [r*Math.cos(u*tau),r*Math.sin(u*tau),v*.86-.4];
  });
  const uv=body.getAttribute("uv");
  for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)+2);
  const mothShape=mergeGeometries([wing,body]);
  wing.dispose();body.dispose();
  const moth=kit.batch("lantern moths",mothShape,`
    vec3 p=position;
    float flap=clock*(13.+extent.w*6.)+extent.w*31.;
    p.xy=rot(sign(p.x)*(.85*sin(flap)-.36))*p.xy;
    p.yz=rot(.72+.5*sin(flap*.13))*p.yz;
    place(p,normal);
    ${flutter}`,`
    void main(){
      float x=abs(tex.x*2.-1.);
      float pulse=.84+.16*sin(clock*3.2+seed*14.);
      float silk=pow(.5+.5*cos(tex.y*56.+x*6.4),6.);
      float spots=smoothstep(.71,.87,x)*smoothstep(.56,.94,cos(tex.y*51.));
      float ocellus=length((vec2(x,tex.y)-vec2(.68,.28))*vec2(.77,1.5));
      vec3 c=tint*(.23+silk*.42+spots*2.1+1.4*pow(x,6.));
      c=mix(c,vec3(.015,.018,.061),1.-smoothstep(.043,.07,ocellus));
      c+=vec3(.81,.97,1.)*exp(-68.*abs(ocellus-.082));
      if(tex.y>1.) c=mix(tint*5.,vec3(.064,.041,.092),smoothstep(2.26,2.53,tex.y));
      o=vec4(c*pulse,1.);
    }`);
  const glimmer=kit.batch("wing light",new THREE.PlaneGeometry(),billboard+flutter,`
    void main(){
      float r=length(tex-.5)*2.;
      float power=exp(-5.*r)*(1.-smoothstep(.68,1.,r));
      float pulse=.69+.31*cos(clock*2.2+seed*27.);
      o=vec4(tint*power*pulse*(1.-smoothstep(20.,76.,distance(wp,eye))),1.);
    }`,additive,9);
  const dust=kit.batch("suspended life",new THREE.PlaneGeometry(),billboard+`
    float age=clock*(.64+seed*.8)+seed*149.;
    wp+=vec3(.71*sin(age),1.6*sin(age*.31),.43*cos(age*.85));`,`
    void main(){
      float r=length(tex-.5)*2., d=distance(eye,wp);
      float pulse=.53+.47*sin(clock*1.95+seed*276.);
      float g=exp(-r*6.5)*1.36+(1.-smoothstep(.03,.16,r))*3.;
      float bubble=exp(-abs(r-.74)*15.)*(.25+tex.y*.42);
      float power=mix(bubble*.56+g*.18,g*pulse,cave);
      o=vec4(tint*power*(1.-smoothstep(26.,69.,d))*smoothstep(2.,5.,d),1.);
    }`,additive,8);
  for(let s=diveIn;s<caveExit;s+=kit.mobile ? .82 : .38){
    const f=station(s), side=(rnd()<.5?1:-1), dark=s>caveMouth;
    const t=rnd(), c=dark?(t>.65?[.22,.83,1.5]:[1.84,1.24,.23]):[.31,.81,1.2];
    const x=side*(7.8+12*rnd()), y=-9+rnd()*25;
    const p=f.at(x,y), r=(dark ? .11 : .052)+rnd()**3*(dark ? .72 : .31);
    dust.put(s,p,0,r,r,r,c,rnd());
    if(dark && (s<16301 || s>17045) && rnd()<.46+.34*Math.cos(s*.082)){
      const scale=.16+rnd()**2*.38, seed=rnd(), a=rnd()*tau;
      const h=f.at(side*(8.6+rnd()*7),1.2+Math.sin(s*.12)*4+(rnd()-.5)*10);
      moth.put(s,h,a,scale,scale,scale,c,seed);
      glimmer.put(s,h,a,scale*5,1,1,c,seed);
    }
  }
  for(const b of [moth,glimmer,dust])b.finish();
  medusae(kit);
}

function medusae(kit:DepthKit){
  const rnd=randomStream(695331);
  const pulse=`
    float beat=clock*(1.87+.42*extent.w)+extent.w*15.;
    vec3 p=position;
    float h=max(0.,-p.y);
    p.xz*=1.+.11*sin(beat-p.y*1.61);
    p.y*=1.-.11*sin(beat);
    p.x+=.17*h*sin(beat*.8+h*1.32);
    p.z+=.14*h*cos(beat*.75+h*1.8);
    place(p,normal);
    wp.y+=.43*cos(beat)+.69*sin(beat*.38);`;
  const bell=sheet(40,15,(u,v)=>{
    const a=tau*u,t=1.93*v;
    const r=Math.sin(t)*(1+.034*Math.sin(12*a));
    return [r*Math.cos(a),Math.cos(t)*.82+.058*v*v*Math.sin(12*a),r*Math.sin(a)];
  });
  const comb=kit.batch("moon jellies",bell,pulse,`
    void main(){
      vec3 n=normalize(cross(dFdx(wp),dFdy(wp)));
      float rim=pow(1.-abs(dot(n,normalize(eye-wp))),2.);
      float nerve=pow(.5+.5*cos(tex.x*75.398),13.);
      float lace=smoothstep(.94,.99,tex.y);
      float core=exp(-4.*tex.y);
      float glint=pow(.5+.5*sin(tex.x*150.796+tex.y*7.),5.)*smoothstep(.79,.94,tex.y);
      vec3 c=tint*(.27+.48*nerve+1.36*rim+1.3*lace+core*2.)+vec3(.42,.68,1.)*(glint+rim*.5);
      o=vec4(c,(.34+.4*rim+.24*lace)*(1.-smoothstep(30.,92.,distance(wp,eye))));
    }`,{transparent:true,depthWrite:false,forceSinglePass:true},7);
  const arms=Array.from({length:14},(_,i)=>sheet(3,20,(u,v)=>{
    const a=i*tau/14, t=u*tau;
    const w=(i%3===0?.098:.038)*(1-.86*v);
    const r=(i%3===0?.34:.79)+.09*Math.cos(v*10+a);
    return [r*Math.cos(a)+w*Math.sin(t)+v*.24*Math.sin(v*12+a),-.14-v*(1.2+(i%5)*.48),r*Math.sin(a)+w*Math.cos(t)+.21*v*Math.cos(v*15+a)];
  }));
  const frills=kit.batch("trailing filaments",mergeGeometries(arms),pulse,`
    void main(){
      float d=distance(wp,eye);
      float k=(1.-tex.y)*(.74+.25*cos(tex.y*130.+clock*2.));
      o=vec4(tint*(.31+k)*(1.-smoothstep(24.,73.,d)),1.);
    }`,additive,6);
  arms.forEach(g=>g.dispose());
  for(const start of [15678,15736,15794,15848,15953,16002]){
    const side=Math.sin(start*.05)>.0 ? 1 : -1;
    for(let j=0;j<18;j++){
      const s=start+rnd()*52, f=station(s), l=.64+rnd()**2*3.4;
      const pos=f.at(side*(13+rnd()*21),-13+rnd()*37), a=rnd()*tau, k=rnd();
      const tint=j%3===1?[.38,1.56,2.3]:[1.64,.21,1.07];
      for(const b of [comb,frills]) b.put(s,pos,a,l,l,l,tint,k);
    }
  }
  comb.finish();frills.finish();
}
