import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {transformSync} from 'esbuild';
function functionSource(file,name){const text=readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8'),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);return ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).getText(ast).replace(/^export /,'');}
const source=functionSource('expresswayDecks.ts','supplementExpresswayDecks')+'\n'+functionSource('streetCrosswalks.ts','crossingMatcher')+'\n'+functionSource('roadCorridors.ts','roadCorridorRules')+'\n'+functionSource('surfaceGeometry.ts','surfaceGeometryRules')+'\n'+functionSource('roadGroundGrade.ts','groundRoadGrade')+'\n'+functionSource('bridgeDecks.ts','chainDeckRoads')+'\n'+functionSource('roadApproaches.ts','roadApproachHeight')+'\n'+functionSource('terrainSurfaceClearance.ts','terrainSurfaceClearance')+'\n'+functionSource('roadLinkFallback.ts','linkFallbackRoads')+'\n'+functionSource('droneRoads.ts','roadWorkerMain');
const lat=37,lon=127,kx=111320*Math.cos(lat*Math.PI/180),ky=110540;
const feature=(id,line,props)=>({id,properties:props,geometry:{type:'LineString',coordinates:line.map(([x,y])=>[lon+x/kx,lat+y/ky])}});
const road=(line,width=12)=>feature('road',line,{rvwd:width,rdln:Math.floor(width/3.3)});
const link=(id,line,type)=>feature(id,line,{rd_type_h:type});
const grid=(height=()=>0)=>{const n=251,R=500,cell=4;return {n,R,cell,ox:0,oy:0,h:Float32Array.from({length:n*n},(_,k)=>height((k%n)*cell-R,Math.floor(k/n)*cell-R))};};
async function run(roads,links=[],box=[-100,-100,100,100],g=grid(),options={}){
  let out,calls=0;const self={__roadRules:null,postMessage:v=>out=v};
  const scope={self,performance,setTimeout,AbortSignal,fetch:async()=>({ok:true,json:async()=>options.osm??({crossings:[]})}),importScripts:url=>{calls++;if(options.fail)throw Error('unavailable');const cb=url==='roads'?'roadCb':url==='rivers'?'riverCb':'linkCb';self[cb]({response:{status:options.rejectFirst&&calls===1?'ERROR':'OK',result:{featureCollection:{features:url==='roads'?roads:url==='rivers'?(options.riverFeatures??[]):links}}}});}};
  vm.runInNewContext(transformSync(source+'\nself.__motorway=supplementExpresswayDecks;self.__crossingMatcher=crossingMatcher;self.__corridors=roadCorridorRules();self.__roadRules=surfaceGeometryRules();self.__groundGrade=groundRoadGrade();self.__chainDecks=chainDeckRoads;self.__approachHeight=roadApproachHeight;self.__terrainClearance=terrainSurfaceClearance();self.__linkFallback=linkFallbackRoads;roadWorkerMain();',{loader:'ts'}).code,scope);
  // A real Worker receives a structured clone. Its terrain cutting must not
  // mutate the caller's fixture or the next direction/tile's input DEM.
  await self.onmessage({data:structuredClone({urls:['roads'],linkUrls:['links'],riverUrls:options.riverFeatures?['rivers']:[],lat,lon,box,grid:g,wide:g,...options})});return {out,calls};
}
const near=(a,b,t=.0005)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
test('streamed ground roads use the same registered building clearance as the initial scene',async()=>{
 const building=[[-20,10],[20,10],[20,30],[-20,30]],r=road([[-150,0],[150,0]],24);r.properties.rdln=2;
 const {out}=await run([r],[],undefined,grid(),{footprints:[building]});assert.ok(out?.surface);
 const p=out.surface.position;for(let i=0;i<p.length;i+=3)assert.ok(Math.abs(p[i+1])<=9.751,'asphalt narrows to the proven physical clearance');
 const bridge=(await run([r],[link('b',[[-300,0],[300,0]],'교량')],undefined,grid(),{footprints:[building]})).out;
 assert.ok(bridge?.surface&&bridge.bridges>0);assert.ok(Array.from(bridge.surface.position).some((v,i)=>i%3===1&&Math.abs(v)>10));
});
test('streamed paving clears saddle terrain and keeps each vertical kerb exactly fifteen centimetres high',async()=>{
 const g=grid((x,y)=>(Math.round(x/4)+Math.round(y/4))%2===0?3:0),{out}=await run([road([[-150,-30],[150,30]],24)],[],undefined,g);
 assert.ok(out?.walks);const {position:p,index:ix}=out.walks;let tops=0,kerbs=0;
 const ground=(x,y)=>{const gx=(x+g.R)/g.cell,gy=(y+g.R)/g.cell,i=Math.floor(gx),j=Math.floor(gy),fx=gx-i,fy=gy-j,a=j*g.n+i,b=a+1,c=a+g.n,d=c+1,h=out.ground;return fx>=fy?h[a]*(1-fx)+h[b]*(fx-fy)+h[d]*fy:h[a]*(1-fy)+h[d]*fx+h[c]*(fy-fx);};
 for(let k=0;k<ix.length;k+=3){const ids=Array.from(ix.subarray(k,k+3)),a=ids.map(i=>[p[i*3],p[i*3+1],p[i*3+2]]),area=(a[1][0]-a[0][0])*(a[2][1]-a[0][1])-(a[1][1]-a[0][1])*(a[2][0]-a[0][0]);
  if(Math.abs(area)<1e-6){for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)if(Math.hypot(a[i][0]-a[j][0],a[i][1]-a[j][1])<1e-6){const h=Math.abs(a[i][2]-a[j][2]);assert.ok(h<=.15001);if(h>.14999)kerbs++;}}
  else {tops++;for(const w of [[1/3,1/3,1/3],[.6,.2,.2],[.2,.6,.2],[.2,.2,.6]]){const q=[0,1,2].map(k=>a.reduce((s,p,i)=>s+p[k]*w[i],0));assert.ok(q.every(Number.isFinite));assert.ok(q[2]>=ground(q[0],q[1])+.1699);}}
 }assert.ok(tops>20&&kerbs>20);
});
test('paving joints follow physical distance through ground cuts, vertical kerbs and adjacent tiles',async()=>{
 const r=road([[-150,0],[150,0]],24);
 for(const box of [[-100,-100,0,100],[0,-100,100,100]]){
  const {out}=await run([r],[],box);
  const {position:p,uv}=out.walks;
  assert.equal(uv.length*3,p.length*2);
  let side=0,top=0;
  for(let i=0;i<p.length/3;i++){
   assert.ok(Math.abs(uv[2*i+1]-(150+p[3*i]))<.001,'continuous chainage');
   if(uv[i*2]<-.001)side++;
   else {top++;assert.ok(Math.abs(uv[2*i]-(Math.abs(p[3*i+1])-12))<.001);}
  }
  assert.ok(side>0&&top>0);
 }
});
test('road width crossing a tile boundary is complete even when its centreline lies outside that tile',async()=>{
 const box=[-100,-100,100,0],{out}=await run([road([[-150,10],[150,10]],24)],[],box);assert.ok(out?.surface);
 const p=out.surface.position;let low=Infinity,high=-Infinity;for(let k=0;k<p.length;k+=3){low=Math.min(low,p[k+1]);high=Math.max(high,p[k+1]);assert.ok(p[k]>=-100.0001&&p[k]<=100.0001);}
 near(low,-2);near(high,0);
});
test('adjacent tile surfaces and lanes stay inside their owner bounds and meet without a width gap',async()=>{
 const source=[road([[-180,-40],[20,0],[180,50]],24)],boxes=[[-100,-100,0,100],[0,-100,100,100]],outs=[];
 for(const box of boxes){const {out}=await run(source,[],box);outs.push(out);for(const key of ['surface','marks','walks','structure'])if(out[key]){const p=out[key].position;for(let k=0;k<p.length;k+=3)assert.ok(p[k]>=box[0]-.0001&&p[k]<=box[2]+.0001&&p[k+1]>=box[1]-.0001&&p[k+1]<=box[3]+.0001,key);}
  for(let k=0;k<out.lanes.length;){const n=out.lanes[k];for(let i=0;i<n;i++){const x=out.lanes[k+2+i*3],y=out.lanes[k+3+i*3];assert.ok(x>=box[0]-.0001&&x<=box[2]+.0001&&y>=box[1]-.0001&&y<=box[3]+.0001);}k+=2+n*3;}}
 const edges=outs.map(o=>{const p=o.surface.position,ys=[];for(let i=0;i<p.length;i+=3)if(Math.abs(p[i])<.0001)ys.push(p[i+1]);return [Math.min(...ys),Math.max(...ys)];});near(edges[0][0],edges[1][0],.001);near(edges[0][1],edges[1][1],.001);assert.ok(edges[0][1]-edges[0][0]>20);
});
test('ordinary terrain-following roads never generate blanket retaining walls',async()=>{
 const {out}=await run([road([[-150,0],[150,0]],12)],[],undefined,grid((x,y)=>x*.08+Math.sin(x/13)*2+y*.12));
 assert.ok(out.surface&&out.lanes.length);assert.equal(out.bridges,0);assert.equal(out.structure,null);
});
test('actual streamed worker clears rendered saddle terrain throughout pavement triangles, including junction interiors',async()=>{
 const g=grid((x,y)=>(Math.round(x/4)+Math.round(y/4))%2===0?3:0),{out}=await run([road([[-150,-30],[150,30]],24),road([[0,-150],[0,150]],18)],[],undefined,g);assert.ok(out.surface);
 const h=out.ground??g.h;
 const ground=(x,y)=>{const gx=(x+g.R)/g.cell,gy=(y+g.R)/g.cell,i=Math.floor(gx),j=Math.floor(gy),fx=gx-i,fy=gy-j,a=j*g.n+i,b=a+1,c=a+g.n,d=c+1;return fx>=fy?h[a]*(1-fx)+h[b]*(fx-fy)+h[d]*fy:h[a]*(1-fy)+h[d]*fx+h[c]*(fy-fx);};
 const s=out.surface;let checks=0;for(let k=0;k<s.index.length;k+=3){const ids=Array.from(s.index.subarray(k,k+3));for(const weights of [[1/3,1/3,1/3],[.6,.2,.2],[.2,.6,.2],[.2,.2,.6]]){const x=ids.reduce((v,id,i)=>v+s.position[id*3]*weights[i],0),y=ids.reduce((v,id,i)=>v+s.position[id*3+1]*weights[i],0),z=ids.reduce((v,id,i)=>v+s.position[id*3+2]*weights[i],0);assert.ok(z>=ground(x,y)+.0199,`buried at ${x},${y}`);checks++;}}
 assert.ok(checks>1000);for(const paint of [out.marks,out.marksFar])if(paint){assert.equal(paint.color.length,paint.position.length);assert.ok(paint.position.every(Number.isFinite));assert.equal(paint.level.length,paint.position.length/3);}
});
test('actual drone worker levels the carriageway across a slope with the same 8 cm lift as the initial view',async()=>{const {out}=await run([road([[-150,0],[150,0]],24)],[],undefined,grid((x,y)=>x*.03+y*.12));assert.ok(out.surface);const p=out.surface.position;for(let i=0;i<p.length;i+=3)near(p[i+2],p[i]*.03+.08);assert.ok(new Set(Array.from(p).filter((_,i)=>i%3===1).map(v=>v.toFixed(2))).size>5);});
test('neighbouring tiles share exact position, height and curve normal at their boundary',async()=>{const source=[road([[-180,-40],[20,0],[180,50]])],a=(await run(source,[],[-160,-100,0,100])).out,b=(await run(source,[],[0,-100,160,100])).out;const edges=o=>{const p=o.surface.position;const edges=[];for(let i=0;i<p.length;i+=3)if(Math.abs(p[i])<3)edges.push([p[i],p[i+1],p[i+2]].map(v=>v.toFixed(5)).join(','));return new Set(edges);};const ea=edges(a),eb=edges(b);assert.ok([...ea].filter(x=>eb.has(x)).length>=5);});
test('official bridge profile uses full-link bank heights and adds no artificial 7 m clearance',async()=>{const {out}=await run([road([[-150,0],[150,0]])],[link('bridge',[[-300,0],[300,0]],'교량')],undefined,grid((x)=>Math.abs(x)>250?10:0));assert.ok(out.bridges>0);for(let i=2;i<out.surface.position.length;i+=3)near(out.surface.position[i],10.08);});
test('water alone cannot reclassify a ground road as an elevated bridge',async()=>{const {out}=await run([road([[-150,0],[150,0]])],[],undefined,grid(),{sea:[[[-200,-200],[200,-200],[200,200],[-200,200]]],seaLevel:0});assert.equal(out.bridges,0);
  // (no structure, no 7 m: only kept out of the sea — 0.4 m over it, plus the paving's 8 cm)
  for(let i=2;i<out.surface.position.length;i+=3)near(out.surface.position[i],.48);});
