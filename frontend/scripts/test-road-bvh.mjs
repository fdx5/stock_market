import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import * as THREE from 'three';
const load=name=>{const scope={module:{exports:{}},exports:{},THREE};vm.runInNewContext(transformSync(readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8').replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,scope);return scope.module.exports;};
const {roadBvhIndex,buildRoadBvhJs}=load('roadBvh.ts'),{raiseRoadPaint,roadSurfaceHeight}=load('roadDrape.ts');
const bytes=readFileSync(new URL('../src/wasm/road-bvh/road_bvh.wasm',import.meta.url));
test('checked-in WASM binary matches the compiled Rust source manifest',()=>{
 const manifest=JSON.parse(readFileSync(new URL('../src/wasm/road-bvh/build.json',import.meta.url),'utf8'));
 const hash=b=>createHash('sha256').update(b).digest('hex');
 assert.equal(manifest.wasmSha256,hash(bytes));assert.equal(manifest.sourceSha256,hash(readFileSync(new URL('../wasm/road-bvh/src/lib.rs',import.meta.url),'utf8').replace(/\r\n/g,'\n')));
});
async function wasm(bounds){const {instance}=await WebAssembly.instantiate(bytes,{}),k=instance.exports,p=k.alloc_words(bounds.length);new Float32Array(k.memory.buffer,p,bounds.length).set(bounds);const t=k.bvh_build(p,bounds.length/4);if(!t){k.free_words(p,bounds.length);return null;}const part={nodes:new Uint32Array(k.memory.buffer,k.bvh_nodes(t),k.bvh_node_count(t)*8).slice(),ids:new Uint32Array(k.memory.buffer,k.bvh_ids(t),bounds.length/4).slice(),offset:0};k.bvh_free(t);k.free_words(p,bounds.length);return part;}
function geometry(p){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));return g;}
const index=parts=>roadBvhIndex({parts,triangles:parts.reduce((n,p)=>n+p.ids.length,0)});
let seed=42;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};

test('owned tyre heights use only their visible asphalt and explicitly miss unknown owners',()=>{
 const g=geometry([0,2,0,10,3,0,0,2,-10,0,9,0,10,10,0,0,9,-10]);
 g.setAttribute('roadLevel',new THREE.Float32BufferAttribute([0,0,0,0,0,0],1));
 g.setAttribute('roadProfile',new THREE.Float32BufferAttribute([0,0,0,1,1,1],1));
 g.userData.roadProfiles=new Map([['lower',0],['upper',1]]);
 const at=roadSurfaceHeight(g);
 assert.equal(at(2,2,undefined,0,'lower',true),2.2);
 assert.ok(Math.abs(at(2,2,undefined,0,'upper',true)-9.2)<1e-12);
 assert.equal(at(2,2,undefined,0,'missing',true),undefined);
 assert.equal(at(20,20,undefined,0,'lower',true),undefined);
 g.attributes.position.setY(0,3);g.attributes.position.needsUpdate=true;
 assert.ok(Math.abs(at(2,2,undefined,0,'lower',true)-2.8)<1e-12);
 g.deleteAttribute('roadProfile');
 assert.equal(at(2,2,undefined,0,'lower',true),undefined);g.dispose();
});
test('Rust BVH rejects malformed/non-finite bounds and handles a single leaf',async()=>{
 assert.equal(await wasm(Float32Array.from([NaN,0,1,1])),null);
 assert.equal(await wasm(Float32Array.from([2,0,1,1])),null);
 const b=await wasm(Float32Array.from([0,0,1,1]));assert.deepEqual(Array.from(index([b]).query(.5,.5,.5,.5)),[0]);
});
test('parallel forest parts preserve original triangle ids without missing intersecting bounds',async()=>{
 const bounds=Float32Array.from({length:1200},(_,i)=>i%4<2?random()*200-100:0);
 for(let i=0;i<bounds.length;i+=4){bounds[i+2]=bounds[i]+random()*8;bounds[i+3]=bounds[i+1]+random()*8;}
 const a=await wasm(bounds.slice(0,600)),b=await wasm(bounds.slice(600));b.offset=150;
 const tree=index([a,b]);
 assert.equal(new Set([...a.ids,...b.ids.map(id=>id+b.offset)]).size,300);
 for(let i=0;i<1000;i++){const x=random()*200-100,y=random()*200-100,w=random()*8,h=random()*8,got=new Set(tree.query(x,y,x+w,y+h));
  for(let j=0;j<300;j++){const k=j*4;if(bounds[k]<=x+w&&bounds[k+1]<=y+h&&bounds[k+2]>=x&&bounds[k+3]>=y)assert.ok(got.has(j*3));}
 }
});
test('height and paint correction match the grid narrow phase on inclines, overlaps and seams',async()=>{
 const p=[],bounds=[];
 for(let x=0;x<16;x++)for(let y=0;y<8;y++)for(const t of [[[x,y],[x+1,y],[x,y+1]],[[x+1,y],[x+1,y+1],[x,y+1]]]){
  const h=t.map(([a,b])=>a*.1+b*.03);for(let i=0;i<3;i++)p.push(t[i][0],h[i],-t[i][1]);bounds.push(Math.min(...t.map(q=>q[0])),Math.min(...t.map(q=>q[1])),Math.max(...t.map(q=>q[0])),Math.max(...t.map(q=>q[1])));
 }
 const g=geometry(p),tree=index([await wasm(Float32Array.from(bounds))]),old=roadSurfaceHeight(g),next=roadSurfaceHeight(g,tree);
 for(let x=0;x<=16;x+=.25)for(let y=0;y<=8;y+=.25)assert.equal(next(x,y),old(x,y));
 const original=geometry([.1,0,-.1,10.1,0,-.1,.1,0,-5.9]),other=original.clone();
 await raiseRoadPaint(original,g,async()=>true);await raiseRoadPaint(other,g,async()=>true,.015,tree);
 assert.deepEqual(other.attributes.position.array,original.attributes.position.array);
 g.dispose();original.dispose();other.dispose();
});
test('JS benchmark BVH and Rust BVH both cover identical bounds',async()=>{
 const b=Float32Array.from({length:400},(_,i)=>i%4<2?random()*10:0);for(let i=0;i<400;i+=4){b[i+2]=b[i]+1;b[i+3]=b[i+1]+1;}
 for(const part of [buildRoadBvhJs(b),await wasm(b)]){const tree=index([part]);for(let i=0;i<100;i++)assert.ok(tree.query(b[i*4],b[i*4+1],b[i*4+2],b[i*4+3]).includes(i*3));}
});

