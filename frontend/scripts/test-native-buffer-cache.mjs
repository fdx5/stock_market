import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {Frustum} from '../src/vendor/tidewater/engine/math/Frustum.js';
const source=readFileSync(new URL('../src/vendor/tidewater/engine/render/MeshRenderer.js',import.meta.url),'utf8');
const between=(a,b)=>source.slice(source.indexOf('\t'+a+'( '),source.indexOf(b,source.indexOf('\t'+a+'( ')));
function fixture(){
  let creates=0,uploads=0,layouts=0;const GPU={frame:0,queue:{writeBuffer(b,offset,array,start,length){uploads++;const next=new Uint32Array(array,start,length/4);b.data.splice(offset/4,next.length,...next);}},device:{createBuffer(){creates++;return {data:null,destroyed:false,destroy(){this.destroyed=true;}};}}};
  const usage={VERTEX:1,COPY_DST:2,INDEX:4};
  const writePadded=(b,a)=>{uploads++;b.data=Array.from(a);};
  const writeRanges=vm.runInNewContext('('+source.slice(source.indexOf('function writeRanges('),source.indexOf('function createGeometryBuffer('))+')',{GPU,align4:n=>Math.ceil(n/4)*4});
  const createGeometryBuffer=vm.runInNewContext('('+source.slice(source.indexOf('function createGeometryBuffer('),source.indexOf('function writePadded('))+')',{
    GPU,GPUBufferUsage:usage,writePadded,RangeError,align4:n=>Math.ceil(n/4)*4,
  });
  const methods=vm.runInNewContext('({'+between('_geometryGPU','\n\t// CPU geometry')+','+between('_attributeBuffer','\n\t_indexBuffer')+','+between('_indexBuffer','\n\t// cached _layout')+','+between('_frameBuffers','\n\t// the pipeline of')+','+between('geometryReady','\n\tmaterialReady')+','+between('retainGeometry','\n\treleaseGeometry')+','+between('releaseGeometry','\n\t_clearRetiredRows')+','+between('_clearRetiredRows','\n\tdispose')+'})',{
    GPU,GPUBufferUsage:usage,createGeometryBuffer,writeRanges,Uint16Array,Uint32Array,
    align4:n=>Math.ceil(n/4)*4,convertArray:a=>a.array,writePadded,
  });
  const r={...methods,geometryEpoch:0,geometries:new Map(),
    _cachedLayout(_o,g){layouts++;if(!g.layout)g.layout={buffers:[{attr:g.attributes.position},{attr:g.attributes.color}]};return g.layout;}};
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3)).setAttribute('color',new THREE.Float32BufferAttribute([1,0,0,1,0,0,1,0,0],3)).setIndex([0,1,2]);
  const o={},material={};const draw=()=>{GPU.frame++;return r._frameBuffers(o,geometry,material);};
  return {r,o,geometry,material,draw,GPU,layouts:()=>layouts,count:()=>({creates,uploads})};
}

