import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

function load(file,extra={}){
 const src=readFileSync(new URL('../src/'+file+'.ts',import.meta.url),'utf8').replace(/^import .*\r?\n/gm,'');
 const ctx={module:{exports:{}},exports:{},performance,frameSlice:async()=>{},THREE,mergeGeometries,RoundedBoxGeometry,...extra};
 vm.runInNewContext(transformSync(src,{loader:'ts',format:'cjs'}).code,ctx);
 return ctx.module.exports;
}
test('drip lines follow actual storey intersections and cannot span an open courtyard',()=>{
 const {surveyLedges}=load('components/surveyLedges');
 const g=new THREE.BufferGeometry(),points=[];
 for(const [a,b] of [[0,5],[8,12]])points.push(a,0,0,b,0,0,b,0,12, a,0,0,b,0,12,a,0,12);
 g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));g.computeVertexNormals();
 const spec={style:'apt',storey:3,floors:4,finish:0},trim=surveyLedges(g,0,spec);
 assert.ok(trim);const p=trim.attributes.position;
 for(let i=0;i<p.count;i+=3){
   const xs=[0,1,2].map(k=>p.getX(i+k));
   assert.ok(Math.max(...xs)<=5||Math.min(...xs)>=8);
   assert.ok(p.getZ(i)>2.9&&p.getZ(i)<9.1);
   assert.ok(p.getY(i)<=0&&p.getY(i)>=-.131);
 }
 assert.equal(surveyLedges(null,0,spec),null);
 assert.equal(surveyLedges(g,0,{...spec,style:'office'}),null);
 assert.deepEqual(Array.from(g.attributes.position.array),points);
});
test('distant car uses one normalized body with distinct paint, window, trim and lamp regions',()=>{
 const {blockGeometry}=load('components/droneTraffic',{CAR_SPECS:{},DIMS:{}});
 const g=blockGeometry();g.computeBoundingBox();
 assert.ok(g.index.count/3<=80);
 assert.equal(g.boundingBox.max.y,1);
 assert.ok(g.boundingBox.min.y>=0&&g.boundingBox.min.y<.01);
 const parts=new Set();
 for(let i=0;i<g.index.count;i+=3){
   const part=g.attributes.uv.getX(g.index.getX(i));parts.add(part);
   for(let j=0;j<3;j++){
     const k=g.index.getX(i+j);assert.equal(g.attributes.uv.getX(k),part);
     assert.ok(new THREE.Vector3().fromBufferAttribute(g.attributes.normal,k).length()>.999);
   }
 }
 assert.deepEqual([...parts].sort(),[0,1,2,3,4]);
});
test('regional relief puts northern DEM samples toward negative world Z and preserves altitude',async()=>{
 const {reliefMesh}=load('components/droneHorizon');
 const geo=await reliefMesh({h:[0,5,10,20,25,30,40,45,50],R:144,n:3},-10);
 const p=geo.attributes.position;
 assert.deepEqual(new THREE.Vector3().fromBufferAttribute(p,0).toArray(),[-144,30,-144]);
 assert.deepEqual(new THREE.Vector3().fromBufferAttribute(p,8).toArray(),[144,0,144]);
 assert.ok(geo.attributes.normal.getY(4)>.9);
});
test('rail rooftop plant and cabs remain one geometry per level',()=>{
 const {trainKit}=load('rail/trainKit');
 const kit=trainKit({width:3.12,carLength:19.5,gauge:1.435,colour:'#42bd87',mode:'emu',cars:8});
 for(const g of Object.values(kit.geometries)){
   g.computeBoundingBox();assert.ok(g.boundingBox.max.y>4);
   assert.ok(g.boundingBox.max.x<1.7);assert.ok(g.boundingBox.min.y>=-.05);
   assert.ok(Number.isFinite(g.boundingSphere.radius));assert.equal(g.groups.length,0);
 }
 assert.equal(kit.material.userData.railCar,true);
 kit.dispose();
});