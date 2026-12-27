import * as THREE from "three";
import { gridNormals, type Terrain } from "./sceneTerrain";

/** Preserve every existing close sample. The old quadratic spacing could
 * stretch one triangle over a whole field at the border. Sample the outer
 * band at the source DEM scale and put an actual vertex at the tile join. */
export function groundAxis(T:number,G:number,segs:number,join=0) {
  const a=.84, values:number[]=[];
  for(let k=0;k<=segs;k++) {
    const u=k/segs*2-1,v=Math.abs(u);
    values.push(Math.sign(u)*(v<=a ? v/a*T : T+(G-T)*((v-a)/(1-a))**2));
  }
  if(!(join>0 && G>join && G>T))return new Float64Array(values);
  const inside=values.filter(x=>Math.abs(x)<Math.min(join,T)-.01);
  if(!inside.length)return new Float64Array(values);
  const outer=values.filter(x=>x>join+.01);
  const ring:number[]=[join];
  for(let d=join-8;d>inside[inside.length-1]+.01;d-=8) ring.push(d);
  const side=[...ring.reverse(),...outer];
  return new Float64Array([...side.map(x=>-x).reverse(),...inside,...side]);
}

export async function makeGroundGeometry(T: number, G: number, terrain: Terrain, segs: number, pace: () => Promise<boolean>, join=0) {
  const xs=groundAxis(T,G,segs,join);
  const row=xs.length,ys=Float64Array.from(xs,x=>-x);
  const geo = new THREE.PlaneGeometry(2, 2, row-1, row-1);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute, uvA = geo.getAttribute("uv") as THREE.BufferAttribute;
  const P = pos.array as Float32Array, UV = uvA.array as Float32Array;
  // (a fine grid is 100k terrain lookups: laid a few rows at a time)
  for (let j = 0; j < row; j++) {
    const y = ys[j];
    for (let i = 0; i < row; i++) {
      const k = j * row + i, x = xs[i], z = terrain.at(x, y);
      P[k * 3] = x; P[k * 3 + 1] = y; P[k * 3 + 2] = z;
      UV[k * 2] = (x + T) / (2 * T); UV[k * 2 + 1] = (y + T) / (2 * T);
    }
    if (!await pace()) return null;
  }
  // Normals straight from the height grid (sceneTerrain.gridNormals): the same smooth shading as
  // computeVertexNormals, without its pass over 200k triangles.
  geo.userData.grid = { xs, ys };
  if (!await pace()) return null;
  gridNormals(geo);
  pos.needsUpdate = true; uvA.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}
