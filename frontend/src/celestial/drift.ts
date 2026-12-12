import * as T from "three";
import type { Uniforms } from "./land";

// A moving volume with asynchronous transitions between chapters.
// Wrap exactly 120 times along the 6240-unit circuit.
export function drift(uniforms: Uniforms) {
  const plane = new T.PlaneGeometry(2, 2);
  const geo = new T.InstancedBufferGeometry();
  geo.setIndex(plane.index);
  geo.setAttribute("position", plane.attributes.position);
  geo.instanceCount = 560;
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float t,road,crossing;
      uniform vec3 horizon;
      varying vec2 uvp;
      varying float fade,kind,phase;
      void main(){
        float i=float(gl_InstanceID)+1.;
        vec4 seed=fract(i*vec4(.618034,.754878,.56984,.43833));
        float zone=mix(horizon.x,horizon.y,step(seed.w,horizon.z));
        bool sea=zone==4.||zone==8.;
        bool bloom=zone==5.||zone==11.;
        bool ember=zone==2.||zone==6.||zone==9.;
        kind=sea?1.:bloom?2.:ember?3.:0.;
        phase=t*(.68+seed.x)+i*2.4;
        float speed=sea?.065:bloom?-.042:ember?.077:-.032;
        vec3 p=vec3(52.*(fract(seed.x+road/52.)-.5),24.*(fract(seed.y+t*speed*(.69+.59*seed.x))-.5),26.*seed.z-18.);
        p+=vec3(.73*sin(phase),.61*sin(phase*.46),.53*cos(phase*.72));
        vec4 mv=viewMatrix*vec4(p,1.);
        float dist=-mv.z;
        fade=smoothstep(3.,8.,dist)*(1.-smoothstep(27.,47.,dist));
        fade*=1.-smoothstep(21.,25.,abs(p.x));
        fade*=1.-smoothstep(9.,11.,abs(p.y));
        fade*=smoothstep(2.3,5.,length(cross(normalize(cameraPosition-p),cameraPosition)));
        if(horizon.z>0. && horizon.z<1.)fade*=smoothstep(0.,.05,abs(seed.w-horizon.z));
        float r=(.042+.146*seed.w*seed.w)*(sea?1.14:bloom?1.:.67);
        float a=sea?0.:ember?.27*sin(phase):phase;
        vec2 q=position.xy;
        if(bloom)q.x*=.23+.77*abs(cos(phase*.85));
        if(ember)q.y*=1.7;
        mv.xy+=r*(1.+crossing*.7)*mat2(cos(a),sin(a),-sin(a),cos(a))*q;
        uvp=position.xy;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 uvp;
      varying float fade,kind,phase;
      uniform vec3 sun;
      void main(){
        vec2 q=uvp;
        float r=length(q);
        vec3 c;
        float coverage;
        if(kind<.5){
          c=mix(vec3(.5,.94,1.),sun,.36)+.33;
          coverage=(exp(-36.*abs(q.x*q.y)-2.3*r*r)+.28*exp(-4.*r*r))*(.58+.42*sin(3.*phase));
        }else if(kind<1.5){
          c=mix(vec3(.16,.68,1.),vec3(.93,1.,1.),.5+.5*q.y);
          coverage=.58*exp(-127.*(r-.77)*(r-.77))+.09;
          vec2 glint=q-vec2(-.36,.46);
          coverage+=exp(-61.*dot(glint,glint));
        }else if(kind<2.5){
          q.y+=.21*exp(-24.*q.x*q.x)*step(.0,q.y);
          q.x*=1.31-.48*q.y;
          c=mix(vec3(1.,.31,.54),vec3(1.,.92,.96),.52+.45*q.y)+.12*exp(-31.*abs(q.x));
          coverage=.94*(1.-smoothstep(.72,.91,length(q)));
        }else{
          c=mix(vec3(1.,.26,.04),vec3(1.,.95,.47),1.-r);
          coverage=exp(-5.*r*r)*(.81+.19*cos(phase*5.));
        }
        gl_FragColor=vec4(c,fade*coverage*(1.-smoothstep(.88,1.,r)));
      }`,
  });
  const swarm = new T.Mesh(geo, material);
  swarm.frustumCulled = false;
  swarm.renderOrder = 0;
  return swarm;
}
