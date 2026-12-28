import * as THREE from 'three';
import type {TunnelRoute} from './tunnelRoute';
/** Station and cross-section are in metres, including at bends. Lighting
 * is integrated analytically so distant lamps need no per-light passes. */
export function tunnelSurface(q:TunnelRoute,one:boolean,period:number,lamp:number){
 return new THREE.ShaderMaterial({
  side:THREE.DoubleSide,
  uniforms:{ramp:{value:q.ramp},eye:{value:new THREE.Vector3()},ledHeight:{value:q.crown(lamp)-.22},end:{value:q.length},hw:{value:q.half},road:{value:q.roadWidth/2},lane:{value:q.laneWidth},period:{value:period},lamp:{value:lamp},divider:{value:one||q.lanes===1?100:q.laneWidth*Math.floor(q.lanes/2)-q.roadWidth/2}},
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
   uniform vec3 eye;
   uniform float ledHeight,ramp;
   uniform float hw,road,lane,period,lamp,end,divider;
   float hash(vec2 p){vec3 v=fract(p.xyx*vec3(.1031,.11369,.13787));v+=dot(v,v.yzx+19.19);return fract((v.x+v.y)*v.z);}
   float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
   float seam(float s,float pitch,float w,float px){float t=abs(fract(s/pitch+.5)-.5)*pitch;return (1.-smoothstep(w-px,w+px,t))*min(1.,w*2./px);}
   void main(){
    float x=uvw.x,s=uvw.y,kind=uvw.z;
    float px=max(.0005,.6*fwidth(x)),py=max(.0005,.6*fwidth(s));
    float inside=min(s,end-s);
    float sky=1.-smoothstep(-1.2,16.,inside);
    float fixture=smoothstep(0.,1.8,inside);
    float lateral=abs(abs(x)-lamp);
    float pool=exp(-lateral*lateral*.225);
    float rhythm=cos(6.2831853*(s-2.)/period)*(1.-sky);
    float beam=pow(max(0.,.5+.5*rhythm),2.);
    // Project the reflected ray to the two rows of luminaires. The rough
    // lobe spreads with distance. Fade the periodic image at subpixel scale.
    float ray=ledHeight/max(.35,eye.z);
    vec2 hit=uvw.xy+(uvw.xy-eye.xy)*ray;
    float blur=.55+distanceEye*.16;
    float miss=(abs(hit.x)-lamp)/blur;
    float footprint=py*(1.+ray);
    float ledPhase=cos(6.2831853*(hit.y-2.)/period)*(1.-smoothstep(.23,2.7,footprint));
    float fresnel=pow(1.-clamp(eye.z/max(.5,distanceEye),0.,1.),3.);
    float light=beam;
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
     float aggregate=n(uvw.xy*vec2(36.,4.5))-.5;
     float repair=smoothstep(.52,.57,n(uvw.xy*vec2(.61,.19)));
     float tar=.138*wear*(1.+.08*repair+.16*aggregate);
     light*=.046+.70*pool;
     float dash=1.-smoothstep(2.9-py,2.9+py,abs(fract(s/12.+.5)-.5)*12.);
     float line=(1.-smoothstep(.071-px,.071+px,l))*min(1.,.149/px);
     float middle=1.-smoothstep(.09,.17,abs(x-divider));
     float edge=1.-smoothstep(.09,.24,abs(abs(x)-road));
     float paint=line*max(dash,max(edge,middle))*(1.-smoothstep(road+.1,road+.25,abs(x)));
     vec3 asphalt=vec3(tar*.94,tar*.962,tar);
     vec3 pigment=mix(vec3(.9,.916,.89),vec3(1.,.59,.036),middle);
     color=mix(asphalt,pigment*(.91+.28*grit),paint);
     color*=.75+.25*smoothstep(.05,.9,d);
     float reflection=exp(-miss*miss)*(.55+.39*ledPhase)*smoothstep(0.,2.,min(hit.y,end-hit.y));
     float sheen=fresnel*reflection*(.09+.052*rubber)*(.51+grain+.28*aggregate);
     color+=vec3(.76,.86,1.)*(sheen+.04*pool*beam)*fixture;
     color+=vec3(.018,.028,.04)*sky*fresnel;
     color*=.58+.42*smoothstep(.03,1.,d);
     // The retaining wall shades the shoulder in daylight. The cutoff
     // follows the same ramp profile as the generated wall.
     float wallHeight=1.03+4.*smoothstep(-ramp,0.,inside);
     float shade=1.-smoothstep(-.21,.21,hw+x-wallHeight*.71);
     color*=mix(vec3(1.),vec3(.54,.62,.77),shade*sky);
     float joint=abs(inside+1.1);
     float seal=1.-smoothstep(.075-py,.075+py,joint);
     color=mix(color,vec3(.034,.036,.037)+.19*vec3(seam(x,.11,.024,px)),seal*min(1.,.15/py));
     color*=1.-.53*seam(s,24.,.014,py);
    }else if(kind<1.5){
     float joint=max(seam(x,.32,.005,px),seam(s,.64,.006,py));
     float concrete=.59+.13*grime+.06*grit+.049*hash(floor(uvw.xy/vec2(.32,.64)));
     color=mix(vec3(.91,.97,1.)*concrete,vec3(.345,.354,.34)*(.84+.3*grime),smoothstep(3.11,3.14,x));
     color*=1.-.29*joint-.18*seam(s,6.,.014,py);
     float stripe=smoothstep(1.08,1.1,x)*(1.-smoothstep(1.29,1.31,x));
     color=mix(color,vec3(.014,.275,.252),stripe*.91);
     color*=.46+.54*smoothstep(.06,1.13,x);
     color*=1.-.105*n(vec2(s*4.+kind*70.,x*.12));
     color*=1.-.16*sky;
     float lip=min(abs(x-2.83),abs(x-3.));
     float recess=exp(-lip*16.)+.45*exp(-abs(x-3.72)*6.);
     float bay=floor((s-9.)/48.+.5)*48.+9.;
     float ds=abs(s-bay),dy=abs(x-1.24);
     float edgeDistance=length(max(vec2(ds-.76,dy-.82),0.));
     float cabinet=step(9.,bay)*step(bay+.001,end-2.);
     color*=1.-fixture*.48*recess;
     color*=1.-cabinet*.57*exp(-edgeDistance*6.);
     color+=cabinet*vec3(.27,.013,.004)*exp(-length(vec2(ds-.42,x-1.96))*3.9);
     color+=cabinet*vec3(.01,.23,.084)*exp(-length(vec2(max(0.,ds-.37),x-2.27))*6.);
     color+=vec3(.086,.123,.157)*fixture*exp(-abs(x-.66)*13.)*smoothstep(-.44,.3,cos(6.2831853*(s-3.)/4.5));
     color*=1.-.34*exp(-abs(inside)*.66);
     // Water staining and recessed construction joints on the ramp.
     if(inside<0.){
      float z=s+step(1.,kind)*47.31;
      float streak=n(vec2(z*17.,x*.65))*.48+n(vec2(z*2.1,x*.18))*.52;
      float top=1.03+4.*smoothstep(-ramp,0.,inside);
      color*=1.-.28*exp(-abs(x-top+.08)*19.);
      color*=mix(vec3(.68,.76,.89),vec3(1.),step(1.,kind));
      color*=.95-.29*smoothstep(.47,.87,streak)-.24*seam(s,4.8,.022,py);
      color*=.69+.31*smoothstep(.21,1.19,x);
     }
     float drain=smoothstep(.44,.9,n(vec2(s*7.,x*.28)));
     color*=1.-.18*drain*(1.-smoothstep(.26,1.44,x));
     color+=vec3(.055,.078,.109)*beam*exp(-abs(x-2.1));
    }else if(kind<2.5){
     color=vec3(.168,.175,.179)*(.57+.45*grime+.18*grit);
     color*=1.-.37*seam(s,2.4,.013,py)-.22*seam(x,1.25,.012,px);
     color*=.5+.5*smoothstep(0.,1.4,hw-abs(x));
     color+=vec3(.36,.412,.49)*exp(-lateral*1.94)*(.18+beam);
     light*=pool;
    }else if(kind<3.5){
     color=vec3(.305,.307,.301)*(.71+.38*grime+.34*grit)*(1.-.46*seam(s,2.4,.015,py));
     color=mix(color,vec3(.78,.76,.615),1.-smoothstep(.017,.035,abs(x-.21)));
    }else if(kind<4.5){
     color=vec3(.046,.052,.053)*(1.-.72*seam(s,.084,.021,py));
    }else{
     color=vec3(.19,.236,.265)*(.7+.21*grime);
    }
    float daylight=.53*sky+.15*exp(-abs(inside)*.025);
    vec3 lighting=vec3(.71,.835,.96)*(.342+.039*rhythm+.39*light*fixture)+vec3(.165,.132,.097)+vec3(.96,.94,.89)*daylight;
    lighting*=1.-.31*exp(-abs(inside-.7)*.48);
    vec3 rgb=color*lighting;
    rgb=rgb/(1.+max(vec3(0.),rgb-.68)*.94);
    float fog=smoothstep(28.,290.,distanceEye);
    rgb=mix(rgb,mix(vec3(.086,.108,.119),vec3(.73,.828,.90),sky),fog);
    gl_FragColor=vec4(rgb,1.);
    #include <colorspace_fragment>
   }`
 });
}