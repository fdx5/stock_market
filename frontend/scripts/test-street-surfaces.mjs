import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
import * as THREE from 'three';

function load(name,extra={}){
 const text=readFileSync(new URL('../src/components/'+name,import.meta.url),'utf8').replace(/^import .*\r?\n/gm,'');
 const module={exports:{}};vm.runInNewContext(transformSync(text,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,THREE,performance,gridNormals(){},...extra});return module.exports;
}
const {syncGroundRelief,drapeRoadSurface}=load('roadDrape.ts');
const {excludeSurface}=load('surfaceExclusion.ts');
const {seaOutsideBox}=load('coastGeometry.ts');
const {cutSceneSurface,clipSceneStreetBox}=load('surfaceCutClient.ts',{sceneWork:()=>null,excludeSurface,seaOutsideBox});
const {packRings}=load('nearBuildingTargets.ts');
const tracks=load('sidewalkTracks.ts');
const {cutTileStreets,streetTransfer,packStreet}=load('tileStreetCut.ts',{excludeSurface,packRings,...tracks});
const {fitTileStreetSurfaces}=load('tileStreetSurfaces.ts',{sceneWork:()=>null,cutTileStreets,streetTransfer});
const {anchoredTerrainHeight}=load('terrainGrid.ts');
const go=async()=>true;
const rectangle=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];

