import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';
function load(file,extra={}){
 const source=readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8').replace(/^import [^\n]*\n/gm,'');
 const scope={module:{exports:{}},exports:{},THREE,...extra};
 vm.runInNewContext(transformSync(source,{loader:'ts',format:'cjs'}).code,scope);return scope.module.exports;
}
const landscape=load('landscapeDiversity.ts'),{PARK_TREE_STYLES}=landscape,{treeFoliageTone}=load('foliageTone.ts');
const pool=load('dronePlantPool.ts');
const rng=seed=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
const grove=bounded=>load('sceneGroves.ts',{...landscape,...pool,treeFoliageTone,rng,performance,hybridSceneEnabled:()=>false,prepareInstanceKernel:async()=>undefined,frameSlice:async()=>{},sceneDeviceBudget:()=>({constrained:bounded})});

test('lower tree detail preserves every branch and shares the same leaf indices',()=>{
 const {crownIndices}=grove(true);
 const order=Array.from({length:192*12},(_,i)=>i);
 const full=crownIndices(order,192),medium=crownIndices(order,96),far=crownIndices(order,48);
 assert.equal(new Set(full).size,order.length);
 assert.deepEqual(full.slice(0,medium.length),medium);
 assert.deepEqual(medium.slice(0,far.length),far);
 assert.equal(new Set(medium).size,96*12);
 assert.equal(new Set(far).size,48*12);
 for(let i=0;i<48;i++){
  const first=far[i*12];
  assert.equal(Math.floor(first/48),i);
  assert.equal(first%12,0);
  for(let k=0;k<4;k++){
   const start=(i+k*48)*12;
   assert.equal(Math.floor(full[start]/48),i);
   assert.deepEqual(Array.from(full.slice(start,start+12)),order.slice(full[start],full[start]+12));
  }
 }
});

test('flight crowns retain branches around the trunk and outward shading at every scale',()=>{
 const {treeMeshModel}=grove(false);
 for(let species=0;species<5;species++)for(const count of [192,96,48,24]){
  const g=treeMeshModel(species,1,count,3),{position,normal}=g.attributes;
  const read=(attr,i)=>new THREE.Vector3().fromBufferAttribute(attr,i);
  const sectors=new Set();
  for(let i=0;i<count*12;i+=3){
   const a=read(position,i),b=read(position,i+1),c=read(position,i+2),n=read(normal,i);
   assert.ok(Math.abs(n.length()-1)<1e-6);
   assert.ok(b.sub(a).cross(c.sub(a)).dot(n)>0);
   if(i%12===0){
    const p=new THREE.Vector3();
    for(let j=0;j<12;j++)p.add(read(position,i+j));
    sectors.add(Math.floor(Math.atan2(p.z,p.x)*6/Math.PI));
   }
  }
  assert.ok(sectors.size>=10);
  g.dispose();
 }
});

test('cancelled forest construction frees every temporary WASM batch',async()=>{
 let tick=0,batches=[];
 class Batch{constructor(){batches.push(this);}dispose(){this.closed=true;}}
 const api=load('sceneGroves.ts',{...landscape,...pool,treeFoliageTone,rng,performance:{now:()=>tick+=4},hybridSceneEnabled:()=>true,prepareInstanceKernel:async()=>({}),InstanceBatch:Batch,frameSlice:async()=>{},sceneDeviceBudget:()=>({constrained:true})});
 await assert.rejects(api.groveForest([{pattern:0,points:[[10,20],[300,20]]}],{at:()=>4},91,null,true,1,async()=>{if(batches.length>=2)throw Error('cancelled');}),/cancelled/);
 assert.ok(batches.length>0);assert.ok(batches.every(b=>b.closed));
});
test('all five reduced models retain closed leaves, a trunk and three branches',()=>{
 const {treeMeshModel}=grove(true);
 for(let species=0;species<5;species++)for(const leaves of [192,96,48]){
  const g=treeMeshModel(species,1,leaves),m=g.userData.treeModel;
  assert.equal(g.index.count/3,leaves*4+32);
  assert.equal(m.leafVertices,leaves*12);assert.ok(m.exposedTrunk>2);
  assert.ok(g.boundingSphere.radius>5);assert.ok(Number.isFinite(g.boundingSphere.radius));
  g.dispose();
 }
});
test('bounded forests keep every root and tree height while reducing distant triangles and sharing geometry',async()=>{
 const patches=[{pattern:0,points:[[10,20],[300,20],[650,20],[800,90],[720,-90]]}],terrain={at:()=>4},texture=new THREE.Texture();
 const full=await grove(false).groveForest(patches,terrain,91,texture,true,1,async()=>{});
 const api=grove(true),small=await api.groveForest(patches,terrain,91,texture,true,1,async()=>{});
 const second=await api.groveForest(patches,terrain,91,texture,true,1,async()=>{});
 const a=full.group.userData.forestBudget,b=small.group.userData.forestBudget;
 assert.deepEqual(JSON.stringify(a.roots),JSON.stringify(b.roots));assert.equal(a.clusterCanopies,b.clusterCanopies);
 assert.equal(a.minTreeHeight,b.minTreeHeight);assert.equal(a.maxTreeHeight,b.maxTreeHeight);
 assert.ok(b.triangles<a.triangles*.5);assert.equal(b.triangles,800+416+224*3);
 assert.equal(small.group.children[0].geometry,second.group.children[0].geometry);
 full.dispose();small.dispose();second.dispose();texture.dispose();
});