test('city proxy keeps independent caches across ordinary and instanced geometry',async()=>{
 const {CityMesh}=await import('../src/components/tidewater/CityMesh.js');
 const geometry=new THREE.BoxGeometry(),material={};
 const a=new CityMesh(geometry,material),b=new CityMesh(geometry,material);
 assert.equal(a.geometry,geometry);assert.equal(b.material,material);
 assert.equal(a.matrixAutoUpdate,false);
 a.isInstancedMesh=true;a.instanceMatrix={version:3};
 a.__frameRow={geo:geometry};a.__runs=[0,1];
 assert.equal(b.isInstancedMesh,false);assert.equal(b.instanceMatrix,undefined);
 assert.equal(b.__frameRow,null);assert.equal(b.__runs,null);
 assert.equal(b.worldInstances,undefined);
 assert.deepEqual(Object.keys(a),Object.keys(b));
});
test('flat city collection matches recursive visibility, depth, layer and range rules',()=>{
 const start=source.indexOf('\tcollect( '),end=source.indexOf('\n\t// (local modification) An instanced mesh',start);
 const GPU={frame:1};
 const r=vm.runInNewContext('({'+source.slice(start,end)+'})',{GPU,_vp:new THREE.Matrix4(),_camPos:new THREE.Vector3(),_frustum:{setFromProjectionMatrix(){}}});
 r._inFrustum=o=>o.id%3!==0;
 r._addItems=(o,list)=>list.push({pipeKey:o.id%4,renderOrder:0,z:o.id,object:o});
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
 for(let i=0;i<70;i++){
   const o=i%2===0?new THREE.Mesh():new THREE.InstancedMesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial(),1);
   o.worldTransformVersion=1;
   o.frustumCulled=i%5!==0;o.visible=i%6!==0;o.castShadow=i%4!==0;
   if(i%7===0)o.layers.set(1);
   if(o.isInstancedMesh&&i%3===1)o.count=0;
   scene.add(o);
 }
 for(const kind of ['depth','color'])for(const subset of [null,scene.children.slice(7,51)]){
   const pass={camera,kind,filter:o=>o.id%11!==0,layerMask:1,objects:subset};
   const collect=()=>Array.from(r.collect(scene,pass).opaque,it=>it.object.id);
   r.flatScene=null;const expected=collect();assert.ok(expected.length);
   r.flatScene=scene;assert.deepEqual(collect(),expected);
 }
});
test('sphere rejection agrees with all six live planes on touching, reversed and oblique views',()=>{
 const f=new Frustum();
 for(const reversed of [true,false]){
   const projection=new THREE.Matrix4().makePerspective(-.12,.14,.1,-.17,.07,2700,THREE.WebGPUCoordinateSystem);
   f.setFromProjectionMatrix(projection,THREE.WebGPUCoordinateSystem,reversed);
   for(let i=0;i<4000;i++){
     const t=i*.163,x=900*Math.sin(t),y=1800*Math.cos(3.9*t),z=1260*Math.sin(t*.4)-1090;
     if(i===2000)f.planes[1].constant+=319.8;
     const s=new THREE.Sphere(new THREE.Vector3(x,y,z),i%91);
     assert.equal(f.intersectsSphere(s),f.planes.every(p=>p.distanceToPoint(s.center)>=-s.radius));
   }
 }
 for(const p of f.planes)p.setComponents(1,0,0,0);
 assert.equal(f.intersectsSphere(new THREE.Sphere(new THREE.Vector3(-3,0,0),3)),true);
});
test('sealed native bounds share transforms across passes but test each camera, version and next frame',()=>{
 const GPU={frame:12},sphere=new THREE.Sphere(new THREE.Vector3(2,3,4),5);
 let width=6,checks=0;
 const _frustum={intersectsSphere(s){checks++;return s.center.x+s.radius>width;}};
 const r=vm.runInNewContext('({'+between('_inFrustum','\n\t_addItems')+'})',{GPU,_frustum,Sphere:THREE.Sphere});
 r.stableFrameBounds=true;
 const o={geometry:{boundingSphere:sphere},matrixWorld:new THREE.Matrix4(),worldTransformVersion:1};
 assert.equal(r._inFrustum(o),true);
 width=9;
 assert.equal(r._inFrustum(o),false,'same bounds against another camera');
 o.matrixWorld.makeTranslation(4,0,0);o.worldTransformVersion++;
 assert.equal(r._inFrustum(o),true);
 o.geometry={boundingSphere:new THREE.Sphere(new THREE.Vector3(),1)};
 assert.equal(r._inFrustum(o),false,'same-frame replacement uses its own sphere');
 GPU.frame++;o.geometry.boundingSphere.radius=20;
 assert.equal(r._inFrustum(o),true);
 assert.equal(checks,5);
 const second={stableFrameBounds:true,_inFrustum:r._inFrustum};
 o.geometry.boundingSphere.radius=1;
 assert.equal(second._inFrustum(o),false,'renderer switches cannot reuse a stale sealed sphere');
 assert.notEqual(o.__worldSphere.owner,second);
 assert.notEqual(second._boundsToken,r._boundsToken);
});
test('unchanged building vertices and index reuse GPU buffers across many frames',()=>{
  const f=fixture(),first=f.draw();for(let i=0;i<90;i++)assert.equal(f.draw(),first);
  assert.deepEqual(f.count(),{creates:3,uploads:3});
});
test('late facade colour and moving-instance updates reach the very next draw',()=>{
  const f=fixture();f.draw();const color=f.geometry.attributes.color;color.setXYZ(0,.2,.4,.8);color.needsUpdate=true;
  const row=f.draw();assert.ok(Math.abs(row.vbs[1].data[0]-.2)<1e-6);assert.equal(f.count().uploads,4);
  const instance=new THREE.InstancedBufferAttribute(new Float32Array(16),16);f.geometry.layout.buffers.push({attr:instance});f.draw();
  instance.array[12]=25;instance.needsUpdate=true;assert.equal(f.draw().vbs[2].data[12],25);
});
test('replaced arrays upload even when the new attribute has the same version',()=>{
  const f=fixture();f.draw();f.geometry.attributes.position.array=new Float32Array([9,0,0,10,0,0,9,1,0]);
  f.geometry.index.array=new Uint16Array([2,1,0]);const row=f.draw();
  assert.equal(row.vbs[0].data[0],9);assert.deepEqual(row.index.buffer.data,[2,1,0]);assert.equal(f.count().uploads,5);
});
test('retired GPU geometry is recreated rather than replaying destroyed buffer references',()=>{
  const f=fixture(),old=f.draw();f.r.geometries.clear();f.r.geometryEpoch++;
  const next=f.draw();assert.notEqual(next.vbs[0],old.vbs[0]);assert.deepEqual(next.index.buffer.data,[0,1,2]);assert.equal(f.count().creates,6);
});
test('source disposal preserves the native predecessor until replacement ownership is reconciled',()=>{
 const f=fixture();f.r.deferGeometryDisposal=true;const old=f.draw();f.geometry.dispose();
 assert.equal(old.vbs[0].destroyed,false);assert.equal(f.r.geometries.has(f.geometry),true);
 f.r.retainGeometry([{geometry:f.geometry}]);assert.equal(old.vbs[0].destroyed,false);
 const replacement=f.geometry.clone(),next=f.r._frameBuffers({},replacement,{});
 f.r.retainGeometry([{geometry:replacement}]);assert.equal(old.vbs[0].destroyed,true);assert.equal(next.vbs[0].destroyed,false);assert.equal(f.r.geometries.size,1);
 replacement.dispose();f.r.retainGeometry([]);assert.equal(next.vbs[0].destroyed,true);assert.equal(f.r.geometries.size,0);
});
test('partial sweeps preserve shared instance owners without visiting unrelated attributes',()=>{
 const f=fixture(),live=f.draw().vbs[0],g=f.r.geometries.get(f.geometry);
 const instance=new THREE.InstancedBufferAttribute(new Float32Array(16),16);
 const held=f.GPU.device.createBuffer(),stale=f.GPU.device.createBuffer();
 g.buffers.set(instance,{buffer:held});g.buffers.set({},{buffer:stale});
 const unrelated={get attributes(){throw Error('unrelated geometry');}};
 f.r.retainGeometry([{geometry:unrelated},{geometry:f.geometry},
   {geometry:f.geometry,isInstancedMesh:true,instanceMatrix:instance}],new Set([f.geometry]));
 assert.equal(stale.destroyed,true);assert.equal(held.destroyed,false);assert.equal(live.destroyed,false);
 f.r.retainGeometry([],new Set([unrelated]));assert.ok(f.r.geometries.has(f.geometry));
 f.r.retainGeometry([],new Set([f.geometry]));assert.equal(held.destroyed,true);assert.equal(live.destroyed,true);
});
test('standalone renderer disposal still releases geometry immediately',()=>{
 const f=fixture(),old=f.draw();f.geometry.dispose();assert.equal(old.vbs[0].destroyed,true);assert.equal(f.r.geometries.size,0);
});
test('storage attributes obtain the current external GPU buffer on every frame',()=>{
  const f=fixture();let current={id:1};f.geometry.attributes.color.gpuBuffer={getGPU:()=>current};
  assert.equal(f.draw().vbs[1],current);current={id:2};assert.equal(f.draw().vbs[1],current);
});
test('GPU readiness follows actual appended attribute/index versions, not shader readiness',()=>{
 const f=fixture();f.o.geometry=f.geometry;assert.equal(f.r.geometryReady(f.o,f.material),false);f.draw();assert.equal(f.r.geometryReady(f.o,f.material),true);
 f.geometry.attributes.color.needsUpdate=true;assert.equal(f.r.geometryReady(f.o,f.material),false);f.draw();assert.equal(f.r.geometryReady(f.o,f.material),true);
 f.geometry.setIndex(new THREE.BufferAttribute(new Uint32Array([0,1,2,0,0,0]),1));f.draw();f.geometry.index.array.set([2,1,0],3);f.geometry.index.addUpdateRange(3,3);f.geometry.index.needsUpdate=true;
 assert.equal(f.r.geometryReady(f.o,f.material),false);const row=f.draw();assert.deepEqual(row.index.buffer.data,[0,1,2,2,1,0]);assert.equal(f.geometry.index.updateRanges.length,0);assert.equal(f.r.geometryReady(f.o,f.material),true);
 f.r.releaseGeometry(f.geometry);assert.equal(f.r.geometryReady(f.o,f.material),false);
});
test('animated instance poses cannot monopolise static scenery preparation slots',()=>{
 const f=fixture();f.o.geometry=f.geometry;const instance=new THREE.InstancedBufferAttribute(new Float32Array(16),16);f.geometry.layout={buffers:[{attr:f.geometry.attributes.position},{attr:instance}]};f.draw();
 instance.array[12]=40;instance.needsUpdate=true;assert.equal(f.r.geometryReady(f.o,f.material),false);assert.equal(f.r.geometryReady(f.o,f.material,true),true);
 f.draw();assert.equal(f.r.geometryReady(f.o,f.material),true);assert.equal(f.o.__frameRow.vbs[1].data[12],40);
 f.geometry.attributes.position.needsUpdate=true;assert.equal(f.r.geometryReady(f.o,f.material,true),false);
});
test('animated wake vertices cannot monopolise scenery slots and still upload completely on their next draw',()=>{
 const f=fixture();f.o.geometry=f.geometry;const p=f.geometry.attributes.position;p.setUsage(THREE.DynamicDrawUsage);
 assert.equal(f.r.geometryReady(f.o,f.material,true),false);f.draw();
 p.array[0]=30;p.needsUpdate=true;assert.equal(f.r.geometryReady(f.o,f.material),false);assert.equal(f.r.geometryReady(f.o,f.material,true),true);
 f.draw();assert.equal(f.o.__frameRow.vbs[0].data[0],30);assert.equal(f.r.geometryReady(f.o,f.material),true);
 f.geometry.attributes.color.needsUpdate=true;assert.equal(f.r.geometryReady(f.o,f.material,true),false);
});
test('unchanged readiness reuses the uploaded layout while array, material and source changes still invalidate it',()=>{
 const f=fixture();f.o.geometry=f.geometry;f.draw();
 f.geometry.layout.sourceNames=['position','color','normal'];f.geometry.layout.sourceRefs=[f.geometry.attributes.position,f.geometry.attributes.color,undefined];
 const layouts=f.layouts();for(let i=0;i<100;i++)assert.equal(f.r.geometryReady(f.o,f.material,true),true);assert.equal(f.layouts(),layouts);
 f.geometry.attributes.position.array=f.geometry.attributes.position.array.slice();assert.equal(f.r.geometryReady(f.o,f.material,true),false);
 f.draw();f.material.version=1;assert.equal(f.r.geometryReady(f.o,f.material,true),true);assert.ok(f.layouts()>layouts);
 const before=f.layouts();f.geometry.setAttribute('normal',new THREE.Float32BufferAttribute(new Float32Array(9),3));f.r.geometryReady(f.o,f.material,true);assert.ok(f.layouts()>before);
});
test('the production layout cache notices an attribute that was absent during the first upload',()=>{
 const f=fixture();f.o.geometry=f.geometry;Object.assign(f.material,{id:1,version:0,attributes:{},vertexColors:true});
 f.r.layouts=new WeakMap();f.r._cachedLayout=vm.runInNewContext('({'+between('_cachedLayout','\n\t// vertex buffer layouts')+'})._cachedLayout');
 let builds=0;f.r._layout=(_o,g)=>{builds++;const names=['position','normal','uv','color'].filter(n=>g.attributes[n]);return{layout:names.map(name=>({name})),buffers:names.map(name=>({attr:g.attributes[name]}))};};
 f.draw();for(let i=0;i<100;i++)assert.equal(f.r.geometryReady(f.o,f.material),true);assert.equal(builds,1);
 const normal=new THREE.Float32BufferAttribute(new Float32Array(9).fill(1),3);f.geometry.setAttribute('normal',normal);
 assert.equal(f.r.geometryReady(f.o,f.material),false);f.draw();assert.equal(f.r.geometryReady(f.o,f.material),true);assert.equal(builds,2);
 assert.equal(f.r.geometries.get(f.geometry).buffers.get(normal).buffer.data[0],1);
});

