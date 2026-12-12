import * as T from "three";
import type { Uniforms } from "./land";

// A continuous mountain range beneath the floating islands. Samples use
// route distance, so each band stays in place during a lateral camera move.
export function valley(uniforms: Uniforms) {
  const geo = new T.PlaneGeometry(240, 210, 320, 280).rotateX(-Math.PI / 2);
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
      // Snap the sampling grid to the terrain so peaks do not swim as
      // the floating origin moves. The vertex spacing is 0.75 on both axes.
      world.xz+=mod(vec2(road,-channel.y),.75);
      vec2 q=vec2(world.x-road,world.z+channel.y);
      vec2 uv=q/156.;
      float mass=texture2D(clouds,uv).r;
      float fold=texture2D(clouds,uv*3.).r;
      float strata=texture2D(clouds,uv*8.+fold*.17).r;
      float ridge=1.-abs(2.*mass-1.+.27*(strata-.5));
      float shoulder=smoothstep(12.,52.,abs(q.y));
      float alt=-19.+shoulder*(3.+pow(max(0.,ridge),3.)*19.+10.*(fold-.42)+16.*smoothstep(.42,.81,mass)+7.*(strata-.53));
      terrain=vec3(q.x,alt,q.y);
      world.y=alt-channel.x;
      snow=smoothstep(4.,14.,alt+fold*6.);
      gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    }`,
    fragmentShader: `
    varying vec3 world,terrain;
    varying float snow;
    uniform sampler2D cliff,relief,clouds;
    uniform vec3 sun,mist,horizon;
    void main(){
      vec3 V=cameraPosition-world;
      float dist=length(V);
      vec3 n=normalize(cross(dFdx(world),dFdy(world)));
      // Triplanar strata keep cliff faces crisp when the camera banks.
      vec3 q=terrain*vec3(.062,.083,.062);
      vec3 w=pow(abs(n),vec3(3.));
      w/=max(.001,w.x+w.y+w.z);
      vec3 col=texture2D(cliff,q.zy).rgb*w.x+texture2D(cliff,q.xz).rgb*w.y+texture2D(cliff,q.xy).rgb*w.z;
      vec2 a=texture2D(relief,q.zy).rg-.5;
      vec2 b=texture2D(relief,q.xz).rg-.5;
      vec2 d=texture2D(relief,q.xy).rg-.5;
      n=normalize(n+1.85*(vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(d,0.)*w.z));
      float light=max(0.,dot(n,normalize(vec3(-.6,.65,.36))));
      float vein=.5+.5*cos(2.6*terrain.y+.17*terrain.x+9.*col.g);
      float veil=texture2D(clouds,terrain.xz*.014).r;
      float ice=1.-mix(step(.5,abs(horizon.x-7.)),step(.5,abs(horizon.y-7.)),horizon.z);
      float lava=1.-mix(step(.5,abs(horizon.x-6.)),step(.5,abs(horizon.y-6.)),horizon.z);
      vec3 c=vec3(.019,.035,.092)+(.11+light*.54)*col*(.77+.39*vein);
      float cap=smoothstep(.55,1.24,snow+col.g*.6+n.y*.4+.31*ice);
      c+=cap*(.24+.81*light)*(.36*sun+.46)*(1.-lava);
      c+=lava*vec3(1.,.27,.044)*pow(vein,9.)*smoothstep(.41,.65,veil);
      float haze=smoothstep(24.,93.,dist);
      c=mix(c,mist,.11+.56*haze+.19*veil);
      float focus=length(cross(normalize(V),cameraPosition));
      float fade=smoothstep(5.,23.,dist)*(1.-smoothstep(61.,102.,dist));
      if(dot(world,cameraPosition)>0.)fade*=smoothstep(3.,13.,focus);
      gl_FragColor=vec4(c,fade*(.95-.32*haze));
    }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -4;
  return mesh;
}
