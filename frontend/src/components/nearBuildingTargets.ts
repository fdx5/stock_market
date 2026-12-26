import * as THREE from 'three';
import type {BuildingAppearance} from './buildingAppearance';

type Range={owner:string;first:number;count:number};
export type NearBuildingTarget={x:number;y:number;height:number;ground:number;outline:[number,number][];appearance:BuildingAppearance;hide:()=>void;restore:()=>void};
export type NearBuildingSource={objects:THREE.Object3D[];targets:NearBuildingTarget[];roadGuard?:{key:string;roads:[number,number][][];buildings:[number,number][][]}};
/** Rings flattened for a worker message: x,y pairs and each ring's end (in pairs). */
export type PackedRings={xy:Float64Array;ends:Uint32Array};
export type PackedRoadGuard={key:string;roads:PackedRings;buildings:PackedRings};
export function packRings(rings:[number,number][][]):PackedRings{
  let n=0;for(const r of rings)n+=r.length;
  const xy=new Float64Array(n*2),ends=new Uint32Array(rings.length);let o=0;
  rings.forEach((r,i)=>{for(const [x,y] of r){xy[o*2]=x;xy[o*2+1]=y;o++;}ends[i]=o;});
  return {xy,ends};
}
export function unpackRings({xy,ends}:PackedRings):[number,number][][]{
  const out:[number,number][][]=[];let o=0;
  for(const end of ends){const r:[number,number][]=[];for(;o<end;o++)r.push([xy[o*2],xy[o*2+1]]);out.push(r);}
  return out;
}
const packedGuards=new WeakMap<object,PackedRoadGuard>();
/** The road guard as typed arrays, packed once per source. Sent with every detail job (either
 * worker may take it), the nested rings (a complex's 30k road footprints) were a 20 ms clone on
 * the page each time; typed arrays copy in well under a millisecond. */
/** A guard whose roads come packed (a streamed drone tile's, from the scene worker): unpacked only
 * if something reads them as rings. */
export function packedSourceGuard(key:string,roads:PackedRings,buildings:[number,number][][]):NonNullable<NearBuildingSource['roadGuard']>{
  let rings:[number,number][][]|null=null;
  const g={key,buildings,get roads(){return rings??=unpackRings(roads);}};
  packedGuards.set(g,{key,roads,buildings:packRings(buildings)});
  return g;
}
export function packedRoadGuard(g:NearBuildingSource['roadGuard']):PackedRoadGuard|undefined{
  if(!g)return undefined;
  let p=packedGuards.get(g);
  if(!p)packedGuards.set(g,p={key:g.key,roads:packRings(g.roads),buildings:packRings(g.buildings)});
  return p;
}
export type NearBuildingEntry={owner:string;height:number;ground:number;outline:[number,number][];appearance:BuildingAppearance};

/** Preserve ownership through a merged draw. A measured replacement must remove
 * all of its coarse walls/roof/trim, while keeping adjacent owners untouched. */
export function mergedBuildingOwners(mesh:THREE.Mesh,parts:THREE.BufferGeometry[]){
  if(!mesh.geometry.index)mesh.geometry.setIndex(Array.from({length:mesh.geometry.attributes.position.count},(_,i)=>i));
  let first=0;const ranges:Range[]=[];
  for(const g of parts){const count=g.index?.count??g.attributes.position.count;
    if(g.userData.owner)ranges.push({owner:g.userData.owner,first,count});first+=count;}
  mesh.userData.buildingRanges=ranges;
}

/** Initial buildings enter the same bounded detail workers as streamed tiles.
 * Closures own only ranges in existing shared geometry, never duplicated models.
 * GPU-ready replacement calls hide; leaving the flight restores the overview. */
export function nearBuildingSource(entries:NearBuildingEntry[],objects:THREE.Object3D[]):NearBuildingSource{
  const owners=new Map<string,{geo?:THREE.BufferGeometry;first:number;count:number;mesh?:THREE.InstancedMesh}[]>();
  for(const obj of objects){const mesh=obj as THREE.Mesh;
    for(const r of mesh.userData.buildingRanges??[]){let rows=owners.get(r.owner);if(!rows)owners.set(r.owner,rows=[]);rows.push({geo:mesh.geometry,first:r.first,count:r.count});}
    (mesh.userData.buildingInstances as string[]|undefined)?.forEach((owner,first)=>{let rows=owners.get(owner);if(!rows)owners.set(owner,rows=[]);rows.push({mesh:mesh as THREE.InstancedMesh,first,count:1});});
  }
  const targets:NearBuildingTarget[]=[];
  for(const entry of entries){const rows=owners.get(entry.owner);if(!rows?.length)continue;
    const saved:{row:typeof rows[number];index?:Uint32Array;matrix?:THREE.Matrix4}[]=[];
    const outline=entry.outline,x=outline.reduce((s,p)=>s+p[0],0)/outline.length,y=outline.reduce((s,p)=>s+p[1],0)/outline.length;
    targets.push({...entry,x,y,hide(){
      if(saved.length)return;
      for(const row of rows){if(row.geo?.index){const a=row.geo.index.array; saved.push({row,index:new Uint32Array(a.subarray(row.first,row.first+row.count))});a.fill(0,row.first,row.first+row.count);row.geo.index.addUpdateRange(row.first,row.count);row.geo.index.needsUpdate=true;}
        else if(row.mesh){const matrix=new THREE.Matrix4();row.mesh.getMatrixAt(row.first,matrix);saved.push({row,matrix});row.mesh.setMatrixAt(row.first,new THREE.Matrix4().makeScale(0,0,0));row.mesh.instanceMatrix.needsUpdate=true;}}
    },restore(){for(const {row,index,matrix} of saved){if(index&&row.geo?.index){row.geo.index.array.set(index,row.first);row.geo.index.addUpdateRange(row.first,row.count);row.geo.index.needsUpdate=true;}else if(matrix&&row.mesh){row.mesh.setMatrixAt(row.first,matrix);row.mesh.instanceMatrix.needsUpdate=true;}}saved.length=0;}});
  }
  return{objects,targets};
}