test('cached tyre samples preserve exact road planes, bridge levels, profiles and reference ties',()=>{
 const positions=[],bounds=[],levels=[],profiles=[];
 for(let x=-18;x<18;x+=3)for(let y=-12;y<12;y+=3)for(let layer=0;layer<3;layer++){
  for(const t of [[[x,y],[x+3,y],[x,y+3]],[[x+3,y],[x+3,y+3],[x,y+3]]]){
   for(const [a,b] of t){positions.push(a,layer*8+a*.07+b*.11,-b);levels.push(layer);profiles.push(layer===0?0:layer+10);}
   bounds.push(x,y,x+3,y+3);
  }
 }
 const g=geometry(positions);g.setAttribute('roadLevel',new THREE.Float32BufferAttribute(levels,1));g.setAttribute('roadProfile',new THREE.Float32BufferAttribute(profiles,1));g.userData.roadProfiles=new Map([['bridge-a',11],['bridge-b',12]]);
 const tree=index([buildRoadBvhJs(Float32Array.from(bounds))]);let queries=0;
 const cached=roadSurfaceHeight(g,{query(...args){queries++;return tree.query(...args);}});
 const oracle=(x,y,reference,level,profile)=>{
  let height=-Infinity,best=Infinity;const p=g.attributes.position,profileId=g.userData.roadProfiles.get(profile);
  const cross=(a,b,q)=>(b[0]-a[0])*(q[1]-a[1])-(b[1]-a[1])*(q[0]-a[0]);
  for(const k of tree.query(x,y,x,y)){
   if(level!==undefined&&Math.abs(g.attributes.roadLevel.getX(k)-level)>.1)continue;
   if(profileId!==undefined&&Math.abs(g.attributes.roadProfile.getX(k)-profileId)>.1)continue;
   const a=[p.getX(k),-p.getZ(k)],b=[p.getX(k+1),-p.getZ(k+1)],c=[p.getX(k+2),-p.getZ(k+2)],q=[x,y],den=cross(a,b,c);
   if(Math.abs(den)<1e-9)continue;const u=cross(a,q,c)/den,v=cross(a,b,q)/den;
   if(u>=-1e-6&&v>=-1e-6&&u+v<=1.000001){const z=p.getY(k)*(1-u-v)+p.getY(k+1)*u+p.getY(k+2)*v;if(reference===undefined)height=Math.max(height,z);else if(Math.abs(z-reference)<best){best=Math.abs(z-reference);height=z;}}
  }
  return Number.isFinite(height)?height:undefined;
 };
 const sampledCells=new Set();
 for(let i=0;i<4000;i++){
  const x=i%10===0?-18+(i%13)*3:random()*40-20,y=i%10===0?-12+(i%9)*3:random()*28-14;
  sampledCells.add(Math.floor(x/2)+':'+Math.floor(y/2));
  for(const args of [[x,y],[x,y,4],[x,y,8,1,'bridge-a'],[x,y,16,2,'bridge-b'],[x,y,8,2,'bridge-a']])assert.equal(cached(...args),oracle(...args));
 }
 assert.equal(queries,sampledCells.size,'each sampled asphalt cell performs one broad-phase query across all tyre/reference queries');
 const before=cached(-4,-4,8,1,'bridge-a');
 for(let i=0;i<g.attributes.position.count;i++)g.attributes.position.setY(i,g.attributes.position.getY(i)+1);
 g.attributes.position.needsUpdate=true;
 assert.equal(cached(-4,-4,8,1,'bridge-a'),oracle(-4,-4,8,1,'bridge-a'));assert.equal(cached(-4,-4,8,1,'bridge-a'),before+1);
 g.attributes.roadProfile.array.fill(99);g.attributes.roadProfile.needsUpdate=true;
 assert.equal(cached(-4,-4,8,1,'bridge-a'),undefined);
 g.dispose();
});
test('dense asphalt sub-bins retain exact barycentric results at tiny triangle seams and stacked levels',()=>{
 const positions=[],bounds=[],levels=[];
 for(let x=0;x<4;x+=.25)for(let y=0;y<4;y+=.25)for(let layer=0;layer<2;layer++)for(const t of [[[x,y],[x+.25,y],[x,y+.25]],[[x+.25,y],[x+.25,y+.25],[x,y+.25]]]){
  for(const [a,b] of t){positions.push(a,layer*8+a*.07+b*.11,-b);levels.push(layer);}
  bounds.push(x,y,x+.25,y+.25);
 }
 const g=geometry(positions),tree=index([buildRoadBvhJs(Float32Array.from(bounds))]);g.setAttribute('roadLevel',new THREE.Float32BufferAttribute(levels,1));
 const fast=roadSurfaceHeight(g,tree),plain=roadSurfaceHeight(g,{query(x,y){return tree.query(x,y,x,y);}});
 // Fresh point-only samplers deliberately avoid a shared spatial bin, providing
 // the original point BVH/narrow-phase oracle on every exact seam and random point.
 for(let i=0;i<3000;i++){
  const x=i%3===0?(i%17)*.25:random()*4,y=i%5===0?(i%17)*.25:random()*4;
  const oracle=roadSurfaceHeight(g,{query(){return tree.query(x,y,x,y);}});
  for(const a of [[x,y],[x,y,8,1],[x,y,4],[x,y,0,0]])assert.equal(fast(...a),oracle(...a));
 }
 g.dispose();
});


