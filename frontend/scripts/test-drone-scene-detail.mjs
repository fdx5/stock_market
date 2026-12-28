import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

function load(file,extra={}){
 const src=readFileSync(new URL('../src/'+file+'.ts',import.meta.url),'utf8').replace(/^import .*\r?\n/gm,'');
 const ctx={module:{exports:{}},exports:{},performance,frameSlice:async()=>{},THREE,mergeGeometries,RoundedBoxGeometry,...extra};
 vm.runInNewContext(transformSync(src,{loader:'ts',format:'cjs'}).code,ctx);
 return ctx.module.exports;
}
test('drip lines follow actual storey intersections and cannot span an open courtyard',()=>{
 const {surveyLedges}=load('components/surveyLedges');
 const g=new THREE.BufferGeometry(),points=[];
 for(const [a,b] of [[0,5],[8,12]])points.push(a,0,0,b,0,0,b,0,12, a,0,0,b,0,12,a,0,12);
 g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));g.computeVertexNormals();
 const spec={style:'apt',storey:3,floors:4,finish:0},trim=surveyLedges(g,0,spec);
 assert.ok(trim);const p=trim.attributes.position;
 for(let i=0;i<p.count;i+=3){
   const xs=[0,1,2].map(k=>p.getX(i+k));
   assert.ok(Math.max(...xs)<=5||Math.min(...xs)>=8);
   assert.ok(p.getZ(i)>2.9&&p.getZ(i)<9.1);
   assert.ok(p.getY(i)<=0&&p.getY(i)>=-.131);
 }
 assert.equal(surveyLedges(null,0,spec),null);
 assert.equal(surveyLedges(g,0,{...spec,style:'office'}),null);
 assert.deepEqual(Array.from(g.attributes.position.array),points);
});
test('distant car uses one normalized body with distinct paint, window, trim and lamp regions',()=>{
 const {blockGeometry}=load('components/droneTraffic',{CAR_SPECS:{},DIMS:{}});
 const g=blockGeometry();g.computeBoundingBox();
 assert.ok(g.index.count/3<=80);
 assert.equal(g.boundingBox.max.y,1);
 assert.ok(g.boundingBox.min.y>=0&&g.boundingBox.min.y<.01);
 const parts=new Set();
 for(let i=0;i<g.index.count;i+=3){
   const part=g.attributes.uv.getX(g.index.getX(i));parts.add(part);
   for(let j=0;j<3;j++){
     const k=g.index.getX(i+j);assert.equal(g.attributes.uv.getX(k),part);
     assert.ok(new THREE.Vector3().fromBufferAttribute(g.attributes.normal,k).length()>.999);
   }
 }
 assert.deepEqual([...parts].sort(),[0,1,2,3,4]);
});
test('regional relief puts northern DEM samples toward negative world Z and preserves altitude',async()=>{
 const {reliefMesh}=load('components/droneHorizon');
 const geo=await reliefMesh({h:[0,5,10,20,25,30,40,45,50],R:144,n:3},-10);
 const p=geo.attributes.position;
 assert.deepEqual(new THREE.Vector3().fromBufferAttribute(p,0).toArray(),[-144,30,-144]);
 assert.deepEqual(new THREE.Vector3().fromBufferAttribute(p,8).toArray(),[144,0,144]);
 assert.ok(geo.attributes.normal.getY(4)>.9);
});
test('rail rooftop plant and cabs remain one geometry per level',()=>{
 const {trainKit}=load('rail/trainKit');
 const kit=trainKit({width:3.12,carLength:19.5,gauge:1.435,colour:'#42bd87',mode:'emu',cars:8});
 for(const g of Object.values(kit.geometries)){
   g.computeBoundingBox();assert.ok(g.boundingBox.max.y>4);
   assert.ok(g.boundingBox.max.x<1.7);assert.ok(g.boundingBox.min.y>=-.05);
   assert.ok(Number.isFinite(g.boundingSphere.radius));assert.equal(g.groups.length,0);
 }
 assert.equal(kit.material.userData.railCar,true);
 kit.dispose();
});
test('surveyed coping omits shared diagonals, retains courtyards and never edits the original roof',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const g=new THREE.BufferGeometry();
 const points=[0,0,8,8,0,8,8,7,8, 0,0,8,0,7,8,8,7,8];
 g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
 const a=surveyRoofEdges(g,0,{variant:2,finish:1});
 assert.equal(a.attributes.position.count,4*12);
 assert.deepEqual(Array.from(g.attributes.position.array),points);
 for(let i=0;i<a.attributes.position.count;i++){
   const v=new THREE.Vector3().fromBufferAttribute(a.attributes.position,i);
   assert.ok(v.z>7.89&&v.z<8.04);
   assert.ok(Math.min(Math.abs(v.x),Math.abs(v.x-8),Math.abs(v.y),Math.abs(v.y-7))<.19);
   assert.equal(a.attributes.facade.getX(i),64);
 }
 g.attributes.position.setZ(2,10);
 g.attributes.position.setZ(5,10);
 assert.equal(surveyRoofEdges(g,0,{variant:2,finish:1}),null);
 a.dispose();g.dispose();
});
test('built parcels keep a stable tone across reordering, projection origin and winding',()=>{
 const {builtParcel}=load('components/builtParcel');
 const ring=[[5,0],[20,0],[20,40],[5,40]],tones=['a','b','c','d'];
 const a=builtParcel(ring,tones);
 assert.equal(a.court,false);
 assert.deepEqual(builtParcel(ring.map(([x,y])=>[x+125,y-400]).reverse(),tones),a);
 assert.equal(builtParcel(ring.map(([x,y])=>[x*6,y*6]),tones).court,true);
});
test('street furniture allocation covers independent blocks and preserves total capacity',()=>{
 const {streetSelection}=load('components/streetSelection');
 const items=Array.from({length:1200},(_,i)=>[Math.floor(i/300)*150,10,i%2===0?8:28]);
 const selected=streetSelection(items,400,p=>p,2);
 assert.equal(selected.length,400);assert.equal(new Set(selected).size,400);
 assert.ok(selected.every(p=>p[2]===28));
 for(const x of [0,150,300,450])assert.equal(selected.filter(p=>p[0]===x).length,100);
 assert.equal(streetSelection(items,1200,p=>p,2),items);
});

