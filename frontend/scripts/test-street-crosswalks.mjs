import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
const code=transformSync(readFileSync(new URL('../src/components/streetCrosswalks.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}).code;
function load(ctx={}){
  const module={exports:{}};
  vm.runInNewContext(code,{module,exports:module.exports,AbortSignal,performance,...ctx});
  return module.exports;
}
const row={at:[0,1],width:5,length:10,lanes:3,signals:true};
const h={line:[[-30,0],[30,0]],width:10,lanes:3};
const v={...h,line:[[0,-30],[0,30]]};

test('register matches a unique ground segment, rejects ambiguous and grade-separated roads',()=>{
  const {crossingMatcher}=load();
  const make=(...rs)=>crossingMatcher(rs,()=>true);
  const hit=make(h)(row);
  assert.equal(hit.cx,0);assert.equal(hit.cy,0);assert.equal(hit.road,h);
  assert.equal(make(h,v)(row),null);
  assert.equal(make(v,h)(row),null);
  assert.equal(make({...h,kind:[0,1]})(row),null);
  assert.equal(make({...h,kind:[2,2]})(row),null);
  assert.equal(crossingMatcher([h],()=>false)(row),null);
  assert.equal(make(h)({...row,lanes:7}),null);
  assert.equal(make(h)({...row,length:21}),null);
  assert.equal(make(h)({...row,width:0}),null);
  assert.equal(make(h)({...row,at:[12,6]}),null);
});
test('shared radius query reprojects points into the local frame with a unique tile owner',async()=>{
  let calls=0;
  const {warmCrosswalks,localCrosswalks}=load({fetch:async()=>{calls++;return {ok:true,json:async()=>({status:'available',items:[row,{},null]})}}});
  const cell=warmCrosswalks(37,127);
  assert.equal(cell,warmCrosswalks(37.002,126.996));
  assert.equal(calls,1);
  await cell.done;
  assert.equal(localCrosswalks(cell,37,127,[-100,-100,0,100]).length,0);
  assert.equal(localCrosswalks(cell,37,127,[0,-100,100,100]).length,1);
  const [pt]=localCrosswalks(cell,37.001,127.001,[-200,-200,0,0]);
  assert.ok(Math.abs(pt.at[1]+109.54)<.01);
  assert.ok(Math.abs(pt.at[0]+111.32*Math.cos(37.001*Math.PI/180))<.001);
});
test('an unavailable register keeps existing marks and retries after cooldown',async()=>{
  let t=0,calls=0;
  const {warmCrosswalks}=load({performance:{now:()=>t},fetch:async()=>{
    calls++;
    if(calls===1) throw Error('offline');
    return {ok:true,json:async()=>({status:'available',items:[row]})};
  }});
  const cell=warmCrosswalks(37,127);await cell.done;
  assert.equal(cell.rows.length,0);
  t=1000;assert.equal(cell,warmCrosswalks(37,127));assert.equal(calls,1);
  t=31000;const again=warmCrosswalks(37,127);await again.done;
  assert.equal(again.rows.length,1);
});
