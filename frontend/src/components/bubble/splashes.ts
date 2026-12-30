import * as THREE from "three";
import type { Drop } from "./droplets";

// A small, reusable pool of capillary spray. Each impact releases
// satellite drops along the tangent plane of contact in the same draw call.
const EVENTS = 20;
const PER_HIT = 20;


export class Splashes {
  private cursor = 0;
  private origins = new THREE.InstancedBufferAttribute(new Float32Array(EVENTS * 4), 4, false, PER_HIT);
  private impulses = new THREE.InstancedBufferAttribute(new Float32Array(EVENTS * 4), 4, false, PER_HIT);
  private origin = new THREE.Vector4();
  private clock = { value: 0 };
  private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  constructor(scene: THREE.Scene) {
    const g = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(2, 2);
    g.setIndex(plane.index);
    g.setAttribute("position", plane.attributes.position);
    g.setAttribute("origin", this.origins.setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("impulse", this.impulses.setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = EVENTS * PER_HIT;
    const mat = new THREE.ShaderMaterial({
      uniforms: { clock: this.clock },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      vertexShader: /* glsl */ `
      attribute vec4 origin,impulse;
      uniform float clock;
      varying vec2 q;
      varying float alpha,age,wall;
      void main(){
        float i=mod(float(gl_InstanceID),${PER_HIT}.);
        q=position.xy;

        age=clock-origin.w;
        if(age<0. || age>1.25 || impulse.w==0.){gl_Position=vec4(2.,2.,2.,1.);return;}
        wall=step(impulse.w,0.);
        float radius=abs(impulse.w);
        vec3 n=impulse.xyz;
        vec3 x=normalize(cross(n,abs(n.y)>.91?vec3(1.,0.,0.):vec3(0.,1.,0.)));
        vec3 y=cross(n,x);
        float angle=i*2.4+origin.w*6.1;
        float seed=fract(sin(i*4.19+origin.w)*418.37);
        vec3 tangent=x*cos(angle)+y*sin(angle);
        vec3 offset=(tangent*(.8+seed*1.64)-n*(.08+1.4*wall)*seed)*(1.-exp(-3.3*age));
        offset.y+=age*(.54+seed*.51)-age*age*1.35;
        vec4 eye=viewMatrix*vec4(origin.xyz+offset*radius,1.);
        float size=.017+.047*seed*seed;
        eye.xy+=q*size*radius;
        eye.z+=.09*radius;
        alpha=(1.-smoothstep(.06,.78,age))*smoothstep(0.,.052,age);
        gl_Position=projectionMatrix*eye;
      }`,
      fragmentShader: /* glsl */ `
      varying vec2 q;
      varying float alpha,age,wall;
      void main(){
        float d=length(q);
        if(d>1.)discard;
        vec3 tint=mix(vec3(.21,1.,.98),vec3(.63,.35,1.),.5+.5*q.y);
        float k=exp(-17.*abs(d-.75))+.26*exp(-7.*d);
        float sparkle=exp(-9.*length(q-vec2(-.31,.43)));
        gl_FragColor=vec4((tint*k+vec3(1.)*sparkle*2.5)*alpha,1.);
      }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  emit = (drop: Drop, n: THREE.Vector3, strength: number, wall: boolean) => {
    const { p, r } = drop;
    const wave = this.origin;
    const pads = drop.skin.pads;
    const reach = r * (1 - Math.max(pads[0].w, pads[1].w, pads[2].w));
    wave.set(p.x + n.x * reach, p.y + n.y * reach, p.z + n.z * reach, this.clock.value);
    const radius = r * (0.36 + 0.68 * strength);
    this.origins.setXYZW(this.cursor, wave.x, wave.y, wave.z, wave.w);
    this.impulses.setXYZW(this.cursor, n.x, n.y, n.z, wall ? -radius : radius);
    this.origins.needsUpdate = true;
    this.impulses.needsUpdate = true;
    this.cursor = (this.cursor + 1) % EVENTS;
  };
  update(time: number) {
    this.clock.value = time;
  }
  clear() {
    this.impulses.array.fill(0);
    this.impulses.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