test('switching between identity and placed world transforms invalidates an instanced shader layout',()=>{
 const f=fixture();Object.assign(f.material,{id:1,version:0,attributes:{}});f.o.isInstancedMesh=true;
 f.r.layouts=new WeakMap();f.r._cachedLayout=vm.runInNewContext('({'+between('_cachedLayout','\n\t// vertex buffer layouts')+'})._cachedLayout');
 f.r._layout=o=>({buffers:[],worldInstances:!!o.worldInstances});
 const original=f.r._cachedLayout(f.o,f.geometry,f.material);assert.equal(original.worldInstances,false);
 f.o.worldInstances=true;const world=f.r._cachedLayout(f.o,f.geometry,f.material);assert.notEqual(world,original);assert.equal(world.worldInstances,true);
 assert.equal(f.r._cachedLayout(f.o,f.geometry,f.material),world);
 f.o.worldInstances=false;assert.equal(f.r._cachedLayout(f.o,f.geometry,f.material).worldInstances,false);
});

test('readiness shares verified static bindings with the same frame draw while animated or external buffers still refresh',()=>{
 const f=fixture();f.o.geometry=f.geometry;f.draw();f.GPU.frame++;
 assert.equal(f.r.geometryReady(f.o,f.material,true),true);assert.equal(f.o.__frameRow.frame,f.GPU.frame);
 const instance=new THREE.InstancedBufferAttribute(new Float32Array(16),16);f.geometry.layout.buffers.push({attr:instance});f.draw();
 f.GPU.frame++;instance.needsUpdate=true;
 assert.equal(f.r.geometryReady(f.o,f.material,true),true);assert.notEqual(f.o.__frameRow.frame,f.GPU.frame);
 f.draw();assert.equal(f.r.geometryReady(f.o,f.material),true);
 f.GPU.frame++;f.geometry.attributes.color.gpuBuffer={id:123};
 assert.equal(f.r.geometryReady(f.o,f.material,true),true);assert.notEqual(f.o.__frameRow.frame,f.GPU.frame);
 f.geometry.index.needsUpdate=true;assert.equal(f.r.geometryReady(f.o,f.material,true),false);
});

