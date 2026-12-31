import { MathUtils, Vector3 } from "three";

// The world never stretches when the surrounding instruments change layout.
// Fit the eight projected corners, including the nearer, larger face.
export const HALF = Object.freeze(new Vector3(750, 600, 600));
export const DISTANCE = 5100;

export function cubeView(w: number, h: number, azimuth?: number, elevation?: number, distance = DISTANCE) {
  const rail = w > 930 && h > 460;
  const short = h <= 460 && w > 540;
  const left = rail ? 277 : 0, right = rail ? 139 : 0;
  const top = rail ? 0 : short ? 47 : w <= 540 ? 80 : 58;
  const bottom = rail ? 0 : short ? 51 : 103;
  const width = Math.max(1, w-left-right), height = Math.max(1, h-top-bottom);
  const ratio = width / height;
  const yaw = azimuth ?? MathUtils.clamp((ratio-.96)*1.22+.185, .12, .59);
  const pitch = elevation ?? MathUtils.clamp(.25-(ratio-1)*.22, .154, .28);
  const forward = new Vector3(Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), Math.cos(yaw)*Math.cos(pitch));
  const across = new Vector3(Math.cos(yaw),0,-Math.sin(yaw));
  const up = new Vector3().crossVectors(forward,across);
  let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity;
  for (const x of [-HALF.x,HALF.x]) for (const y of [-HALF.y,HALF.y]) for (const z of [-HALF.z,HALF.z]) {
    const point = new Vector3(x,y,z);
    const scale = 1 / (distance - point.dot(forward));
    const a = point.dot(across)*scale, b = point.dot(up)*scale;
    x0=Math.min(x0,a); x1=Math.max(x1,a);
    y0=Math.min(y0,b); y1=Math.max(y1,b);
  }
  const focal = .966*Math.min(width/(x1-x0),height/(y1-y0));
  return {
    home:forward.multiplyScalar(distance), yaw, pitch,
    fov:MathUtils.radToDeg(2*Math.atan(.5*h/focal)),
    offsetX:(right-left+focal*(x1+x0))*.5,
    offsetY:(bottom-top-focal*(y1+y0))*.5,
    focal,
  };
}

// A continuous dolly around all four sides. Slow down at corner views,
// lift above the top edge, then descend toward the opposite face.
export function cinemaView(w:number,h:number,time:number,heading:number,elevation:number) {
  const phase = time*Math.PI/32;
  const yaw = heading+phase+.106*Math.sin(4*phase);
  const pitch = elevation + .145*Math.sin(3*phase) + .056*Math.sin(5*phase);
  const distance = DISTANCE - 1080*Math.sin(2*phase);
  return cubeView(w,h,yaw,pitch,distance);
}
