import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync,build} from 'esbuild';
import ts from 'typescript';
import vm from 'node:vm';
const load=async name=>{const source=readFileSync(new URL('../src/components/'+name+'.ts',import.meta.url),'utf8').replace(/^import \{ frameSlice \} from "\.\/frameSlice";\r?\n/m,'const frameSlice=async()=>{};\n');const {code}=transformSync(source,{loader:'ts',format:'esm'});return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));};
const {SceneWorkerPool,sceneWorkerOnce,sceneWorkerFresh,releaseSpareWorkers}=await load('sceneWorkerPool');
class FakeWorker{
  jobs=[];closed=false;
  postMessage(job){this.jobs.push(job);if(this.throwPost)throw Error('clone failed');}
  terminate(){this.closed=true;}
  answer(value={}){this.onmessage?.({data:{id:this.jobs.at(-1).id,...value}});}
}
const factory=()=>{const workers=[];return {workers,create:()=>{const w=new FakeWorker();workers.push(w);return w;}};};
test('only one decode per worker; queued detail is admitted before colours',async()=>{
  const f=factory(),p=new SceneWorkerPool(f.create,1),s=new AbortController();
  const a=p.run({name:'first'},s.signal),b=p.run({name:'colour'},s.signal,[],1),c=p.run({name:'detail'},s.signal,[],0);
  assert.equal(f.workers[0].jobs.length,1);f.workers[0].answer();await a;
  assert.equal(f.workers[0].jobs[1].name,'detail');f.workers[0].answer();await c;
  assert.equal(f.workers[0].jobs[2].name,'colour');f.workers[0].answer();await b;
  assert.equal(p.pending,0);p.dispose();
});
test('dead worker releases its active slot and the next job uses a replacement',async()=>{
  const f=factory(),p=new SceneWorkerPool(f.create,1),s=new AbortController();
  const a=p.run({},s.signal),b=p.run({},s.signal);f.workers[0].onerror();assert.equal(await a,null);
  assert.equal(f.workers[0].closed,true);assert.equal(f.workers.length,2);f.workers[1].answer({ok:true});assert.equal((await b).ok,true);p.dispose();
});
test('aborting active/queued jobs and late messages cannot corrupt replacement capacity',async()=>{
  const f=factory(),p=new SceneWorkerPool(f.create,1),s=new AbortController(),live=new AbortController();
  const a=p.run({},s.signal),b=p.run({},s.signal),c=p.run({},live.signal);const old=f.workers[0];s.abort();
  assert.equal(await a,null);assert.equal(await b,null);old.answer({late:true});old.onerror();
  assert.equal(f.workers.at(-1).closed,false);f.workers.at(-1).answer({ok:true});assert.equal((await c).ok,true);assert.equal(p.pending,0);p.dispose();
});
test('unanswered jobs time out and later work can still complete',async()=>{
  const f=factory(),p=new SceneWorkerPool(f.create,1,20),s=new AbortController();
  assert.equal(await p.run({},s.signal),null);assert.equal(f.workers[0].closed,true);
  const b=p.run({},s.signal);f.workers[1].answer({ok:true});assert.equal((await b).ok,true);p.dispose();
});
test('constructor/clone failures and disposal settle all waiters without retained jobs',async()=>{
  const s=new AbortController(),p=new SceneWorkerPool(()=>{throw Error('disabled');},2);
  assert.equal(await p.run({},s.signal),null);assert.equal(p.pending,0);p.dispose();
  const f=factory(),q=new SceneWorkerPool(f.create,1),a=q.run({},s.signal),b=q.run({},s.signal);q.dispose();
  assert.equal(await a,null);assert.equal(await b,null);assert.equal(q.pending,0);assert.equal(f.workers[0].closed,true);
  assert.equal(await sceneWorkerOnce(()=>{throw Error('disabled');},{},s.signal),null);
});
test('one-shot worker has an abort/deadline and rejects already aborted input before allocating',async()=>{
  const f=factory(),s=new AbortController();const a=sceneWorkerOnce(f.create,{},s.signal,20);assert.equal(await a,null);assert.equal(f.workers[0].closed,true);
  s.abort();assert.equal(await sceneWorkerOnce(f.create,{},s.signal),null);assert.equal(f.workers.length,1);
});