test('measured chunk capacity growth releases superseded GPU attributes and retains exact live bindings',()=>{
 const f=fixture();f.o.geometry=f.geometry;f.geometry.userData.surveyMaterial=0;
 const first=f.draw(),oldPosition=first.vbs[0],color=first.vbs[1];
 f.geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,2,2,2],3));
 f.geometry.layout={buffers:[{attr:f.geometry.attributes.position},{attr:f.geometry.attributes.color}]};
 const next=f.draw(),state=f.r.geometries.get(f.geometry);
 assert.equal(oldPosition.destroyed,true);assert.equal(color.destroyed,false);assert.equal(next.vbs[1],color);
 assert.equal(state.buffers.size,2);assert.equal(next.vbs[0].data[9],2);assert.equal(f.r.geometryReady(f.o,f.material),true);
});
test('admitting another tile preserves active buffers while retiring one geometry clears only its references',()=>{
 const f=fixture(),first=f.draw(),other=f.geometry.clone();
 f.r._drawRows=[{geo:f.geometry,o:{},vbs:first.vbs,index:first.index}];f.r._collectPools=[{items:[{geometry:f.geometry,object:{},material:{}}]}];
 f.r.retainGeometry([{geometry:f.geometry},{geometry:other}]);
 assert.equal(f.draw(),first);assert.deepEqual(f.count(),{creates:3,uploads:3});assert.equal(first.vbs[0].destroyed,false);
 f.r.releaseGeometry(f.geometry);assert.equal(first.vbs[0].destroyed,true);assert.equal(f.r._drawRows[0].geo,null);assert.equal(f.r._collectPools[0].items[0].geometry,null);
 const fresh=f.draw();assert.notEqual(fresh.vbs[0],first.vbs[0]);assert.equal(fresh.vbs[0].destroyed,false);assert.equal(f.count().creates,6);
});