test('coping follows the wall at an incomplete roof seam, never an unsupported diagonal',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const roof=new THREE.BufferGeometry(),wall=new THREE.BufferGeometry();
 roof.setAttribute('position',new THREE.Float32BufferAttribute([0,0,7, 9,0,7, 9,6,7],3));
 wall.setAttribute('position',new THREE.Float32BufferAttribute([0,0,7, 6,0,7, 0,0,0],3));
 const p={variant:1,finish:0};
 const trim=surveyRoofEdges(roof,0,p,[null,wall]);
 assert.equal(trim.attributes.position.count,12);
 assert.equal(surveyRoofEdges(roof,0,p,[null]),null);
 roof.dispose();wall.dispose();trim.dispose();
});


test('a tile batch and its original buildings never share a colour or shadow pass',()=>{
 const {newBatchState,stepBatch,batchCandidates}=load('components/tileBatch');
 const parent=new THREE.Group(),group=new THREE.Group(),mat=new THREE.MeshStandardMaterial();
 parent.add(group);mat.userData.constructedBuilding=true;
 for(let k=0;k<2;k++){
  const g=new THREE.BoxGeometry(3,3,3).translate(k*4,0,0),n=g.attributes.position.count;
  g.setAttribute('color',new THREE.BufferAttribute(new Float32Array(n*3),3));
  g.setAttribute('facade',new THREE.BufferAttribute(new Float32Array(n*4),4));
  const mesh=new THREE.Mesh(g,mat);mesh.castShadow=true;group.add(mesh);
 }
 const st=newBatchState(),step=(t,ready)=>stepBatch(st,parent,[group],mat,t,10,()=>ready,'test');
 const visible=()=>[...group.children,...(st.mesh?[st.mesh]:[])].filter(m=>!m.userData.batchedInto&&!m.userData.prepareOnly);
 assert.equal(step(1,false),'none');
 assert.equal(step(20,false),'made');assert.equal(st.mesh.castShadow,true);
 assert.equal(step(21,false),'none');assert.deepEqual(visible(),group.children);
 assert.equal(step(24,true),'live');assert.deepEqual(visible(),[st.mesh]);
 assert.equal(step(30,true),'none');
 group.children[1].geometry.attributes.color.needsUpdate=true;
 assert.equal(step(31,true),'dissolved');assert.deepEqual(visible(),group.children);
 assert.equal(step(32,false),'none');assert.equal(step(48,false),'made');
 group.children[0].geometry.index.needsUpdate=true;
 assert.equal(step(49,true),'dissolved');assert.deepEqual(visible(),group.children);
 group.children[1].userData.prepareOnly=true;
 assert.equal(batchCandidates([group]).length,1);
 group.children.forEach(m=>m.geometry.dispose());mat.dispose();
});