test('worker surface bounds are reused exactly without another vertex scan on the drawing thread',async()=>{
 const source=new THREE.BoxGeometry(20,8,12).translate(7,4,-3);source.computeBoundingSphere();
 const expected=source.boundingSphere.clone(),b=expected;
 const result={attributes:Object.entries(source.attributes).map(([name,a])=>({name,size:a.itemSize,array:a.array})),index:source.index.array,sphere:[b.center.x,b.center.y,b.center.z,b.radius]};
 const api=load('surfaceCutClient.ts',{sceneWork:()=>Promise.resolve(result),excludeSurface,seaOutsideBox});
 const target=new THREE.BufferGeometry();target.computeBoundingSphere=()=>{throw Error('main-thread vertex scan');};
 await api.cutSceneSurface(target,[rectangle(-1,-1,1,1)],go);
 assert.ok(target.boundingSphere.equals(expected));assert.equal(target.attributes.position.array,source.attributes.position.array);
 assert.equal(target.index.array,source.index.array);
});
test('paving reuses exact repeated heights within a build, yields on long runs and refreshes the next build',async()=>{
 const text=readFileSync(new URL('../src/components/sceneSidewalk.ts',import.meta.url),'utf8'),code=text.slice(text.indexOf('export async function sidewalkGeometry'),text.indexOf('/** Street trees:'));
 let clock=0,frames=0,calls=0,base=2;const points=new Set(),module={exports:{}};
 vm.runInNewContext(transformSync(code,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,THREE,PAVER_STYLES:['stretcher','herringbone','granite','basket'],KERB_H:.15,performance:{now:()=>clock+=4},frameSlice:async()=>{frames++;},paintedTexture:async()=>new THREE.Texture(),roadLevel:()=>0,
  roadHeight:(_r,_t,x,y)=>{calls++;points.add(x+','+y);return base+x*.01;},runPt:(r,i,off)=>[r.cx[i]+r.nx[i]*r.side*off,r.cy[i]+r.ny[i]*r.side*off]});
 const n=40,run={road:0,sourceRoad:{},side:1,half:4,width:3,cx:Float32Array.from({length:n},(_,i)=>i*2),cy:new Float32Array(n),nx:new Float32Array(n),ny:new Float32Array(n).fill(1),cum:Float32Array.from({length:n},(_,i)=>i*2)};
 const first=await module.exports.buildSidewalks([run],{at:()=>0},[]);assert.equal(calls,points.size);assert.ok(frames>1);
 let paving=first.group.children.find(m=>m.name.startsWith('paving ')),p=paving.geometry.attributes.position;for(let i=0;i<p.count;i++)assert.ok(Math.abs(p.getY(i)-(base+p.getX(i)*.01+.15))<1e-5);
 first.dispose();base=12;const second=await module.exports.buildSidewalks([run],{at:()=>0},[]);paving=second.group.children.find(m=>m.name.startsWith('paving '));assert.ok(paving.geometry.attributes.position.getY(0)>12);second.dispose();
});
test('streamed terrain agrees with the departure grade at its boundary and returns smoothly to DEM within 128 metres',()=>{
 const n=501,cell=4,R=1000,anchor={h:Float32Array.from({length:n*n},(_,k)=>8+((k%n)*cell-R)*.01),n,cell,R,half:680};
 for(const x of [679.99,680,680.01,700])assert.ok(Math.abs(anchoredTerrainHeight(anchor,x,0,25)-(8+x*.01))<1e-5);
 assert.equal(anchoredTerrainHeight(anchor,808,0,25),25);assert.equal(anchoredTerrainHeight(anchor,900,0,25),25);
 let previous=anchoredTerrainHeight(anchor,712,0,25);for(let x=713;x<=808;x++){const z=anchoredTerrainHeight(anchor,x,0,25);assert.ok(z>=previous&&z-previous<.2);previous=z;}
 assert.equal(anchoredTerrainHeight(undefined,0,0,25),25);
});
function ground(){const g=new THREE.PlaneGeometry(4,4);g.userData.grid={xs:new Float64Array([-2,2]),ys:new Float64Array([2,-2])};return g;}
test('late road grading reaches a clipped drone ground copy on the exact DEM triangles, without refilling water',async()=>{
 const source=ground(),p=source.attributes.position;[4,0,0,4].forEach((z,i)=>p.setZ(i,z));
 const visible=new THREE.BufferGeometry();visible.setAttribute('position',new THREE.Float32BufferAttribute([0,0,10,1,1,10,0,0,-3],3));
 await syncGroundRelief(source,visible,go);assert.deepEqual(Array.from(visible.attributes.position.array),[0,0,0,1,1,0,0,0,-3]);
 const saved=visible.attributes.position.array.slice();await syncGroundRelief(source,visible,go);assert.deepEqual(visible.attributes.position.array,saved);
 source.dispose();visible.dispose();
});
test('cancelled ground synchronization leaves the visible copy intact',async()=>{
 const source=ground(),visible=source.clone(),p=visible.attributes.position;p.setZ(0,50);const saved=p.array.slice();
 await syncGroundRelief(source,visible,async()=>false);assert.deepEqual(p.array,saved);source.dispose();visible.dispose();
});
test('indexed paving drapes onto exact terrain while preserving its UVs, colours and vertical kerbs',async()=>{
 const terrain=ground();[4,0,0,4].forEach((z,i)=>terrain.attributes.position.setZ(i,z));
 const paving=new THREE.PlaneGeometry(3,3).rotateX(-Math.PI/2),p=paving.attributes.position;
 paving.setIndex([0,2,3,0,3,1]);
 paving.setAttribute('color',new THREE.Float32BufferAttribute(Array.from({length:p.count},(_,i)=>[p.getX(i)/4+.5,-p.getZ(i)/4+.5,.3]).flat(),3));
 await drapeRoadSurface(paving,terrain,go,.17);
 assert.equal(paving.index,null);assert.ok(paving.attributes.position.count>6);
 for(const a of Object.values(paving.attributes))assert.equal(a.count,paving.attributes.position.count);
 const out=paving.attributes.position,uv=paving.attributes.uv,c=paving.attributes.color;
 for(let i=0;i<out.count;i++){assert.ok(Math.abs(uv.getX(i)-(out.getX(i)/3+.5))<1e-6);assert.ok(Math.abs(uv.getY(i)-(-out.getZ(i)/3+.5))<1e-6);assert.ok(Math.abs(c.getX(i)-(out.getX(i)/4+.5))<1e-6);}
 const kerb=new THREE.BufferGeometry();const values=[-1,.2,0,1,.2,0,1,.35,0,-1,.2,0,1,.35,0,-1,.35,0];kerb.setAttribute('position',new THREE.Float32BufferAttribute(values,3));
 await drapeRoadSurface(kerb,terrain,go,.17);assert.deepEqual(Array.from(kerb.attributes.position.array),values.map(Math.fround));
 terrain.dispose();paving.dispose();kerb.dispose();
});
test('a confirmed elevated pavement keeps its profile even under hillside terrain',async()=>{
 const terrain=ground();for(let i=0;i<4;i++)terrain.attributes.position.setZ(i,30);
 const paving=new THREE.PlaneGeometry(3,3).rotateX(-Math.PI/2).translate(0,5,0);paving.setAttribute('roadLevel',new THREE.Float32BufferAttribute([1,1,1,1],1));
 await drapeRoadSurface(paving,terrain,go,.17);const p=paving.attributes.position;for(let i=0;i<p.count;i++)assert.equal(p.getY(i),5);terrain.dispose();paving.dispose();
});
test('exact exclusion supports streamed z-up coordinates and preserves vertex attributes',async()=>{
 const g=new THREE.PlaneGeometry(10,10);await excludeSurface(g,[rectangle(-2,-2,2,2)],go,true);
 const p=g.attributes.position;let area=0;for(let i=0;i<p.count;i+=3)area+=Math.abs((p.getX(i+1)-p.getX(i))*(p.getY(i+2)-p.getY(i))-(p.getY(i+1)-p.getY(i))*(p.getX(i+2)-p.getX(i)))/2;
 assert.ok(Math.abs(area-84)<1e-6);assert.equal(g.attributes.uv.count,p.count);g.dispose();
});
test('a vertical kerb crossing a carriageway is clipped but a kerb on its boundary remains',async()=>{
 const make=y=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-5,y,0,5,y,0,5,y,.15,-5,y,0,5,y,.15,-5,y,.15],3));return g;};
 const crossing=make(0);await excludeSurface(crossing,[rectangle(-2,-2,2,2)],go,true);
 const p=crossing.attributes.position;for(let i=0;i<p.count;i+=3){const x=(p.getX(i)+p.getX(i+1)+p.getX(i+2))/3;assert.ok(Math.abs(x)>=2-1e-6);}
 const boundary=make(2),saved=boundary.attributes.position;await excludeSurface(boundary,[rectangle(-2,-2,2,2)],go,true);assert.equal(boundary.attributes.position,saved);crossing.dispose();boundary.dispose();
});
function surface(x0,y0,x1,y1,z=0){const g=new THREE.PlaneGeometry(x1-x0,y1-y0).translate((x0+x1)/2,(y0+y1)/2,z),p=g.attributes.position.array;const a={position:p,normal:g.attributes.normal.array,index:new Uint32Array(g.index.array),level:new Float32Array(p.length/3)};g.dispose();return a;}
test('departure road and bridge width clips to the ground square with UVs, profiles and levels preserved',async()=>{
 const g=new THREE.PlaneGeometry(20,20).rotateX(-Math.PI/2).translate(0,7,0).toNonIndexed();
 g.setAttribute('roadLevel',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(1),1));
 g.setAttribute('roadProfile',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(17),1));
 await clipSceneStreetBox(g,[-4,-3,4,3],go);assert.equal(g.index,null,'consecutive asphalt remains eligible for the WASM road BVH');const p=g.attributes.position,uv=g.attributes.uv;
 for(let i=0;i<p.count;i++){assert.ok(Math.abs(p.getX(i))<=4.0001&&Math.abs(p.getZ(i))<=3.0001);assert.equal(p.getY(i),7);assert.equal(g.attributes.roadProfile.getX(i),17);assert.equal(g.attributes.roadLevel.getX(i),1);assert.ok(Math.abs(uv.getX(i)-(p.getX(i)/20+.5))<1e-6);}
 g.dispose();
});
test('departure boundary clipping retains the vertical kerb face and its fifteen centimetre rise',async()=>{
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-5,0,0,5,0,0,5,.15,0,-5,0,0,5,.15,0,-5,.15,0],3));
 await clipSceneStreetBox(g,[-2,-2,2,2],go);const p=g.attributes.position;assert.ok(p.count>=6);let low=Infinity,high=-Infinity;
 for(let i=0;i<p.count;i++){assert.ok(Math.abs(p.getX(i))<=2.0001);low=Math.min(low,p.getY(i));high=Math.max(high,p.getY(i));}assert.ok(Math.abs(high-low-.15)<1e-6);g.dispose();
});
test('streamed asphalt, paint and paving share exact building and carriageway exclusions',async()=>{
 const roads={surface:surface(-20,-4,20,4),marks:{...surface(-20,-.1,20,.1,.03),color:new Float32Array(12).fill(1)},marksFar:null,walks:surface(-20,-8,20,8,.15)};
 const building=rectangle(-2,-2,2,2),guard=await fitTileStreetSurfaces(roads,[building],go);
 assert.ok(guard.ends.length>2);
 for(const s of [roads.surface,roads.marks,roads.walks]){const p=s.position;for(let k=0;k<s.index.length;k+=3){const ids=Array.from(s.index.subarray(k,k+3)),x=ids.reduce((a,i)=>a+p[i*3]/3,0),y=ids.reduce((a,i)=>a+p[i*3+1]/3,0);assert.ok(!(Math.abs(x)<2-1e-6&&Math.abs(y)<2-1e-6));if(s===roads.walks)assert.ok(Math.abs(y)>=4-1e-6);}}
 assert.equal(roads.marks.color.length,roads.marks.position.length);
});