function fn(file,name){const source=readFileSync(new URL('../src/components/'+file+'.ts',import.meta.url),'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);return ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)===name)).getText(ast).replace(/^export /,'');}
const networkBundle=await build({stdin:{contents:"export {trafficPathSampler} from './src/components/trafficPathSample';export {splitRoadJunctions} from './src/components/roadTrafficNetwork';export {roadLaneCount} from './src/components/roadLanes';export * from './src/components/roadLevels';export {junctionSignalPolicy} from './src/components/trafficJunction';",resolveDir:new URL('..',import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')},bundle:true,write:false,platform:'node',format:'esm'});
const net=await import('data:text/javascript;base64,'+Buffer.from(networkBundle.outputFiles[0].text).toString('base64'));

test('one-way bridge collision bounds retain obstacles in every centred lane',async()=>{
  const collision=await load('trafficCollision');
  const source=readFileSync(new URL('../src/components/streetMotion.ts',import.meta.url),'utf8'),ast=ts.createSourceFile('street.ts',source,ts.ScriptTarget.Latest,true);
  let declaration;const visit=n=>{if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='continuousBounds')declaration=n.getText(ast);ts.forEachChild(n,visit);};visit(ast);
  const sample=net.trafficPathSampler([0,100],[0,0],[0,100]),paths=[{oneway:true,width:14.2,len:100,sample}];
  const ctx={paths,Math,trajectories:new collision.VehicleTrajectoryCache(),lanesOf:()=>3,laneWidth:()=>14.2/3};
  vm.runInNewContext(transformSync('const '+declaration+';globalThis.bounds=continuousBounds;',{loader:'ts'}).code,ctx);
  for(let lane=0;lane<3;lane++){
    const offset=(lane+.5)*14.2/3-7.1,c={manual:false,inConn:false,road:0,forward:true,lane,s:50,u:0,conn:{endS:100},x:50,y:-offset,hx:1,hy:0,length:4,width:2};
    const obstacle={...c,x:54.02},distance=2,pose=d=>({...c,x:50+d});
    const box=ctx.bounds(c,distance,c.length+.06,c.width+.06);
    assert.equal(collision.missesTrajectory(box,obstacle),false);
    assert.equal(collision.collisionFreeTravel(distance,pose,[obstacle],c),0);
  }
});
test('actual road arms are prepared even while vehicle downloads never resolve',async()=>{
  let arms,kitCalls=0,failure;
  const context={...net,performance,Math,Map,Set,Float32Array,console,FLAT:{at:()=>0},frameSlice:async()=>{},loadKit:()=>{kitCalls++;return new Promise(()=>{});}};
  vm.runInNewContext(transformSync(fn('complexScene','rng')+'\n'+fn('frameSlice','filterInSlices')+'\n'+fn('sceneStreet','stitchRoads')+'\n'+fn('sceneStreet','buildTraffic')+'\nglobalThis.build=buildTraffic;',{loader:'ts'}).code,context);
  context.build([{width:12,line:[[-100,0],[100,0]],layer:0},{width:8,line:[[0,-100],[0,0]],layer:0}],1,true,{at:()=>0},[],a=>arms=a).catch(e=>failure=e);
  for(let i=0;i<100&&!arms;i++)await Promise.resolve();
  assert.equal(failure,undefined);assert.ok(arms?.roads.length>=3);assert.equal(kitCalls,1);assert.ok(arms.roads.every(r=>r.cum.length===r.line.length));
});

test('loading completion bursts schedule one display frame and never draw synchronously',()=>{
  const source=readFileSync(new URL('../src/components/ComplexHologram.tsx',import.meta.url),'utf8');
  const ast=ts.createSourceFile('scene.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let expression;
  const visit=n=>{if(ts.isBinaryExpression(n)&&n.left.getText(ast)==='stage.resume'&&ts.isArrowFunction(n.right))expression=n.right.getText(ast);ts.forEachChild(n,visit);};visit(ast);
  let draws=0,requests=0;
  const context={stage:{},disposed:false,document:{hidden:false},inView:true,pausedRef:{current:false},raf:0,last:0,sampleStart:0,sampleFrames:10,touched(){},performance:{now:()=>100},loop:()=>draws++,requestAnimationFrame:()=>++requests};
  vm.runInNewContext(transformSync('stage.resume='+expression,{loader:'ts'}).code,context);
  for(let i=0;i<100;i++)context.stage.resume();
  assert.equal(draws,0);assert.equal(requests,1);assert.equal(context.sampleFrames,0);
  context.raf=0;context.document.hidden=true;context.stage.resume();assert.equal(requests,1);
});
const clearanceBundle=await build({stdin:{contents:"export {BuildingClearance} from './src/rail/BuildingClearance';export {ClearanceIndex} from './src/rail/clearanceIndex';export * as THREE from 'three';",resolveDir:new URL('..',import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')},bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.url':'"http://test.invalid/source.js"'}});
const {BuildingClearance,ClearanceIndex,THREE}=await import('data:text/javascript;base64,'+Buffer.from(clearanceBundle.outputFiles[0].text).toString('base64'));
test('rail spatial candidates match exhaustive bounds over sloped/elevated/negative coordinates',()=>{
  let seed=3;const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  const rows=Array.from({length:2000},()=>{const a=[rnd()*10000-5000,rnd()*100,rnd()*10000-5000];return{a,b:[a[0]+rnd()*100-50,a[1]+rnd()*8-4,a[2]+rnd()*100-50],half:2+rnd()*5,bottom:-.3,top:5.6};});
  const index=new ClearanceIndex(rows);
  for(let i=0;i<100;i++){const x=rnd()*9000-4500,z=rnd()*9000-4500,box=new THREE.Box3(new THREE.Vector3(x,-50,z),new THREE.Vector3(x+340,200,z+340));
    const expected=rows.filter(c=>box.min.x<=Math.max(c.a[0],c.b[0])+c.half+.3&&box.max.x>=Math.min(c.a[0],c.b[0])-c.half-.3&&box.min.y<=Math.max(c.a[1],c.b[1])+c.top+.3&&box.max.y>=Math.min(c.a[1],c.b[1])+c.bottom-.3&&box.min.z<=Math.max(c.a[2],c.b[2])+c.half+.3&&box.max.z>=Math.min(c.a[2],c.b[2])-c.half-.3);
    assert.deepEqual(new Set(index.query(box)),new Set(expected));
  }
});
test('unrelated buildings cache a negative clearance result rather than rescan all tracks',()=>{
  const c=new BuildingClearance(()=>{}),root=new THREE.Group(),m=new THREE.Mesh(new THREE.BoxGeometry(10,10,10),new THREE.MeshBasicMaterial());m.userData.railBuilding=true;m.position.x=300;root.add(m);
  const rows=[{a:[0,0,-10],b:[0,0,10],half:2,bottom:-.3,top:5.6}];c.update([root],rows,'first',new THREE.Vector3());
  let queried=0;const query=c.index.query.bind(c.index);c.index.query=b=>{queried++;return query(b);};
  for(let i=0;i<100;i++)c.update([root],rows,'first',new THREE.Vector3(20,0,0));
  assert.equal(queried,0);assert.equal(c.stats.pending,0);c.dispose();assert.equal(c.records.size,0);m.geometry.dispose();m.material.dispose();
});

test('worker bounds are reused across transforms but changed vertex positions invalidate them',()=>{
  const c=new BuildingClearance(()=>{}),root=new THREE.Group(),g=new THREE.BoxGeometry(10,10,10),m=new THREE.Mesh(g,new THREE.MeshBasicMaterial());
  m.userData.railBuilding=true;m.position.x=300;root.add(m);g.computeBoundingBox();
  let scans=0;const compute=g.computeBoundingBox.bind(g);g.computeBoundingBox=()=>{scans++;return compute();};
  const rows=[{a:[0,0,-10],b:[0,0,10],half:2,bottom:-.3,top:5.6}];
  c.update([root],rows,'1',new THREE.Vector3());assert.equal(scans,0);assert.equal(c.records.get(m).bounds.min.x,295);
  m.position.x=400;c.update([root],rows,'2',new THREE.Vector3());assert.equal(scans,0);assert.equal(c.records.get(m).bounds.min.x,395);
  const p=g.getAttribute('position');for(let i=0;i<p.count;i++)p.setX(i,p.getX(i)+20);p.needsUpdate=true;
  c.update([root],rows,'2',new THREE.Vector3());assert.equal(scans,1);assert.equal(c.records.get(m).bounds.min.x,415);
  c.dispose();g.dispose();m.material.dispose();
});

function worldMethod(name){const source=readFileSync(new URL('../src/components/droneWorld.ts',import.meta.url),'utf8'),ast=ts.createSourceFile('world.ts',source,ts.ScriptTarget.Latest,true);const c=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='DroneWorld');return c.members.find(n=>n.name?.getText(ast)===name).getText(ast).replace(/^private /,'');}
test('near view updates do not batch several frames of simulation at ordinary drone altitude',()=>{
  const source=readFileSync(new URL('../src/components/droneMode.ts',import.meta.url),'utf8'),ast=ts.createSourceFile('mode.ts',source,ts.ScriptTarget.Latest,true);const c=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='DroneSession'),method=c.members.find(n=>n.name?.getText(ast)==='runViewTicks').getText(ast);
  const ctx={Math};vm.runInNewContext(transformSync('class W {'+method+'};globalThis.W=W;',{loader:'ts'}).code,ctx);
  const w=new ctx.W();Object.assign(w,{flight:{pos:{x:0,z:0},agl:90},world:{reach:1200},tickN:0,tickDue:new Map()});const values=[];
  for(let i=0;i<10;i++)w.runViewTicks([dt=>values.push(dt)],{x:0,z:0},720,.0167);
  assert.equal(values.length,10);assert.ok(values.every(dt=>dt===.0167));
});
test('tile failure cancels sibling jobs, releases an unclaimed ground bitmap and frees its loading slot',async()=>{
  let closed=0,cancelled=0,cleared=0,roadStarts=0;
  const context={performance,AbortController,AbortSignal,OFF:['sea'],DTRACE:false,TILE_M:340,CONTEXT_FLOOR_M:{},gridAt:()=>()=>0,textureBudgetEnabled:()=>false,
    // The deck query starts alongside footprints. Road geometry must
    // wait until both succeed and must never run on the failed tile.
    structureChains:(...a)=>new Promise(resolve=>a[6].addEventListener('abort',()=>{cancelled++;resolve(null);})),
    roadTile:()=>{roadStarts++;return Promise.resolve(null);},
    farGround:()=>Promise.resolve({bitmap:{close:()=>closed++}}),ringTile:()=>new Promise(r=>setTimeout(()=>r(null),10))};
  vm.runInNewContext(transformSync('class W {'+worldMethod('tileTerrain')+worldMethod('load')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();Object.assign(w,{o:{data:{center:{lat:37,lon:127},vworld_key:'synthetic'},hq:true,seed:1,extent:{ring:600}},loading:0,disposed:false,kx:1,ky:1,season:{lawn:'',paddy:''},tileGrid:async()=>({grid:{},wide:null}),roadExtras:()=>({}),baseHeight:async()=>0,clear:()=>cleared++});
  const t={key:'test',tries:0,cx:0,cy:0,i:0,j:0,box:[0,0,340,340],inner:false};
  await w.load(t);await Promise.resolve();
  assert.equal(t.state,'failed');assert.equal(w.loading,0);assert.equal(cancelled,1);assert.equal(roadStarts,0);assert.equal(closed,1);assert.equal(cleared,1);assert.ok(t.retryAt>performance.now());
});
test('tile resource cleanup removes stale detail state and large arrays exactly once',()=>{
  let disposed=0;
  const context={Set};vm.runInNewContext(transformSync('class W {'+worldMethod('clear')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();Object.assign(w,{unplant(){},traffic:{removeTile(){}},o:{},root:{remove(){}},surveyRoofs:new Map([['test',{}]]),surveySigs:new Map([['test',{}]]),placeFootprints:{remove(){}}});
  const t={key:'test',zup:{},yup:{},materials:[],dispose:[()=>disposed++],survey:'ready',colour:'done',towers:new Float32Array(10000),spans:new Float32Array(10000),spanRings:[[[]]],planting:{},local:{},marks:[{}],fine:[{}],walkPaths:new Float32Array(10000)};
  w.clear(t);w.clear(t);assert.equal(w.surveyRoofs.size,0);assert.equal(w.surveySigs.size,0);assert.equal(disposed,1);assert.equal(t.survey,'none');assert.equal(t.towers,null);assert.equal(t.spans,undefined);assert.equal(t.fine,undefined);assert.equal(t.colour,undefined);
});

test('a failed relief sample is retried without duplicate or permanent requests',async()=>{
  let now=0,requests=0;
  const context={performance:{now:()=>now},vworldSampler:async()=>++requests===1?null:()=>42};
  vm.runInNewContext(transformSync('class W {'+worldMethod('baseHeight')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();w.o={data:{center:{lat:37,lon:127}}};
  const a=w.baseHeight();assert.equal(a,w.baseHeight());assert.equal(await a,null);
  now=1500;assert.equal(await w.baseHeight(),null);assert.equal(requests,1);
  now=3000;assert.equal(await w.baseHeight(),42);
  now=12000;assert.equal(await w.baseHeight(),42);assert.equal(requests,2);
});
test('a failed street retry preserves live buildings and releases each abandoned bitmap',async()=>{
  let closed=0,cleared=0,roads=0;
  const context={performance,AbortController,AbortSignal,OFF:['sea'],DTRACE:false,TILE_M:340,gridAt:()=>()=>0,
    textureBudgetEnabled:()=>false,structureChains:async()=>[],roadTile:async()=>{roads++;return null;},
    farGround:async()=>({bitmap:{close:()=>closed++}})};
  vm.runInNewContext(transformSync('class W {'+worldMethod('tileTerrain')+worldMethod('load')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();Object.assign(w,{o:{data:{center:{lat:37,lon:127}}},kx:1,ky:1,loading:0,season:{},
    roadExtras:()=>({}),baseHeight:async()=>0,clear:()=>cleared++});
  const live={},saved={grid:{},ring:{footprints:[]},wide:null};
  const t={key:'retry',cx:0,cy:0,box:[0,0,340,340],stop:new AbortController(),admitted:saved,zup:live,tries:1};
  for(let i=1;i<=3;i++){
    await w.load(t);await Promise.resolve();
    assert.equal(t.state,'failed');assert.equal(w.loading,0);assert.equal(roads,i);
    assert.equal(t.stop.signal.aborted,false);assert.equal(t.admitted,saved);
    assert.equal(t.zup,live);assert.equal(closed,i);assert.equal(cleared,0);
  }
});

test('cycling the lamp radius never accumulates callback owners, even before eviction',()=>{
  let made=0,retired=0;
  const context={droneLampsOn:()=>true,distToBox:x=>x,tileLamps:()=>{
    made++;
    return {userData:{},removeFromParent(){},children:[{dispose(){retired++}}]};
  }};
  vm.runInNewContext(transformSync('class W {'+worldMethod('lampTiles')+worldMethod('clear')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const tile={key:'a',state:'ready',zup:{},walkPaths:[1],materials:[],dispose:[],at:()=>0,grid:{},traffic:{},batch:{}};
  const w=new context.W();
  Object.assign(w,{tiles:new Map([['a',tile]]),o:{addWarm(){}},unplant(){},traffic:{removeTile(){}},root:{remove(){}},
    surveyRoofs:new Map(),surveySigs:new Map(),placeFootprints:{remove(){}}});
  for(let i=0;i<50;i++){
    w.lampTiles(10,0);w.lampTiles(1500,0);
    assert.equal(tile.dispose.length,0);assert.equal(retired,made);
  }
  w.lampTiles(10,0);w.clear(tile);w.clear(tile);
  assert.equal(made,51);assert.equal(retired,made);assert.equal(tile.lamps,undefined);
  assert.equal(tile.at,null);assert.equal(tile.grid,null);assert.equal(tile.traffic,undefined);assert.equal(tile.batch,undefined);
});

test('last scene cancels scheduled prewarming and retires unused workers',async()=>{
  const f=factory();
  const a=sceneWorkerFresh('roads',f.create,{id:1});
  f.workers[0].answer();releaseSpareWorkers();
  await a;await Promise.resolve();
  assert.equal(f.workers.length,1);
  const b=sceneWorkerFresh('roads',f.create,{id:2});
  f.workers[1].answer();await b;
  await Promise.resolve();await Promise.resolve();
  assert.ok(f.workers.length>2);
  releaseSpareWorkers();releaseSpareWorkers();
  assert.ok(f.workers.every(w=>w.closed));
  const aborted=new AbortController();aborted.abort();
  const count=f.workers.length;
  await sceneWorkerFresh('roads',f.create,{id:3},aborted.signal);
  assert.equal(f.workers.length,count);
});
test('forest worker cleanup rejects pending builds and cancels their deadlines',()=>{
  const text=readFileSync(new URL('../src/components/sceneTrees.ts',import.meta.url),'utf8');
  const ast=ts.createSourceFile('sceneTrees.ts',text,ts.ScriptTarget.Latest,true);
  const method=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='stopForestWorker');
  const cleared=[],rejected=[],fw={w:new FakeWorker(),jobs:new Map([1,2].map(id=>[id,{timer:id,reject:e=>rejected.push(e)}]))};
  const scope={forestWorker:fw,clearTimeout:id=>cleared.push(id)};
  vm.runInNewContext(transformSync(method.getText(ast),{loader:'ts'}).code,scope);
  const err=Error('closed');scope.stopForestWorker(fw,err);
  assert.equal(scope.forestWorker,null);assert.equal(fw.jobs.size,0);assert.ok(fw.w.closed);
  assert.deepEqual(cleared,[1,2]);assert.deepEqual(rejected,[err,err]);
});

test('failed roads keep the land bitmap live and retries do not duplicate it',async()=>{
  let requests=0,closed=0,roads=0;
  const context={performance,AbortController,AbortSignal,OFF:['sea'],DTRACE:false,TILE_M:340,gridAt:()=>()=>0,
    THREE:await import('three'),textureBudgetEnabled:()=>false,structureChains:async()=>[],
    roadTile:async()=>{roads++;return null;},
    farGround:async()=>{requests++;return {bitmap:{close:()=>closed++}};}};
  vm.runInNewContext(transformSync('class W {'+worldMethod('tileTerrain')+worldMethod('load')+worldMethod('clear')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();Object.assign(w,{o:{data:{center:{lat:37,lon:127}}},kx:1,ky:1,loading:0,season:{},
    roadExtras:()=>({}),baseHeight:async()=>0,unplant(){},traffic:{removeTile(){}},root:{remove(){}},
    surveyRoofs:new Map(),surveySigs:new Map(),placeFootprints:{remove(){}}});
  const t={key:'retry',cx:0,cy:0,box:[0,0,340,340],stop:new AbortController(),tries:0,
    admitted:{grid:{},ring:{footprints:[]},wide:null},zup:{},underlay:new context.THREE.Mesh(),materials:[],dispose:[]};
  for(let i=1;i<=3;i++){
    await w.load(t);assert.equal(t.state,'failed');assert.equal(roads,i);assert.equal(requests,1);
    assert.ok(t.underlay.material.map);assert.equal(t.underlay.material,t.materials[0]);
    assert.equal(t.materials.length,1);assert.equal(closed,0);
  }
  w.clear(t);w.clear(t);assert.equal(closed,1);assert.equal(t.admitted,undefined);
});

test('evicting a tile cancels its regional water wait immediately',async()=>{
  let timers=0,requests=0;
  const context={location:{},TILE_M:340,setTimeout:()=>++timers,clearTimeout:()=>timers--,fetch:()=>requests++};
  vm.runInNewContext(transformSync('class W {'+worldMethod('seaAnswer')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();Object.assign(w,{o:{data:{center:{}}},regionBusy:true,regionWait:new Set()});
  const t={stop:new AbortController()},job=w.seaAnswer(t);
  assert.equal(w.regionWait.size,1);assert.equal(timers,1);
  t.stop.abort();assert.equal(await job,null);
  assert.equal(w.regionWait.size,0);assert.equal(timers,0);assert.equal(requests,0);
});

test('land workers receive the registry after starting, never after abort or timeout',async()=>{
  for(const kind of ['complete','abort','timeout','rejected']){
    const w=new FakeWorker(),stop=new AbortController();
    let send,reject;
    const registry=new Promise((resolve,fail)=>{send=resolve;reject=fail;});
    const job=sceneWorkerOnce(()=>w,{land:true},stop.signal,kind==='timeout'?8:1000,registry);
    assert.equal(w.jobs.length,1);
    if(kind==='abort')stop.abort();
    if(kind==='timeout')assert.equal(await job,null);
    if(kind==='rejected')reject(new Error('registry failed'));
    else send([[1,2]]);
    await Promise.resolve();
    assert.equal(w.jobs.length,kind==='complete'?2:1);
    if(kind==='complete')w.onmessage({data:1});
    assert.equal(await job,kind==='complete'?1:null);
    assert.ok(w.closed);
  }
});

test('a streamed route bounds warm requests and retains only recently requested tile keys',async()=>{
  const requests=[];
  const context={AbortController,AbortSignal,droneTilePriority:b=>b[0],fetch:(u,{signal})=>new Promise((resolve,reject)=>{
    requests.push({u,resolve});signal.addEventListener('abort',()=>reject(new Error('done')),{once:true});
  })};
  vm.runInNewContext(transformSync('class W {'+worldMethod('pumpWarm')+'};globalThis.W=W;',{loader:'ts'}).code,context);
  const w=new context.W();
  Object.assign(w,{warmStop:new AbortController(),warmBusy:0,warmed:new Set(Array.from({length:480},(_,i)=>String(i))),
    tiles:new Map(),warmQueue:[]});
  for(let i=4;i>=0;i--){
    w.warmQueue.push({k:'t'+i,priority:0,urls:[i,i]});
    if(i>0)w.tiles.set('t'+i,{box:[i,0,0,0]});
  }
  w.pumpWarm(0,0);assert.deepEqual(requests.map(r=>r.u),[1,1,2,2]);
  assert.equal(w.warmed.size,480);assert.equal(w.warmed.has('t0'),false);
  requests[0].resolve({ok:true});await new Promise(r=>setImmediate(r));
  w.pumpWarm(0,0);assert.equal(w.warmBusy,3);
  w.warmStop.abort();await new Promise(r=>setImmediate(r));
  assert.equal(w.warmBusy,0);assert.equal(w.warmed.has('t1'),false);
});