test('history is stationary at every jitter phase and stays subpixel-accurate far from the origin',async()=>{
 const {historyTransform}=await import('../src/components/tidewater/PostShaders.js');
 const {Matrix4,Vector3}=await import('../src/vendor/tidewater/engine/math/index.js');
 const {PerspectiveCamera}=await import('../src/vendor/tidewater/engine/scene/Camera.js');
 const camera=new PerspectiveCamera(65,1.5,.1,7000),reproject=new Matrix4();
 const vp=()=>{camera.updateMatrixWorld();return new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorld.clone().invert());};
 for(const x of [0,-18000,42000]){
  camera.position.set(x,45,-x);const prev=vp(),copy=prev.clone();
  assert.equal(historyTransform(prev,copy,reproject),false);assert.ok(reproject.equals(new Matrix4()));
  camera.position.x+=.37;camera.position.z-=.12;
  const current=vp();
  assert.equal(historyTransform(current,prev,reproject),true);
  const gpu=reproject.clone();gpu.elements=gpu.elements.map(Math.fround);
  for(const d of [1,15,200,2200]){
   const point=new Vector3(x+d*.18,45-d*.12,-x-d);
   const target=point.clone().applyMatrix4(prev);
   const actual=point.clone().applyMatrix4(current).applyMatrix4(gpu);
   assert.ok(Math.abs(target.x-actual.x)*1200<.001);
   assert.ok(Math.abs(target.y-actual.y)*800<.001);
  }
  assert.ok(prev.equals(copy));assert.ok(current.equals(vp()));
 }
});


test('a ridge only joins opposing planes and a valley never gets a cap',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const spec={floors:2,variant:4,finish:1},g=new THREE.BufferGeometry();
 const a=[0,0,8],b=[6,0,8];
 for(const [z,ridge]of [[6,true],[10,false]]){
  g.setAttribute('position',new THREE.Float32BufferAttribute([...a,...b,0,3,z, ...b,...a,6,-3,z],3));
  const edge=surveyRoofEdges(g,0,spec,[]);
  if(!ridge){assert.equal(edge,null);continue;}
  assert.equal(edge.attributes.position.count,18);
  for(let i=0;i<18;i++){
   assert.equal(edge.attributes.facade.getX(i),65);
   assert.ok(Math.abs(edge.attributes.position.getZ(i)-8)<.12);
  }
  assert.equal(surveyRoofEdges(g,0,{...spec,floors:6},[]),null);
  edge.dispose();
 }
 g.dispose();
});

test('two slightly different triangle normals keep a single eave coordinate at shared vertices',()=>{
 const {applyBuildingAppearance,buildingAppearanceProfile}=load('components/buildingAppearance');
 const g=new THREE.BufferGeometry(),p=buildingAppearanceProfile({floors:2,height:8,id:'seams'});
 const a=[12003,-4210,6],b=[12010,-4210,6],c=[12010,-4206,8],d=[12003,-4206,8.08];
 g.setAttribute('position',new THREE.Float32BufferAttribute([...a,...b,...c,...c,...d,...a],3));
 g.computeVertexNormals();g.userData.surveyRoof=true;
 const {uv}=applyBuildingAppearance(g,p,0,true).attributes;
 for(const [i,j] of [[0,5],[2,3]]){
  assert.equal(uv.getX(i),uv.getX(j));assert.equal(uv.getY(i),uv.getY(j));
 }
 g.dispose();
});

test('parcel finishes preserve mapped boundaries, metre pitch and the caller state',()=>{
 const {parcelFinish}=load('components/parcelFinish');
 const trace=(kind,ring,size=500)=>{
  const calls=[];
  const ctx=new Proxy({}, {get:(_,name)=>(...args)=>calls.push([name,...args])});
  parcelFinish(ctx,kind,ring,125,size);
  return calls;
 };
 const ring=[[-25,-10],[25,-10],[25,10],[-25,10]];
 for(const kind of ['천','구','도','공','해','철','양'])assert.deepEqual(trace(kind,ring),[]);
 for(const kind of ['임','전','답','과','대','장','주','창','차']){
   const a=trace(kind,ring);
   assert.deepEqual(a.slice(0,2),[['save'],['clip','evenodd']]);assert.deepEqual(a.at(-1),['restore']);
   assert.ok(a.flat().every(v=>typeof v!=='number'||Number.isFinite(v)));
   if(kind!=='대'){
     assert.deepEqual(a.filter(v=>v[0]!=='translate'),
       trace(kind,ring.map(([x,y])=>[x+12,y-30])).filter(v=>v[0]!=='translate'));
     assert.deepEqual(a.filter(v=>!['translate','scale'].includes(v[0])),
       trace(kind,ring,1000).filter(v=>!['translate','scale'].includes(v[0])));
   }
 }
 assert.ok(trace('차',ring).some(v=>v[0]==='lineTo'));
 assert.ok(trace('전',ring).length>trace('답',ring).length);
 assert.ok(trace('과',ring).some(v=>v[0]==='arc'));
 assert.ok(trace('임',ring).some(v=>v[0]==='ellipse'));
 assert.deepEqual(trace('임',ring.map(([x,y])=>[x+200,y])),[]);
 assert.ok(trace('임',ring.map(([x,y])=>[x*5000,y*5000])).length<9500);
});