test('road cell FIFO wraps twice without losing live cells or retaining an earlier surface',()=>{
 const g=geometry([0,2,0, 1,2,0, 0,2,-1]);
 let queries=0;
 const at=roadSurfaceHeight(g,{query(){queries++;return [0];}});
 assert.equal(at(.2,.2),2);
 for(let i=1;i<33000;i++)assert.equal(at(i*2+.1,.2),undefined);
 assert.equal(queries,33000);
 assert.equal(at(32999*2+.1,.2),undefined);
 assert.equal(queries,33000);
 assert.equal(at(.2,.2),2);assert.equal(queries,33001);
 for(let i=0;i<3;i++)g.attributes.position.setY(i,7);
 g.attributes.position.needsUpdate=true;
 assert.ok(Math.abs(at(.2,.2)-7)<1e-6);assert.equal(queries,33002);
 g.dispose();
});

test('tyre grid keys keep negative cells and both edges of the compact range distinct',()=>{
 const coords=[[-16384,-16384],[-16385,16384],[-1,0],[0,-32768],[0,0],[1,-32768],[16383,16383],[16384,-16385]];
 const g=geometry(coords.flatMap(([i,j],k)=>[2*i,k,-2*j,2*i+1,k,-2*j,2*i,k,-2*j-1]));
 for(const index of [undefined,{query:()=>coords.map((_,k)=>3*k)}]){
  const at=roadSurfaceHeight(g,index);
  for(let run=0;run<3;run++)coords.forEach(([i,j],k)=>assert.equal(at(i*2+.25,j*2+.25),k));
 }
});
