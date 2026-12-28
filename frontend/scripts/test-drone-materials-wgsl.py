"""Compile drone materials with Chrome's actual WebGPU compiler, offline."""

from pathlib import Path
import re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / "src/components/tidewater"
RENDER = (ROOT / "ComplexRenderer.js").read_text(encoding="utf-8")
WALL = (ROOT / "buildingAppearanceShader.js").read_text(encoding="utf-8")


def snippet(name):
    text = WALL if name == "BUILDING_APPEARANCE_WGSL" else RENDER
    if name == "INLAND_BANK":
        text = (ROOT / "ComplexWater.js").read_text(encoding="utf-8")
    if name == "SCAN_PACK":
        text = (ROOT / "terrainScans.js").read_text(encoding="utf-8")
    match = re.search(r"const " + name + r" = /\* wgsl \*/`(.*?)`;", text, re.S)
    assert match, name
    return match[1]


PRELUDE = snippet("ATMOSPHERE_NOISE") + """
fn luminance(a:vec3f)->f32 {return dot(a, vec3f(.2126,.7152,.0722));}
struct Frame {cameraPos:vec3f,sunDir:vec3f,night:f32,debug:vec4f,horizonColor:vec3f,windDir:vec2f}
struct Material {panelPower:f32,panelHue:vec4f,panel0:vec4f,panel1:vec4f,panel2:vec4f,panel3:vec4f,side0:vec4f,side1:vec4f,side2:vec4f,side3:vec4f,kitLevel:f32,emissive:vec3f,scanA:f32,scanB:f32,soilLevel:f32}
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var<uniform> mat:Material;
@group(0) @binding(2) var detailMap:texture_2d<f32>;
@group(0) @binding(3) var smpAnisoRepeat:sampler;
@group(0) @binding(4) var scanMapA:texture_2d<f32>;
@group(0) @binding(5) var scanMapB:texture_2d<f32>;
@group(0) @binding(6) var soilMap:texture_2d<f32>;
@group(0) @binding(7) var sprayMap:texture_2d<f32>;
@group(0) @binding(8) var smpLinearClamp:sampler;
@group(0) @binding(9) var facadeKitMap:texture_2d<f32>;
struct Varying {facade:vec4u}
struct Input {P:vec3f,N:vec3f,uv:vec2f,color:vec4f,vs:Varying}
struct Surface {
    albedo:vec3f,normal:vec3f,emissive:vec3f,translucency:vec3f,
    roughness:f32,metalness:f32,specularIntensity:f32,alpha:f32,envIntensity:f32
}
@fragment fn main(@builtin(position) pos:vec4f,
    @location(0) @interpolate(flat) face:vec4u)->@location(0) vec4f {
    let in=Input(pos.xyz,vec3f(0,0,1),pos.xy/128.0,vec4f(.5),Varying(face));
    var s:Surface;
    s.normal=in.N;s.albedo=in.color.rgb;s.envIntensity=1.;
"""
END = "return vec4f(s.albedo+s.emissive,s.alpha);}"
MATERIALS = [
    "PANEL_SPILL", "PANEL_FACE", "BUILDING_APPEARANCE_WGSL", "GROUND_DETAIL", "STREET_SURFACE", "LANE_WEAR",
    "TWIG_SPRAY", "TWIG_FALLBACK", "CANOPY", "BARK", "CIVIL_CONCRETE", "KERB_STONE", "WALK_FINISH", "STRIPE", "RAIL_CAR", "DISTANT_VEHICLE",
]


