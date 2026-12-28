import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import * as THREE from 'three';
const load=name=>{const scope={module:{exports:{}},exports:{},THREE};vm.runInNewContext(transformSync(readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8').replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,scope);return scope.module.exports;};
const {constrainRoadCorridors}=load('roadCorridors.ts'),{excludeSurface}=load('surfaceExclusion.ts');
const rectangle=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
test('a clear surveyed road keeps its centreline, width and lane count',()=>{
 const road={line:[[-50,0],[50,0]],width:26.7,lanes:4};assert.equal(constrainRoadCorridors([road],[rectangle(-5,20,5,30)])[0],road);
});
test('a long diagonal queries original footprints without expanding a huge empty grid',()=>{
 const road={line:[[-100000,-100000],[100000,100000]],width:6,lanes:2};
 assert.equal(constrainRoadCorridors([road],[rectangle(20,100,40,120)])[0],road);
});
test('an oversized footprint still blocks exactly the obstructed surveyed road portions',()=>{
 const road={line:[[-40,0],[40,0]],width:10.1,lanes:1};
 const out=constrainRoadCorridors([road],[rectangle(-5,-100000,5,100000)]);
 assert.equal(out.length,2);assert.ok(out[0].line.every(p=>p[0]<-7.4));assert.ok(out[1].line.every(p=>p[0]>7.4));
});
test('registered excessive width is constrained by measured buildings without moving either',()=>{
 const road={line:[[-50,0],[50,0]],width:26.7,lanes:4},ring=rectangle(-20,7.16,20,20),before=JSON.stringify(ring);
 const [fixed]=constrainRoadCorridors([road],[ring]);assert.equal(fixed.line,road.line);assert.equal(fixed.lanes,4);assert.ok(Math.abs(fixed.width-13.82)<1e-7);assert.equal(JSON.stringify(ring),before);
});
test('an impossible school crossing excludes only obstructed sections and invents no detour',()=>{
 const ring=rectangle(-5,-5,5,5),out=constrainRoadCorridors([{line:[[-40,0],[40,0]],width:10.1,lanes:1}],[ring]);
 assert.equal(out.length,2);for(const r of out){assert.equal(r.width,3.3);assert.ok(r.line.every(p=>p[1]===0));assert.ok(r.line.every(p=>Math.abs(p[0])>=7.4));}assert.equal(out[0].line[0][0],-40);assert.equal(out[1].line.at(-1)[0],40);
});
const area=g=>{const p=g.getAttribute('position');let sum=0;for(let i=0;i<p.count;i+=3)sum+=Math.abs((p.getX(i+1)-p.getX(i))*(p.getZ(i+2)-p.getZ(i))-(p.getZ(i+1)-p.getZ(i))*(p.getX(i+2)-p.getX(i)))/2;return sum;};
test('an official bridge deck is not removed by an XY-only pier or lower-building footprint',async()=>{
 const ring=rectangle(-2,-2,2,2),bridge={line:[[-20,0],[20,0]],width:12,lanes:4,structure:'bridge',structure_source:'VWorld LT_L_MOCTLINK',layer:1};
 assert.equal(constrainRoadCorridors([bridge],[ring])[0],bridge);
 const g=new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2).translate(0,12,0),position=g.getAttribute('position'),index=g.index;
 g.setAttribute('roadLevel',new THREE.Float32BufferAttribute(Array(position.count).fill(1),1));
 await excludeSurface(g,[ring],async()=>true);assert.equal(g.index,index);assert.equal(g.getAttribute('position'),position);assert.equal(area(g.toNonIndexed()),100);g.dispose();
});
test('ground asphalt is still excluded while an overlapping elevated surface stays complete',async()=>{
 const ground=new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2).toNonIndexed(),deck=ground.clone().translate(0,12,0);
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([...ground.attributes.position.array,...deck.attributes.position.array],3));
 g.setAttribute('roadLevel',new THREE.Float32BufferAttribute([...Array(ground.attributes.position.count).fill(0),...Array(deck.attributes.position.count).fill(1)],1));
 await excludeSurface(g,[rectangle(-2,-2,2,2)],async()=>true);assert.ok(Math.abs(area(g)-184)<1e-6);
 const p=g.attributes.position,l=g.attributes.roadLevel;for(let i=0;i<p.count;i++)if(l.getX(i)>0)assert.equal(p.getY(i),12);
 ground.dispose();deck.dispose();g.dispose();
});
test('exact clipping removes a building footprint and preserves UV interpolation',async()=>{
 const g=new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2);await excludeSurface(g,[rectangle(-2,-2,2,2)],async()=>true);
 assert.ok(Math.abs(area(g)-84)<1e-6);const p=g.getAttribute('position'),uv=g.getAttribute('uv');for(let i=0;i<p.count;i++){assert.ok(Math.abs(uv.getX(i)-(p.getX(i)/10+.5))<1e-6);assert.ok(Math.abs(uv.getY(i)-(-p.getZ(i)/10+.5))<1e-6);}g.dispose();
});
test('indexed clipping streams interleaved metric attributes and defers replacement until the copy completes',async()=>{
 const g=new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2);
 const uv=new THREE.InterleavedBuffer(new Float32Array([0,99,1,1,99,1,0,99,0,1,99,0]),3);
 g.setAttribute('chainage',new THREE.InterleavedBufferAttribute(uv,1,0));
 g.setAttribute('course',new THREE.InterleavedBufferAttribute(uv,1,2));
 const original=g.index,position=g.getAttribute('position');
 g.toNonIndexed=()=>{throw Error('full expansion');};
 let calls=0;const rings=[rectangle(-2,-2,2,2)];
 await excludeSurface(g,rings,async()=>++calls===1);
 assert.equal(g.index,original);assert.equal(g.getAttribute('position'),position);assert.equal(calls,2);
 await excludeSurface(g,rings,async()=>true);
 assert.ok(Math.abs(area(g)-84)<1e-6);
 for(let i=0;i<g.attributes.position.count;i++){
  assert.equal(g.attributes.chainage.getX(i),g.attributes.uv.getX(i));
  assert.equal(g.attributes.course.getX(i),g.attributes.uv.getY(i));
 }
 g.dispose();
});
test('a boundary touch retains the original indexed mesh and avoids geometry growth',async()=>{
 const g=new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2),idx=g.index,pos=g.getAttribute('position');await excludeSurface(g,[rectangle(5,-2,9,2)],async()=>true);assert.equal(g.index,idx);assert.equal(g.getAttribute('position'),pos);g.dispose();
});

test('a surveyed alley beside a house keeps a continuous narrow strip without moving the wall',()=>{
 const line=[[-18,0],[24,0]],wall=rectangle(-8,1.47,5,9);
 for(const pvqt of ['RDQ005','RDQ006']){
  const [road]=constrainRoadCorridors([{line,width:4,lanes:1,pvqt}],[wall]);
  assert.equal(road.line,line);
  assert.ok(Math.abs(road.width-2.44)<1e-6);
 }
});
test('a blocked alley retains both clear ends and cannot jump a thin building footprint',()=>{
 const out=constrainRoadCorridors([{line:[[-17,0],[17,0]],width:3.1,lanes:1,pvqt:'RDQ006'}],
  [rectangle(.07,-3,.12,3),rectangle(-12,1.45,-8,5)]);
 assert.equal(out.length,2);
 assert.ok(out[0].line.every(([x])=>x<.07-.25-out[0].width/2+.0001));
 assert.ok(out[1].line.every(([x])=>x>.12+.25+out[1].width/2-.0001));
 assert.ok(out[0].width<=2.4);
});
