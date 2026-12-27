import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({stdin:{contents:[
  'export * from "./src/components/droneSignCounts";',
  'export * from "./src/components/droneSignDesign";',
  'export * from "./src/components/droneSignShape";',
].join('\n'),resolveDir:process.cwd()},format:'esm',bundle:true,write:false});
const {signCounts,designSign,signShape,signTrade}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));

test('shop category and sign style are stable across atlas rebuilds and normalized Hangul',()=>{
  for(const [name,kind,trade] of [
    ['해오름약국','store','health'],['마루동물병원','other','pet'],['꽃방','store','flowers'],
    ['동네스터디카페','other','study'],['큰길공인중개사','other','realty'],['카페 온','food','cafe'],
    ['시장빵집','store','bakery'],['산들헤어','store','beauty'],['마루병원빌딩','building','other']
  ]){
    assert.equal(signTrade(name,kind),trade);
    const d=designSign(name,kind);
    assert.deepEqual(designSign(name.normalize('NFD'),kind),d);
    assert.ok(d.height<=1&&d.height>0&&d.paper!==d.ink);
  }
});

test('conditional frequencies come from the public aggregate observations',()=>{
  assert.equal(Object.keys(signCounts).length,16);
  for(const row of Object.values(signCounts)){
    assert.equal(row.forms.length,3);assert.equal(row.colors.length,9);
    assert.ok([...row.forms,...row.colors].every(v=>Number.isInteger(v)&&v>=0));
  }
  for(const [name,trade] of [['카페','cafe'],['약국','health'],['식당','food']]){
    const n=8000,counts=[0,0,0],styles=new Set(),finishes=new Set();
    for(let i=0;i<n;i++){
      const d=designSign(name+i,'other');
      styles.add(d.style);finishes.add(d.paper);
      counts[d.style==='blade'?2:['channel','rail'].includes(d.style)?1:0]++;
    }
    const ref=signCounts[trade].forms,total=ref.reduce((a,b)=>a+b);
    for(let i=0;i<3;i++)assert.ok(Math.abs(counts[i]/n-ref[i]/total)<.033);
    assert.ok(styles.size>=6&&finishes.size>=12);
  }
});

test('sign meshes stay within wall bays and the existing Uint16 sheet budget',()=>{
  for(const type of ['channel','rail','blade','wood','stripe','split','enamel','capsule','frame']){
    for(const seed of [0,16]){
      const mesh=signShape(type,seed);
      assert.equal(mesh,signShape(type,seed));
      assert.ok(mesh.vertices.length*48*4<65536);
      assert.equal(mesh.indices.length%3,0);
      assert.ok(mesh.indices.every(i=>i>=0&&i<mesh.vertices.length));
      for(const v of mesh.vertices){
        const [x,y,z,a,b,c,skin,u,t]=v;
        assert.ok(v.every(Number.isFinite));
        assert.ok(Math.abs(x)<=.50001&&Math.abs(y)<=.50001&&z>=0&&z<.91,type);
        assert.ok(Math.hypot(a,b,c)>0);
        if(skin)assert.ok(u>=0&&u<=1&&t>=0&&t<=1.00001);
      }
      if(type==='blade'){
        for(const direction of [-1,1])
          assert.ok(mesh.vertices.some(v=>v[6]===3&&v[3]===direction));
      }
    }
  }
});
