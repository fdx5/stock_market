import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';

const src=readFileSync(new URL('../src/components/complexScene.ts',import.meta.url),'utf8');
const code=src.slice(src.indexOf('const DEG = Math.PI / 180;'),src.indexOf('/** The WebGL sky'));
const mod={exports:{}};
vm.runInNewContext(transformSync(code,{loader:'ts',format:'cjs'}).code,{module:mod,THREE});
const {sunAt,atmosphereLook,dirFrom}=mod.exports;

// Independent PyEphem observer, pressure=0, observer elevation 0 m.
// KST civil date and hour, latitude, longitude, geometric altitude,
// azimuth east from south. No network or runtime ephemeris dependency.
const observations=[
  ['2026-12-28',7.5,37.50067,127.03647,-3.537989,63.128975],
  ['2026-12-28',8,37.50067,127.03647,1.65808,58.608796],
  ['2026-12-28',12,37.50067,127.03647,28.713309,8.693501],
  ['2026-12-28',16.75,37.50067,127.03647,5.225971,-55.224584],
  ['2026-12-28',17.5,37.50067,127.03647,-2.397181,-62.200721],
  ['2026-12-28',21,37.50067,127.03647,-42.501617,-91.595615],
  ['2026-06-21',12,35.167,129.066,77.030518,26.96382],
  ['2024-02-29',9,37.726,127.035,20.695678,61.49921],
  ['2027-03-21',17,33.49,126.52,20.990351,-75.545872]
];
test('solar directions agree with geometric reference positions across seasons and cities',()=>{
 for(const [date,h,lat,lon,el,az] of observations){
  const s=sunAt(h,new Date(date+'T00:00:00'),lat,lon);
  const angle=dirFrom(el,az).angleTo(dirFrom(s.elev,s.az))*180/Math.PI;
  assert.ok(angle<.03,date+' '+h+' '+angle);
  assert.ok(s.radius>.00453&&s.radius<.00475);
 }
});
test('the shadow elevation floor and moon never displace the solar disc',()=>{
 for(const [rain,snow] of [[0,0],[.54,0],[1,0],[0,.45],[0,1]]){
  const date=new Date(2026,11,28);
  const morning=atmosphereLook(8,rain,snow,date,37.50067,127.03647);
  assert.ok(Math.abs(morning.sunElev-1.65808)<.03);
  assert.ok(Math.abs(morning.sunRadius*180/Math.PI-.271058)<.0002);
  assert.equal(morning.keyElev,5);
  const evening=atmosphereLook(17.5,rain,snow,date,37.50067,127.03647);
  assert.ok(evening.sunElev<0&&evening.keyElev>0);
 }
});
test('leap day and year rollover positions are continuous at KST midnight',()=>{
 for(const date of [new Date(2024,1,29),new Date(2026,11,31)]){
  const next=new Date(date);next.setDate(next.getDate()+1);
  const a=sunAt(24,date),b=sunAt(0,next);
  assert.equal(a.az,b.az);assert.equal(a.elev,b.elev);assert.equal(a.radius,b.radius);
 }
});
