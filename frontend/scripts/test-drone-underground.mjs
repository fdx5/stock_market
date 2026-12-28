import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
const text=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const {tunnelRoute}=await import('data:text/javascript;base64,'+Buffer.from(transformSync(text('src/components/tunnelRoute.ts'),{loader:'ts',format:'esm'}).code).toString('base64'));
const {roads}=JSON.parse(text('public/geo/underground/roads-v1.json'));
test('Dongbu routes use Seoul project lengths, retain mapped portals and all three lanes',()=>{
 for(const [id,total] of [[830250852,2990],[871551501,402]]){
  const r=roads.find(r=>r.id===id),q=tunnelRoute(r);
  assert.equal(q.total,total);assert.equal(q.lanes,3);assert.ok(r.one&&r.box);
  assert.ok(q.half>q.laneWidth*1.5);
  assert.ok(q.height>q.clear);
  for(const station of [0,q.length]){
   const a=q.at(station-.001),b=q.at(station+.001);
   assert.ok(Math.hypot(a.x-b.x,a.z-b.z,a.y-b.y)<.003);
  }
 }
});
test('all mapped bores have finite stations and a traversable cross section',()=>{
 assert.ok(roads.length>10000);
 for(const r of roads){
  const q=tunnelRoute(r);
  assert.ok(q.length>=10&&q.ramp>0);
  for(const s of [-q.ramp,0,q.length/2,q.length,q.length+q.ramp]){
   const a=q.at(s,-q.half),b=q.at(s,q.half);
   assert.ok(Math.abs(Math.hypot(a.x-b.x,a.z-b.z)-2*q.half)<.0001,'cross section '+r.id);
   assert.ok(q.crown(q.half-.77)>3);
  }
 }
});
test('Blender fixture buffers have complete triangle indices and a palette entry',()=>{
 const {parts,palette}=JSON.parse(text('public/geo/underground/fixtures-v1.json'));
 for(const name of ['fan','spray','luminaire','cabinet']){
  for(const [key,{p,i}] of Object.entries(parts[name])){
   assert.ok(key in palette&&p.length>0&&i.length>0&&p.every(Number.isFinite));
   assert.equal(i.length%3,0);assert.equal(p.length%3,0);
   assert.ok(i.every(x=>Number.isInteger(x)&&x>=0&&x<p.length/3));
  }
 }
});