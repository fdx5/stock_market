import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
const root=fileURLToPath(new URL('../src/components/',import.meta.url));
const bundled=await build({stdin:{contents:"export * from './expresswayDecks';export * from './roadGroundGrade';export {roadApproachHeight} from './roadApproaches';export {nearestRoadPoint} from './roadLevels';export {surfaceGeometry} from './surfaceGeometry';",resolveDir:root},bundle:true,format:'esm',write:false,platform:'node'});
const {supplementExpresswayDecks:apply,groundRoadHeight:grade,nearbyExpresswayDecks:near,surfaceGeometry,roadApproachHeight,nearestRoadPoint}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
const road=(opts={})=>({id:'a',rddv:'RDD001',width:16,lanes:4,line:Array.from({length:61},(_,k)=>[k*5-150,0]),...opts});
const main={way:1,level:1,ramp:false,line:[[-120,0],[120,0]]};
const flat=()=>0;
test('parapet sections retain the driving envelope and terminate at the open ramp',()=>{
 const faces=[];
 const emit=(...points)=>faces.push(points);
 const v=(end,z,x)=>[end*3,6+end+z,x];
 surfaceGeometry.parapet(v,emit,false,true);
 assert.equal(faces.length,10);
 for(const quad of faces)for(const [s,h,x] of quad){
  assert.ok(x<=0&&x>=-.3);
  assert.ok(h>=6+s/3&&h<=7+s/3);
 }
 for(const quad of faces.slice(7))assert.ok(quad.every(p=>p[0]===3));
 const next=[];
 surfaceGeometry.parapet((end,z,x)=>v(end+1,z,x),(...points)=>next.push(points),false,false);
 assert.equal(next.length,7);
 for(let i=0;i<7;i++){
  assert.deepEqual(faces[i][1],next[i][0]);
  assert.deepEqual(faces[i][2],next[i][3]);
 }
});
test('local ODbL evidence loads near both interchanges, independently of remote requests',async()=>{
 const old=globalThis.fetch;
 try{
  globalThis.fetch=async f=>({ok:true,json:async()=>JSON.parse(readFileSync(new URL('../public'+f,import.meta.url)))});
  for(const [lat,lon] of [[37.70709,127.04132],[37.696039,127.05038]]){
   const e=await near(lat,lon,600);
   assert.ok(e.some(w=>w.ramp)&&e.some(w=>!w.ramp));
   assert.equal(new Set(e.map(w=>w.way)).size,e.length);
  }
 }finally{globalThis.fetch=old;}
});
test('unrelated local, parallel and perpendicular streets never inherit a motorway bridge',()=>{
 const roads=[road({rddv:'RDD000'}),road({line:[[0,-50],[0,50]]}),road({line:road().line.map(([x])=>[x,24])}),road({structure:'tunnel',layer:-1}),road({profile_z:[2,4],layer:1})];
 assert.deepEqual(apply(roads,[main],flat,grade),roads);
 assert.equal(apply(roads,[],flat,grade),roads);
});
test('bank endpoints share exact survey coordinates and a median retains both directions',()=>{
 const r=road({width:43,lanes:8}),initial=structuredClone(r);
 const parts=apply([r],[{...main,line:[[120,12],[-120,12]]}],flat,grade);
 assert.equal(parts.length,3);
 assert.ok(parts.every(p=>!p.oneway));
 for(let i=1;i<parts.length;i++)assert.deepEqual(parts[i].line[0],parts[i-1].line.at(-1));
 assert.equal(parts[1].profile_z[0],0);assert.equal(parts[1].profile_z.at(-1),0);
 assert.deepEqual(r,initial);
});
test('two surveyed decks keep their relative order and both remain above a crossing service road',()=>{
 const a=road(),b=road({width:8,id:'b',lanes:2,line:a.line.map(([x])=>[0,x])});
 const service=road({rddv:'RDD000',line:[[-1,-30],[-1,30]],lanes:1,width:4});
 const spans=apply([a,b,service],[main,{way:2,level:2,ramp:true,line:[[0,120],[0,-120]]}],flat,grade).filter(r=>r.profile_z);
 assert.equal(spans.length,2);
 const z=spans.map(r=>r.profile_z[r.line.findIndex(p=>p[0]===0&&p[1]===0)]);
 assert.ok(z[0]>6&&z[1]-z[0]>6,JSON.stringify(z));
 assert.ok(spans[1].line[0][1]>spans[1].line.at(-1)[1]);
});
test('profile constraints at a width change leave no height jump at the seam',()=>{
 const a=road({width:9,lanes:2,line:road().line.slice(0,31)});
 const b=road({id:'b',width:11,lanes:2,line:road().line.slice(30)});
 const parts=apply([a,b],[{...main,ramp:true,line:[[-150,0],[150,0]]}],(x)=>.012*x,grade);
 assert.equal(parts.length,2);assert.equal(parts[0].profile_z.at(-1),parts[1].profile_z[0]);
 assert.ok(parts.every(r=>r.profile_z.every(Number.isFinite)));
});
test('a short ramp can span the two verified banks but a branch onto a ground street stays open',()=>{
 const segment=(id,x0,x1)=>road({id,width:9,lanes:2,line:Array.from({length:(x1-x0)/5+1},(_,i)=>[x0+5*i,0])});
 const links=[segment('in',-125,-15),segment('gap',-15,15),segment('out',15,125)];
 const evidence=[{way:11,layer:2,level:2,ramp:true,line:[[-125,0],[-15,0]]},{way:12,level:2,ramp:true,line:[[15,0],[125,0]]}];
 const all=apply(links,evidence,flat,grade);
 assert.ok(all[1].structure_source.endsWith('inferred connection'));
 assert.equal(all[1].profile_z[0],all[0].profile_z.at(-1));
 assert.equal(all[1].profile_z.at(-1),all[2].profile_z[0]);
 const street=road({rddv:'RDD000',line:[[-15,0],[-15,50]]});
 const open=apply([...links,street],evidence,flat,grade);
 assert.equal(open[1].structure,undefined);
});
test('motorway approach samples uphill road edges, not only its centre',()=>{
 const gradeAt=(_x,y)=>Math.abs(y)>6?5:0;
 const [deck]=apply([road()],[{...main,line:[[-150,0],[150,0]]}],gradeAt,grade);
 assert.ok(deck.profile_z.some(z=>z>=5.45));
 assert.equal(deck.profile_z[0],0);
 assert.equal(deck.profile_z.at(-1),0);
});
test('two independent through roads can share a planar survey split without dropping the deck',()=>{
 const left=road({id:'west',width:10,lanes:2,line:road().line.slice(0,31)});
 const right=road({id:'east',width:10,lanes:2,line:road().line.slice(30)});
 const south=road({rddv:'RDD000',width:8,line:[[0,-90],[0,0]]});
 const north=road({rddv:'RDD000',width:8,line:[[0,0],[0,90]]});
 const evidence=[{...main,level:2,ramp:true,line:[[-150,0],[150,0]]}];
 for(const streamed of [false,true]){
  const streets=[south,north],input=streamed?[left,right]:[left,right,...streets];
  const result=apply(input,evidence,flat,grade,streamed?streets:undefined);
  assert.ok(result[0].profile_z.at(-1)>=6.89);
  assert.equal(result[0].profile_z.at(-1),result[1].profile_z[0]);
  if(!streamed)assert.deepEqual(result.slice(2),streets);
 }
 for(const streets of [[south],[south,{...north,width:14}],[south,{...north,line:[[0,0],[50,5]]}],[south,north,{...south,line:[[0,0],[30,40]]}]]){
  const [a,b]=apply([left,right,...streets],evidence,flat,grade);
  assert.equal(a.profile_z.at(-1),0);
  assert.equal(b.profile_z[0],0);
 }
});
test('an authored motorway profile and a tunnel stay untouched near a matching ramp',()=>{
 const left=road({id:'west',width:10,lanes:2,line:road().line.slice(0,28)});
 const right=road({id:'east',width:10,lanes:2,line:road().line.slice(33)});
 const evidence=[{...main,level:2,ramp:true,line:[[-150,0],[-15,0]]},{...main,way:2,level:2,ramp:true,line:[[15,0],[150,0]]}];
 const gap=road({width:10,lanes:2,structure:'tunnel',line:road().line.slice(27,34)});
 assert.equal(apply([left,gap,right],evidence,flat,grade)[1],gap);
 const survey=road({structure:'bridge',motorway:true,structure_source:'survey',layer:2,profile_line:road().line,profile_s:[0,300],profile_z:[9,10]});
 const snapshot=structuredClone(survey);
 apply([survey],evidence,flat,grade);
 assert.deepEqual(survey,snapshot);
});

