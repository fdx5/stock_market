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

test('storefront cap follows a continuous measured fascia and keeps lamps underneath only',()=>{
  const {shopFrontCap}=load('surveyOfficeTrim');
  const {measuredFascia}=load('droneFascia');
  const spec={business:{},style:'shop',storey:3.6,variant:2,finish:0};
  const g=new THREE.BufferGeometry();
  const rect=(l,r,b,t)=>[l,0,b,r,0,b,r,0,t,l,0,b,r,0,t,l,0,t];
  g.setAttribute('position',new THREE.Float32BufferAttribute([
    ...rect(0,10,0,12),...rect(10,14,0,2.4),...rect(14,20,0,12)
  ],3));
  g.computeVertexNormals();
  const front=measuredFascia(g,0,spec.storey);
  assert.ok(front&&Math.abs(front.run-9.35)<.01);
  const cap=shopFrontCap(front,spec);
  const {position,facade,normal}=cap.attributes;
  assert.equal(position.count,78);
  let lamps=0;
  for(let i=0;i<position.count;i++){
    assert.ok(position.getX(i)>.2&&position.getX(i)<9.8,'stop at the shop opening');
    assert.ok(position.getZ(i)>2.6&&position.getZ(i)<3.6*.766,'keep the fascia clear');
    assert.ok(position.getY(i)>-.28);
    if(facade.getX(i)===77){assert.ok(normal.getZ(i)<-.999);lamps++;}
    if(i>=42)assert.ok(i<60?normal.getX(i)<-.99:normal.getX(i)>.99);
  }
  assert.equal(lamps,6);
  for(const skip of [{style:'villa'},{storey:2.7},{business:undefined}]){
    assert.equal(shopFrontCap(front,{...spec,...skip}),null);
  }
  assert.equal(shopFrontCap(front,spec,[220,0,180]),null);
  g.dispose();cap.dispose();
});

test('packed wheel heights keep all four corners distinct across negative and distant tile boundaries',()=>{
  const source=readFileSync(new URL('../src/components/sceneStreet.ts',import.meta.url),'utf8');
  const key=source.slice(source.indexOf('const roadCornerKey='),source.indexOf('const corner=(r:RealEstateRoad,memo'));
  const cell=vm.runInNewContext(transformSync(key+';roadCornerKey;',{loader:'ts'}).code);
  const seen=new Set();
  for(const x of [-230000,-16385,-16384,-16383,-1,0,1,16382,16383,16384,241000]){
    for(const y of [-220000,-16385,-16384,-16383,-1,0,1,16382,16383,16384,246000]){
      assert.ok(!seen.has(cell(x,y)));
      seen.add(cell(x,y));
      if(Math.max(Math.abs(x),Math.abs(y))<16384)assert.ok(cell(x,y)<2**30);
    }
  }
});

test('photographic reference requires an identified office tower and compatible measured runs',()=>{
  const {buildingAppearanceProfile}=load('buildingAppearance');
  const {curtainElevations}=load('surveyOfficeTrim');
  const record={title:'강남파이낸스센터',use:'14000',height:202.65,floors:45,approved:2001};
  const p=buildingAppearanceProfile(record);
  assert.equal(p.curtainFamily,'blue-band');
  for(const change of [{title:'파이낸스플라자'},{floors:4},{height:54},{use:'02000'},{wallFinish:'brick'}]){
    assert.equal(buildingAppearanceProfile({...record,...change}).curtainFamily,undefined);
  }
  for(const [width,code,groups] of [[70.78,30,7],[45.05,31,3],[53,29,5]]){
    const g=new THREE.PlaneGeometry(width,169,2,2).toNonIndexed();
    g.rotateX(Math.PI/2).rotateZ(.356).translate(-405,120,86);
    g.computeVertexNormals();
    const runs=curtainElevations(g,p);
    assert.equal(runs.size,g.attributes.position.count/3);
    assert.equal(new Set(runs.values()).size,1);
    const fit=runs.get(0);
    assert.equal(fit.profile,code);
    assert.equal(fit.groups,groups);
    assert.ok(Math.abs(fit.width*fit.panes*fit.groups-width)<.001);
    g.dispose();
  }
});

test('service blades stop at the piers and align to the actual facade floor datum',()=>{
  const {surveyOfficeTrim}=load('surveyOfficeTrim');
  const {buildingAppearanceProfile,applyBuildingAppearance}=load('buildingAppearance');
  const spec=buildingAppearanceProfile({title:'강남파이낸스센터',use:'14000',height:202.65,floors:45});
  const g=new THREE.BufferGeometry();
  const coords=[0,0,0,45,0,0,45,0,168,0,0,0,45,0,168,0,0,168];
  g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
  g.computeVertexNormals();
  const trims=surveyOfficeTrim(g,0,spec,2.325);
  applyBuildingAppearance(g,spec,2.325);
  assert.equal(g.attributes.facade.getX(0),31);
  const positions=trims.getAttribute('position');
  const heights=new Set();
  const pressure=trims.getAttribute('facade'),ends=new Set();
  for(let i=0;i<positions.count;i++){
    if(pressure.getX(i)!==78)continue;
    assert.ok(Math.abs(pressure.getW(i)-spec.storey)<.00001);
    assert.ok(Math.abs(trims.getAttribute('uv').getY(i)-positions.getZ(i)+2.325)<.00003);
    if(pressure.getZ(i)>.41){
      const x=positions.getX(i);
      assert.ok(x>0&&x<45&&Math.min(x,45-x)<.52);
      ends.add(x<2?'left':'right');
    }
  }
  assert.equal(ends.size,2);
  for(let i=0;i<positions.count;i++){
    if(positions.getY(i)>-.3||positions.getZ(i)<7)continue;
    assert.ok(positions.getX(i)>15&&positions.getX(i)<30);
    const y=(positions.getZ(i)-2.325)/spec.storey;
    const index=Math.round((y-2)/1.5);
    assert.ok(Math.abs(y-2-1.5*index)*spec.storey<.092);
    heights.add(index);
  }
  assert.ok(heights.has(0)&&heights.size>=23);
  trims.dispose();g.dispose();
});

