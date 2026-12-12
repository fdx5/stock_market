import * as T from "three";
import type { Uniforms } from "./land";

// A continuous mountain range beneath the floating islands. Samples use
// route distance, so each band stays in place during a lateral camera move.
export function valley(uniforms: Uniforms) {
  const geo = new T.PlaneGeometry(240, 210, 200, 156).rotateX(-Math.PI / 2);
  const mat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    side: T.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
    vertexShader: `
    uniform sampler2D clouds;
    uniform float road;
    uniform vec2 channel;
    varying vec3 world, terrain;
    varying float snow;
    void main(){
      world=position;
      vec2 q=vec2(world.x-road,world.z+channel.y);
      vec2 uv=q/156.;
      float mass=texture2D(clouds,uv).r;
      float fold=texture2D(clouds,uv*3.).r;
      float ridge=1.-abs(2.*mass-1.);
      float shoulder=smoothstep(12.,52.,abs(q.y));
      float alt=-19.+shoulder*(3.+pow(ridge,2.)*19.+8.*(fold-.42)+17.*smoothstep(.42,.81,mass));
      terrain=vec3(q.x,alt,q.y);
      world.y=alt-channel.x;
      snow=smoothstep(4.,14.,alt+fold*6.);
      gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    }`,
    fragmentShader: `
    varying vec3 world,terrain;
    varying float snow;
    uniform sampler2D cliff,relief,clouds;
    uniform vec3 sun,mist;
    void main(){
      vec3 V=cameraPosition-world;
      float dist=length(V);
      vec3 n=normalize(cross(dFdx(world),dFdy(world)));
      vec2 uv=vec2(terrain.x+.42*terrain.z,terrain.y+.53*terrain.z)/24.;
      vec3 col=texture2D(cliff,uv).rgb;
      n=normalize(n+.39*(texture2D(relief,uv).rgb-.5));
      float light=max(0.,dot(n,normalize(vec3(-.6,.52,.36))));
      vec3 c=vec3(.035,.064,.134)+(.12+light*.34)*col;
      c+=snow*light*(.45*sun+.29)*smoothstep(.22,.73,col.g);
      float veil=texture2D(clouds,uv*.16).r;
      float haze=smoothstep(17.,93.,dist);
      c=mix(c,mist,.21+.51*haze+.15*veil);
      float focus=length(cross(normalize(V),cameraPosition));
      float fade=smoothstep(5.,23.,dist)*(1.-smoothstep(61.,102.,dist));
      if(dot(world,cameraPosition)>0.)fade*=smoothstep(3.,13.,focus);
      gl_FragColor=vec4(c,fade*(.81-.24*haze));
    }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -4;
  return mesh;
}
