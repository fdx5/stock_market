import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the production sync method without a GPU or application API.
const source=readFileSync(new URL('../src/components/tidewater/ComplexRenderer.js',import.meta.url),'utf8');
const begin=source.indexOf('  _moved(obj, mesh) {');
const end=source.indexOf('  /** The materials of a model taken off the scene:',begin);
assert.ok(begin>=0&&end>begin);
function fixture(count=17,materialCost=0){
  let clock=0,nextClock=0;
  class Mesh{
    constructor(geometry,material){this.geometry=geometry;this.material=material;this.matrix={copy(){}};}
  }
  const {sync,_moved,shadowCasters}=vm.runInNewContext('(class Adapter{'+source.slice(begin,end)+'}).prototype',{
    DynamicDrawUsage:35048,leanUpdateOne:()=>{},beginLeanPass:()=>1,
    Mesh,performance:{now:()=>clock},sourceMaterialsMatch:()=>true,sameMatrix:()=>true,
    leanUpdateMatrixWorld:root=>root.updateMatrixWorld(),identityMatrix:()=>false,
    boundTextures:()=>new Set(),updateForestLod:()=>{},READY_COLOUR_PASSES:[],READY_CASTER_PASSES:[],
  });
  const material={userData:{}},nativeMaterial={source:material};
  const objects=Array.from({length:count},()=>({isMesh:true,material,geometry:{},matrixWorld:{},count:1,castShadow:false,userData:{}}));
  const retained=[];
  const adapter={_moved,shadowCasters,shown:true,frameNo:1,meshes:new Map(),materials:new Map([[material,nativeMaterial]]),textures:new Map(),
    renderer:{retainGeometry(meshes){retained.push([...meshes].map(m=>m.geometry));},pipelines:new Map()},
    scene:{add(){},remove(){}},imagesReady:()=>true,material(){clock+=materialCost;return nativeMaterial;}};
  const root={updateMatrixWorld(){},traverseVisible(f){objects.forEach(f);}};
  return {objects,adapter,retained,run(stepMs=100){clock=nextClock;nextClock+=stepMs;sync.call(adapter,root,null);adapter.frameNo++;}};
}

test('shared materials cannot admit an entire tile in one visible frame and none starve',()=>{
  const f=fixture();f.run();assert.equal(f.adapter.meshes.size,4);assert.equal(f.adapter.pending,true);
  for(let i=0;i<4;i++)f.run();
  assert.equal(f.adapter.meshes.size,17);assert.equal(f.adapter.pending,false);
  assert.ok(f.objects.every(o=>f.adapter.meshes.get(o).geometry===o.geometry));
  assert.equal(f.retained.length,0,'additions cannot retire a previously live geometry');
});

test('drone updates dynamic instances on short frames, then discovers new geometry on the next full walk',()=>{
 const f=fixture(1),o=f.objects[0];
 f.adapter.droneSky=1;
 o.isInstancedMesh=true;
 o.instanceMatrix={version:0,usage:35048};
 f.run();
 const mesh=f.adapter.meshes.get(o);
 assert.ok(mesh);
 o.instanceMatrix.version++;o.count=3;
 f.objects.push({...o,geometry:{}});
 f.run();
 assert.equal(mesh.count,3);
 assert.equal(mesh.instVersion,1);
 assert.equal(f.adapter.meshes.size,1);
 f.run();
 assert.equal(f.adapter.meshes.size,2);
});

test('steady drone revisits static objects on frame three and a requested swap ends cruising early',()=>{
 const f=fixture(1),o=f.objects[0];
 f.adapter.droneSky=1;
 Object.assign(o,{isInstancedMesh:true,instanceMatrix:{version:0,usage:35048}});
 f.run();f.adapter.ready=true;
 const mesh=f.adapter.meshes.get(o);
 for(let i=1;i<=2;i++){
   o.count++;o.instanceMatrix.version++;
   f.run();assert.equal(mesh.count,i+1);assert.equal(mesh.instVersion,i);
   assert.equal(f.adapter.longAt,1);
 }
 f.run();assert.equal(f.adapter.longAt,4);
 f.run();assert.equal(f.adapter.longAt,4);
 f.adapter.needsAdmission=true;f.adapter.syncShort=false;
 const replacement={};o.geometry=replacement;
 f.run();assert.equal(f.adapter.longAt,6);assert.equal(mesh.geometry,replacement);
 assert.equal(f.adapter.needsAdmission,false);
});
test('removing a scene object still reconciles its CPU/GPU ownership immediately',()=>{
 const f=fixture(4);f.run();const removed=f.objects.pop().geometry;f.run();
 assert.equal(f.adapter.meshes.size,3);assert.equal(f.retained.length,1);assert.ok(!f.retained[0].includes(removed));
});

