import { GPU } from '../../vendor/tidewater/engine/gpu/GPU.js';
import { Texture } from '../../vendor/tidewater/engine/gpu/Texture.js';
import { generateMipmaps } from '../../vendor/tidewater/engine/gpu/Mipmaps.js';
import { fetchStatic } from '../../staticCdn';
import { frameSlice } from '../frameSlice';

// Reuse walk mode's 1K scans at their native resolution. Keep local land
// colours and markings. One filtered texel holds tangent XY, luminance
// modulated by cavities, and roughness. No CPU readback or extra draw mesh.
const SCAN_PACK = /* wgsl */`
@group(0) @binding(0) var colour:texture_2d<f32>;
@group(0) @binding(1) var normalMap:texture_2d<f32>;
@group(0) @binding(2) var arm:texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return vec4f(p*2.-1.,0.,1.);
}
@fragment fn fs(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let xy=vec2i(pos.xy);
  let v=dot(textureLoad(colour,xy,0).rgb,vec3f(.2126,.7152,.0722));
  let ar=textureLoad(arm,xy,0).rg;
  return vec4f(textureLoad(normalMap,xy,0).rg,v*(.64+.36*ar.r),ar.g);
}
`;

const SIZE = 1024;
const format = 'rgba8unorm';
const names = ['asphalt_02', 'dry_ground_01', 'grass_ground', 'forest_ground_06'];
function slot(name) {
  const tex = new Texture({width: SIZE, height: SIZE, format, mips: true,
    usage: ['sample','render'], label: 'terrain ' + name});
  return {name, tex, readyAt: null};
}

async function fetchMap(name, channel, signal) {
  const response = await fetchStatic('/3d/walk/out/' + name + '_' + channel + '.webp', {signal});
  if (!response.ok) throw Error('terrain channel ' + response.status);
  return response.blob();
}

export class TerrainScans {
  constructor() {
    this.device = GPU.device;
    this.maps = names.map(slot);
    // Share the grass scan with the unpaved shoulder. No extra image
    // fetch, texture allocation, or independent fade clock at the seam.
    this.roads = [this.maps[0],this.maps[1],this.maps[2]];
    this.land = [this.maps[2],this.maps[3],this.maps[1]]; // same soil as unpaved roads
    this.status = {ready: [], failed: [], attempts: 0};
    this.done = this.load().catch(() => {
      if (this.live()) this.status.failed = this.maps.filter(m => m.readyAt == null).map(m => m.name);
    });
  }

  live() { return !this.closed && GPU.device === this.device; }

  async load() {
    const module = this.device.createShaderModule({label: 'terrain pack', code: SCAN_PACK});
    const pipeline = await this.device.createRenderPipelineAsync({layout: 'auto',
      vertex: {module, entryPoint: 'vs'}, fragment: {module, entryPoint: 'fs', targets: [{format}]}});
    // A missing map must not hold back the other surfaces or block a view.
    // Only one triplet in flight, with one second pass over failed groups.
    for (let pass = 0; pass < 2; pass++) for (const entry of this.maps) {
      if (!this.live()) return;
      if (entry.readyAt !== null) continue;
      const request = this.request = new AbortController();
      const timer = setTimeout(() => request.abort(), 8500);
      try {
        this.status.attempts++;
        const blobs = await Promise.all(['diff','nor','arm'].map(c => fetchMap(entry.name,c,request.signal)));
        clearTimeout(timer);
        await this.pack(entry, blobs, pipeline);
        if (!this.live()) return;
        entry.readyAt = performance.now();
        this.status.ready.push(entry.name);
      } catch {
        if (this.live() && pass) this.status.failed.push(entry.name);
      } finally {
        request.abort();
        clearTimeout(timer);
        this.request = null;
      }
    }
  }

  async pack(entry, blobs, pipeline) {
    const staging = [], d = this.device;
    try {
      for (const blob of blobs) {
        if (!this.live()) return;
        const bmp = await createImageBitmap(blob, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'});
        try {
          if (bmp.width !== SIZE || bmp.height !== SIZE) throw Error('unexpected terrain size');
          await frameSlice();
          if (!this.live()) return;
          const input = d.createTexture({size:[SIZE,SIZE], format, usage:
            GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST});
          staging.push(input);
          d.queue.copyExternalImageToTexture({source:bmp}, {texture:input}, [SIZE,SIZE]);
        } finally { bmp.close(); }
      }
      const group = d.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:staging.map((tex,binding) => ({binding, resource:tex.createView()}))});
      const view = entry.tex.getGPU().createView({baseMipLevel:0, mipLevelCount:1});
      const encoder = d.createCommandEncoder({label:'terrain pack'});
      const pass = encoder.beginRenderPass({colorAttachments:[{view, loadOp:'clear', storeOp:'store'}]});
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      generateMipmaps(entry.tex, encoder);
      d.queue.submit([encoder.finish()]);
    } finally { for (const tex of staging) tex.destroy(); }
  }

  dispose() {
    this.closed = true;
    this.request?.abort();
    for (const map of this.maps) map.tex.destroy();
  }
}

// The same wall clock for every material, including newly streamed tiles.
export function fadeScans(mat, now) {
  const [a,b,soil] = mat.userData.scans;
  const first = a.readyAt === null ? 0 : Math.min(1, Math.max(0, (now-a.readyAt)/850));
  const second = b.readyAt === null ? 0 : Math.min(1, Math.max(0, (now-b.readyAt)/850));
  mat.set('scanA', first);
  mat.set('scanB', second);
  if (soil) {
    const factor=soil.readyAt===null ? 0 : Math.min(1,Math.max(0,(now-soil.readyAt)/850));
    mat.set('soilLevel',factor);
    if(factor<1) return;
  }
  if (first===1 && second===1) mat.userData.scans = null;
}