test('a streamed tile fits its streets in one worker job, its arrays handed over, not copied',async()=>{
 const roads={surface:surface(-20,-4,20,4),marks:{...surface(-20,-.1,20,.1,.03),color:new Float32Array(12).fill(1)},marksFar:null,walks:surface(-20,-8,20,8,.15)};
 const building=rectangle(-2,-2,2,2),jobs=[];
 const worker=(op,args,transfer)=>{jobs.push({op,transfer});return cutTileStreets(args,go);};
 const api=load('tileStreetSurfaces.ts',{sceneWork:worker,cutTileStreets,streetTransfer});
 const guard=await api.fitTileStreetSurfaces(roads,[building],go);
 assert.equal(jobs.length,1);assert.equal(jobs[0].op,'tileStreets');
 assert.ok(jobs[0].transfer.length>=8,'every surface array is transferred');
 assert.ok(guard.ends.length>2);
 for(const s of [roads.surface,roads.marks,roads.walks]){const p=s.position;for(let k=0;k<s.index.length;k+=3){const ids=Array.from(s.index.subarray(k,k+3)),x=ids.reduce((a,i)=>a+p[i*3]/3,0),y=ids.reduce((a,i)=>a+p[i*3+1]/3,0);assert.ok(!(Math.abs(x)<2-1e-6&&Math.abs(y)<2-1e-6));if(s===roads.walks)assert.ok(Math.abs(y)>=4-1e-6);}}
 const failed=load('tileStreetSurfaces.ts',{sceneWork:()=>Promise.reject(Error('worker failed')),cutTileStreets,streetTransfer});
 assert.equal(await failed.fitTileStreetSurfaces({...roads},[building],go),null,'a failed worker fails the tile (it is tried again)');
});