test('a curved ramp widens into a common edge across a layer change without moving its axis',()=>{
 const w=road({id:'one',width:8.5,lanes:2,line:road().line.slice(0,31)});
 const e=road({id:'two',width:13,lanes:3,line:road().line.slice(30).map(([x])=>[x,.18*x])});
 const evidence=[{way:12,level:2,ramp:true,line:[[-150,0],[0,0]]},{way:13,level:1,ramp:true,line:[[0,0],[150,27]]}];
 const [a,b]=apply([w,e],evidence,flat,grade);
 assert.equal(a.layer,2);assert.equal(b.layer,1);
 assert.deepEqual(w.line,a.line);assert.deepEqual(e.line,b.line);
 const x=surfaceGeometry.miters(a.line,a),y=surfaceGeometry.miters(b.line,b);
 for(const j of [0,1])assert.ok(Math.abs(x.at(-1)[j]*a.width-y[0][j]*b.width)<1e-5);
 assert.ok(Math.abs(x[0][0])<1e-6 && x[0][1]===1);
 assert.ok(x.at(-2)[1]>1.35 && x.at(-2)[1]<13/8.5);
 // Widen the carriageway alone. The 30 cm parapet and the 95 mm lip
 // on the two pieces must meet on the same outside edge at a bend.
 const l=surfaceGeometry.miters(a.line,a,true).at(-1);
 const r=surfaceGeometry.miters(b.line,b,true)[0];
 for(const overhang of [0,.3,.395]){
  const left=surfaceGeometry.deckOffset(a.width/2,overhang,l[2]);
  const right=surfaceGeometry.deckOffset(b.width/2,overhang,r[2]);
  for(const j of [0,1])assert.ok(Math.abs(l[j]*left-r[j]*right)<1e-5);
 }
 const far=a.line.slice(0,9);
 assert.deepEqual(surfaceGeometry.miters(far,a),surfaceGeometry.miters(far));
 const fork=road({id:'fork',width:10,lanes:2,line:road().line.slice(30).map(([x])=>[0,x])});
 const three=apply([w,e,fork],[...evidence,{way:14,level:1,ramp:true,line:[[0,0],[0,150]]}],flat,grade);
 assert.ok(three.every(p=>!p.deckJoins));
});

