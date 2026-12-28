import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { transformSync,buildSync } from 'esbuild';
import * as THREE from 'three';

const source = readFileSync(new URL('../src/components/ringBuildings.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('ringBuildings.ts', source, ts.ScriptTarget.Latest, true);
const worker = parsed.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'ringWorkerMain');
const appearanceSource=readFileSync(new URL('../src/components/buildingAppearance.ts',import.meta.url),'utf8');
const ap=ts.createSourceFile('appearance.ts',appearanceSource,ts.ScriptTarget.Latest,true);
const profile=ap.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='buildingAppearanceProfile').getText(ap).replace(/^export /,'');
const entry=ap.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='entryWord').getText(ap).replace(/^export /,'');
const kindSource=readFileSync(new URL('../src/components/dronePlaceLabels.ts',import.meta.url),'utf8');
const kp=ts.createSourceFile('kind.ts',kindSource,ts.ScriptTarget.Latest,true);
const kind=kp.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='namedBuildingKind').getText(kp).replace(/^export /,'');
// Exercise the same string serialization after production name minification.
const page=readFileSync(new URL('../src/components/sceneFeaturePage.ts',import.meta.url),'utf8').replace(/export function /,'function ');
const serialized={};
vm.runInNewContext(transformSync(page+entry+'\n'+profile+'\n'+kind+'\n'+worker.getText(parsed)+";globalThis.workerCode='('+ringWorkerMain.toString()+')('+buildingAppearanceProfile.toString()+','+namedBuildingKind.toString()+','+entryWord.toString()+','+sceneFeaturePage.toString()+')';",{loader:'ts',minify:true}).code,serialized);
const workerCode=serialized.workerCode;
function renderTile(seed, x, y, floors=3, bare=false) {
  let result;
  const lat = 37.57, lon = 126.98, kx = Math.cos(lat * Math.PI / 180) * 111320;
  const ring = [[x+25,y+25],[x+60,y+25],[x+60,y+60],[x+25,y+60],[x+25,y+25]].map(([px,py]) => [lon+px/kx,lat+py/110540]);
  const self = { postMessage: value => result = value };
  const context = { self, performance, importScripts: () => self.ringCb({response:{status:'OK',result:{featureCollection:{features:[{geometry:{type:'Polygon',coordinates:[ring]},properties:{height:4*floors,grnd_flr:floors,usability:'01000',strct_cd:'21'}}]}}}}) };
  vm.runInNewContext(workerCode, context);
  self.onmessage({ data: { urls:['fixture'],lat,lon,inner:0,outer:Infinity,near:new Float32Array(),seed,roads:new Float32Array(),grid:null,bare,
    floorM:{apt:2.9,villa:2.9,shop:3.3,office:3.5},box:[x,y,x+340,y+340],heightCell:2 } });
  return result;
}
test('west and south drone tiles generate finite buildings for negative and boundary seeds', () => {
  for (const [x,y] of [[0,0],[-340,0],[0,-340],[-340,-340]]) {
    for (const seed of [23,23+x/340*7919+y/340*104729,-2147483647,0,2147483647]) {
      const result = renderTile(seed,x,y);
      assert.equal(result.buildings,1);
      assert.ok(Object.values(result.styles).every(g => g.position.every(Number.isFinite) && g.color.every(v => Number.isFinite(v) && v>=0 && v<=1)));
    }
  }
});
test('an outline-only house includes its threshold, canopy and lamp in the wall batch',()=>{
 const {styles}=renderTile(23,0,0);
 const g=Object.values(styles).find(g=>g.facade.some((f,i)=>i%4===0&&f<0));
 assert.ok(g);
 const tops=new Set();
 for(const i of g.index)if(g.facade[4*i]===70&&g.normal[3*i+2]>.99){
   tops.add(Math.round(1000*g.position[3*i+2]));
 }
 const heights=[...tops].sort((a,b)=>a-b);
 assert.equal(heights.length,2);
 assert.equal(heights[1]-heights[0],134);
 for(const code of [69,70,71]){
   const vertices=Array.from(g.index).filter(i=>g.facade[i*4]===code);
   assert.ok(vertices.length>=6);
   assert.ok(vertices.every(i=>Number.isFinite(g.position[i*3+2])));
 }
});
test('three upstream failures never mark a missing drone tile as rendered',async()=>{
  const source=readFileSync(new URL('../src/components/droneWorld.ts',import.meta.url),'utf8');
  const ast=ts.createSourceFile('droneWorld.ts',source,ts.ScriptTarget.Latest,true);
  const cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='DroneWorld');
  const method=cls.members.find(n=>ts.isMethodDeclaration(n)&&n.name.getText(ast)==='load');
  const code=transformSync('class Harness{'+method.getText(ast)+'};module.exports=Harness;',{loader:'ts',format:'cjs'}).code;
  const module={exports:{}};vm.runInNewContext(code,{module,performance,AbortController,AbortSignal,console,DTRACE:false});
  const h=new module.exports();Object.assign(h,{o:{data:{},hq:true},loading:0,disposed:false,tileGrid:async()=>null,clear:()=>{}});
  const tile={state:'queued',tries:0,readyAt:0};
  for(let n=0;n<4;n++){await h.load(tile);assert.equal(tile.state,'failed');assert.ok(tile.retryAt>performance.now());assert.equal(tile.readyAt,0);assert.equal(h.loading,0)}
});

