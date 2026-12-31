import * as THREE from "three";
import { FLOW_GLSL } from "./smokeFlow";

type Source = { p: THREE.Vector3; r: number; tint: THREE.Color };
const RATE = 30;
const LIFETIME = 3.6;
const WISPS = 4;
const CAPACITY = Math.ceil(RATE * LIFETIME) + 2;

// Each sample stores its own dye and motion in world space. The wisps
// survive release and continue drifting when the camera turns.
const vertex = /* glsl */ `
uniform float uTime;
uniform vec3 uHalf;
uniform vec4 uCenters[20];
${FLOW_GLSL}
attribute vec4 origin, motion, dye;
varying vec2 local;
varying vec3 tint, cube, cloud;
varying float opacity, life;
void main(){
  float age=uTime-origin.w;
  if(motion.w<=0. || age<0. || age>=${LIFETIME}){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  float i=mod(float(gl_InstanceID),${WISPS}.);
  float angle=origin.w*3.7+i*2.39996;
  float seed=.5+.5*sin(i*4.1+origin.w*2.3);
  life=age/(${LIFETIME}*(.80+.20*seed));
  float detach=smoothstep(.02,.56,age);
  float radius=motion.w;
  // Shed smoke from the sides of the moving sphere. The initial momentum
  // decays, leaving buoyancy and gradually broadening curls.
  vec3 radial=vec3(cos(angle),sin(angle),sin(angle*1.7));
  vec3 axis=normalize(motion.xyz);
  radial-=axis*dot(axis,radial);
  radial/=max(.36,length(radial));
  float roll=age*(.82+.56*seed);
  vec3 eddy=radial*cos(roll)+cross(axis,radial)*sin(roll);
  vec3 world=origin.xyz+radius*(radial*.86+eddy*(.12+.23*detach+.36*life));
  world+=motion.xyz*(.065*(1.-exp(-4.*age)));
  world.y+=radius*(.22+.22*seed)*age*detach;
  vec3 drift=driftAt(world)*detach;
  world+=drift;
  // Resolve contacts smaller than the fluid grid at the actual surface.
  vec3 shift=vec3(0.);
  for(int j=0;j<20;j++){
    vec3 d=world-uCenters[j].xyz;
    float gap=sqrt(dot(d,d)+1.);
    shift+=d*(max(0.,uCenters[j].w*1.04-gap)/gap);
  }
  world+=shift;
  local=position.xy;
  float size=radius*(.32+.12*seed+.34*detach+.93*life);
  vec3 offset=transpose(mat3(viewMatrix))*vec3(local*size,0.);
  vec3 fan=wallSlip(world,offset,size);
  world+=fan;
  cube=world/uHalf;
  cloud=(world-drift-vec3(0.,radius*age*.29,0.))/uHalf.y;
  tint=sqrt(dye.rgb);
  opacity=dye.w*smoothstep(0.,.17,age)*(1.-smoothstep(.15,1.,life))/(1.+1.84*life);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const fragment = /* glsl */ `
uniform highp sampler3D uFog;
uniform float uSmokeTime;
varying vec2 local;
varying vec3 tint,cube,cloud;
varying float opacity, life;
void main(){
  float r2=dot(local,local);
  float edge=max(abs(cube.x),max(abs(cube.y),abs(cube.z)));
  if(r2>=1. || edge>=.99) discard;
  vec3 p=cloud+vec3(.036,-.047,.026)*uSmokeTime;
  vec2 curl=texture(uFog,p*.61).rg-.5;
  p.xy+=vec2(-curl.y,curl.x)*.34;
  vec2 fold=texture(uFog,p*vec3(1.26,.92,1.18)).rg;
  float wisp=abs(fold.x-.5+.24*(fold.y-.5)+.18*curl.y);
  // Thin outskirts break up first, leaving separate folded filaments.
  float body=.045+.52*exp(-wisp*9.)+.84*exp(-wisp*28.);
  float erosion=smoothstep(.04,.88,life)*(.48+r2+.72*curl.x);
  float density=body*smoothstep(erosion,erosion+.37,body);
  float fade=(1.-smoothstep(.80,.99,edge))*exp(-3.1*r2)*(1.-r2);
  gl_FragColor=vec4(tint+.085*body,opacity*fade*density*.24);
}`;

function samples(){
  return new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY*4),4,false,WISPS)
    .setUsage(THREE.DynamicDrawUsage);
}

export class DragSmoke {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private origins = samples();
  private motions = samples();
  private dyes = samples();
  private previous = new THREE.Vector3();
  private velocity = new THREE.Vector3();
  private point = new THREE.Vector3();
  private cursor = 0;
  private source: Source | null = null;
  private previousTime = 0;
  private nextTime = 0;
  private expires = 0;

  constructor(uniforms: Record<string, THREE.IUniform>) {
    const g=new THREE.InstancedBufferGeometry();
    const plane=new THREE.PlaneGeometry(2,2);
    g.setIndex(plane.index);
    g.setAttribute("position",plane.attributes.position);
    g.setAttribute("origin",this.origins);
    g.setAttribute("motion",this.motions);
    g.setAttribute("dye",this.dyes);
    g.instanceCount=0;
    this.mesh=new THREE.Mesh(g,new THREE.ShaderMaterial({
      uniforms,vertexShader:vertex,fragmentShader:fragment,
      transparent:true,depthWrite:false,
    }));
    this.mesh.renderOrder=-2;
    this.mesh.frustumCulled=false;
    this.mesh.visible=false;
  }

  begin(source: Source, time: number) {
    this.source=source;
    this.previous.copy(source.p);
    this.previousTime=time;
    this.nextTime=time+1/RATE;
  }

  end() {
    this.source=null;
  }

  update(time: number) {
    if(time>=this.expires) this.mesh.visible=false;
    const o=this.source;
    const dt=time-this.previousTime;
    if(!o || dt<=0) return;
    this.velocity.subVectors(o.p,this.previous).multiplyScalar(1/dt);
    const speed=this.velocity.length()/Math.max(1,o.r);
    const strength=THREE.MathUtils.smoothstep(speed,.04,.65)*(.50+.50*Math.min(1,speed/4));
    this.velocity.clampLength(0,3*o.r);
    // Fixed emission cadence independent of refresh rate. Interpolate
    // along the simulated path rather than following raw cursor events.
    for(;this.nextTime<=time;this.nextTime+=1/RATE){
      if(!strength) continue;
      const i=this.cursor;
      const p=this.point.lerpVectors(this.previous,o.p,(this.nextTime-this.previousTime)/dt);
      const v=this.velocity;
      this.origins.setXYZW(i,p.x,p.y,p.z,this.nextTime);
      this.motions.setXYZW(i,v.x,v.y,v.z,o.r);
      this.dyes.setXYZW(i,o.tint.r,o.tint.g,o.tint.b,strength);
      this.origins.needsUpdate=this.motions.needsUpdate=this.dyes.needsUpdate=true;
      this.mesh.geometry.instanceCount=Math.max(this.mesh.geometry.instanceCount,(i+1)*WISPS);
      this.cursor=(i+1)%CAPACITY;
      this.mesh.visible=true;
      this.expires=this.nextTime+LIFETIME;
    }
    this.previous.copy(o.p);
    this.previousTime=time;
  }

  clear() {
    this.end();
    this.mesh.visible=false;
    this.mesh.geometry.instanceCount=0;
    this.cursor=0;
    this.expires=0;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