test('worker grades irregular clipped triangles without changing indices, UVs or sunk shoreline',async()=>{
 let post;
 const self={postMessage:(v,transfer)=>{post=structuredClone(v,{transfer});}};
 load('coastGeometryWorker.ts',{self,syncGroundRelief});
 const source=new THREE.PlaneGeometry(4,4,2,2);
 const xs=new Float64Array([-2,.5,2]),ys=new Float64Array([2,.2,-2]);
 source.userData.grid={xs,ys};
 for(let i=0;i<9;i++){
   source.attributes.position.setXYZ(i,xs[i%3],ys[Math.floor(i/3)],i);
   source.attributes.normal.setXYZ(i,i/10,1-i/20,i/20);
 }
 const visible=new THREE.BufferGeometry();
 visible.setAttribute('position',new THREE.Float32BufferAttribute([-.75,1.1,10,2,-2,10,.5,.2,10,1.25,-.9,10,-1,1,-3],3));
 visible.setAttribute('normal',new THREE.Float32BufferAttribute(new Float32Array(15),3));
 const uv=new THREE.Float32BufferAttribute(new Float32Array(10),2);
 visible.setAttribute('uv',uv);visible.setIndex([0,1,2]);const index=visible.index;
 class SceneWorkerPool{async run(job){
   await self.onmessage({data:structuredClone({...job,id:1})});
   return post;
 }}
 const {CoastGeometryJobs}=load('coastGeometryJobs.ts',{SceneWorkerPool,Float32Array});
 const jobs=new CoastGeometryJobs(),sig=new AbortController().signal;
 assert.equal(await jobs.relief(source,visible,sig),true);
 assert.equal(visible.index,index);assert.equal(visible.attributes.uv,uv);
 const {position:p,normal:n}=visible.attributes;
 for(const [i,expected] of [2,8,4,6,-3].entries())assert.ok(Math.abs(p.getZ(i)-expected)<1e-5);
 assert.ok(Math.abs(n.getX(3)-.6)<1e-5);
 assert.ok(visible.boundingSphere.radius>0);assert.equal(p.version,1);
 assert.ok(await jobs.relief(source,visible,sig));assert.equal(p.version,1);
 const wait=jobs.relief(source,visible,sig);
 p.setZ(0,-8);p.needsUpdate=true;
 assert.equal(await wait,false);
 assert.equal(p.getZ(0),-8);
 source.dispose();visible.dispose();
});

