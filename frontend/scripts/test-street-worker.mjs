import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

// Exercise both real handlers with structured clone and transferred buffers.
async function bundle(source) {
 const result=await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('../src/components/',import.meta.url))},
   bundle:true,write:false,platform:'node',format:'cjs',define:{'import.meta.url':'"https://test.invalid/streetDriver.js"'}});
 return result.outputFiles[0].text;
}
const host=await bundle("export * from './streetMotion';export * from './streetGrades';export * from './streetDriver';export * from './trafficPathSample';");
const thread=await bundle("import './streetWorker';");
function fixture(enabled,layered=false,miss=false,verify=false){
 const pending=[];
 let now=0,worker;
 class Channel {
   constructor(){
     worker=this;
     this.endpoint={postMessage:(m,transfer)=>{const data=structuredClone(m,{transfer});pending.push(()=>this.onmessage({data}));}};
     vm.runInNewContext(thread,{self:this.endpoint});
   }
   postMessage(m,transfer){
     const data=structuredClone(m,{transfer});
     pending.push(()=>this.endpoint.onmessage({data}));
   }
   terminate(){this.closed=true;}
 }
 const context={module:{exports:{}},URL,location:{pathname:'/drone-explore',search:enabled?'':'?streetworker=0'},performance:{now:()=>now},Worker:Channel};
 vm.runInNewContext(host,context);
 const {streetMotion,streetDriver,trafficPathSampler}=context.module.exports;
 const paths=[],cars=[],conns=[],clusters=[],signals=[];
 for(let i=0;i<24;i++){
   const y=45*i, start=i%2?100:0, end=100-start;
   const line=[[start,y],[end,y]],cum=[0,100];
   paths.push({line,width:8,lanes:2,len:100,cum,layer:i===1&&layered?1:0,sample:trafficPathSampler([start,end],[y,y],cum)});
   clusters.push({x:end,y,r:4});
   signals.push({phase:new Map([['a',0]]),phases:2,offset:5});
   const dir=i%2?-1:1;
   conns.push({key:String(i),fromKey:String(i),toKey:String(i^1),link:{road:i^1,forward:true,s0:0},
     turn:'straight',lane:0,cluster:i,giveWay:false,endS:98,startS:2,len:45,node:i,approach:'a',tJoin:false,
     xs:Float32Array.of(end-2*dir,end-2*dir),ys:Float32Array.of(y-2*dir,y+43*dir),cum:Float32Array.of(0,45)});
   for(const s of [40,90])cars.push({id:cars.length,road:i,forward:true,lane:0,s,type:0,slot:cars.length,x:start+s*dir,y:y-2*dir,z:0,hx:dir,hy:0,width:1.8,speed:8,cruise:11,length:4.5,conn:conns[i],inConn:false,u:0,go:false,arrive:null});
 }
 if(miss){
   // Both could leave this step, but the first vehicle actually stops.
   Object.assign(cars[1],{inConn:true,u:44.999,cruise:0,speed:0,x:98,y:42.999});
   Object.assign(cars[5],{inConn:true,u:44.999,x:98,y:132.999});
 }
 const network={cars,paths,clusters,signals,laneCounts:paths.map(()=>1),laneWidths:paths.map(()=>4)};
 let grades=0;
 if(layered==='unknown')cars[0].z=undefined;
 const deck={sample:(from,to,u,len,x,y)=>paths[from].layer*8,lift:0};
 const draw=c=>{if(verify)c.z=paths[c.road].layer*8;};
 const motion=streetMotion(network,c=>{grades++;return paths[c.road].layer*8;},draw);
 let decisions=0;
 const next=i=>(i*127%251)/251;
 const driver=streetDriver(network,motion,(i,_forward,_lane,random)=>{
   const value=random?random():next(decisions++);
   return value<0.5?conns[i]:{...conns[i],key:'alt'+i};
 },draw,{peek:i=>next(decisions+i),commit:n=>decisions+=n},verify?deck:undefined);
 const drain=()=>{while(pending.length)pending.shift()();};
 drain();
 return {cars,driver,drain,worker,deck,grades:()=>grades,decisions:()=>decisions,advance:ms=>now+=ms,
   snapshot:()=>cars.map(c=>[c.x,c.y,c.hx,c.hy,c.speed,c.s,c.u,c.road,c.inConn,c.go,c.wheelDistance,c.why,c.bodyBy?.id,c.conn.key,c.arrive?.node])};
}
test('departure traffic retains lane, connector, red-light and collision state under delayed replies',()=>{
 const local=fixture(false), remote=fixture(true);
 let red=false;
 for(let i=0;i<600;i++){
   const dt=[.016,.033,.05][i%3];
   local.driver.update(dt);remote.driver.update(dt);
   if(i%3===2){
     remote.drain();
     assert.deepEqual(remote.snapshot(),local.snapshot());
     red ||= remote.cars.some(c=>c.why==='red');
   }
 }
 assert.ok(red);assert.ok(remote.decisions()>0);
 assert.equal(remote.driver.stats.steps,600);
 assert.equal(remote.decisions(),local.decisions());
 remote.driver.stop();local.driver.stop();
});
test('a predicted exit that stops does not consume a later turn choice',()=>{
 const local=fixture(false,false,true),remote=fixture(true,false,true);
 local.driver.update(.05);remote.driver.update(.05);remote.drain();
 assert.equal(remote.driver.stats.lateRoutes,1);
 assert.equal(remote.decisions(),1);
 assert.equal(remote.decisions(),local.decisions());
 assert.deepEqual(remote.snapshot(),local.snapshot());
 remote.driver.stop();
});
test('uninitialised wheel heights never enable a mixed-level solver',()=>{
 const f=fixture(true,'unknown');
 f.driver.update(.03);assert.equal(f.worker,undefined);
 assert.equal(f.driver.stats.mode,'local');
});
for(const mode of ['timeout','error','manual','dispose']){
 test('no stale departure response after '+mode,()=>{
   const f=fixture(true);f.driver.update(.03);
   if(mode==='timeout')f.advance(1600);
   if(mode==='error')f.worker.onerror();
   if(mode==='manual')f.cars[0].manual=true;
   if(mode==='dispose')f.driver.stop();else f.driver.update(.03);
   assert.ok(f.worker.closed);
   const before=f.snapshot();f.drain();assert.deepEqual(f.snapshot(),before);
   assert.equal(f.driver.stats.steps,0);
 });
}