test('the actual streamed worker raises wet-ended official bridge pavement and traffic to the same dry banks',async()=>{
 const {out}=await run([road([[-80,0],[80,0]])],[link('wet-ended',[[-80,0],[80,0]],'교량')],undefined,grid(x=>Math.abs(x)<160?-3:10),{sea:[[[-160,-200],[160,-200],[160,200],[-160,200]]],seaLevel:0});
 assert.ok(out.bridges>0);for(let i=2;i<out.surface.position.length;i+=3)near(out.surface.position[i],10.08);
 const v=out.lanes;for(let i=0;i<v.length;){const n=v[i];i+=2;for(let j=0;j<n;j++,i+=3)near(v[i+2],10.08);}
});
test('direction matching rejects a crossing overhead link',async()=>{const {out}=await run([road([[-150,0],[150,0]])],[link('over',[[-0,-200],[0,200]],'고가도로')]);
  // (the overhead link itself, absent from the centre lines, is drawn from the link: roadLinkFallback.ts)
  // the crossing ground road's lanes stay on the ground the whole way across
  let checked=0;for(let o=0;o<out.lanes.length;){const n=out.lanes[o];for(let i=0;i<n;i++){const x=out.lanes[o+2+i*3],y=out.lanes[o+3+i*3],z=out.lanes[o+4+i*3];if(Math.abs(y)<6&&Math.abs(x)<100){checked++;assert.ok(z<1,`ground lane lifted to ${z}`);}}o+=2+n*3;}assert.ok(checked>0);});
