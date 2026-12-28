"""Compile the real cube shaders and verify the reflected ray on the GPU."""
from pathlib import Path
import re, sys
from playwright.sync_api import sync_playwright

src = Path(sys.argv[1]).read_text(encoding='utf8') if len(sys.argv)>1 else (
    Path(__file__).resolve().parents[1]/'src/components/tidewater/ComplexRenderer.js').read_text(encoding='utf8')
ray = re.search(r'fn reflectedProbeDirection\(.*?\n      }',src,re.S)[0]
ray += '\n' + re.search(r'fn compositeProbe\(.*?fn probeRadiance\(.*?\n      }',src,re.S)[0]
def wgsl(name):
    return re.search(r'const '+name+r' = /\* wgsl \*/`([^`]+)`',src)[1]

with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome',headless=True,args=['--enable-gpu','--mute-audio'])
    page=b.new_page()
    page.route('http://127.0.0.1/**',lambda route:route.fulfill(status=200,content_type='text/html',body='<title>GPU QA</title>'))
    page.goto('http://127.0.0.1/')
    values=page.evaluate("""async ([ray, local, capture])=>{
      const adapter=await navigator.gpu.requestAdapter(), device=await adapter.requestDevice();
      const compile=async code=>{
        const m=device.createShaderModule({code});
        const errors=(await m.getCompilationInfo()).messages.filter(x=>x.type==='error');
        if(errors.length)throw Error(errors.map(e=>e.message).join('; '));
        return m;
      };
      await compile(`struct FSIn { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
        struct Frame {invProj:mat4x4f}
        @group(0) @binding(0) var<uniform> frame:Frame;
        @group(0) @binding(1) var probeDepth:texture_2d<f32>;
        ${capture}`);
      const module=await compile(`struct Params {localRange:f32}
        var<private> env:Params;
        var<private> envP:vec3f;
        @group(0) @binding(0) var rangesA:texture_cube<f32>;
        @group(0) @binding(1) var smpLinearClamp:sampler;
        @group(0) @binding(2) var<storage, read_write> result:array<f32>;
        ${ray}
        ${local}
        @compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3u){
          let i=id.x;
          env.localRange=select(1.,0.,i==1u);
          envP=vec3f(select(select(.12,0.,i==3u),3.,i==4u),0.,0.);
          let ray=vec3f(0.,0.,-1.);
          let center=vec4f(0.,0.,0.,320.);
          let fallback=reflectedProbeDirection(ray,center);
          let answer=rangeDirection(ray,center,rangesA,fallback,select(.08,.4,i==2u));
          result[i]=answer.x;
          let coverage=f32(i)*.25;
          let glass=vec4f(.2,.4,.6,1.)*coverage;
          result[5u+i]=compositeProbe(vec3f(.8),glass,1.).x;
          result[10u+i]=compositeProbe(vec3f(.8),glass,.5).z;
        }`);
      const pipe=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      const cube=device.createTexture({size:[4,4,6],format:'rg16float',
        usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});
      const buffer=device.createBuffer({size:60,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
      const read=device.createBuffer({size:60,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      const group=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[
        {binding:0,resource:cube.createView({dimension:'cube'})},
        {binding:1,resource:device.createSampler({minFilter:'linear',magFilter:'linear'})},
        {binding:2,resource:{buffer}}]});
      const values=[];
      // flat wall, missing, self, sky, occlusion boundary, slight noise
      for(const [depth,spread] of [[20,0],[0,0],[1,0],[320,0],[20,.5],[20,.0005]]){
        const inv=depth>0?64/depth:0;
        const enc=device.createCommandEncoder();
        for(let k=0;k<6;k++)enc.beginRenderPass({colorAttachments:[{view:cube.createView({dimension:'2d',baseArrayLayer:k,arrayLayerCount:1}),
          loadOp:'clear',clearValue:[inv,inv*inv*(1+spread),0,1],storeOp:'store'}]}).end();
        const pass=enc.beginComputePass();
        pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.dispatchWorkgroups(5);pass.end();
        enc.copyBufferToBuffer(buffer,0,read,0,60);device.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);values.push([...new Float32Array(read.getMappedRange())]);read.unmap();
      }
      device.destroy();return values;
    }""",[ray,wgsl('LOCAL_PROBE_WGSL'),wgsl('PROBE_RANGE_WGSL')])
    b.close()
    for n,row in enumerate(values):
        stable=n in (0,5)
        expected=[.12/20 if stable else .12/320,.12/320,.12/320,0]
        assert all(abs(x-y)<.0001 for x,y in zip(row[:4],expected)), (n,row)
        assert (.0401<row[4]<.0407) if stable else abs(row[4]-3/320)<.0001, (n,row)
        for i in range(5):
            assert abs(row[5+i]-(.8-.15*i))<.00001 and abs(row[10+i]-(.8-.025*i))<.00001, (i,row)
    print('Chrome WebGPU passed 30 probe rays and 10 sky compositing cases across six depth fields')