test('T joins consult the current target road in both directions and forget departed traffic',()=>{
 for(const forward of [true,false]){
  const f=fixture(false),waiting=f.cars[1],target=f.cars[2];
  waiting.conn={...waiting.conn,node:-1,tJoin:true,link:{...waiting.conn.link,s0:45,forward:true}};
  target.forward=forward;target.s=forward?40:60;
  target.conn={...target.conn,fromKey:'1|'+Number(forward)+'|0'};
  f.driver.update(.01);assert.equal(waiting.why,'tjoin');
  target.s=forward?5:95;
  f.driver.update(.01);assert.notEqual(waiting.why,'tjoin');
  f.driver.stop();
 }
});


test('separated multi-level traffic advances on the worker unchanged',()=>{
 const local=fixture(false,true),remote=fixture(true,true);
 for(let i=0;i<42;i++){
   const dt=i%2?.022:.018;
   local.driver.update(dt);remote.driver.update(dt);remote.drain();
   assert.deepEqual(remote.snapshot(),local.snapshot());
 }
 assert.equal(remote.driver.stats.steps,42);
 assert.equal(remote.driver.stats.replays,0);
 remote.driver.stop();
});

test('mixed grade overlap replays the entire tentative step with the live sampler and recovers',()=>{
 const local=fixture(false,true),remote=fixture(true,true);
 for(const f of [local,remote]){
   // Opposite directions on overlapping approaches, different levels.
   Object.assign(f.cars[2],{x:46,y:-2,hx:-1,hy:0,z:8});
 }
 const start=remote.snapshot();
 const dt=.031;
 local.driver.update(dt);remote.driver.update(dt);remote.drain();
 assert.equal(remote.driver.stats.replays,1);
 assert.deepEqual(remote.snapshot(),start);
 assert.equal(remote.decisions(),0);
 assert.ok(local.grades()>0);
 remote.driver.update(.014);remote.drain();
 assert.equal(remote.grades(),local.grades());
 assert.deepEqual(remote.snapshot(),local.snapshot());
 assert.equal(remote.driver.stats.mode,'grade');
 for(let i=0;i<60;i++){
   local.driver.update(.014);remote.driver.update(.014);remote.drain();
   assert.deepEqual(remote.snapshot(),local.snapshot());
 }
 local.driver.update(.014);local.driver.update(.014);remote.driver.update(.014);remote.drain();
 assert.deepEqual(remote.snapshot(),local.snapshot());
 assert.equal(remote.driver.stats.mode,'worker');
 assert.equal(remote.decisions(),local.decisions());
 remote.driver.stop();
});


