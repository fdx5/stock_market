import * as THREE from 'three';
import type {InitialRoadJob} from './initialRoadGeometry';
import type {Terrain} from './sceneTerrain';
import {fieldFrom,gridAt,type FieldData} from './waterCore';
import {roadApproachTerrain} from './roadApproaches';
import {nearestRoadPoint,roadHeight,roadLevel,roadProfileKey} from './roadLevels';
import {cutGroundToRoads,drapeRoadSurface,roadSurfaceHeight} from './roadDrape';
import {buildRoadMarkings,carriagewayGeometry,type ArmLayout,type TrafficArms} from './sceneStreet';
import {sidewalkGeometry,type Run,type TreePit} from './sceneSidewalk';
import {excludeSurface} from './surfaceExclusion';
import {seaOutsideBox} from './coastGeometry';

export type WalkWire={
  attributes:{name:string;size:number;array:Float32Array}[];
  index:Uint16Array|Uint32Array|null;
};
export type PavementJob=InitialRoadJob&{
  sea?:FieldData;runs:Run[];pits:TreePit[];
  asphalt?:WalkWire&{profiles?:Map<string,number>};
};
export type PavementResult={
  parts:(WalkWire&{kind:number;sphere:[number,number,number,number]})[];
  ms:number;timings:number[];
};

export function walkReference(terrain:Terrain,asphalt?:ReturnType<typeof roadSurfaceHeight>|null):Terrain {
  return {...terrain,roadAt:(road,x,y)=>{
    const near=nearestRoadPoint(road.line,x,y);
    const scale=Math.min(1,(road.width/2)/Math.max(1e-6,near.distance));
    const sx=near.point[0]+(x-near.point[0])*scale,sy=near.point[1]+(y-near.point[1])*scale;
    const reference=roadHeight(road,terrain,sx,sy)+.08,level=roadLevel(road);
    return asphalt?.(sx,sy,reference,level,level?roadProfileKey(road):undefined)??reference;
  }};
}

export function packWalk(g:THREE.BufferGeometry):WalkWire {
  return {attributes:Object.entries(g.attributes).map(([name,a])=>({name,size:a.itemSize,array:a.array as Float32Array})),
    index:g.index?.array as Uint16Array|Uint32Array??null};
}
export function unpackWalk(src:WalkWire) {
  const g=new THREE.BufferGeometry();
  for(const a of src.attributes)g.setAttribute(a.name,new THREE.BufferAttribute(a.array,a.size));
  if(src.index)g.setIndex(new THREE.BufferAttribute(src.index,1));
  return g;
}

export type AsphaltJob=Pick<PavementJob,'terrain'|'roads'|'water'|'sea'>&{
  carriageways:InitialRoadJob['roads'];relief?:Pick<InitialRoadJob,'ground'|'xs'|'ys'>;
};
type Cut={position:Float32Array;normal:Float32Array;sphere:[number,number,number,number]};
export type AsphaltResult=WalkWire&{cut?:Cut;ms:number;profiles:Map<string,number>;sphere:[number,number,number,number]};
function roadGrid(job:Pick<AsphaltJob,'terrain'|'roads'|'water'|'sea'>){
  const at=job.terrain?gridAt(job.terrain):()=>0;
  const river=job.water?fieldFrom(job.water,at):null,sea=job.sea?fieldFrom(job.sea,at):null;
  return roadApproachTerrain(job.roads,{at,grid:job.terrain,base:r=>Math.min(...r.map(q=>at(...q))),
    source:'walk-grid',elevation:null,relief:0,
    waterAt:(x,y)=>sea?.wet(x,y)?sea.level(x,y):river?.wet(x,y)?river.level(x,y):null});
}

export type MarkingJob=AsphaltJob&{
  junctions:[ArmLayout|null,ArmLayout|null,boolean][];
  crossings:TrafficArms['crossings'];
};
export type MarkingResult={
  parts:(WalkWire&{color:number;sphere:[number,number,number,number]})[];
  profiles:Map<string,number>;coverage:unknown;ms:number;
};