test('adjacent sea tiles share the regional water level, depth and wave direction',()=>{
  const source=readFileSync(new URL('../src/components/droneWorld.ts',import.meta.url),'utf8');
  const ast=ts.createSourceFile('droneWorld.ts',source,ts.ScriptTarget.Latest,true);
  const cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='DroneWorld');
  const method=cls.members.find(n=>ts.isMethodDeclaration(n)&&n.name.getText(ast)==='alignSea');
  const code=transformSync('class Harness{'+method.getText(ast)+'};module.exports=Harness;',{loader:'ts',format:'cjs'}).code;
  const module={exports:{}};vm.runInNewContext(code,{module,Math});
  const h=new module.exports();h.base=12;h.region={field:{shore:(x,y)=>Math.hypot(x+600,y-300)}};
  const mesh=x=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([x,7,-170],3));g.setAttribute('aShore',new THREE.Float32BufferAttribute([999999],1));g.setAttribute('aFlow',new THREE.Float32BufferAttribute([1,0],2));return new THREE.Mesh(g)};
  const a=mesh(170),b=mesh(-170);h.alignSea(a,0,0);h.alignSea(b,340,0);
  assert.ok(Math.abs(a.geometry.attributes.position.getY(0)+11.88)<0.00001);
  assert.equal(a.geometry.attributes.position.getY(0),b.geometry.attributes.position.getY(0));
  assert.equal(a.geometry.attributes.aShore.getX(0),b.geometry.attributes.aShore.getX(0));
  assert.deepEqual([...a.geometry.attributes.aFlow.array],[...b.geometry.attributes.aFlow.array]);
  for(const m of [a,b])m.geometry.dispose();
});

test('an unavailable facade uses its embedded survey photograph; cancellation skips fallback',async()=>{
  const source=readFileSync(new URL('../src/components/vworld3d.ts',import.meta.url),'utf8');
  const ast=ts.createSourceFile('vworld3d.ts',source,ts.ScriptTarget.Latest,true);
  const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='photoTexture');
  const code=transformSync(fn.getText(ast)+';module.exports=photoTexture;',{loader:'ts',format:'cjs'}).code;
  let decoded=0;const module={exports:{}};
  vm.runInNewContext(code,{module,THREE,Blob,createImageBitmap:async blob=>{decoded++;assert.equal(blob.size,4);return {width:64,height:32,close(){}}}});
  const thumb=new Uint8Array([255,216,255,217]).buffer;
  const texture=await module.exports(async()=>{throw Error('upstream XML error')},thumb,2048);
  assert.ok(texture.isTexture);assert.equal(texture.userData.embeddedThumbnail,true);assert.equal(texture.image.width,64);
  const good=await module.exports(async()=>thumb,thumb,2048);assert.equal(good.userData.embeddedThumbnail,undefined);
  assert.equal(await module.exports(async()=>{throw Error('cancelled')},thumb,2048,{aborted:true}),null);
  assert.equal(decoded,2);texture.dispose();good.dispose();
});