test('reused instance batches track their current source bounds after a rail support refresh',()=>{
 const f=fixture(1),o=f.objects[0];Object.assign(o,{isInstancedMesh:true,frustumCulled:true,instanceMatrix:{version:0},boundingSphere:{radius:5}});f.run();const mesh=f.adapter.meshes.get(o);assert.equal(mesh.boundingSphere,o.boundingSphere);
 o.boundingSphere={radius:500};f.run();assert.equal(mesh.boundingSphere,o.boundingSphere);assert.equal(f.adapter.meshes.size,1);
 o.boundingSphere=null;o.computeBoundingSphere=()=>{o.boundingSphere={radius:9};};f.run();assert.equal(mesh.boundingSphere,o.boundingSphere);assert.equal(mesh.boundingSphere.radius,9);
});
test('retiring an unused material releases it without clearing live photographed building pipelines',()=>{
 const f=fixture(1),retired={id:99,dispose(){this.disposed=true;},uniformBlock:{}};
 const source={userData:{}},live={compiled:true};f.adapter.materials.set(source,retired);
 f.adapter.unusedAt=new Map([[source,-25000]]);f.adapter.renderer.pipelines.set('live-photo',live);
 const forgotten=[];f.adapter.renderer.forgetMaterial=m=>forgotten.push(m);
 // A new mesh cannot orphan another material. Retirement runs at the
 // next periodic sweep even if the scene never changes again.
 for(let i=0;i<59;i++)f.run();
 assert.equal(forgotten.length,0);
 f.run();
 assert.deepEqual(forgotten,[retired]);assert.equal(retired.disposed,true);assert.equal(f.adapter.materials.has(source),false);
 assert.equal(f.adapter.renderer.pipelines.get('live-photo'),live);
});

test('geometry replacements keep their visible predecessors while bounded uploads finish',()=>{
  const f=fixture();for(let i=0;i<5;i++)f.run();
  const originals=f.objects.map(o=>o.geometry);f.objects.forEach(o=>{o.geometry={};});
  f.run();
  assert.equal(f.objects.filter(o=>f.adapter.meshes.get(o).geometry===o.geometry).length,4);
  assert.equal(f.adapter.meshes.get(f.objects[4]).geometry,originals[4]);
  assert.ok(f.retained.at(-1).includes(originals[4]));
  for(let i=0;i<4;i++)f.run();
  assert.equal(f.adapter.pending,false);assert.ok(f.objects.every(o=>f.adapter.meshes.get(o).geometry===o.geometry));
});

test('one costly admission progresses without admitting its siblings in the same frame',()=>{
  const f=fixture(3,4);f.run();assert.equal(f.adapter.meshes.size,1);
  f.run();assert.equal(f.adapter.meshes.size,2);f.run();assert.equal(f.adapter.meshes.size,3);
  assert.equal(f.adapter.pending,false);
});

test('large full-detail uploads are spread across frames while every source array and predecessor is retained',()=>{
 const f=fixture(5);f.objects.forEach(o=>{o.geometry={attributes:{position:{array:new Float32Array(300000)},facade:{array:new Float32Array(200000)}},index:{array:new Uint32Array(80000)}};});
 f.run();assert.equal(f.adapter.meshes.size,1,'one model larger than the byte budget still progresses');
 for(let i=1;i<5;i++){f.run();assert.equal(f.adapter.meshes.size,i+1);}
 assert.equal(f.adapter.pending,false);
 const previous=f.objects.map(o=>o.geometry);f.objects.forEach(o=>{o.geometry={attributes:{position:{array:new Float32Array(600000)}}};});
 f.run();assert.equal(f.adapter.meshes.get(f.objects[1]).geometry,previous[1]);
 for(let i=1;i<5;i++)f.run();assert.ok(f.objects.every(o=>f.adapter.meshes.get(o).geometry===o.geometry));
});
test('desktop flight audits every static cohort and still admits replacements immediately on the next full walk',()=>{
 const f=fixture(4),checked=[],r=f.adapter.renderer;
 f.objects.forEach((o,id)=>o.id=id);
 r.geometryReady=(o)=>{checked.push(o.geometry);return true;};
 f.adapter.droneSky=true;
 f.run();
 checked.length=0;
 for(let i=0;i<8;i++)f.run(16);
 assert.equal(new Set(checked).size,4);
 const first=f.objects[0],old=first.geometry;
 first.geometry={};f.adapter.needsAdmission=true;f.adapter.syncShort=false;
 f.run(16);
 assert.notEqual(old,f.adapter.meshes.get(first).geometry);
 assert.ok(checked.includes(first.geometry));
});
test('off-screen static buffers prepare within the existing admission cap while dynamic instances use the draw pass',()=>{
 const f=fixture(13),uploaded=new Map(),r=f.adapter.renderer;
 r.geometryReady=(o,_mat,staticOnly)=>uploaded.get(o.geometry)===(o.geometry.revision??0)&&(staticOnly||!o.animated);
 r._frameBuffers=(o,g)=>uploaded.set(g,g.revision??0);
 f.objects[0].animated=true;
 f.run();assert.equal(uploaded.size,4);assert.equal(f.adapter.pending,true);
 for(let i=0;i<3;i++)f.run();assert.equal(uploaded.size,13);assert.equal(f.adapter.pending,false);
 f.objects.slice(1).forEach(o=>o.geometry.revision=1);
 f.run();assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===1).length,4);
 for(let i=0;i<2;i++)f.run();assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===1).length,12);assert.equal(f.adapter.pending,false);
});

