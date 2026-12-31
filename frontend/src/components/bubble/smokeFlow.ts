import * as THREE from "three";
import type { Drop } from "./droplets";

// 75 world units per cell in the 1500 × 1200 × 1200 chamber. Each velocity
// lives on a face of the cell (MAC grid), in cells per second. The extra
// row on each axis holds the far wall, whose normal velocity stays zero.
const X = 20, Y = 16, Z = 16, H = 75;
const row = X + 1, slab = row * (Y + 1), length = slab * (Z + 1);
const field = () => new Float32Array(length);
const vector = () => [field(), field(), field()];
const step = 1 / 30;

// Circumscribe the original unit disc. The four clipped corners never
// contribute to the fragment shader; UVs and the wall-slip map are affine.
export function smokeGeometry() {
  const g = new THREE.InstancedBufferGeometry();
  const a = Math.SQRT2 - 1;
  g.setAttribute("position", new THREE.Float32BufferAttribute([
    -a,-1,0, a,-1,0, 1,-a,0, 1,a,0, a,1,0, -a,1,0, -1,a,0, -1,-a,0,
  ], 3));
  g.setIndex([0,1,7, 1,2,7, 7,2,6, 2,3,6, 6,3,5, 3,4,5]);
  return g;
}
type Body = Pick<Drop, "p" | "v" | "r">;

export const FLOW_GLSL = /* glsl */ `
// A plume contributes at most peak * exp(-k*x) * (1-x), x = radius².
// Bound log(1-x) by its tangents at 0 and .8. Only skip the outer tail
// below a quarter of one 8-bit blend step, even at maximum noise density.
float smokeExtent(float peak, float k) {
  float b=log(max(1.,peak*1024.));
  return sqrt(min(1.,min(b/(k+1.),(b+2.391)/(k+5.))));
}
uniform highp sampler3D uFlow;
vec3 driftAt(vec3 world){
  vec3 packedFlow=texture(uFlow,.5+.5*world/uHalf).rgb;
  return (packedFlow*255.-128.)*(${2*H}./127.);
}
// Compress the normal component near glass and fan out along the pane.
vec3 wallSlip(inout vec3 center, vec3 offset, float width) {
  vec3 nearWall=smoothstep(uHalf-.85*width,uHalf,abs(center));
  center=clamp(center,-uHalf+.13*width,uHalf-.13*width);
  return offset*(1.-.70*nearWall+.23*(nearWall.yzx+nearWall.zxy));
}
`;

function sample(a: Float32Array, x: number, y: number, z: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const n = i + row*j + slab*k;
  x -= i; y -= j; z -= k;
  return (1-z)*((1-y)*((1-x)*a[n] + x*a[n+1]) + y*((1-x)*a[n+row] + x*a[n+row+1]))
       + z*((1-y)*((1-x)*a[n+slab] + x*a[n+slab+1]) + y*((1-x)*a[n+slab+row] + x*a[n+slab+row+1]));
}

export class SmokeFlow {
  private velocity = vector();
  private next = vector();
  private displacement = vector();
  private transported = vector();
  private remainder = 0;
  private pixels = new Uint8Array(X*Y*Z*4).fill(128);
  readonly texture = new THREE.Data3DTexture(this.pixels, X, Y, Z);

