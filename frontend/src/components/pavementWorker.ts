/// <reference lib="webworker" />
import {markingGeometry,type MarkingJob,asphaltGeometry,type AsphaltJob,pavementGeometry,type PavementJob} from './pavementGeometry';
const scope=self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage=async({data}:MessageEvent<PavementJob|AsphaltJob|MarkingJob>)=>{
  try{
    const result='junctions' in data?await markingGeometry(data):'carriageways' in data?await asphaltGeometry(data):await pavementGeometry(data);
    const buffers=new Set<ArrayBuffer>();
    for(const p of 'parts' in result?result.parts:[result]){
      for(const a of p.attributes)buffers.add(a.array.buffer as ArrayBuffer);
      if(p.index)buffers.add(p.index.buffer as ArrayBuffer);
    }
    if('cut' in result&&result.cut){
      buffers.add(result.cut.position.buffer as ArrayBuffer);
      buffers.add(result.cut.normal.buffer as ArrayBuffer);
    }
    scope.postMessage({result},[...buffers]);
  }catch{scope.postMessage({error:'pavement geometry unavailable'});}
};
