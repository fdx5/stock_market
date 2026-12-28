import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {Ray,Vector3,Triangle} from 'three';

const bundle=await build({
 entryPoints:[fileURLToPath(new URL('../src/components/sceneBridges.ts',import.meta.url))],
 bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent'
});
const {findBridges,buildBridges}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const fixtures=JSON.parse(readFileSync(new URL('./fixtures/bridge-bank-regressions.json',import.meta.url),'utf8'));
const terrain={at:()=>0};
function check(b){
 const {group,dispose}=buildBridges([b]);
 try{
  const pos=group.children[0].geometry.attributes.position;
  const v=i=>new Vector3().fromBufferAttribute(pos,i);
  const faces=[];
  let first=0;
  for(let k=1;k<b.x.length;k++){
   // Fascia and parapet precede each pair of soffit triangles.
   for(const open of [b.openL,b.openR])if(!open?.[k-1]){
    const caps=Number(!!open?.[k-2])+Number(!!open?.[k]);
    first+=(4+7+3*caps)*6;
   }
   for(let j=0;j<2;j++,first+=3)faces.push(new Triangle(v(first),v(first+1),v(first+2)));
  }
  const count=b.piers.length/4;
  assert.equal(pos.count-first,count*96);
  const ray=new Ray(new Vector3(),new Vector3(0,1,0)),hit=new Vector3();
  for(let i=0;i<count;i++){
   const [x,y,foot]=b.piers.subarray(i*4,i*4+3);
   for(let side=0;side<8;side++){
    const offset=first+i*96+side*12;
    assert.ok(Math.abs(v(offset).y-foot)<1e-4);
    const a=v(offset+8),z=v(offset+11);
    for(const f of [0,.25,.5,.75,1]){
     const top=a.clone().lerp(z,f);
     assert.ok(Math.hypot(top.x-x,top.z+y)<1.4,'must stay inside road exclusion');
     ray.origin.set(top.x,foot,top.z);
     assert.ok(faces.some(t=>ray.intersectTriangle(t.a,t.b,t.c,false,hit)),'must lie below deck');
     assert.ok(top.y>=hit.y&&top.y-hit.y<.14,'cap must meet the actual underside');
    }
   }
  }
 }finally{dispose()}
}
test('recorded Hangang grade seats both rows of columns against the rendered soffit',()=>{
 const c=fixtures['18'][0];
 const road={line:c.line,width:c.deck.w,lanes:c.deck.lanes,structure:'bridge',structure_source:'fixture',profile_line:c.line,profile_s:c.s,profile_z:c.z};
 const [b]=findBridges([road],[],[],terrain);
 assert.equal(b.piers.length/4,44);
 check(b);
});
test('bank and grade across the joint preserve the footprint and the road underneath',()=>{
 const line=[[0,0],[57,76],[60,80]];
 const road={line,width:20,lanes:4,structure:'bridge',structure_source:'fixture',profile_line:line,profile_s:[0,100],profile_z:[9,14]};
 const [b]=findBridges([road],[],[],terrain);
 b.left_h=Float32Array.from(b.h,z=>z+.52);
 b.right_h=Float32Array.from(b.h,z=>z-.52);
 assert.equal(b.piers.length/4,4);
 check(b);
 const crossing={line:[[11,48],[43,24]],width:8,structure:'ground',lanes:2};
 const [clear]=findBridges([road,crossing],[],[],terrain);
 assert.equal(clear.piers.length/4,2);
});
test('the departure bridge hand grip respects missing sidewalks and open ramps and releases its mesh',()=>{
 const road={line:[[0,0],[60,0]],width:12,lanes:4,structure:'bridge',structure_source:'fixture'};
 const [b]=findBridges([road],[],[],terrain);
 b.openL=Array(b.x.length-1).fill(true);
 const a=buildBridges([b]),grip=a.group.getObjectByName('bridge handrails');
 assert.ok(grip);
 const coords=grip.geometry.attributes.position;
 for(let i=0;i<coords.count;i++)assert.ok(coords.getZ(i)>8.9);
 let disposed=0;for(const resource of [grip.geometry,grip.material])resource.addEventListener('dispose',()=>disposed++);
 a.dispose();assert.equal(disposed,2);
 b.sw=0;
 const fast=buildBridges([b]);assert.equal(fast.group.getObjectByName('bridge handrails'),undefined);fast.dispose();
});
