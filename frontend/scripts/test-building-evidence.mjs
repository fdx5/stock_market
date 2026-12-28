import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
const source=name=>readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8');
const load=(s,extra={})=>{const scope={module:{exports:{}},exports:{},...extra};vm.runInNewContext(transformSync(s.replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,scope);return scope.module.exports;};
const {buildingAppearanceProfile,entryWord}=load(source('buildingAppearance.ts'));
const pageSource=source('sceneFeaturePage.ts');
const {namedBuildingKind}=load(source('dronePlaceLabels.ts'));
const {hasAboveGroundEvidence}=load(source('buildingEvidence.ts'));
const {physicalBuildingFootprints}=load(source('vworldBuildings.ts'),{hasAboveGroundEvidence});
const fixtures=[
 {grnd_flr:'0',ugrnd_flr:'0',height:'0',usability:'',bld_nm:''},
 {grnd_flr:' 0.0 ',ugrnd_flr:'2',height:'0'},
 {grnd_flr:'0',height:'9'},
 {grnd_flr:'2',height:'0'},
 {height:'0'},
 {grnd_flr:'1',height:'0',archarea:'0',totalarea:'0',platarea:'0',dong_nm:'2004-1306',usability:'',bld_nm:''},
];
const features=fixtures.map((properties,i)=>({properties,geometry:{type:'Polygon',coordinates:[[[i*20,0],[i*20+5,0],[i*20+5,5],[i*20,5],[i*20,0]]]}}));
test('zero storeys and zero-area permit placeholders never invent buildings',()=>{assert.deepEqual(fixtures.map(hasAboveGroundEvidence),[false,false,true,true,true,false]);for(const grnd_flr of ['',null,undefined])assert.equal(hasAboveGroundEvidence({grnd_flr,height:0}),true);
 const placeholder=fixtures.at(-1);for(const patch of [{height:'3'},{archarea:'12'},{totalarea:'12'},{platarea:null},{bld_nm:'garage'},{usability:'01000'},{grnd_flr:'2'}])assert.equal(hasAboveGroundEvidence({...placeholder,...patch}),true);
});
test('road protection includes only footprints allowed to become above-ground buildings',()=>{const rings=physicalBuildingFootprints(features,p=>p);assert.equal(rings.length,3);assert.ok(rings.every(r=>r[0][0]>=40));});
test('actual ring worker applies the same zero-storey rule before any height fallback',()=>{
 let result;const self={postMessage(r){result=r;}};
 const kx=111320,ky=110540;
 const fs=features.map(f=>({...f,geometry:{...f.geometry,coordinates:f.geometry.coordinates.map(r=>r.map(([x,y])=>[(x+100)/kx,y/ky]))}}));
 const {ringWorkerMain,sceneFeaturePage}=load(pageSource+source('ringBuildings.ts')+'\nexport {ringWorkerMain};',{buildingAppearanceProfile,self,performance:{now:()=>0},importScripts(){self.ringCb({response:{status:'OK',result:{featureCollection:{features:fs}}}});},postMessage(r){result=r;}});
 ringWorkerMain(buildingAppearanceProfile,namedBuildingKind,entryWord,sceneFeaturePage);self.onmessage({data:{lat:0,lon:0,urls:['fixture'],near:new Float32Array(),roads:new Float32Array(),grid:null,seed:1,inner:0,outer:600,floorM:{}}});
 assert.equal(result.buildings,3);assert.equal(result.footprints.length,3);assert.ok(result.footprints.every(r=>r[0][0]>=139.99));
});

test('oblique worker elevations keep true width, finish evidence and narrower returns',()=>{
 for(const theta of [0,.52,1.105]){
  let result;const self={postMessage(r){result=r;}};
  const points=[[0,0],[36,0],[36,11],[0,11],[0,0]].map(([x,y])=>[(100+x*Math.cos(theta)-y*Math.sin(theta))/111320,(y*Math.cos(theta)+x*Math.sin(theta))/110540]);
  const fs=[{properties:{height:22,grnd_flr:6,usability:'14000',strct_nm:'철골조','building:material':'stone','building:colour':'#737679'},geometry:{type:'Polygon',coordinates:[points]}}];
  const {ringWorkerMain,sceneFeaturePage}=load(pageSource+source('ringBuildings.ts')+'\nexport {ringWorkerMain};',{buildingAppearanceProfile,self,performance:{now:()=>0},importScripts(){self.ringCb({response:{status:'OK',result:{featureCollection:{features:fs}}}});},postMessage(r){result=r;}});
  ringWorkerMain(buildingAppearanceProfile,namedBuildingKind,entryWord,sceneFeaturePage);
  self.onmessage({data:{lat:0,lon:0,urls:['fixture'],near:new Float32Array(),roads:new Float32Array(),grid:null,seed:1,inner:0,outer:600,floorM:{}}});
  const p=result.appearances[0];
  assert.equal(p.finish,2);
  assert.ok(p.wallKnown&&p.plan[2]>3.2);
  const {uv,facade}=result.styles.office;
  for(let k=0;k<16;k+=4){
    const width=Math.abs(uv[2*k]-uv[2*k+2])*facade[4*k+2];
    assert.ok(Math.min(Math.abs(width-36),Math.abs(width-11))<.06);
    assert.equal(Math.floor(facade[4*k+1]/8),width>20?3:2);
  }
 }
});

test('each worker retries a broken page in place, never committing a failed layer as vacant land',()=>{
 for(const callback of ['farCb','riverCb','ringCb']){
  const self={}, attempts=[];
  const {sceneFeaturePage}=load(pageSource,{self,importScripts(url){
   attempts.push(url);
   if(url==='timeout')throw Error('unavailable');
   if(url==='missing')return;
   const response=url==='empty'?{status:'NOT_FOUND'}:url==='invalid'?{status:'OK'}:
    url==='error'||attempts.length===1?{status:'ERROR'}:{status:'OK',result:{featureCollection:{features:[17]}}};
   self[callback]({response});
  }});
  assert.deepEqual([...sceneFeaturePage('page2',callback)],[17]);
  assert.deepEqual(attempts,['page2','page2']);
  assert.equal(sceneFeaturePage('empty',callback).length,0);
  for(const reason of ['timeout','error','missing','invalid']){
   assert.equal(sceneFeaturePage(reason,callback),null);
   assert.equal(attempts.filter(url=>url===reason).length,2);
  }
 }
});
