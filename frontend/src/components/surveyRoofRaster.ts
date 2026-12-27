import * as THREE from 'three';

export type RoofGrid={x0:number;y0:number;nx:number;ny:number;h:Float32Array};
export type RoofPart={position:Float32Array;index:Uint32Array|Uint16Array|null;
  start:number;count:number;matrix:number[]};

/** Only the active draw range counts. An allocated survey buffer can be
 * much larger than its contents and an index edit can hide whole walls. */
export function roofParts(group:THREE.Group){
  const parts:RoofPart[]=[];
  for(const o of group.children){
    const g=(o as THREE.Mesh).geometry,p=g?.getAttribute('position');
    if(!p)continue;
    const index=g.index?.array??null;
    if(!(p instanceof THREE.BufferAttribute)||!(p.array instanceof Float32Array)||p.itemSize!==3||
      (index && !(index instanceof Uint32Array||index instanceof Uint16Array)))return null;
    const start=Math.max(0,g.drawRange.start);
    const count=Math.min(g.drawRange.count,(index?.length??p.count)-start);
    if(count>=3)parts.push({position:p.array,index,start,count,matrix:Array.from(o.matrixWorld.elements)});
  }
  return parts;
}

/** Transfer private snapshots, never the scene's live geometry. If the
 * memory limit would be exceeded, use the cooperative path directly. */
export async function copyRoofParts(parts:RoofPart[],pace:()=>Promise<boolean>){
  let left=20*1024*1024;
  const out:RoofPart[]=[];
  let until=performance.now()+1;
  for(const p of parts){
    left-=p.position.byteLength+(p.index?p.count*p.index.BYTES_PER_ELEMENT:0);
    if(left<0)return null;
    if(performance.now()>until){
      if(!await pace())return null;
      until=performance.now()+1;
    }
    const index=p.index?.slice(p.start,p.start+p.count)??null;
    out.push({...p,index,start:index?0:p.start,position:p.position.slice()});
  }
  return out;
}

function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

// Two passes bound temporary memory independently of triangle count.
// Identical cell centres, edge-on distance test and barycentric tolerance
// in the worker and the fallback. Heights remain in the view's frame.
export function* rasterRoof(parts:RoofPart[],at:(x:number,y:number)=>number):Generator<void,RoofGrid|null>{
  const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,nx=0,ny=0;
  let h:Float32Array=new Float32Array(0),ticks=0;
  for(let pass=0;pass<2;pass++){
    for(const {position,index,start,count,matrix} of parts){
      const mw=new THREE.Matrix4().fromArray(matrix);
      for(let k=start;k+2<start+count;k+=3){
        if((++ticks&255)===0)yield;
        const i=index?index[k]:k,j=index?index[k+1]:k+1,l=index?index[k+2]:k+2;
        if(i===j&&j===l)continue;
        a.fromArray(position,i*3).applyMatrix4(mw);
        b.fromArray(position,j*3).applyMatrix4(mw);
        c.fromArray(position,l*3).applyMatrix4(mw);
        const top=Math.max(a.y,b.y,c.y),ax=a.x,ay=-a.z,bx=b.x,by=-b.z,cx=c.x,cy=-c.z;
        if(!Number.isFinite(ax+ay+bx+by+cx+cy+top)||top<at((ax+bx+cx)/3,(ay+by+cy)/3)+1.2)continue;
        if(!pass){
          x0=Math.min(x0,ax,bx,cx);x1=Math.max(x1,ax,bx,cx);
          y0=Math.min(y0,ay,by,cy);y1=Math.max(y1,ay,by,cy);
          continue;
        }
        const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) - x0)), maxX = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx) - x0));
        const minY = Math.max(0, Math.floor(Math.min(ay, by, cy) - y0)), maxY = Math.min(ny - 1, Math.floor(Math.max(ay, by, cy) - y0));
        const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        for (let row = minY; row <= maxY; row++) for (let col = minX; col <= maxX; col++) {
          if((++ticks&2047)===0)yield;
          const px = x0 + col + 0.5, py = y0 + row + 0.5;
          // (inside the triangle seen from above; a wall's edge-on triangle marks only the cells its line
          // runs through — not its whole bounding box, which for a diagonal wall is a wide rectangle)
          let inside: boolean;
          if (Math.abs(den) < 1e-4) inside = Math.min(segDist(px, py, ax, ay, bx, by), segDist(px, py, bx, by, cx, cy), segDist(px, py, cx, cy, ax, ay)) < 0.72;
          else { const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den; inside = l1 >= -0.05 && l2 >= -0.05 && 1 - l1 - l2 >= -0.05; }
          if (inside && top > h[row * nx + col]) h[row * nx + col] = top;
        }
      }
    }
    if(pass===0){
      if(!Number.isFinite(x0))return null;
      x0=Math.floor(x0);y0=Math.floor(y0);
      nx=Math.ceil(x1)-x0+1;ny=Math.ceil(y1)-y0+1;
      if(nx*ny>6_000_000)return null;
      h=new Float32Array(nx*ny).fill(-1e4);
    }
  }
  return {x0,y0,nx,ny,h};
}
