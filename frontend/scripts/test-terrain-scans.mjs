import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const code = readFileSync(new URL('../src/components/tidewater/terrainScans.js',import.meta.url),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
function harness(opts={}) {
  const counts = {created:0, released:0, submitted:0, opened:0, closed:0, destroyed:0, mip:0};
  const noop = ()=>{};
  const device = {
    queue:{submit(){counts.submitted++},copyExternalImageToTexture:noop},
    createShaderModule:noop, createRenderPipelineAsync:async()=>({getBindGroupLayout:noop}),
    createCommandEncoder:()=>({finish:noop, beginRenderPass:()=>({draw:noop,setBindGroup:noop,setPipeline:noop,end:noop})}),
    createBindGroup:noop,createTexture:()=>{
      counts.created++;
      return {destroy(){counts.released++},createView:noop};
    }
  };
  class Texture {
    getGPU(){return {createView:noop}}
    destroy(){counts.destroyed++}
  }
  const context={device,GPU:{device},Texture,GPUTextureUsage:{},performance,AbortController,setTimeout,clearTimeout,
    fetchStatic:async path=>({ok:true,blob:async()=>path}),
    createImageBitmap:async path=>{
      counts.opened++;
      return {width:1024,height:opts.bad?.(path)?4:1024,close(){counts.closed++}};
    },
    frameSlice:async()=>{},generateMipmaps(){counts.mip++},...opts};
  const api=vm.runInNewContext(code+'\n;({TerrainScans,fadeScans})',context);
  return {...api, counts, pool:new api.TerrainScans(), context};
}

test('scans use a single set of textures, close staging and fade new bindings to the same level',async()=>{
  const {pool,counts,fadeScans}=harness();
  await pool.done;
  assert.equal(pool.status.ready.length,4);
  assert.equal(pool.roads[0],pool.maps[0]);
  assert.equal(pool.land[1],pool.maps[3]);
  const mat={userData:{scans:pool.land},set(k,v){this[k]=v}};
  pool.land[0].readyAt=0;
  pool.land[1].readyAt=425;
  assert.equal(pool.land[2],pool.roads[1]);
  pool.roads[1].readyAt=300;
  fadeScans(mat,425);
  assert.equal(mat.scanA,.5);assert.equal(mat.scanB,0);
  fadeScans(mat,1275);
  assert.equal(mat.scanB,1);assert.equal(mat.soilLevel,1);assert.equal(mat.userData.scans,null);
  assert.equal(pool.roads[2],pool.land[0]);
  const street={userData:{scans:pool.roads},set(k,v){this[k]=v}};
  pool.roads[0].readyAt=0;
  fadeScans(street,425);
  assert.equal(street.soilLevel,.5);
  fadeScans(street,1275);
  assert.equal(street.soilLevel,1);
  assert.equal(street.userData.scans,null);
  pool.dispose();
  assert.deepEqual(counts,{created:12,released:12,submitted:4,opened:12,closed:12,destroyed:4,mip:4});
});

test('corrupt channel retries once, leaving just that surface procedural',async()=>{
  const {pool,counts}=harness({bad:path=>path.endsWith('dry_ground_01_nor.webp')});
  await pool.done;
  assert.equal(pool.status.attempts,5);
  assert.equal(pool.status.failed[0],'dry_ground_01');
  assert.equal(pool.roads[1].readyAt,null);
  assert.equal(counts.submitted,3);
  assert.equal(counts.created,counts.released);
  assert.equal(counts.opened,counts.closed);
});

test('dispose during decode and device replacement never publish a stale scan', async()=>{
  for (const dispose of [true,false]) {
    const {pool,counts,context}=harness({frameSlice:async()=>{
      if(dispose)pool.dispose(); else context.GPU.device=null;
    }});
    await pool.done;
    assert.equal(counts.opened,1);assert.equal(counts.closed,1);
    assert.equal(counts.submitted,0);
    assert.equal(pool.status.ready.length,0);
  }
});

test('unresponsive channel is bounded and other maps continue after a timeout',async()=>{
  const {pool,counts}=harness({setTimeout:fn=>setTimeout(fn,10),
    fetchStatic:async(path,{signal})=>path.endsWith('asphalt_02_nor.webp')
      ? new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted'))))
      : {ok:true,blob:async()=>path}});
  await pool.done;
  assert.equal(pool.status.attempts,5);
  assert.equal(counts.submitted,3);
  assert.equal(pool.status.failed[0],'asphalt_02');
});
