import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';

function load(name,globals={}){
  const src=readFileSync(new URL('../src/components/'+name+'.ts',import.meta.url),'utf8').replace(/^import .*\r?\n/gm,'');
  const ctx={module:{exports:{}},exports:{},performance,THREE,onSceneMemoryRelease(){},frameSlice:async()=>{},...globals};
  vm.runInNewContext(transformSync(src,{loader:'ts',format:'cjs'}).code,ctx);
  return ctx.module.exports;
}
const model=load('sceneCars');

test('vehicle lens heights and wheel coordinates preserve the full colour palette of every model',async()=>{
  const meta=JSON.parse(readFileSync(new URL('../public/3d/cars.json',import.meta.url),'utf8'));
  const bytes=readFileSync(new URL('../public/3d/cars.bin',import.meta.url));
  const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  const api=load('sceneCars',{fetchStatic:async()=>({ok:true,json:async()=>meta,arrayBuffer:async()=>data})});
  const models=await api.loadCarModels();
  assert.equal(models.size,Object.keys(meta.kinds).length);
  for(const [name,g] of models){
    const src=meta.kinds[name],spec=model.CAR_SPECS[name],uv=g.getAttribute('uv');
    const old=new Uint16Array(data,src.uv,src.verts*2);
    let spokes=0;
    for(let i=0;i<uv.count;i++){
      const slot=Math.floor(old[i*2]*16/65535),u=uv.getX(i)*16,v=uv.getY(i);
      assert.equal(Math.floor(u),slot);
      if(!spec)continue;
      if(slot===3){
        if(Math.abs(u-3.5)>.01)spokes++;
      }else{
        assert.ok(Math.abs(.85+(u-slot)*.4-spec.belt)<1e-5,name);
        assert.ok(Math.abs(v*10-spec.length)<1e-5,name);
      }
    }
    if(spec)assert.ok(spokes>40,name);
    g.dispose();
  }
});

test('all shipped rims face outward without changing tyre walls or vertices',()=>{
  const meta=JSON.parse(readFileSync(new URL('../public/3d/cars.json',import.meta.url),'utf8'));
  const b=readFileSync(new URL('../public/3d/cars.bin',import.meta.url));
  const ab=b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  for (const [kind,k] of Object.entries(meta.kinds)){
    const p=new Float32Array(ab,k.pos,k.verts*3);
    const n=new Int8Array(ab,k.nor,k.verts*4),nor=new Float32Array(k.verts*3);
    for(let v=0;v<k.verts;v++)for(let a=0;a<3;a++)nor[v*3+a]=n[v*4+a]/127;
    const uv=Float32Array.from(new Uint16Array(ab,k.uv,k.verts*2),v=>v/65535);
    const original=new Uint16Array(ab,k.idx,k.index),idx=original.slice(),positions=p.slice();
    model.orientRims(p,nor,uv,idx);
    let total=0;
    for(let i=0;i<idx.length;i+=3){
      const slot=Math.floor(uv[idx[i]*2]*16);
      const a=idx[i]*3,c=idx[i+1]*3,d=idx[i+2]*3;
      const slope=Math.max(p[a],p[c],p[d])-Math.min(p[a],p[c],p[d]);
      if(slot!==3&&!(slot===9&&Math.abs(slope-.012)<.0001)){
        if(idx[i]!==original[i]||idx[i+1]!==original[i+1]||idx[i+2]!==original[i+2])assert.fail(kind+' changed a non-rim face');
        continue;
      }
      const nx=(p[c+1]-p[a+1])*(p[d+2]-p[a+2])-(p[c+2]-p[a+2])*(p[d+1]-p[a+1]);
      assert.ok(nx*p[a]>=0&&nor[a]*p[a]>=0,kind);
      total++;
    }
    assert.ok(total>=120,kind);
    const once=idx.slice();
    model.orientRims(p,nor,uv,idx);
    assert.deepEqual(once,idx);
    assert.deepEqual(p,positions);
  }
});

