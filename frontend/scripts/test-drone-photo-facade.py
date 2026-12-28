"""WebGPU regression tests for 30+ storey photographic exteriors. No network or DB."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

lib = runpy.run_path(str(Path(__file__).with_name("test-drone-materials-wgsl.py")))
# Exercise the actual shipping shader, with a deterministic facade spanning
# multiple storeys. The left / right camera positions must see different rooms.
shader = lib["PRELUDE"].split("@fragment fn main")[0] + """
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,0.,1.);
}
@fragment fn test(@builtin(position) p:vec4f)->@location(0) vec4f {
  let position = vec3f((p.x-128.)*.0625,(p.y-.5)*.0625+frame.debug.z,0.);
  let in=Input(position,vec3f(0.,0.,1.),p.xy/256.,vec4f(1.),Varying(vec4u(0)));
  var s:Surface;
  s.normal=in.N;
  s.albedo=vec3f(frame.debug.x);
  s.envIntensity=1.;
""" + lib["snippet"]("SURVEY_PHOTO") + """
  return vec4f(s.albedo+s.emissive, dot(s.emissive,vec3f(.3,.6,.1)));
}
"""


def main():
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="chrome", args=["--mute-audio", "--enable-gpu"])
        page = b.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html", body="<title>Towers</title>"))
        page.goto("http://127.0.0.1/")
        result = page.evaluate("""async code=>{
          const adapter=await navigator.gpu.requestAdapter();
          const dev=await adapter.requestDevice(),usage=GPUBufferUsage;
          const module=dev.createShaderModule({code});
          const pipe=await dev.createRenderPipelineAsync({
            layout:'auto',vertex:{module,entryPoint:'full'},
            fragment:{module,entryPoint:'test',targets:[{format:'rgba8unorm'}]}});
          const frame=dev.createBuffer({size:128,usage:usage.UNIFORM|usage.COPY_DST});
          const mat=dev.createBuffer({size:512,usage:usage.UNIFORM|usage.COPY_DST});
          const group=dev.createBindGroup({layout:pipe.getBindGroupLayout(0),
            entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:mat}}]});
          const tex=dev.createTexture({size:[256,256],format:'rgba8unorm',
            usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
          const read=dev.createBuffer({size:256*256*4,usage:usage.COPY_DST|usage.MAP_READ});
          async function render({home=false,preview=true,floors=32,height=0,
                                night=false,shadow=.003,eye=0,range=13}={}){
            // night=0 on purpose. Cloudy skies must not turn the rooms off.
            dev.queue.writeBuffer(frame,0,new Float32Array([eye,height+8,range,0,0,night?-.5:.5,0,0,shadow,0,height,0]));
            dev.queue.writeBuffer(mat,0,new Float32Array([0,0,0,96,home?3.18:1.55,floors,home?1:0,Number(preview),
              .53,.51,.48,home?0:4,1,0,.472,3]));
            const enc=dev.createCommandEncoder(),pass=enc.beginRenderPass({colorAttachments:[{
              view:tex.createView(),loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'}]});
            pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.draw(3);pass.end();
            enc.copyTextureToBuffer({texture:tex},{buffer:read,bytesPerRow:1024},[256,256]);
            dev.queue.submit([enc.finish()]);await read.mapAsync(GPUMapMode.READ);
            const bytes=new Uint8Array(read.getMappedRange()).slice();read.unmap();
            let lit=0,avg=0,mean=0;
            for(let i=0;i<bytes.length;i+=4){
              lit+=Number(bytes[i+3]>10);
              avg+=bytes[i+3];mean+=bytes[i+1];
            }
            return {lit:lit/65536,avg:avg/65536,mean:mean/65536,bytes};
          }
          const checks=[];
          for(const home of [false,true])for(const preview of [false,true]){
            const opts={home,preview};
            const dark=await render(opts),bright=await render({...opts,shadow:.32});
            // Close daylight includes a small bounced daylight contribution.
            // At the distant LOD the emission channel contains only lamps.
            const day=await render({...opts,height:45,range:350});
            const night={...opts,night:true,height:45};
            const left=await render({...night,eye:-3}),right=await render({...night,eye:3});
            const far=await render({...night,range:350}),roof=await render({...night,floors:0});
            let parallax=0;
            for(let i=3;i<left.bytes.length;i+=4)
              parallax+=Number(Math.abs(left.bytes[i]-right.bytes[i])>8);
            checks.push({home,preview,dark:dark.mean,ratio:dark.mean/bright.mean,
              day:day.lit,bounce:dark.avg,night:left.lit,far:far.avg,annex:roof.lit,parallax:parallax/65536});
          }
          frame.destroy();mat.destroy();read.destroy();tex.destroy();dev.destroy();
          return checks;
        }""", shader)
        b.close()
    for sample in result:
        assert sample["dark"] > 8 and sample["ratio"] > .3, sample
        assert sample["day"] == sample["annex"] == 0, sample
        assert sample["bounce"] < 5, sample
        assert .02 < sample["night"] < .78 and sample["far"] > 2, sample
        assert sample["parallax"] > .01, sample
    print("Survey towers passed 32 WebGPU renders across residential and office shells")


if __name__ == "__main__":
    main()