  constructor() {
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  advance(dt: number, drops: readonly Body[]) {
    this.remainder += Math.min(.06, Math.max(0, dt));
    while (this.remainder >= step) {
      this.remainder -= step;
      this.advect();
      for (const drop of drops) this.stir(drop);
      this.project();
      this.transport();
    }
  }

  // Semi-Lagrangian backtrace. Average the four adjacent faces to get
  // the two transverse velocity components at each face centre.
  private advect() {
    const [u,v,w] = this.velocity, [a,b,c] = this.next;
    const decay = Math.exp(-.85*step);
    for (let z=0; z<Z; z++) for (let y=0; y<Y; y++) for (let x=0; x<X; x++) {
      const n = x + row*y + slab*z;
      const dx = u[n]+u[n+1], dy = v[n]+v[n+row], dz = w[n]+w[n+slab];
      const q = step*.25;
      if (x) a[n] = decay*sample(u,
        Math.max(0,Math.min(X-.0001,x-step*u[n])),
        Math.max(0,Math.min(Y-1,y-q*(dy+v[n-1]+v[n-1+row]))),
        Math.max(0,Math.min(Z-1,z-q*(dz+w[n-1]+w[n-1+slab]))));
      if (y) b[n] = decay*sample(v,
        Math.max(0,Math.min(X-1,x-q*(dx+u[n-row]+u[n-row+1]))),
        Math.max(0,Math.min(Y-.0001,y-step*v[n])),
        Math.max(0,Math.min(Z-1,z-q*(dz+w[n-row]+w[n-row+slab]))));
      if (z) c[n] = decay*sample(w,
        Math.max(0,Math.min(X-1,x-q*(dx+u[n-slab]+u[n-slab+1]))),
        Math.max(0,Math.min(Y-1,y-q*(dy+v[n-slab]+v[n-slab+row]))),
        Math.max(0,Math.min(Z-.0001,z-step*w[n])));
    }
    const previous = this.velocity;
    this.velocity = this.next;
    this.next = previous;
  }

  // Immersed moving boundary. Transfer momentum smoothly across a band
  // one cell wide so crossing a grid line does not create a pulse.
  private stir({p,v,r}: Body) {
    if (r <= 0) return;
    const cx=p.x/H+X/2, cy=p.y/H+Y/2, cz=p.z/H+Z/2, reach=r/H+.65;
    const gain=.52/H;
    const [u,b,w] = this.velocity;
    for (let z=Math.max(0,Math.floor(cz-reach)); z<Math.min(Z,cz+reach); z++)
    for (let y=Math.max(0,Math.floor(cy-reach)); y<Math.min(Y,cy+reach); y++)
    for (let x=Math.max(0,Math.floor(cx-reach)); x<Math.min(X,cx+reach); x++) {
      const n=x+row*y+slab*z;
      const dx=x+.5-cx, dy=y+.5-cy, dz=z+.5-cz, d=dx*dx+dy*dy+dz*dz+.25;
      if (x) u[n]+=(v.x*gain-u[n])*.72*Math.min(1,Math.max(0,reach-Math.sqrt(d-dx)));
      if (y) b[n]+=(v.y*gain-b[n])*.72*Math.min(1,Math.max(0,reach-Math.sqrt(d-dy)));
      if (z) w[n]+=(v.z*gain-w[n])*.72*Math.min(1,Math.max(0,reach-Math.sqrt(d-dz)));
    }
  }

  // Gauss-Seidel pressure projection in impulse form. Adjust only open
  // faces: the glass constrains normal flux but permits tangential slip.
  private project() {
    const [u,v,w] = this.velocity;
    for (let pass=0; pass<9; pass++)
    for (let z=0; z<Z; z++) for (let y=0; y<Y; y++) for (let x=0; x<X; x++) {
      const n=x+row*y+slab*z;
      const div=u[n+1]-u[n]+v[n+row]-v[n]+w[n+slab]-w[n];
      const open=6 - Number(x===0 || x===X-1) - Number(y===0 || y===Y-1) - Number(z===0 || z===Z-1);
      const pressure=-1.65*div/open;
      if (x) u[n]-=pressure;
      if (x<X-1) u[n+1]+=pressure;
      if (y) v[n]-=pressure;
      if (y<Y-1) v[n+row]+=pressure;
      if (z) w[n]-=pressure;
      if (z<Z-1) w[n+slab]+=pressure;
    }
  }

  // Advect a shared displacement map for both the packets and the noise
  // inside them. Relax it over time to prevent unbounded texture stretch.
  private transport() {
    const [u,v,w] = this.velocity;
    const decay=Math.exp(-1.16*step);
    let pixel=0;
    for (let z=0; z<Z; z++) for (let y=0; y<Y; y++) for (let x=0; x<X; x++) {
      const n=x+row*y+slab*z;
      const dx=(u[n]+u[n+1])*step*.5, dy=(v[n]+v[n+row])*step*.5, dz=(w[n]+w[n+slab])*step*.5;
      const i=Math.max(0,Math.min(X-1,x-dx)), j=Math.max(0,Math.min(Y-1,y-dy)), k=Math.max(0,Math.min(Z-1,z-dz));
      for (let axis=0; axis<3; axis++) {
        const delta=axis===0 ? dx : axis===1 ? dy : dz;
        const value=delta + decay*sample(this.displacement[axis],i,j,k);
        this.transported[axis][n]=value;
        this.pixels[pixel++]=128+Math.round(127*value/Math.sqrt(4+value*value));
      }
      pixel++;
    }
    const previous=this.displacement;
    this.displacement=this.transported;
    this.transported=previous;
    this.texture.needsUpdate=true;
  }

  clear() {
    this.remainder=0;
    for (const a of this.velocity) a.fill(0);
    for (const a of this.displacement) a.fill(0);
    this.pixels.fill(128);
    this.texture.needsUpdate=true;
  }
}
