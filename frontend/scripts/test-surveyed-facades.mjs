import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
const read=name=>readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8');
function load(source,extra={}){const scope={module:{exports:{}},exports:{},THREE,onSceneMemoryRelease:()=>{},...extra};vm.runInNewContext(transformSync(source.replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,scope);return scope.module.exports;}
const {SurveyModelCache}=load(read('surveyModelCache.ts'));
const analysis=load(read('photoAnalysis.ts')),survey=load(read('vworld3d.ts'),{...analysis,SurveyModelCache});

test('surveyed corners keep whole bays across split triangles, with separate fits across an alley',()=>{
 const {alignObservedBays}=load(read('surveyRepetition.ts'));
 const {applyBuildingAppearance}=load(read('buildingAppearance.ts'));
 const p={style:'shop',variant:0,layout:0,bay:2.6,storey:3.4,floors:3,finish:0,wall:[.2,.2,.2],roof:[.3,.3,.3]};
 const side=(width,x)=>{
   const g=new THREE.PlaneGeometry(width,10,3,2).rotateX(Math.PI/2).translate(x,0,5).toNonIndexed();
   for(let i=0;i<g.attributes.position.count;i++)g.attributes.uv.setX(i,g.attributes.position.getX(i));
   return g;
 };
 const a=side(11,2.17),b=side(12.8,14.9);
 const g=mergeGeometries([a,b]).rotateZ(.723).translate(-175,104,4);
 const pos=g.attributes.position.array.slice(),norm=g.attributes.normal.array.slice();
 assert.equal(alignObservedBays(g,p,undefined,4,-175,104),24);
 applyBuildingAppearance(g,p,4);
 assert.deepEqual(g.attributes.position.array,pos);
 assert.deepEqual(g.attributes.normal.array,norm);
 assert.equal(g.userData.observedWidths,undefined);
 for(const [start,N,w] of [[0,4,11],[36,5,12.8]]){
   const u=Array.from({length:36},(_,i)=>g.attributes.uv.getX(i+start));
   assert.ok(Math.abs(Math.min(...u))<.0001&&Math.abs(Math.max(...u)-N)<.0001);
   assert.ok(Math.abs(g.attributes.facade.getZ(start)-w/N)<.0001);
 }
 for(const extra of [{style:'apt'},{finish:4},{layout:4},{floors:1}]){
   assert.equal(alignObservedBays(a,{...p,...extra},undefined,0,0,0),0);
 }
 const gap=side(11,2.17);
 for(let i=0;i<3;i++)gap.attributes.position.setXYZ(i,0,0,0);
 assert.equal(alignObservedBays(gap,p,undefined,0,0,0),0);
 gap.attributes.position.setX(4,NaN);
 assert.equal(alignObservedBays(gap,p,undefined,0,0,0),0);
 a.dispose();b.dispose();g.dispose();gap.dispose();
});

test('two independent storey strips must agree on both repeat and phase',()=>{
 const {repeatOf}=load(read('surveyRepetition.ts'));
 const strip=(n,p=0,amplitude=48)=>Float32Array.from({length:64},(_,i)=>120+amplitude*Math.cos(2*Math.PI*(n*(i+.5)/64-p)));
 const estimate=repeatOf(strip(6,.056),strip(6,.057),15);
 assert.equal(estimate.count,6);
 assert.ok(Math.abs(estimate.phase-.0565)<.0001);
 for(const other of [strip(5),strip(6,.34),strip(6,0,.001),strip(6,.5)])
  assert.equal(repeatOf(strip(6),other,15),undefined);
 assert.equal(repeatOf(strip(9),strip(9),8),undefined);
});

test('measured window pitch survives a rotated atlas, a shifted tile, and nonuniform neighbouring bays',()=>{
 const {surveyRepeats,alignObservedBays}=load(read('surveyRepetition.ts'));
 const {buildingAppearanceProfile,applyBuildingAppearance}=load(read('buildingAppearance.ts'));
 const p=buildingAppearanceProfile({height:12,floors:4,use:'03000'});
 p.layout=0;
 const g=new THREE.PlaneGeometry(15,12).rotateX(Math.PI/2).rotateZ(.36).translate(8,11,6);
 const atlas=g.attributes.uv;
 for(let i=0;i<atlas.count;i++)atlas.setXY(i,1-atlas.getY(i),atlas.getX(i));
 const data=new Uint8ClampedArray(96*96*4);
 for(let y=0;y<96;y++)for(let x=0;x<96;x++){
  const lum=125+55*Math.cos((y+.5)*Math.PI/8);
  data.set([lum,lum,lum,255],4*(y*96+x));
 }
 const repeats=surveyRepeats(g,data,96);
 assert.equal(repeats?.length,1);
 assert.equal(repeats[0].count,6);
 assert.equal('u' in repeats[0],false);
 const wall=g.toNonIndexed().translate(-142,87,4);
 const neighbour=wall.clone().translate(0,1,0);
 assert.equal(alignObservedBays(neighbour,p,repeats,4,-142,87),0);
 assert.equal(alignObservedBays(wall,{...p,style:'apt'},repeats,4,-142,87),0);
 assert.equal(alignObservedBays(wall,p,repeats,4,-142,87),2);
 applyBuildingAppearance(wall,p,4);
 const {facade,uv}=wall.attributes;
 assert.ok(Math.abs(facade.getZ(0)-2.5)<1e-5);
 const cells=Array.from({length:6},(_,i)=>uv.getX(i));
 assert.ok(Math.abs(Math.max(...cells)-Math.min(...cells)-6)<.001);
 assert.ok(Math.abs(Math.min(...cells))<.5/16,'subpixel phase in the 96px source');
 assert.equal(wall.userData.observedWidths,undefined);
 g.setDrawRange(0,3);
 g.setIndex([0,2,1]);
 assert.equal(surveyRepeats(g,data,96),undefined);
 g.dispose();wall.dispose();neighbour.dispose();
});

test('flat slab swatches preserve registered roof colours and reject foliage, undersides and atlas bleed',()=>{
 const {roofSwatch,withWallSwatch}=load(read('surveySwatch.ts'));
 const {buildingAppearanceProfile,observedRoofColour}=load(read('buildingAppearance.ts'));
 const slab=new THREE.PlaneGeometry(15,12).translate(0,0,19);
 const px=new Uint8ClampedArray(96*96*4);
 const fill=rgb=>{for(let i=0;i<px.length;i+=4)px.set([...rgb,255],i);};
 fill([139,102,93]);
 const deck=roofSwatch(slab,px);
 assert.deepEqual([...deck],[139,102,93]);
 const profile=buildingAppearanceProfile({height:19,floors:5,use:'03000'});
 const coloured=withWallSwatch(profile,undefined,deck);
 assert.notEqual(coloured.roof,profile.roof);
 assert.equal(coloured.wall,profile.wall);
 assert.ok(coloured.roof[0]>coloured.roof[2]);
 const known=buildingAppearanceProfile({height:19,floors:5,use:'03000',roofColour:'#363942'});
 assert.equal(withWallSwatch(known,undefined,deck),known);
 assert.equal(observedRoofColour(known,[.5,.47,.49]),known.roof);
 for(const rgb of [[18,19,20],[65,119,52],[45,82,106],[235,241,244]]){
   fill(rgb);assert.equal(roofSwatch(slab,px),undefined);
 }
 fill([132,147,153]);
 slab.setIndex([0,2,1]);
 assert.equal(roofSwatch(slab,px),undefined);
 slab.setIndex([0,1,2,2,1,3]);
 assert.equal(roofSwatch(slab,px),undefined);
 slab.dispose();
});

test('survey swatches ignore roofs, the street, blank UVs, vegetation and sparse source pixels',()=>{
 const {wallSwatch}=load(read('surveySwatch.ts'));
 const wall=new THREE.PlaneGeometry(12,16,2,2);
 wall.rotateX(Math.PI/2).translate(0,0,8);
 const data=new Uint8ClampedArray(96*96*4);
 const paint=(rgb,limit=96)=>{for(let i=0;i<96*limit;i++)data.set([...rgb,255],i*4);};
 paint([153,118,99]);
 paint([51,60,68],15);
 assert.deepEqual(Array.from(wallSwatch(wall,data)),[153,118,99]);
 for(const rgb of [[180,255,160],[241,242,242],[11,11,11],[40,72,55]]){
   paint(rgb);assert.equal(wallSwatch(wall,data),undefined);
 }
 paint([120,138,147]);
 const flat=new THREE.PlaneGeometry(10,10).translate(0,0,12);
 assert.equal(wallSwatch(flat,data),undefined);
 const uv=wall.getAttribute('uv');
 for(let i=0;i<uv.count;i++)uv.setXY(i,.53,.25);
 assert.equal(wallSwatch(wall,data),undefined);
 flat.dispose();wall.dispose();
});

test('a colour observation does not alter the original profile, a known colour, glass, or the roof',()=>{
 const {withWallSwatch}=load(read('surveySwatch.ts'));
 const {buildingAppearanceProfile}=load(read('buildingAppearance.ts'));
 const b={height:15,floors:4,use:'01000'},warm=[145,114,91],cool=[140,149,154];
 const p=buildingAppearanceProfile(b),before=JSON.stringify(p);
 const a=withWallSwatch(p,warm),c=withWallSwatch(p,cool);
 assert.equal(a.roof,p.roof);assert.equal(a.finish,p.finish);
 assert.ok(a.wall[0]-a.wall[2]>c.wall[0]-c.wall[2]);
 assert.equal(before,JSON.stringify(p));
 for(const skip of [buildingAppearanceProfile({...b,wallColour:'#acc'}),{...p,finish:4},{...p,inferred:false}]){
  assert.equal(withWallSwatch(skip,warm),skip);
 }
 assert.equal(withWallSwatch(p),p);
 assert.equal(withWallSwatch(p,[80,96,153]),p);
});

test('a small embedded atlas is released on abort, canvas failure and success, with oversized JPEGs skipped',async()=>{
 const g=new THREE.PlaneGeometry(14,14,4,4).rotateX(Math.PI/2).translate(0,0,7);
 const data=new Uint8Array(512);
 data.set([255,216,255,192,0,17,8,0,128,0,128]);
 let calls=0,closed=0,fail=false,interrupt=false,release,cleared=0;
 const controller=new AbortController();
 const {readWallSwatch}=load(read('surveySwatch.ts'),{Blob,onSceneMemoryRelease:fn=>{release=fn;},createImageBitmap:async()=>{
    calls++;if(interrupt)controller.abort();if(calls===4)release();
    return {width:128,height:128,close(){closed++;}};
 },OffscreenCanvas:class{getContext(){return {clearRect(){cleared++;},drawImage(){if(fail)throw Error('unavailable');},getImageData(){
   const pixels=new Uint8ClampedArray(96*96*4);
   for(let i=0;i<pixels.length;i+=4)pixels.set([140,128,111,255],i);
   return {data:pixels};
 }};}}});
 assert.deepEqual(Array.from(await readWallSwatch(g,data.buffer)),[140,128,111]);
 data[9]=128;
 assert.equal(await readWallSwatch(g,data.buffer),undefined);
 assert.equal(calls,1);
 data[9]=0;fail=true;
 assert.equal(await readWallSwatch(g,data.buffer),undefined);
 fail=false;interrupt=true;
 assert.equal(await readWallSwatch(g,data.buffer,controller.signal),undefined);
 assert.equal(await readWallSwatch(g,data.buffer,controller.signal),undefined);
 interrupt=false;
 assert.equal(await readWallSwatch(g,data.buffer),undefined);
 assert.equal(calls,4);assert.equal(closed,calls);assert.equal(cleared,2);
 g.dispose();
});

test('source geometry shares the registered road/building frame after a kilometre of travel, with all source vertices retained',async()=>{
 const lat=37.66,lon=127.02,R=6378137,kx=111320*Math.cos(lat*Math.PI/180),expected=[[0,0,5],[500,1000,50],[510,1010,50]];
 const points=expected.map(([x,y,z])=>{const la=(lat+y/110540)*Math.PI/180,lo=(lon+x/kx)*Math.PI/180,r=R+z;return[r*Math.cos(la)*Math.cos(lo),-r*Math.cos(la)*Math.sin(lo),r*Math.sin(la)];});
 const box=[0,1,2].map(i=>Math.min(...points.map(p=>p[i]))).concat([0,1,2].map(i=>Math.max(...points.map(p=>p[i])))),center=[0,1,2].map(i=>(box[i]+box[i+3])/2),chunks=[];
 const write=(kind,v)=>{const b=new ArrayBuffer(kind==='u8'?1:kind==='u16'?2:kind==='f64'?8:4),d=new DataView(b);d[{u8:'setUint8',u16:'setUint16',u32:'setUint32',f32:'setFloat32',f64:'setFloat64'}[kind]](0,v,true);chunks.push(new Uint8Array(b));};
 const str=s=>{write('u8',s.length);chunks.push(new TextEncoder().encode(s));};
 write('u8',0);write('u32',0);str('fixture');box.forEach(v=>write('f64',v));write('f32',0);write('u8',1);write('u32',3);
 for(const p of points){p.forEach((v,i)=>write('f32',v-center[i]));[0,0,1,0,0].forEach(v=>write('f32',v));}
 write('u32',3);[0,1,2].forEach(v=>write('u16',v));write('u32',0);write('u8',0);str('');
 const bytes=new Uint8Array(chunks.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of chunks){bytes.set(p,offset);offset+=p.length;}
 const module=load(read('vworld3d.ts')+'\nexport {model as decodeShape};',{...analysis,SurveyModelCache,TextDecoder,sharedVworldBytes:async()=>bytes.buffer.slice(0)});
 const result=await module.decodeShape('synthetic',{key:'frame-fixture',x:0,y:0,data:'fixture.xdo'},lat,lon,0);
 assert.equal(result.geometry.attributes.position.count,3);assert.deepEqual(Array.from(result.geometry.index.array),[0,2,1]);
 for(let i=0;i<3;i++){const p=result.geometry.attributes.position;assert.ok(Math.abs(p.getX(i)-expected[i][0])<.002);assert.ok(Math.abs(p.getY(i)-expected[i][1])<.002);assert.ok(Math.abs(p.getZ(i)-(expected[i][2]-5))<.002);}
 result.geometry.dispose();
});
function box(w,d,h,x,y,z){return new THREE.BoxGeometry(w,d,h).translate(x,y,z+h/2);}
function model(){const parts=[box(96,52,7,0,0,0),box(32,14,71,-23,0,7),box(32,14,71,23,0,7),box(6,6,6,-23,0,78),box(6,6,6,23,0,78)];const g=mergeGeometries(parts);parts.forEach(p=>p.dispose());return g;}
function area(g){if(!g)return 0;const p=g.attributes.position,idx=g.index;let total=0;for(let i=0;i<(idx?.count??p.count);i+=3){const ids=idx?[idx.getX(i),idx.getX(i+1),idx.getX(i+2)]:[i,i+1,i+2],a=new THREE.Vector3().fromBufferAttribute(p,ids[0]),b=new THREE.Vector3().fromBufferAttribute(p,ids[1]),c=new THREE.Vector3().fromBufferAttribute(p,ids[2]);total+=b.sub(a).cross(c.sub(a)).length()/2;}return total;}
test('a wide seven-metre podium never turns two 84m apartment towers into blank cores',()=>{
 const g=model();assert.equal(analysis.mainRoofOf(g),78);
 const ph={geometry:g},shape=survey.surveyedShape(ph,0,new Map(),1,undefined,true);
 assert.equal(shape.roofZ,78);assert.ok(area(shape.walls)>12000);assert.ok(area(shape.cores)<500);
 assert.ok(Math.abs(['walls','roofs','cores','ends','bands','painted'].reduce((n,k)=>n+area(shape[k]),0)-area(g))<.01,'classification must retain the complete surveyed model');
 for(const k of ['walls','roofs','cores','ends','bands','painted'])shape[k]?.dispose();g.dispose();
});
test('a normal tower still keeps its small stair and lift rooms plain',()=>{
 const parts=[box(30,15,78,0,0,0),box(6,6,6,0,0,78)],g=mergeGeometries(parts);assert.equal(analysis.mainRoofOf(g),78);
 const shape=survey.surveyedShape({geometry:g},0);assert.ok(area(shape.cores)>100&&area(shape.cores)<500);assert.ok(area(shape.walls)>4500);
 for(const k of ['walls','roofs','cores','ends','bands','painted'])shape[k]?.dispose();parts.forEach(p=>p.dispose());g.dispose();
});
test('a tall elevator machinery room above an older apartment roof has no windowed walls, while the full body and geometry remain',()=>{
 const parts=[box(64,16,45,0,0,0),box(8,7,10.5,0,0,45)],g=mergeGeometries(parts);assert.equal(analysis.mainRoofOf(g),45);
 const shape=survey.surveyedShape({geometry:g},2),position=shape.walls.attributes.position;
 for(let i=0;i<position.count;i++)assert.ok(position.getZ(i)<=46.00001,'no window-bearing wall may extend into the machinery room');
 assert.ok(area(shape.cores)>200);assert.ok(area(shape.walls)>5500);
 assert.ok(Math.abs(['walls','roofs','cores','ends','bands','painted'].reduce((n,k)=>n+area(shape[k]),0)-area(g))<.01);
 for(const k of ['walls','roofs','cores','ends','bands','painted'])shape[k]?.dispose();parts.forEach(p=>p.dispose());g.dispose();
});
test('missing upper roof evidence leaves tower windows intact instead of blanking the body',()=>{
 const wall=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([-20,0,7,20,0,7,20,0,80,-20,0,7,20,0,80,-20,0,80],3));
 assert.equal(analysis.mainRoofOf(wall),Infinity);const shape=survey.surveyedShape({geometry:wall},0);assert.ok(shape.walls);assert.equal(shape.cores,null);assert.equal(shape.bands,null);wall.dispose();shape.walls.dispose();
});
test('roof selection is identical for indexed and expanded survey triangles',()=>{
 const g=model(),flat=g.toNonIndexed();assert.equal(analysis.mainRoofOf(g),analysis.mainRoofOf(flat));g.dispose();flat.dispose();
});