test('woodland stand patterns are stable in the parcel worker and vary across world coordinates',()=>{
 const {woodlandPatchPattern}=landscape,worker=vm.runInNewContext('('+woodlandPatchPattern.toString()+')'),counts=new Set();
 for(let x=-480;x<480;x+=24)for(let y=-480;y<480;y+=24){
  const pattern=woodlandPatchPattern(x+11000000,y+4100000);counts.add(pattern);
  assert.equal(worker(x+11000000,y+4100000),pattern);
  assert.equal(woodlandPatchPattern(x+11000000,y+4100000),pattern);
 }
 assert.equal(counts.size,5);
});

test('five forest stands mix species, heights and crown widths without changing roots or shared models',async()=>{
 const api=grove(true),terrain={at:(x,y)=>x*.04+y*.08},stands=[];let previousRoots;
 for(let pattern=0;pattern<5;pattern++){
  const points=Array.from({length:400},(_,i)=>[i%20*7,Math.floor(i/20)*7]);
  const built=await api.groveForest([{pattern,points}],terrain,97,null,false,1,async()=>{}),b=built.group.userData.forestBudget;
  assert.ok(b.clusterCanopies>55);assert.equal(Object.keys(b.speciesCounts).length,5);
  if(previousRoots)assert.equal(JSON.stringify(b.roots),previousRoots,'all stands keep the original planting density');previousRoots=JSON.stringify(b.roots);
  assert.equal(Object.keys(b.standCounts)[0],landscape.WOODLAND_STANDS[pattern].name);
  assert.ok(b.maxTreeHeight/b.minTreeHeight>1.5);
  for(const [x,y,floor]of b.roots){assert.ok(points.some(p=>p[0]===x&&p[1]===y));assert.equal(floor,terrain.at(x,y));}
  const widths=[];for(const mesh of built.group.children.filter(m=>m.name.endsWith('leaves'))){
   const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3();
   for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);matrix.decompose(position,rotation,scale);assert.ok(Math.abs(position.y-terrain.at(position.x,-position.z))<.001);widths.push(scale.x/scale.y);}
  }
  stands.push({meanWidth:widths.reduce((a,b)=>a+b,0)/widths.length,max:b.maxTreeHeight,geometryBytes:b.geometryBytes});built.dispose();
 }
 assert.ok(stands[2].meanWidth>stands[1].meanWidth*1.25,'broadleaf stands have wider crowns than pine stands');
 assert.ok(stands[3].max<stands[1].max,'young woodland includes shorter trees');
 assert.ok(stands.every(s=>s.geometryBytes===stands[0].geometryBytes),'variation reuses the existing geometry budget');
});

test('stand variation preserves the previous crown area budget, tree geometry and LOD',async()=>{
 const api=grove(false),terrain={at:()=>0},seed=97;
 for(let pattern=0;pattern<5;pattern++){
  const points=Array.from({length:400},(_,i)=>[i%20*12,Math.floor(i/20)*12]);
  const built=await api.groveForest([{pattern,points}],terrain,seed,null,false,1,async()=>{}),m=new THREE.Matrix4(),p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();
  for(const mesh of built.group.children.filter(m=>m.name.endsWith('leaves')))for(let i=0;i<mesh.count;i++){
   mesh.getMatrixAt(i,m);m.decompose(p,q,s);const x=p.x,y=-p.z,density=api.woodlandDensity(x,y),random=rng(seed+Math.round(x*100)*421+Math.round(y*100)*1193);
   const previous=(.72+random()*.38+density.cluster*.16)*density.crownScale;
   assert.ok(Math.abs(s.x*s.z-previous*previous)<previous*previous*2e-6,'random widths must not multiply the old crown area');
   assert.equal(mesh.geometry.index.count/3,192*4,'all original full-detail leaves remain');
  }
  built.dispose();
 }
});

test('six-sided stems and three tapering limbs fit the shared 24-vertex bark slice',()=>{
 const {treeMeshModel}=grove(false);
 for(let species=0;species<5;species++){
  const g=treeMeshModel(species),{leafVertices,leafTriangles}=g.userData.treeModel;
  const {position,normal}=g.attributes,ids=g.index.array.slice(leafTriangles*3);
  assert.equal(position.count-leafVertices,24);
  assert.equal(ids.length,96);
  assert.equal(new Set(ids.slice(0,60)).size,12);
  const edges=new Map();
  for(let i=0;i<ids.length;i+=3){
   const [a,b,c]=ids.slice(i,i+3);
   for(const [u,v] of [[a,b],[b,c],[c,a]]){
    const key=Math.min(u,v)+':'+Math.max(u,v);
    edges.set(key,(edges.get(key)??0)+1);
   }
   const pt=v=>new THREE.Vector3().fromBufferAttribute(position,v);
   const n=[a,b,c].reduce((sum,v)=>sum.add(new THREE.Vector3().fromBufferAttribute(normal,v)),new THREE.Vector3());
   assert.ok(pt(b).sub(pt(a)).cross(pt(c).sub(pt(a))).dot(n)>0);
  }
  assert.ok([...edges.values()].every(v=>v===2));
  g.dispose();
 }
});