test('earth road verges follow both shoulders, remain out of blocked land and preserve a bounded mesh',()=>{
  const {vergeTufts}=load('components/parcelFinish');
  const road={pvqt:'RDQ005',width:4,line:[[-200,0],[200,0]]};
  const ok=(x,y)=>x<40 && Math.abs(y)>2.5;
  const pts=vergeTufts([road],ok,125,87);
  assert.ok(pts.length>20);
  assert.ok(pts.every(([x,y])=>ok(x,y) && Math.abs(x)<125 && Math.abs(y)<4));
  assert.ok(pts.some(([,y])=>y<0) && pts.some(([,y])=>y>0));
  assert.deepEqual(pts,vergeTufts([road],ok,125,87));
  assert.equal(vergeTufts([{...road,pvqt:'RDQ006'}],ok,125,87).length,0);
  assert.equal(vergeTufts([road],()=>false,125,87).length,0);
  assert.ok(vergeTufts(Array(1000).fill(road),ok,125,87).length<=2800);
});

test('a low-rise downpipe requires a continuous solid strip beneath a real roof edge',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const deck=new THREE.BufferGeometry(),wall=new THREE.BufferGeometry();
 deck.setAttribute('position',new THREE.Float32BufferAttribute([0,0,8, 9,0,8, 9,6,8],3));
 const strip=(z,off)=>{
   wall.setAttribute('position',new THREE.Float32BufferAttribute([0,0,8, 9,0,8, 0,0,z, 0,0,z, 9,0,8, 9,0,z],3));
   wall.setAttribute('uv',new THREE.Float32BufferAttribute([off,8,9+off,8,off,z,off,z,9+off,8,9+off,z],2));
 };
 const spec={style:'villa',variant:0,finish:1,floors:3,bay:3};
 const pipe=(p=spec)=>{
   const g=surveyRoofEdges(deck,0,p,[wall]);
   const points=[];
   for(let i=0;i<g.attributes.facade.count;i++)if(g.attributes.facade.getX(i)===66){
     const v=new THREE.Vector3().fromBufferAttribute(g.attributes.position,i);
     assert.ok(v.y>-.181 && v.y<.03 && v.z>=.2 && v.z<8);
     points.push(v);
   }
   g.dispose();return points;
 };
 strip(0,0);assert.equal(pipe().length,108);
 assert.equal(pipe({...spec,floors:6}).length,0);
 assert.equal(pipe({...spec,style:'office'}).length,0);
 strip(2,0);assert.equal(pipe().length,0);
 strip(0,1.5);assert.equal(pipe().length,0);
 deck.dispose();wall.dispose();
});


test('earth shoulder wash is bounded, repeatable, independent and grade selective',()=>{
 const {dustVerge}=load('components/parcelFinish');
 const paint=road=>{
  const points=[],strokes=[];
  const ctx={save(){},restore(){},beginPath(){},lineTo:(...p)=>points.push(p),moveTo:(...p)=>points.push(p),stroke(){strokes.push(this.lineWidth)}};
  dustVerge(ctx,[{line:[[-12,0],[12,0]],width:3,pvqt:'RDQ005',...road}],32,128);
  return {points,strokes,mode:ctx.globalCompositeOperation};
 };
 const a=paint({});
 assert.deepEqual(a,paint({}));
 assert.equal(a.mode,'source-atop');
 assert.equal(a.strokes.length,6);
 assert.ok(a.points.every(([x,y])=>x>=40&&x<=88&&Math.abs(Math.abs(y-64)-3)<.7));
 assert.ok(new Set(a.points.map(p=>p[1])).size>10);
 for(const road of [{layer:1},{structure:'bridge'},{structure:'underpass'},{pvqt:'RDQ006'},{pvqt:''},{width:0}]){
  assert.equal(paint(road).strokes.length,0);
 }
});


test('a road parcel enclosing a courtyard retains all inner paths on both axes',()=>{
 const {parcelPath}=load('components/parcelFinish');
 const ring=[[0,0],[12,0],[12,15],[0,15]], holes=[[[1,1],[6,1],[6,8],[1,8]],[[8,3],[8,5],[11,5],[11,3]],[]];
 const calls=[],ctx=new Proxy({},{get:(_,name)=>(...args)=>calls.push([name,...args])});
 parcelPath(ctx,ring,holes,x=>x+2,y=>17-y);
 assert.deepEqual(calls.filter(c=>c[0]==='moveTo'),[['moveTo',2,17],['moveTo',3,16],['moveTo',10,14]]);
 assert.equal(calls.filter(c=>c[0]==='beginPath').length,1);
 assert.equal(calls.filter(c=>c[0]==='closePath').length,3);
 assert.equal(calls.filter(c=>c[0]==='lineTo').length,9);
});


