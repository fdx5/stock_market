import * as THREE from 'three';
import type {TunnelRoute} from './tunnelRoute';
/** Station and cross-section are in metres, including at bends. Lighting
 * is integrated analytically so distant lamps need no per-light passes. */
export function tunnelSurface(q:TunnelRoute,one:boolean,period:number,lamp:number){
 return new THREE.ShaderMaterial({
  side:THREE.DoubleSide,
  uniforms:{end:{value:q.length},hw:{value:q.half},road:{value:q.roadWidth/2},lane:{value:q.laneWidth},period:{value:period},lamp:{value:lamp},divider:{value:one?100:q.laneWidth*Math.floor(q.lanes/2)-q.roadWidth/2}},
  vertexShader:`
   attribute vec3 profile;
   varying vec3 uvw;
   varying float distanceEye;
   void main(){
     uvw=profile;
     vec4 v=modelViewMatrix*vec4(position,1.);
     distanceEye=length(v.xyz);
     gl_Position=projectionMatrix*v;
   }`,
  fragmentShader:`
   varying vec3 uvw;
   varying float distanceEye;
   uniform float hw,road,lane,period,lamp,end,divider;
   float hash(vec2 p){vec3 v=fract(p.xyx*vec3(.1031,.11369,.13787));v+=dot(v,v.yzx+19.19);return fract((v.x+v.y)*v.z);}
   float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
   float seam(float s,float pitch,float w,float px){float t=abs(fract(s/pitch+.5)-.5)*pitch;return (1.-smoothstep(w-px,w+px,t))*min(1.,w*2./px);}
   void main(){
    float x=uvw.x,s=uvw.y,kind=uvw.z;
    float px=max(.0005,.6*fwidth(x)),py=max(.0005,.6*fwidth(s));
    float inside=min(s,end-s);
    float sky=1.-smoothstep(-5.,38.,inside);
    float rhythm=cos(6.2831853*(s-2.)/period)*(1.-sky);
    float beam=pow(max(0.,.5+.5*rhythm),2.);
    float grit=(hash(floor(uvw.xy*115.))-.5)*(1.-smoothstep(.012,.074,max(px,py)));
    float grime=n(uvw.xy*vec2(.73,.28));
    vec3 color;
    if(kind<.5){
     float d=hw-abs(x);
     float l=abs(fract((x+road)/lane+.5)-.5)*lane;
     float tread=abs(l-lane*.245);
     float rubber=(1.-smoothstep(.06,.45,tread))*(1.-smoothstep(road-.16,road+.04,abs(x)));
     float grain=n(uvw.xy*18.);
     float wear=clamp(.90+.19*grime+.56*grit+.17*(grain-.5)-.20*rubber,.36,1.42);
     float tar=.157*wear;
     float dash=1.-smoothstep(2.9-py,2.9+py,abs(fract(s/12.+.5)-.5)*12.);
     float line=(1.-smoothstep(.071-px,.071+px,l))*min(1.,.149/px);
     float middle=1.-smoothstep(.09,.17,abs(x-divider));
     float edge=1.-smoothstep(.09,.24,abs(abs(x)-road));
     float paint=line*max(dash,max(edge,middle))*(1.-smoothstep(road+.1,road+.25,abs(x)));
     vec3 asphalt=vec3(tar*.94,tar*.962,tar);
     vec3 pigment=mix(vec3(.9,.916,.89),vec3(1.,.59,.036),middle);
     color=mix(asphalt,pigment*(.91+.28*grit),paint);
     color*=.75+.25*smoothstep(.05,.9,d);
     float reflectance=exp(-pow(abs(abs(x)-lamp)*.91,2.))*(.038+.055*beam)*(.33+grain);
     color+=vec3(.77,.89,1.)*reflectance*(1.-sky);
     color*=1.-.53*seam(s,24.,.014,py);
    }else if(kind<1.5){
     float joint=max(seam(x,.32,.005,px),seam(s,.64,.006,py));
     float concrete=.59+.13*grime+.06*grit+.049*hash(floor(uvw.xy/vec2(.32,.64)));
     color=mix(vec3(.91,.97,1.)*concrete,vec3(.345,.354,.34)*(.84+.3*grime),smoothstep(3.11,3.14,x));
     color*=1.-.29*joint-.18*seam(s,6.,.014,py);
     float stripe=smoothstep(1.08,1.1,x)*(1.-smoothstep(1.29,1.31,x));
     color=mix(color,vec3(.014,.275,.252),stripe*.91);
     color*=.46+.54*smoothstep(.06,1.13,x);
     color*=1.-.15*n(vec2(s*4.,x*.12));
     color*=1.-.16*sky;
     float lip=1.-smoothstep(.006,.043,abs(x-2.86));
     color*=1.-.29*lip;
     float drain=smoothstep(.44,.9,n(vec2(s*7.,x*.28)));
     color*=1.-.18*drain*(1.-smoothstep(.26,1.44,x));
     color+=vec3(.055,.078,.109)*beam*exp(-abs(x-2.1));
    }else if(kind<2.5){
     color=vec3(.168,.175,.179)*(.57+.45*grime+.18*grit);
     color*=1.-.37*seam(s,2.4,.013,py)-.22*seam(x,1.25,.012,px);
     color+=vec3(.19,.218,.245)*exp(-abs(abs(x)-lamp)*1.73)*(.32+beam);
    }else if(kind<3.5){
     color=vec3(.305,.307,.301)*(.71+.38*grime+.34*grit)*(1.-.46*seam(s,2.4,.015,py));
     color=mix(color,vec3(.78,.76,.615),1.-smoothstep(.017,.035,abs(x-.21)));
    }else if(kind<4.5){
     color=vec3(.046,.052,.053)*(1.-.72*seam(s,.084,.021,py));
    }else{
     color=vec3(.19,.236,.265)*(.7+.21*grime);
    }
    float daylight=.53*sky+.15*exp(-abs(inside)*.025);
    vec3 lighting=vec3(.68,.802,.93)*(.48+.172*rhythm+.11*beam)+vec3(.15,.118,.083)+vec3(.91,.94,1.)*daylight;
    vec3 rgb=color*lighting;
    rgb=rgb/(1.+max(vec3(0.),rgb-.68)*.94);
    float fog=smoothstep(28.,290.,distanceEye);
    rgb=mix(rgb,mix(vec3(.086,.108,.119),vec3(.73,.828,.90),sky),fog);
    gl_FragColor=vec4(rgb,1.);
    #include <colorspace_fragment>
   }`
 });
}