test('parallel ground metadata prevents borrowing a nearby elevated profile',async()=>{const {out}=await run([road([[-150,0],[150,0]])],[link('ground',[[-200,0],[200,0]],'일반도로'),link('over',[[-200,1],[200,1]],'고가도로')]);assert.equal(out.bridges,0);});
test('failed geography is reported as failure so the world retries instead of accepting an empty road',async()=>{const {out}=await run([road([[-150,0],[150,0]])],[],undefined,grid(),{fail:true});assert.equal(out,null);});
test('a temporary rejected geography response is retried successfully',async()=>{const {out,calls}=await run([road([[-150,0],[150,0]])],[],undefined,grid(),{rejectFirst:true});assert.ok(out.surface);assert.equal(calls,3);});
test('traffic lane heights follow the level carriageway rather than the sloping relief',async()=>{const {out}=await run([road([[-150,0],[150,0]],12)],[],undefined,grid((x,y)=>y*.1));const v=out.lanes;for(let i=0;i<v.length;){const n=v[i];i+=2;for(let j=0;j<n;j++,i+=3)near(v[i+2],.08);}});
test('all curved road, paint, sidewalk and structural arrays remain finite',async()=>{const {out}=await run([road([[-150,0],[0,0],[0,70],[100,70]],24)]);for(const key of ['surface','marks','structure','walks'])if(out[key])for(const a of Object.values(out[key]))assert.ok(a.every(Number.isFinite));});
test('streamed bridge shares the level bank carriageway and its longitudinal grade',async()=>{
 const roads=[road([[-100,2],[0,2]],8),{...road([[0,2],[300,2]],8),id:'bridge-road'}],links=[link('ground-link',[[-120,2],[0,2]],'일반도로'),link('bridge-link',[[-8,0],[300,0]],'교량')];
 const {out}=await run(roads,links,[-100,-30,310,30],grid((x,y)=>x<=0?12+.05*x+.2*y:x>=300?35+.2*y:0));
 assert.ok(out.surface);const p=out.surface.position;let checked=0;
 for(let i=0;i<p.length;i+=3)if(Math.abs(p[i])<.001){near(p[i+2],12.4+.08,.02);checked++;}
 assert.ok(checked>=6);
 // Inside the transition, keep the connected bank tangent rather than the river-bed DEM.
 const grade=(35-11.6)/308,anchor=11.6+grade*8;
 let transition=0;
 for(let i=0;i<p.length;i+=3)if(p[i]>20&&p[i]<23){const x=p[i],u=x/90,expected=anchor+grade*x+(12.4-anchor)*(2*u*u*u-3*u*u+1)+(.05-grade)*90*(u*u*u-2*u*u+u)+.08;near(p[i+2],expected,.035);transition++;}
 assert.ok(transition>=3);
});