test('a tile departing in one batch visits pooled rows once and preserves live geometry',()=>{
 const {r,geometry,draw}=fixture();draw();
 const live=geometry.clone(),retired=[geometry,...Array.from({length:20},()=>geometry.clone())];
 for(const geo of [...retired,live])r._geometryGPU(geo);
 let walks=0;
 const items=[...retired,live].map(geometry=>({geometry,object:{},material:{}}));
 r._collectPools=[{get items(){walks++;return items;}}];
 r.retainGeometry([{geometry:live}]);
 assert.equal(walks,1);assert.equal(r.geometries.size,1);
 assert.ok(items.slice(0,-1).every(r=>!r.geometry&&!r.object&&!r.material));
 assert.equal(items.at(-1).geometry,live);
});

test('a moving last attribute reads a stationary prefix only once and updates the draw',()=>{
 const f=fixture(),row=f.draw();
 const last=f.geometry.attributes.color;
 const first=row.vl.buffers[0].attr;
 let reads=0;
 Object.defineProperty(row.vl.buffers[0],'attr',{get(){reads++;return first;}});
 last.setXYZ(0,0.5,1,0);last.needsUpdate=true;
 const next=f.draw();
 assert.equal(next,row);
 assert.equal(reads,1);
 assert.equal(next.vbs[1].data[0],.5);
 assert.equal(f.count().uploads,4);
});