def main():
    shaders = {name: PRELUDE + snippet(name) + END for name in MATERIALS}
    shaders["paved"] = shaders["GROUND_DETAIL"].replace(
        "// GROUND_SCAN", snippet("GROUND_SCAN").replace("GROUND_METRES", "2.000"))
    shaders["green"] = shaders["paved"].replace("// GREEN_SCAN", snippet("GREEN_SCAN"))
    shaders["parcel_edge"] = shaders["green"].replace(
        PRELUDE, PRELUDE + "let dryParcel=smoothstep(.87,.999,in.color.a);"
    ).replace("1.; // DRY_PARCEL", "dryParcel;")
    assert "let parcelWeight=dryParcel;" in shaders["parcel_edge"]
    shaders["streets"] = PRELUDE + snippet("STREET_SURFACE") + snippet("LANE_WEAR").replace(
        "// STREET_SCAN", snippet("STREET_SCAN")) + END
    shaders["relief"] = (snippet("VALLEY_AIR") + "struct Output {color:vec4f}\n" + PRELUDE +
        "var r:Output;" + snippet("REGIONAL_RELIEF") + "return r.color;}")
    shaders["pack"] = snippet("SCAN_PACK")
    shaders["farBank"] = PRELUDE + "let ft=in.color;" + snippet("FAR_BANK") + END
    shaders["inlandBank"] = ("fn waterNoise(q:vec2f)->f32{return terrainNoise(q);}" +
        PRELUDE + "let sea=in.color.r;let shore=in.uv.x;let P=in.P;let footprint=length(fwidth(in.uv));"
        "let shoreAA=fwidth(shore);let ground=s.albedo;let shallowSand=s.albedo;var col=s.albedo;" +
        snippet("INLAND_BANK") + "s.albedo=col;" + END)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio", "--disable-speech-api", "--enable-gpu"])
        page = browser.new_page()
        page.route("**/*", lambda route: route.fulfill(content_type="text/html", body="<title>WGSL</title>"))
        page.goto("http://127.0.0.1/")
        errors = page.evaluate("""async shaders => {
          const adapter = await navigator.gpu.requestAdapter();
          if (!adapter) throw Error('WebGPU adapter unavailable');
          const device = await adapter.requestDevice();
          const errors = [];
          for (const [name, code] of Object.entries(shaders)) {
            const mod = device.createShaderModule({code, label:name});
            const info = await mod.getCompilationInfo();
            for (const m of info.messages) if (m.type === 'error')
                errors.push([name, m.lineNum, m.message]);
          }
          if (!errors.length) {
            // At 2 mm per pixel a slot must be darker than its two ribs.
            // Exercise both orientations, including the negative UV quadrant.
            const kerbCode=shaders.KERB_STONE
              .replace("pos.xy/128.0", "(pos.xy-vec2f(256.))*.002+vec2f(0.,2.)")
              .replace("Varying(face)", "Varying(vec4u(0u))")
              .replace(",\\n    @location(0) @interpolate(flat) face:vec4u", "")+`
              @vertex fn cover(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
                let p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
                return vec4f(p[i],0.,1.);
              }`;
            const kerb=device.createShaderModule({code:kerbCode});
            const renderer=await device.createRenderPipelineAsync({layout:'auto',
              vertex:{module:kerb,entryPoint:'cover'},
              fragment:{module:kerb,entryPoint:'main',targets:[{format:'rgba8unorm'}]}});
            const target=device.createTexture({size:[512,512],format:'rgba8unorm',
              usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
            const pixels=device.createBuffer({size:512*512*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
            const encoder=device.createCommandEncoder();
            const render=encoder.beginRenderPass({colorAttachments:[{view:target.createView(),
              loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'}]});
            render.setPipeline(renderer);render.draw(3);render.end();
            encoder.copyTextureToBuffer({texture:target},{buffer:pixels,bytesPerRow:2048},[512,512]);
            device.queue.submit([encoder.finish()]);
            await pixels.mapAsync(GPUMapMode.READ);
            const bytes=new Uint8Array(pixels.getMappedRange());
            for(const dir of [-1,1]) for(const flip of [false,true]){
              const sample=across=>{
                const x=256+dir*150,y=256+dir*across;
                return bytes[4*(flip?x*512+y:y*512+x)];
              };
              if(2*sample(49)>=Math.min(sample(32),sample(65)))
                errors.push(['tree grate slot',dir,flip]);
            }
            pixels.unmap();pixels.destroy();target.destroy();
            // Sample high-frequency details kilometres away from the origin.
            // Check integer cell interpolation and for repeating diagonals.
            const source=shaders.LANE_WEAR.split('fn luminance')[0]+`
              @group(0) @binding(0) var<storage,read_write> values:array<vec4f>;
              @compute @workgroup_size(8,8)
              fn probe(@builtin(global_invocation_id) id:vec3u) {
                let p=vec2f(id.xy)-vec2f(154523.,-243212.);
                // Compare the slope used in lighting to an independent
                // central difference, including cells crossing the origin.
                let q=(vec2f(id.xy)-vec2f(32.))*vec2f(.4375,.65625);
                let h=turfRelief(q);
                let dx=vec2f(.001953125,0.);
                let gradient=vec2f(terrainNoise(q+dx)-terrainNoise(q-dx),
                                   terrainNoise(q+dx.yx)-terrainNoise(q-dx.yx))*256.;
                values[id.x+id.y*64u]=vec4f(terrainHash(p),terrainNoise(p),
                  abs(h.x-terrainNoise(q)),length(h.yz-gradient));
              }`;
            const pipeline=await device.createComputePipelineAsync({layout:'auto',
              compute:{module:device.createShaderModule({code:source}),entryPoint:'probe'}});
            const size=64*64*16;
            const output=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
            const read=device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
            const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
              entries:[{binding:0,resource:{buffer:output}}]});
            const enc=device.createCommandEncoder(),pass=enc.beginComputePass();
            pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(8,8);pass.end();
            enc.copyBufferToBuffer(output,0,read,0,size);device.queue.submit([enc.finish()]);
            await read.mapAsync(GPUMapMode.READ);
            const a=new Float32Array(read.getMappedRange());
            let sum=0,diagonal=0;
            for (let i=0;i<a.length;i+=4) {
              if (!(a[i]>=0&&a[i]<1&&a[i]===a[i+1])) { errors.push(['terrain grid',i]);break; }
              if (!(a[i+2]<=1e-6 && a[i+3]<.009)) {
                errors.push(['turf height or gradient',i/4,a[i+2],a[i+3]]);break;
              }
              sum+=a[i];
              if(i>=260)diagonal+=(a[i]-.5)*(a[i-260]-.5);
            }
            if (Math.abs(sum/4096-.5)>.04 || Math.abs(diagonal/4031)>.01)
              errors.push(['terrain bands',sum,diagonal]);
            read.unmap();read.destroy();output.destroy();
          }
          device.destroy();
          return errors;
        }""", shaders)
        browser.close()
    if errors:
        raise AssertionError(errors)
    print(f"Chrome WebGPU compiled {len(shaders)} drone surface shaders")


if __name__ == "__main__":
    main()
