import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import {readFileSync} from 'node:fs';

globalThis.self??={}; // module-worker execution, without a display/RAF queue
const dir=new URL('../src/components/',import.meta.url).pathname.replace(/^\/(\w:)/,'$1');
const plugin={name:'test-assets',setup(b){b.onResolve({filter:/\?(url|worker)$|\.wasm$/},a=>({path:a.path,namespace:'asset'}));b.onLoad({filter:/.*/,namespace:'asset'},a=>({contents:`export default ${JSON.stringify(a.path)}`}));}};
const output=await build({stdin:{contents:"export {initialRoadGeometry} from './initialRoadGeometry';export {markingInputs,markingLayer,installRoadGrade,fittedCarriageways} from './pavementClient';export {buildRoadMarkings,carriagewayGeometry} from './sceneStreet';export {markingGeometry,pavementGeometry,asphaltGeometry,unpackWalk} from './pavementGeometry';export {sidewalkRuns} from './sceneSidewalk';",resolveDir:dir,loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',plugins:[plugin],logLevel:'silent',define:{'import.meta.env':'{"DEV":false,"PROD":true}'}});
const {markingInputs,markingLayer,markingGeometry,buildRoadMarkings,installRoadGrade,fittedCarriageways,initialRoadGeometry,pavementGeometry,sidewalkRuns,carriagewayGeometry,asphaltGeometry,unpackWalk}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));

test('the full departure area gets finite, footprint-safe lane geometry without traffic/network/RAF',async()=>{
 const n=19,R=180,cell=20,h=new Float32Array(n*n),ground=new Float32Array(n*n*3),xs=new Float64Array(n),ys=new Float64Array(n);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){const x=-R+i*cell,y=R-j*cell,k=j*n+i;xs[i]=x;ys[j]=y;ground.set([x,y,3+x*.02],k*3);h[(n-j-1)*n+i]=3+x*.02;}
 const footprint=[[50,-4],[90,-4],[90,4],[50,4],[50,-4]];
 const job={roads:[{line:[[-160,0],[160,0]],width:14,lanes:4},{line:[[0,-160],[0,160]],width:8,lanes:2}],terrain:{h,n,R,cell},ground,xs,ys,footprints:[footprint],half:170};
 const before=ground.slice(),result=await initialRoadGeometry(structuredClone(job));
 assert.deepEqual(ground,before,'the live page ground is never detached or overwritten by worker execution');
 assert.ok(result.paint.length===2);assert.equal(result.paint[0].color,0xf0b40a);assert.equal(result.paint[1].color,0xf2f2ee);
 for(const mesh of result.paint){
  const p=mesh.attributes.find(a=>a.name==='position').array;
  assert.ok(p.length>0&&Array.from(p).every(Number.isFinite));
  for(let i=0;i<p.length;i+=9){const x=(p[i]+p[i+3]+p[i+6])/3,y=-(p[i+2]+p[i+5]+p[i+8])/3;
   assert.ok(!(x>50+1e-5&&x<90-1e-5&&y>-4+1e-5&&y<4-1e-5),'no road/paint triangle inside the registered building');
   for(let v=0;v<3;v++){assert.ok(Math.abs(p[i+v*3])<=170.001);assert.ok(Math.abs(p[i+v*3+2])<=170.001);}
  }
 }
 assert.ok(result.paint.every(m=>m.attributes.some(a=>a.name==='normal'&&Array.from(a.array).every(Number.isFinite))));
});

function clientFixture(){
 const workers=[],timers=[];class Worker{constructor(){workers.push(this);}postMessage(job,transfer){this.job=job;this.transfer=transfer;}terminate(){this.ended=true;}}
 const source=readFileSync(dir+'/initialRoadClient.ts','utf8');
 const tree=source.slice(source.indexOf('export function prepareInitialRoads'),source.indexOf('export async function initialRoadLayer'));
 const scope={module:{exports:{}},Worker,URL,Error,Promise,setTimeout:f=>(timers.push(f),timers.length),clearTimeout(){}};
 vm.runInNewContext(transformSync(tree,{loader:'ts',format:'cjs'}).code.replace('import_meta.url','"http://test/initialRoadClient.ts"'),scope);
 return{prepare:scope.module.exports.prepareInitialRoads,workers,timers};
}
test('worker success and cancellation terminate the worker without transferring live source buffers',async()=>{
 const f=clientFixture(),stop=new AbortController(),job={ground:new Float32Array([1,2,3])},p=f.prepare(job,stop.signal);
 assert.equal(f.workers[0].transfer,undefined);const result={paint:[]};f.workers[0].onmessage({data:{result}});assert.equal(await p,result);assert.equal(f.workers[0].ended,true);
 const second=new AbortController(),pending=f.prepare(job,second.signal);second.abort();await assert.rejects(pending,/cancelled/);assert.equal(f.workers[1].ended,true);assert.deepEqual(Array.from(job.ground),[1,2,3]);
});
test('a missing worker response has a deadline and frees its worker',async()=>{
 const f=clientFixture(),p=f.prepare({},new AbortController().signal);f.timers[0]();await assert.rejects(p,/timed out/);assert.equal(f.workers[0].ended,true);
});