test('a diagonal canal retains fractional coverage, with no flood over dry terraces or across rows',()=>{
 const {stampWaterCoverage}=load('components/parcelFinish');
 const rgba=new Uint8ClampedArray(4*15);
 for(let i=0;i<15;i++)rgba.set([123,102,75,255],i*4);
 const coverage=Uint8Array.of(0,0,57,255,255, 89,8,108,170,237, 0,0,90,0,0);
 const wet=Uint8Array.of(0,0,0,1,1, 0,0,0,1,0, 0,0,0,0,0);
 stampWaterCoverage(rgba,coverage,wet,5);
 const alpha=Array.from(rgba).filter((_,i)=>i%4===3);
 assert.deepEqual(alpha,[255,255,227,128,128, 255,255,201,170,255, 255,255,255,255,255]);
 assert.deepEqual([...rgba.slice(8,11)],[123,102,75]);
 assert.deepEqual([...rgba.slice(12,15)],[31,61,73]);
 assert.equal(wet.reduce((a,b)=>a+b,0),3);
});

test('office fins and the single entrance stay on the measured wall runs',()=>{
 const {surveyOfficeTrim}=load('components/surveyOfficeTrim');
 const g=new THREE.BufferGeometry(),xyz=[];
 for(const [a,b] of [[0,30],[44,64]])xyz.push(a,0,0,b,0,0,b,0,40,a,0,0,b,0,40,a,0,40);
 g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));g.computeVertexNormals();
 const spec={style:'office',floors:10,storey:4,variant:1,bay:1.65,finish:4};
 const trim=surveyOfficeTrim(g,0,spec);
 const p=trim.getAttribute('position'),f=trim.getAttribute('facade');
 let fin=false,lit=0;
 for(let i=0;i<p.count;i++){
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
   assert.ok(x<=30||x>=44);
   if(f.getX(i)===68){lit++;assert.ok(z>2.7&&z<3.3&&x<=30);}
   if(z>=4&&y<-.31)fin=true;
 }
 assert.equal(lit,6);assert.ok(fin);
 assert.deepEqual(Array.from(g.getAttribute('position').array),xyz);
 for(const patch of [{floors:4},{style:'house'},{finish:2},{layout:1}])
   assert.equal(surveyOfficeTrim(g,0,{...spec,...patch}),null);
 trim.dispose();g.dispose();
});

test('named links retain the route across seams, release unloaded tiles and reject unknowns',()=>{
 const {RoadNameIndex}=load('components/roadNameIndex'),names=new RoadNameIndex();
 const a=names.add([{name:' 테헤란로 ',line:[[-80,0],[0,0]]}]);
 const b=names.add([{name:'테헤란로',line:[[0,0],[140,0]]},{name:'논현로',line:[[0,-70],[0,80]]},{name:'미상',line:[[0,0],[100,100]]}]);
 for(const x of [-75,-64,-2,0,5,63,65])assert.equal(names.at(x,1,1,0),'테헤란로');
 assert.equal(names.at(0,30,0,1),'논현로');
 assert.equal(names.at(55,55,0,1),'');
 a();assert.equal(names.at(-70,0,1,0),'');assert.equal(names.at(66,2,1,0),'테헤란로');
 b();assert.equal(names.at(66,2,1,0),'');
});

test('villa door trim follows the signed entry bay through a survey translation',()=>{
 const {surveyHouseEntry}=load('components/surveyOfficeTrim');
 const {applyBuildingAppearance}=load('components/buildingAppearance');
 const p={style:'villa',variant:3,bay:2,storey:3,floors:2,finish:1,wall:[.3,.2,.18],roof:[.1,.1,.1]};
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([100,40,7,110,40,7,110,40,13,100,40,7,110,40,13,100,40,13],3));
 g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,10,0,10,6,0,0,10,6,0,6],2));
 g.computeVertexNormals();applyBuildingAppearance(g,p,7);
 const trim=surveyHouseEntry(g,7,p);
 assert.ok(trim);
 trim.computeBoundingBox();
 const b=trim.boundingBox;
 assert.ok(b.min.x>104&&b.max.x<106);
 assert.ok(b.min.y<39.5&&b.max.y<40.02);
 assert.ok(b.max.z>9.5&&b.max.z<10);
 assert.equal(surveyHouseEntry(g,7,{...p,floors:6}),null);
 const lampSide=mesh=>{
   const {position,facade,uv}=mesh.attributes;
   const xs=[];
   for(let i=0;i<position.count;i++)if(facade.getX(i)===71){
     xs.push(position.getX(i));
     assert.ok(Math.abs(uv.getX(i)-.788)<.055);
   }
   assert.ok(xs.length);
   return (Math.max(...xs)+Math.min(...xs))/2;
 };
 assert.ok(lampSide(trim)<(b.min.x+b.max.x)/2-.78);
 const uv=g.attributes.uv;
 for(let i=0;i<uv.count;i++)uv.setX(i,10-uv.getX(i));
 const reversed=surveyHouseEntry(g,7,p);
 reversed.computeBoundingBox();
 const rb=reversed.boundingBox;
 assert.ok(lampSide(reversed)>(rb.min.x+rb.max.x)/2+.78);
 reversed.dispose();
 trim.dispose();g.dispose();
});