test('a fitted street keeps UV material IDs and lateral metres after a building cut',async()=>{
 const base=surface(-20,-4,20,4),tag=-32*720-1;
 const uv=new Float32Array(base.position.length/3*2);
 for(let i=0;i<uv.length/2;i++){uv[2*i]=base.position[3*i+1]/8;uv[2*i+1]=tag;}
 const roads={surface:{...base,uv},walks:null,marks:null,marksFar:null};
 assert.ok(streetTransfer([roads.surface]).includes(uv.buffer));
 assert.ok(await fitTileStreetSurfaces(roads,[rectangle(-2,-1,2,1)],go));
 const fitted=roads.surface;
 assert.equal(fitted.uv.length,fitted.position.length/3*2);
 assert.ok(fitted.uv.length>uv.length);
 for(let i=0;i<fitted.uv.length/2;i++){
  assert.equal(fitted.uv[2*i+1],tag);
  assert.ok(Math.abs(fitted.uv[2*i]-fitted.position[3*i+1]/8)<1e-6);
 }
});

test('departure ground seals all four sides of its DEM only, with original UVs and outward winding',()=>{
 const matrix=new THREE.Matrix4().makeRotationX(-Math.PI/2);
 for(const segments of [4,5]) {
   const g=new THREE.PlaneGeometry(40,40,segments,segments);
   const original=g.attributes.position.array.slice();
   const box=[-10,-10,10,10], flat=seaOutsideBox(g,box,matrix,true);
   const cut=seaOutsideBox(g,box,matrix,true,false,4);
   const p=cut.attributes.position,uv=cut.attributes.uv;
   let area=0,side=0;
   for(let i=0;i<cut.index.count;i+=3) {
     const points=[0,1,2].map(j=>{
       const k=cut.index.getX(i+j),v=new THREE.Vector3().fromBufferAttribute(p,k);
       assert.ok(Math.abs((v.x+20)/40-uv.getX(k))<1e-5);
       assert.ok(Math.abs((v.y+20)/40-uv.getY(k))<1e-5);
       assert.ok(v.z===0 || v.z===-4);
       return v;
     });
     const [a,b,c]=points;
     const n=b.clone().sub(a).cross(c.clone().sub(a));
     if(points.some(v=>v.z<0)){
       assert.ok(n.x*a.x+n.y*a.y>0,'lip faces the approaching camera');
       side+=n.length()/2;
     }else area+=n.z/2;
   }
   assert.ok(Math.abs(area-400)<.001);
   assert.ok(Math.abs(side-320)<.001);
   assert.ok(flat.attributes.position.array.every((v,i)=>i%3!==2 || v===0));
   assert.deepEqual(g.attributes.position.array,original);
 }
});