test('steep residential slopes use continuous metric roof courses on both triangles and no windows',()=>{
 const {buildingAppearanceProfile,applyBuildingAppearance}=load(read('buildingAppearance.ts'));
 const p=buildingAppearanceProfile({id:'sloped',use:'01000',floors:2,height:7});
 const g=new THREE.BufferGeometry();
 const a=[250,-555,4],b=[258,-555,4],c=[258,-553,7],d=[250,-553,7];
 g.setAttribute('position',new THREE.Float32BufferAttribute([...a,...b,...c,...c,...d,...a],3));
 const shape=survey.surveyedShape({geometry:g},17);
 assert.equal(shape.walls,null);
 assert.equal(area(shape.roofs),area(g));
 const roof=applyBuildingAppearance(shape.roofs,p,17,true);
 const {uv,facade,color}=roof.attributes;
 for(let i=0;i<6;i++){
  assert.ok(facade.getX(i)>=128);
  assert.ok(Math.abs(color.getX(i)-p.roof[0])<1e-6);
 }
 assert.equal(uv.getX(2),uv.getX(3));assert.equal(uv.getY(2),uv.getY(3));
 assert.equal(Math.abs(uv.getX(1)-uv.getX(0)),8);
 assert.ok(Math.abs(uv.getY(2)-uv.getY(1)-Math.sqrt(13))<1e-6);
 roof.dispose();g.dispose();
});