function landmarks(loader=async()=>[]) {
  const bridge=buildSync({entryPoints:[new URL('../src/components/bridgeDeck.ts',import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')],bundle:true,write:false,platform:'node',format:'cjs',external:['three']}).outputFiles[0].text;
  const bridgeModule={exports:{}};vm.runInNewContext(bridge,{module:bridgeModule,exports:bridgeModule.exports,require:name=>name==='three'?THREE:{}});
  const code = transformSync(readFileSync(new URL('../src/components/sceneLandmarks.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}).code;
  const module = {exports:{}};
  vm.runInNewContext(code,{module,exports:module.exports,require:name=>name==='three'?THREE:name==='./bridgeDeck'?bridgeModule.exports:{photoBuildings:loader},performance,AbortController,URLSearchParams,location:{search:''},console});
  return module.exports;
}
test('Gwangan double deck stays finite, reaches both approaches, and has cables, railings and markings',()=>{
  const {gwanganDeck,buildGwanganBridge,GWANGAN_CENTRE}=landmarks();
  const project=(lon,lat)=>[(lon-GWANGAN_CENTRE.lon)*111320*Math.cos(GWANGAN_CENTRE.lat*Math.PI/180),(lat-GWANGAN_CENTRE.lat)*110540];
  const d=gwanganDeck(project,-18,()=>-18);
  assert.ok(d.total>3500 && d.total<5000);
  assert.equal(d.upper((d.s0+d.s1)/2),26);
  assert.ok(Math.abs(d.upper(0)-(-18))<.12,'approach must meet surveyed ground within 12cm');
  assert.ok(Math.abs(d.upper(d.total)-(-18))<.12,'far approach must meet surveyed ground within 12cm');
  const bridge=buildGwanganBridge(project,-18,true,()=>-18);
  assert.equal(bridge.group.children.length,5);
  for(const mesh of bridge.group.children){assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));assert.ok(mesh.geometry.index.count>0)}
  assert.ok(bridge.group.children.some(m=>m.name.includes('both decks')));
  bridge.dispose();
});
test('an empty landmark survey backs off rather than retrying every animation frame',async()=>{
  let requests=0;
  const {Landmarks,LANDMARK_SITES}=landmarks(async()=>{requests++;return []});
  const s=LANDMARK_SITES.find(s=>s.id==='sajik-baseball');
  const l=new Landmarks({key:'fixture',lat0:s.lat,lon0:s.lon,hq:false,groundAt:()=>0,seaLevel:()=>null,addWarm:(p,o)=>p.add(o)});
  l.update(0,0);await new Promise(resolve=>setImmediate(resolve));
  for(let i=0;i<100;i++)l.update(0,0);
  assert.equal(requests,1);assert.equal(l.placedSites().length,0);l.dispose();
});
test('a late terrain tile aligns the model; only surveyed footprints replace registered boxes',async()=>{
  let ground=0,closed=0;
  const model={key:'fixture',geometry:new THREE.BoxGeometry(20,20,10),texture:new THREE.Texture({close:()=>closed++}),cx:0,cy:0,ground:0,hull:[[-10,-10],[10,-10],[10,10],[-10,10]],src:{img:'fixture'}};
  const {Landmarks,LANDMARK_SITES}=landmarks(async(_key,_lat,_lon,_radius,opts)=>{opts.onBuilding(model);return [model]});
  const s=LANDMARK_SITES.find(s=>s.id==='sajik-baseball');
  const l=new Landmarks({key:'fixture',lat0:s.lat,lon0:s.lon,hq:false,groundAt:()=>ground,seaLevel:()=>null,addWarm:(p,o)=>p.add(o)});
  l.update(0,0);await new Promise(resolve=>setImmediate(resolve));
  assert.ok(l.hasModelAt(s,0,0));assert.equal(l.hasModelAt(s,100,100),false);
  ground=12;l.alignedAt=-1000;l.update(0,0);
  assert.equal(l.root.children[0].children[0].position.y,11.85);
  l.dispose();assert.equal(closed,1);
});

test('roof cabinets use local metre coordinates on their own opaque faces',()=>{
 const seen=new Set();
 for(const seed of [1,17,43,502,601,875]){
  const {styles}=renderTile(seed,0,0,6);
  for(const g of Object.values(styles)){
   for(let i=0;i<g.position.length/3;i++){
    const code=g.facade[4*i];
    if(code!==72&&code!==73)continue;
    const width=g.facade[4*i+2],h=g.facade[4*i+3],top=g.normal[i*3+2]>.99;
    const [w,d,height]=code===72?[1.3,.9,1.05]:[3.2,2.4,2.1];
    const near=(a,b)=>Math.abs(a-b)<1e-4;
    assert.ok(near(width,w)||(!top&&near(width,d)));
    assert.ok(near(h,top?d:height));
    assert.ok(near(Math.abs(g.uv[i*2]),width*.5));
    const y=g.uv[i*2+1];
    assert.ok(top?near(Math.abs(y),d*.5):near(y,-.05)||near(y,height));
    seen.add(code+(top?'-lid':'-side'));
   }
  }
 }
 assert.deepEqual(seen,new Set(['72-lid','72-side','73-lid','73-side']));
 for(const g of Object.values(renderTile(1,0,0,6,true).styles)){
  assert.ok(!g.facade.some((v,i)=>i%4===0&&(v===72||v===73)));
 }
});

test('palace area and Jamsil cap parallel image loading and abort it on departure',()=>{
 for(const id of ['gyeongbokgung','olympic-stadium','jamsil-baseball']){
  const inflight=[];
  const {Landmarks,LANDMARK_SITES}=landmarks(async(k,x,y,r,o)=>{inflight.push(o);return new Promise(resolve=>o.signal.addEventListener('abort',()=>resolve([])))});
  const s=LANDMARK_SITES.find(l=>l.id===id);
  const l=new Landmarks({key:'fixture',lat0:s.lat,lon0:s.lon,hq:true,groundAt:()=>0,seaLevel:()=>null,addWarm:(p,o)=>p.add(o)});
  for(let i=0;i<12;i++)l.update(0,0);
  assert.ok(inflight.length>0&&inflight.length<=2);
  assert.ok(inflight.reduce((n,o)=>n+o.workers,0)<=6);
  l.update(12000,12000);
  assert.ok(inflight.every(o=>o.signal.aborted));
  l.dispose();assert.equal(l.root.children.length,0);
 }
});
test('atlas cropping keeps both gutters and exact source texel pitch and closes the bitmap',async()=>{
 let staging,closed=0;
 class Canvas{constructor(w,h){staging=this;this.width=w;this.height=h}getContext(){return {drawImage(){},fillRect(){}}}}
 const module={exports:{}};
 const code=transformSync(readFileSync(new URL('../src/components/landmarkAtlas.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}).code;
 vm.runInNewContext(code,{module,exports:module.exports,require:()=>THREE,OffscreenCanvas:Canvas,
  createImageBitmap:async c=>({width:c.width,height:c.height,close(){closed++}})});
 const geo=new THREE.PlaneGeometry(4,4);
 const models=[0,1].map(()=>({bitmap:{width:64,height:32},geometry:geo,matrix:new THREE.Matrix4(),ground:0}));
 const a=await module.exports.buildAtlas(models,4096,'fixture');
 const img=a.texture.image;
 assert.equal(img.width,144);assert.equal(img.height,40);assert.equal(staging.width,1);
 const uv=a.mesh.geometry.attributes.uv;
 assert.ok(Math.abs(Math.abs(uv.getX(0)-uv.getX(1))*img.width-63)<1e-5);
 assert.ok(Math.abs(Math.abs(uv.getY(0)-uv.getY(2))*img.height-31)<1e-5);
 a.dispose();geo.dispose();assert.equal(closed,1);
});
test('near and far landmark owners both retire their original bitmap after atlas handoff',()=>{
 const {Landmarks}=landmarks(async()=>[]);
 const l=new Landmarks({key:'fixture',lat0:37,lon0:127,hq:true,groundAt:()=>0,seaLevel:()=>null,drawReady:()=>true,addWarm:(p,o)=>p.add(o)});
 const group=new THREE.Group(),atlas={mesh:new THREE.Mesh(),material:new THREE.MeshStandardMaterial(),fold(){},dispose(){}};
 group.add(atlas.mesh);let closed=0;
 const shown=[0,1].map(level=>{
  const texture=new THREE.Texture({close:()=>closed++}),mat=new THREE.MeshStandardMaterial({map:texture});
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(),level?new THREE.MeshStandardMaterial():mat);group.add(mesh);
  return {m:{texture},part:level,level,mats:[mat,level?mesh.material:null,null],mesh};
 });
 const entry={atlas,group,shown,materials:[atlas.material,...shown.map(r=>r.mats[0])],stop:new AbortController(),dispose(){}};
 l.loaded.set('fixture',entry);l.settleAtlases();l.settleAtlases();
 assert.equal(closed,2);assert.equal(entry.materials.length,1);
 assert.ok(shown.every(r=>!r.m.texture&&!r.mats[0]));
 assert.equal(shown[0].mesh.parent,null);assert.equal(shown[1].mesh.parent,group);
 l.dispose();
});