// The lanes' heights along a straight road on y = 0: [x, z] sorted by x.
const laneProfile=out=>{const pts=[];for(let o=0;o<out.lanes.length;){const n=out.lanes[o];for(let i=0;i<n;i++)pts.push([out.lanes[o+2+i*3],out.lanes[o+4+i*3]]);o+=2+n*3;}return pts.sort((a,b)=>a[0]-b[0]);};
test('a full bank-to-bank bridge profile carries its approaches without raising ordinary ground roads',async()=>{
  // the link is a bridge from x=-60 to 60 over a 10 m deep valley; the centre line runs on 15 m past its ends
  const g=grid((x)=>Math.abs(x)<80?-10:0);
  const chains=[{ids:['b'],line:[[-150,0],[150,0]],core:[90,210],s:[0,300],z:[0,0],deck:{w:12,off:0,lanes:3,twoWay:false}}];
  const {out}=await run([road([[-150,0],[150,0]])],[link('b',[[-60,0],[60,0]],'교량')],undefined,g,{chains});
  // each lane on its own, over 3 m steps (the 6 % limit, with the drape's rounding)
  let checked=0;for(let o=0;o<out.lanes.length;){const n=out.lanes[o],pts=[];for(let i=0;i<n;i++)pts.push([out.lanes[o+2+i*3],out.lanes[o+4+i*3]]);o+=2+n*3;
    for(let i=0,j=0;i<pts.length;i++){while(j<pts.length&&Math.abs(pts[j][0]-pts[i][0])<3)j++;if(j>=pts.length)break;const dx=Math.abs(pts[j][0]-pts[i][0]);checked++;assert.ok(Math.abs(pts[j][1]-pts[i][1])/dx<=0.075,`grade ${((pts[j][1]-pts[i][1])/dx).toFixed(3)} at x=${pts[i][0].toFixed(1)}`);}}
  assert.ok(checked>20);
});
test('a dip in the relief under a road at grade is filled, not followed',async()=>{
  const g=grid((x)=>Math.abs(x)<6?-1.2:0);
  const {out}=await run([road([[-150,0],[150,0]])],[],undefined,g);
  const p=laneProfile(out).filter(([x])=>Math.abs(x)<4);assert.ok(p.length);for(const [,z] of p)assert.ok(z>-0.6,`lane at ${z.toFixed(2)} in the dip`);
});
test('a road the links do not call a bridge never lies in a river area: bank to bank',async()=>{
  const g=grid((x)=>Math.abs(x)<70?-6:0),river={geometry:{type:'Polygon',coordinates:[[[-75,-60],[75,-60],[75,60],[-75,60],[-75,-60]].map(([x,y])=>[lon+x/kx,lat+y/ky])]},properties:{}};
  const {out}=await run([road([[-150,0],[150,0]])],[],undefined,g,{riverFeatures:[river]});
  const p=laneProfile(out).filter(([x])=>Math.abs(x)<60);assert.ok(p.length);for(const [,z] of p)assert.ok(z>-0.5,`lane at ${z.toFixed(2)} in the river`);
});