test('underground roads never acquire first-visible surface paint',async()=>{
 const result=await initialRoadGeometry({roads:[{line:[[-40,0],[40,0]],width:12,lanes:4,structure:'tunnel'},
  {line:[[0,-40],[0,40]],width:10,lanes:2,layer:-1}],ground:new Float32Array(12),xs:new Float64Array([-100,100]),ys:new Float64Array([100,-100]),footprints:[],half:100});
 assert.deepEqual(result.paint,[]);
});

test('walk worker hands back complete bounded paving, tactile and kerb attributes without touching DEM',async()=>{
 const n=15,R=140,cell=20,h=new Float32Array(n*n),ground=new Float32Array(n*n*3),xs=new Float64Array(n),ys=new Float64Array(n);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const x=-R+i*cell,y=R-j*cell,k=j*n+i;
  xs[i]=x;ys[j]=y;ground.set([x,y,1],k*3);h[k]=1;
 }
 const roads=[{line:[[-120,0],[120,0]],width:16,lanes:4}];
 const runs=sidewalkRuns(roads,[],true),before=ground.slice();
 const result=await pavementGeometry({runs,roads,terrain:{h,n,R,cell},ground,xs,ys,
   footprints:[[[8,7],[23,7],[23,14],[8,14]]],half:100,pits:[[-34,8.8,0]]});
 assert.deepEqual(ground,before);
 assert.deepEqual(result.parts.map(p=>p.kind).sort(),[-1,-2,0].sort());
 for(const part of result.parts){
  assert.ok(part.sphere.every(Number.isFinite));
  const arrays=Object.fromEntries(part.attributes.map(a=>[a.name,a.array]));
  assert.ok(arrays.normal&&arrays.roadLevel);
  assert.ok(arrays.uv);
  if(part.kind===-2){
   assert.ok(arrays.color);
   assert.ok(arrays.uv.some((v,i)=>i%2===1&&v>1),'tree grate UVs survive worker clipping');
  }
  const p=arrays.position;
  for(let i=0;i<p.length;i+=3){
   assert.ok(Math.abs(p[i])<=100.001);
   assert.ok(!(p[i]>8.001&&p[i]<22.999&&-p[i+2]>7.001&&-p[i+2]<13.999));
  }
 }
});
test('pavement jobs cancel cleanly, time out and allow a new attempt',async()=>{
 const workers=[],timers=[];
 class Worker {constructor(){workers.push(this);} postMessage(){} terminate(){this.ended=true;}}
 const source=readFileSync(dir+'/pavementClient.ts','utf8');
 const tree=source.slice(source.indexOf('export function preparePavements'),source.indexOf('export function pavementLayer'));
 const scope={module:{exports:{}},Worker,URL,Error,Promise,setTimeout:f=>(timers.push(f),timers.length),clearTimeout(){}};
 vm.runInNewContext(transformSync(tree,{loader:'ts',format:'cjs'}).code.replace('import_meta.url','"http://test/pavementClient.ts"'),scope);
 const start=scope.module.exports.preparePavements;
 const stop=new AbortController();
 const pending=start({},stop.signal);stop.abort();await assert.rejects(pending,/cancelled/);
 const next=start({},new AbortController().signal);timers[1]();await assert.rejects(next,/timeout/);
 const last=start({},new AbortController().signal);
 workers[2].onmessage({data:{result:{parts:[]}}});
 assert.equal((await last).parts.length,0);
 assert.ok(workers.every(w=>w.ended));
});

test('worker and foreground asphalt preserve identical terrain, normals and profiles and use direction-aware lane UVs',async()=>{
 const n=7,R=60,cell=20,h=Float32Array.from({length:n*n},(_,i)=>2+(i%n)*.4);
 const roads=[{line:[[-40,0],[0,0],[26,11]],width:11,lanes:3},{line:[[-30,-24],[30,-24]],width:8,lanes:2,oneway:true}];
 const result=await asphaltGeometry({terrain:{n,R,h,cell},roads,carriageways:roads});
 const terrain={at:(x,y)=>2+.02*(x+60)};
 const mesh=unpackWalk(result),plain=await carriagewayGeometry(roads,terrain);
 assert.equal(mesh.attributes.position.count,plain.attributes.position.count);
 for(const key of ['position','normal','roadLevel','roadProfile']){
   const a=mesh.attributes[key].array,b=plain.attributes[key].array;
   assert.ok(a.every((x,i)=>Math.abs(x-b[i])<1e-5),key);
 }
 assert.deepEqual(result.profiles,plain.userData.roadProfiles);
 const uv=mesh.attributes.uv.array;
 assert.ok(uv.every((v,i)=>i%2?[0,3,-2].includes(v):Math.abs(v)<=.50001));
 assert.ok(uv.includes(3)&&uv.includes(-2)&&uv.includes(-.5)&&uv.includes(.5));
 assert.ok(result.sphere.every(Number.isFinite));
});