test('a batch skips zeroed shells without changing draw ranges, facade data or ray geometry',()=>{
 const {mergeMembers}=load('components/tileBatch');
 function part(offset){
  const g=new THREE.BufferGeometry();
  for(const [name,size] of [['position',3],['normal',3],['uv',2],['color',3],['facade',4]]){
   const values=Float32Array.from({length:18*size},(_,i)=>offset+i);
   g.setAttribute(name,new THREE.BufferAttribute(values,size));
  }
  g.setIndex([0,1,2, 0,0,0, 4,5,3, 0,0,0, 10,9,11, 0,0,0, 15,16,17]);
  g.setDrawRange(3,15);
  return new THREE.Mesh(g);
 }
 const meshes=[part(0),part(1000)],out=mergeMembers(meshes);
 assert.equal(mergeMembers(meshes,1),null,'no duplicate geometry beyond the flight budget');
 const required=out.index.array.byteLength+out.attributes.position.count*60;
 assert.equal(mergeMembers(meshes,required-1),null);
 assert.ok(mergeMembers(meshes,required));
 assert.deepEqual(Array.from(out.index.array),[1,2,0,4,3,5,7,8,6,10,9,11]);
 assert.equal(out.index.array.BYTES_PER_ELEMENT,2);
 for(const [name,attr] of Object.entries(out.attributes)){
  const expected=meshes.flatMap(m=>[3,9].flatMap(i=>Array.from(m.geometry.attributes[name].array.slice(i*attr.itemSize,(i+3)*attr.itemSize))));
  assert.deepEqual(Array.from(attr.array),expected);
 }
 assert.equal(meshes[0].geometry.index.count,21);
 assert.equal(meshes[0].geometry.drawRange.start,3);
 assert.ok(Number.isFinite(out.boundingSphere.radius));
 meshes[0].geometry.index.setX(12,3);
 assert.equal(mergeMembers(meshes),null);
});

test('wide road reserves pedestrian space without moving lanes or changing source geometry',()=>{
 const {cityCarriageway}=load('components/roadCorridors');
 const road=Object.freeze({lanes:10,width:57.9,points:[[0,0],[100,0]]});
 const result=cityCarriageway(road);
 assert.equal(result.width,45.9);
 assert.equal(result.points,road.points);
 assert.equal(result.lanes,10);
 assert.equal(road.width,57.9);
 for(const edit of [{structure:'bridge'},{layer:-1},{oneway:true},{width:37},{lanes:2}]){
   const r={...road,...edit};
   assert.equal(cityCarriageway(r),r);
 }
});
test('dense horizon indexes the last vertex and keeps land cover separate from elevation',async()=>{
 const {reliefMesh}=load('components/droneHorizon');
 const {coverWeights}=load('components/regionalCover');
 const vegetation=coverWeights(55,100,47),water=coverWeights(30,80,90);
 assert.ok(vegetation[0]>.9&&vegetation[1]===0);
 assert.ok(water[1]>.9&&water[0]<.1);
 const n=257;
 const mesh=await reliefMesh({n,h:new Float32Array(n*n),R:5120},23,(x,y)=>x<0?null:y>0?vegetation:water);
 assert.equal(mesh.index.array.BYTES_PER_ELEMENT,4);
 assert.equal(mesh.index.array.at(-1),n*n-1);
 const {color,position}=mesh.attributes;
 assert.equal(color.getZ(0),0);
 assert.ok(color.getX(n-1)>.9&&color.getY(n*n-1)>.9);
 assert.equal(position.getY(n*n-1),23);
});
test('condenser shrouds use the fan centre, remain above the deck and only add near detail',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const roof=new THREE.BufferGeometry();
 roof.setAttribute('position',new THREE.Float32BufferAttribute([0,0,20,24,0,20,24,18,20,0,0,20,24,18,20,0,18,20],3));
 for(const near of [true,false]){
   const trim=surveyRoofEdges(roof,0,{style:'office',variant:2,floors:6},[],[near?0:600,0,140]);
   const {facade,position,normal,uv}=trim.attributes;
   const centres=[];
   let rings=0;
   for(let k=0;k<facade.count;k++){
     const x=position.getX(k),y=position.getY(k),z=position.getZ(k);
     if(facade.getX(k)===72&&normal.getZ(k)>.99&&uv.getX(k)<0&&uv.getY(k)<0)
       centres.push([x-uv.getX(k)-.148,y-uv.getY(k),z]);
     if(facade.getX(k)!==79)continue;
     assert.ok(centres.some(([a,b,c])=>Math.abs(Math.hypot(x-a,y-b)-facade.getZ(k))<.0001&&z>c-.006&&z<=c+.074));
     if(facade.getZ(k)>.39&&z>21.68)assert.ok(normal.getZ(k)>-.01);
     rings++;
   }
   assert.ok(centres.length>=4);
   assert.equal(rings,near?centres.length/2*16*18:0);
   trim.dispose();
 }
 roof.dispose();
});