test('fill terrain out to the actual tile seam without losing near samples or the horizon',()=>{
 const {groundAxis}=load('groundGeometry.ts',{gridNormals(){}});
 for(const T of [345,414,609,676,710,917]){
   const original=groundAxis(T,8400,320),dense=groundAxis(T,8400,320,680);
   assert.equal(original.length,321);
   assert.equal(dense.at(-1),original.at(-1));assert.equal(dense[0],original[0]);
   assert.ok(dense.includes(-680)&&dense.includes(680));
   assert.ok(dense.length<=412);
   for(let i=1;i<dense.length;i++) {
     const x=dense[i],prev=dense[i-1];
     assert.ok(x>prev);
     if(x<=680 && prev>=-680)assert.ok(x-prev<=8.02);
   }
   for(const x of original)if(Math.abs(x)<Math.min(680,T)-.01)
     assert.ok(dense.includes(x));
 }
});

test('departure river bed keeps terrain below the bed, offsets and soft banks identical in slices',()=>{
 const {lowerDepartureBed}=load('departureBed.ts');
 const field={wet:x=>x<=0,level:()=>3,shore:x=>-Math.min(0,x)};
 const original=new Float32Array([-12,0,9, -2,0,-6, 1,0,1.2, 2,0,5, 8,0,3]);
 const all=original.slice(),pieces=original.slice();
 assert.equal(lowerDepartureBed(all,field,2),true);
 for(let k=0;k<5;k++)lowerDepartureBed(pieces,field,2,k,k+1);
 assert.deepEqual(pieces,all);
 assert.ok(Math.abs(all[2]+1.15)<.0001);
 assert.equal(all[5],-6);
 assert.ok(Math.abs(all[8]-.925)<.0001);
 assert.equal(all[11],5);assert.equal(all[14],3);
 assert.equal(lowerDepartureBed(original,{...field,wet:()=>false},0),false);
});
test('late bed worker cannot overwrite a fresh road grade, coast swap or cancelled session',async()=>{
 const {CoastGeometryJobs}=load('coastGeometryJobs.ts',{SceneWorkerPool:class{},Float32Array});
 const jobs=new CoastGeometryJobs();
 const g=new THREE.PlaneGeometry(4,4,1,1);
 const stop=new AbortController();
 let answer;
 jobs.pool.run=async job=>new Promise(resolve=>{
   job.position[2]=-3;
   answer=()=>resolve({attributes:{position:{array:job.position},normal:{array:new Float32Array(12)}},
     sphere:{x:0,y:0,z:0,radius:7}});
 });
 const request=()=>jobs.bed(g,{}, {},0,stop.signal);
 let result=request();
 g.attributes.position.needsUpdate=true;
 answer();assert.equal(await result,'stale');assert.equal(g.attributes.position.getZ(0),0);
 result=request();g.setAttribute('position',g.attributes.position.clone());
 answer();assert.equal(await result,'stale');
 result=request();answer();assert.equal(await result,'ready');
 assert.equal(g.attributes.position.getZ(0),-3);assert.equal(g.boundingSphere.radius,7);
 result=request();stop.abort();answer();assert.equal(await result,'stale');
 g.dispose();
});

test('final worker packing preserves every triangle corner, deck, hard edge and paint seam bit for bit',()=>{
 const n=180;
 const src={position:new Float32Array(n*3),normal:new Float32Array(n*3),color:new Float32Array(n*3),
    uv:new Float32Array(n*2),level:new Float32Array(n),index:Uint32Array.from({length:n},(_,i)=>n-1-i)};
 for(let i=0;i<n;i++){
  src.position.set([i%3,0,.04],3*i);
  src.normal.set([0,0,1],3*i);
  if(i%9===0)src.color[i*3]=.98;
  if(i%7===0)src.uv[i*2+1]=11;
  if(i%11===0)src.level[i]=2;
  if(i%13===0)src.normal[i*3+2]=-1;
  if(i%17===0)src.position[i*3+1]=-0;
 }
 const out=packStreet(src);
 assert.ok(out.position.length<src.position.length/2);
 assert.equal(out.index.length,src.index.length);
 assert.equal(out.index.BYTES_PER_ELEMENT,2);
 for(const [key,size] of Object.entries({position:3,normal:3,color:3,level:1,uv:2})){
  for(let i=0;i<n;i++)for(let k=0;k<size;k++){
   assert.equal(out[key][out.index[i]*size+k],src[key][src.index[i]*size+k]);
  }
 }
 assert.equal(packStreet(null),null);
});

