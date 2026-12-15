import { visibleInstances } from "./visibleInstances";
import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import type { Land } from "./land";
import { frameAt, pointAt, routeLength } from "./route";

/** Broken rock shelves and glacier fronts, grown in groups across the contour.
 * Each column has its own footprint, lean, fracture lines and snow cap. */
export function buildOutcrops(scene: THREE.Scene, land: Land) {
  const geometry = new THREE.InstancedBufferGeometry();
  const pos: number[] = [], indices: number[] = [];
  const sides = 8;
  // A buried foot, a rough shoulder, a bevel and an uneven top.
  for (const [y,r] of [[-1.4,.48],[-.08,1.28],[.32,1.12],[.71,.85],[.94,.54],[1.04,0]]) {
    for (let i=0;i<sides;i++) {
      const a = i*Math.PI*2/sides, k = pos.length/3;
      pos.push(Math.cos(a)*r,y,Math.sin(a)*r);
      if (k>=sides) {
        const j = i===sides-1 ? k+1-sides : k+1;
        indices.push(k-sides,k,j-sides);
        if (r>0) indices.push(k,j,j-sides);
      }
    }
  }
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geometry.setIndex(indices);
  const centres: number[] = [], shapes: number[] = [];
  const frame = new THREE.Matrix4(), target = new THREE.Vector3();
  let state = 13719;
  const random = () => (state=state*48271%2147483647)/2147483647;
  // Keep the full tube clear, including places where the line doubles back.
  const route: THREE.Vector3[] = [];
  for (let s=0;s<routeLength;s+=16) route.push(pointAt(s,new THREE.Vector3()));
  for (let distance=420;distance<4300;distance+=13) {
    frameAt(distance,frame,0);
    const ice = distance>2660;
    for (const side of [-1,1]) {
      if (random() < (ice ? .29 : .43)) continue;
      const width = 32+random()*(ice ? 124 : 175);
      target.set(side*width,0,0).applyMatrix4(frame);
      const x=target.x,z=target.z,y=land.heightAt(x,z);
      if (ice ? y<145 || y>390 : y< -4 || y>8) continue;
      const dx=land.heightAt(x+4,z)-land.heightAt(x-4,z);
      const dz=land.heightAt(x,z+4)-land.heightAt(x,z-4);
      const tilt=Math.atan2(dz,dx)+Math.PI*.5;
      const size = ice ? 3+random()*5 : 1.6+random()*3.2;
      for (let i=-3;i<=3;i++) {
        const along=(i+.68*random())*size*.71;
        const px=x+Math.cos(tilt)*along+random()*size*.87;
        const pz=z+Math.sin(tilt)*along+random()*size*.87;
        const py=land.heightAt(px,pz);
        const w=size*(.41+.41*random()), h=size*(.47+.74*random())*(1-.11*Math.abs(i));
        if ((!ice && py>2.6) || py+h<.6 || Math.abs(py-y)>11 || route.some(p=>
          Math.abs(p.y-py)<h+18 && (px-p.x)**2+(pz-p.z)**2<(22+w*2)**2)) continue;
        // Reject unsupported footprints on a cliff. The buried root follows
        // the ground at each vertex even on a tilted ledge.
        const low=Math.min(land.heightAt(px+w,pz),land.heightAt(px-w,pz),
          land.heightAt(px,pz+w),land.heightAt(px,pz-w));
        if (py-low>h*.90+1) continue;
        centres.push(px,py-h*(ice ? .35 : .47),pz,h);
        shapes.push(w,tilt+random()*.62-.31,random()*24,ice ? 1 : 0);
      }
    }
  }
  const radii=Float32Array.from({length:centres.length/4},(_,i)=>centres[i*4+3]*2+shapes[i*4]*2+4);
  const select=visibleInstances(geometry, [
    ["at",new Float32Array(centres),4], ["form",new Float32Array(shapes),4],
  ],radii);
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {...airUniforms, baked:{value:land.lightNear}, surfaces:{value:land.surfaces}, terrain:{value:land.heightNear}},
    vertexShader: `${airGlsl}
      uniform highp sampler2D terrain; in vec4 at, form; out vec3 wp; out float level; flat out vec2 stone;
      void main(){
        vec3 p=position;
        float a=form.y, b=form.z;
        vec2 side=vec2(cos(a),sin(a));
        float split=sin(dot(p.xz,vec2(3.2,4.6))+b+1.7*p.y);
        p.xz*=form.x*vec2(1.18,.73)*(1.+.28*split);
        p.z+=max(0.,p.y)*.51*form.x*sin(b);
        level=p.y+.19*split+.14*p.x/form.x;
        p.y=at.w*level;
        wp=at.xyz+vec3(side.x*p.x-side.y*p.z,p.y,side.y*p.x+side.x*p.z);
        if(position.y< -1.) {
          float ground=textureLod(terrain,(wp.xz-vec2(0.,-1280.))/5120.+.5,0.).r;
          wp.y=min(wp.y,ground-3.);
        }
        stone=form.zw;
        gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
      }`,
    fragmentShader: `precision highp float;
      ${airGlsl}
      uniform sampler2D baked; uniform mediump sampler2DArray surfaces; in vec3 wp; in float level; flat in vec2 stone; out vec4 o;
      void main(){
        vec3 v=normalize(eye-wp), face=normalize(cross(dFdx(wp),dFdy(wp)));
        vec2 uv=vec2(wp.x*.72+wp.z*.61,wp.y+wp.x*.17-wp.z*.08);
        vec3 grain=texture(noiseMap,uv*vec2(.042,.083)).rgb;
        vec2 plane=vec2(wp.x*.63-wp.z*.77,wp.y+wp.z*.12);
        vec4 scan=texture(surfaces,vec3(plane*.061+stone.x,0.));
        vec4 cracks=texture(surfaces,vec3(uv*.13,2.));
        vec3 n=normalize(face+vec3(scan.xy-.5,cracks.x-.5)*1.36+(grain-.5)*.42);
        vec2 light=texture(baked,(wp.xz-vec2(0.,-1280.))/5120.+.5).rg;
        float sun=max(0.,dot(n,moonDir))*light.x;
        float strata=uv.y*.26+grain.r*.52+stone.x+scan.w*1.1;
        float shelf=(1.-smoothstep(.012,.095,abs(fract(strata)-.5)))*.38;
        float wet=1.-smoothstep(.05,2.7,wp.y+grain.g);
        float grainL=clamp(.55*scan.b+.31*cracks.b+.14*grain.r,.08,.95);
        vec3 rock=mix(vec3(.019,.033,.051),vec3(.20,.22,.25),grainL)*(1.-.48*wet);
        float lens=smoothstep(.29,.77,grain.b*.45+scan.a*.55+.15*sin(stone.x));
        vec3 ice=mix(vec3(.028,.095,.18),vec3(.25,.43,.56),grainL+.12*lens);
        vec3 albedo=mix(rock,ice,stone.y*(.31+.63*lens));
        float snow=stone.y*smoothstep(.12,.56,n.y*.58+level*.54+grain.r*.37-cracks.w*.22);
        albedo=mix(albedo,vec3(.81,.91,1.)*(.66+.62*grainL),snow);
        vec3 c=albedo*(keyLight*sun*1.26+skyLight(n)*(1.07+light.y*1.56));
        c+=vec3(.012,.037,.072)*stone.y*(1.-snow)*lens;
        c+=keyLight*pow(max(0.,dot(n,normalize(moonDir+v))),38.)*(.24+.62*wet);
        c*=(1.-shelf)*mix(.49,1.,smoothstep(.13,.54,level))*(.60+.69*grainL);
        o=vec4(throughAir(c,wp),1.);
      }`,
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name="Sky Rail rock and glacier shelves"; mesh.frustumCulled=false;
  scene.add(mesh);
  return {
    select,
    dispose(){scene.remove(mesh); geometry.dispose(); material.dispose();},
  };
}