// The simulator keeps closures on the main thread. Only the two ends,
// inside-junction flag and actual crossing survey are needed to paint.
export async function markingGeometry(job:MarkingJob):Promise<MarkingResult>{
  const start=performance.now();
  const layer=await buildRoadMarkings(job.carriageways,roadGrid(job),
    (i,start)=>job.junctions[i][start?0:1],i=>job.junctions[i][2],job.crossings);
  try{
    const meshes=layer.group.children as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>[];
    return {
      profiles:meshes[0]?.geometry.userData.roadProfiles??new Map(),
      coverage:layer.group.userData.roadMarkings,
      parts:meshes.map(({geometry:g,material})=>{
        const b=g.boundingSphere!;
        return {...packWalk(g),color:material.color.getHex(),
          sphere:[b.center.x,b.center.y,b.center.z,b.radius] as [number,number,number,number]};
      }),ms:performance.now()-start,
    };
  }finally{layer.dispose();}
}

// The approach grades depend on the original, uncut road network.
// Tessellate the fitted traffic arms against that same height field.
export async function asphaltGeometry(job:AsphaltJob):Promise<AsphaltResult>{
  const start=performance.now();
  const terrain=roadGrid(job);
  let cut:Cut|undefined;
  if(job.relief){
    const {ground,xs,ys}=job.relief;
    const grid=new THREE.BufferGeometry();
    grid.userData.grid={xs,ys};
    const position=new THREE.BufferAttribute(ground,3);
    const normal=new Float32Array(ground.length);
    grid.setAttribute('position',position);
    grid.setAttribute('normal',new THREE.BufferAttribute(normal,3));
    const atGrade=job.carriageways.filter(r=>!['bridge','elevated','tunnel','underpass'].includes(r.structure??''));
    await cutGroundToRoads(grid,atGrade,(i,x,y)=>roadHeight(atGrade[i],terrain,x,y),async()=>true);
    if(position.version){
      const b=grid.boundingSphere!;
      cut={position:ground,normal,sphere:[b.center.x,b.center.y,b.center.z,b.radius]};
    }
    grid.dispose();
  }
  const geo=await carriagewayGeometry(job.carriageways,terrain,true);
  const b=geo.boundingSphere!;
  const result:AsphaltResult={...packWalk(geo),cut,ms:performance.now()-start,profiles:geo.userData.roadProfiles,
    sphere:[b.center.x,b.center.y,b.center.z,b.radius]};
  geo.dispose();
  return result;
}

/** Reproduce all six material passes inside one owner. One copy of the
 * ground, exclusions and optional road deck feeds every step. Do not post
 * intermediate expanded triangle soup to the animation thread. */
export async function pavementGeometry(job:PavementJob):Promise<PavementResult>{
  const start=performance.now(),terrain=roadGrid(job);
  const ground=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(job.ground,3));
  ground.userData.grid={xs:job.xs,ys:job.ys};
  const road=job.asphalt?unpackWalk(job.asphalt):null;
  if(road)road.userData.roadProfiles=job.asphalt!.profiles;
  const h=job.half,go=async()=>true;
  const parts:PavementResult['parts']=[];
  // Keep the original sample positions, dash phase and texture coordinates.
  // Only skip stretches wholly outside the same final clipping square.
  const visible=job.runs.filter(r=>{
    const limit=h+r.half+r.width+3;
    return r.cx.some((x,i)=>Math.abs(x)<=limit&&Math.abs(r.cy[i])<=limit);
  });
  const timings=[performance.now()-start];
  const walks=await sidewalkGeometry(visible,walkReference(terrain,road?roadSurfaceHeight(road):null),
    job.pits.filter(([x,y])=>Math.abs(x)<=h+1&&Math.abs(y)<=h+1),async()=>{});
  timings.push(performance.now()-start);
  for(const {kind,geo} of walks){
    await drapeRoadSurface(geo,ground,go,.17);
    timings.push(performance.now()-start);
    await excludeSurface(geo,job.footprints,go);
    timings.push(performance.now()-start);
    if(!geo.index)geo.setIndex(new THREE.BufferAttribute(Uint32Array.from({length:geo.attributes.position.count},(_,i)=>i),1));
    const bounded=seaOutsideBox(geo,[-h,-h,h,h],new THREE.Matrix4(),true,true);
    if(bounded.index?.count){
      const ix=bounded.index;
      if(ix.count===bounded.attributes.position.count&&ix.array.every((v,k)=>v===k))bounded.setIndex(null);
      bounded.computeBoundingSphere();
      const b=bounded.boundingSphere!;
      parts.push({...packWalk(bounded),kind,sphere:[b.center.x,b.center.y,b.center.z,b.radius]});
    }
    timings.push(performance.now()-start);
    bounded.dispose();geo.dispose();
  }
  ground.dispose();road?.dispose();
  return {parts,timings,ms:performance.now()-start};
}
