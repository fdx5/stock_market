import * as THREE from "three";
import { FLOW_GLSL, smokeGeometry } from "./smokeFlow";

// Scale only the smoke, including its reflection in glass. Travel, eddies
// and texture advection must agree or wisps slide through the plume.
export const SMOKE_RATE = .30;
const drift = /* glsl */ `
float driftSpeed(float stream){
  return stream>1.5 ? .29 : mix(.245,.211,stream);
}
`;
const vertexShader = /* glsl */ `
uniform float uSmokeTime, uFocus;
${drift}
uniform vec3 uHalf;
${FLOW_GLSL}
uniform vec4 uCenters[20], uCurrents[20];
attribute vec4 parcel;
varying vec2 local;
varying vec3 tint, cube, carried;
varying float phase, stream;

void main(){
  float lane=min(1.,parcel.x);
  float rising=step(1.5,parcel.x);
  stream=parcel.x;
  float seed=parcel.z;
  float strand=parcel.w;
  float speed=driftSpeed(stream)+.006*sin(3.*strand);
  float t=uSmokeTime;
  float age=fract(parcel.y+t*speed);
  float born=t-age/speed;
  float spread=smoothstep(.05,.95,age);
  float surge=.5+.5*cos(3.1*born+.65*sin(1.75*born)+lane);
  float envelope=smoothstep(.0,.17,age)*(1.-smoothstep(.60,1.,age));
  float density=(.53+.84*surge*surge)*envelope/(.82+.74*spread);
  vec3 cold=mix(vec3(.015,.64,.94),vec3(.13,.96,1.),surge*surge);
  vec3 pearl=mix(vec3(.27,.43,1.),vec3(.87,.90,1.),surge);
  tint=mix(cold,pearl,lane-.48*rising)*density*(1.-.96*uFocus);
  float extent=smokeExtent(max(max(tint.r,tint.g),tint.b)*(.21*1.235*1.52),4.1);
  if(extent==0.){gl_Position=vec4(2.,2.,2.,1.);return;}
  float x=2.*age-1.;
  float roll=born*1.86+parcel.x*2.+.58*sin(1.9*born);
  float wave=3.7*x-1.12*t+parcel.x*3.1;
  vec2 fold=vec2(cos(roll),sin(roll));
  vec2 swirl=vec2(sin(wave+.56*fold.y),cos(wave*1.28+lane));
  vec2 across=vec2(.34*swirl.x+.21*sin(2.3*x+.67*t), .37*swirl.y);
  // Start as a fine thread, then rise and uncurl into wider eddies.
  across+=fold*(.062+.104*spread)+(.076+.119*spread)*vec2(cos(strand+wave),sin(strand-wave));
  across+=.022*vec2(sin(5.*born+strand),cos(4.*born+strand));
  float lift=.42*age*age-.16;
  vec3 p=mix(vec3(x,across.x+.24+lift,across.y-.14),
             vec3(across.y+.16,across.x-.29+lift,-x),lane);
  if(rising>.5) p=vec3(-.49+.44*x+.76*across.x,x,.39+across.y);
  // Bend the current around solid glass drops. Their motion entrains gas
  // on the downstream side, and an impact briefly pushes it outwards.
  // Measure distances in world space so round drops still deflect smoke
  // equally in every direction inside the wider chamber.
  vec3 world=p*uHalf;
  vec3 drift=driftAt(world)*.7;
  world+=drift;
  vec3 shift=vec3(0.);
  for(int i=0;i<20;i++){
    float radius=uCenters[i].w;
    if(radius<=0.)continue;
    vec3 current=uCurrents[i].xyz;
    vec3 delta=world-uCenters[i].xyz;
    if(dot(delta,delta)>=5.29*radius*radius)continue;
    float gap=length(delta)/radius;
    float influence=1.-smoothstep(.6,2.3,gap);
    vec3 outward=delta/(radius*sqrt(gap*gap+.09));
    vec3 slip=current-outward*dot(current,outward);
    shift+=outward*radius*(max(0.,1.14-gap)+.12*influence*uCurrents[i].w);
    shift+=influence*radius*.08*slip;
  }
  world+=shift;
  float radius=(.10+.105*seed)*(.82+.74*spread);
  float angle=strand+t*.24+age*1.75;
  mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
  local=position.xy*extent;
  vec2 offset=spin*local*radius;
  vec3 billboard=transpose(mat3(viewMatrix))*vec3(offset,0.);
  vec3 fan=wallSlip(world,billboard*uHalf.y,radius*uHalf.y);
  world+=fan;
  cube=world/uHalf;
  carried=(world-drift)/uHalf;
  vec4 mv=viewMatrix*vec4(world,1.);
  gl_Position=projectionMatrix*mv;
  phase=seed*23.+age*.84;
}`;

const fragmentShader = /* glsl */ `
uniform highp sampler3D uFog;
varying vec2 local;
varying vec3 tint,cube,carried;
uniform float uSmokeTime;
varying float phase,stream;
${drift}

void main(){
  float r2=dot(local,local);
  float edge=max(abs(cube.x),max(abs(cube.y),abs(cube.z)));
  if(r2>1. || edge>=.99) discard;
  float fade=1.-smoothstep(.85,.99,edge);
  // The same moving volume cuts through every overlapping packet.
  // Ridged noise lights the rolling folds while leaving dark hollow cores.
  vec3 coord=stream>1.5 ? carried.yzx : mix(carried,carried.zyx*vec3(-1.,1.,1.),stream);
  coord.x-=2.*driftSpeed(stream)*uSmokeTime;
  coord.y+=.062*sin(3.4*coord.x+.83*uSmokeTime+stream);
  vec2 curl=texture(uFog,coord*vec3(.38,.63,.56)+vec3(.0,.0,.05*uSmokeTime)).rg-.5;
  coord.xy+=vec2(-curl.y,curl.x)*.24;
  vec2 folds=texture(uFog,coord*vec3(.65,1.13,.92)+.21*curl.x).rg;
  float ridge=abs(folds.x+.18*(folds.y-.5)+.17*curl.y-.51);
  float detail=.055+.57*exp(-ridge*7.)+.61*exp(-ridge*19.);
  float softness=texture(uFog,vec3(local*.29,phase)).g;
  float mist=exp(-4.1*r2)*(1.-r2)*detail*(.52+softness);
  float light=.21*mist;
  gl_FragColor=vec4(tint*(fade*light),1.);
}`;

export function createVapor(uniforms: Record<string, THREE.IUniform>) {
  const geometry=smokeGeometry();
  const strands=7, packets=64, lanes=3;
  const parcels=new Float32Array(lanes*strands*packets*4);
  let k=0;
  for(let lane=0;lane<lanes;lane++) for(let j=0;j<strands;j++) for(let i=0;i<packets;i++) {
    const seed=(i*.61803399+j*.79231+lane*.4356)%1;
    parcels[k++]=lane;
    parcels[k++]=(i+seed)/packets;
    parcels[k++]=seed;
    parcels[k++]=2*Math.PI*j/strands;
  }
  geometry.instanceCount=parcels.length/4;
  geometry.setAttribute("parcel",new THREE.InstancedBufferAttribute(parcels,4));
  const mesh=new THREE.Mesh(geometry,new THREE.ShaderMaterial({
    uniforms,vertexShader,fragmentShader,transparent:true,depthWrite:false,
    blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcColorFactor,
  }));
  mesh.frustumCulled=false;
  mesh.renderOrder=-3;
  return mesh;
}
