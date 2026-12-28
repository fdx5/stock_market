import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build,transformSync} from 'esbuild';
import vm from 'node:vm';
import * as THREE from 'three';
const source=readFileSync(new URL('../src/components/buildingAppearance.ts',import.meta.url),'utf8');
const scope={THREE,module:{exports:{}},exports:{}};
vm.runInNewContext(transformSync(source.replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,scope);
const {buildingAppearanceProfile:profile,applyBuildingAppearance:apply,surveyedAppearance,observedRoofColour}=scope.module.exports;
test('night lighting identities vary independently from the eight facade palettes and survive GPU packing',()=>{
 const profiles=Array.from({length:128},(_,i)=>profile({id:'night-building-'+i,height:60,floors:20,use:'02000'}));
 assert.ok(new Set(profiles.map(p=>p.lightSeed)).size>110);
 for(const p of profiles){const g=new THREE.BoxGeometry(1,1,1);apply(g,p,0);const packed=g.attributes.facade.getY(0);
  assert.equal(Math.floor(packed%8),p.variant);assert.equal(Math.floor(packed/8),p.layout??0);
  assert.ok(Math.abs((packed-Math.floor(packed))/.99-p.lightSeed)<.00001);g.dispose();}
});
const priority=await build({entryPoints:[new URL('../src/components/droneLoadPriority.ts',import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')],bundle:true,write:false,platform:'node',format:'esm'});
const {droneLoadPriority:rank}=await import('data:text/javascript;base64,'+Buffer.from(priority.outputFiles[0].text).toString('base64'));
test('registered use and structure constrain distinct finishes without photos',()=>{
  const base={id:'house',height:12,floors:4};
  assert.equal(profile({...base,structureName:'벽돌조'}).finish,1);
  assert.equal(profile({...base,structureName:'석조'}).finish,2);
  assert.equal(profile({...base,structureName:'철골조',use:'office'}).finish,3);
  assert.equal(profile({...base,height:80,use:'office'}).finish,4);
  assert.equal(profile({...base,height:60,use:'02000'}).style,'apt');
});
test('identity variations are stable across order, worker serialization and different tile seeds',()=>{
  const inputs=Array.from({length:32},(_,i)=>({id:'registered-'+i,height:30,floors:10,use:'02000'}));
  const first=inputs.map(profile),reverse=inputs.toReversed().map(profile).toReversed();
  assert.equal(JSON.stringify(first),JSON.stringify(reverse));
  assert.equal(new Set(first.map(p=>p.wall.join(','))).size,8);
  assert.equal(new Set(first.map(p=>p.bay)).size,8);
  const workerProfile=vm.runInNewContext('('+profile.toString()+')');
  assert.equal(JSON.stringify(first),JSON.stringify(inputs.map(workerProfile)));
});
test('appearance cannot alter surveyed positions, normals or topology; floors align at registered height',()=>{
  const g=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([0,0,10,4,0,10,4,0,50,0,0,50],3))
    .setAttribute('normal',new THREE.Float32BufferAttribute([0,-1,0,0,-1,0,0,-1,0,0,-1,0],3)).setAttribute('uv',new THREE.Float32BufferAttribute([0,0,4,0,4,40,0,40],2)).setIndex([0,1,2,0,2,3]);
  const pos=g.attributes.position,norm=g.attributes.normal,index=g.index,old=Array.from(pos.array);
  const p=profile({id:'actual',height:40,floors:10,use:'02000'});apply(g,p,10);
  assert.equal(g.attributes.position,pos);assert.equal(g.attributes.normal,norm);assert.equal(g.index,index);assert.deepEqual(Array.from(pos.array),old);
  assert.equal(g.attributes.uv.getY(2),10);assert.equal(g.attributes.facade.count,4);
  apply(g,p,10,true);assert.ok(g.attributes.facade.getX(0)>=32);
});
test('same GPU material can carry different cladding, colour and window parameters',()=>{
  const material=new THREE.MeshStandardMaterial(),a=new THREE.BoxGeometry(1,1,1),b=a.clone();
  apply(a,profile({id:'a',height:12,floors:4,structureName:'벽돌조'}),0);
  apply(b,profile({id:'b',height:12,floors:4,structureName:'석조'}),0);
  const one=new THREE.Mesh(a,material),two=new THREE.Mesh(b,material);
  assert.equal(one.material,two.material);assert.notDeepEqual(Array.from(a.attributes.facade.array),Array.from(b.attributes.facade.array));
  assert.notDeepEqual(Array.from(a.attributes.color.array),Array.from(b.attributes.color.array));
});
test('very close buildings win; visible ahead beats equally distant behind and ranking responds to a turn',()=>{
  assert.ok(rank(40,0,0,0,400,0,[1,0])<rank(400,0,0,0,400,0,[1,0]));
  assert.ok(rank(400,0,0,0,0,0,[1,0])<rank(-400,0,0,0,0,0,[1,0]));
  assert.ok(rank(0,400,0,0,0,0,[0,1])<rank(400,0,0,0,0,0,[0,1]));
});
test('measured worker payload carries geometry only and no photograph identifiers or bytes',async()=>{
  const bundled=await build({entryPoints:[new URL('../src/components/surveyShapeModel.ts',import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')],bundle:true,write:false,platform:'node',format:'esm'});
  const {surveyShapeModel}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
  const geometry=new THREE.BoxGeometry(1,2,3),m=surveyShapeModel({key:'actual',geometry,cx:0,cy:0,hull:[],src:{img:'private-photo.jpg'},images:[{thumbnail:new ArrayBuffer(5000)}]},0,0,0);
  assert.ok(m.position.length>0&&m.index.length>0);assert.equal('src' in m,false);assert.equal('images' in m,false);assert.equal(JSON.stringify(m).includes('private-photo'),false);
});

test('ordinary tall apartments retain painted walls and measured replacements fit registered storeys',()=>{
 const p=profile({id:'apartment',height:100,floors:32,use:'02000'});assert.equal(p.finish,0);
 assert.equal(surveyedAppearance(p,96).storey,3);
});

test('unverified roofs vary independently from wall colour and never default to green coating',()=>{
 const inputs=Array.from({length:128},(_,i)=>({id:'roof-'+i,height:60,floors:20,use:'02000',name:'래미안'}));
 const profiles=inputs.map(profile);
 assert.equal(new Set(profiles.map(p=>p.roof.join(','))).size,8);
 assert.equal(new Set(profiles.map(p=>p.wall.join(','))).size,1);
 for(const p of profiles)assert.ok(!(p.roof[1]>p.roof[0]+.01&&p.roof[1]>p.roof[2]+.01));
 const worker=vm.runInNewContext('('+profile.toString()+')');
 assert.equal(JSON.stringify(profiles),JSON.stringify(inputs.map(worker)));
});

test('late aerial roof colours reject vegetation contamination and convert trusted sRGB exactly once',()=>{
 const p=profile({id:'slab',height:60,floors:20});
 for(const rgb of [[.46,.71,.31],[.61,.64,.34],[.12,.39,.15],[NaN,.5,.5],[.4,1.4,.4],[.03,.04,.03]])assert.equal(observedRoofColour(p,rgb),p.roof);
 const gray=Array.from(observedRoofColour(p,[.5,.5,.5]));
 for(const v of gray)assert.ok(Math.abs(v-.21404114048223255)<1e-12);
 const tile=Array.from(observedRoofColour(p,[.6,.32,.22],true));
 assert.notDeepEqual(tile,Array.from(p.roof));assert.ok(tile[0]>tile[1]&&tile[1]>tile[2]);
 assert.equal(observedRoofColour(p,[.6,.32,.22],false),p.roof);
});

test('roof corrections cannot change the facade, footprint, heights or triangle topology',()=>{
 const g=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([0,0,20,1,0,20,0,1,20,0,0,0,1,0,0,1,0,20],3))
  .setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,0,1,0,-1,0,0,-1,0,0,-1,0],3)).setIndex([0,1,2,3,4,5]);
 const pos=g.attributes.position,norm=g.attributes.normal,index=g.index,p=profile({id:'slab',height:20,floors:6});
 apply(g,p,0);const wall=Array.from(g.attributes.color.array.slice(9));
 const rgb=observedRoofColour(p,[.4,.7,.3]);for(let i=0;i<3;i++)g.attributes.color.setXYZ(i,...rgb);
 assert.equal(g.attributes.position,pos);assert.equal(g.attributes.normal,norm);assert.equal(g.index,index);
 assert.deepEqual(Array.from(g.attributes.color.array.slice(9)),wall);
 for(let i=0;i<3;i++)for(let c=0;c<3;c++)assert.ok(Math.abs(g.attributes.color.array[i*3+c]-p.roof[c])<1e-7);
});

test('1–4 storey buildings retain about half their openings while the rest use all four new layouts',()=>{
 const inputs=Array.from({length:4096},(_,i)=>({id:'lowrise-'+i,height:12,floors:1+i%4,use:'shop'})),profiles=inputs.map(profile);
 const current=profiles.filter(p=>p.layout===0).length;
 assert.ok(current/profiles.length>.45&&current/profiles.length<.55);
 assert.deepEqual([...new Set(profiles.map(p=>p.layout))].sort(),[0,1,2,3,4]);
 const worker=vm.runInNewContext('('+profile.toString()+')');
 assert.equal(JSON.stringify(profiles),JSON.stringify(inputs.toReversed().map(worker).toReversed()));
 for(const floors of [5,6,10])for(let i=0;i<128;i++)assert.equal(profile({id:'lowrise-'+i,height:12,floors}).layout,0);
 // A four-storey building taller than 5m qualifies; a five-storey short data
 // record does not. Storeys are the user's criterion even in inconsistent data.
 assert.ok(profiles.some(p=>p.layout>0&&p.floors===4));
 for(let i=0;i<128;i++)assert.equal(profile({id:'lowrise-'+i,height:4.9,floors:5}).layout,0);
});

test('low-rise layouts reuse existing attributes and survive measured replacements without changing geometry or wall finish',()=>{
 const input=Array.from({length:64},(_,i)=>profile({id:'lowrise-'+i,height:12,floors:4,structureName:'벽돌조'})).find(p=>p.layout>0);
 const g=new THREE.BoxGeometry(5,6,12),position=g.attributes.position,normal=g.attributes.normal,index=g.index;
 apply(g,input,0);
 assert.equal(g.attributes.facade.itemSize,4);assert.equal(Math.floor(g.attributes.facade.getY(0)),input.variant+input.layout*8);
 assert.equal(g.attributes.position,position);assert.equal(g.attributes.normal,normal);assert.equal(g.index,index);
 const measured=surveyedAppearance(input,18);
 assert.equal(measured.layout,input.layout);assert.equal(measured.floors,4);assert.equal(measured.finish,1);assert.equal(measured.storey,4.5);
 apply(g,measured,0,true);assert.equal(Math.floor(g.attributes.facade.getY(0)),input.variant+input.layout*8);
});

test('surveyed service enclosures use roof-relative metres and an opaque facade family distinct from coping',()=>{
 const p=profile({id:'core-42',height:60,floors:20,use:'02000'});
 const g=new THREE.BoxGeometry(5,7,2).translate(0,0,61);
 apply(g,p,0,true,60);
 for(let i=0;i<g.attributes.position.count;i++){
   assert.ok(g.attributes.facade.getX(i)>=96);
   assert.ok(Math.abs(g.attributes.uv.getY(i)*p.storey-(g.attributes.position.getZ(i)-60))<1e-5);
 }
 g.dispose();
});

test('the shared vehicle contact mask is soft, symmetric, mipmapped and transparent on every border',()=>{
 const code=readFileSync(new URL('../src/components/vehicleContact.ts',import.meta.url),'utf8');
 const m={THREE,module:{exports:{}},exports:{}};
 vm.runInNewContext(transformSync(code.replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,m);
 const tex=m.module.exports.vehicleContactMap();
 const {data,width:n}=tex.image;
 const alpha=(x,y)=>data[(y*n+x)*4+3];
 assert.ok(tex.generateMipmaps&&alpha(n/2,n/2)>128);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   if(!x||!y||x===n-1||y===n-1)assert.equal(alpha(x,y),0);
   assert.equal(alpha(x,y),alpha(n-1-x,n-1-y));
 }
 tex.dispose();
});

test('unclassified close-storey towers share a residential profile in both regions without overriding registered uses',()=>{
 const b={id:'neutral',height:74,floors:25,style:'office'};
 for(const use of [undefined,'','00000','yes','02000','apartments']){
   const p=profile({...b,use});
   assert.equal(p.style,'apt');assert.equal(p.storey,2.96);assert.equal(p.finish,0);assert.ok(p.inferred);
 }
 for(const use of ['14000','office','hotel','commercial','school','09000','숙박시설'])
   assert.equal(profile({...b,use,title:'캐슬'}).style,'office');
 assert.equal(profile({...b,title:'오피스텔'}).style,'office');
 assert.equal(profile({...b,height:100}).style,'office');
 assert.equal(profile({...b,floors:0}).style,'office');
 assert.equal(profile({...b,floors:0,title:'주공아파트'}).style,'apt');
});

test('registered houses retain residential materials across fallback styles and survey handoff',()=>{
 const worker=vm.runInNewContext('('+profile.toString()+')');
 for(const use of ['01','01000','01001','주택','다세대 주택','단독주택','다가구주택','다세대주택','연립주택','house','02000']){
  for(let floors=1;floors<=5;floors++){
   const input={id:use+floors,use,height:3*floors,floors,style:'shop',structureName:'연와조'};
   const p=profile(input);
   assert.equal(p.style,'villa');assert.equal(p.finish,1);
   assert.equal(JSON.stringify(p),JSON.stringify(worker(input)));
   assert.deepEqual(surveyedAppearance(p,input.height).wall,p.wall);
   assert.ok(p.wall.every(c=>c>0&&c<1));
  }
 }
 assert.equal(profile({use:'03000',style:'shop',height:6,floors:2}).style,'shop');
 assert.equal(profile({use:'02000',style:'shop',height:30,floors:10}).style,'apt');
});


test('exactly one complete residential wall can carry a signed entrance bay',()=>{
 const {entryWord}=scope.module.exports;
 const p={...profile({height:6,floors:2,use:'01000',id:'home1'}),storey:3,bay:2.4,finish:1};
 const wall=(x,span,z=0)=>{
   const a=[x,0,z],b=[x+span,0,z],c=[x+span,0,z+6],d=[x,0,z+6];
   return [a,b,c,a,c,d];
 };
 const run=(verts,plain=false,who=p,serviceRoof)=>{
   const g=new THREE.BufferGeometry();
   g.setAttribute('position',new THREE.Float32BufferAttribute(verts.flat(),3));
   g.setAttribute('uv',new THREE.Float32BufferAttribute(verts.flatMap(([x,y,z])=>[x,z]),2));
   g.computeVertexNormals();
   const original=g.attributes.position.array.slice();
   apply(g,who,0,plain,serviceRoof);
   assert.deepEqual(g.attributes.position.array,original);
   return verts.map((_,i)=>g.attributes.facade.getX(i));
 };
 const full=[...wall(0,6),...wall(-32,12)];
 const result=run(full);
 assert.ok(result.slice(0,6).every(x=>x===9));
 assert.equal(new Set(result.slice(6)).size,1);
 assert.equal(result[6],entryWord(p,-32/2.4,-20/2.4));
 assert.equal(Math.floor(-result[6]/32)-4096,-11);
 assert.equal((-result[6])%32,9);
 assert.ok(run(full,true).every(x=>x>32));
 assert.ok(run(full,false,p,6).every(x=>x>=96));
 for(const verts of [wall(0,6,1.25),wall(0,6).slice(0,3),wall(0,1.6)]){
   assert.ok(run(verts).every(x=>x>=0));
 }
 for(const extra of [{style:'shop'},{style:'apt'},{floors:6},{finish:4},{storey:2.3}]){
   assert.ok(run(full,false,{...p,...extra}).every(x=>x>=0));
 }
});

test('explicit mapped cladding and colours override structural inference without inventing signs',()=>{
 const b={use:'14000',height:55,floors:13,title:'테스트타워',wallFinish:'brick',wallColour:'#aa6622',roofColour:'#555555'};
 const p=profile(b);
 assert.equal(p.finish,1);
 assert.equal(p.business.title,b.title);
 assert.deepEqual(profile({...b,wallColour:'#f00'}).wall,profile({...b,wallColour:'red'}).wall);
 assert.ok(Math.abs(p.wall[0]-new THREE.Color('#aa6622').r)<1e-5);
 assert.ok(Math.abs(p.roof[2]-new THREE.Color('#555555').b)<1e-5);
 assert.equal(profile({...b,title:'근린생활시설'}).business.title,undefined);
 for(const use of ['01000','02000','아파트','house','unknown'])assert.equal(profile({...b,use}).business,undefined);
 assert.ok(profile({...b,wallColour:'not-a-colour'}).wall.every(Number.isFinite));
});

test('a measured plan controls structural materials and spacing regardless of rotation, winding or worker realm',()=>{
 const rectangle=(w,h)=>[[0,0],[w,0],[w,h],[0,h]];
 const base={id:'same',height:16,floors:4,approved:2011,use:'03000',structureName:'철근콘크리트구조'};
 const a=profile({...base,ring:rectangle(28,12)});
 const b=profile({...base,ring:rectangle(9,6)});
 const wing=profile({...base,ring:[[0,0],[28,0],[28,5],[7,5],[7,12],[0,12]]});
 assert.equal(a.finish,2);assert.equal(b.finish,0);
 assert.equal(wing.plan[3],1);
 assert.notEqual(a.bay,wing.bay);
 assert.ok(a.plan[2]>2&&b.plan[2]<2);
 const worker=vm.runInNewContext('('+profile.toString()+')');
 for(const theta of [-1.1,.36,Math.PI/2]){
   const c=Math.cos(theta),s=Math.sin(theta);
   const ring=rectangle(28,12).reverse().map(([x,y])=>[391+c*x-y*s,-71+s*x+y*c]);
   const p=profile({...base,ring});
   assert.equal(JSON.stringify(p),JSON.stringify(worker({...base,ring})));
   assert.ok(Math.abs(p.plan[2]-a.plan[2])<1e-7);
   assert.equal(p.bay,a.bay);assert.equal(p.finish,a.finish);
   assert.equal(p.layout,a.layout);
 }
 for(const [wallFinish,expected] of [['brick',1],['concrete',0],['metal',3]]){
   const p=profile({...base,ring:rectangle(30,12),wallFinish,wallColour:'#854321'});
   assert.equal(p.finish,expected);
   assert.deepEqual(p.wall,profile({...base,wallColour:'#854321'}).wall);
 }
 for(const ring of [[],[[1,1],[1,2],[1,1]],[[0,0],[2,3],[NaN,2]]]){
   assert.equal(profile({...base,ring}).plan,undefined);
 }
});
test('same building uses distinct secondary openings without touching roof rooms, survey points or normals',()=>{
 const p=profile({id:'address',height:24,floors:6,use:'14000',wallFinish:'stone',ring:[[0,0],[32,0],[32,11],[0,11]]});
 const g=new THREE.BoxGeometry(32,11,24).toNonIndexed(),pos=g.attributes.position.array.slice(),norm=g.attributes.normal.array.slice();
 apply(g,p,0);
 const layouts=new Map();
 for(let i=0;i<g.attributes.position.count;i++){
   const n=g.attributes.normal;
   if(n.getZ(i)===0)layouts.set(Math.abs(n.getX(i)),Math.floor(g.attributes.facade.getY(i)/8));
 }
 assert.equal(layouts.get(0),3);assert.equal(layouts.get(1),2);
 assert.deepEqual(g.attributes.position.array,pos);
 assert.deepEqual(g.attributes.normal.array,norm);
 const room=new THREE.BoxGeometry(5,4,3);
 apply(room,p,0,true,24);
 for(let i=0;i<room.attributes.position.count;i++)assert.ok(room.attributes.facade.getX(i)>=96);
 room.dispose();g.dispose();
});

test('flat survey decks keep the footprint axes across slopes, reversed rings and stream origins',()=>{
 for(const [east,north] of [[.6,.8],[0,1],[.8,-.6]]){
  const ring=[[0,0],[24,0],[24,8],[0,8]].map(([a,b])=>[a*east-b*north+1830,a*north+b*east-920]);
  for(const outline of [ring,[...ring].reverse()]){
   const p=profile({id:'axis',height:9,floors:3,ring:outline});
   const g=new THREE.BufferGeometry();
   g.userData.surveyRoof=true;
   g.setAttribute('position',new THREE.Float32BufferAttribute(
    [0,0,9, 6,0,9, 0,6,9, 6,0,9, 12,0,13, 6,6,9, 6,6,9, 0,6,9, 6,0,9],3));
   g.computeVertexNormals();
   const a=apply(g,p,0,true).attributes.facade;
   for(const i of [0,1,2,6,7,8]){
    assert.ok(a.getX(i)>=160&&a.getX(i)<192);
    assert.ok(Math.abs(a.getZ(i)-1-east)<1e-6&&Math.abs(a.getW(i)-north)<1e-6);
    assert.equal(a.getX(i)%32,a.getX(3)%32);
   }
   for(const i of [3,4,5]){
    assert.ok(a.getX(i)>=128&&a.getX(i)<160);
    assert.ok(Math.abs(a.getZ(i)-p.bay)<1e-6);
   }
   g.dispose();
  }
 }
});

test('the serialized ring worker selects every registered 30+ storey use without a place or title filter',()=>{
 const worker=vm.runInNewContext('('+profile.toString()+')');
 for(const use of ['02000','14000','15000','office','retail','residential','']){
  for(const floors of [29,30,31,35,39,40,54]){
   const b={use,height:floors*2.55,floors,registeredFloors:true};
   assert.equal(worker(b).photoTower,floors>=30);
   assert.equal(worker({...b,registeredFloors:false}).photoTower,false);
  }
 }
});
test('photo shells require recorded high-rise floors or a named Parnas landmark',()=>{
 const eligible=(floors,registeredFloors=true,title='')=>profile({title,height:143,floors,registeredFloors}).photoTower;
 assert.equal(eligible(29),false);
 assert.equal(eligible(30),true);
 assert.equal(eligible(39),true);
 assert.equal(eligible(30,false),false);
 assert.equal(eligible(29,false,'파르나스'),true);
 assert.equal(eligible(40),true);
 assert.equal(eligible(45,false),false);
 assert.equal(eligible(38,true,'파르나스타워'),true);
 assert.equal(eligible(32,true,'그랜드 인터컨티넨탈 서울 파르나스'),true);
});