test('unchanged off-screen scenery checks are staggered while new and deferred uploads make immediate progress',()=>{
 const f=fixture(9),uploaded=new Map(),r=f.adapter.renderer;let checks=0;
 r.geometryReady=(o)=>{checks++;return uploaded.get(o.geometry)===(o.geometry.revision??0);};
 r._frameBuffers=(_o,g)=>uploaded.set(g,g.revision??0);
 f.run(16);assert.equal(checks,4);f.run(16);assert.equal(checks,8);f.run(16);assert.equal(checks,9);
 f.run(16);assert.equal(checks,9,'already prepared models do not rescan every display frame');
 f.objects.forEach(o=>o.geometry.revision=1);
 f.run(16);assert.equal(checks,9);f.run(16);assert.equal(checks,13);assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===1).length,4);
 f.run(16);assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===1).length,8);
 f.run(16);assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===1).length,9);
 // A newly appended batch can dirty more meshes than this frame admits. All
 // deferred dirty meshes retry on the next frame, rather than another 80 ms.
 const g=f.objects.map(o=>f.adapter.meshes.get(o));g.forEach(m=>m.buffersCheckedAt=-Infinity);f.objects.forEach(o=>o.geometry.revision=2);
 f.run(16);assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===2).length,4);
 f.run(16);assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===2).length,8);
 f.run(16);assert.equal(f.objects.filter(o=>uploaded.get(o.geometry)===2).length,9);
});

test('animated instance updates keep stationary uniforms and parent motion invalidates them even in short sync',()=>{
 const sameMatrix=(a,b)=>a.x===b.x,identityMatrix=m=>m.x===0;
 const Adapter=vm.runInNewContext('(class Adapter{'+source.slice(begin,end)+'})',{sameMatrix,identityMatrix});
 const r=new Adapter();r.frameNo=12;
 const obj={isInstancedMesh:true,count:55,instanceMatrix:{version:12},matrixWorld:{x:0}};
 const mesh={matrix:{x:0,copy(m){this.x=m.x;}},matrixWorld:{x:0,copy(m){this.x=m.x;}},count:55,castShadow:true,instVersion:11,worldTransformVersion:3,worldInstances:true};
 r._moved(obj,mesh);
 assert.equal(mesh.instVersion,12);
 assert.ok(mesh.moving&&r.castersChanged);
 assert.equal(mesh.worldTransformVersion,3);
 assert.ok(!mesh.matrixWorldNeedsUpdate);
 obj.count=49;r._moved(obj,mesh);
 assert.equal(mesh.count,49);assert.equal(mesh.worldTransformVersion,3);
 obj.matrixWorld.x=8;r._moved(obj,mesh);
 assert.equal(mesh.matrix.x,8);assert.equal(mesh.worldTransformVersion,4);
 assert.equal(mesh.matrixWorld.x,8,'world matrix is ready before any shadow collection');
 assert.equal(mesh.matrixWorldNeedsUpdate,false);
 assert.equal(mesh.worldInstances,false);
 obj.matrixWorld.x=0;r._moved(obj,mesh);
 assert.equal(mesh.worldInstances,true);assert.equal(mesh.worldTransformVersion,5);
 assert.equal(mesh.matrixWorld.x,0);
});