test('large road tiles never truncate a high index',()=>{
 const n=66000;
 const position=Float32Array.from({length:n*3},(_,i)=>i);
 const out=packStreet({position,normal:new Float32Array(n*3),index:Uint32Array.of(0,65535,n-1)});
 assert.equal(out.index.BYTES_PER_ELEMENT,4);
 assert.equal(out.index[2],n-1);
});

test('grates track both graded walks and the kerb survives submillimetre road clipping',async()=>{
 const {sidewalkGeometry}=load('sceneSidewalk.ts',{
   require:id=>{assert.equal(id,'./footprintIndex');return {};},
   PAVER_STYLES:['grey','red','granite','basket'],roadLevel:r=>r.level,
   roadHeight:(_road,_terrain,x)=>2+.09*x,frameSlice:async()=>{}
 });
 const edge=4.00000015;
 const run={road:3,half:edge,width:3,cx:[0,2,4,6,8],cy:[0,0,0,0,0],
   nx:[0,0,0,0,0],ny:[1,1,1,1,1],cum:[0,2,4,6,8],sourceRoad:{level:0}};
 const parts=await sidewalkGeometry([{...run,side:1},{...run,side:-1}],
   {at:()=>-9},[[4,edge+.8,3],[4,-edge-.8,3],[6,edge+.8,9]]);
 const g=parts.find(p=>p.kind===-2).geo;
 await excludeSurface(g,[rectangle(-1,-edge,9,edge),rectangle(6.5,-9,7.5,9)],go);
 const {position:p,uv,normal}=g.attributes;
 assert.equal(uv.count,p.count);
 const front=[0,0],grate=[0,0];
 for(let i=0;i<p.count;i+=3){
   const s=p.getZ(i)>0?1:0;
   const ix=[i,i+1,i+2];
   if(uv.getY(i)>1){
     for(const j of ix){
       assert.ok(Math.abs(p.getY(j)-(2+.09*p.getX(j)+.158))<1e-5);
       assert.ok(Math.abs(p.getX(j)-4-uv.getX(j))<1e-5,'same root and phase on either side of a segment boundary');
       assert.ok(Math.abs(p.getZ(j))>edge+.22&&Math.abs(p.getZ(j))<edge+1.65);
     }
     grate[s]++;
   }
   if(Math.abs(normal.getZ(i))>.99&&Math.abs(p.getZ(i))<edge+.02){
     assert.equal(Math.sign(normal.getZ(i)),s?-1:1);
     assert.ok(ix.every(j=>p.getX(j)<=6.50001||p.getX(j)>=7.49999));
     const a=new THREE.Vector3().fromBufferAttribute(p,i);
     const b=new THREE.Vector3().fromBufferAttribute(p,i+1);
     const c=new THREE.Vector3().fromBufferAttribute(p,i+2);
     front[s]+=b.sub(a).cross(c.sub(a)).length()/2;
   }
 }
 assert.deepEqual(grate,[4,4]);
 for(const area of front)assert.ok(Math.abs(area-7*.234)<1e-4,'complete return except at the crossing');
 parts.forEach(part=>part.geo.dispose());
});


