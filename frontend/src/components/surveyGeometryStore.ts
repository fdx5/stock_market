import * as THREE from 'three';
import type {SurveyPart} from './droneSurveyWorker';

/** Append measured geometry without cloning/reuploading the preceding batches.
 * Capacity grows geometrically, with at most 4 MiB per ordinary chunk. A single
 * larger source model is retained intact in its own exact-sized chunk. */
const CHUNK_BYTES=4*1024*1024;
export type SurveyGeometryEntry={geo:THREE.BufferGeometry;spans:Uint32Array;material:number;vertices:number;indices:number;vertexCapacity:number;indexCapacity:number};
type IndexArray=Uint16Array|Uint32Array;
type Section={geo:THREE.BufferGeometry;start:number;count:number;backup?:IndexArray};
type Shell={error:number;sections:Section[]};

// Independent footprint searches can return the same surveyed shell with
// different base elevations. Its vertical faces still occupy the same plane.
// Use the provider's exact model identity, never proximity to a neighbour.
const flights=new WeakMap<object, Map<string,Shell[]>>();
function setShellVisible(shell:Shell,show:boolean){
 for(const section of shell.sections){
  // The store can grow its buffers while another tile owns this shell.
  const index=section.geo.index!,array=index.array as IndexArray;
  const {start,count}=section;
  if(show){
   if(!section.backup)continue;
   array.set(section.backup,start);
   section.backup=undefined;
  }else{
   if(section.backup)continue;
   section.backup=array.slice(start,start+count);
   array.fill(0,start,start+count);
  }
  index.addUpdateRange(start,count);
  index.needsUpdate=true;
 }
}