test('rooftop units fit within measured flat slabs and skip pitched or obstructed slabs',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const slab=[0,0,20,24,0,20,24,18,20,0,0,20,24,18,20,0,18,20];
 function units(points){
   const roof=new THREE.BufferGeometry();
   roof.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
   const trim=surveyRoofEdges(roof,0,{style:'office',variant:2,floors:6},[]);
   if(!trim)return 0;
   const {facade,position}=trim.attributes;
   let count=0;
   for(let k=0;k<facade.count;k++)if(facade.getX(k)===72){
     assert.ok(position.getX(k)>0&&position.getX(k)<24);
     assert.ok(position.getY(k)>0&&position.getY(k)<18);
     assert.ok(position.getZ(k)>20);
     count++;
   }
   return count;
 }
 assert.ok(units(slab)>0);
 assert.equal(units(slab.map((v,i)=>i%3===2?v+slab[i-1]/10:v)),0);
 assert.equal(units([...slab,...slab.map((v,i)=>i%3===2?v+2:v)]),0);
});

test('final road triangles exclude roots and their clearance even at seams and bends',()=>{
 const {pavedRoots,deckFootprint}=load('components/plantingRoad');
 const position=[-15,-5,0, 5,-5,0, 5,5,2];
 for(const index of [[0,1,2],[2,1,0]]){
  const blocked=pavedRoots({position,index});
  assert.ok(blocked(-12,-4));assert.ok(blocked(5.3,4));assert.ok(blocked(-15.2,-5.2));
  assert.equal(blocked(5.6,4),false);assert.equal(blocked(-12,1),false);
 }
 assert.equal(pavedRoots(null)(0,0),false);
 const deck=deckFootprint(new THREE.Float32BufferAttribute([1,4,25, 9,5,25, 1,6,31],3));
 assert.ok(pavedRoots(deck)(2,-26));
 assert.equal(pavedRoots(deck)(2,26),false);
});

test('surveyed roof mitres share the outer bend and inner return with no extra triangles',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const g=new THREE.BufferGeometry();
 const points=[0,0,8,8,0,8,8,7,8, 0,0,8,0,7,8,8,7,8];
 g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
 const trim=surveyRoofEdges(g,0,{variant:2,finish:1});
 const a=trim.attributes.position;
 assert.equal(a.count,48);
 for(const x of [0,8])for(const y of [0,7]){
   const sx=x===0?-1:1,sy=y===0?-1:1;
   for(const [d,h] of [[.023,-.092],[.023,.028],[-.18,.019]]){
     const expected=new THREE.Vector3(x+sx*d,y+sy*d,8+h);
     const vectors=new Set();
     for(let j=0;j<a.count;j++){
       const vertex=new THREE.Vector3().fromBufferAttribute(a,j);
       if(vertex.distanceTo(expected)<1e-5)vectors.add(Math.floor(j/12));
     }
     assert.equal(vectors.size,2,'both sheets terminate on a common point');
   }
 }
 assert.deepEqual(Array.from(g.attributes.position.array),points);
 trim.dispose();g.dispose();
});
test('a narrow surveyed wedge cannot turn the coping inside out',()=>{
 const {surveyRoofEdges}=load('components/surveyRoofEdges');
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,9,10,0,9,0,1,9],3));
 const trim=surveyRoofEdges(g,0,{variant:2,finish:1});
 const pos=trim.attributes.position;
 for(let j=0;j<pos.count;j++){
   const x=pos.getX(j),y=pos.getY(j);
   assert.ok(Number.isFinite(x+y)&&x>=-.19&&x<=10.19&&y>=-.19&&y<=1.19);
   if(x>5)assert.ok(Math.abs(x-10)<.03);
 }
 trim.dispose();g.dispose();
});

test('stationary drone sampling completes the full jitter cycle then converges without disabling history',async()=>{
 const {stationaryJitter}=await import('../src/components/tidewater/PostShaders.js');
 for(let i=0;i<=8;i++)assert.equal(stationaryJitter(i),1);
 for(let i=9;i<=20;i++){
   assert.ok(stationaryJitter(i)<stationaryJitter(i-1));
   assert.ok(stationaryJitter(i)>=0);
 }
 assert.equal(stationaryJitter(2000),0);
 assert.equal(stationaryJitter(0),1);
});
test('the measured diagonal of a warped roof storey has one glazing grid and lighting normal',()=>{
 const {alignSurveyWallFrames}=load('components/surveyWallFrames');
 const a=[26.413,-49.109,182.272],b=[-17.556,-69.758,192.638],c=[23.946,-54.15,192.638],d=[-23.141,-66.955,182.272];
 const coords=[a,b,c,a,d,b,c,b,a,a,c,[27,-53,182.272]];
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute(coords.flat(),3));
 g.computeVertexNormals();
 const n=g.attributes.normal;
 const uv=coords.flatMap(([x,y,z],i)=>[(n.getX(i)*y-n.getY(i)*x)/Math.hypot(n.getX(i),n.getY(i)),z]);
 g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 const p=g.attributes.position.array.slice(),initial=g.attributes.uv.array.slice(),normal=n.array.slice();
 assert.ok(Math.abs(initial[0]-initial[6])>.3);
 alignSurveyWallFrames(g);
 assert.equal(g.attributes.uv.getX(0),g.attributes.uv.getX(3));
 assert.equal(g.attributes.uv.getX(1),g.attributes.uv.getX(5));
 assert.deepEqual(n.array.slice(0,3),n.array.slice(9,12));
 assert.deepEqual(n.array.slice(18),normal.slice(18));
 assert.deepEqual(g.attributes.uv.array.slice(12),initial.slice(12));
 assert.deepEqual(p,g.attributes.position.array);
 g.dispose();
});

