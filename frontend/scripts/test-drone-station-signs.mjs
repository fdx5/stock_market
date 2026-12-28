import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import ts from 'typescript';
import vm from 'node:vm';
import * as THREE from 'three';
const scope={module:{exports:{}},exports:{},THREE,performance,window:{devicePixelRatio:1}};
vm.runInNewContext(transformSync(readFileSync(new URL('../src/components/droneSigns.ts',import.meta.url),'utf8').replace(/^import .*\r?\n/gm,''),{loader:'ts',format:'cjs'}).code,scope);
const {DroneSigns}=scope.module.exports;
const source=readFileSync(new URL('../src/rail/SurfaceRailLayer.ts',import.meta.url),'utf8'),ast=ts.createSourceFile('rail.ts',source,ts.ScriptTarget.Latest,true);
const cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='SurfaceRailLayer');
const methods=['stationLabels','placeLabel'].map(name=>cls.members.find(n=>n.name?.getText(ast)===name).getText(ast).replace(/^private /,''));
vm.runInNewContext(transformSync('class Rail{'+methods.join('\n')+'};globalThis.Rail=Rail;',{loader:'ts'}).code,scope);
test('station sign positions follow the rendered rail and cached lists only change when source owners change',()=>{
 const rail=new scope.Rail();rail.labels=new Map();rail.signCache=null;
 const label={name:'창동',sprite:new THREE.Sprite(),owners:new Map([['a',new THREE.Vector3(10,18,-20)],['b',new THREE.Vector3(12,20,-22)]])};
 rail.labels.set('line:창동',label);rail.placeLabel(label);const first=rail.stationLabels();
 assert.equal(first[0].name,'창동역');assert.equal(first[0].kind,'station');assert.equal(first[0].x,11);assert.equal(first[0].y,21);assert.equal(first[0].top,19);
 assert.equal(rail.stationLabels(),first);label.owners.delete('a');rail.placeLabel(label);assert.notEqual(rail.stationLabels(),first);assert.equal(rail.stationLabels()[0].x,12);
});
test('cached labels retain screen density, tint, button hit boxes and a bounded pixel count',()=>{
 const texts=[],draws=[],clears=[];
 const ctx={measureText:t=>({width:t.length*8}),drawImage:(...args)=>draws.push(args),fillText:t=>texts.push(t)};
 for(const name of ['setTransform','clearRect','beginPath','moveTo','lineTo','stroke','arc','fill','roundRect'])ctx[name]=()=>{};
 ctx.clearRect=(...a)=>clears.push(a);
 scope.OffscreenCanvas=class {constructor(w,h){this.width=w;this.height=h;}getContext(){return {...ctx};}};
 try {
   scope.window.devicePixelRatio=2;
   const signs=new DroneSigns();
   signs.canvas={getContext:()=>ctx};
   signs.set('tile',[{name:'빌딩',kind:'major',x:10,y:20,top:18,n:1}]);
   const camera=new THREE.PerspectiveCamera(65,1.44,.1,3000);
   camera.position.set(10,60,100);camera.lookAt(10,18,-20);camera.updateMatrixWorld();
   const draw=()=>signs.draw(camera,1440,1000,[800,1200]);
   draw();draw();
   assert.equal(texts.length,1);assert.equal(draws.length,2);
   assert.equal(draws[0][0].width,draws[0][3]*2);
   const b=signs.boxes[0];assert.equal(signs.hit(b.x+b.w/2,b.y+b.h/2).name,'빌딩');
   assert.equal(clears.length,1);
   const [x,y,w,h]=clears[0];
   assert.ok(x===0&&w===1440&&y<=b.y-5&&y+h>=b.sy+4&&h<120);
   camera.position.x+=2;camera.updateMatrixWorld();draw();
   assert.notEqual(signs.boxes[0].x,b.x);assert.equal(texts.length,1);
   signs.all()[0].tint='#00ff11';draw();assert.equal(texts.length,2);
   signs.selected=signs.all()[0].key;draw();assert.equal(texts.length,3);
   scope.window.devicePixelRatio=1;draw();assert.equal(texts.length,4);
   for(let i=0;i<150;i++)signs.stamp('test'+i,2,380,22,12,'테스트','#333','#fff','#777',1);
   assert.ok(signs.stampPixels<=2097152);assert.ok(signs.stamps.size<=96);
   assert.equal([...signs.stamps.values()].reduce((sum,s)=>sum+s.width*s.height,0),signs.stampPixels);
 } finally {scope.window.devicePixelRatio=1;delete scope.OffscreenCanvas;}
});
test('native screen-space signs draw station names, merge shared platforms and remove unloaded routes without opening building cards',()=>{
 const signs=new DroneSigns(),texts=[],ctx={measureText:t=>({width:t.length*8})};
 for(const name of ['setTransform','clearRect','beginPath','moveTo','lineTo','stroke','arc','fill','roundRect','save','restore'])ctx[name]=()=>{};
 ctx.fillText=t=>texts.push(t);signs.canvas={getContext:()=>ctx};
 const row=(x,y)=>({name:'창동역',kind:'station',x,y,top:18,n:1});signs.set('route-a',[row(10,20)]);signs.set('route-b',[row(12,22)]);
 assert.equal(signs.all().length,1);assert.equal(DroneSigns.hasCard(signs.all()[0]),false);
 const camera=new THREE.PerspectiveCamera(65,1.44,.1,3000);camera.position.set(10,60,100);camera.lookAt(10,18,-20);camera.updateMatrixWorld();
 signs.draw(camera,1440,1000,[800,1200]);assert.ok(texts.some(t=>t.includes('창동역')));assert.equal(texts.some(t=>t.includes('ⓘ')),false);
 signs.set('route-a',null);assert.equal(signs.all().length,1);signs.set('route-b',null);assert.equal(signs.all().length,0);
});

test('projection rows follow the camera and expire when labels change',()=>{
 const signs=new DroneSigns(),camera=new THREE.PerspectiveCamera(65,1.44,.1,3000);
 const ctx=new Proxy({measureText:t=>({width:t.length*8})},{get:(t,k)=>t[k]??(()=>{})});
 signs.canvas={getContext:()=>ctx};
 signs.set('one',[{name:'Station',kind:'station',x:0,y:0,top:10,n:1}]);
 const draw=z=>{camera.position.set(0,14,z);camera.updateMatrixWorld();signs.draw(camera,1440,1000,[1400,2200]);};
 draw(120);
 const row=signs.seen[0],font=row.font;
 draw(1250);
 assert.equal(signs.seen[0],row);
 assert.ok(row.font<font);
 assert.equal(signs.boxes.length,1);
 signs.set('one',null);signs.all();draw(1250);
 assert.equal(signs.seen.length,0);
 assert.equal(signs.projections.length,0);
 assert.equal(signs.boxes.length,0);
});

test('the radar shares the overlay snapshot during a streaming burst',()=>{
 const signs=new DroneSigns();
 signs.set('a',[{name:'entry',kind:'station',x:5,y:0,top:18,n:1}]);
 const current=signs.visibleSigns(10);
 signs.set('b',[{name:'exit',kind:'station',x:600,y:25,top:18,n:1}]);
 assert.equal(signs.visibleSigns(150),current);
 assert.equal(signs.visibleSigns(511).length,2);
 signs.set('b',null);
 assert.equal(signs.all().length,1);
});