test('unequal dry banks keep the same non-submerged crossing through reversal and adjacent tiles',async()=>{
 // The wet polygon contains the DEM's shore transition; its dry banks have
 // distinct measured levels rather than a discontinuity in a dry grid cell.
 const g=grid(x=>x<-68?5:x>68?8:-6);
 const river={geometry:{type:'Polygon',coordinates:[[[-75,-60],[75,-60],[75,60],[-75,60],[-75,-60]].map(([x,y])=>[lon+x/kx,lat+y/ky])]},properties:{}};
 const line=[[-160,0],[160,0]],options={riverFeatures:[river]};
 const forward=(await run([road(line)],[],[-100,-30,100,30],g,options)).out;
 const reverse=(await run([road([...line].reverse())],[],[-100,-30,100,30],g,options)).out;
 const left=(await run([road(line)],[],[-100,-30,0,30],g,options)).out;
 const right=(await run([road(line)],[],[0,-30,100,30],g,options)).out;
 for(const [caseIndex,output] of [forward,reverse,left,right].entries()){
  const points=laneProfile(output).filter(([x])=>Math.abs(x)<60);
  assert.ok(points.length>10);
  for(const [x,z] of points)assert.ok(z>=5&&z<=8.1,`case ${caseIndex}: crossing leaves its dry bank envelope at ${x}, ${z}`);
 }
 const seam=output=>{const p=output.surface.position,z=[];for(let i=0;i<p.length;i+=3)if(Math.abs(p[i])<1e-5)z.push(p[i+2]);return z;};
 assert.ok(seam(left).length>0&&seam(right).length>0);
 for(const z of seam(left))near(z,seam(right)[0]);
});

