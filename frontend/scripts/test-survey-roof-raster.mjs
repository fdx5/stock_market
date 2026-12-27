import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import vm from 'node:vm';

async function load(file,extras={}){
  const code=(await build({entryPoints:[fileURLToPath(new URL('../src/components/'+file,import.meta.url))],
    bundle:true,write:false,platform:'node',format:'cjs',external:['three']})).outputFiles[0].text;
  const module={exports:{}};
  vm.runInNewContext(code,{...extras,performance,Uint16Array,Uint32Array,Float32Array,ArrayBuffer,Float64Array,
    module,exports:module.exports,require:key=>{assert.equal(key,'three');return THREE;}});
  return module.exports;
}
const {roofParts,copyRoofParts,rasterRoof}=await load('surveyRoofRaster.ts');
function block(){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([
    -200,100,-100, 0,6,0, 4,7,0, 4,6,-4, 0,6,-4, 60,90,78
  ],3));
  g.setIndex([0,1,2, 1,2,3, 1,3,4, 0,0,0, 3,4,5]);
  g.setDrawRange(3,9);
  const group=new THREE.Group();
  group.add(new THREE.Mesh(g));group.position.set(-23,5,-6);group.updateMatrixWorld(true);
  return group;
}
function grid(parts,at=()=>0){
  const scan=rasterRoof(parts,at);
  let i=scan.next();while(!i.done)i=scan.next();return i.value;
}
test('walkable roof uses the live draw range and identical heights in the worker',async()=>{
  const group=block(),src=roofParts(group),expected=grid(src);
  assert.deepEqual([expected.x0,expected.y0,expected.nx,expected.ny],[-23,6,5,5]);
  assert.equal(expected.h[1],12);assert.equal(expected.h[10],11);
  assert.equal(grid(src,()=>15),null);
  const parts=await copyRoofParts(src,async()=>true);
  assert.equal(parts[0].start,0);assert.equal(parts[0].index.length,9);
  const send=structuredClone(parts,{transfer:[parts[0].position.buffer,parts[0].index.buffer]});
  assert.ok(src[0].position.byteLength);assert.ok(src[0].index.byteLength);
  assert.deepEqual(grid(send),expected);
  let reply;
  const self={postMessage:(m,transfer)=>{reply=structuredClone(m,{transfer});}};
  await load('coastGeometryWorker.ts',{self});
  await self.onmessage({data:{id:2,kind:'roofs',parts:send,grid:{h:new Float32Array(4),cell:128,n:2,R:64}}});
  assert.equal(reply.id,2);assert.equal(reply.error,undefined);
  assert.deepEqual([...reply.roofs.h],[...expected.h]);
});
test('diagonal wall, zero indices, oversized extents and nonindexed ranges remain conservative',()=>{
  const part=roofParts(block())[0];
  const wall={...part,index:null,position:Float32Array.of(0,40,0,0,2,0,6,2,-6,6,8,-6),start:1,count:3};
  const r=grid([wall]);
  assert.equal(r.h[0],13);assert.equal(r.h[5],-1e4);
  assert.equal(grid([{...part,index:new Uint32Array(3),start:0,count:3}]),null);
  wall.position[6]=2000000;
  assert.equal(grid([wall]),null);
});
test('roof worker copies are bounded independently of the source draw capacity',async()=>{
  const part=roofParts(block())[0];
  assert.equal(await copyRoofParts([{...part,position:{byteLength:21*1024**2}}],async()=>true),null);
});