test('shadow membership survives short sync, drops moving removals, and refreshes on survey commit',()=>{
 const f=fixture(2),r=f.adapter;
 for(const o of f.objects){o.castShadow=true;o.geometry={userData:{surveyMaterial:1},drawRange:{count:0}};}
 f.run();
 const [a,b]=[...r.meshes.values()];
 a.visible=b.visible=true;b.moving=true;b.movedAt=r.frameNo;
 const first=r.shadowCasters();
 assert.equal(first.all.length,2);assert.equal(first.still[0],a);assert.equal(first.moving[0],b);
 r.castersChanged=false;
 assert.equal(r.shadowCasters(),first);assert.equal(r.castersChanged,false);
 a.geometry.drawRange.count=12;r.shadowCasters();
 assert.equal(r.castersChanged,true);
 r.castersChanged=false;
 f.objects.pop();f.run();
 assert.equal(r.shadowCasters().moving.length,0);
 assert.equal(first.all.length,1);
 f.objects[0].userData.prepareOnly=true;f.run();assert.equal(r.shadowCasters().all.length,0);
 f.objects[0].userData.prepareOnly=false;f.run();assert.equal(r.shadowCasters().all[0],a);
});

test('equal-size tile swaps still release the displaced mesh and ignore duplicate visits',()=>{
 const f=fixture(4);
 f.run();
 const removed=f.objects.pop();
 const added={...removed,geometry:{}};
 f.objects.push(added,f.objects[0]);
 f.run();
 assert.equal(f.adapter.meshes.size,4);
 assert.equal(f.adapter.meshes.has(removed),false);
 assert.equal(f.adapter.meshes.get(added).geometry,added.geometry);
 assert.equal(f.retained.length,1);
 assert.ok(!f.retained[0].includes(removed.geometry));
 const entries=f.adapter.meshes[Symbol.iterator];
 f.adapter.meshes[Symbol.iterator]=()=>{throw Error('redundant removal walk');};
 f.run();
 f.adapter.meshes[Symbol.iterator]=entries;
});

test('align steady city audits between cascades without delaying requested swaps',()=>{
 const f=fixture(1),r=f.adapter;
 Object.assign(r,{droneSky:1,syncShort:false,simulationMs:2});
 const walks=[];
 for(let frame=1;frame<=10;frame++){
   r.shadowFrame=frame+1;
   f.run(16);r.ready=true;
   if(r.longAt===frame)walks.push(frame);
 }
 assert.deepEqual(walks,[1,5,8]);
 r.needsAdmission=true;
 const next=f.objects[0].geometry={};
 r.shadowFrame=11;f.run(16);
 assert.equal(r.longAt,11);
 assert.equal(r.meshes.get(f.objects[0]).geometry,next);
 r.simulationMs=8;
 for(let frame=12;frame<=15;frame++){r.shadowFrame=frame; r.ready=true; f.run(16);}
 assert.equal(r.longAt,15);
});

test('a stale batch link cannot blank a block while the next tile audit is pending',()=>{
 for(const change of [b=>{b.parent=null},b=>{b.visible=false},b=>{b.userData.prepareOnly=true}]){
  const f=fixture(2),[obj,batch]=f.objects;
  batch.geometry.userData={tileBatch:true};
  batch.parent={};batch.visible=true;
  const r=f.adapter.renderer,uploaded=[];
  r.geometryReady=()=>true;
  r._frameBuffers=(_,g)=>uploaded.push(g);
  f.run();
  const mesh=f.adapter.meshes.get(obj);
  obj.userData.batchedInto=batch;
  f.run();
  assert.equal(mesh.parkedBatch,batch);
  assert.equal(mesh.visible,false);
  change(batch);
  r.geometryReady=m=>m!==mesh;
  f.run();
  assert.equal(mesh.visible,true);
  assert.ok(!mesh.parkedBatch);
  assert.deepEqual(uploaded,[obj.geometry]);
 }
});

test('only a live tile parks originals and rollback prepares the replacement in the same sync',()=>{
 const f=fixture(2),[obj,batch]=f.objects;
 batch.geometry.userData={tileBatch:true};
 batch.parent={};batch.visible=true;batch.userData.prepareOnly=true;
 const r=f.adapter.renderer,uploaded=[];
 r.geometryReady=()=>true;
 r._frameBuffers=(_,g)=>uploaded.push(g);
 f.run();
 const m=f.adapter.meshes.get(obj);
 m.visible=true;
 assert.ok(!m.parkedBatch);
 batch.userData.prepareOnly=false;obj.userData.batchedInto=batch;
 f.run();
 assert.equal(m.visible,false);
 assert.equal(m.parkedBatch,batch);
 f.run();
 assert.equal(uploaded.length,0);
 delete obj.userData.batchedInto;
 obj.geometry={};
 r.geometryReady=mesh=>mesh!==m;
 f.run();
 assert.ok(!m.parkedBatch);
 assert.equal(m.visible,true);
 assert.equal(m.geometry,obj.geometry);
 assert.deepEqual(uploaded,[obj.geometry]);
});
