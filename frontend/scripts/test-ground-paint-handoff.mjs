import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';

const code=transformSync(readFileSync(new URL('../src/components/groundClient.ts',import.meta.url),'utf8')
  .replace(/^import .*$/gm,''),{loader:'ts',format:'cjs'}).code;
function groundApi(job) {
  const module={exports:{}};
  vm.runInNewContext(code,{module,exports:module.exports,sceneWork:async()=>job,
    groundTexture:img=>new THREE.Texture(img),textureBudgetEnabled:()=>true,primeWaterCovered(){}});
  return module.exports;
}
function image() {
  return {width:2048,height:2048,closed:0,close(){this.width=this.height=0;this.closed++;}};
}
function make() {
  const job={color:image(),rough:image(),glow:image(),planting:{},lamps:[]};
  const {groundPlan}=groundApi(job);
  return {job,paint:keep=>groundPlan({site:[],buildings:[],context:[]},450,2048,123,async()=>keep)};
}

test('repaint keeps worker colour, roughness and night maps alive until the renderer reads them',async()=>{
  const {adoptGroundPaint}=groundApi(),first=make(),second=make();
  const plan=await first.paint(true),next=await second.paint(true);
  for(const name of ['color','rough','glow']) {
    const old=plan[name],version=old.version;
    old.userData.released=true;
    next[name].flipY=false;
    adoptGroundPaint(old,next[name]);
    assert.equal(old.version,version+1);
    assert.equal(old.image,second.job[name]);
    assert.equal(old.flipY,false);
    assert.equal(old.userData.released,false);
    assert.equal(first.job[name].closed,1);
    assert.equal(old.image.width,2048);
    next[name].dispose();
    assert.equal(old.image.closed,0);
    // Direct release after upload, or eviction before upload.
    if(name==='rough')old.image.close();
    old.dispose();
    assert.equal(second.job[name].closed,1);
  }
});
test('cancelled worker paint releases the complete triplet',async()=>{
  const {job,paint}=make();
  assert.equal(await paint(false),null);
  for(const key of ['color','rough','glow'])assert.equal(job[key].closed,1);
});

test('open countryside has a centred cadastral query even without a host building',()=>{
  const src=readFileSync(new URL('../src/components/vworldBuildings.ts',import.meta.url),'utf8');
  const snippet=src.slice(src.indexOf('export function parcelBox'),src.indexOf('// Single-flight cadastral data'));
  const module={exports:{}};
  vm.runInNewContext(transformSync(snippet,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,CONTEXT_M:288});
  const data={site:[],buildings:[],center:{lat:35.82,lon:126.88}};
  const bounds=module.exports.parcelBox;
  assert.deepEqual(Array.from(bounds(data)),[-318,-318,318,318]);
  assert.equal(bounds({...data,center:null}),null);
  assert.deepEqual(Array.from(bounds({...data,site:[[[1,2],[4,5],[4,2]]]})),[-317,-316,322,323]);
});