export class SurveyGeometryStore{
 private readonly owners:Map<string,Shell[]>;
 private readonly claims=new Map<string,Shell[]>();
 constructor(flight?:object){
  this.owners=(flight && flights.get(flight))??new Map();
  if(flight)flights.set(flight,this.owners);
 }
 private claim(key:string,shell:Shell){
  const list=this.owners.get(key)??[];
  const local=this.claims.get(key)??[];
  // Change ownership only on a GPU-ready commit. Closest registered
  // height wins, with the existing shell retained in the event of a tie.
  if(list.length && shell.error>=list[0].error){
   setShellVisible(shell,false);
   list.push(shell);
  }else{
   if(list.length)setShellVisible(list[0],false);
   list.unshift(shell);
  }
  local.push(shell);
  this.claims.set(key,local);
  this.owners.set(key,list);
 }
 private releaseClaims(){
  for(const [key,local] of this.claims){
   const list=this.owners.get(key)!;
   const remaining=list.filter(shell=>!local.includes(shell));
   if(!remaining.length){this.owners.delete(key);continue;}
   if(remaining[0]!==list[0]){
    remaining.sort((a,b)=>a.error-b.error);
    setShellVisible(remaining[0],true);
   }
   this.owners.set(key,remaining);
  }
  this.claims.clear();
 }
 readonly entries:SurveyGeometryEntry[]=[];
 private active=new Map<string,SurveyGeometryEntry>();
 private disposed=false;
 append(parts:readonly SurveyPart[]){
  if(this.disposed)throw new Error('Survey geometry store is disposed');
  const active=new Map(this.active),length=this.entries.length,newEntries:SurveyGeometryEntry[]=[],touched=new Set<SurveyGeometryEntry>();
  const saved=new Map<SurveyGeometryEntry,{vertices:number;indices:number;spans:Uint32Array;box:THREE.Box3;sphere:THREE.Sphere}>();
  const claims=new Map<string,Shell>();
  const paints:{geo:THREE.BufferGeometry;spans:Uint32Array}[]=[];
  for(const p of parts){
   const key=p.material+':'+!!p.uv+':'+!!p.facade,nv=p.position.length/3,ni=p.index.length;
   const floats=9+(p.uv?2:0)+(p.facade?4:0);
   // Negative slots below -1 carry an individual photographic atlas.
   // A later batch may reuse the slot number but never its material.
   const dedicated=p.material < -1;
   let e=dedicated?undefined:this.active.get(key);
   if(e&&(e.vertices+nv)*floats*4+(e.indices+ni)*4>CHUNK_BYTES)e=undefined;
   if(!e){e={geo:new THREE.BufferGeometry(),spans:new Uint32Array(),material:p.material,vertices:0,indices:0,vertexCapacity:0,indexCapacity:0};e.geo.userData.surveyMaterial=p.material;this.entries.push(e);newEntries.push(e);if(!dedicated)this.active.set(key,e);}
   else if(!saved.has(e))saved.set(e,{vertices:e.vertices,indices:e.indices,spans:e.spans,box:e.geo.boundingBox!.clone(),sphere:e.geo.boundingSphere!.clone()});
   const v=e.vertices,i=e.indices,totalV=v+nv,totalI=i+ni;
   if(totalV>e.vertexCapacity||totalI>e.indexCapacity){
    // Small incoming batches still grow geometrically. On larger city
    // blocks limit speculative storage to 128 KiB across all attributes.
    // Keep the conservative 32-bit ceiling even when indices fit in 16 bits.
    const used=Math.max(1,totalV*floats*4+totalI*4);
    // A photo atlas has one immutable owner and can never be appended
    // to. Do not reserve speculative capacity for every high-rise.
    const scale=dedicated?1:Math.min(1.25,1+131072/used,CHUNK_BYTES/used);
    const vc=Math.max(totalV,Math.floor(totalV*scale)),ic=Math.max(totalI,Math.floor(totalI*scale));
    for(const [name,size,src] of [['position',3,p.position],['normal',3,p.normal],['color',3,p.color],['uv',2,p.uv],['facade',4,p.facade]] as const){
     if(!src)continue;const previous=e.geo.getAttribute(name),array=new Float32Array(vc*size);
     if(previous)array.set((previous.array as Float32Array).subarray(0,v*size));
     e.geo.setAttribute(name,new THREE.BufferAttribute(array,size));
    }
    // Decide on *capacity*, not live vertices. Appends cannot overflow
    // the index type. Growth across the threshold promotes existing values
    // and still lets a hidden owner restore its earlier, narrow backup.
    const index=vc<=65535?new Uint16Array(ic):new Uint32Array(ic);
    if(e.geo.index)index.set((e.geo.index.array as IndexArray).subarray(0,i));
    e.geo.setIndex(new THREE.BufferAttribute(index,1));e.vertexCapacity=vc;e.indexCapacity=ic;
   }
   for(const [name,size,src] of [['position',3,p.position],['normal',3,p.normal],['color',3,p.color],['uv',2,p.uv],['facade',4,p.facade]] as const){
    if(!src)continue;const a=e.geo.getAttribute(name) as THREE.BufferAttribute;(a.array as Float32Array).set(src,v*size);a.addUpdateRange(v*size,src.length);a.needsUpdate=true;
   }
   const index=e.geo.index!;for(let k=0;k<ni;k++)index.array[i+k]=p.index[k]+v;index.addUpdateRange(i,ni);index.needsUpdate=true;
   if(p.models)for(const range of p.models){
    const shell=claims.get(range.key)??{error:range.error,sections:[] as Section[]};
    shell.sections.push({geo:e.geo,start:i+range.start,count:range.count});
    claims.set(range.key,shell);
   }
   const added=p.paintSpans.slice();for(let k=2;k<added.length;k+=5)added[k]+=v;
   const spans=new Uint32Array(e.spans.length+added.length);spans.set(e.spans);spans.set(added,e.spans.length);e.spans=spans;
   // GPU preparation reads the full buffers. Keep the previous visible range
   // until the caller hides the matching coarse owners in the same turn.
   if(!i)e.geo.setDrawRange(0,0);
   e.vertices=totalV;e.indices=totalI;
   const box=new THREE.Box3(new THREE.Vector3(...p.box.slice(0,3) as [number,number,number]),new THREE.Vector3(...p.box.slice(3) as [number,number,number]));
   if(e.geo.boundingBox)e.geo.boundingBox.union(box);else e.geo.boundingBox=box;
   e.geo.boundingSphere=e.geo.boundingBox.getBoundingSphere(new THREE.Sphere());touched.add(e);paints.push({geo:e.geo,spans:added});
  }
  let settled=false;
  return{newEntries,touched:[...touched],paints,commit:()=>{
   if(settled||this.disposed)return;
   for(const [key,shell] of claims)this.claim(key,shell);
   for(const e of touched)e.geo.setDrawRange(0,e.indices);
   settled=true;
  },rollback:()=>{
   if(settled||this.disposed)return;settled=true;
   for(const [e,s]of saved){e.vertices=s.vertices;e.indices=s.indices;e.spans=s.spans;e.geo.setDrawRange(0,s.indices);e.geo.boundingBox=s.box;e.geo.boundingSphere=s.sphere;}
   for(const e of newEntries)e.geo.dispose();this.entries.length=length;this.active=active;
  }};
 }
 dispose(){if(this.disposed)return;this.disposed=true;this.releaseClaims();for(const e of this.entries)e.geo.dispose();this.entries.length=0;this.active.clear();}
}