test('pavement follows the national survey through terrain subdivision and tile cuts',async()=>{
 const line=[[-150,0],[150,0]],box=[-43,-37,56,74];
 const relief=grid((x,y)=>Math.cos(y)*Math.sin(x)*2);
 for(const [pvqt,width,lanes,kind] of [['RDQ005',10,3,2],['RDQ005',1.6,0,2],
    ['RDQ006',3,0,1],['RDQ003',4,1,3],['RDQ004',5,1,4],['RDQ006',14,4,0]]){
   const {out}=await run([feature('piece',line,{pvqt,rvwd:width,rdln:lanes})],[],box,relief);
   const {position:p,uv}=out.surface;
   assert.equal(uv.length,p.length/3*2);
   for(let i=0;i<p.length/3;i++){
     const id=Math.round(Math.abs(uv[i*2+1])/32);
     assert.equal(id?Math.floor(id/640)+1:0,kind);
     if(kind)assert.equal(id%640,Math.round(width*10));
     near(uv[i*2],p[i*3+1]/width);
   }
   if(kind===2){assert.equal(out.marks,null);assert.equal(out.walks,null);}
   if(kind===0)assert.ok(out.marks);
 }
});

test('dirt intersections keep their fill and do not receive road paint',async()=>{
 const {out}=await run([[[-90,0],[0,0]],[[0,0],[0,90]],[[0,0],[90,0]]].map((line,i)=>
  feature('s'+i,line,{pvqt:'RDQ005',rvwd:4,rdln:1})));
 assert.ok(out.surface);assert.equal(out.marks,null);
 const {position:p,uv}=out.surface;
 assert.equal(uv.length,p.length/3*2);
 for(let i=1;i<uv.length;i+=2)assert.equal(Math.floor(Math.abs(uv[i])/20480),1);
});