test('large tile uploads preserve typed subviews, index padding and later range changes',()=>{
 const {GPU,r,geometry,count}=fixture();
 const allocated=[];
 GPU.device.createBuffer=desc=>{
   assert.equal(desc.mappedAtCreation,true);
   const bytes=new ArrayBuffer(desc.size);
   const buf={desc,bytes,getMappedRange:()=>bytes,unmap(){this.closed=true;this.data=Array.from(new Uint32Array(bytes));}};
   allocated.push(buf);
   return buf;
 };
 const floats=new Float32Array(16390).fill(1.125);
 floats[0]=42;
 const pos=new THREE.BufferAttribute(floats.subarray(1,16387),3);
 pos.addUpdateRange(3,6);
 const vb=r._attributeBuffer(geometry,pos);
 assert.ok(vb.closed);assert.equal(vb.desc.usage,3);
 assert.deepEqual(new Float32Array(vb.bytes),pos.array);
 assert.equal(pos.updateRanges.length,0);
 const raw=new Uint16Array(32771).fill(57);
 raw[0]=10;
 const idx=new THREE.BufferAttribute(raw.subarray(1,32770),1);
 idx.addUpdateRange(0,3);
 geometry.setIndex(idx);
 const ib=r._indexBuffer(geometry);
 assert.equal(ib.format,'uint16');assert.equal(ib.buffer.desc.usage,6);
 assert.ok(ib.buffer.closed);
 assert.deepEqual(new Uint16Array(ib.buffer.bytes).slice(0,-1),idx.array);
 assert.equal(new Uint16Array(ib.buffer.bytes).at(-1),0);
 assert.equal(idx.updateRanges.length,0);
 assert.equal(count().uploads,0);
 pos.array[5]=9;pos.addUpdateRange(5,1);pos.needsUpdate=true;
 assert.equal(r._attributeBuffer(geometry,pos),vb);
 assert.equal(count().uploads,1);assert.equal(allocated.length,2);
 assert.equal(vb.data[5],new Uint32Array(pos.array.buffer,pos.array.byteOffset)[5]);
});
test('creation mapping allocation failure falls back to a single ordinary upload',()=>{
 const {GPU,r,geometry,count}=fixture();
 const create=GPU.device.createBuffer;
 GPU.device.createBuffer=desc=>{
   if(desc.mappedAtCreation)throw new RangeError('host memory pressure');
   return create();
 };
 const pos=new THREE.Float32BufferAttribute(new Float32Array(16386).fill(12.25),3);
 const first=r._attributeBuffer(geometry,pos);
 assert.equal(first.data.at(-1),12.25);
 assert.equal(r._attributeBuffer(geometry,pos),first);
 assert.deepEqual(count(),{creates:1,uploads:1});
});