test('a verified deck overlap and following turns agree with serial motion',()=>{
 const local=fixture(false,true,false,true),remote=fixture(true,true,false,true);
 for(const f of [local,remote]){
   for(const c of f.cars)c.z=c.road===1?8:0;
   Object.assign(f.cars[2],{x:46,y:-2,hx:-1,hy:0,z:8});
 }
 for(let i=0;i<380;i++){
   const dt=i%2?.022:.031;
   local.driver.update(dt);remote.driver.update(dt);remote.drain();
   assert.deepEqual(remote.snapshot(),local.snapshot());
   assert.equal(remote.decisions(),local.decisions());
 }
 assert.ok(remote.driver.stats.verified>0);
 assert.equal(remote.driver.stats.replays,0);
 remote.driver.stop();
});

test('a changed bridge rejects the step before any state or random draw is committed',()=>{
 const local=fixture(false,true,false,true),remote=fixture(true,true,false,true);
 for(const f of [local,remote]){
   Object.assign(f.cars[2],{x:46,y:-2,hx:-1,hy:0,z:8});
 }
 const start=remote.snapshot();
 local.driver.update(.03);
 remote.driver.update(.03);
 remote.deck.sample=()=>8;
 remote.drain();
 assert.deepEqual(remote.snapshot(),start);
 assert.equal(remote.decisions(),0);
 assert.equal(remote.driver.stats.mismatches,1);
 remote.driver.update(.017);remote.drain();
 assert.deepEqual(remote.snapshot(),local.snapshot());
 remote.driver.stop();
});


test('validation uses the already placed car’s two wheel contacts, resets and bounds work',()=>{
 const scope={module:{exports:{}},URL};
 vm.runInNewContext(host,scope);
 const {gradeLog,validateGrades,tooManyGrades}=scope.module.exports;
 const f=fixture(false,true);
 const [a,b]=f.cars;
 const log=gradeLog(f.cars.length);
 Object.assign(b,{inConn:true,u:6,hx:0,hy:1,z:10});
 log.placed(b);
 assert.equal(log.predict(a,1,5,6,b),true);
 const visited=[];
 assert.ok(validateGrades(log.tests,f.cars,(road,next,u,len,x,y)=>{
   visited.push([road,next,u,len,x,y]); return y===6?0:10;
 },.08));
 assert.equal(visited.length,3);
 const r=b.length*.35;
 assert.deepEqual(visited[0],[b.road,b.conn.link.road,6+r,b.conn.len,b.x,b.y+r]);
 assert.deepEqual(visited[1],[b.road,b.conn.link.road,6-r,b.conn.len,b.x,b.y-r]);
 assert.equal(validateGrades(log.tests,f.cars,()=>NaN,.08),false);
 assert.equal(validateGrades(log.tests,f.cars,()=>0,.08),false);
 log.reset();
 log.predict(a,0,1,1,b);
 assert.equal(log.tests.length,1);
 assert.equal(log.tests[0].wheels,undefined);
 for(let i=1;i<64;i++)log.predict(a,i,1,1,b);
 assert.throws(()=>log.predict(a,64,1,1,b),err=>err===tooManyGrades);
 assert.equal(log.tests.length,64);
});