test('drone edge coverage uses the four existing axial samples with no new texture loads',async()=>{
 const {taaNeighbourhoodCode}=await import('../src/components/tidewater/PostShaders.js');
 const shader=taaNeighbourhoodCode();
 assert.equal(shader.match(/textureLoad\(src/g)?.length,8);
 assert.equal(shader.match(/alongX \+= q/g)?.length,2);
 assert.equal(shader.match(/alongY \+= q/g)?.length,2);
 assert.equal(shader.match(/m1 \+= q/g)?.length,9);
});

test('streamed contacts preserve cross-boundary footprints in both tile frames',()=>{
 const {localTileFootprints}=load('components/landDetail');
 const crossing=[[335,-2],[345,-2],[345,10],[335,10]];
 const outline=JSON.stringify(crossing);
 for(const ox of [170,510]){
   const rings=localTileFootprints([crossing,[],[[890,1],[900,4],[949,8]]],[ox,-170],170);
   assert.equal(rings.length,1);
   assert.equal(JSON.stringify(rings[0].map(([x,y])=>[x+ox,y-170])),outline);
 }
 assert.equal(JSON.stringify(crossing),outline);
});
test('floodplain finishing preserves alpha, hard surfaces and unknown elevations',()=>{
 const {bankColour}=load('components/landDetail');
 const colour=(rgba,z,x=1,y=2)=>{const a=new Uint8ClampedArray(rgba);bankColour(a,0,z,x,y);return [...a];};
 const turf=[107,122,79,255];
 for(const rgba of [[31,61,73,128],[150,144,118,255],[80,80,80,255]])assert.deepEqual(colour(rgba,1),rgba);
 for(const height of [NaN,Infinity,-Infinity])assert.deepEqual(colour(turf,height),turf);
 assert.notDeepEqual(colour(turf,.75),colour(turf,3));
 assert.deepEqual(colour(turf,2,170+170),colour(turf,2,510-170));
 assert.equal(colour(turf,2)[3],255);
});
test('a streamed school uses the original path with holes, safe off-tile and at seams',()=>{
 const {schoolSurface}=load('components/landDetail');
 const calls=[];
 const ctx=new Proxy({createRadialGradient(...args){calls.push(['gradient',...args]);return {addColorStop(){}};}},{get:(o,k)=>o[k]??((...args)=>calls.push([k,...args]))});
 const paint=ring=>schoolSurface(ctx,ring,170,1024,'#7f9463');
 paint([]);paint([[171,5],[200,5],[200,45]]);paint([[1,1],[1,2],[1,4]]);
 assert.equal(calls.length,0);
 paint([[155,0],[235,0],[235,70],[155,70]]);
 assert.deepEqual(calls[1],['clip','evenodd']);assert.equal(calls.at(-1)[0],'restore');
 const g=calls.find(row=>row[0]==='gradient');
 assert.ok(Math.abs(g[6]-70*.48*1024/340)<1e-6);
 assert.ok(calls.flat().every(v=>typeof v!=='number'||Number.isFinite(v)));
});

test('temporary relief follows registered urban lots and slope, without wrapping around the tile',()=>{
 const {reliefColours}=load('components/landDetail');
 const pos=[],n=[];
 for(let j=0;j<4;j++)for(let i=0;i<4;i++){
  pos.push(900+i*10,-530+j*10,9);n.push(0,0,j===3?.79:1);
 }
 pos.push(900,-530,5);n.push(0,0,1);
 const run=rings=>reliefColours(new Float32Array(pos),new Float32Array(n),rings,10,4);
 const plain=run([]),built=run([[[898,-532],[904,-532],[904,-528]],[[830,-512],[867,-504],[867,-510]]]);
 assert.ok(built.every(v=>v>0&&v<1));
 assert.ok(built[2]>plain[2]*2);
 assert.ok(built[5]>plain[5]);
 assert.equal(built[11],plain[11]);
 assert.ok(plain[36]<plain[0]*.6);
 assert.deepEqual([...built.slice(0,3)],[...built.slice(-3)]);
});