test('a parked proxy stops retaining buffers only when the last visible user leaves',()=>{
 const f=fixture(),buffer=f.draw().vbs[0];
 Object.assign(f.o,{geometry:f.geometry,parkedBatch:{}});
 f.r.retainGeometry([f.o,{geometry:f.geometry}]);
 assert.equal(buffer.destroyed,false);
 f.r.retainGeometry([f.o],new Set([f.geometry]));
 assert.equal(buffer.destroyed,true);
 f.o.parkedBatch=null;
 assert.equal(f.draw().vbs[0].destroyed,false);
});

test('survey patches merge adjacent and overlapping updates but preserve clean gaps',()=>{
 const {r,geometry,GPU}=fixture();
 const a=new THREE.BufferAttribute(new Uint32Array(256),1);
 geometry.setIndex(a);r._indexBuffer(geometry);
 const writes=[];
 GPU.queue.writeBuffer=(_,offset,src,from,size)=>writes.push([offset,from,size]);
 for(let i=30;i>=0;i--)a.addUpdateRange(i*3,3);
 a.addUpdateRange(2,1);a.addUpdateRange(160,6);a.addUpdateRange(162,6);
 a.needsUpdate=true;r._indexBuffer(geometry);
 assert.deepEqual(writes,[[0,0,372],[640,640,32]]);
 assert.equal(a.updateRanges.length,0);
 const c=new THREE.BufferAttribute(new Float32Array(66).subarray(3),3);
 r._attributeBuffer(geometry,c);
 c.addUpdateRange(3,24);c.addUpdateRange(27,6);c.needsUpdate=true;
 r._attributeBuffer(geometry,c);
 assert.deepEqual(writes[2],[12,24,120]);
});
test('16-bit partial index updates preserve the adjacent half word and pad a short final word',()=>{
 const {r,geometry,GPU}=fixture();
 const src=new Uint16Array([88,11,22,33,44,55,66,77,99]);
 const a=new THREE.BufferAttribute(src.subarray(1,8),1);
 geometry.setIndex(a);r._indexBuffer(geometry);
 const writes=[];
 GPU.queue.writeBuffer=(_,offset,bytes,from,size)=>writes.push([offset,...new Uint16Array(bytes,from,size/2)]);
 a.array[1]=4;a.array[6]=9;
 a.addUpdateRange(1,1);a.addUpdateRange(6,1);a.needsUpdate=true;
 r._indexBuffer(geometry);
 assert.deepEqual(writes,[[0,11,4],[12,9,0]]);
});
