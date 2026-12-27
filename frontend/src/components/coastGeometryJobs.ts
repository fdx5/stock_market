import type {RoofPart} from './surveyRoofRaster';
import * as THREE from 'three';
import {SceneWorkerPool} from './sceneWorkerPool';
import type {CoastGeometryJob,CoastGeometryResult} from './coastGeometryWorker';
import type {FieldData,HeightGrid} from './waterCore';
import type {CoastData} from './coastField';
/** Exact coastline clipping and ground normal reconstruction off the render thread. */
export class CoastGeometryJobs{
  private pool=new SceneWorkerPool<CoastGeometryJob,CoastGeometryResult>(()=>new Worker(new URL('./coastGeometryWorker.ts',import.meta.url),{type:'module'}),1,30000);
  async cut(source:THREE.BufferGeometry,box:[number,number,number,number],matrix:THREE.Matrix4,inside:boolean,signal:AbortSignal,coast?:CoastData,skirtDepth=0){
    if(signal.aborted||!source.index)return null;
    const attributes:Extract<CoastGeometryJob,{kind:'cut'}>['attributes']={};
    for(const[k,a]of Object.entries(source.attributes)){
      if(!(a instanceof THREE.BufferAttribute)||!(a.array instanceof Float32Array))return null;
      attributes[k]={array:a.array,size:a.itemSize,normalized:a.normalized};
    }
    // Live geometry stays owned by the scene; structured cloning copies only its
    // packed arrays, avoiding hundreds of thousands of temporary vertex objects.
    const res=await this.pool.run({kind:'cut',attributes,index:source.index.array as Uint32Array,box,matrix:Array.from(matrix.elements),inside,coast,skirtDepth},signal);
    return this.geometry(res);
  }
  /** Live arrays are copied into the existing single-worker queue. Never
   * publish a stale grade over newer river, coast or road adjustments. */
  async relief(source:THREE.BufferGeometry,visible:THREE.BufferGeometry,signal:AbortSignal){
    const grid=source.userData.grid;
    if(!grid||signal.aborted||source===visible)return false;
    const a=source.attributes.position,b=source.attributes.normal;
    const p=visible.attributes.position,n=visible.attributes.normal;
    const attrs=[a,b,p,n];
    if(!attrs.every(v=>v instanceof THREE.BufferAttribute&&v.itemSize===3&&v.array instanceof Float32Array))
      return false;
    const versions=attrs.map(v=>(v as THREE.BufferAttribute).version);
    const res=await this.pool.run({kind:'relief',grid,ground:a.array as Float32Array,normals:b.array as Float32Array,
      position:p.array as Float32Array,normal:n.array as Float32Array},signal);
    if(!res||res.error||signal.aborted||
       a!==source.attributes.position||b!==source.attributes.normal||
       p!==visible.attributes.position||n!==visible.attributes.normal||
       attrs.some((v,i)=>(v as THREE.BufferAttribute).version!==versions[i]))return false;
    const {x,y,z,radius}=res.sphere;
    if(radius<0)return true; // no change
    const pos=res.attributes.position.array,norm=res.attributes.normal.array;
    if(pos.length!==p.array.length||norm.length!==n.array.length||!Number.isFinite(radius))return false;
    p.array.set(pos);n.array.set(norm);
    p.needsUpdate=true;n.needsUpdate=true;
    visible.boundingSphere=new THREE.Sphere(new THREE.Vector3(x,y,z),radius);
    visible.boundingBox=null;
    return true;
  }
  /** Only publish a complete bed to the precise geometry it was built from.
   * Grading and coastline jobs can replace or revise either array meanwhile. */
  async bed(geo:THREE.BufferGeometry,field:FieldData,grid:HeightGrid,offset:number,signal:AbortSignal) {
    const p=geo.attributes.position,n=geo.attributes.normal,idx=geo.index;
    if(signal.aborted || !idx || !(p instanceof THREE.BufferAttribute) || !(n instanceof THREE.BufferAttribute)
       || !(p.array instanceof Float32Array))return 'fallback';
    const pv=p.version,nv=n.version,iv=idx.version;
    const position=p.array.slice(),index=Uint32Array.from(idx.array);
    const r=await this.pool.run({kind:'bed',position,index,field,grid,offset},signal,[position.buffer,index.buffer]);
    if(signal.aborted || p!==geo.attributes.position || n!==geo.attributes.normal || idx!==geo.index
      || pv!==p.version || nv!==n.version || iv!==idx.version)return 'stale';
    if(!r || r.error || !Number.isFinite(r.sphere.radius))return 'fallback';
    const {x,y,z,radius}=r.sphere;
    if(radius<0)return 'ready';
    const next=r.attributes.position?.array,normals=r.attributes.normal?.array;
    if(next?.length!==p.array.length || normals?.length!==n.array.length)return 'fallback';
    p.array.set(next);n.array.set(normals);p.needsUpdate=n.needsUpdate=true;
    geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(x,y,z),radius);
    geo.boundingBox=null;
    return 'ready';
  }
  async roofs(parts:RoofPart[],grid:HeightGrid,signal:AbortSignal){
    const transfer:Transferable[]=[];
    for(const p of parts){
      transfer.push(p.position.buffer);
      if(p.index)transfer.push(p.index.buffer);
    }
    const reply=await this.pool.run({kind:'roofs',parts,grid},signal,transfer,100);
    return !reply||reply.error||signal.aborted?undefined:reply.roofs;
  }
  async normals(position:Float32Array,index:Uint32Array,signal:AbortSignal){
    const res=await this.pool.run({kind:'normals',position,index},signal,[position.buffer,index.buffer]);
    return this.geometry(res);
  }
  async sink(source:THREE.BufferGeometry,coast:CoastData,heightOffset:number,signal:AbortSignal){
    if(signal.aborted||!source.index)return null;
    const attributes:Extract<CoastGeometryJob,{kind:'sink'}>['attributes']={};
    for(const[k,a]of Object.entries(source.attributes)){
      if(!(a instanceof THREE.BufferAttribute)||!(a.array instanceof Float32Array))return null;
      attributes[k]={array:a.array,size:a.itemSize,normalized:a.normalized};
    }
    return this.geometry(await this.pool.run({kind:'sink',attributes,index:Uint32Array.from(source.index.array),coast,heightOffset},signal));
  }
  private geometry(res:CoastGeometryResult|null){
    if(!res||res.error)return null;
    const g=new THREE.BufferGeometry();for(const[k,a]of Object.entries(res.attributes))g.setAttribute(k,new THREE.BufferAttribute(a.array,a.size,a.normalized));g.setIndex(new THREE.BufferAttribute(res.index,1));
    g.boundingSphere=new THREE.Sphere(new THREE.Vector3(res.sphere.x,res.sphere.y,res.sphere.z),res.sphere.radius);return g;
  }
  dispose(){this.pool.dispose();}
}
