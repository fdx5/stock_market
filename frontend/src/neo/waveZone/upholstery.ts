import * as THREE from "three";

// RoundedBoxGeometry spends its subdivisions on the bevel and leaves the
// broad central panel flat. Keep a grid across each piece of fabric so it can
// actually sag between corners. The piping uses the same surface function.
export function fabricPanel(
  size: [number, number, number],
  radius: number,
  repeat: number,
  deform: (v: THREE.Vector3) => void,
) {
  const [w,h,d] = size;
  const sections = (length: number) => 2 * Math.min(18, Math.ceil(4 + 9 * length));
  const geometry = new THREE.BoxGeometry(w,h,d,sections(w),sections(h),sections(d));
  const { position, normal, uv } = geometry.attributes;
  const inset = new THREE.Vector3(w/2-radius,h/2-radius,d/2-radius);
  const min = inset.clone().negate();
  const nearest = new THREE.Vector3();
  function surface(p: THREE.Vector3) {
    nearest.copy(p).clamp(min,inset);
    p.sub(nearest).setLength(radius).add(nearest);
    deform(p);
    return p;
  }

  const p = new THREE.Vector3();
  const seams = new Map<string, number[]>();
  for (let i=0; i<position.count; ++i) {
    p.fromBufferAttribute(position,i);
    // UVs follow the cut of the cloth, including where it wraps a corner.
    uv.setXY(i, (normal.getX(i) ? p.z : p.x)/repeat, (normal.getY(i) ? p.z : p.y)/repeat);
    if (Number(Math.abs(p.x)>w/2-1e-6) + Number(Math.abs(p.y)>h/2-1e-6) +
        Number(Math.abs(p.z)>d/2-1e-6) > 1) {
      const key = p.toArray().join(",");
      const indices = seams.get(key) ?? [];
      indices.push(i);
      seams.set(key,indices);
    }
    surface(p);
    position.setXYZ(i,p.x,p.y,p.z);
  }
  geometry.computeVertexNormals();
  const sum = new THREE.Vector3();
  for (const indices of seams.values()) {
    sum.set(0,0,0);
    for (const i of indices) sum.add(p.fromBufferAttribute(normal,i));
    sum.normalize();
    for (const i of indices) normal.setXYZ(i,sum.x,sum.y,sum.z);
  }
  return { geometry, surface };
}

// A seam around the seat or backrest. Sampling equal steps on each edge
// keeps the cord attached even where the corners turn sharply.
export function welt(
  size: [number, number, number],
  back: boolean,
  surface: (p: THREE.Vector3) => THREE.Vector3,
) {
  const [w,h,d] = size;
  const points: THREE.Vector3[] = [];
  for (let side=0;side<4;side++) {
    const sign = side<2 ? 1 : -1;
    const steps = side%2 ? 16 : 24;
    for (let i=0; i<steps; ++i) {
      const t = i*2/steps-1;
      const x = sign*(side%2 ? 1 : t)*w/2;
      const y = sign*(side%2 ? -t : 1);
      points.push(surface(back ? new THREE.Vector3(x,y*h/2,.08*d) : new THREE.Vector3(x,.24*h,y*d/2)));
    }
  }
  return points;
}
