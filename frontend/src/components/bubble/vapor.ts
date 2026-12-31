import * as THREE from "three";

// Packets of vapour follow two crossing currents. The emission phase is
// carried with each packet, so a bright fold can be followed across the
// enclosure even when the camera and all the stocks are stationary.
const vertexShader = /* glsl */ `
uniform float uTime, uFocus;
uniform vec3 uHalf;
uniform vec4 uCenters[20], uCurrents[20];
attribute vec4 parcel;
varying vec2 local;
varying vec3 tint, cube;
varying float phase, mote, stream;

void main(){
  float lane=min(1.,parcel.x);
  float rising=step(1.5,parcel.x);
  stream=parcel.x;
  float seed=parcel.z;
  float strand=parcel.w;
  float speed=mix(.245,.211,lane)+.079*rising+.013*sin(3.*strand);
  float t=uTime;
  float age=fract(parcel.y+t*speed);
  float born=t-age/speed;
  float x=2.*age-1.;
  float roll=born*2.62+parcel.x*2.+.63*sin(3.7*born);
  float wave=4.2*x-1.17*t+parcel.x*3.1;
  vec2 fold=vec2(cos(roll),sin(roll));
  vec2 swirl=vec2(sin(wave+.56*fold.y),cos(wave*1.28+lane));
  vec2 across=vec2(.34*swirl.x+.21*sin(2.3*x+.67*t), .37*swirl.y);
  across+=fold*(.094+.082*age)+.155*vec2(cos(strand+wave),sin(strand-wave));
  across+=.032*vec2(sin(11.*born+strand),cos(9.*born+strand));
  across+=.024*vec2(cos(121.*seed),sin(271.*seed));
  vec3 p=mix(vec3(x,across.x+.26+.16*x,across.y-.14),
             vec3(across.y+.16,across.x-.29+.18*x,-x),lane);
  if(rising>.5) p=vec3(-.49+.44*x+.76*across.x,x,.39+across.y);
  // Bend the current around solid glass drops. Their motion entrains gas
  // on the downstream side, and an impact briefly pushes it outwards.
  // Measure distances in world space so round drops still deflect smoke
  // equally in every direction inside the wider chamber.
  vec3 world=p*uHalf;
  vec3 shift=vec3(0.);
  for(int i=0;i<20;i++){
    float radius=uCenters[i].w;
    if(radius<=0.)continue;
    vec3 current=uCurrents[i].xyz;
    vec3 delta=world-uCenters[i].xyz;
    float gap=length(delta)/radius;
    float influence=1.-smoothstep(.6,2.15,gap);
    vec3 outward=delta/max(.012*uHalf.y,length(delta));
    vec3 slip=current-outward*dot(current,outward);
    shift+=outward*radius*(max(0.,1.17-gap)+.33*influence*uCurrents[i].w);
    shift+=influence*radius*.16*slip;
  }
  world+=shift;
  // Some very small, fast highlights make the direction of travel legible.
  mote=step(.948,seed);
  float radius=mix(.092+.149*seed,.007+.007*fract(177.*seed),mote);
  float angle=strand+t*.42+age*3.;
  mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
  local=position.xy;
  vec2 offset=spin*local*radius;
  vec3 billboard=transpose(mat3(viewMatrix))*vec3(offset,0.);
  world+=billboard*uHalf.y;
  cube=world/uHalf;
  vec4 mv=viewMatrix*vec4(world,1.);
  gl_Position=projectionMatrix*mv;
  float surge=.5+.5*cos(4.6*born+.9*sin(2.*born)+lane);
  float envelope=smoothstep(.0,.1,age)*(1.-smoothstep(.82,1.,age));
  float density=(.49+1.11*surge*surge)*envelope;
  vec3 cold=mix(vec3(.015,.64,.94),vec3(.13,.96,1.),surge*surge);
  vec3 pearl=mix(vec3(.27,.43,1.),vec3(.87,.90,1.),surge);
  tint=mix(cold,pearl,lane-.48*rising)*density*(1.-.96*uFocus);
  phase=seed*23.+age*.84;
}`;

const fragmentShader = /* glsl */ `
uniform highp sampler3D uFog;
varying vec2 local;
varying vec3 tint,cube;
uniform float uTime;
varying float phase,mote,stream;

void main(){
  float r2=dot(local,local);
  float edge=max(abs(cube.x),max(abs(cube.y),abs(cube.z)));
  if(r2>1. || edge>=.99) discard;
  float fade=1.-smoothstep(.85,.99,edge);
  // The same moving volume cuts through every overlapping packet.
  // Ridged noise lights the rolling folds while leaving dark hollow cores.
  vec3 coord=stream>1.5 ? cube.yzx : mix(cube,cube.zyx*vec3(-1.,1.,1.),stream);
  coord.x-=uTime*(stream>1.5?.58:mix(.49,.422,stream));
  coord.y+=.068*sin(4.*coord.x+1.52*uTime+stream);
  vec2 curl=texture(uFog,coord*vec3(.49,.81,.77)+vec3(.0,.0,.075*uTime)).rg-.5;
  coord.xy+=vec2(-curl.y,curl.x)*.33;
  vec2 folds=texture(uFog,coord*vec3(.81,1.52,1.1)+.39*curl.x).rg;
  float thread=texture(uFog,coord*vec3(1.6,2.9,2.2)+.12*folds.x).r;
  float ridge=abs(folds.x+.22*(thread-.5)+.21*curl.y-.51);
  float detail=.065+.62*exp(-ridge*10.)+1.45*exp(-ridge*42.);
  float softness=texture(uFog,vec3(local*.29,phase)).g;
  float mist=exp(-4.1*r2)*(1.-r2)*detail*(.52+softness);
  float light=mix(.257*mist,.91*exp(-5.*r2),mote);
  gl_FragColor=vec4(tint*(fade*light),1.);
}`;

export function createVapor(uniforms: Record<string, THREE.IUniform>) {
  const geometry=new THREE.InstancedBufferGeometry();
  const plane=new THREE.PlaneGeometry(2,2);
  geometry.setIndex(plane.index);
  geometry.setAttribute("position",plane.attributes.position);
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