test('register adds full-width bars only on an eligible surface, never implies vehicle signals',async()=>{
  const line=[[-140,0],[140,0]], street=road(line), row={at:[14,1],width:5.5,length:12,lanes:3,signals:true};
  const read=async(options={},roads=[street])=>(await run(roads,[],undefined,grid(),options)).out;
  const getCount=o=>o.marks?.index?.length??0;
  const base=await read(), once=await read({register:[row]}), twice=await read({register:[row,row]});
  assert.ok(getCount(once)>getCount(base));
  assert.equal(getCount(once),getCount(twice));
  assert.equal(once.stops.length,base.stops.length);
  for (const x of [11.25,16.75]) assert.ok(once.marks.position.some((v,i)=>i%3===0 && Math.abs(v-x)<.005));
  const mapped={crossings:{url:'here',ox:0,oy:0},osm:{points:[{at:[15,0],marked:true}]}};
  assert.equal(getCount(await read({...mapped,register:[row]})),getCount(await read(mapped)));
  const dirt=road(line);
  dirt.properties.pvqt='RDQ005';
  assert.equal(getCount(await read({register:[row]},[dirt])),getCount(await read({},[dirt])));
});

test('mapped motorway bridge remains continuous across a perpendicular road and a tile seam',async()=>{
 const line=[[-160,0],[160,0]],r=feature('m',line,{rvwd:16,rdln:4,rddv:'RDD001'});
 const motorways=[{way:1,ramp:false,level:1,line:[[-125,0],[125,0]]}];
 for(const box of [[-160,-80,0,80],[0,-80,160,80]]){
  const {out}=await run([r,road([[0,-90],[0,90]],9)],[],box,grid(),{motorways});
  assert.ok(out.structure?.position?.length);
  const p=out.surface.position,heights=[];
  for(let i=0;i<p.length;i+=3)if(Math.abs(p[i])<.01)heights.push(p[i+2]);
  assert.ok(Math.max(...heights)>6.3);
  assert.ok(Math.min(...heights)<.2);
 }
});

test('a bridge ending inside a riverside road keeps both split pieces at their junctions',async()=>{
  const bank=road([[0,-90],[0,90]],10);
  const east={...road([[0,36],[96,36]],9),id:'east'};
  const west={...road([[-96,-36],[0,-36]],9),id:'west'};
  const chains=[{ids:['b'],line:[[-100,0],[0,0]],core:[0,100],s:[0,100],z:[0,0],deck:{w:10,off:0,lanes:2,twoWay:true}}];
  const {out}=await run([bank,east,west],[],undefined,grid(),{chains});
  assert.ok(out?.surface,'worker must return the entire tile');
  assert.ok(out.banks.length>=4);
  assert.ok(Array.from(out.surface.position).every(Number.isFinite));
  assert.ok(out.roads>=5,'bridge, two halves of the bank and two side streets');
});

test('bridge handrails follow the sloped sidewalk edges, clip at tile seams and never cross lanes',async()=>{
  const roads=[road([[-120,0],[120,0]],12)],links=[link('deck',[[-120,0],[120,0]],'교량')];
  const at=async box=>(await run(roads,links,box,grid(x=>x*.017))).out;
  const [west,east]=await Promise.all([at([-90,-20,0,20]),at([0,-20,90,20])]);
  function edge(tile,sign){
    const a=tile.handrails?.position;assert.ok(a?.length);
    const rim=new Set();
    for(let k=0;k<a.length;k+=3){
      const [x,y,z]=a.subarray(k,k+3);
      assert.ok([x,y,z].every(Number.isFinite));
      assert.ok(sign*x>=-.0001);
      assert.ok(Math.abs(y)>8.9&&Math.abs(y)<9.35);
      assert.ok(z-.017*x>.98 && z-.017*x<1.43);
      if(Math.abs(x)<1e-4)rim.add(y.toFixed(3));
    }
    return [...rim].sort();
  }
  const a=edge(west,-1),b=edge(east,1);
  assert.ok(a.length>=6);assert.deepEqual(a,b);
  assert.equal((await run(roads)).out.handrails,null);
});
