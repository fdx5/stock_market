import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {pathToFileURL,fileURLToPath} from 'node:url';
import * as THREE from 'three';
const out=fileURLToPath(new URL('../node_modules/.cache/test-lean-matrix-world.mjs',import.meta.url));
buildSync({entryPoints:[fileURLToPath(new URL('../src/components/leanMatrixWorld.ts',import.meta.url))],bundle:true,format:'esm',platform:'node',outfile:out,external:['three'],logLevel:'silent'});
const {leanUpdateMatrixWorld,leanUpdateOne,beginLeanPass}=await import(pathToFileURL(out).href);
test('moving vehicle parts inherit parent changes even when a sibling has cleared the dirty flag',()=>{
  const scene=new THREE.Scene(),group=new THREE.Group(),parts=[new THREE.Mesh(),new THREE.Mesh()];
  scene.add(group);group.add(...parts);leanUpdateMatrixWorld(scene);
  const base=THREE.Object3D.prototype.updateMatrixWorld;
  for(let i=1;i<8;i++){
    const pass=beginLeanPass();
    group.position.x=i*1.25;parts[1].position.y=i;
    for(const p of parts)leanUpdateOne(p,base,pass);
    assert.equal(parts[0].matrixWorld.elements[12],group.position.x);
    assert.equal(parts[1].matrixWorld.elements[12],group.position.x);
    assert.equal(parts[1].matrixWorld.elements[13],i);
  }
});
// Two identical random scenes; one updated by three, the other by the lean walk, over frames
// where some objects move, some are set still with a matrix written once, some subtrees move.
function build(seed){
  let s=seed;const rnd=()=>((s=(s*16807)%2147483647)/2147483647);
  const scene=new THREE.Scene();scene.matrixAutoUpdate=false;const all=[scene];
  for(let i=0;i<400;i++){const parent=all[Math.floor(rnd()*all.length)];const o=rnd()<.3?new THREE.Group():new THREE.Mesh();
    o.position.set(rnd()*100,rnd()*10,rnd()*100);o.rotation.set(rnd(),rnd(),rnd());o.scale.setScalar(.5+rnd());
    if(rnd()<.2){o.updateMatrix();o.matrixAutoUpdate=false;}
    if(rnd()<.05)o.matrixWorldAutoUpdate=false;
    parent.add(o);all.push(o);}
  const cam=new THREE.PerspectiveCamera();all[5].add(cam);all.push(cam);
  return {scene,all,rnd};
}
test('the lean walk gives three\'s world matrices, frame after frame',()=>{
  const A=build(42),B=build(42);
  for(let f=0;f<30;f++){
    for(let k=0;k<20;k++){const i=1+Math.floor(A.rnd()*(A.all.length-1));B.rnd();const dx=A.rnd();B.rnd();
      for(const S of [A,B]){const o=S.all[i];
        if(o.matrixAutoUpdate)o.position.x+=dx;else{o.matrix.makeTranslation(dx,f,0);o.matrixWorldNeedsUpdate=true;}}}
    if(f%7===3)for(const S of [A,B])S.all[3].quaternion.set(0,Math.sin(f),0,Math.cos(f)).normalize();
    A.scene.updateMatrixWorld();leanUpdateMatrixWorld(B.scene);
    for(let i=0;i<A.all.length;i++){const a=A.all[i].matrixWorld.elements,b=B.all[i].matrixWorld.elements;for(let e=0;e<16;e++)assert.equal(b[e],a[e],`frame ${f} object ${i}`);}
    assert.deepEqual(B.all.at(-1).matrixWorldInverse.elements,A.all.at(-1).matrixWorldInverse.elements);
  }
});

test('gathered native list matches traverseVisible and keeps hidden parent transforms current',()=>{
 const root=new THREE.Scene(),hidden=new THREE.Group(),child=new THREE.Mesh();
 const custom=new THREE.Group(),front=new THREE.Mesh(),far=new THREE.Mesh();
 custom.updateMatrixWorld=function(force){THREE.Group.prototype.updateMatrixWorld.call(this,force);};
 custom.add(far);hidden.add(child);root.add(front,hidden,new THREE.Mesh(undefined,new THREE.ShaderMaterial()),custom);
 hidden.visible=false;hidden.position.x=10;
 const list=[];
 assert.equal(leanUpdateMatrixWorld(root,list),list);
 assert.deepEqual(list,[front,far]);assert.equal(child.matrixWorld.elements[12],10);
 hidden.visible=true;hidden.position.x=-5;list.length=0;
 leanUpdateMatrixWorld(root,list);
 const ref=[];root.traverseVisible(o=>{if(o.isMesh&&!o.material?.isShaderMaterial)ref.push(o);});
 assert.deepEqual(list,ref);assert.equal(child.matrixWorld.elements[12],-5);
});
