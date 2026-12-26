import * as THREE from 'three';
import {roadPaintLayer,type TrafficArms} from './sceneStreet';
import {unpackWalk,type MarkingJob,type MarkingResult,type AsphaltJob,type AsphaltResult,type PavementJob,type PavementResult} from './pavementGeometry';
import {paintSidewalks} from './sceneSidewalk';

/** Traffic fitting decorates paths with simulator closures. Never send
 * those across structured clone. Preserve the fitted line and profile. */
export function fittedCarriageways(roads:AsphaltJob['carriageways']){
  return roads.map(road=>{
    const {sample: _sampler,cum: _distances,len: _length,...geometry}=road as typeof road&{
      sample?:unknown;cum?:unknown;len?:number};
    return geometry;
  });
}

export function markingInputs(arms:TrafficArms):Pick<MarkingJob,'junctions'|'carriageways'|'crossings'>{
  return {
    carriageways:fittedCarriageways(arms.roads),crossings:arms.crossings,
    junctions:arms.roads.map((_,i)=>[arms.at(i,true),arms.at(i,false),arms.inside(i)]),
  };
}

export function markingLayer(result:MarkingResult){
  return roadPaintLayer(result.parts.map(part=>{
    const geometry=unpackWalk(part);
    const [x,y,z,r]=part.sphere;
    geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(x,y,z),r);
    geometry.userData.roadProfiles=result.profiles;
    return {geometry,color:part.color};
  }),result.coverage);
}

export function preparePavements(job:MarkingJob,signal:AbortSignal):Promise<MarkingResult>;
export function preparePavements(job:PavementJob,signal:AbortSignal):Promise<PavementResult>;
export function preparePavements(job:AsphaltJob,signal:AbortSignal):Promise<AsphaltResult>;
export function preparePavements(job:AsphaltJob|PavementJob|MarkingJob,signal:AbortSignal):Promise<AsphaltResult|PavementResult|MarkingResult>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(Error('pavement cancelled'));return;}
    const worker=new Worker(new URL('./pavementWorker.ts',import.meta.url),{type:'module'});
    let done=false;
    const finish=(error?:Error,result?:PavementResult|AsphaltResult|MarkingResult)=>{
      if(done)return;
      done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();
      if(error)reject(error);else resolve(result!);
    };
    const abort=()=>finish(Error('pavement cancelled'));
    const timer=setTimeout(()=>finish(Error('pavement timeout')),42000);
    signal.addEventListener('abort',abort,{once:true});
    worker.onmessage=e=>e.data?.result?finish(undefined,e.data.result):finish(Error('pavement unavailable'));
    worker.onerror=worker.onmessageerror=()=>finish(Error('pavement worker failed'));
    // Ground and asphalt are live in the view. Transfer only worker outputs.
    try{worker.postMessage(job);}catch{finish(Error('pavement inputs unavailable'));}
  });
}

export function pavementLayer(result:PavementResult){
  return paintSidewalks(result.parts.map(part=>{
    const geo=unpackWalk(part),b=part.sphere;
    geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(b[0],b[1],b[2]),b[3]);
    return {kind:part.kind,geo};
  }));
}


export function unpackAsphalt(result:AsphaltResult){
  const geo=unpackWalk(result),b=result.sphere;
  geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(b[0],b[1],b[2]),b[3]);
  geo.userData.roadProfiles=result.profiles;
  return geo;
}

/** Only publish to the original owner's unmodified grid. Existing attributes
 * stay bound to picking, water, the drone and both renderers. */
export function installRoadGrade(ground:THREE.BufferGeometry,result:AsphaltResult,source:THREE.BufferAttribute,version:number){
  if(ground.getAttribute('position')!==source||version!==source.version)return false;
  const c=result.cut;
  if(!c)return true;
  const normal=ground.getAttribute('normal');
  if(!normal||c.position.length!==source.array.length||normal.array.length!==c.normal.length)return false;
  source.array.set(c.position);
  normal.array.set(c.normal);
  source.needsUpdate=true;normal.needsUpdate=true;
  const b=c.sphere;
  ground.boundingSphere=new THREE.Sphere(new THREE.Vector3(b[0],b[1],b[2]),b[3]);
  return true;
}