test('a ramp taper holds both edge lines 30 cm in and grows the additional right lane',()=>{
 const r={line:[[0,0],[80,0]],width:8.5,deckJoins:[[80,0,0,1,13,3]]};
 const taper=surfaceGeometry.taperPaint(r,2,80);
 assert.ok(taper.extra);
 for(const sign of [-1,1]){
   assert.ok(Math.abs(taper.offset(80,sign*3.95)*13/8.5-sign*6.2)<1e-6);
   assert.equal(taper.offset(20,sign*3.95),sign*3.95);
 }
 assert.equal(taper.offset(30,-4.25),null);
 assert.equal(taper.offset(30,0),0);
 for(const s of [60,70,80]){
   for(const off of [-4.25,0]){
     const paint=taper.offset(s,off);
     if(paint===null)continue;
     const packed=-taper.asphalt(s),open=4*(packed-Math.round(packed));
     assert.equal(Math.round(packed),2);
     const tyre=(1-(.5-paint/8.5)/(1-open/3))*2;
     assert.ok(Math.abs(tyre-Math.round(tyre))<1e-6);
   }
 }
 assert.ok(Math.abs(taper.offset(80,0)*13/8.5-13/6)<1e-6);
 assert.ok(Math.abs(taper.offset(80,-4.25)*13/8.5+13/6)<1e-6);
 assert.equal(surfaceGeometry.taperPaint({...r,line:[[0,0],[40,0]]},2,40),undefined);
 const reversed=surfaceGeometry.taperPaint({...r,line:[[80,0],[0,0]]},2,80);
 assert.equal(reversed.offset(0,0),taper.offset(80,0));
});
test('both deck banks and the wide connected surface share one grade across a short ground link',()=>{
 const src='OSM motorway bridge estimated DEM profile';
 const deck=(id,line,z,width)=>road({id,line,profile_line:line,profile_z:[z,z],profile_s:[0,40],
   structure:'bridge',structure_source:src,lanes:2,width,motorway:true,oneway:true,layer:1});
 const left=deck('l',[[-40,0],[0,0]],5,8),right=deck('r',[[15,0],[15,40]],6.6,22);
 const link=road({id:'m',line:[[0,0],[15,0]],structure:'ground',width:8,lanes:2,motorway:true,oneway:true});
 const wide=road({id:'w',line:[[15,0],[15,-40]],structure:'unknown',width:20});
 const other=road({id:'unconnected',line:[[7,-25],[7,25]],structure:'ground',width:7});
 const surveyed=road({...wide,id:'surveyed',profile_z:[6.9,7.1],profile_line:wide.line,profile_s:[0,40]});
 const roads=[left,right,link,wide,other,surveyed],copy=structuredClone(roads);
 const height=(r,x)=>r===link?5+x/15:r===other?1:r===surveyed?6.9:6;
 const sample=roadApproachHeight(roads,{at:flat,nearest:nearestRoadPoint,height,key:r=>r.id});
 for(let i=5;i<=15;i++){
  const a=sample(link,i,-2);
  assert.ok(Math.abs(sample(wide,i,-2)-a)<1e-6);
  assert.ok(Math.abs(sample(right,i,0)-a)<1e-6);
 }
 assert.equal(sample(left,0,0),5);
 assert.equal(sample(right,15,0),6);
 assert.ok(Math.abs(sample(right,15,2)-6.03)<1e-6);
 assert.ok(Math.abs(sample(right,15,12)-6.18)<1e-6);
 assert.equal(sample(other,7,0),1);
 assert.equal(sample(surveyed,15,0),6.9);
 assert.equal(sample(wide,15,-32),6);
 assert.deepEqual(roads,copy);
});
