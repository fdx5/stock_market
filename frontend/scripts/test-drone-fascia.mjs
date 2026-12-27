import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import * as THREE from 'three';
const js=await build({entryPoints:['src/components/droneFascia.ts'],write:false,bundle:true,format:'esm'});
const {measuredFascia,outlineFascia,shopTitles,shopBoards}=await import('data:text/javascript;base64,'+Buffer.from(js.outputFiles[0].contents).toString('base64'));
const ring=[[0,0],[9,0],[9,7],[0,7]];
const base={ring,title:'테스트빌딩',wall:outlineFascia(ring,0,3.5)};
const item={x:4,y:3,name:'테스트점',kind:'store',floor:1};

test('a register name is distinct from a single contained ground-floor business',()=>{
 assert.equal(shopTitles([base],[]).get(base).name,base.title);
 assert.equal(shopTitles([base],[item]).get(base).name,item.name);
 for(const other of [{floor:2},{floor:0},{floor:null},{floor:-1},{x:9.05},{y:-1},{name:''}]){
   assert.equal(shopTitles([base],[{...item,...other}]).get(base).name,base.title);
 }
 assert.equal(shopTitles([base],[item,{...item,name:'테스트2'}]).get(base).name,base.title);
 assert.equal(shopTitles([base,{...base}],[item]).get(base).name,base.title);
 assert.equal(shopTitles([{...base,title:null}],[]).size,0);
});
test('commercial plaques face outward and clear glazing in either winding',()=>{
 for(const r of [ring,[...ring].reverse()]){
   const w=outlineFascia(r,2,3.4);
   assert.ok(w.width<9 && w.z-w.height/2>2+.76*3.4 && w.z+w.height/2<2+3.4);
   assert.ok(w.y===0?w.ny<0:w.ny>0);
 }
 assert.equal(outlineFascia([[0,0],[1,0],[1,1]],0,3),undefined);
});
test('measured facade needs continuous support across every horizontal rail',()=>{
 const g=new THREE.PlaneGeometry(7,5).rotateX(Math.PI/2).translate(6,17,2.5);
 for(const wall of [g,g.toNonIndexed()]){
  const f=measuredFascia(wall,0,3.2);
  assert.ok(Math.abs(f.x-6)<.001&&Math.abs(f.y-17)<.001);
  assert.ok(f.ny<-.99);
  assert.equal(measuredFascia(wall,4,3.2),undefined);
 }
 g.setIndex([0,2,1]);
 assert.equal(measuredFascia(g,0,3.2),undefined);
});

test('a hidden multi-tenant record or different known parcel never supplies the sign',()=>{
 const registered={...base,parcel:'1111111111111111111'};
 assert.equal(shopTitles([registered],[{...item,parcel:'2222222222222222222'}]).get(registered).kind,'building');
 assert.equal(shopTitles([registered],[{...item,name:''},item]).get(registered).kind,'building');
});
test('coplanar cuts across a triangulated band support one measured sign',()=>{
 const g=new THREE.PlaneGeometry(12,6,6,12).rotateX(Math.PI/2).translate(4,15,3);
 const f=measuredFascia(g,0,3.3);
 assert.equal(f.width,10);assert.ok(Math.abs(f.x-4)<.001);
});

test('adjacent signs decode transport gzip and plain JSON and reuse one viewport',async t=>{
 const {gzipSync}=await import('node:zlib');
 const pack=await build({entryPoints:['src/components/droneShopCells.ts'],write:false,bundle:true,
   format:'esm',define:{'import.meta.env':'{}'}});
 const {DroneShopCells}=await import('data:text/javascript;base64,'+Buffer.from(pack.outputFiles[0].contents).toString('base64'));
 const calls=[];
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
   assert.equal(opts.credentials,'omit');
   assert.equal(new URL(url).host,'cdn.jsdelivr.net');
   const file=url.split('/').pop();
   calls.push(file);
   if(file==='manifest.json')return Response.json(['749_2540','750_2540']);
   const north=file==='750_2540.json.gz';
   const data=[[30000,north?150:49900,'1111111111111111111','c',north?'가상카페':''],
     [50000,0,'1111111111111111111','f','범위 오류'],[30000,10,'bad','c','필지 오류']];
   return north?new Response(gzipSync(JSON.stringify(data))):Response.json(data);
 });
 const cells=new DroneShopCells({lat:37.5,lon:127.03},88000);
 const signal=new AbortController().signal;
 const list=await cells.load(0,0,signal);
 assert.equal(list.length,2);
 assert.ok(list.some(v=>v.name==='가상카페'&&v.kind==='cafe'&&v.y>16&&v.y<17&&v.floor===1));
 assert.ok(list.some(v=>v.name===''&&v.y<0));
 assert.deepEqual(await cells.load(100,0,signal),list);
 assert.equal(calls.length,3);
 cells.dispose();
 assert.equal(cells.cache.size,0);
});

test('real tenants share supported walls, unrelated premises get no board',()=>{
 const shop={...base,title:undefined,parcel:'a'};
 const shops=[item,item,{...item,name:'Second'}, {...item,name:'Outside',x:12},
  {...item,name:'Elsewhere',parcel:'b'},{...item,name:'Above',floor:2}];
 const boards=shopBoards([shop],shops,1);
 assert.equal(boards.length,6);
 assert.deepEqual(new Set(boards.map(b=>b.name)),new Set([item.name,'Second']));
 assert.equal(new Set(boards.map(b=>[b.wall.nx,b.wall.ny].join(','))).size,4);
 assert.equal(shopBoards([shop],shops,4).length,1);
 assert.equal(shopBoards([shop,{...shop}],shops,1).length,0);
 assert.equal(shopBoards([shop],[{...item,name:''}],1).length,0);
});