test('one contact batch follows pitched vehicle frames, resets and releases resources',async()=>{
  const {vehicleContactMap}=load('vehicleContact');
  const g=new THREE.BoxGeometry(1,1,1);
  const atlas=new THREE.Texture();
  let freedAtlas=false;
  atlas.addEventListener('dispose',()=>{freedAtlas=true;});
  const {DroneTraffic}=load('droneTraffic',{vehicleContactMap,document:{},
    PLATE_WHITE:400,PLATE_COUNT:512,plateAtlasReady:async()=>{},
    plateMaterial:()=>new THREE.MeshStandardMaterial({map:atlas}),CAR_SPECS:model.CAR_SPECS,DIMS:{},
    loadCarModels:async()=>new Map([['sedan',g]]),carModelMaterial:()=>new THREE.MeshStandardMaterial()});
  const t=new DroneTraffic(5);
  await t.nearReady;
  const contact=t.contact;
  assert.equal(t.nearMat.userData.linearTrafficPaint,true);
  const m=new THREE.Matrix4().makeRotationX(.23).setPosition(4,2,-3);
  const vacant={m:new Float32Array(0),n:0,c:new Float32Array(0)};
  const occupied={m:Float32Array.from(m.elements),n:1,c:Float32Array.of(.4,.6,.9)};
  const frame={far:vacant,near:[occupied],beaconN:0,plateCars:[0,0,326]};
  t.applyFrame(frame);
  const expected=m.clone().scale(new THREE.Vector3(model.CAR_SPECS.sedan.width*1.57,1,4.9*1.26));
  const actual=new THREE.Matrix4();contact.getMatrixAt(0,actual);
  assert.equal(contact.count,1);
  const plates=t.plates;
  assert.equal(plates.count,2);
  for(let face=0;face<2;face++){
    const pm=new THREE.Matrix4();plates.getMatrixAt(face,pm);
    const local=m.clone().invert().multiply(pm);
    const p=new THREE.Vector3().setFromMatrixPosition(local);
    assert.ok(Math.abs(p.z-(face?-2.48:2.48))<.0001);
    assert.ok(Math.abs(p.y-(face ? .51 : .36))<.0001);
    assert.ok(Math.abs(local.elements[10]-(face?-1:1))<.0001);
    const color=new THREE.Color();plates.getColorAt(face,color);
    assert.equal(Math.round(color.r*255)+Math.round(color.g*255)*256,326);
  }
  actual.elements.forEach((v,i)=>assert.ok(Math.abs(v-expected.elements[i])<1e-5));
  assert.ok(t.materials().includes(contact.material));
  for(let i=0;i<20;i++)t.applyFrame(frame);
  assert.equal(contact.instanceMatrix.updateRanges.length,1);
  t.applyFrame({...frame,near:[vacant]});
  assert.equal(contact.count,0);
  assert.equal(plates.count,0);
  let disposals=0;
  for(const r of [plates,plates.material,plates.geometry,contact,contact.material,contact.material.map,contact.geometry])r.addEventListener('dispose',()=>disposals++);
  t.dispose();
  assert.equal(disposals,7);
  assert.equal(plates.parent,null);
  assert.equal(freedAtlas,false);
  atlas.dispose();
  assert.equal(contact.parent,null);
  g.dispose();
  const worker=new DroneTraffic(7,false,true);
  assert.equal(worker.contact,undefined);
  worker.dispose();
});

test('hidden survey sections restore after narrow indices grow past 65535 and rollback',()=>{
  const {SurveyGeometryStore}=load('surveyGeometryStore');
  const flight={},a=new SurveyGeometryStore(flight),b=new SurveyGeometryStore(flight);
  const part=(n,error)=>({
    position:new Float32Array(n*3),color:new Float32Array(n*3),normal:new Float32Array(n*3),
    index:Uint32Array.of(0,1,n-1),box:[0,0,0,1,1,1],material:1,paintSpans:new Uint32Array(),
    models:error===undefined?[]:[{key:'tower',start:0,count:3,error}]
  });
  a.append([part(48000,2)]).commit();
  const g=a.entries[0].geo;
  assert.equal(g.index.array.BYTES_PER_ELEMENT,2);
  b.append([part(3,1)]).commit();
  assert.deepEqual([...g.index.array.slice(0,3)],[0,0,0]);
  a.append([part(20500)]).rollback();
  assert.equal(g.drawRange.count,3);
  assert.equal(g.index.array.BYTES_PER_ELEMENT,4);
  a.append([part(20200)]).commit();
  assert.equal(a.entries.length,1);
  assert.equal(g.drawRange.count,6);
  b.dispose();
  assert.deepEqual([...g.index.array.slice(0,6)],[0,1,47999,48000,48001,68199]);
  a.dispose();
});

test('floor edges cover triangulated runs once and service piers stop at gaps',()=>{
  const {surveyLedges}=load('surveyLedges');
  const {surveyOfficeTrim}=load('surveyOfficeTrim');
  const walls=new THREE.BufferGeometry();
  const quad=(a,b)=>[a,0,0,b,0,0,b,0,30,a,0,0,b,0,30,a,0,30];
  walls.setAttribute('position',new THREE.Float32BufferAttribute([...quad(0,6),...quad(6,18),...quad(24,39)],3));
  walls.computeVertexNormals();
  const p={variant:0,lightSeed:0,bay:3,storey:3,finish:0,style:'apt',floors:10};
  const edge=surveyLedges(walls,0,p);
  assert.equal(edge.getAttribute('position').count,9*2*12);
  const trim=surveyOfficeTrim(walls,0,p);
  assert.ok(trim);
  const v=trim.getAttribute('position');
  for(let i=0;i<v.count;i++){
    assert.ok(v.getX(i)<=18.09||v.getX(i)>=23.91);
    assert.ok(v.getZ(i)>6&&v.getZ(i)<30);
  }
  assert.equal(surveyOfficeTrim(walls,0,{...p,layout:true}),null);
  assert.equal(surveyOfficeTrim(walls,0,{...p,floors:4}),null);
  for(const g of [trim,edge,walls])g.dispose();
});