test('four rotated curtain walls with separate source UVs retain both corner covers through tessellation',()=>{
  const {surveyOfficeTrim}=load('surveyOfficeTrim');
  const {buildingAppearanceProfile}=load('buildingAppearance');
  const p=buildingAppearanceProfile({title:'강남파이낸스센터',use:'14000',height:202.65,floors:45});
  const g=new THREE.BufferGeometry(),xyz=[],uv=[];
  const corners=[[0,0],[70.8,0],[70.8,45.1],[0,45.1]];
  for(let k=0;k<4;k++)for(let band=0;band<7;band++){
    const l=corners[k],r=corners[(k+1)%4];
    for(const j of [0,1,3,0,3,2]){
      const [x,y]=(j&1)?r:l,z=24*(band+(j>>1));
      const a=x*Math.cos(.356)-y*Math.sin(.356),b=y*Math.cos(.356)+x*Math.sin(.356);
      xyz.push(a+219.619,b-380.543,z);
      uv.push((k%2?y:x)+band*.000023,z);
    }
  }
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();
  const trim=surveyOfficeTrim(g,0,p);
  const f=trim.getAttribute('facade');
  let returns=0,piers=0;
  for(let i=0;i<f.count;i+=3)if(f.getX(i)===78){
    if(f.getZ(i)>.41)returns++;else piers++;
  }
  assert.equal(returns,16);
  assert.equal(piers,32);
  trim.dispose();g.dispose();
});

test('a heavily faceted crown cannot exhaust the main wall grid or displace its pressure caps',()=>{
  const {surveyOfficeTrim}=load('surveyOfficeTrim');
  const {buildingAppearanceProfile,applyBuildingAppearance}=load('buildingAppearance');
  const spec=buildingAppearanceProfile({title:'강남파이낸스센터',use:'14000',height:202.65,floors:45});
  const g=new THREE.BufferGeometry(),coords=[];
  const sheet=(w,d,base,top)=>coords.push(0,d,base,w,d,base,w,d,top,0,d,base,w,d,top,0,d,top);
  for(let i=0;i<140;i++)sheet(49,i*.21,170+i*.18,170.18+i*.18);
  sheet(70.78,-1,0,169);
  g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
  g.computeVertexNormals();
  const trims=surveyOfficeTrim(g,0,spec);
  applyBuildingAppearance(g,spec,0);
  const {facade,uv}=g.attributes;
  assert.equal(facade.getX(0),28);
  assert.equal(facade.getX(840),30);
  assert.equal(uv.getX(841),42);
  assert.ok(trims&&trims.attributes.position.count<600);
  assert.equal(g.userData.curtainGrid,undefined);
  trims.dispose();g.dispose();
});

test('translated curtain walls fit whole panels to each uninterrupted run and align real fins',()=>{
  const {curtainElevations,surveyOfficeTrim}=load('surveyOfficeTrim');
  const {applyBuildingAppearance}=load('buildingAppearance');
  const spec={style:'office',finish:4,layout:0,floors:32,storey:4,bay:1.66,
    variant:1,lightSeed:.235,wall:[.4,.4,.4],roof:[.38,.38,.38]};
  for(const offset of [0,-213.625]){
    const g=new THREE.BufferGeometry();
    const quad=(a,b,h=128)=>[a,0,0,b,0,0,b,0,h,a,0,0,b,0,h,a,0,h];
    const coords=[...quad(0,29),...quad(29,70),...quad(76,107),...quad(109,151,9)];
    g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
    const uv=[];
    for(let i=0;i<coords.length;i+=3)uv.push(coords[i]-16,coords[i+2]);
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.computeVertexNormals();g.translate(offset,23,9);
    const runs=curtainElevations(g,spec);
    assert.equal(runs.get(0).groups,7);
    assert.equal(runs.get(0),runs.get(9));
    assert.equal(runs.get(12).groups,3);
    assert.ok(!runs.has(18));
    assert.equal(curtainElevations(g,{...spec,layout:2}).size,0);
    const fins=surveyOfficeTrim(g,9,spec);
    const before=g.attributes.position.array.slice();
    applyBuildingAppearance(g,spec,9);
    const {facade,uv:grid}=g.attributes;
    assert.deepEqual(g.attributes.position.array,before);
    assert.equal(grid.getX(0),0);
    assert.equal(grid.getX(1),grid.getX(6));
    assert.equal(grid.getX(7),42);
    assert.equal(grid.getX(12),0);
    assert.equal(facade.getX(6),29);
    assert.equal(facade.getX(18),28);
    assert.equal(Math.floor(facade.getY(0)/8),6);
    assert.equal(g.userData.curtainGrid,undefined);
    const p=fins.getAttribute('position');
    const centres=new Set();
    for(let i=0;i<p.count;i++){
      const x=p.getX(i)-offset;
      assert.ok(x<70||x>76,'clear the courtyard');
      if(p.getZ(i)>100&&x<70)centres.add(Math.round(x));
    }
    assert.deepEqual([...centres].sort((a,b)=>a-b),[10,20,30,40,50,60]);
    g.dispose();fins.dispose();
  }
});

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