test('fitted road profiles cross the actual structured clone boundary without traffic callbacks',()=>{
 const road={line:[[0,0],[20,20]],lanes:2,width:8,structure:'bridge',profile_line:[[-20,-20],[40,40]],layer:1};
 const path={...road,sample:{road:()=>null},cum:[0,28],len:28};
 const independent=structuredClone(fittedCarriageways([path]));
 assert.deepEqual(independent,[road]);
 assert.equal(typeof path.sample.road,'function');
});

test('the grade returns to its original grid only, with unchanged positions over a bridge',async()=>{
 const THREE=await import('three');
 const xs=Float64Array.from([-16,-8,0,8,16]),ys=xs.slice().reverse(),pos=[];
 for(const y of ys)for(const x of xs)pos.push(x,y,4);
 const source=new THREE.BufferAttribute(Float32Array.from(pos),3);
 const live=new THREE.BufferGeometry().setAttribute('position',source)
   .setAttribute('normal',new THREE.BufferAttribute(new Float32Array(pos.length),3));
 const roads=[{width:6,lanes:2,line:[[-15,0],[15,0]]},{width:7,lanes:2,structure:'bridge',line:[[-15,16],[15,16]],layer:1}];
 const job={roads,carriageways:roads,relief:{xs,ys,ground:source.array}};
 const deck=await asphaltGeometry(structuredClone(job));
 assert.ok(deck.cut);assert.equal(source.getZ(12),4);
 assert.equal(installRoadGrade(live,deck,source,source.version+1),false);
 assert.equal(installRoadGrade(live,deck,source.clone(),source.version),false);
 assert.equal(source.getZ(12),4);
 assert.equal(installRoadGrade(live,deck,source,source.version),true);
 assert.ok(source.getZ(12)<0);assert.equal(source.getZ(2),4);
 assert.ok(live.boundingSphere.radius>16);
 assert.ok(live.attributes.normal.array.every(Number.isFinite));
 assert.equal(installRoadGrade(live,deck,source,0),false);
});

test('worker paint preserves fitted junctions, stop bars, mid-block zebras, road levels and bounds',async()=>{
 const roads=[
   {line:[[-83,0],[0,0],[82,2]],width:14,lanes:4},
   {line:[[0,-75],[0,-4]],width:9,lanes:2},
   {line:[[0,-4],[0,0]],width:9,lanes:2},
   {line:[[-55,-18],[45,-18]],width:11,lanes:3,structure:'bridge',layer:1},
 ];
 const arms={roads:roads.map(r=>({...r,sample(){},cum:[0,1],len:1})),
   at:(i,start)=>i===1&&!start?{crossA:4,crossB:9,stopA:11,stopB:11.5,surveyed:true,zebra:true,stop:true}:null,
   inside:i=>i===2,crossings:[{line:[[-39,-9],[-39,9]]}]};
 const wire=structuredClone({...markingInputs(arms),roads,terrain:{n:13,R:120,cell:20,h:new Float32Array(169)}});
 const paint=await markingGeometry(wire);
 const moved=structuredClone(paint,{transfer:paint.parts.flatMap(p=>p.attributes.map(a=>a.array.buffer))});
 const foreground=await buildRoadMarkings(arms.roads,undefined,arms.at,arms.inside,arms.crossings);
 const result=markingLayer(moved);
 assert.deepEqual(result.group.userData.roadMarkings,foreground.group.userData.roadMarkings);
 assert.equal(result.group.children.length,foreground.group.children.length);
 assert.ok(result.group.children.length);
 for(const [i,mesh] of result.group.children.entries()){
   const local=foreground.group.children[i];
   assert.equal(mesh.material.color.getHex(),local.material.color.getHex());
   assert.equal(mesh.material.userData.lanePaint,true);
   assert.deepEqual(mesh.geometry.boundingSphere,local.geometry.boundingSphere);
   assert.deepEqual(mesh.geometry.userData.roadProfiles,local.geometry.userData.roadProfiles);
   for(const [name,a] of Object.entries(local.geometry.attributes))
     assert.deepEqual(mesh.geometry.attributes[name].array,a.array,name);
 }
 foreground.dispose();result.dispose();
});

test('departure roads distinguish narrow paved routes, dirt, concrete and blocks',async()=>{
 const n=7,R=60,cell=20,h=new Float32Array(n*n);
 for (const [pvqt,width,kind] of [['RDQ005',8,2],['RDQ006',3,1],['RDQ003',3.8,3],['RDQ004',4,4]]){
   const roads=[{line:[[-40,0],[40,0]],width,lanes:1,pvqt}];
   const geo=unpackWalk(await asphaltGeometry({terrain:{n,R,h,cell},roads,carriageways:roads}));
   const {uv,position}=geo.attributes;
   assert.ok(uv.count>0);
   for(let i=0;i<uv.count;i++){
     assert.equal(1+Math.floor(Math.abs(uv.getY(i))/20480),kind);
     assert.ok(Math.abs(uv.getX(i)+position.getZ(i)/width)<1e-5);
   }
   assert.equal(sidewalkRuns(roads,[],true).length,0);
   geo.dispose();
 }
});