test('an outside school cannot abort the land-use canvas for the rest of the tile',()=>{
  const src=readFileSync(new URL('../src/components/complexScene.ts',import.meta.url),'utf8');
  const body=src.slice(src.indexOf('const schoolGround ='),src.indexOf('const paintLand ='));
  const state={T:100,seed:23,lawn:'green',X:x=>100+x,Y:y=>100-y,m:d=>d,
    rng:()=>()=>.5,inRing:()=>false,parcelPath(){},path(){}};
  vm.runInNewContext(transformSync(body+';globalThis.paint=schoolGround',{loader:'ts'}).code,state);
  let saves=0,restores=0;
  const radii=[];
  const canvas={save(){saves++},restore(){restores++},clip(){},fill(){},stroke(){},fillRect(){},
    createRadialGradient(x,y,r,x1,y1,r1){assert.ok(r1>0&&Number.isFinite(r1));radii.push(r1);return {addColorStop(){}}}};
  const paint=ring=>[...state.paint(canvas,ring,4)];
  for(const [x,y] of [[200,0],[-180,50],[0,-340],[50,150],[100,40]])
    paint([[x,y],[x+20,y+5],[x+5,y+3]]);
  paint([]);paint([[2,3],[2,6],[2,9]]);
  assert.equal(saves,0);
  paint([[90,80],[110,80],[110,120],[90,120]]);
  paint([[-20,-10],[20,-10],[20,10],[-20,10]]);
  assert.deepEqual(radii,[4.5,9]);
  assert.equal(saves,2);
  assert.equal(restores,saves);
});

test('folded metal sills follow the actual wall, translated UVs and every interrupted upper storey',()=>{
  const {surveySillFlashings}=load('surveyOfficeTrim');
  const g=new THREE.BufferGeometry();
  const quad=(a,b)=>[a,0,2,b,0,2,b,0,18,a,0,2,b,0,18,a,0,18];
  const pos=[...quad(0,6),...quad(6,14),...quad(25,38)];
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(pos.flatMap((x,i)=>i%3?[]:[x+180,0]),2));
  g.computeVertexNormals();
  const profile={variant:3,style:'office',finish:2,layout:3,floors:4,storey:4,bay:1.6};
  assert.equal(surveySillFlashings(g,2,profile,[900,0,235]),null);
  const onRoute=surveySillFlashings(g,2,profile,[200,0,235]);
  assert.ok(onRoute);onRoute.dispose();
  const trim=surveySillFlashings(g,2,profile);
  const {position:p,normal:n,uv,facade:f}=trim.attributes;
  assert.equal(p.count,3*2*54);
  for(let i=0;i<p.count;i++){
    const x=p.getX(i);
    assert.ok(x<14||x>25);
    assert.ok(Math.abs(x+180-uv.getX(i))<.0001);
    assert.equal(f.getX(i),74);
    assert.ok(p.getZ(i)>6&&p.getZ(i)<18);
    assert.ok(Math.hypot(n.getX(i),n.getY(i),n.getZ(i))>.99);
  }
  trim.computeBoundingBox();
  assert.ok(trim.boundingBox.min.y<-.14&&trim.boundingBox.max.y<.02);
  for(const change of [{style:'shop'},{style:'apt'},{finish:4},{layout:4},{layout:2}]){
    assert.equal(surveySillFlashings(g,2,{...profile,...change}),null);
  }
  assert.deepEqual([...g.attributes.position.array],pos);
  g.dispose();trim.dispose();
});

test('balcony slab returns repeat across the local UV origin, leaving utility and bedroom bays clear',()=>{
  const {surveySillFlashings}=load('surveyOfficeTrim');
  const g=new THREE.BufferGeometry(),xyz=[-12,0,0,12,0,0,12,0,18,-12,0,0,12,0,18,-12,0,18];
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(xyz.flatMap((x,i)=>i%3?[]:[x,0]),2));
  g.computeVertexNormals();
  const p={variant:0,style:'apt',lightSeed:0,finish:0,layout:0,floors:6,storey:3,bay:3};
  const trim=surveySillFlashings(g,0,p);
  const {position:q,facade:f}=trim.attributes;
  assert.equal(q.count,5*4*54);
  const bays=new Set();
  for(let j=0;j<q.count;j++){
    assert.equal(f.getX(j),75);
    bays.add(Math.floor(q.getX(j)/3));
    assert.ok(q.getZ(j)>3&&q.getZ(j)<18);
  }
  assert.deepEqual([...bays].sort((a,b)=>a-b),[-4,-1,0,3]);
  assert.equal(surveySillFlashings(g,0,{...p,layout:3}),null);
  g.dispose();trim.dispose();
});