test('pedestrians turn at an asphalt gap even when the source centreline spans both sides',async()=>{
 const {sidewalkTracks,unpackTracks}=tracks;
 const [long]=unpackTracks(new Float32Array([2,-20,0,20,0]));
 const rectangle=(a,b,w=1,z=0)=>({
  position:new Float32Array([a,-w,a*.05,b,-w,b*.05,b,w,b*.05,a,w,a*.05]),
  index:new Uint32Array([0,1,2,0,2,3]),level:new Float32Array(4).fill(z),zUp:true
 });
 const fit=sidewalkTracks([long],[rectangle(-20,-.125),rectangle(.125,20),rectangle(-1,1,2,1)]);
 assert.equal(fit.length,2,'even a narrow cut is not bridged by an overhead pavement');
 assert.equal(fit[0].xs.at(-1),-.125);
 assert.equal(fit[1].xs[0],.125);
 for(const part of fit)for(let j=0;j<part.xs.length;j++){
  assert.ok(Math.abs(part.heights[j]-part.xs[j]*.05)<.0001);
  assert.equal(part.closed,false);
 }
 assert.equal(sidewalkTracks([long],[rectangle(-20,20,.7)]).length,0,'reserve room for shoulders');
 const ground=rectangle(-20,20);
 ground.zUp=false;
 for(let i=0;i<ground.position.length;i+=3){
  const v=ground.position[i+1];
  ground.position[i+1]=ground.position[i+2];ground.position[i+2]=-v;
 }
 const paths=sidewalkTracks([long],[ground]);
 assert.equal(paths.length,1);
 assert.equal(paths[0].heights.at(-1),1);
});
test('bridge paving only covers the median up to the neighbouring sloped traffic lane, never another level',async()=>{
 const slab=(x0,x1,w,z)=>{
  const xyz=[[x0,-w],[x1,-w],[x1,w],[x0,w]];
  return {position:Float32Array.from(xyz.flatMap(([x,y])=>[x,y,z+.09*x])),
   uv:Float32Array.from(xyz.flatMap(([x,y])=>[y+w,x+40])),
   normal:Float32Array.from(xyz.flatMap(()=>[0,0,1])),index:Uint16Array.of(0,1,2,0,2,3),level:new Float32Array(4).fill(1)};
 };
 for(const dz of [0,4,-4]){
  const data=await cutTileStreets({surface:slab(-3,3,3,14),walks:slab(-40,40,1.5,14.15+dz),
   marks:null,marksFar:null,walkPaths:Float32Array.of(2,-40,0,40,0),buildings:[rectangle(8,-2,14,2)]},go);
  const {position:p,index:idx,uv}=data.walks;
  assert.equal(data.tracks.length,0,'do not project a ground-level pedestrian route onto the elevated median');
  let area=0;
  for(let i=0;i<idx.length;i+=3){
   const [a,b,c]=Array.from(idx.slice(i,i+3),id=>id*3);
   area+=Math.abs((p[b]-p[a])*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(p[c]-p[a]))/2;
   if(!dz)assert.ok(Math.max(p[a],p[b],p[c])<=-2.999||Math.min(p[a],p[b],p[c])>=2.999);
  }
  assert.ok(Math.abs(area-(dz?240:222))<.0001);
  for(let k=0;k<p.length/3;k++)assert.ok(Math.abs(uv[2*k+1]-p[3*k]-40)<.0001);
 }
});
test('streamed NPC routes follow the final paving after footprint and road exclusion',async()=>{
 const quad=(a,b,w)=>({position:new Float32Array([a,-w,0,b,-w,0,b,w,0,a,w,0]),
  normal:new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]),index:new Uint32Array([0,1,2,0,2,3])});
 const data=await cutTileStreets({surface:quad(-2,2,3),walks:quad(-40,40,1.5),
  marks:null,marksFar:null,walkPaths:new Float32Array([2,-40,0,40,0]),
  buildings:[[[18,-2],[21,-2],[21,2],[18,2]]]},async()=>true);
 assert.equal(data.tracks.length,3);
 for(const path of data.tracks){
  for(let j=1;j<path.xs.length;j++){
   const a=path.xs[j-1],b=path.xs[j];
   assert.ok(b<=-1.999||a>=1.999);
   assert.ok(b<=18.001||a>=20.999);
  }
 }
});
