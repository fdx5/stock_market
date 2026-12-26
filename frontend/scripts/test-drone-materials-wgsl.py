"""Compile drone materials with Chrome's actual WebGPU compiler, offline."""

from pathlib import Path
import re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / "src/components/tidewater"
RENDER = (ROOT / "ComplexRenderer.js").read_text(encoding="utf-8")
WALL = (ROOT / "buildingAppearanceShader.js").read_text(encoding="utf-8")


def snippet(name):
    text = WALL if name == "BUILDING_APPEARANCE_WGSL" else RENDER
    match = re.search(r"const " + name + r" = /\* wgsl \*/`(.*?)`;", text, re.S)
    assert match, name
    return match[1]


PRELUDE = snippet("ATMOSPHERE_NOISE") + """
fn luminance(a:vec3f)->f32 {return dot(a, vec3f(.2126,.7152,.0722));}
struct Frame {cameraPos:vec3f,sunDir:vec3f,night:f32}
struct Material {emissive:vec3f}
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var<uniform> mat:Material;
@group(0) @binding(2) var detailMap:texture_2d<f32>;
@group(0) @binding(3) var smpAnisoRepeat:sampler;
struct Varying {facade:vec4u}
struct Input {P:vec3f,N:vec3f,uv:vec2f,color:vec4f,vs:Varying}
struct Surface {
    albedo:vec3f,normal:vec3f,emissive:vec3f,translucency:vec3f,
    roughness:f32,metalness:f32,specularIntensity:f32,alpha:f32
}
@fragment fn main(@builtin(position) pos:vec4f,
    @location(0) @interpolate(flat) face:vec4u)->@location(0) vec4f {
    let in=Input(pos.xyz,vec3f(0,0,1),pos.xy/128.0,vec4f(.5),Varying(face));
    var s:Surface;
    s.normal=in.N;s.albedo=in.color.rgb;
"""
END = "return vec4f(s.albedo+s.emissive,s.alpha);}"
MATERIALS = [
    "BUILDING_APPEARANCE_WGSL", "GROUND_DETAIL", "STREET_SURFACE", "LANE_WEAR",
    "CANOPY", "CIVIL_CONCRETE", "STRIPE", "RAIL_CAR", "DISTANT_VEHICLE",
]


def main():
    shaders = {name: PRELUDE + snippet(name) + END for name in MATERIALS}
    shaders["paved"] = shaders["GROUND_DETAIL"].replace(
        "// GROUND_SCAN", snippet("GROUND_SCAN").replace("GROUND_METRES", "2.000"))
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
          device.destroy();
          return errors;
        }""", shaders)
        browser.close()
    if errors:
        raise AssertionError(errors)
    print(f"Chrome WebGPU compiled {len(shaders)} drone surface shaders")


if __name__ == "__main__":
    main()
