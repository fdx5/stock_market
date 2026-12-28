// Native WebGPU adapter for the MIT-licensed Tidewater engine.
// Copyright (c) 2026 DRG Software Solutions LLC (engine).
// Upstream and full MIT notice: ../../vendor/tidewater/{NOTICE.md,LICENSE}.
import { DynamicDrawUsage } from 'three';
import { GPU } from '../../vendor/tidewater/engine/gpu/GPU.js';
import { Texture, RenderTarget } from '../../vendor/tidewater/engine/gpu/Texture.js';
import { generateMipmaps, warmMipmaps } from '../../vendor/tidewater/engine/gpu/Mipmaps.js';
import { MeshRenderer } from '../../vendor/tidewater/engine/render/MeshRenderer.js';
import { Material } from '../../vendor/tidewater/engine/render/Material.js';
import { FullscreenPass } from '../../vendor/tidewater/engine/render/FullscreenPass.js';
import { SunShadows } from '../../vendor/tidewater/engine/render/Shadows.js';
import { FrameUniforms, setFrameCamera, createViewUniforms } from '../../vendor/tidewater/engine/render/Frame.js';
import { ShaderModule } from '../../vendor/tidewater/engine/gpu/Shader.js';
import { UniformBlock } from '../../vendor/tidewater/engine/gpu/Uniforms.js';
import { SceneLighting } from '../../vendor/tidewater/engine/render/wgsl/lighting.js';
import { Scene, PerspectiveCamera } from '../../vendor/tidewater/engine/index.js';
import { CityMesh as Mesh } from './CityMesh.js';
import { waterMaterial, updateWaveTile } from './ComplexWater.js';
import { GpuFrameHealth } from './GpuFrameHealth.js';
import { GpuTimer } from './GpuTimer.js';
import {aoCode, aoBlurCode, taaNeighbourhoodCode, historyTransform, stationaryJitter} from './PostShaders.js';
import { packInto, warmPack } from './texturePack.js';
import { sharedTexturesFor } from './sharedTextures.js';
import { canEncodeBC7, encodeBC7 } from './bc7Encode.js';
import { gpuCaps } from '../gpuCaps';
import { fetchStatic, fetchCriticalStatic } from '../../staticCdn';
import { onSceneMemoryRelease } from '../sceneMemory';
import { warmPipelines, stopPipelineWarm } from './pipelineWarm.js';
import { TerrainScans, fadeScans } from './terrainScans.js';
import { frameSlice } from '../frameSlice';
import { retireUnusedMaterials,sourceMaterialsMatch,boundTextures } from './materialLifetime';
import { prepareCanvasResize,sceneDeviceBudget } from '../sceneDeviceBudget';
import {updateForestLod} from '../spatialForest';
import {leanUpdateMatrixWorld, leanUpdateOne, beginLeanPass} from '../leanMatrixWorld';
import {BUILDING_APPEARANCE_WGSL} from './buildingAppearanceShader.js';

// Readiness uses the same pipeline descriptors for every building. Reuse the
// normalized immutable passes instead of allocating/keying them per mesh.
const READY_COLOUR=Object.freeze({kind:'color',late:false,colorFormats:['rgba16float'],depthFormat:'depth32float',depthCompare:'greater-equal',passKey:'color.0.rgba16float.depth32float.greater-equal..'});
const READY_SHADOW=Object.freeze({kind:'depth',late:false,colorFormats:[],depthFormat:'depth32float',depthCompare:'less-equal',depthBias:2,depthBiasSlopeScale:1.5,passKey:'depth.0..depth32float.less-equal..'});
const READY_COLOUR_PASSES=Object.freeze([READY_COLOUR]);
const READY_CASTER_PASSES=Object.freeze([READY_COLOUR,READY_SHADOW]);

/** Render quality. high: desktop; medium: tablets and integrated GPUs; low: phones and
 * software / fallback adapters. Visible views keep their selected quality. */
export const QUALITY = {
  high: { name: 'high', shadow: 2048, pcss: 1, ssr: true, clouds: true },
  medium: { name: 'medium', shadow: 2048, pcss: 0, ssr: true, clouds: false },
  low: { name: 'low', shadow: 1024, pcss: 0, ssr: false, clouds: false },
};

// The engine owns a device singleton. Share it, but give each panel its own
// canvas context, scene, buffers and targets. Render/submit each view atomically.
let initialization;
let shadows;
let deviceLost = false;
let shadowOwner;
let shadowKey = '';
/** pcss: cascades with contact-hardening soft shadows (the costliest filter); 0 = PCF. */
/** (a phone's drone: two cascades out to 900 m — the third, out to 1.8 km, a whole extra pass of
 * the scene's casters for shadows a few pixels long) */
let shadowSplits = null;
function useShadows({ shadow: size, pcss: wanted }) {
  // (and plain PCF there: contact-hardening soft shadows are the costliest filter of the frame)
  // (a custom set of three — the street game's — keeps the soft filter; the phone's two do not)
  const pcss = shadowSplits && shadowSplits.length < 3 ? 0 : wanted;
  const grid = lookParams.get('shadowgrid') === '0' ? 0 : 64;
  const splits = shadowSplits ?? [180, 600, 1800], key = size + '/' + pcss + '/' + splits.join(',') + '/' + grid;
  if (shadowKey === key) return;
  shadows?.dispose();
  shadows = new SunShadows({ size, splits, normalBias: splits.length === 2 ? [0.12, 0.45] : [splits[0] < 100 ? 0.05 : 0.12, splits[1] < 400 ? 0.2 : 0.3, 0.7], pcssCascades: pcss, cacheGrid: grid });
  shadowKey = key;
  shadowOwner = null;
}
// Photographic surface detail (scripts/detail-textures.py): small CC0 scans tiled in world
// space over the painted surfaces up close. Loaded with the device, alongside the page.
let terrainScans = null;
let facadeKit = null;
const emptyPanel = [0,0,0,0];
// Shade the asphalt itself so light follows its relief and cannot float
// above the pavement. Elevation separates bridges from the road below.
const STREET_POOLS = /* wgsl */`{
  if(mat.street0.w>0. && in.N.y>.48){
    let lights=array<vec4f,16>(
      mat.street0,mat.street1,mat.street2,mat.street3,mat.street4,mat.street5,mat.street6,mat.street7,
      mat.street8,mat.street9,mat.street10,mat.street11,mat.street12,mat.street13,mat.street14,mat.street15);
    var pooled=0.;
    for(var i=0;i<16;i++){
      let light=lights[i];
      if(light.w<=0.){break;}
      let delta=in.P-light.xyz;
      let d2=dot(delta.xz,delta.xz);
      if(d2>324. || abs(delta.y)>3.5){continue;}
      let k=81./(81.+d2);
      pooled+=light.w*k*k*(1.-smoothstep(166.,324.,d2))*(1.-smoothstep(1.1,3.5,abs(delta.y)));
    }
    s.emissive+=s.albedo*vec3f(1.,.749,.484)*pooled*(1.17+.43*frame.debug.y);
  }
}`;
// Finite rectangular source approximation on nearby wall and canopy
// receivers. No additive planes, shadow maps or new draw calls.
const PANEL_SPILL = /* wgsl */`{
  if(mat.panelPower>.001 && mat.panel0.w>0.){
    let centres=array<vec4f,4>(mat.panel0,mat.panel1,mat.panel2,mat.panel3);
    let faces=array<vec4f,4>(mat.side0,mat.side1,mat.side2,mat.side3);
    let hues=array<vec3f,4>(vec3f(1.,.68,.31),vec3f(1.,.18,.055),vec3f(.075,1.,.66),vec3f(.1,.54,1.));
    for(var j=0;j<4;j++){
      let lamp=centres[j];
      if(lamp.w<=0.){break;}
      let v=in.P-lamp.xyz;
      if(abs(v.y)>1.85 || dot(v.xz,v.xz)>49.){continue;}
      let face=faces[j];
      let front=dot(v.xz,face.xy);
      if(front<-.065 || front>1.65){continue;}
      let receiver=max(dot(in.N.xz,face.xy),select(0.,in.N.y,v.y<0.));
      if(receiver<.28){continue;}
      let side=max(0.,abs(dot(v.xz,vec2f(-face.y,face.x)))-lamp.w);
      let dy=max(0.,abs(v.y)-face.z);
      let d2=dot(vec3f(side,dy,front),vec3f(side,dy,front));
      let falloff=(1.-smoothstep(.06,2.15,d2))/(1.+16.*d2);
      let reflected=.075+min(s.albedo,vec3f(.62))*.63;
      s.emissive+=hues[u32(face.w)]*reflected*(mat.panelPower*falloff*receiver*(1.1+frame.debug.y*.36));
    }
  }
}`;
const PANEL_FACE = /* wgsl */`{
  // Keep the printed pigment at night. Bright acrylic transmits light,
  // dark lettering and mounting hardware stay dark.
  let ink=smoothstep(.11,.78,max(s.albedo.r,max(s.albedo.g,s.albedo.b)));
  let hue=clamp((in.color.rgb-.75)*4.,vec3f(0.),vec3f(1.));
  let front=smoothstep(.53,.74,max(in.color.r,max(in.color.g,in.color.b)));
  s.emissive=s.albedo*front*(.10+mat.panelPower*(.24+.96*ink)*mix(vec3f(1.),hue,.13));
  s.roughness=mix(.38,.155,frame.debug.y);
  s.metalness=.29*(1.-ink);
}`;
// Bind once, even before decoding. Arrival changes a uniform, never the
// material layout. A failed fetch keeps the analytical facade at full detail.
function sharedFacadeKit() {
  if (facadeKit) return facadeKit;
  const device = GPU.device;
  const tex = new Texture({width:2048,height:2048,format:'rgba8unorm',mips:true,
    usage:['sample','render','copyDst'],label:'Cycles facade kit'});
  const kit = facadeKit = {tex, ready:null, stop:null};
  const live = () => facadeKit === kit && GPU.device === device;
  async function load() {
    for (let i=0; i<2 && live(); i++) {
      const request = kit.stop = new AbortController();
      const timer = setTimeout(()=>request.abort(),10000);
      let bmp;
      try {
        const r = await fetchStatic('/3d/drone/facade-cycles-v1.webp',{signal:request.signal});
        if (!r.ok || !live()) continue;
        bmp = await createImageBitmap(await r.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
        if (bmp.width!==2048 || bmp.height!==2048) continue;
        await frameSlice();
        if (!live()) return;
        device.queue.copyExternalImageToTexture({source:bmp},{texture:tex.getGPU()},[2048,2048]);
        const encoder=device.createCommandEncoder();
        generateMipmaps(tex,encoder);
        device.queue.submit([encoder.finish()]);
        kit.ready=performance.now();
        return;
      } catch { /* preserve procedural fallback after both attempts */ }
      finally { clearTimeout(timer); bmp?.close(); kit.stop=null; }
    }
  }
  kit.done=load();
  return kit;
}
let details = null;
let detailLoad = null;
let detailEpoch = 0;
async function loadDetails() {
  const startedIn = detailEpoch;
  const meta = await fetchCriticalStatic('/3d/detail.json').then(r => { if (!r.ok) throw new Error('detail.json ' + r.status); return r.json(); });
  const out = {};
  const results = await Promise.allSettled(Object.entries(meta).map(async ([name, m]) => {
    const blob = await fetchCriticalStatic('/3d/' + m.file).then(r => { if (!r.ok) throw new Error(m.file + ' ' + r.status); return r.blob(); });
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    try {
      await frameSlice();
      if (startedIn !== detailEpoch) return;
      const tex = new Texture({ width: bmp.width, height: bmp.height, format: 'rgba8unorm', mips: true, usage: ['sample', 'render', 'copyDst'], label: 'detail ' + name });
      out[name] = { tex, metres: m.metres, avgRough: m.avgRough };
      GPU.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex.getGPU() }, [bmp.width, bmp.height]);
      generateMipmaps(tex);
      GPU.submit();
    } finally { bmp.close(); }
  }));
  const failed = results.find(r => r.status === 'rejected');
  if (startedIn !== detailEpoch || failed) {
    Object.values(out).forEach(d => d.tex.destroy());
    if (failed) throw failed.reason;
    return;
  }
  details = out;
}
onSceneMemoryRelease(() => {
  detailEpoch++;
  facadeKit?.stop?.abort(); facadeKit?.tex.destroy(); facadeKit=null;
  terrainScans?.dispose(); terrainScans = null;
  Object.values(details ?? {}).forEach(d => d.tex.destroy());
  details = null; detailLoad = null;
  shadows?.dispose(); shadows = null; shadowKey = ''; shadowOwner = null;
});
async function device() {
  GPU.asyncShaders = true;
  // (a device already made — before a hot update of this module — is reused)
  initialization ??= (GPU.device && !deviceLost ? Promise.resolve() : GPU.init({ headless: true })).then(async () => {
    gpuCaps.bc = GPU.features.has('texture-compression-bc');
    gpuCaps.etc2 = GPU.features.has('texture-compression-etc2');
    // (the mip chains and the surface pack, made ahead: see warmMipmaps)
    await Promise.all([
      warmMipmaps(['rgba8unorm', 'rgba8unorm-srgb', 'rgba16float', 'r8unorm']),
      warmPack('rgba8unorm', 'vec4f(A.x, A.y, B.y, B.z)', 2),
      warmPack('r8unorm', 'vec4f(A.y, 0.0, 0.0, 1.0)', 1),
    ]);
    // (the browser's own copy pipelines for pictures, made on the first copy into each format —
    // a compile on its GPU process's main thread: done here, as the device is made, not later
    // while a complex is on screen)
    void warmCopies();
    GPU.format = navigator.gpu.getPreferredCanvasFormat();
    const depthParallax=supportsLocalProbe();
    SceneLighting.set('envSpecular', new ShaderModule({ name: 'complex reflected surroundings', deps: [atmosphere],
      bindings: { env: { uniform: EnvUniforms }, envCube: { texture: envTexture, viewDimension: 'cube' }, envPrev: { texture: envPrevTexture, viewDimension: 'cube' },
        ...(depthParallax ? { rangeCube: {texture:envRangeTexture,viewDimension:'cube'}, rangePrev:{texture:prevRangeTexture,viewDimension:'cube'} } : {}),
        reflectedSky: { texture: skyReflectionTexture } }, code: `
      var<private> envP: vec3f;
      fn compositeProbe(sky:vec3f, capture:vec4f, weight:f32) -> vec3f {
        // Rendered over transparent black. Colour already includes
        // coverage after bilinear filtering or blending two captures.
        let coverage=clamp(capture.a,0.,1.);
        return sky*(1.-weight*coverage)+capture.rgb*weight;
      }
      fn probeRadiance(cube:texture_cube<f32>,dir:vec3f) -> vec4f {
        let c=textureSampleLevel(cube,smpLinearClamp,dir,0.);
        // A narrow tent reduces stair steps at partly covered roof
        // silhouettes. Keep fully resolved panes on the one-tap path.
        if(c.a<=.001 || c.a>=.999){return c;}
        let dy=vec3f(0.,1.1/f32(textureDimensions(cube,0).x),0.);
        let a=textureSampleLevel(cube,smpLinearClamp,dir-dy,0.);
        let b=textureSampleLevel(cube,smpLinearClamp,dir+dy,0.);
        return .6*c+.2*(a+b);
      }
      fn reflectedProbeDirection(ray:vec3f, centre:vec4f) -> vec3f {
        let d=envP-centre.xyz;
        // Local parallax within the capture volume. Outside, approach
        // the distant reflection direction without folding a ray back.
        let ratio=dot(d,d)/(centre.w*centre.w);
        let offset=d*(1.-smoothstep(.42,1.18,ratio));
        let b=dot(offset,ray);
        let t=sqrt(max(0.,b*b+centre.w*centre.w-dot(offset,offset)))-b;
        return normalize(offset+ray*t)*vec3f(1.,1.,-1.);
      }
      ${depthParallax?LOCAL_PROBE_WGSL:''}
      fn hookEnvSpecular(R: vec3f, roughness: f32) -> vec3f {
        var sky = mix(skyBase(R), frame.horizonColor, roughness * 0.55) * frame.envIntensity;
        // The camera and the glass now see the same daylight panorama.
        // Reuse the live sky texture. Do not evaluate cloud noise in every pane.
        let skyShare = frame.windSpeed * frame.cameraWaterHeight * (1.-frame.debug.x)
          * smoothstep(.02,.22,R.y) * smoothstep(.08,.32,frame.solarDir.y)
          * (1.-smoothstep(.19,.38,roughness));
        if (skyShare > .001) {
          let uvSky = panoramaUV(R,asin(clamp(frame.solarDir.y,-1.,1.)));
          let skyRGB = textureSampleLevel(reflectedSky,smpLinearRepeat,uvSky,0.).rgb;
          sky=mix(sky,skyRGB*frame.envIntensity,skyShare*.88);
        }
        // (smooth surfaces only — glass, car paint, wet paving: a painted band or wall keeps the
        // colour measured from the photographs, not a tint of its grey neighbours)
        let w = env.on * (1.0 - smoothstep(0.15, 0.3, roughness));
        if (w <= 0.0) { return sky; }
        // (where the ray leaves the sphere round the complex, seen from the cube's centre)
        let dir = reflectedProbeDirection(R,env.probe);
        // (a new capture fades in over a second: swapped at once, every window's reflection
        // changed in one frame — a flicker whenever the sun had moved on a few degrees)
        var previous = vec4f(0.0); var current = vec4f(0.0);
        if (env.fade < 1.0) {
          let last=reflectedProbeDirection(R,env.priorProbe);
          previous=probeRadiance(envPrev,${depthParallax?'rangeDirection(R,env.priorProbe,rangePrev,last,roughness)':'last'});
        }
        if (env.fade > 0.0) {
          current=probeRadiance(envCube,${depthParallax?'rangeDirection(R,env.probe,rangeCube,dir,roughness)':'dir'});
        }
        let s = mix(previous, current, env.fade);
        return compositeProbe(sky,s,w);
      }` }));
    // Project a broken cloud deck along the sun. The broad, soft mask
    // stays in world metres for every building, vehicle and tree. Keep
    // the ambient component in shade and leave night lighting unchanged.
    SceneLighting.set('directModulation', new ShaderModule({name:'complex cloud transmittance', deps:[atmosphere], code:`
      fn hookDirectModulation(P:vec3f, N:vec3f)->vec3f {
        let sun=frame.solarDir;
        let amount=frame.cameraWaterHeight*smoothstep(.06,.32,sun.y)*(1.-frame.debug.x);
        if(amount<.001){return vec3f(1.);}
        let uv=(P.xz+sun.xz*((1120.-P.y)/max(sun.y,.14)))*.0033
           +vec2f(.0022,-.0017)*frame.time;
        let broad=skyNoise(uv);
        let wisp=skyNoise(uv*2.7+vec2f(1.52,6.24));
        let shade=smoothstep(.40,.77,.74*broad+.26*wisp)*amount;
        return vec3f(1.)-shade*vec3f(.29,.275,.25);
      }` }));
    // Light bounced off the ground (paving, grass, soil: a warm grey, ~20 %) onto what faces
    // sideways or down: the shaded side of a block is filled from below as well as by the
    // blue sky, instead of reading cold violet. (The sky's own lower half stays in envDiffuse.)
    SceneLighting.set('bounce', new ShaderModule({ name: 'complex ground bounce', code: `
      fn hookBounce(P: vec3f, N: vec3f) -> vec3f {
        let below = sat(0.5 - 0.5 * N.y);
        let ground = frame.sunColor * max(frame.sunDir.y, 0.0) * 0.75 + frame.skyIrradiance * PI;
        return vec3f(0.2, 0.185, 0.16) * ground * below * INV_PI;
      }` }));
    // Plant cards: the shadow looked up a couple of metres toward the sun, so a tree's crossed
    // cards don't shade one another in dark wedges (buildings and other trees still do).
    SceneLighting.set('shadowPosition', new ShaderModule({ name: 'complex foliage shadow offset', code: `
      fn hookShadowPosition(P: vec3f, N: vec3f, pixel: vec2f) -> vec3f {
#if FOLIAGE == 2
        return P + frame.sunDir * 0.6;
#elif FOLIAGE
        return P + frame.sunDir * 2.2;
#else
        return P;
#endif
      }` }));
    GPU.device.lost.then(() => { deviceLost = true; });
    GPU.device.addEventListener('uncapturederror', event => {
      console.warn('[3D] Native GPU validation failed:', event.error.message);
      // Validation errors do not mean that GPUDevice.lost resolved. Failed
      // pipelines are handled by their view; do not poison future views.
    });
  });
  await initialization;
  if (deviceLost) throw new Error('WebGPU device lost');
  detailLoad ??= loadDetails().catch(err => console.info('[3D] surface detail unavailable:', err));
}

// Development: a hot update runs this module again. The engine's other modules keep
// their layouts, uniform blocks and pipelines on the device they were made with, so the
// new module must reuse that device (device() below); a second one fails validation
// and leaves the first, still referenced, holding ~400 MB. Only this module's shadow
// atlas is its own to release.
if (import.meta.hot) import.meta.hot.dispose(() => { shadows?.dispose(); shadows = null; shadowKey = ''; });

const ATMOSPHERE_NOISE = /* wgsl */`
fn skyHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn skyNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2f(1, 0)), u.x), mix(skyHash(i + vec2f(0, 1)), skyHash(i + vec2f(1, 1)), u.x), u.y);
}
// Do not use sin(dot(worldCell,...)) for centimetre details. Far from the
// local origin the large float argument quantizes adjacent samples into
// diagonal bands. Integer cells also keep the pattern still during turns.
fn terrainBits(x:vec4u)->vec4f {
  var h=(x^(x>>vec4u(16u)))*0x7feb352du;
  h=(h^(h>>vec4u(15u)))*0x846ca68bu;
  return vec4f(h>>vec4u(8u))*(1./16777216.);
}
fn terrainHash(p:vec2f)->f32 {
  let xy=bitcast<vec2u>(vec2i(floor(p)));
  let n=xy.x*0x9e3779b9u+xy.y*0x3c6ef35fu;
  return terrainBits(vec4u(n)).x;
}
// Analytic ray versus solid indoor furnishings in metres. Hit.w stores
// the nearest visible depth, initially the wall/floor/ceiling intersection.
fn roomSolid(hit:vec4f,origin:vec3f,inv:vec3f,centre:vec3f,halfSize:vec3f,paint:vec3f)->vec4f {
  let centreT = (centre-origin)*inv;
  let radiusT = abs(inv)*halfSize;
  let lo = centreT-radiusT;
  let hi = centreT+radiusT;
  let t = max(max(lo.x,lo.y),lo.z);
  if(t<.02 || t>=hit.w || t>min(min(hi.x,hi.y),hi.z)){return hit;}
  let lighting = select(select(.85,.57,lo.x>lo.z),select(.39,1.27,inv.y<0.),t==lo.y);
  return vec4f(paint*lighting,t);
}
fn terrainCorners(p:vec2f)->vec4f {
  let xy=bitcast<vec2u>(vec2i(floor(p)));
  let key=xy.x*0x9e3779b9u+xy.y*0x3c6ef35fu;
  return terrainBits(vec4u(key)+vec4u(0u,0x9e3779b9u,0x3c6ef35fu,0xdaa66d18u));
}
// Height and its analytic gradient in lattice coordinates. These are
// evaluated together so the shading follows the same tuft as the colour.
fn turfRelief(p:vec2f)->vec3f {
  let h=terrainCorners(p);
  let f=fract(p);let u=f*f*(3.-2.*f);
  let row=mix(h.xz,h.yw,u.x);
  let slope=6.*f*(1.-f)*vec2f(mix(h.y-h.x,h.w-h.z,u.y),row.y-row.x);
  return vec3f(mix(row.x,row.y,u.y),slope);
}
fn terrainNoise(p:vec2f)->f32 {
  let h=terrainCorners(p);
  let f=fract(p);let u=f*f*(3.-2.*f);
  return mix(mix(h.x,h.y,u.x),mix(h.z,h.w,u.x),u.y);
}
`;
const DRONE_SKY_SUN_U = '0.600', DRONE_SKY_SUN_E = '0.855', DRONE_SKY_TURN = '1.0', DRONE_SKY_GAIN = '1.0';
// Both DEMs meet at the same tinted distance layer. Keep its coordinates in
// metres so that moving the centre of the regional mesh never slides the hills.
const VALLEY_AIR = /* wgsl */`
fn valleyAir(p:vec3f, haze:vec3f, daylight:f32, sun:f32)->vec3f {
  // The last city tiles can be in front of, behind or intersecting
  // the regional DEM. Share a muted ridge colour at their interface.
  let valley=terrainNoise(p.xz*.0057);
  let high=smoothstep(-35.,170.,p.y);
  let canopy=terrainNoise(p.xz*.042+valley);
  // The outer ring covers both the last local tiles and the regional
  // terrain. Use the same sunlit canopy colour at the overlap, rather
  // than washing sharp nearby ridges into a flat blue band.
  let ridge=smoothstep(.08,.78,.75*high+.24*valley);
  let crowns=terrainNoise(p.xz*.145+vec2f(canopy,valley)*.68);
  let tint=mix(vec3f(.387,.418,.423),vec3f(.194,.236,.17),ridge);
  let grain=(.39+.16*ridge)*(canopy-.5)+(.45+.29*ridge)*(crowns-.5);
  let shade=(1.+grain)*mix(1.,.74+.46*sun,ridge);
  return haze*mix(vec3f(1.),tint*shade,daylight);
}
fn ridgeVisibility(metres:f32, seam:f32)->f32 {
  return exp(-.000215*max(0.,metres-seam))*(1.-smoothstep(5300.,8000.,metres));
}
`;
const REGIONAL_RELIEF = /* wgsl */`
  let distXZ=length(in.P.xz-frame.cameraPos.xz);
  if(distXZ > 8000.){ discard; }
  let daylight=(1.-.67*frame.debug.x)*(1.-.75*frame.night);
  let sunSide=clamp(dot(in.N,frame.sunDir),0.,1.);
  let air=valleyAir(in.P,frame.horizonColor,daylight,sunSide);
  let appear=max(1.-smoothstep(frame.windDir.x,frame.windDir.y,distXZ),
    smoothstep(frame.windDir.y,frame.windDir.y+395.,distXZ));
  let visibility=ridgeVisibility(distXZ,frame.windDir.y);
  let valley=terrainNoise(in.P.xz*.006+in.P.y*.002);
  let canopy=terrainNoise(in.P.xz*.042+valley);
  let small=terrainNoise(in.P.xz*.158+vec2f(canopy,valley)*.68);
  let altitude=smoothstep(-30.,175.,in.P.y);
  let rock=1.-smoothstep(.67,.955,in.N.y);
  let exposure=clamp(.46+in.N.z*.59+in.N.x*.31+.32*(valley-.5),0.,1.);
  let pine=mix(vec3f(.097,.159,.111),vec3f(.169,.24,.163),valley);
  let oak=mix(vec3f(.196,.255,.138),vec3f(.395,.34,.188),canopy);
  let woods=mix(oak,pine,smoothstep(.25,.8,exposure+.22*altitude));
  // Elevation and normals stay independent of the land-cover estimates.
  let valid=smoothstep(.0,.09,in.color.b);
  let canopyMask=mix(.64+.36*altitude,in.color.r,valid);
  let shade=mix(.45,clamp((in.color.b-.1)/.9,0.,1.),valid);
  let water=valid*in.color.g*smoothstep(.968,.999,in.N.y);
  let urban=mix(vec3f(.135,.147,.165),vec3f(.68,.652,.58),shade);
  let rockBed=mix(woods,vec3f(.54,.51,.457),rock);
  let dry=mix(urban,rockBed,max(canopyMask,rock));
  let cover=mix(dry,vec3f(.118,.218,.285),water);
  let clusters=smoothstep(.19,.83,small*.61+canopy*.39);
  let detail=1.-smoothstep(2700.,6100.,distXZ);
  let grain=1.+(clusters-.5)*(.23+.47*detail)*(.48+.52*canopyMask)*(1.-water);
  let slopes=frame.horizonColor*cover*(.41+.94*sunSide)*grain;
  let strength=appear*daylight*(.77+.19*altitude);
  let glow=vec3f(.049,.03,.016)*valid*(1.-water)*(1.-canopyMask)*shade*
    frame.night*appear*(.47+small);
  let peak=mix(air,slopes,strength)+glow;
  r.color=vec4f(mix(frame.horizonColor,peak,visibility),1.);
`;
const atmosphere = new ShaderModule({ name: 'complex daylight atmosphere', code: ATMOSPHERE_NOISE + VALLEY_AIR + /* wgsl */`
fn panoramaUV(ray:vec3f, sunE:f32) -> vec2f {
  let e = asin(clamp(ray.y, 0.0, 1.0));
  let eImg = ${DRONE_SKY_SUN_E};
  let eS = clamp(sunE, 0.1, 1.45);
  let e2 = select(eImg + (e - eS) * (1.5708 - eImg) / (1.5708 - eS), e * eImg / eS, e < eS);
  let az = atan2(ray.x, -ray.z);
  let saz = atan2(frame.solarDir.x, -frame.solarDir.z);
  let u = fract(${DRONE_SKY_SUN_U} + ${DRONE_SKY_TURN} * (az - saz) / 6.2831853);
  let v = clamp(1.0 - e2 / 1.5707963, 0.001, 0.999);
  return vec2f(u,v);
}
fn skyFbm(p0: vec2f) -> f32 {
  var p = p0; var a = 0.5; var s = 0.0;
  for (var i = 0; i < 5; i++) { s += a * skyNoise(p); p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  return s;
}
// Fair-weather cumulus: domain-warped billows, gathered into separate puffs of varied
// size by a slow coverage field. (frame.cameraWaterHeight, unused by this view's water: the
// drone's sky, 0…1 — a few more puffs, their edges sharp. Twin: patchSky uDrone.)
fn cumulus(uv: vec2f) -> f32 {
  let k = frame.cameraWaterHeight;
  let warp = vec2f(skyFbm(uv * 0.7 + vec2f(3.1, 1.7)), skyFbm(uv * 0.7 + vec2f(8.3, 2.8))) - 0.5;
  let billow = skyFbm(uv * 1.7 + warp * 0.9);
  let cover = smoothstep(0.34, 0.6, skyNoise(uv * 0.85 + vec2f(5.0, 1.0)) * 0.7 + skyNoise(uv * 0.3 + vec2f(2.0, 7.0)) * 0.3);
  // Crisp, heaped edges where a puff is dense; nothing between puffs.
  return smoothstep(mix(0.5, 0.532, k), mix(0.6, 0.568, k), billow * (0.62 + 0.55 * cover) + 0.03 * k) * smoothstep(0.05 - 0.03 * k, 0.4 - 0.1 * k, cover);
}
// Weather (frame.debug): x overcast 0..1, y rain, z snow.
// The overcast deck's colour without its texture (grey by day, milky in snow, leaden in
// rain; the haze colour lit by the city at night). Twin of patchSky in complexScene.ts.
fn deckColor(ray: vec3f) -> vec3f {
  let day = 1.0 - frame.night;
  let e = clamp(ray.y, 0.0, 1.0);
  var grey = mix(vec3f(0.6, 0.64, 0.69), vec3f(0.8, 0.82, 0.85), frame.debug.z) * mix(1.0, 0.66, frame.debug.y);
  grey *= mix(0.35, 1.0, smoothstep(-0.12, 0.35, frame.solarDir.y));
  return mix(frame.horizonColor * 0.9 + vec3f(0.025, 0.02, 0.016), grey, day) * mix(0.93, 1.05, e);
}
// Clear-sky gradient, closed over by any overcast (also what glass reflects: no cloud
// noise per facade pixel).
fn skyBase(ray: vec3f) -> vec3f {
  let day = 1.0 - frame.night;
  let e = clamp(ray.y, 0.0, 1.0);
  let dusk = 1.0 - smoothstep(0.04, 0.45, frame.solarDir.y);
  let zenith = mix(vec3f(0.08, 0.27, 0.72), vec3f(0.24, 0.2, 0.34), dusk);
  // (the drone: the sky's horizon in the ground's haze colour, where the faded ground meets it)
  let horizon = mix(mix(vec3f(0.55, 0.71, 0.9), frame.horizonColor, dusk * 0.85), frame.horizonColor, frame.cameraWaterHeight * 0.75 * (1.0 - smoothstep(0.0, 0.25, ray.y)));
  let daySky = mix(horizon, zenith, pow(e, 0.55));
  let nightSky = mix(frame.horizonColor * 0.45, vec3f(0.006, 0.013, 0.04), pow(e, 0.35));
  return mix(mix(nightSky, daySky, day), deckColor(ray), frame.debug.x * smoothstep(-0.02, 0.06, ray.y) * 0.95);
}
// The sky with its clouds, without the sun disc (also what the water reflects).
fn skyClouds(ray: vec3f) -> vec3f { return skyCloudsOver(ray, skyBase(ray)); }
fn skyCloudsOver(ray: vec3f, base: vec3f) -> vec3f {
  let day = 1.0 - frame.night;
  var sky = base;
  if (ray.y > 0.0) {
    // A cloud layer overhead, seen in perspective; drifting slowly with the wind.
    // A curved cloud deck: near the horizon puffs flatten, but are not smeared into streaks.
    let uv = ray.xz / (ray.y + 0.22) * 1.35 + vec2f(frame.time * 0.005, frame.time * 0.0018);
    let d = cumulus(uv) * (1.0 - frame.debug.x);
    if (d > 0.002) {
      // Self-shadow: denser toward the sun means a darker underside.
      let toSun = normalize(frame.solarDir.xz + vec2f(0.0001, 0.0)) * 0.22;
      let k = frame.cameraWaterHeight;
      let lit0 = clamp(1.0 - (cumulus(uv + toSun) - d * 0.35) * 1.5, 0.0, 1.0);
      let lit = mix(lit0, smoothstep(0.12, 0.88, lit0), k);
      let sunTint = frame.sunColor / max(max(frame.sunColor.r, max(frame.sunColor.g, frame.sunColor.b)), 0.001);
      // (the drone's sky: shaded bases, bright tops, a silver lining toward the sun)
      var dayCloud = mix(mix(vec3f(0.6, 0.65, 0.74), vec3f(0.5, 0.56, 0.67), k), vec3f(1.06, 1.05, 1.02) * mix(vec3f(1.0), sunTint, 0.3) * (1.0 + 0.08 * k), lit);
      dayCloud += sunTint * k * 0.45 * pow(max(dot(ray, frame.solarDir), 0.0), 10.0) * (1.0 - smoothstep(0.3, 0.9, d));
      let cloud = mix(frame.horizonColor * 0.25, dayCloud, day);
      // Thin toward the horizon, where the haze takes over.
      sky = mix(sky, cloud, clamp(d * 1.25, 0.0, 0.97) * smoothstep(0.0, 0.08, ray.y));
    }
  }
  if (frame.debug.x > 0.001) {
    // The deck's texture: uneven thickness, darker ragged scud under rain.
    let uv = ray.xz / (max(ray.y, 0.0) + 0.3) * 0.9 + vec2f(frame.time * 0.012, frame.time * 0.004);
    let thick = skyFbm(uv * 0.8);
    let scud = smoothstep(0.52, 0.72, skyFbm(uv * 1.9 + vec2f(4.0, 9.0) + frame.time * 0.01));
    var deck = deckColor(ray) * (0.8 + 0.34 * thick) * (1.0 - 0.3 * frame.debug.y * scud);
    // The sun a pale glow behind thin cloud (snow, never rain).
    let sunHue = frame.sunColor / max(max(frame.sunColor.r, max(frame.sunColor.g, frame.sunColor.b)), 0.001);
    deck += sunHue * 0.22 * pow(max(dot(ray, frame.solarDir), 0.0), 18.0) * day * (1.0 - frame.debug.y) * smoothstep(-0.02, 0.1, frame.solarDir.y);
    sky = mix(sky, deck, frame.debug.x * smoothstep(-0.02, 0.06, ray.y) * 0.95);
  }
  return sky;
}
// Stars (frame.debug.w: how many show; frame.pad0: the sky's turn about the pole, from
// sidereal time). Twin of starField in complexScene.ts patchSky.
fn sHash3(p0: vec3f) -> vec3f { var p = fract(p0 * vec3f(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
fn starLayer(d: vec3f, scale: f32, density: f32, pr: f32, bright: f32, halo: f32, t: f32) -> vec3f {
  let c = floor(d * scale); let h = sHash3(c);
  if (h.x > density) { return vec3f(0.0); }
  let sd = normalize(c + 0.2 + 0.6 * sHash3(c + 17.0));
  let ang = length(d - sd); let k = h.z;
  var col = vec3f(1.15, 0.78, 0.58);
  if (k < 0.12) { col = vec3f(0.72, 0.82, 1.15); } else if (k < 0.6) { col = vec3f(1.0, 0.98, 0.95); } else if (k < 0.86) { col = vec3f(1.1, 0.95, 0.78); }
  let b = bright * (0.2 + 0.8 * pow(h.y, 3.0));
  let tw = 1.0 + mix(0.45, 0.22, frame.cameraWaterHeight) * sin(t * (1.5 + 5.0 * h.y) + h.x * 90.0) * sin(t * (2.3 + 3.0 * h.z) + h.y * 40.0);
  let core = exp(-pow(ang / (pr * 0.95), 2.0)) + halo * exp(-ang / (pr * 3.5));
  return col * b * tw * core;
}
fn starField(ray: vec3f, pr: f32) -> vec3f {
  let vis = frame.debug.w * mix(1.,.016+.16*smoothstep(.25,.98,ray.y),frame.cameraWaterHeight);
  if (vis < 0.002 || ray.y < -0.02) { return vec3f(0.0); }
  let k = vec3f(0.0, 0.6088, -0.7934);
  let cs = cos(-frame.pad0); let sn = sin(-frame.pad0);
  let d = ray * cs + cross(k, ray) * sn + k * dot(k, ray) * (1.0 - cs);
  let n = normalize(vec3f(0.42, 0.18, 0.89));
  let band = exp(-pow(dot(d, n) / 0.17, 2.0));
  let dust = skyFbm(vec2f(atan2(d.z, d.x) * 5.0, d.y * 7.0));
  let t = frame.time;
  let s = starLayer(d, 95.0, 0.5 + 0.4 * band, pr, 0.32, 0.0, t)
        + starLayer(d, 42.0, 0.45, pr, 0.85, 0.04, t)
        + starLayer(d, 15.0, 0.28, pr * 1.3, 2.6, 0.12 * (1.0 - frame.cameraWaterHeight), t);
  var milky = vec3f(0.022, 0.025, 0.036) * band * smoothstep(0.3, 0.75, dust) * (1.0 - 0.6 * smoothstep(0.55, 0.7, skyFbm(vec2f(atan2(d.z, d.x) * 11.0, d.y * 16.0))));
  // The drone's night (frame.cameraWaterHeight): a deeper field — a dense layer of faint stars
  // under the bright ones, a few brighter still (no glow past a star's own cell: it showed as a
  // box), and the Milky Way's band brighter,
  // warm along its core and cool at its edges, cut by its dark dust lanes.
  let dk = frame.cameraWaterHeight;
  var extra = vec3f(0.0);
  if (dk > 0.001) {
    extra = starLayer(d, 210.0, 0.28 + 0.5 * band, pr * 0.85, 0.16, 0.0, t) + starLayer(d, 11.0, 0.3, pr * 1.1, 3.2, 0.0, t);
    let lanes = smoothstep(0.5, 0.68, skyFbm(vec2f(atan2(d.z, d.x) * 14.0 + 3.0, d.y * 22.0)));
    let core = exp(-pow(dot(d, n) / 0.07, 2.0));
    milky = (mix(vec3f(0.03, 0.036, 0.06), vec3f(0.07, 0.058, 0.045), core) * band * (0.4 + 0.9 * smoothstep(0.25, 0.8, dust))) * (1.0 - 0.75 * lanes);
  }
  return (s + extra * dk + milky) * vis * smoothstep(-0.02, 0.22, ray.y);
}
fn complexSky(ray: vec3f, pr: f32) -> vec3f {
  let day = 1.0 - frame.night;
  var sky = skyBase(ray) + starField(ray, pr);
  sky+=vec3f(.043,.025,.018)*frame.night*frame.cameraWaterHeight*exp(-5.5*max(0.,ray.y));
  // (the drawn clouds, except under the drone's photographed sky by day: the two together showed
  // coarse painted clouds beside the photograph's)
  if (frame.cameraWaterHeight * frame.windSpeed < 0.5) { sky = skyCloudsOver(ray, sky); }
  let sun = clamp(dot(ray, frame.solarDir), 0.0, 1.0);
  let sunHue = frame.sunColor / max(max(frame.sunColor.r, max(frame.sunColor.g, frame.sunColor.b)), 0.001);
  let k = frame.cameraWaterHeight;
  // (the drone's sky: the sun's corona, no glare across the view)
  sky += sunHue * k * day * (1.0 - frame.debug.x) * smoothstep(-0.05, 0.05, frame.solarDir.y) * (pow(sun, 1400.0) * 0.8 + pow(sun, 120.0) * 0.12 + pow(sun, 10.0) * 0.035);
  return sky;
}` });
// The drone's sky picture (public/3d/drone/sky.jpg, SOURCES.md): where its sun is (u across the
// picture, elevation in radians), which way its azimuth runs, and its brightness against the sky.

const skyCode = /* wgsl */`
fn fragment(in: FSIn) -> vec4f {
  let p = frame.invProj * vec4f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0, 0.001, 1.0);
  let ray = normalize((frame.invView * vec4f(normalize(p.xyz / p.w), 0.0)).xyz);
  // (a pixel's angular size, for stars one pixel across)
  let pr = length(fwidth(ray));
  var c = complexSky(ray, pr);
  // The drone's day sky (frame.cameraWaterHeight: how much; frame.windSpeed: its picture is in):
  // photographed clouds (droneSkyTex, the upper hemisphere of a CC0 sky) turned so the picture's
  // sun lies at the view's sun, its elevations stretched to match (the horizon and the zenith
  // stay), faded out toward dusk, under an overcast and into the haze at the horizon.
  let k = frame.cameraWaterHeight * frame.windSpeed;
  if (k > 0.001 && ray.y > -0.02) {
    let sunE = asin(clamp(frame.solarDir.y, -1.0, 1.0));
    // By day the photograph is the sky. As the sun goes down the sky becomes the sunset's own
    // (skyBase: its warm horizon and dimming zenith), the photograph's clouds kept on it lit in the
    // sunset's colours — gold and rose toward the sun, grey-violet away from it; by night they
    // are gone and the sky is clear for the stars.
    let photoK = k * (1.0 - frame.debug.x);
    if (photoK > 0.001) {
      let photo = textureSampleLevel(droneSkyTex, smpLinearRepeat, panoramaUV(ray,sunE), 0.0).rgb * ${DRONE_SKY_GAIN};
      let hue = frame.sunColor / max(max(frame.sunColor.r, max(frame.sunColor.g, frame.sunColor.b)), 0.001);
      let fade = smoothstep(-0.015, 0.155, ray.y);
      let dayW = smoothstep(0.05, 0.32, sunE) * (1.0 - frame.night);
      let duskW = (1.0 - smoothstep(0.05, 0.32, sunE)) * smoothstep(-0.16, -0.01, sunE);
      // (the clouds in the photograph: its white, bright parts)
      let lum = dot(photo, vec3f(0.2126, 0.7152, 0.0722));
      let mx = max(photo.r, max(photo.g, photo.b));
      let mn = min(photo.r, min(photo.g, photo.b));
      let cloud = smoothstep(0.55, 0.85, mn / max(mx, 0.001)) * smoothstep(0.25, 0.7, lum);
      let toward = pow(max(dot(normalize(vec3f(ray.x, 0.0, ray.z) + vec3f(0.0001)), normalize(vec3f(frame.solarDir.x, 0.0, frame.solarDir.z) + vec3f(0.0001))), 0.0), 2.0);
      let lit = mix(vec3f(0.42, 0.36, 0.48), mix(vec3f(1.0, 0.55, 0.42), hue * vec3f(1.05, 0.82, 0.55), 0.5) * 1.25, toward) * (0.55 + 0.7 * lum);
      let low = 1.0 - smoothstep(-0.12, 0.0, sunE);
      let duskCloud = mix(lit, lit * vec3f(0.35, 0.3, 0.42), low);
      c = mix(c, photo, photoK * dayW * fade);
      c = mix(c, duskCloud, photoK * duskW * cloud * fade * 0.9);
    }
  }
  // A forward scattering lobe around the sun, strongest through
  // low-angle haze and suppressed in overcast and at night.
  let sunFacing=max(0.0,dot(ray,frame.solarDir));
  let air=pow(sunFacing,18.0)*.11+pow(sunFacing,125.0)*.22;
  c+=air*frame.sunColor*.14*frame.cameraWaterHeight*(1.0-frame.debug.x)
      *smoothstep(-.08,.055,frame.solarDir.y)*smoothstep(-.02,.075,ray.y);
  // Compose a single disc after the panorama. Chord distance avoids
  // the loss of precision in acos(dot) at small angles.
  let edge=max(.00001,pr*.38);
  let disc=1.-smoothstep(frame.solarRadius-edge,frame.solarRadius+edge,length(ray-frame.solarDir));
  let clear=(1.-frame.debug.x)*smoothstep(-edge,edge,ray.y);
  let tint=frame.sunColor/max(.001,max(frame.sunColor.r,max(frame.sunColor.g,frame.sunColor.b)));
  c+=tint*disc*clear*(1.-frame.night)*mix(2.,6.,frame.cameraWaterHeight);
  return vec4f(c, 1.0);
}`;

// Falling rain and snow: twin of PRECIP_GLSL / precipField in complexScene.ts (keep the
// two in step). Drops live on cylinders around the camera (PRECIP_RADII); a cylinder
// shows where nothing in the scene is nearer along the ray.
const PRECIP_WGSL = /* wgsl */`
fn pHash(p: vec2f) -> f32 { var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
fn rainAt(q0: vec2f, r: f32, pix: f32, t: f32, amount: f32, slant: f32) -> f32 {
  let cu = r * 0.024; let cv = cu * 7.0;
  var q = q0; q.x += q.y * slant; q.y += t * 8.5;
  let g = q / vec2f(cu, cv); let cell = floor(g); let f = g - cell;
  if (pHash(cell + r) > amount * 0.6) { return 0.0; }
  let x0 = 0.2 + 0.6 * pHash(cell + r + 1.7); let y0 = 0.25 * pHash(cell + r + 3.1);
  let w = max(0.0045, pix * 0.75);
  let across = smoothstep(w, 0.0, abs(f.x - x0) * cu);
  let along = (f.y - y0) / 0.7;
  return across * smoothstep(0.0, 0.2, along) * smoothstep(1.0, 0.55, along) * min(1.0, 0.0045 / w * 1.6);
}
fn snowAt(q0: vec2f, r: f32, pix: f32, t: f32, amount: f32) -> f32 {
  let c = r * 0.045;
  var q = q0; q.y += t * 0.735;
  let g = q / c; let cell = floor(g); let f = g - cell;
  let h = pHash(cell + r);
  if (h > amount * 0.42) { return 0.0; }
  var p0 = vec2f(0.3 + 0.4 * pHash(cell + r + 1.7), 0.3 + 0.4 * pHash(cell + r + 3.1));
  p0.x += sin(t * 1.3 + h * 40.0) * 0.14;
  let rad = 0.007 + 0.008 * pHash(cell + r + 5.3); let rr = max(rad, pix * 0.9);
  let d = length((f - p0) * c);
  return smoothstep(rr, rr * 0.3, d) * min(1.0, pow(rad / rr, 2.0) * 1.4);
}
fn precipitate(c0: vec3f, uv: vec2f) -> vec3f {
  let rain = frame.debug.y; let snow = frame.debug.z;
  if (rain < 0.001 && snow < 0.001) { return c0; }
  let p = frame.invProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.001, 1.0);
  let ray = normalize((frame.invView * vec4f(normalize(p.xyz / p.w), 0.0)).xyz);
  let fwd = normalize((frame.invView * vec4f(0.0, 0.0, -1.0, 0.0)).xyz);
  let size = vec2f(textureDimensions(sceneDepth));
  let d = textureLoad(sceneDepth, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * size), 0).x;
  // (nothing drawn: the sky, as far as can be)
  var sceneZ = 1e9;
  if (d > 0.0) { sceneZ = viewDepth(d); }
  let pixAngle = 2.0 / (frame.proj[1][1] * frame.resolution.y);
  let hl = max(length(ray.xz), 1e-4);
  let side = smoothstep(0.12, 0.45, hl);
  let rainTint = frame.horizonColor * 1.35 + 0.025;
  let snowTint = frame.horizonColor * 1.7 + 0.05;
  var c = c0;
  let radii = array<f32, 5>(28.0, 16.0, 9.0, 5.0, 2.5);
  for (var i = 0; i < 5; i++) {
    let r = radii[i];
    let t = r / hl;
    if (t * dot(ray, fwd) > sceneZ) { continue; }
    let w = frame.cameraPos + ray * t;
    let q = vec2f(atan2(ray.z, ray.x) * r, w.y);
    let pix = t * pixAngle;
    var a = 0.0; var s = 0.0;
    if (rain > 0.001) { a = rainAt(q, r, pix, frame.time, rain, 0.18); }
    if (snow > 0.001) { s = snowAt(q, r, pix, frame.time, snow); }
    let k = clamp(a * 0.34 + s * 0.9, 0.0, 1.0) * exp(-t * 0.012) * side;
    c = mix(c, mix(rainTint, snowTint, s / max(a + s, 0.001)), k);
  }
  return c;
}`;

// Ambient occlusion in screen space, at half resolution (after N8AO / Alchemy AO, McGuire
// 2011): what the flat sky and bounce light miss — where a building meets the ground, the
// window reveals and slab undersides, the ground under trees and between blocks. The
// radius follows the distance (a metre up close, several from the overview), so corners
// read at every zoom. Normals come from the depth (the forward pass writes none).
const finishCode = /* wgsl */`
fn fragment(in: FSIn) -> vec4f {
  let px = 1.0 / vec2f(textureDimensions(src));
  let size = vec2i(textureDimensions(src));
  let ip = vec2i(in.pos.xy);
  var c = textureLoad(src, ip, 0).rgb;
  c = select(min(c, vec3f(30000.0)), vec3f(0.0), c != c);
#if AO
  // (before the edge filter: a sampled blur of the occlusion, whole-screen)
  let aoTexel = textureSampleLevel(aoTex, smpLinearClamp, in.uv, 0.0);
  let finalZ = viewDepth(max(textureLoad(sceneDepth, vec2i(in.uv * vec2f(textureDimensions(sceneDepth))), 0).x, 1e-6));
  // (a plant or the water in front of the depth the occlusion was taken at: unshaded)
  let occl = select(1.0, aoTexel.r, abs(finalZ - aoTexel.g) < finalZ * 0.03 + 0.3);
#endif
  // Small edge-aware filter at internal resolution reduces facade shimmer.
  let a = textureLoad(src, clamp(ip + vec2i(1, 0), vec2i(0), size - 1), 0).rgb;
  let b = textureLoad(src, clamp(ip + vec2i(-1, 0), vec2i(0), size - 1), 0).rgb;
  let d = textureLoad(src, clamp(ip + vec2i(0, 1), vec2i(0), size - 1), 0).rgb;
  let e = textureLoad(src, clamp(ip + vec2i(0, -1), vec2i(0), size - 1), 0).rgb;
  let edge = length(a - b) + length(d - e);
  let mean4 = (a + b + d + e) * 0.25;
  // A restrained detail pass on resolved midtones. Keep the existing edge
  // filter on high contrast silhouettes and never create a halo outside
  // the colour range of the neighbouring pixels.
  let strength = frame.cameraWaterHeight * smoothstep(0.015,0.07,edge) * (1.0-smoothstep(0.16,0.48,edge));
  let minimum = min(min(a,b),min(d,e));
  let maximum = max(max(a,b),max(d,e));
  let detail = clamp(c + (c-mean4) * 0.28, min(c,minimum), max(c,maximum));
  c = mix(mix(c,detail,strength), (mean4+c)*0.5, smoothstep(0.15, 0.8, edge) * 0.65);
#if AO
  c *= occl;
#if AO_SHOW
  return vec4f(vec3f(occl), 1.0);
#endif
#endif
  c = precipitate(c, in.uv);
  c *= frame.exposure;
#if BLOOM
  c += textureSampleLevel(bloomTex, smpLinearClamp, in.uv, 0.0).rgb * bloom.strength;
#endif
#if TONEMAP_NEUTRAL
  // Khronos PBR Neutral: base colours come out as painted (no ACES hue skew and
  // oversaturation of the facades and grass); highlights roll off into white.
  c *= 1.45;
  let lo = min(c.r, min(c.g, c.b));
  c -= select(0.04, lo - 6.25 * lo * lo, lo < 0.08);
  let peak = max(c.r, max(c.g, c.b));
  if (peak > 0.76) {
    let newPeak = 1.0 - 0.0576 / (peak - 0.52);
    c *= newPeak / peak;
    c = mix(c, vec3f(newPeak), 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0));
  }
  c = clamp(c, vec3f(0.0), vec3f(1.0));
  c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
#else
  c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  c = pow(c, vec3f(1.0 / 2.2));
#endif
  return vec4f(c, 1.0);
}`;
// Bloom (Jimenez 2014, Call of Duty: Advanced Warfare): the bright part of the frame
// (lit windows, street lamps, the sun on glass) blurred through a chain of half-size
// levels and added back — light spilling round a lit window at night instead of a
// hard-edged rectangle. 13-tap downsample (a soft threshold on the first), tent upsample.
const BloomUniforms = new UniformBlock('Bloom', { strength: ['f32', 0], threshold: ['f32', 1], exposure: ['f32', 1], pad: ['f32', 0] }, { label: 'complex bloom' });
const BLOOM_LEVELS = 5;
const BLOOM_THRESHOLD = /* wgsl */`
  c = select(min(c, vec3f(30000.0)), vec3f(0.0), c != c);
  c *= bloom.exposure;
  // soft knee over the threshold; very bright specks capped (no flicker from single pixels)
  let br = max(c.r, max(c.g, c.b));
  let knee = bloom.threshold * 0.5;
  let soft = clamp(br - bloom.threshold + knee, 0.0, 2.0 * knee);
  c *= max(soft * soft / (4.0 * knee + 1e-4), br - bloom.threshold) / max(br, 1e-4);
  c = min(c, vec3f(8.0));`;
const bloomDownCode = first => /* wgsl */`
fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(src, smpLinearClamp, uv, 0.0).rgb; }
fn fragment(in: FSIn) -> vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  let uv = in.uv;
  var c = tap(uv) * 0.125
    + (tap(uv + t * vec2f(-2.0, -2.0)) + tap(uv + t * vec2f(2.0, -2.0)) + tap(uv + t * vec2f(-2.0, 2.0)) + tap(uv + t * vec2f(2.0, 2.0))) * 0.03125
    + (tap(uv + t * vec2f(0.0, -2.0)) + tap(uv + t * vec2f(-2.0, 0.0)) + tap(uv + t * vec2f(2.0, 0.0)) + tap(uv + t * vec2f(0.0, 2.0))) * 0.0625
    + (tap(uv + t * vec2f(-1.0, -1.0)) + tap(uv + t * vec2f(1.0, -1.0)) + tap(uv + t * vec2f(-1.0, 1.0)) + tap(uv + t * vec2f(1.0, 1.0))) * 0.125;
  ${first ? BLOOM_THRESHOLD : ''}
  return vec4f(c, 1.0);
}`;
const bloomUpCode = /* wgsl */`
fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(src, smpLinearClamp, uv, 0.0).rgb; }
fn fragment(in: FSIn) -> vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  let uv = in.uv;
  let c = tap(uv) * 4.0
    + (tap(uv + vec2f(t.x, 0.0)) + tap(uv - vec2f(t.x, 0.0)) + tap(uv + vec2f(0.0, t.y)) + tap(uv - vec2f(0.0, t.y))) * 2.0
    + tap(uv + t) + tap(uv - t) + tap(uv + vec2f(t.x, -t.y)) + tap(uv + vec2f(-t.x, t.y));
  return vec4f(c / 16.0, 1.0);
}`;

// Look switches for side-by-side checks (?ao=0, ?tm=aces, ?bloom=0).
const lookParams = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const TONEMAP_NEUTRAL = lookParams.get('tm') !== 'aces';
const AO_ALLOWED = lookParams.get('ao') !== '0';
const BLOOM_ALLOWED = lookParams.get('bloom') !== '0';
const TAA_ALLOWED = lookParams.get('taa') !== '0';
// These full-screen passes replace every pixel. Loading yesterday's attachment first
// is wasted external-memory traffic on tile GPUs; additive bloom still loads its base.
const POST_CLEAR = [0, 0, 0, 0];
// Temporal anti-aliasing. The native view has no MSAA: window grids, railings and far rooflines
// stepped and shimmered, and the soft shadows' sampling noise showed (it was written to be
// resolved over frames). Each frame is drawn a sub-pixel off (Halton 2,3) and blended into the
// history, reprojected by depth and last frame's camera; the history is held to the colour range
// of the pixel's neighbours (no trails behind cars and people) and read with Catmull-Rom (no blur).
const TaaUniforms = new UniformBlock('Taa', { valid: ['f32', 0], moving: ['f32', 0], settled: ['f32', 0], reproject: 'mat4x4f' }, { label: 'complex taa' });
const TAA_CODE = /* wgsl */`
fn taaY(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25))); }
fn taaRgb(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
// (blended in a tone-mapped space: one bright highlight can't outweigh its neighbours)
fn taaTm(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn taaItm(c: vec3f) -> vec3f { return c / max(1e-4, 1.0 - max(c.r, max(c.g, c.b))); }
fn taaHistory(uv: vec2f) -> vec3f {
  let size = vec2f(textureDimensions(hist));
  let sp = uv * size; let t1 = floor(sp - 0.5) + 0.5; let f = sp - t1;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let a = (t1 - 1.0) / size; let b = (t1 + w2 / w12) / size; let c = (t1 + 2.0) / size;
  var r = textureSampleLevel(hist, smpLinearClamp, vec2f(b.x, a.y), 0.0).rgb * (w12.x * w0.y);
  r += textureSampleLevel(hist, smpLinearClamp, vec2f(a.x, b.y), 0.0).rgb * (w0.x * w12.y);
  r += textureSampleLevel(hist, smpLinearClamp, b, 0.0).rgb * (w12.x * w12.y);
  r += textureSampleLevel(hist, smpLinearClamp, vec2f(c.x, b.y), 0.0).rgb * (w3.x * w12.y);
  r += textureSampleLevel(hist, smpLinearClamp, vec2f(b.x, c.y), 0.0).rgb * (w12.x * w3.y);
  let ws = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / ws, vec3f(0.0));
}
fn fragment(in: FSIn) -> vec4f {
  let size = vec2i(textureDimensions(src));
  let p = vec2i(in.pos.xy);
  let cur = textureLoad(src, p, 0).rgb;
  if (taa.valid < 0.5) { return vec4f(cur, 1.0); }
  var puv = in.uv;
  var previous: vec3f;
  if (taa.moving > .5) {
    let d = textureLoad(sceneDepth, p, 0).x;
    let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
    let pc = taa.reproject * vec4f(ndc, d, 1.0);
    if (pc.w <= 0.0 || any(abs(pc.xy) > vec2f(pc.w))) { return vec4f(cur, 1.0); }
    puv = pc.xy / pc.w * vec2f(.5,-.5) + .5;
    previous = taaHistory(puv);
  } else {
    // The exact centre tap of the reconstruction kernel. Moving objects
    // are still clipped against the current neighbourhood below.
    previous = max(textureLoad(hist, p, 0).rgb,vec3f(0.));
  }
  let centerY = taaY(taaTm(cur));
  // the neighbours' colour range (mean and spread)
  var m1 = vec3f(0.0); var m2 = vec3f(0.0);
  var alongX=vec3f(0.); var alongY=vec3f(0.); var contrast=vec2f(0.);
  ${taaNeighbourhoodCode()}
  m1 /= 9.0; m2 /= 9.0;
  let sigma = sqrt(max(m2 - m1 * m1, vec3f(0.0)));
  let h = clamp(taaY(taaTm(previous)), m1 - sigma * 1.25, m1 + sigma * 1.25);
  // (more of the new frame while the view moves fast: less to reproject wrongly)
  let moved = length((puv - in.uv) * vec2f(size));
  let k = mix(0.1, 0.3, clamp(moved / 6.0, 0.0, 1.0));
  // Restore edge coverage as the stationary pattern settles. Reuse
  // the four cardinal taps, smoothing along an edge more than across it.
  // Horizontal or vertical mullions retain their full contrast. Moving
  // views keep the original temporal reconstruction and disocclusion.
  var observed=centerY;
  if(taa.settled>0.){
    let direction=(contrast.x+.002)/(contrast.x+contrast.y+.004);
    let tangent=.5*mix(alongX,alongY,direction);
    let coverage=mix(.31,.47,smoothstep(.006,.075,sigma.x));
    observed=mix(centerY,tangent,coverage*taa.settled);
  }
  return vec4f(taaItm(taaRgb(mix(h, observed, k))), 1.0);
}`;
// The surroundings in the reflections: what glass, car paint and wet paving reflect was the sky
// alone; a city's windows show the towers across from them. The scene is captured once into a
// cube around the complex (one face a frame, again when the light, the weather or the scene
// changes) and smooth surfaces reflect it, the ray carried out to a sphere round the complex
// so a tower far from the centre sees its own side of the street. Rough surfaces keep the sky.
const ENV_ALLOWED = lookParams.get('envmap') !== '0';
// Windows set into the wall: the glass and its frames sit 14 cm behind the facade, so seen at an
// angle the opening's side and head show (in the wall's paint, shaded) and the glass shifts
// within it. Drawn in the facade's own shader — no geometry is added — on the painted window grid
// of facadeSteps (openings 6–94 % across a bay, 10–84 % down a storey; every fourth bay the
// pilaster); near views only, fading out from 40 m to 140 m.
const RECESS_ALLOWED = lookParams.get('recess') !== '0';
const RECESS_WGSL = /* wgsl */`
{
  let uvT0 = in.uv * mat.uvemissiveMap.xy + mat.uvemissiveMap.zw;
  let cu = uvT0 * mat.room.xy; let cl = floor(cu); let f0 = fract(cu);
  let N0 = normalize(in.N);
  let a0 = dpdx(in.P); let a1 = dpdy(in.P); let b0 = dpdx(uvT0); let b1 = dpdy(uvT0);
  let a1p = cross(a1, N0); let a0p = cross(N0, a0);
  let T0 = normalize(a1p * b0.x + a0p * b1.x + vec3f(1e-7)); let B0 = normalize(a1p * b0.y + a0p * b1.y + vec3f(1e-7));
  let dv = normalize(in.P - frame.cameraPos);
  let r3 = vec3f(dot(dv, T0), dot(dv, B0), max(-dot(dv, N0), 0.05));
  let cellM = mat.room.zw;
  let depthM = 0.14 * (1.0 - smoothstep(40.0, 140.0, length(in.P - frame.cameraPos)));
  let lo = vec2f(0.06, 0.10) * cellM; let hi = vec2f(0.94, 0.84) * cellM;
  let p0 = f0 * cellM;
  let bay = ((i32(cl.x) % 4) + 4) % 4;
  if (depthM > 0.002 && bay != 3 && all(p0 > lo) && all(p0 < hi)) {
    let q = p0 + r3.xy * (depthM / r3.z);
    if (all(q > lo) && all(q < hi)) { puv = in.uv + (q - p0) / cellM / (mat.room.xy * mat.uvemissiveMap.xy); }
    else {
      reveal = 1.0;
      // (the wall's own paint, from beside the opening in the same bay)
      revealUV = (((cl + vec2f(0.03, 0.47)) / mat.room.xy) - mat.uvemissiveMap.zw) / mat.uvemissiveMap.xy;
    }
  }
}
`;
// Depth belongs to a specific capture. Keep it paired with that cube
// until all six replacement faces have been rendered and the pair swaps.
const PROBE_RANGE_WGSL = /* wgsl */`
  fn probeRadius(uv:vec2f) -> f32 {
    let size=vec2i(textureDimensions(probeDepth));
    let texel=clamp(vec2i(uv*vec2f(size)),vec2i(0),size-1);
    let depth=textureLoad(probeDepth,texel,0).x;
    if(depth<=.000001){return 320.;}
    let ndc=vec2f(uv.x*2.-1.,1.-uv.y*2.);
    let q=frame.invProj*vec4f(ndc,depth,1.);
    return min(320.,length(q.xyz)/max(.000001,abs(q.w)));
  }
  fn fragment(in: FSIn) -> vec4f {
    // Integrate a small neighbourhood in angular space. Using sharp
    // single-texel depth made a reflected skyline split at thin occluders.
    // Average in inverse metres. The displacement is proportional to
    // inverse depth, so a narrow strip of sky cannot drag the near wall
    // to infinity. The broad footprint also bounds the angular gradient.
    // Two moments of inverse radius survive linear filtering across cube
    // texels. Scale to keep distant values in the normal range of fp16.
    var sum=vec2f(0.);
    for(var y=0;y<4;y++){
      for(var x=0;x<4;x++){
        let du=(vec2f(f32(x),f32(y))-1.5)/128.;
        let inverse=64./max(1.,probeRadius(in.uv+du));
        sum+=vec2f(inverse,inverse*inverse);
      }
    }
    return vec4f(sum/16.,0.,1.);
  }
`;
const LOCAL_PROBE_WGSL = /* wgsl */`
  // A footprint crossing the skyline contains two incompatible depths.
  // Reject its warp using the relative variance instead of interpreting
  // the filtered radius as a wall. This also handles grazing silhouettes.
  fn reflectedRange(m:vec2f)->vec2f {
    let mean=max(.0001,m.x);
    let spread=max(0.,m.y/(mean*mean)-1.);
    return vec2f(64./mean,1.-smoothstep(.003,.065,spread));
  }
  fn rangeDirection(ray:vec3f, centre:vec4f, ranges:texture_cube<f32>, base:vec3f, roughness:f32) -> vec3f {
    let offset = envP-centre.xyz;
    let distance = length(offset);
    if(env.localRange < .5 || distance>75. || roughness>=.235){return base;}
    let first=reflectedRange(textureSampleLevel(ranges,smpLinearClamp,base,0.).rg);
    let radius=first.x;
    // Do not bend a distant sky ray or project the near face back onto itself.
    if(radius<=distance+1.5 || radius>=centre.w || first.y<=0.){return base;}
    let projected=reflectedProbeDirection(ray,vec4f(centre.xyz,radius));
    let confidence=first.y*smoothstep(1.5,11.,radius-distance)
       *(1.-smoothstep(.82,1.,radius/centre.w))
       *(1.-smoothstep(28.,75.,distance))*(1.-smoothstep(.15,.235,roughness));
    // One bounded reprojection to test the candidate against the same
    // capture. Never use a new foreground occluder as a continuation of
    // the first wall. Smoothly retreat at depth and confidence transitions.
    let delta=projected-base;
    let limit=mix(.031,.008,smoothstep(.09,.18,roughness));
    let shift=delta*min(1.,limit/max(.0001,length(delta)));
    if(dot(shift,shift)<.000001){return normalize(base+shift*confidence);}
    let next=reflectedRange(textureSampleLevel(ranges,smpLinearClamp,base+shift,0.).rg);
    let agrees=next.y*(1.-smoothstep(.055,.23,abs(next.x-radius)/radius));
    let weight=mix(1.,agrees,smoothstep(.001,.006,length(shift)));
    return normalize(base+shift*confidence*weight);
  }
`;
const supportsLocalProbe = () => (GPU.device?.limits.maxSampledTexturesPerShaderStage ?? 0) >= 24;
const envRangeTexture = () => envView?.env?.range ?? envTexture();
const prevRangeTexture = () => envView?.env?.rangeBack ?? envPrevTexture();

const ENV_SIZE = 256;
const EnvUniforms = new UniformBlock('Env', { probe: ['vec4f', [0, 25, 0, 320]], priorProbe: ['vec4f',[0,25,0,320]], on: ['f32', 0], fade: ['f32', 1], localRange: ['f32', 0], pad2: ['f32', 0] }, { label: 'complex env' });
let envView = null, envBlank = null;
const envTexture = () => envView?.env?.tex ?? (envBlank ??= new Texture({ width: 4, height: 4, dimension: 'cube', format: 'rgba16float', usage: ['sample', 'render'], label: 'complex env blank' }));
// (the capture before the current one: the reflections fade from it — env.fade — not jump)
let skyReflectionBlank;
const skyReflectionTexture=()=>envView?.droneSkyTex ?? (skyReflectionBlank??=new Texture({
  width:1,height:1,format:'rgba8unorm-srgb',usage:['sample','copyDst'],label:'empty sky reflection'
}));
const envPrevTexture = () => envView?.env?.back ?? envTexture();
// Cube faces +x, -x, +y, -y, +z, -z: where each looks and its up. A WebGPU cube's faces are laid
// out left-handed against the scene's right-handed camera, so no turn of the camera matches them;
// each face is drawn of the scene mirrored in z (look and up below, mirrored) and read with z
// mirrored back (envDir), the two mirrors cancelling.
const ENV_FACES = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, -1, 0, 1, 0], [0, 0, 1, 0, 1, 0]];
const HALTON = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const INTERIOR_ALLOWED = lookParams.get('int') !== '0';
const DETAIL_ALLOWED = lookParams.get('detail') !== '0';

// Interior mapping (van Dongen 2008; the windows of Marvel's Spider-Man, Cities: Skylines
// II): behind each pane of clear glass a room — back wall, side walls, floor and ceiling —
// found by casting the view ray into a box one bay wide, one storey high and a room deep.
// No textures: per-room colours and furniture from a hash of the window's cell. By day it
// is lit through the window (bright near the glass, dim at the back); a lit window at
// night (the lit-window colour) is a room under its ceiling lamp. The glass itself turns
// clear, reflecting like double glazing. Painted cells: 8 bays by 8 storeys a texture
// tile (facadeSteps), the storey's floor at the top of its slab band.
// Derivatives execute for every fragment before the glass-mask branch. Calling
// them only behind roomOpen uses non-uniform control flow and has indeterminate
// results on WGSL implementations (including black/invalid room lighting).
export const INTERIOR_DERIVATIVES_WGSL = /* wgsl */`
  let roomUV = puv * mat.uvemissiveMap.xy + mat.uvemissiveMap.zw;
  let roomDx = dpdx(in.P); let roomDy = dpdy(in.P);
  let roomUVdx = dpdx(roomUV); let roomUVdy = dpdy(roomUV);
  let roomFilter = max(fwidth(roomUV * mat.room.xy).x, fwidth(roomUV * mat.room.xy).y);
`;
export const INTERIOR_WGSL = /* wgsl */`
  let uvT = in.uv * REPEAT + OFFSET;
  let cellUV = uvT * GRID;
  let cell = floor(cellUV);
  let fc = fract(cellUV);
  let Ng = normalize(in.N);
  let iq0 = roomDx; let iq1 = roomDy; let ist0 = roomUVdx; let ist1 = roomUVdy;
  let iq1p = cross(iq1, Ng); let iq0p = cross(Ng, iq0);
  let Tn = normalize(iq1p * ist0.x + iq0p * ist1.x + vec3f(1e-7));
  let Bn = normalize(iq1p * ist0.y + iq0p * ist1.y + vec3f(1e-7));
  let dW = normalize(in.P - frame.cameraPos);
  let rd = vec3f(dot(dW, Tn), dot(dW, Bn), max(-dot(dW, Ng), 0.04));
  let rh = vec3f(skyHash(cell), skyHash(cell + 17.3), skyHash(cell + 41.9));
  // (the cell's v runs down the wall: its ceiling at CEIL, its floor at FLOOR of the storey)
  let RW = BAYW; let RH = STOREY; let RC = STOREY * CEIL; let RF = STOREY * FLOOR; let RD = 3.6 + 2.2 * rh.z;
  let rp = vec3f(fc.x * RW, fc.y * RH, 0.0);
  let rdx = select(min(rd.x, -1e-4), max(rd.x, 1e-4), rd.x >= 0.0);
  let rdy = select(min(rd.y, -1e-4), max(rd.y, 1e-4), rd.y >= 0.0);
  let tx = (select(0.0, RW, rd.x >= 0.0) - rp.x) / rdx;
  let ty = (select(RC, RF, rd.y >= 0.0) - rp.y) / rdy;
  let tz = RD / rd.z;
  let th = min(tx, min(ty, tz));
  let hp = rp + rd * th;
  let wallC = mix(vec3f(0.78, 0.74, 0.67), vec3f(0.9, 0.89, 0.86), rh.x);
  let floorC = mix(vec3f(0.34, 0.24, 0.15), vec3f(0.64, 0.57, 0.47), rh.y);
  var col = wallC * 0.95; var lamp = 0.5;
  if (th == tz) {
    col = wallC * 0.9;
    // along the back wall: a sofa or cabinet, now and then a picture above it
    if (hp.y > RF - 0.85 && abs(hp.x - RW * 0.5) < RW * (0.25 + 0.2 * rh.y)) { col = mix(vec3f(0.2, 0.18, 0.17), vec3f(0.58, 0.52, 0.45), rh.x); }
    else if (rh.y > 0.55 && abs(hp.y - (RF - 1.75)) < 0.3 && abs(hp.x - RW * 0.5) < 0.45) { col = mix(vec3f(0.25, 0.3, 0.36), vec3f(0.62, 0.45, 0.32), rh.z); }
  } else if (th == ty) {
    if (rd.y >= 0.0) { col = floorC; lamp = 0.3; }
    else { col = vec3f(0.9); lamp = 1.0 - 0.7 * min(length(vec2f(hp.x - RW * 0.5, hp.z - RD * 0.5)) / RD, 1.0); }
  }
  let deep = sat(hp.z / RD);
  // (a room by day is several times darker than the sunlit wall outside it)
  let dayIn = (frame.skyIrradiance * PI * 0.3 + frame.sunColor * max(frame.sunDir.y, 0.0) * 0.035) * mix(0.85, 0.12, deep);
  var room = col * dayIn * INV_PI * 1.15 + s.emissive * col * (0.5 + 1.15 * lamp);
  // A window a few pixels across: the room's average (single cells would flicker).
  let avg = wallC * (dayIn * INV_PI * 0.7 + s.emissive * 0.95);
  room = mix(room, avg, smoothstep(0.12, 0.45, roomFilter));
  s.emissive = mix(s.emissive, room, roomOpen);
  s.albedo = mix(s.albedo, vec3f(0.012, 0.014, 0.016), roomOpen);
  s.metalness = mix(s.metalness, 0.0, roomOpen);
  s.roughness = mix(s.roughness, 0.05, roomOpen);
  s.specularIntensity = mix(s.specularIntensity, 3.3, roomOpen);`;

// A half-alpha texel is covered by water, a full texel is dry. Blend
// through the filtered coverage of the map rather than thresholding it:
// a narrow diagonal ditch is only a few texels across even at full size.
const FAR_BANK = /* wgsl */`{
  s.roughness = .95;
  if (ft.a < .999) {
    let p = in.P.xz;
    let cover = clamp((1.-ft.a)*(255./127.), 0., 1.);
    let farD = length(in.P-frame.cameraPos);
    let r = smoothstep(65.,320.,farD);
    let wet = smoothstep(.015,.98,cover);
    let silt = 4.*cover*(1.-cover);
    let shoal = terrainNoise(p*.32);
    let pool = mix(vec3f(.016,.062,.085),vec3f(.024,.085,.10),skyNoise(p*.02));
    let rim = mix(vec3f(.067,.058,.032),vec3f(.105,.099,.063),shoal);
    s.albedo = mix(mix(ft.rgb,pool,wet),rim,.47*silt);
    let rough = mix(.38,.5,smoothstep(250.,2500.,farD));
    s.roughness = mix(.95,rough,wet);
    var ripple = vec2f(0.);
    if (r<1.) {
      ripple = (vec2f(terrainNoise(p*vec2f(.8,2.1)),terrainNoise(p*vec2f(2.7,1.3)+19.))-.5)*(.046*(1.-r));
    }
    let waterN = vec3f(ripple.x,1.,ripple.y);
    s.normal = normalize(mix(s.normal,waterN,wet)+vec3f(0.,.0001,0.));
  }
}`;

// Surface detail in world space, from noise alone (no textures to load): what a painted
// canvas cannot hold up close, faded out by the pixel's footprint so nothing shimmers far
// away. Each reads the albedo already sampled (s.albedo, linear).
//
// Ground: the painted land use tells the surface — grass (clumps, dry patches, blades),
// asphalt (aggregate grain, worn tone), light paving (20 x 10 cm blocks in running bond,
// joints and per-block tone, as on apartment-complex walks).
// Source photography includes lighting. Use its colour and pattern as
// evidence for the finish, not a second layer of shadows in the albedo.
const SURVEY_PHOTO = /* wgsl */`{
      let photo = max(s.albedo,vec3f(0.));
      let val = dot(photo,vec3f(.2126,.7152,.0722));
      let upright = 1.-smoothstep(.12,.62,abs(in.N.y));
      let preview = mat.shellLayout.w>.5;
      let curtain = mat.shellFinish.w==4.;
      let alloy = mat.shellFinish.w==3.;
      let masonry = clamp(mat.shellFinish.xyz,vec3f(.045),vec3f(.86));
      let film = mix(vec3f(.079,.151,.208),masonry,vec3f(.15,.19,.21));
      // Suppress exposure variation across floors, especially JPEG blacks.
      // Near zero there is no reliable hue. Do not amplify colour noise.
      let chroma = clamp((photo-vec3f(val))/(.085+val),vec3f(-.32),vec3f(.32));
      let detail = (val-.17)/(val+.17);
      let pigment = (vec3f(1.)+chroma*select(.68,.30,preview))*
          (1.+detail*select(.40,.095,preview));
      let ink = mix(photo,select(masonry,film,curtain)*pigment,upright);
      let cool = smoothstep(.012,.19,chroma.b-chroma.r);
      let pane = upright * select(cool*select(.6,.18,preview),.82+.14*cool,curtain);
      s.roughness = mix(select(.73,.42,alloy),.16,pane);
      s.metalness = mix(select(0.,.36,alloy),.14,pane);
      s.envIntensity = mix(s.envIntensity,1.82,pane);
      s.albedo = ink;
      // A thumbnail covers the entire building, not just this elevation.
      // Project the measured shell in metres before applying subpixel
      // coverage. All faces use the same vertical datum and floor count.
      let gridInfo = mat.shellLayout;
      let rel = in.P-mat.shellOrigin.xyz;
      let shellH = max(mat.shellOrigin.w,.01);
      let scale = vec2f(1./max(gridInfo.x,.1),gridInfo.y/shellH);
      // A slight change in survey triangle angle must not shear a row
      // of windows. Snap only within 5 degrees of the fitted axes.
      let rawEast = vec2f(-in.N.z,in.N.x);
      let azimuth = rawEast*inverseSqrt(max(.0001,dot(rawEast,rawEast)));
      let axisX = mat.shellFrame.xy;
      let axisY = vec2f(-axisX.y,axisX.x);
      let comp = vec2f(dot(azimuth,axisX),dot(azimuth,axisY));
      let major = select(axisY*sign(comp.y),axisX*sign(comp.x),abs(comp.x)>abs(comp.y));
      let diag = (axisX*sign(comp.x)+axisY*sign(comp.y))*.70710678;
      let aligned = select(major,diag,dot(azimuth,diag)>.996195);
      let east = select(azimuth,aligned,dot(azimuth,aligned)>.996195);
      let windowSeed = mat.shellFrame.zw*vec2f(137.7,41.3)+round(east*5.)*8.9;
      let face = vec2f(dot(rel.xz,east),rel.y)*scale;
      let px = max(fwidth(face),vec2f(.0001));
      // Continue through the lower storeys. The ungridded plinth,
      // roof house and distant LOD share the same unlit finish.
      let valid = upright * smoothstep(.22,.75,face.y) *
          (1.-smoothstep(.937,.985,rel.y/shellH));
      if(gridInfo.y>0. && valid>.001){
        let hotel = gridInfo.z==2.;
        let residential = gridInfo.z==1.;
        let louvres = gridInfo.z==3.;
        let q = fract(face);
        let gap = min(q,1.-q);
        // Use the building identity for a repeatable opening rhythm. A
        // thicker pier carries the slab edge between groups of apartments.
        let identity = mat.shellFrame.w;
        let pier = residential&&fract((floor(face.x)+identity)/3.)<.17;
        let trim = select(.032,.086+.021*fract(identity*.37),residential);
        let edgeWidth = select(trim,.166,pier);
        let opaque = select(.112,.071,curtain);
        let width = vec2f(edgeWidth,select(opaque,.143+.036*fract(identity*.41),hotel||residential));
        let sharp = 1.-smoothstep(vec2f(.15),vec2f(.68),px);
        let light = mix(1.-2.*width,smoothstep(width-.5*px,width+.5*px,gap),sharp);
        let seam = (1.-smoothstep(vec2f(.012)-px*.52,vec2f(.012)+px*.52,gap))*sharp;
        let bay = floor(face);
        let tone = terrainHash(bay+windowSeed);
        let tall = select(1.,.72,residential);
        let divided = (1.-smoothstep(.012-px.x*.5,.012+px.x*.5,abs(q.x-.5)))*sharp.x;
        // Fixed reveal depth. Clip the glass where a side jamb occludes it
        // from an oblique camera, without moving the measured exterior.
        let eyeRay = in.P-frame.cameraPos;
        let eyeDepth = max(.1,abs(dot(eyeRay,in.N)));
        let inset = select(.057,.169,residential||hotel);
        let offset = clamp(vec2f(dot(eyeRay.xz,east),eyeRay.y)/eyeDepth,vec2f(-5.),vec2f(5.))*scale*inset;
        let recessed = .5-abs(q+offset-.5);
        let inner = smoothstep(width-.5*px,width+.5*px,recessed);
        let jamb = light.x*light.y*(1.-inner.x*inner.y)*sharp.x*sharp.y;
        let transom = (1.-smoothstep(.006,.013+px.y*.58,abs(q.y-.327)))*sharp.y;
        let sash = select(0.,transom,residential&&!pier);
        let transparency = max(0.,light.x*light.y-jamb)*(1.-.83*divided*select(.11,1.,residential))*(1.-.82*sash);
        let wall = select(ink,mix(ink,masonry,.38),curtain);
        let tint = mix(vec3f(.058,.115,.149),vec3f(.096,.173,.2),tone);
        let closed = smoothstep(.65,.95,tone)*sharp.x*sharp.y;
        let shadeHeight = .25+.65*fract(tone*13.77);
        let blinds = closed*smoothstep(shadeHeight-px.y*.53,shadeHeight+px.y*.53,q.y);
        let rim = (1.-smoothstep(.01,.025+px.y,abs(q.y-shadeHeight)))*closed;
        let reveal = (1.-smoothstep(.0,.08+px.x,abs(q.x-width.x)))*sharp.x;
        let anodized = (1.-smoothstep(.011,.025+px.x,abs(q.x-1.+width.x)))*sharp.x;
        let interior = mix(mix(tint,film*pigment,.68),vec3f(.302,.302,.277),.67*blinds);
        let glass = interior*(1.-.29*reveal-.32*rim)+vec3f(.126,.134,.143)*anodized;
        let fins = (1.-smoothstep(.009-.5*px.y,.021+.5*px.y,abs(q.y-.168)))*sharp.y;
        let under = (1.-smoothstep(.02,.12+px.y,abs(q.y-.116)))*sharp.y;
        let masks = 1.-.45*smoothstep(.11,.32,chroma.r-chroma.b);
        let shade = 1.-.28*max(seam.x,seam.y)-.18*under;
        let metal = select(.24,.76,louvres);
        let cap = vec3f(.435,.481,.505);
        let cellPx = max(px.x,px.y);
        let weight = valid*masks*(1.-smoothstep(.53,1.1,cellPx))*select(.22,1.,preview);
        let border = 1.-smoothstep(.03,.074+px.x*.15,min(gap.x,gap.y));
        let darkFrame = mix(vec3f(.071,.087,.093),vec3f(.085,.098,.102),tone);
        let edge = border*sharp.x*sharp.y;
        let glazing = transparency*tall;
        let frameFinish = mix(wall,darkFrame,.82*edge);
        let shadowed = mix(frameFinish,frameFinish*.53,jamb);
        let sashMetal = mix(shadowed,darkFrame,.83*sash*light.x);
        let finish = mix(mix(sashMetal,glass,glazing)*shade,cap,metal*fins);
        s.albedo = mix(s.albedo,finish,weight);
        s.roughness = mix(s.roughness,mix(select(.63,.42,alloy),.145,glazing)-.045*fins,weight);
        s.metalness = mix(s.metalness,mix(select(0.,.36,alloy),.17,glazing)+.29*fins,weight);
        s.envIntensity = mix(s.envIntensity,1.+1.26*glazing,weight);
        // Subtle pane bow and a bright top lip. Avoid changing the
        // silhouette, the depth buffer or the original survey normals.
        let bow = (q-.5)*sharp;
        let warp = (tone-.5)*sharp.x*sharp.y*.017;
        let bend = (vec3f(east.x*bow.x,bow.y,east.y*bow.x)*.023+
          vec3f(east.x,1.,east.y)*warp)*glazing;
        s.normal=normalize(s.normal+weight*(bend+vec3f(0.,.16*fins*metal,0.)));
        // Photo shells have no emissive atlas. Use the sun, not the
        // visibility of stars, to light rooms on overcast nights too.
        let dusk = max(frame.night,1.-smoothstep(-.11,.055,frame.sunDir.y));
        let seed = windowSeed;
        let floorSeed = terrainHash(vec2f(bay.y,7.)+seed);
        let group = select(3.,1.,residential||hotel);
        let suite = vec2f(floor(face.x/group),bay.y);
        let key = terrainHash(suite+seed);
        let fill = select(.29,.43,residential||hotel)+.26*floorSeed;
        let distant = smoothstep(.17,.72,cellPx);
        let occupied = mix(1.-smoothstep(fill-.035,fill+.035,key),fill,distant);
        let warm = mix(vec3f(1.,.49,.23),vec3f(1.,.84,.62),fract(key*13.7));
        let lamp = select(mix(vec3f(.71,.87,1.),vec3f(1.,.89,.71),floorSeed),warm,residential||hotel);
        let power = dusk*occupied*mix(.64+floorSeed*.69,1.,distant);
        let opening = valid*glazing*(1.-.68*blinds);
        // Keep detail below the bloom shoulder even on cool office glass.
        // The average at sub-pixel scale represents lit interior surfaces.
        var roomLight = vec3f(select(.31,.41,residential||hotel));
        let nearRoom = (1.-smoothstep(50.,136.,length(eyeRay)))*(1.-smoothstep(.045,.145,cellPx));
        if(nearRoom*opening>.003){
          // Intersect the sight line with a metric room box behind the glass.
          // Shared office bays see the same room, including its furniture.
          let view = eyeRay/max(.001,length(eyeRay));
          let inward = max(.065,abs(dot(view,in.N)));
          let slope = vec2f(dot(view.xz,east),view.y)/inward;
          let roomSize = vec2f(gridInfo.x*group,shellH/gridInfo.y);
          let start = vec2f(fract(face.x/group),q.y)*roomSize;
          let travel = select(start,roomSize-start,slope>vec2f(0.))/max(abs(slope),vec2f(.0001));
          let depth = select(5.8,3.8,residential||hotel)+.87*key;
          let dist = min(depth,min(travel.x,travel.y));
          let hit = start+slope*dist;
          let local = hit/roomSize;
          let blur = clamp(cellPx*2.1,.014,.12);
          let side = travel.x<min(depth,travel.y);
          let ceiling = travel.y<min(depth,travel.x)&&slope.y>0.;
          let ground = travel.y<min(depth,travel.x)&&slope.y<=0.;
          var room = mix(vec3f(.57,.54,.48),vec3f(.87,.86,.82),fract(7.*key));
          if(side){room*=.67;}
          if(ground){
            let board = fract(hit.x*4.+.08*dist);
            room=mix(vec3f(.29,.19,.12),vec3f(.42,.42,.41),select(1.,.1,residential||hotel))*(.86+.14*board);
          }else if(ceiling){
            let panel = abs(fract(vec2f(hit.x,dist)/vec2f(1.4,1.8))-.5);
            let fixture = 1.-smoothstep(.19-blur,.19+blur,max(panel.x,panel.y*1.7));
            // Daylight reveals the diffuser, night reveals the lamp.
            let trim = smoothstep(.482-blur,.496,panel.x)+smoothstep(.482-blur,.496,panel.y);
            room=vec3f(.87-.077*trim)+vec3f(.12+1.65*dusk)*fixture;
          }else if(!side){
            let door = abs(local.x-.78)<.104&&hit.y<2.13;
            let artUV = abs(local-vec2f(.33,1.64/roomSize.y))*vec2f(1.,roomSize.y);
            let art = artUV.x<.15&&artUV.y<.31;
            if(door){room*=vec3f(.46,.36,.29);}
            if(art){
              let frameEdge = max(artUV.x/.15,artUV.y/.31);
              let artwork = mix(vec3f(.22,.39,.44),vec3f(.82,.65,.43),
                smoothstep(1.54,1.59,hit.y+.14*sin(hit.x*4.5+key*12.)));
              room*=select(artwork,vec3f(.16,.13,.12),frameEdge>.89);
            }
          }
          // Limit the solids to resolved near windows. This uses no
          // meshes, texture arrays or per-room draw calls.
          let objectFade = (1.-smoothstep(.028,.072,cellPx))*
              (1.-smoothstep(55.,93.,length(eyeRay)));
          var visibleDepth = dist;
          var objectWeight = 0.;
          if(objectFade>.001){
            let origin = vec3f(start,0.);
            let inv = vec3f(select(-1.,1.,slope.x>=0.)/max(abs(slope.x),.0001),
                            select(-1.,1.,slope.y>=0.)/max(abs(slope.y),.0001),1.);
            var solid = vec4f(room,dist);
            let centre = roomSize.x*.5;
            let timber = mix(vec3f(.31,.172,.099),vec3f(.65,.49,.33),fract(key*9.6));
            let steel = vec3f(.113,.136,.172);
            if(residential||hotel){
              let fabric = mix(vec3f(.213,.277,.31),vec3f(.621,.451,.296),fract(key*5.9));
              let seat = depth*.59;
              let seatX = centre+select(-.18,.18,key>.5);
              solid=roomSolid(solid,origin,inv,vec3f(seatX,.31,seat),vec3f(.994,.185,.411),fabric);
              solid=roomSolid(solid,origin,inv,vec3f(seatX,.725,seat+.29),vec3f(.991,.25,.129),fabric*.93);
              solid=roomSolid(solid,origin,inv,vec3f(seatX-.64,.69,seat+.05),vec3f(.191,.188,.095),fabric.bgr*1.41);
              solid=roomSolid(solid,origin,inv,vec3f(centre,.371,seat-1.02),vec3f(.57,.037,.292),timber);
              solid=roomSolid(solid,origin,inv,vec3f(centre,.173,seat-1.02),vec3f(.244,.173,.157),timber*.63);
              // A side bookcase varies in height and side independently of occupancy.
              let cabinetX = select(roomSize.x-.25,.25,key>.5);
              let cabinetH = .52+.59*fract(key*11.9);
              solid=roomSolid(solid,origin,inv,vec3f(cabinetX,cabinetH,depth-.67),vec3f(.22,cabinetH,.48),timber);
              let curtainU = start.x+slope.x*.18;
              let curtainW = .12+.43*fract(key*8.2);
              let curtain = min(curtainU,roomSize.x-curtainU);
              if(curtain<curtainW&&dist>.18){
                let pleat = .85+.12*cos(curtainU*43.)+.03*cos(curtainU*93.);
                solid=vec4f(vec3f(.75,.716,.661)*pleat,.18);
              }
            }else{
              let deskZ = depth*(.31+.19*fract(key*4.7));
              solid=roomSolid(solid,origin,inv,vec3f(centre,.786,deskZ),vec3f(1.79,.042,.418),timber);
              for(var j=0u;j<2u;j++){
                let offset = select(-1.,1.,j==1u);
                let deskX = centre+offset*.89;
                let screen = vec3f(deskX,1.193,deskZ);
                solid=roomSolid(solid,origin,inv,screen,vec3f(.352,.211,.042),steel*.54);
                solid=roomSolid(solid,origin,inv,screen-vec3f(0.,0.,.045),vec3f(.327,.184,.008),mix(steel,vec3f(.31,.54,.67),key));
                solid=roomSolid(solid,origin,inv,vec3f(deskX,.923,deskZ),vec3f(.038,.11,.037),steel);
                solid=roomSolid(solid,origin,inv,vec3f(centre+offset*1.644,.374,deskZ),vec3f(.053,.374,.316),steel);
                solid=roomSolid(solid,origin,inv,vec3f(deskX,.847,deskZ+.734),vec3f(.273,.347,.07),steel*.76);
              }
            }
            visibleDepth = solid.w;
            objectWeight = select(0.,objectFade,solid.w<dist);
            room = mix(room,solid.xyz,objectWeight);
          }
          let falloff = 1.-.40*dist/depth;
          let vertical = mix(.54,1.,smoothstep(.08,.92,local.y));
          let corner = min(min(local.x,1.-local.x),min(local.y,1.-local.y));
          let edgeAO = .72+.28*smoothstep(0.,.095,corner);
          let litWall = mix(vertical*edgeAO,1.,select(0.,1.,ceiling));
          room*=mix(falloff*litWall, .91-.27*visibleDepth/depth, objectWeight);
          roomLight=mix(roomLight,room,nearRoom);
          let through=nearRoom*opening*smoothstep(.12,.61,inward);
          // Interior daylight arrives from the opening, even when the
          // exterior wall is in shadow. Preserve the reflected sky.
          s.albedo=mix(s.albedo,room*.107+film*.10,through);
          s.emissive+=room*through*(1.-dusk)*.033;
          s.metalness=mix(s.metalness,.015,through);
          s.roughness=mix(s.roughness,.094,through);
          s.envIntensity=mix(s.envIntensity,1.08,through);
        }
        let transmission = select(.58,.94,residential||hotel);
        s.emissive+=lamp*roomLight*power*opening*transmission;
      }
    }`;

const GROUND_DETAIL = /* wgsl */`{
  let a = s.albedo; let lum = luminance(a);
  let hi = max(a.r, max(a.g, a.b)); let chroma = (hi - min(a.r, min(a.g, a.b))) / max(hi, 1e-4);
  let xz = in.P.xz;
  let px = max(length(fwidth(xz)), 1e-4);
  let fine = 1.0 - smoothstep(0.02, 0.09, px);
  let mid = 1.0 - smoothstep(0.15, 0.7, px);
  let broad = terrainNoise(xz * 0.07) * 0.6 + terrainNoise(xz * 0.23 + 3.7) * 0.4;
  // Keep all visible frequencies; a zero footprint weight needs no noise.
  var grain = 0.0;
  if (fine > 0.0) { grain = terrainNoise(xz * 3.1) * 0.5 + terrainNoise(xz * 7.3 + 1.3) * 0.5; }
  // The footprint contact bands darken all three channels. Absolute
  // green alone loses the lawn there, leaving a blurred ribbon of paint.
  let greenExcess=a.g-max(a.r,a.b);
  let greenShare=greenExcess/max(.04,hi);
  let turf=smoothstep(.043,.205,greenShare)*smoothstep(.019,.072,hi);
  let grass=max(smoothstep(.015,.06,greenExcess),turf*mid);
  let tar = (1.0 - grass) * (1.0 - smoothstep(0.05, 0.13, lum)) * (1.0 - smoothstep(0.15, 0.35, chroma));
  // Warm cultivated soil or exposed sandy ground. The damped neutral
  // boundary keeps paving joints out of harvested winter paddies.
  let loam=(1.-grass)*smoothstep(.009,.043,a.g-a.b)*smoothstep(.006,.031,a.r-a.g)
           *smoothstep(.052,.11,lum)*(1.-smoothstep(.32,.51,lum));
  // Interpolated grid normals already span neighbouring DEM samples.
  // Per-triangle screen derivatives here expose the diagonals of the mesh.
  let incline=abs(normalize(in.N).y);
  let level=smoothstep(.942,.997,incline);
  let mineral=(1.-grass)*(1.-loam)*smoothstep(.13,.28,lum)*(1.-smoothstep(.2,.4,chroma));
  let pave=mineral*level;
  let escarpment=mineral*(1.-level);
  var alb = a;
  // grass
  // (lawns read olive rather than paint-green; clumps and worn patches break them up)
  alb = mix(alb, vec3f(luminance(alb)) * vec3f(0.95, 1.12, 0.62) + alb * 0.25, grass * 0.45);
  let clump = mix(0.57, 1.26, broad) * mix(1.0, mix(0.74, 1.2, grain), fine);
  var dry = 0.0;
  if (grass * mid > 0.0) { dry = smoothstep(0.55, 0.8, terrainNoise(xz * 0.045 + 9.1)); }
  let meadow = mix(vec3f(0.61,0.66,0.54),vec3f(1.02,0.95,0.77),broad);
  alb *= mix(vec3f(1.0), clump * meadow, grass);
  alb = mix(alb, alb * vec3f(1.35, 1.1, 0.7), dry * grass * 0.7 * mid);
  // Irregular tufts and exposed soil across the metre-scale gaps
  // between the land-use map and its very fine detail.
  if (grass*mid > 0.01) {
    // Two wind directions in world metres break up the regular cells
    // of the land-cover map. Filter each scale before subpixel detail.
    let wind=mat2x2f(.8,.6,-.6,.8);
    let crosswind=mat2x2f(.3846154,-.9230769,.9230769,.3846154);
    // A change of slope exposes soil beneath a thin turf layer. Anchor
    // runnels to the hillside and smooth out the projected grain at distance.
    let hill=smoothstep(.035,.32,1.-abs(in.N.y));
    let fall=in.N.xz/max(.01,length(in.N.xz));
    let clods=turfRelief(wind*xz*1.37+vec2f(2.17,-1.53)*broad);
    let tufts=clods.x;
    let small=1.-smoothstep(.044,.218,px);
    var debris=.5;
    var slope=transpose(wind)*clods.yz*.123;
    if(small>.001){
      let tips=turfRelief(crosswind*xz*4.2+vec2f(tufts,-broad)*.71);
      debris=tips.x;
      slope+=transpose(crosswind)*tips.yz*(.178*small);
    }
    let exposed=smoothstep(.59,.84,.45*tufts+.4*dry+.15*mix(.5,debris,small));
    let blades=mix(tufts,debris,.65*small);
    var sod=mix(alb,vec3f(.17,.119,.073),exposed*.61);
    if(hill>.005){
      let bankUV=wind*xz*vec2f(.69,.76)+vec2f(in.P.y*.117,tufts*.21);
      let runnel=turfRelief(bankUV);
      let pocket=smoothstep(.46,.8,runnel.x*.56+tufts*.28+dry*.16);
      let wash=hill*pocket;
      let earth=mix(vec3f(.077,.058,.035),vec3f(.242,.178,.103),tufts);
      sod=mix(sod,earth*(.72+.49*debris),wash*.84);
      slope+=hill*(transpose(wind)*runnel.yz*.091-fall*.09*pocket);
    }
    let thatch=mix(vec3f(.87,.96,.91),vec3f(1.19,1.04,.79),
                   smoothstep(.31,.74,dry*.41+tufts*.37+broad*.22));
    alb=mix(alb,sod*thatch*(.59+.85*blades),grass*mid);
    let relief=vec3f(slope.x,0.,slope.y);
    s.normal=normalize(s.normal-(relief-in.N*dot(in.N,relief))*grass*mid*(1.-.73*exposed));
  }
  // (asphalt is a neutral dark grey, never the blue the painted plan and the sky tint give it)
  alb = mix(alb, vec3f(luminance(alb)) * vec3f(1.02, 1.0, 0.97), tar * 0.7);
  // asphalt: coarse aggregate, worn and patched (repairs a few metres across), the odd stain
  var agg = 1.0; var repair = 0.0; var stain = 0.0;
  if (tar > 0.0) {
    if (fine > 0.0) { agg = mix(0.72, 1.25, terrainHash(floor(xz * 45.0))); }
    repair = smoothstep(0.68, 0.72, terrainNoise(floor(xz * 0.4) * 0.37 + 11.0)) * 0.14;
    if (mid > 0.0) { stain = smoothstep(0.7, 0.9, terrainNoise(xz * 0.9 + 4.2)) * 0.18; }
  }
  alb *= mix(1.0, mix(0.84, 1.1, broad) * (1.0 - repair - stain * mid) * mix(1.0, agg, fine * 0.7), tar);
  // (stone chips catch the sun: a jittered normal per few centimetres, only up close)
  var chip = vec2f(0.0);
  if (fine * (tar + pave * 0.5) > 0.0) { chip = vec2f(terrainHash(floor(xz * 30.0) + 1.7), terrainHash(floor(xz * 30.0) + 8.3)) - 0.5; }
  s.normal = normalize(s.normal + vec3f(chip.x, 0.0, chip.y) * 0.22 * fine * (tar + pave * 0.5));
  // Rock and soil become visible on steep terrain. Preserve the land
  // use colour and leave roads, paved areas and flat lawns untouched.
  let bank = max(escarpment,(1.0-smoothstep(.69,.994,incline))*grass);
  // Hillside vegetation follows slope exposure at aerial distances.
  let stand=terrainNoise(xz*.031+vec2f(.72,-1.4)*broad);
  let wetSlope=clamp(.48+.73*in.N.z+.38*in.N.x+.35*(stand-.5),0.,1.);
  let crown=mix(vec3f(1.18,1.03,.79),vec3f(.57,.84,.78),wetSlope);
  alb*=mix(vec3f(1.),crown*(.72+.53*stand),grass*.81);
  let earth = mix(vec3f(0.075,0.059,0.045),vec3f(0.22,0.19,0.145),broad);
  alb=mix(alb,earth*(0.73+0.45*grain),bank*0.68);
  // The cadastral woodland fill has a cooler, darker green than park
  // grass. Blend through filtered edges and the baked stand mottling.
  // Terrain normals come from the local elevation grid, including cuts.
  let wooded = grass * (1.-smoothstep(.42,.61,a.r/max(.01,a.g)))
                       * smoothstep(.24,.345,a.b/max(.01,a.g));
  let hillside = max(wooded,bank);
  if (hillside>.015) {
    let f = terrainNoise(xz*.39+vec2f(1.4,-1.8)*broad);
    let lee = clamp(.5-in.N.z*.46+in.N.x*.23,.05,.95);
    let litter = smoothstep(.29,.67,f*.57+broad*.43+.07-lee*.17);
    let moss = mix(vec3f(.059,.082,.035),vec3f(.114,.145,.061),lee);
    let leaves = mix(vec3f(.138,.088,.046),vec3f(.227,.164,.091),broad);
    let bed = mix(moss,leaves,litter)*(.62+.64*f);
    let seam = in.P.y*.63+f*.27+in.P.x*.135+in.P.z*.074;
    let bedding = abs(fract(seam+.5)-.5);
    let split = (1.-smoothstep(.018,.066+.5*px,bedding))*mid;
    let face = smoothstep(.24,.88,bank+.36*(f-.5)+.14*escarpment);
    let stone = mix(vec3f(.109,.093,.076),vec3f(.328,.294,.24),clamp(.18+.48*f+.35*broad,0.,1.));
    var stratum = mix(bed,stone*(1.-.46*split),face);
    // Earth, oxide and pale stone all keep a neutral mineral base.
    // A survey cut should not pick up the grass scan's saturated tint.
    let rockHue=mix(vec3f(.91,.937,.946),vec3f(1.12,1.,.868),smoothstep(.27,.74,broad));
    stratum*=mix(vec3f(1.),rockHue,face);
    if (face*mid>.012){
      // Intersect two families of fissures at a shallow angle. The
      // narrow sunlit lip sits uphill of its own damp recess.
      let uv=vec2f(xz.x*.43-xz.y*.37+in.P.y*.19,seam);
      let fault=terrainNoise(uv*2.38+vec2f(broad,f));
      let fractured=fract(uv+vec2f(.14,.073)*(fault-.5)+.5)-.5;
      let w=.012+min(.21,.52*px);
      let crack=1.-smoothstep(vec2f(.0),vec2f(w*1.61,w),abs(fractured));
      let ledge=1.-smoothstep(.0,.027+w,abs(fractured.y-.049));
      let fade=mid*face*min(1.,.068/px);
      let displace=fade*(ledge-crack.y);
      stratum*=1.+fade*(.29*ledge-.53*max(crack.x,crack.y)+.34*(fault-.5));
      let tilt=vec3f(.11,.36,.08)*displace+vec3f(.17,.04,-.14)*sign(fractured.x)*crack.x*fade;
      s.normal=normalize(s.normal+tilt);
    }
    alb = mix(alb,stratum,clamp(hillside*(.45+.47*face),0.,1.));
    // Retain a granular stand under distant treetops, including a darker
    // floor in gullies. Reuse the land mask and the existing noise bands.
    let standView=wooded*(1.-face)*smoothstep(.26,1.23,px);
    let standTone=mix(vec3f(.085,.108,.042),vec3f(.038,.083,.052),wetSlope);
    let shadow=smoothstep(.17,.82,stand*.48+.31*broad+.21*f);
    alb=mix(alb,standTone*(.48+1.24*shadow),.81*standView);
    if (mid>.01) {
      let silt = terrainNoise(xz*2.25+f);
      // Specks follow an irregular soil field, with no repeated cell centres.
      let specks = smoothstep(.61,.91,terrainNoise(xz*16.1+vec2f(f,silt)*1.7));
      alb *= 1.+hillside*mid*((silt-.5)*.57+(grain-.5)*.54*fine+specks*fine*.42);
      s.normal = normalize(s.normal+vec3f(silt-.5,.0,f-.5)*hillside*mid*.24);
    }
    s.roughness=mix(s.roughness,.93-.14*face,hillside);
  }
  if (loam>.01) {
    let soilMoisture=terrainNoise(xz*.058+vec2f(broad*.78,.17));
    let bare=vec3f(1.055,1.,.86);
    let damp=vec3f(.61,.642,.626);
    let wetArea=smoothstep(.28,.81,soilMoisture*.58+broad*.42);
    let shade=mix(bare,damp,wetArea)*(.83+.35*broad);
    alb=mix(alb,alb*shade*(1.+.57*(grain-.46)*fine),loam);
    s.roughness=mix(s.roughness,.92-.27*wetArea,loam);
  }
  // Poured slabs and brick paths use different joint scales. In the
  // transition zone fade the brick bond before the slab relief appears.
  let poured = smoothstep(.31,.7,broad*.66+lum*.98);
  let bw = vec2f(0.2, 0.1);
  var q = xz / bw; q.x += 0.5 * step(0.5, fract(q.y * 0.5));
  let cellB = floor(q); let fb = fract(q);
  let joint = min(min(fb.x, 1.0 - fb.x) * bw.x, min(fb.y, 1.0 - fb.y) * bw.y);
  let jointK = (1.-smoothstep(.002,.007+px*.45,joint))*min(1.,.011/px);
  let fineP = (1.0 - smoothstep(0.012, 0.045, px))*(1.-poured);
  var blockTone = 1.0;
  if (fineP * pave * mid > 0.0) { blockTone = mix(0.9, 1.08, terrainHash(cellB + 3.1)); }
  alb *= mix(1.0, mix(0.93, 1.04, broad) * mix(1.0, blockTone * (1.0 - 0.32 * jointK), fineP), pave * mid);
  // The grid of small paving stones becomes subpixel well before the
  // expansion joints between sections. Filter the latter by pixel area.
  let slab = pave * mid * smoothstep(.89,.99,abs(in.N.y));
  // Differentiate monolithic apron and small paving, with a shared joint
  // antialiasing footprint and without a uniform dark grid over the city.
  if (slab > .005) {
    let run = vec2f(2.4,1.2);
    let st = xz / run;
    let edge = (.5-abs(fract(st)-.5))*run;
    let jointDist = min(edge.x,edge.y);
    let gap = (1.-smoothstep(.006,.019+px*.54,jointDist))*min(1.,.039/px);
    let dust = (1.-smoothstep(.01,.19+px*.4,jointDist))*(.05+.10*broad);
    let variation = terrainHash(floor(st)+19.12);
    let bleed=smoothstep(.53,.78,broad+.22*(grain-.5)*fine)*(.11+.10*variation);
    alb *= 1.+slab*(((variation-.5)*.12-gap*.36-dust)*(.22+.78*poured)-bleed);
    alb *= mix(vec3f(1.),vec3f(1.027,1.,.947),slab*poured);
    let close=slab*(1.-smoothstep(.036,.145,px));
    if (close>.003) {
      // Dirt gathers in a broken line along the uneven lips. Use a
      // signed slope on both sides, anchored to world metres across tiles.
      let porous=smoothstep(.29,.71,broad*.64+.36*mix(.5,grain,fine));
      let weather=close*poured*porous*(1.-smoothstep(.015,.14+px,jointDist));
      alb*=mix(vec3f(1.),vec3f(.74,.714,.659),weather);
      let lip=(1.-smoothstep(vec2f(.008),vec2f(.027+px*.42),edge))*min(1.,.027/px);
      let slope=sign(.5-fract(st))*lip*poured;
      let chamfer=(1.-smoothstep(vec2f(.002),vec2f(.008+px*.38),min(fb,1.-fb)*bw));
      let brick=sign(.5-fb)*chamfer*fineP*min(1.,.012/px);
      let normalXZ=(slope*.24+brick*.29)*close;
      s.normal=normalize(s.normal-vec3f(normalXZ.x,0.,normalXZ.y));
      s.roughness=mix(s.roughness,.86-.12*porous+.08*gap,close*poured);
    }
  }
  // GROUND_SCAN
  // GREEN_SCAN
  // Fill the dry contact zone between hard landscaping and planted soil.
  // Only the existing ground surface is shaded. Cool water and the
  // separate kerb / lane geometry must not acquire grains or leaf litter.
  let closeGround=1.-smoothstep(.042,.245,px);
  let dryGround=max(tar,smoothstep(-.006,.018,a.g-a.b)*(1.-smoothstep(.01,.042,a.b-a.r)));
  let parcelWeight=1.; // DRY_PARCEL
  if(closeGround>.001 && dryGround>.001 && parcelWeight>.001){
    let parcelBase=alb;
    let exposed=clamp(1.-max(max(grass,loam),max(tar,pave)),0.,1.);
    let fringe=smoothstep(.012,.19,greenShare)*(1.-smoothstep(.24,.46,greenShare));
    let earthShare=max(exposed,.72*fringe)*dryGround*closeGround;
    let bed=terrainNoise(xz*5.4+vec2f(.23,1.2)*broad);
    let nearGrain=1.-smoothstep(.014,.056,px);
    var grit=0.;
    if(nearGrain>0.){grit=terrainNoise(xz*29.4+vec2f(bed,.35)*1.72)-.5;}
    let earthTone=mix(vec3f(.091,.062,.041),vec3f(.235,.19,.134),bed);
    let mineral=mix(earthTone,vec3f(.112,.143,.047),smoothstep(.39,.74,bed+.2*grass));
    alb=mix(alb,mineral*(.66+.63*broad),.77*earthShare);
    let stone=tar+.58*pave;
    // Dark, achromatic contact bands in the parcel imagery represent
    // compacted mineral fill. Retain shade and lift the grey stone chips.
    let base=tar*closeGround*(1.-smoothstep(.05,.13,lum));
    alb=mix(alb,vec3f(.113,.101,.087)*(.62+.66*bed),.54*base);
    let gravel=clamp(earthShare+.65*loam+stone,0.,1.)*nearGrain;
    let fleck=smoothstep(.27,.45,grit)-.35*smoothstep(.15,.42,-grit);
    alb*=1.+gravel*(.67*grit+.48*fleck)+stone*closeGround*(bed-.5)*.47;
    // A blade and its narrow occlusion are anchored in the same cell.
    // Fade the whole pair, including the normal, before it can shimmer.
    let lawn=grass*nearGrain*(1.-.83*hillside);
    if(lawn>.01){
      let pos=xz*vec2f(10.,12.);
      let root=floor(pos);
      let seed=terrainHash(root);
      let dir=normalize(vec2f(seed-.51,.37-abs(seed-.46)*1.43)+vec2f(.001));
      let side=vec2f(-dir.y,dir.x);
      let jitter=fract(seed*vec2f(7.13,17.41))-.5;
      let p=fract(pos)-.5-jitter*.185;
      let u=dot(p,dir);
      let v=dot(p,side)-.31*u*u;
      let antialias=max(.015,px*6.);
      let blade=(1.-smoothstep(.028-antialias,.048+antialias,abs(v)+.051*u))
        *(1.-smoothstep(.18,.38,abs(u)))*min(1.,.012/px);
      let shade=(1.-smoothstep(.014,.094+antialias,abs(v-.075)))
        *(1.-smoothstep(.16,.36,abs(u)));
      let tip=mix(vec3f(.14,.203,.049),vec3f(.42,.315,.108),smoothstep(.64,.93,seed));
      alb=mix(alb*(1.-lawn*.29*shade),tip*(.91+u),blade*lawn*.86);
      s.normal=normalize(s.normal+vec3f(side.x,.06,side.y)*sign(v)*blade*lawn*.44*parcelWeight);
    }
    // Leaf litter gathers in pockets beside the building and under
    // woodland. Only shade unpaved land, with a filtered central vein.
    let litter=nearGrain*max(grass,earthShare)*(1.-pave)*smoothstep(.34,.75,broad+.21*wooded);
    if(litter>.02){
      let cell=floor(xz*4.2);
      let h=terrainHash(cell+81.);
      // Sparse near clearings, dense where wind piles litter.
      let pocket=terrainNoise(xz*1.36+vec2f(broad));
      let scatter=smoothstep(.31,.74,pocket*.66+fract(h*7.33)*.55);
      let seed=fract(h*23.71);
      let axis=normalize(vec2f(h-.462,seed-.53)+vec2f(.001));
      let side=vec2f(-axis.y,axis.x);
      let p=(fract(xz*4.2)-.5-(fract(h*vec2f(18.33,51.07))-.5)*.52)/4.2;
      let u=dot(p,axis);
      let v=dot(p,side)+2.16*u*u;
      let extent=.024+.034*seed;
      let body=abs(v)+.43*abs(u)+4.1*u*u;
      let size=extent*.44;
      let mask=(1.-smoothstep(size-px*.61,size+px*.61,body))*litter*scatter*min(1.,.024/px);
      let shadow=1.-smoothstep(.012,.036+px,abs(v-.009)+.51*abs(u+.005));
      let vein=(1.-smoothstep(.001,.0027+px,abs(v)))*min(1.,.004/px);
      let leaf=mix(vec3f(.159,.078,.023),vec3f(.371,.231,.068),seed);
      alb=mix(alb*(1.-.38*shadow*litter*scatter),leaf*(.88+4.5*u+.46*vein),mask);
      s.normal=normalize(s.normal+vec3f(side.x,0.,side.y)*mask*sign(v)*.31*parcelWeight);
    }
    let sky=smoothstep(.01,.29,frame.sunDir.y)*(1.-frame.night);
    let bounce=max(max(grass,loam),max(stone,earthShare));
    alb=mix(parcelBase,alb,parcelWeight);
    s.emissive+=alb*vec3f(.24,.217,.17)*sky*dryGround*closeGround*clamp(bounce,0.,1.)*parcelWeight;
  }
  // RIVER_MARGIN
  s.albedo = alb;
  s.roughness = s.roughness * mix(1.0, mix(0.86, 1.08, grain), fine);
}`;
// Same packed scan as the concrete structures. Explicit gradients keep
// the filtered normal continuous across material and tile boundaries.
const RIVER_MARGIN = /* wgsl */`{
  let reach=in.vs.bankReach;
  let land=(1.-smoothstep(2.8,6.7,reach))*smoothstep(-5.,-.7,reach);
  let natural=max(grass,max(loam,smoothstep(.018,.09,a.r-a.b)));
  let coverage=land*natural*(1.-pave)*(1.-tar);
  if(coverage>.002){
    let streak=terrainNoise(xz*.72+vec2f(stand,broad)*1.3);
    let sediment=terrainNoise(xz*2.1+vec2f(streak,broad));
    let wet=1.-smoothstep(-.68,1.65,reach+.86*(streak-.5)+.56*(sediment-.5));
    let bed=1.-smoothstep(.55,3.6,reach+(streak-.5)*2.2);
    let silt=mix(vec3f(.072,.052,.038),vec3f(.237,.186,.117),sediment);
    let grassTip=mix(vec3f(.056,.083,.026),vec3f(.205,.19,.063),streak);
    let rooting=smoothstep(.37,.71,.53*streak+.31*sediment+.16*broad);
    var shore=mix(alb,grassTip*(.73+.54*sediment),rooting*.78);
    shore=mix(shore,silt,bed*(1.-.63*rooting));
    let close=1.-smoothstep(.023,.134,px);
    if(close>.001){
      // Irregular alluvial stones, fixed in world space and filtered
      // before any individual stone becomes smaller than a pixel.
      let st=xz*4.8;
      let seed=terrainHash(floor(st));
      let q=fract(st)-.5-(fract(seed*vec2f(9.3,17.7))-.5)*.32;
      let axis=normalize(vec2f(seed-.53,.72-seed));
      let local=vec2f(dot(axis,q),dot(vec2f(-axis.y,axis.x),q))*vec2f(.87,1.26);
      let radius=.13+.148*fract(seed*31.);
      let feather=clamp(px*2.4,.014,.27);
      let pebbles=close*bed*smoothstep(.31,.73,seed*.57+.43*streak);
      let stone=pebbles*(1.-smoothstep(radius-feather,radius+feather,length(local)));
      let contact=pebbles*(1.-smoothstep(radius,radius+.14+feather,length(local-vec2f(.07))));
      let gravel=mix(vec3f(.081,.07,.064),vec3f(.302,.262,.20),fract(seed*7.31));
      shore=mix(shore*(1.-.38*contact),gravel*(1.-local.y*1.37),stone);
      s.normal=normalize(s.normal+vec3f(q.x,0.,q.y)*stone*coverage*1.65);
    }
    alb=mix(alb,shore*(1.-.41*wet),coverage);
    s.roughness=mix(s.roughness,.88-.49*wet,coverage);
  }
}`;
const GROUND_SCAN = /* wgsl */`
  let gx=dpdx(xz); let gz=dpdy(xz);
  if (slab > .005) {
    let sampleScale=1./GROUND_METRES;
    let stone=textureSampleGrad(detailMap,smpAnisoRepeat,xz*sampleScale,gx*sampleScale,gz*sampleScale);
    alb *= 1.+slab*.77*(stone.r-.5);
    s.normal=normalize(s.normal+vec3f(stone.g-.5,0.,stone.b-.5)*slab*.77);
    s.roughness=mix(s.roughness,stone.a,.46*slab);
  }
`;
// Land-use colour, slope and weather remain visible through the scans.
// Domain rotation for the second sample avoids axis-aligned repetition.
// Tangent normals follow the same transform as the diffuse photograph.
const GREEN_SCAN = /* wgsl */`
  let dx=dpdx(xz); let dy=dpdy(xz);
  // Project the relief into the two vertical planes of a cut as well
  // as the horizontal terrain. Never change the DEM or road clearance.
  // Derivatives must be evaluated outside the non-uniform slope branch.
  let dPdx=dpdx(in.P); let dPdy=dpdy(in.P);
  let slopeMask=max(bank,grass*smoothstep(.012,.195,1.-incline));
  let cutWeight=mat.soilLevel*slopeMask*(1.-smoothstep(.18,1.32,px));
  if(cutWeight>.002){
    let n=normalize(in.N);
    let n2=n*n;
    let weights=n2*n2;
    let blend=weights/max(dot(weights,vec3f(1.)),.0001);
    // Two different real-world scales separate the talus field from
    // fine gravel. Larger inclusions remain visible in oblique flight.
    let st=in.P*.124+vec3f(1.31,0.,2.73);
    let ax=dPdx*.124; let ay=dPdy*.124;
    var slopeTex=vec4f(0.);
    var rockNormal=vec3f(0.);
    if(blend.y>.001){
      let top=textureSampleGrad(soilMap,smpAnisoRepeat,st.xz,ax.xz,ay.xz);
      slopeTex+=top*blend.y;
      rockNormal+=vec3f(top.x-.5,0.,.5-top.y)*blend.y;
    }
    if(blend.x>.001){
      let side=textureSampleGrad(soilMap,smpAnisoRepeat,st.zy,ax.zy,ay.zy);
      slopeTex+=side*blend.x;
      rockNormal+=vec3f(0.,.5-side.y,side.x-.5)*blend.x;
    }
    if(blend.z>.001){
      let front=textureSampleGrad(soilMap,smpAnisoRepeat,st.xy,ax.xy,ay.xy);
      slopeTex+=front*blend.z;
      rockNormal+=vec3f(front.x-.5,.5-front.y,0.)*blend.z;
    }
    let talus=smoothstep(.23,.73,.53*slopeTex.b+.29*broad+.18*stand);
    let weathered=mix(vec3f(.074,.053,.041),vec3f(.314,.253,.186),talus);
    let rock=clamp(1.+(slopeTex.b-.396)*3.28,.41,1.77);
    let exposure=smoothstep(.21,.79,bank+.61*(talus-.5));
    alb=mix(alb,mix(alb,weathered,exposure*.72)*rock,cutWeight);
    let slopeNormal=rockNormal-n*dot(n,rockNormal);
    s.normal=normalize(s.normal+slopeNormal*cutWeight*1.46);
    s.roughness=mix(s.roughness,slopeTex.a,cutWeight*.54);
  }
  let farm=mat.soilLevel*loam*(1.-smoothstep(.06,.35,px));
  if(farm>.002) {
    let tint=textureSampleGrad(soilMap,smpAnisoRepeat,xz*.25,dx*.25,dy*.25);
    let turn=mat2x2f(.8,.6,-.6,.8);
    let off=textureSampleGrad(soilMap,smpAnisoRepeat,turn*xz*.157,turn*dx*.157,turn*dy*.157);
    let w=smoothstep(.2,.75,broad)*.76;
    let bumps=mix(tint.rg-.5,transpose(turn)*(off.rg-.5),w);
    alb*=clamp(1.+(mix(tint.b,off.b,w)-.396)*2.6*farm,.38,1.73);
    s.normal=normalize(s.normal+vec3f(bumps.x,0.,-bumps.y)*farm*1.85);
    s.roughness=mix(s.roughness,mix(tint.a,off.a,w),farm*.43);
  }
  let under=clamp(wooded+.54*bank,0.,1.);
  let nearby=grass*(1.-smoothstep(.06,.36,px));
  let lawn=nearby*(1.-under)*mat.scanA;
  let litterMix=nearby*under*mat.scanB;
  if (lawn>.002 || litterMix>.002) {
    let turn=mat2x2f(.8,.6,-.6,.8);
    let other=turn*xz+vec2f(3.6,1.2);
    let w=smoothstep(.26,.72,broad)*.65;
    var v=vec4f(0.);
    if (lawn>.002) {
      let i=textureSampleGrad(scanMapA,smpAnisoRepeat,xz*.4,dx*.4,dy*.4);
      let j=textureSampleGrad(scanMapA,smpAnisoRepeat,other*.277,turn*dx*.277,turn*dy*.277);
      let t=mix(i.rg-.5,transpose(turn)*(j.rg-.5),w);
      v+=vec4f(t,(mix(i.b,j.b,w)-.35)*4.1,mix(i.a,j.a,w)-s.roughness)*lawn;
    }
    if (litterMix>.002) {
      let i=textureSampleGrad(scanMapB,smpAnisoRepeat,xz/3.,dx/3.,dy/3.);
      let j=textureSampleGrad(scanMapB,smpAnisoRepeat,other*.218,turn*dx*.218,turn*dy*.218);
      let t=mix(i.rg-.5,transpose(turn)*(j.rg-.5),w);
      v+=vec4f(t,(mix(i.b,j.b,w)-.255)*4.25,mix(i.a,j.a,w)-s.roughness)*litterMix;
    }
    alb*=clamp(1.+v.b,.35,1.88);
    let bump=vec3f(v.x,0.,-v.y);
    s.normal=normalize(s.normal+(bump-in.N*dot(in.N,bump))*1.43);
    s.roughness+=.58*v.a;
  }
`;
const STREET_SCAN = /* wgsl */`
  let unpaved=material==2.;
  let pavement=select(1.,smoothstep(.14,.31,edge),material==1.);
  let nearScan=1.-smoothstep(.04,.28,m);
  let strength=select(mat.scanA*pavement,mat.scanB*(1.-shoulderGrass),unpaved)*nearScan;
  if (material<=2. && strength>.002) {
    var scanned:vec4f;
    if (unpaved) {
      let turn=mat2x2f(.8,.6,-.6,.8);
      let i=textureSampleGrad(scanMapB,smpAnisoRepeat,p*.25,xAxis*.25,yAxis*.25);
      let j=textureSampleGrad(scanMapB,smpAnisoRepeat,turn*p*.174,turn*xAxis*.174,turn*yAxis*.174);
      let w=.13+.6*smoothstep(.25,.68,variation);
      scanned=vec4f(mix(i.rg-.5,transpose(turn)*(j.rg-.5),w),(mix(i.b,j.b,w)-.396)*2.46,mix(i.a,j.a,w));
    } else {
      let i=textureSampleGrad(scanMapA,smpAnisoRepeat,p/3.,xAxis/3.,yAxis/3.);
      scanned=vec4f(i.rg-.5,(i.b-.316)*1.73,i.a);
    }
    s.albedo*=clamp(1.+scanned.b*strength,.42,1.72);
    s.normal=normalize(s.normal+vec3f(scanned.x,0.,-scanned.y)*1.65*strength);
    s.roughness=mix(s.roughness,scanned.a,.43*strength);
  }
  // Same metric projection and normal basis as the parcel grass. Use
  // explicit gradients so the scan stays stable on a draped, clipped road.
  let lawn=shoulderGrass*nearScan*mat.soilLevel;
  if (lawn>.003){
    let blade=textureSampleGrad(soilMap,smpAnisoRepeat,p*.4,xAxis*.4,yAxis*.4);
    let variation=clamp(1.+(blade.b-.35)*4.1,.35,1.88);
    s.albedo*=mix(1.,variation,lawn);
    let t=vec3f(blade.r-.5,0.,.5-blade.g);
    s.normal=normalize(s.normal+(t-in.N*dot(in.N,t))*1.43*lawn);
    s.roughness=mix(s.roughness,blade.a,.58*lawn);
  }
`;
// Flat roofs: urethane waterproofing in patches of wear and repair, the seams of its runs.
const ROOF_DETAIL = /* wgsl */`{
  let xz = in.P.xz;
  let px = max(length(fwidth(xz)), 1e-4);
  let m = terrainNoise(xz * 0.18) * 0.6 + terrainNoise(xz * 0.61 + 2.0) * 0.4;
  let d = (0.5 - abs(fract(xz / 4.5) - 0.5)) * 4.5;
  let seam = (1.0 - smoothstep(0.02, 0.06, min(d.x, d.y))) * (1.0 - smoothstep(0.04, 0.2, px));
  s.albedo *= mix(0.8, 1.1, m) * (1.0 - 0.2 * seam);
  s.roughness *= mix(0.82, 1.05, m);
}`;
// Walls: faint rain streaks run down from the slabs and sills, and the paint's tone drifts
// across a block (no two panels quite the same) — the clean CG sheen goes.
const WALL_WEATHER = /* wgsl */`if (abs(in.N.y) < 0.5) {
  let along = dot(in.P.xz, normalize(vec2f(-in.N.z, in.N.x) + vec2f(1e-5, 0.0)));
  let px = max(length(fwidth(in.P)), 1e-4);
  let streakWeight = 1.0 - smoothstep(0.3, 1.5, px);
  var streak = 0.0;
  if (streakWeight > 0.0) { streak = smoothstep(0.55, 0.9, terrainNoise(vec2f(along * 1.7, in.P.y * 0.07))) * streakWeight; }
  let drift = mix(0.95, 1.03, terrainNoise(vec2f(along * 0.035, in.P.y * 0.02) + 5.3));
  s.albedo *= drift * (1.0 - 0.09 * streak);
}`;
// Photographic detail over a painted surface: the scan's grain and relief projected in world
// space (walls by their run and height, tops from above) at its real size, strongest up
// close and gone by the time a texel would shimmer; a second, broad tap of the same scan
// gives the blotchy unevenness of real render and stone from further off. Glass and metal
// (the glazing and frames painted into the same texture) are left alone.
const DETAIL_WGSL = (metres, albedo, relief, avgRough) => /* wgsl */`{
  let dN = normalize(in.N);
  let dTop = abs(dN.y) > 0.7;
  let dRun = normalize(vec3f(-dN.z, 0.0, dN.x) + vec3f(1e-5, 0.0, 0.0));
  let dUV = select(vec2f(dot(in.P, dRun), in.P.y), in.P.xz, dTop) / ${metres.toFixed(3)};
  let dT = select(dRun, vec3f(1.0, 0.0, 0.0), dTop);
  let dB = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), dTop);
  let dFine = textureSample(detailMap, smpAnisoRepeat, dUV);
  let dBroad = textureSample(detailMap, smpAnisoRepeat, dUV * 0.21 + vec2f(0.37, 0.61));
  let dPx = max(length(fwidth(in.P)), 1e-4);
  let dNear = (1.0 - smoothstep(0.012, 0.07, dPx)) * (1.0 - smoothstep(0.3, 0.5, s.metalness));
  let dMid = (1.0 - smoothstep(0.15, 0.6, dPx)) * (1.0 - smoothstep(0.3, 0.5, s.metalness));
  s.albedo *= mix(1.0, dFine.r * 2.0, dNear * ${albedo.toFixed(2)}) * mix(1.0, dBroad.r * 2.0, dMid * ${(albedo * 0.7).toFixed(2)});
  let dn = dFine.gb * 2.0 - 1.0;
  s.normal = normalize(s.normal + (dT * dn.x + dB * dn.y) * dNear * ${relief.toFixed(2)});
  s.roughness = mix(s.roughness, s.roughness * clamp(dFine.a / ${avgRough.toFixed(3)}, 0.6, 1.4), dNear * 0.6);
}`;
// The modelled cars (gen-cars.py): each part from its uv slot. Only the body takes the
// instance's paint (a clear-coated finish); rims and trim chrome are metal, lamps glass.
// The same road surface response is used for the departure mesh and
// streamed tiles. Domain is in metres, independent of tile or texture origin.
const STREET_SURFACE = /* wgsl */`{
  let p = in.P.xz;
  let px = max(length(fwidth(p)), 0.0001);
  let close = 1.0 - smoothstep(0.08, 0.42, px);
  let patchTone = terrainNoise(p * 0.095);
  let wear = terrainNoise(p * 0.54 + patchTone);
  let grain = (luminance(s.albedo) - 0.055);
  // Weathered asphalt has a diffuse aggregate response, including
  // areas in the shade. Retain the source tones for markings.
  let gravel = terrainNoise(p*2.87+wear);
  let pavementPatch = smoothstep(.36,.69,patchTone+.09*wear);
  // A dry mineral binder scatters some light even under a tree
  // canopy. Keep the pavement texture, but soften its large cloudy patches.
  s.albedo = mix(s.albedo,vec3f(.116,.119,.122),.59+.22*(1.-close));
  s.albedo *= (.94+.12*pavementPatch)*(.95+.10*wear)*(1.0+(gravel-.5)*.18*close);
  let skyOpen=smoothstep(.02,.31,frame.sunDir.y)*(1.-frame.night);
  s.emissive+=s.albedo*(vec3f(.19,.181,.165)*skyOpen+vec3f(.055,.046,.034)*frame.night);
  s.roughness = clamp(0.66 + 0.22 * wear + 0.12 * patchTone + grain, 0.56, 0.97);
  // A seam follows the boundaries between asphalt repairs. Filter the
  // millimetre sealant as soon as its projected width becomes sub-pixel.
  let roadCoord = p*vec2f(0.073,0.053)+vec2f(patchTone,wear)*0.026;
  let seamDist=abs(fract(roadCoord+0.5)-0.5)*vec2f(13.7,18.87);
  let join=(1.0-smoothstep(0.017-px,0.017+px,min(seamDist.x,seamDist.y)))
    *min(1.0,0.04/px)*smoothstep(0.5,0.75,patchTone)*close;
  s.albedo *= 1.0-0.5*join;
  s.roughness *= 1.0-0.29*join;
  let n = normalize(in.N);
  let slope = dpdx(grain) * cross(dpdy(in.P),n) + dpdy(grain) * cross(n,dpdx(in.P));
  s.normal = normalize(s.normal - slope * min(0.018 / (px * px), 180.0) * close);
}`;
// Lateral coordinates interpolate with the actual road miters, even after
// footprint clipping and terrain draping. The lane split follows paint:
// positive side rounds down, negative side rounds up on odd two-way roads.
const LANE_WEAR = /* wgsl */`{
  // Rounding UV.y recovers the material and lane count. On a flaring
  // ramp only the tyres move laterally. The kerbs keep physical UV.x.
  let packed = round(abs(in.uv.y));
  let tag = floor(packed/32.);
  let material = select(0.,1.+floor(tag/640.),tag>0.);
  let width = (tag % 640.)*.1;
  let laneLayout = sign(in.uv.y)*(packed-32.*tag);
  let count = select(ceil(laneLayout*.5),floor(laneLayout*.5),in.uv.x>=0.);
  let opening=select(0.,clamp(4.*(abs(in.uv.y)-packed),0.,1.),tag==0. && laneLayout<0.);
  let signedU=.5-(.5-in.uv.x)/(1.-opening/(1.+abs(laneLayout)));
  let lane = select((signedU+.5)*abs(laneLayout),abs(in.uv.x)*2.*count,laneLayout>0.);
  let wheel = abs(abs(fract(lane)-.5)-.236);
  let px = max(fwidth(lane),.001);
  let p = in.P.xz;
  let m = max(length(fwidth(p)),.0001);
  let across = in.uv.x*width;
  let edge = (.5-abs(in.uv.x))*width;
  let fine = 1.-smoothstep(.014,.085,m);
  let mid = 1.-smoothstep(.10,.53,m);
  let aa = max(.002,m*.55);
  let variation = terrainNoise(p*.27);
  let polish = (1.-smoothstep(.028-px,.134+px,wheel))*(1.-smoothstep(.085,.31,px))
             *select(0.,1.,abs(laneLayout)>.5);
  let wheelWear = polish*(.53+.47*variation);
  let grit = terrainHash(floor(p*83.))-.5;
  let xAxis=dpdx(p);
  let yAxis=dpdy(p);
  let lateral=vec2f(dpdx(across),dpdy(across));
  let uvGrad=vec2f(dpdx(in.uv.x),dpdy(in.uv.x));
  let detXZ=xAxis.x*yAxis.y-xAxis.y*yAxis.x;
  var relief = 0.;
  var shoulderGrass = 0.;
  if (material==2.) {
    // Soil and crushed mineral over the existing road mesh. Wider tracks
    // carry tyres; a footpath has a single worn centre and no car ruts.
    let moisture = terrainNoise(p*.092+variation*.35);
    let n = terrainNoise(p*2.9+variation);
    let spin=vec2f(.832*p.x+.555*p.y,.832*p.y-.555*p.x);
    let clod = terrainNoise(spin*14.8+vec2f(n,variation)*.83);
    let silt = terrainNoise(p*vec2f(5.7,6.3)+clod*.43);
    let wander = (variation-.5)*.37+(n-.5)*.05;
    let track = abs(abs(across+wander)-min(.81,width*.247));
    let rut = select(1.-smoothstep(.04,.43,abs(in.uv.x*1.12+wander*.28)),
        1.-smoothstep(.056-aa,.285+aa,track),width>=2.45)*mid*step(.1,width);
    let fringe = (variation-.5)*.46+(n-.5)*.38+(clod-.5)*.32*fine;
    let shoulder = (1.-smoothstep(.06-aa,.45+aa,edge+fringe))*step(.1,width);
    let chips = smoothstep(.69,.83,.56*clod+.27*silt+.17*grit+.12)*fine;
    let aggregate = (clod-.5)*fine;
    let soil = mix(vec3f(.353,.256,.166),vec3f(.172,.116,.071),smoothstep(.22,.86,moisture));
    let dust = mix(soil,vec3f(.475,.376,.259),rut*(.49+.32*variation));
    // Break up the tyre shoulder into gravel, pale sediment and isolated
    // clumps. At the surveyed edge pick up the ground wash around it.
    let weed = smoothstep(.46,.73,n*.48+silt*.31+variation*.33+aggregate*.36);
    // Fine gravel on the upper edge, compacted wheel paths and a
    // slightly crowned centre strip where traffic rarely presses the soil.
    let broken=edge+fringe*.82+(silt-.5)*.2;
    let crown=(1.-smoothstep(.04,.38+aa,abs(across+wander)))*step(2.8,width)*mid;
    let intrusion=(1.-smoothstep(.08-aa,.59+aa,broken))*(1.-.74*rut);
    let scrub=smoothstep(.24,.79,weed+.29*(silt-.52)+.18*crown);
    let verge = mix(vec3f(.171,.124,.071),vec3f(.079,.138,.041),scrub);
    s.albedo = mix(dust,verge,clamp(.22*shoulder+.77*intrusion+.36*crown*scrub,0.,1.));
    s.albedo *= (1.+(n-.5)*.48*mid+.54*aggregate+.27*grit*fine+(silt-.5)*.24*mid)*(1.-.2*rut*moisture);
    s.albedo += vec3f(.114,.091,.067)*chips*(1.-.68*rut);
    // A ragged fringe grows from the shoulder inwards. Keep the
    // geometry and ray surface continuous along the surveyed path.
    if(edge<.88 && width>1. && mid>.01){
      // Keep the full road underneath. Break the transition with
      // erosion tongues and isolated patches in physical coordinates.
      let vergePatch=terrainNoise(p*4.83+vec2f(n,silt)*.94);
      let coarse=terrainNoise(p*.89+vec2f(variation,silt)*.41);
      let ragged=.51*(coarse-.4)+.32*(vergePatch-.45)+.17*(clod-.5)*fine;
      let widthM=min(.361,.136*width);
      let start=widthM*.39+ragged;
      let border=(1.-smoothstep(start-.105-aa,start+.084+aa,edge))*mid;
      let roots=smoothstep(.27,.68,.51*vergePatch+.27*variation+.32*coarse);
      let skirt=(1.-smoothstep(.0,.106+aa,edge))*mid*(.27+.64*roots);
      shoulderGrass=clamp(max(skirt*.92,border)*(.45+.53*roots)*(1.-.8*rut),0.,1.);
      let grass=mix(vec3f(.049,.091,.025),vec3f(.101,.152,.052),coarse);
      let shade=mix(soil*.79,grass,roots);
      s.albedo=mix(s.albedo,shade*(.71+.54*n+.51*(silt-.5)+.28*grit*fine),max(skirt*.94,border*.92));
      relief+=.016*shoulderGrass*(silt-.38);
    }
    s.roughness = clamp(.92+.08*aggregate-.19*rut*moisture,.68,1.);
    s.specularIntensity *= .56;
    relief += .012*aggregate+.007*chips-.021*rut+.014*n*mid+.0015*grit*fine+.027*crown;
    if (fine>.001) {
      // Offset and rotate each pebble within a fixed patch of soil.
      let cell=floor(p*8.);
      let seed=terrainHash(cell);
      let local=fract(p*8.)-.5-(fract(seed*vec2f(23.1,51.9))-.5)*.56;
      let axis=normalize(vec2f(seed-.51,.29-abs(seed-.41)));
      let loc=vec2f(dot(local,axis),dot(local,vec2f(-axis.y,axis.x)))*vec2f(.82,1.31);
      let r=length(loc);
      let size=.064+.118*seed;
      let coverage=1.-smoothstep(size-m*4.,size+m*4.,r);
      let gravel=fine*min(1.,.024/m)*(.31+.65*intrusion+.26*(1.-rut))*smoothstep(.33,.65,silt+.24*seed);
      let rim=1.-smoothstep(size,size+.093+4.*m,r);
      let mineral=mix(vec3f(.131,.103,.086),vec3f(.498,.408,.296),seed);
      s.albedo=mix(s.albedo*(1.-.37*rim*gravel),mineral*(1.-loc.y*.92),min(1.,coverage*gravel));
      relief+=.015*gravel*coverage;
    }
    let day=smoothstep(.02,.3,frame.sunDir.y)*(1.-frame.night);
    s.emissive+=s.albedo*vec3f(.152,.129,.096)*day;
    if (shoulder>.01 && fine>.02) {
      // Dry stems and gravel break up the otherwise straight contact
      // with the forest floor. World cells keep debris still on turns.
      let ij=floor(p*6.);
      let seed=terrainHash(ij);
      let q=fract(p*6.)-.5;
      let v=vec2f(seed-.5,.33-abs(seed-.5));
      let d=abs(vec2f(dot(q,v),dot(q,vec2f(-v.y,v.x))));
      let blur=min(.14,m*1.43);
      let sliver=(1.-smoothstep(.003,.019+blur,d.y))*(1.-smoothstep(.057,.094+blur,d.x));
      let stem=sliver*shoulder*min(1.,.009/m)*fine*step(.41,seed);
      s.albedo=mix(s.albedo,mix(vec3f(.135,.083,.032),vec3f(.45,.325,.14),seed),stem);
      relief+=.003*stem;
    }
  } else {
    s.albedo *= (1.-.18*wheelWear)*(1.+.31*grit*fine);
    s.roughness = max(.56,s.roughness-.082*wheelWear);
    s.specularIntensity *= 1.+.06*wheelWear;
    relief = grit*.0011*fine;
    if (material>=1.) {
      let streak = terrainNoise(p*1.7+variation);
      let mottling = terrainNoise(p*6.32+streak);
      let glazed = smoothstep(.46,.64,variation+.07*streak);
      let mortar = vec3f(.249,.228,.198)*(1.+.25*(streak-.5)+.32*grit*fine);
      if(material==4.) {
        let b = p*vec2f(5.,10.);
        let q = vec2f(b.x+floor(b.y)*.5,b.y);
        let d = (.5-abs(fract(q)-.5))*vec2f(.20,.10);
        let joint = (1.-smoothstep(.002-aa,.004+aa,min(d.x,d.y)))*fine;
        s.albedo = mix(vec3f(.142,.126,.111),mortar,terrainHash(floor(q)))*(1.-joint*.52);
        relief -= .004*joint;
      } else if(material==3.) {
        let panel = abs(fract(p/3.8+.5)-.5)*3.8;
        let seam = (1.-smoothstep(.004-aa,.012+aa,min(panel.x,panel.y)))*fine;
        s.albedo = mortar*(.83+.21*variation)*(1.-seam*.58);
        relief -= .006*seam;
      } else {
        // Worn local surfacing, scattered bedding aggregate, dark utility cuts.
        let binder = mix(vec3f(.103,.101,.098),vec3f(.139,.133,.125),glazed);
        s.albedo = mix(s.albedo,binder*(.90+.2*streak+.31*grit*fine),.65);
        let trench = abs(edge-.53+(variation-.5)*.087);
        let cut = (1.-smoothstep(.153-aa,.168+aa,trench))*smoothstep(.49,.58,variation)*mid;
        s.albedo *= 1.-cut*.26;
        relief -= cut*.004;
      }
      s.albedo *= 1.+.32*(mottling-.5)*mid-.13*wheelWear;
      relief += .004*(mottling-.5)*mid;
      // Poured concrete apron, tar joint and a recessed drainage groove.
      // Fades before the smallest line drops below a screen pixel.
      let margin = min(.218,width*.081);
      let lip = (1.-smoothstep(margin-aa,margin+aa,edge))*mid;
      let joint = (1.-smoothstep(.006-aa,.014+aa,abs(edge-margin)))*fine;
      let groove = (1.-smoothstep(.012-aa,.029+aa,abs(edge-margin*.32)))*fine;
      let grime = (1.-smoothstep(.02,.46+aa,edge))*(.39+.56*streak)*mid;
      s.albedo = mix(s.albedo,mortar*(.77+.22*mottling),lip*.93);
      s.albedo *= (1.-.55*joint)*(1.-.73*groove)*(1.-.48*grime);
      s.roughness = clamp(s.roughness+.04*lip-.19*grime,.55,.98);
      relief += .011*lip-.007*joint-.017*groove;
    }
  }
  // Recover the diffuse skylight scattered by exposed aggregate in
  // shaded streets. Keep the scanned normal and the separate paint pass.
  if(material<1.5){
    let day=smoothstep(.02,.32,frame.sunDir.y)*(1.-frame.night);
    let stone=smoothstep(.18,.45,grit)*fine;
    let fines=(1.-smoothstep(-.47,-.23,grit))*fine;
    let binder=1.-.63*wheelWear;
    s.albedo*=1.+(.39*stone-.25*fines)*binder;
    s.roughness=clamp(s.roughness+.08*stone-.045*fines,.47,.985);
    relief+=.0014*(stone-fines)*binder;
    s.emissive+=s.albedo*vec3f(.211,.184,.141)*day*(.88+.24*variation);
  }
  // STREET_SCAN
  // Polished wheel paths follow actual lane coordinates. Do not
  // carry an artificial centre seam across unmarked junction fill.
  if(material==0. && abs(laneLayout)>.5 && m<1.35 && px<.22 && dot(uvGrad,uvGrad)>1e-13){
    // At a grazing angle the long axis can span a metre while each
    // wheel track still spans many pixels. Integrate along the road and
    // across it separately. Preserve the old fade for an overhead view.
    let grazing=1.-smoothstep(.07,.34,abs(normalize(in.P-frame.cameraPos).y));
    let area=1.-smoothstep(.038,.135,m);
    let crossFade=1.-smoothstep(.039,.155,px);
    let coverage=mix(area,(1.-smoothstep(.34,1.35,m))*crossFade,grazing);
    // Coherent swaths left by the paver. Lane boundaries and wheel tracks
    // follow the supplied road coordinates through curves and junction cuts.
    let laneId=floor(lane);
    let edgeBand=smoothstep(.005+px,.16+px,min(fract(lane),1.-fract(lane)));
    let surfaceTone=terrainHash(vec2f(laneId,sign(in.uv.x)*17.));
    s.albedo*=1.+(.21*surfaceTone-.095)*edgeBand*coverage;
    let weather=smoothstep(.29,.75,variation);
    let age=terrainNoise(p*.037+vec2f(3.4,-6.8));
    let stable=coverage*(.46+.32*weather+.22*age)*(1.-smoothstep(.09,.25,px));
    let roll=abs(fract(lane+.5)-.5);
    let seam=(1.-smoothstep(.003-px,.007+px,roll))*min(1.,.012/px);
    let fresh=smoothstep(.44,.78,variation);
    let tyre=wheelWear*stable;
    let churn=smoothstep(.09,.238,wheel)*stable;
    // Compacted aggregate responds to the incident light. No fixed
    // luminous streaks in shaded streets or across intersecting lanes.
    let aggregate=.125*churn-.152*tyre-.37*seam*fresh*stable;
    s.albedo*=1.+aggregate;
    s.emissive*=1.+aggregate;
    // Fines accumulate in the low-traffic median between the two tyres.
    let dust=(1.-smoothstep(.018,.127+px,abs(fract(lane)-.5)))*stable*age;
    s.albedo=mix(s.albedo,vec3f(.174,.159,.145),.205*dust);
    // Irregular resurfacing patches stop short of lane paint. Derive
    // the long axis from the lane gradient, not the drone orientation.
    if(abs(detXZ)>1e-9 && m<.094 && px<.09){
      let laneGrad=vec2f(uvGrad.x*yAxis.y-uvGrad.y*xAxis.y,uvGrad.y*xAxis.x-uvGrad.x*yAxis.x)/detXZ;
      let run=select(p.x,p.y,abs(laneGrad.x)>abs(laneGrad.y));
      let strip=run+terrainHash(vec2f(laneId,4.*sign(in.uv.x)))*26.;
      let sector=floor(strip/31.);
      let seed=terrainHash(vec2f(sector,17.*sign(in.uv.x)+laneId));
      let offset=(variation-.5)*.054+.013*grit*fine;
      let flank=abs(fract(lane)-.5+(seed-.5)*.28+offset);
      let extent=abs(strip-sector*31.-15.5+offset*4.);
      let dx=flank-(.17+.156*seed);
      let dy=extent-(1.09+3.91*seed);
      let zone=step(.58,seed)*(1.-smoothstep(.039,.094,m));
      let border=max(dx*3.3,dy);
      let renewal=(1.-smoothstep(-aa,aa,border))*zone;
      let joint=(1.-smoothstep(.009-aa,.019+aa,abs(border)))*min(1.,.033/m)*zone;
      s.albedo*=1.-renewal*(.16+.15*variation)-joint*.38;
      s.roughness=clamp(s.roughness-.13*renewal-.19*joint,.48,.98);
      relief+=.005*renewal-.006*joint;
      // A few repaired transverse fissures. Short return cracks meet
      // the main seal and die away before reaching adjacent markings.
      if(seed<.245){
        let w=fract(lane)-.5;
        let crackFade=(1.-smoothstep(.26,.44,abs(w)))*(1.-smoothstep(.036,.091,m));
        let ragged=terrainNoise(p*5.63+vec2f(seed,variation));
        let trunk=strip-sector*31.-9.+w*(seed*5.-.52)+(variation-.5)*.54+.063*(ragged-.5);
        let spur=abs(trunk-.94*(w+.1))+.54*max(0.,max(-.1-w,w-.18));
        let dist=min(abs(trunk),spur);
        let sealant=(1.-smoothstep(.008-aa,.021+aa,dist))*min(1.,.033/m)*crackFade;
        s.albedo*=1.-.61*sealant;
        relief-=.003*sealant;
        s.roughness=mix(s.roughness,.43,sealant);
      }
    }
    s.roughness=clamp(s.roughness-.039*tyre-.096*seam*fresh*stable,.51,.98);
    relief-=.003*tyre+.002*seam*fresh*stable;
  }
  // Main roads keep ordinary signed lane counts. The gradient of
  // normalized lateral distance gives the width at the local miter in
  // world metres, including clipped triangles on slopes. Reject junction
  // fill (constant UV), degenerate projections and unresolved kerbs.
  if(material==0. && abs(laneLayout)>.5 && abs(in.uv.x)>.39 && mid>.001 && abs(detXZ)>1e-9){
    let gradU=vec2f(uvGrad.x*yAxis.y-uvGrad.y*xAxis.y,uvGrad.y*xAxis.x-uvGrad.x*yAxis.x)/detXZ;
    let rate=length(gradU);
    if(rate>.012 && rate<.265){
      let fromEdge=(.5-abs(in.uv.x))/rate;
      let fade=(1.-smoothstep(.028,.17,m))*smoothstep(.39,.434,abs(in.uv.x));
      let dirt=(1.-smoothstep(.04,.39+aa,fromEdge))*mid;
      let wash=terrainNoise(p*2.14+variation);
      let margin=.218+(wash-.5)*.021;
      let kerb=1.-smoothstep(margin-aa,margin+aa,fromEdge);
      let joint=1.-smoothstep(.006-aa,.015+aa,abs(fromEdge-margin));
      let stone=vec3f(.19,.179,.16)*(.72+.42*wash+.24*grit*fine);
      s.albedo=mix(s.albedo,stone,kerb*fade*.83);
      s.albedo*=1.-dirt*(.14+.28*variation)-.52*joint*fine;
      relief+=fade*(.005*kerb-.006*joint);
      // Use a world axis for the long direction so the phase never
      // depends on camera distance or positioning of terrain triangles.
      if(fromEdge<.45 && fade>0.){
        let along=select(p.x,p.y,abs(gradU.x)>abs(gradU.y));
        let run=along+select(0.,8.5,in.uv.x>0.);
        let bay=floor(run/19.);
        let centre=(bay+.5)*19.+(terrainHash(vec2f(bay,13.))-.5)*6.;
        let q=vec2f(run-centre,fromEdge-.176);
        let sh=1.-smoothstep(vec2f(.40,.152)-aa,vec2f(.40,.152)+aa,abs(q));
        let apron=sh.x*sh.y*fade;
        let rim=1.-smoothstep(vec2f(.337,.125)-aa,vec2f(.337,.125)+aa,abs(q));
        let iron=rim.x*rim.y*apron;
        let gap=abs(fract(q.x/.062+.5)-.5)*.062;
        let bars=1.-smoothstep(.009-aa,.013+aa,gap);
        let vents=smoothstep(.008-aa,.018+aa,abs(q.y))*(1.-smoothstep(.092-aa,.107+aa,abs(q.y)));
        let slots=mix(.22,bars*vents,1.-smoothstep(.006,.034,m))*iron;
        s.albedo=mix(s.albedo,vec3f(.118,.106,.093)*(.85+.31*wash),apron);
        s.albedo=mix(s.albedo,vec3f(.063,.052,.044)*(.69+.46*wash+.32*grit*fine),iron);
        s.albedo*=1.-.89*slots;
        s.metalness=mix(s.metalness,.62,iron);
        s.roughness=mix(s.roughness,.41+.14*wash,iron);
        relief-=.004*apron+.006*iron+.012*slots;
      }
    }
  }
  // Recessed iron covers in shared paved alleys. Select candidates in
  // fixed world cells. Test the whole cover against the local road edge,
  // so skinny paths don't get a half disc. No coplanar decal geometry.
  if (material==1. && width>2.15 && m<.15) {
    let cell=floor(p/6.);
    let choice=terrainHash(cell);
    let offset=p-6.*cell-vec2f(1.3+3.4*choice,1.3+3.4*terrainHash(cell+vec2f(43.,-72.)));
    let r=length(offset);
    if (r<.59 && abs(detXZ)>.00000001) {
      let screen=vec2f(offset.x*yAxis.y-offset.y*yAxis.x,offset.y*xAxis.x-offset.x*xAxis.y)/detXZ;
      let center=across-dot(screen,lateral);
      let fit=smoothstep(.46,.62,.5*width-abs(center));
      let presence=fit*(1.-smoothstep(.035,.15,m));
      let seat=1.-smoothstep(.41-aa,.455+aa,r);
      let iron=1.-smoothstep(.328-aa,.336+aa,r);
      let rim=1.-smoothstep(.006-aa,.011+aa,abs(r-.298));
      let rings=1.-smoothstep(.003-aa,.007+aa,abs(fract(r*14.)-.5)/14.);
      let diamond=abs(fract(vec2f(offset.x+offset.y,offset.x-offset.y)*24.)-.5);
      let tread=(1.-smoothstep(.08,.23,min(diamond.x,diamond.y)))*(1.-smoothstep(.007,.029,m));
      let rust=mix(vec3f(.045,.04,.034),vec3f(.097,.074,.054),choice);
      let steel=rust*(.91+.49*tread+.23*rings*fine+.32*grit*fine)*(1.-.85*rim*fine);
      s.albedo=mix(s.albedo,vec3f(.09,.085,.074)*(1.+.23*grit*fine),seat*presence);
      s.albedo=mix(s.albedo,steel,iron*presence);
      s.metalness=mix(s.metalness,.61,iron*presence);
      s.roughness=mix(s.roughness,.47+.19*rim,iron*presence);
      relief+=presence*(.002*tread-.011*rim-.004)*iron;
    }
  }
  let N = normalize(in.N);
  let A = cross(dpdy(in.P),N);
  let B = cross(N,dpdx(in.P));
  let det = dot(dpdx(in.P),A);
  let grad = (dpdx(relief)*A+dpdy(relief)*B)*sign(det)/max(abs(det),.000004);
  s.normal = normalize(s.normal-grad*min(.68,.33/max(length(grad),.001)));
}`;
// One UV frame in metres for cap, vertical return and gutter. Tree
// grates share this draw with their local origin at (0,2).
const KERB_STONE = /* wgsl */`{
  let uv=in.uv;
  let px=max(fwidth(uv),vec2f(.0001));
  let aa=min(.052,max(px.x,px.y)*.52);
  let near=1.-smoothstep(.008,.052,max(px.x,px.y));
  let grain=(terrainNoise(uv*84.)-.5)*near;
  let stain=terrainNoise(in.P.xz*2.6+in.P.y*.38);
  var relief=0.;
  if(uv.y>1.){
    let q=abs(uv-vec2f(0.,2.));
    let outside=max(q.x,q.y);
    let r=length(q);
    let seat=smoothstep(.49-aa,.50+aa,outside);
    let hole=1.-smoothstep(.208-aa,.217+aa,r);
    let split=1.-smoothstep(.003-aa,.007+aa,min(q.x,q.y));
    let vents=smoothstep(.246-aa,.252+aa,r)*(1.-smoothstep(.463-aa,.475+aa,outside));
    // Long slots with a solid cruciform rib and diagonal corner braces.
    let along=outside;
    let across=min(q.x,q.y);
    let phase=abs(fract(across/.065)-.5)*.065;
    let slot=(1.-smoothstep(.012-aa,.017+aa,phase))*smoothstep(.012-aa,.022+aa,along-across);
    let ribs=1.-smoothstep(.008-aa,.013+aa,abs(along-.357));
    let recess=vents*mix(.36,slot*(1.-ribs),near);
    let rust=smoothstep(.55,.85,stain+grain*.31);
    let iron=mix(vec3f(.17,.159,.138),vec3f(.15,.10,.063),rust*.72);
    // Soil is visible through the centre of an empty planting grate.
    // Keep a dark contact ring at the metal collar rather than a black disc.
    let fill=terrainNoise(in.P.xz*17.7);
    let mulch=mix(vec3f(.044,.026,.012),vec3f(.156,.093,.048),fill);
    let dirt=mulch*(.76+.42*stain+.62*grain)*(1.-.69*smoothstep(.126,.218,r));
    let lip=1.-smoothstep(.003-aa,.009+aa,abs(r-.224));
    let rim=smoothstep(.523-aa,.54+aa,outside);
    s.albedo=mix(iron*(.84+.34*stain+.39*grain+.58*lip),vec3f(.245,.231,.209),seat);
    s.albedo=mix(s.albedo*(1.-.92*recess)*(1.-.64*max(split,rim)*near),dirt,hole);
    // The sky reflection is occluded in the recessed openings.
    let cavity=max(hole,recess);
    s.metalness=.36*(1.-max(hole,seat))*(1.-recess);
    s.specularIntensity*=.58*(1.-.91*cavity);
    s.envIntensity*=.55*(1.-.93*cavity);
    s.roughness=mix(.64+.14*rust,.94,max(seat,cavity));
    relief=(.003*lip-.008*hole-.006*recess-.003*split)*near;
  }else{
    let d=abs(fract(uv.x+.5)-.5);
    let cut=(1.-smoothstep(.003-aa,.009+aa,d))*min(1.,.019/px.x);
    let radius=abs(uv.y);
    let crown=1.-smoothstep(.002-aa,.014+aa,radius);
    let base=smoothstep(.046,.166,-uv.y);
    let block=terrainHash(vec2f(floor(uv.x),17.));
    let aged=base*(.26+.36*stain);
    s.albedo*=(.73+.17*block+.17*stain+.35*grain)*(1.-.7*cut)*(1.-aged);
    s.albedo+=vec3f(.064)*near*crown;
    s.roughness=clamp(.65+.17*stain+.17*base-.14*crown,.4,.97);
    relief=(.001*grain-.004*cut-.003*crown)*near;
  }
  let n=normalize(in.N);
  let a=cross(dpdy(in.P),n);
  let b=cross(n,dpdx(in.P));
  let det=dot(dpdx(in.P),a);
  let grad=(dpdx(relief)*a+dpdy(relief)*b)*sign(det)/max(abs(det),.000004);
  s.normal=normalize(s.normal-grad*min(.74,.42/max(length(grad),.001)));
}`;
const WALK_FINISH = /* wgsl */`{
  let p=in.P.xz;
  let near=1.-smoothstep(.014,.115,length(fwidth(p)));
  let grit=(terrainNoise(p*73.)-.5)*near;
  let patina=terrainNoise(p*.82+terrainNoise(p*.22)*.73);
  let worn=smoothstep(.48,.91,patina+.21*grit);
  s.albedo*=vec3f(.95,.945,.93)*(.90+.26*patina+.32*grit);
  s.roughness=clamp(s.roughness+.07-.19*worn+.13*grit,.46,.96);
  let gradient=vec2f(dpdx(grit),dpdy(grit));
  let dx=dpdx(p);
  let dy=dpdy(p);
  let det=dx.x*dy.y-dy.x*dx.y;
  let bump=(gradient.x*vec2f(dy.y,-dy.x)+gradient.y*vec2f(-dx.y,dx.x))*sign(det)/max(abs(det),.00001);
  s.normal=normalize(s.normal-vec3f(bump.x,0.,bump.y)*.0016);
}`;
// The same longitudinal joint meets the top and the vertical stone face.
// UV gradients are evaluated before quantisation so joints disappear at
// grazing angles, without changing pixel ratio or rebuilding distant tiles.
const STREET_PAVING = /* wgsl */`{
  let p=in.uv;
  let pixel=max(.0004,length(fwidth(p)));
  let fade=1.-smoothstep(.025,.135,pixel);
  var relief=0.;
  if(fade>0.){
    let stone=p.x<.20;
    let row=floor((p.x-.20)*5.);
    let span=select(.40,1.,stone);
    let run=p.y+select(fract(row*.5)*.20,0.,stone);
    let course=select((.5-abs(fract(p.x*5.)-.5))*.20,min(abs(p.x),.20-p.x),stone);
    let joint=(.5-abs(fract(run/span)-.5))*span;
    let seed=terrainHash(vec2f(select(row,-3.,stone),floor(run/span)));
    let d=min(course,joint);
    let gap=(1.-smoothstep(.001,.005+pixel*.56,d))*.006/(.006+pixel*.48);
    let chamfer=1.-smoothstep(.001,.011+pixel*.36,d);
    let bevel=chamfer*(1.-gap);
    let aggregate=terrainHash(floor(in.P.xz*211.))*(1.-smoothstep(.001,.012,pixel));
    let tone=select(vec3f(.86,.87,.88)+vec3f(.23,.19,.14)*seed,
                    vec3f(.83,.89,.96)*(.93+.16*seed+.19*aggregate),stone);
    let damp=1.-smoothstep(-.15,.018,p.x);
    s.albedo*=mix(vec3f(1.),tone*(1.-.76*gap+.095*bevel-.39*damp),fade);
    s.roughness=mix(s.roughness,clamp(.81+.10*seed-.15*damp-.12*bevel,.48,.98),fade);
    relief=fade*(.0014*seed-.003*chamfer-.004*gap);
  }
  let n=normalize(in.N);
  let a=cross(dpdy(in.P),n);
  let b=cross(n,dpdx(in.P));
  let det=dot(dpdx(in.P),a);
  let grad=(dpdx(relief)*a+dpdy(relief)*b)*sign(det)/max(abs(det),.000004);
  s.normal=normalize(s.normal-grad*min(.84,.44/max(length(grad),.001)));
}`;
const STRIPE = /* wgsl */`{
  let visibility = 1.0 - smoothstep(0.025,0.16,length(fwidth(in.P.xz)));
  let weathering = terrainNoise(in.P.xz * 0.92);
  let bead = terrainHash(floor(in.P.xz * 38.0));
  let chip=visibility*smoothstep(.68,.97,bead)*smoothstep(.23,.87,weathering);
  s.albedo *= (0.87 + weathering * 0.18) * (1.0 - chip*.64);
  // Diffuse skylight scattered from the thermoplastic beads remains
  // visible in building shade without turning lane paint into lamps.
  s.emissive += s.albedo*vec3f(.132,.139,.155)*(1.-frame.night)*(1.-chip);
  s.roughness = 0.57 + 0.22 * weathering;
  s.specularIntensity = 0.85 + 0.35 * visibility * bead;
}`;
// Four sloping faces per spray. Both atlases share the 8 x 3 layout.
// Use the silhouette from the photographed twig on the outside of each
// spray and retain cover along its central vein. Gradients come from
// continuous UVs, never fract(uv), so a cell boundary cannot spike the mip.
const TWIG_SPRAY = /* wgsl */`{
  let uv = in.uv;
  let gx = dpdx(uv);
  let gy = dpdy(uv);
  let tile = vec2f(8.,3.);
  let span = (abs(gx)+abs(gy))*tile;
  let pixel = max(span.x,span.y);
  let resolved = 1.-smoothstep(.055,.191,pixel);
  if (resolved > 0.) {
    let twig = (fract(uv*tile)-.5)*vec2f(2.13333,2.08696);
    var spray = textureSampleGrad(sprayMap,smpLinearClamp,uv,gx,gy);
    // A broadleaf spray is much wider than one of the source twigs.
    // Weave a second off-axis twig from the other sample of this species
    // through the sparse centre. No extra atlas or geometry is retained.
    let cell=floor(uv*tile);
    let dense=1.-smoothstep(.012,.056,pixel);
    if(dense>.001 && cell.y>1.5){
      let parity=cell.x-2.*floor(cell.x*.5);
      let hand=1.-2.*parity;
      let turn=mat2x2f(vec2f(-.85,.33*hand),vec2f(.43*hand,.86));
      let local=turn*(fract(uv*tile)-.5)+vec2f(.5+.082*hand,.53);
      let border=min(local,1.-local);
      let weight=smoothstep(.033,.115,min(border.x,border.y))*dense;
      let secondUV=(cell+vec2f(hand,0.)+clamp(local,vec2f(.034),vec2f(.966)))/tile;
      let other=textureSampleGrad(sprayMap,smpLinearClamp,secondUV,(turn*(gx*tile))/tile,(turn*(gy*tile))/tile);
      let fill=weight*other.a*(1.-spray.a);
      let amount=spray.a+fill;
      let pigment=(spray.rgb*spray.a+other.rgb*fill*.84)/max(amount,.0001);
      spray=vec4f(pigment,amount);
    }
    let fringe = smoothstep(.32,.98,abs(twig.x)+abs(twig.y)*.83);
    let open = smoothstep(.018,.61,spray.a);
    let vein = clamp(luminance(spray.rgb)*7.4,.45,1.68);
    let stem = smoothstep(.87,1.19,spray.r/max(.009,spray.g))*open;
    // Let the coarse mips keep coverage. A fixed alpha threshold would
    // erase fine pine needles and pop entire branches on yaw.
    // Keep the coarser atlas coverage at distance. At arm's length
    // cut through the centre too, so neighbouring sprigs separate.
    let closeSpray=1.-smoothstep(.009,.047,pixel);
    // The two outside edges of each folded branch meet along a
    // diamond. Break that outline up with the atlas alpha at street level.
    let tip=smoothstep(.70,.99,abs(twig.x)+abs(twig.y));
    let gate=mix((.045+.27*fringe)*resolved-.12*(1.-fringe),
      .15+.19*fringe+.49*tip,closeSpray);
    if (spray.a < gate) { discard; }
    let wood = luminance(s.albedo)*vec3f(1.13,.76,.46);
    s.albedo = mix(s.albedo,wood,stem*resolved*.75);
    let filtered = .59 + open*(.47+.47*(vein-1.)+.12*closeSpray);
    s.albedo *= mix(1.,filtered,resolved);
    let fan=vec3f(twig.x*.37,.28+open*.43,twig.y*.4);
    var curl=vec3f(0.);
    if(closeSpray>.001){
      // One neighbouring texel along each atlas axis estimates the
      // raised veins and curved leaf margins without a second normal map.
      let stepUV=1./vec2f(textureDimensions(sprayMap));
      let x=textureSampleGrad(sprayMap,smpLinearClamp,uv+vec2f(stepUV.x,0.),gx,gy);
      let y=textureSampleGrad(sprayMap,smpLinearClamp,uv+vec2f(0.,stepUV.y),gx,gy);
      let value=luminance(spray.rgb);
      let slope=vec2f(luminance(x.rgb),luminance(y.rgb))-value;
      let rim=vec2f(x.a,y.a)-spray.a;
      let offset=clamp(slope*1.82+rim*.37,vec2f(-.38),vec2f(.38))*closeSpray;
      curl=vec3f(offset.x,offset.y,-.45*(offset.x+offset.y));
      let back=smoothstep(.09,.72,-dot(s.normal,frame.sunDir));
      let sun=smoothstep(.02,.31,frame.sunDir.y)*(1.-frame.night);
      let thin=(1.-stem)*(.35+.65*open)*(.41+.59*back);
      s.emissive+=sun*closeSpray*s.albedo*thin*vec3f(.56,.66,.24);
    }
    s.normal=normalize(s.normal+(fan+curl)*resolved);
  }
  s.translucency = s.albedo*vec3f(.28,.37,.15);
}`;
const TWIG_FALLBACK = /* wgsl */`    {
      let twig = (fract(in.uv * vec2f(8.,3.)) - .5) * vec2f(2.13333,2.08696);
      let span = fwidth(twig);
      let resolved = 1.-smoothstep(.027,.22,max(span.x,span.y));
      let outline = abs(twig.x)+abs(twig.y);
      if (resolved > .0) {
        let flecks = skyNoise(twig*vec2f(12.,19.));
        let lobes = skyNoise(twig*vec2f(4.6,7.3)+2.8);
        let detail = .65*flecks+.35*lobes;
        var opening = detail + min(.18,s.albedo.g*.55);
        var gate = smoothstep(.16,1.,outline)*.61 + .12;
        if (opening < resolved*gate) { discard; }
        s.albedo *= mix(1.,.52+.93*detail,resolved);
        s.normal = normalize(s.normal + vec3f(twig.x*.37,.34+detail*.35,twig.y*.4)*resolved);
      }
      s.translucency = s.albedo*vec3f(.28,.37,.15);
    }
`;
const CANOPY = /* wgsl */`{
  // Stable world-space variation shared by near clusters and distant crowns.
  let tint = terrainNoise(in.P.xz * 0.16 + in.P.y * 0.062);
  // Reuse the clump lattice for its slope. At distance a cluster of
  // folded leaves shares one soft lobe instead of blinking face by face.
  let cluster = turfRelief(in.P.xz * 0.82 - in.P.y * 0.33);
  let clumps = cluster.x;
  let close = 1.0-smoothstep(.07,.39,length(fwidth(in.P)));
  let broad=normalize(vec3f(-cluster.y,.88,-cluster.z));
  s.normal=normalize(s.normal+(.63*(1.-close))*broad);
  let lightSide = clamp(dot(s.normal, frame.sunDir), -1.0, 1.0);
  let high = smoothstep(-0.55, 0.8, s.normal.y);
  let shade = mix(vec3f(0.56,0.68,0.69),vec3f(1.08,1.04,0.87),high);
  let warm = vec3f(0.80,0.92,0.94) + tint * vec3f(0.37,0.15,0.01);
  var dapple=1.;
  if(close>.001){
    let leaves = terrainNoise(in.P.xz*4.8 + in.P.y*vec2f(3.1,-4.5));
    dapple = mix(1.0,.53+.88*leaves,close);
  }
  // Keep a patch's species tint, temper the bright crests and feather
  // light through the leaves facing away from the sun.
  let inner = smoothstep(.15,.76,.63*clumps+.37*high);
  s.albedo = mix(s.albedo,vec3f(luminance(s.albedo))*.81,.17-.09*inner);
  s.albedo *= mix(vec3f(.76,.83,.85),vec3f(1.04,1.,.92),inner);
  // Chroma falls with the projected size of each leaf cluster. Muted
  // shaded foliage keeps the silhouette from breaking into bright bands.
  let screenChroma=1.-close;
  let undergrowth=mix(vec3f(.68,.81,.72),vec3f(1.06,1.02,.89),inner);
  s.albedo=mix(s.albedo,luminance(s.albedo)*undergrowth,.43*screenChroma);
  s.albedo *= shade * warm * (0.59 + 0.72 * clumps)*dapple*(1.-.105*screenChroma);
  s.translucency *= warm * (0.52 + 0.78 * high) * (1.0 - 0.22 * lightSide);
  // Broad skylight through the crown, strongest on the outside of
  // backlit clusters. Keep occluded inner leaves darker and the night intact.
  let skylight=smoothstep(.03,.37,frame.sunDir.y)*(1.-frame.night);
  let through=inner*(.36+.64*max(0.,-lightSide));
  s.emissive+=s.albedo*skylight*(.105+.24*through)*vec3f(1.04,1.,.67);
  s.roughness = mix(0.91,0.63,high * clumps);
}`;
const BARK = /* wgsl */`{
  let p=in.P;
  let footprint=max(.0001,length(fwidth(p)));
  let close=1.-smoothstep(.024,.17,footprint);
  if(close>.001){
    let warp=terrainNoise(p.xz*2.4+vec2f(p.y*.46,0.));
    let fibre=p.xz*18.+vec2f(.72,-.28)*warp+p.y*vec2f(.35,.19);
    let groove=terrainNoise(fibre);
    let dark=1.-smoothstep(.16,.44,groove);
    let detail=1.-smoothstep(.006,.034,footprint);
    let splinter=terrainHash(floor(fibre*3.1)+floor(p.y*5.));
    let crossGrain=terrainNoise(p.xz*6.7+p.y*vec2f(2.1,-1.3));
    let flake=terrainNoise(fibre*2.23+vec2f(crossGrain,p.y*3.4));
    let fissure=(1.-smoothstep(.027,.111,abs(flake-.41)))*smoothstep(.21,.64,crossGrain)*detail;
    let scar=1.-smoothstep(.16,.37,crossGrain+.19*groove);
    let lichen=smoothstep(.54,.8,warp*.53+crossGrain*.31+groove*.16)*.54;
    // Stretched trunk UVs span the whole tree. Use metre-scale flakes
    // to break up the repeated stripes without a second bark texture.
    let mineral=smoothstep(.41,.75,crossGrain*.7+.3*flake);
    let fibreTone=mix(vec3f(.075,.043,.024),vec3f(.245,.207,.154),mineral);
    let wood=mix(mix(s.albedo,fibreTone,.47*detail),vec3f(.147,.151,.091),lichen);
    let plate=.84+.35*groove-.40*dark+.33*scar+(.29*(splinter-.5)-.49*fissure)*detail;
    s.albedo=mix(s.albedo,wood*plate,close);
    s.roughness=mix(s.roughness,.97-.15*groove,close);
    let tangent=vec3f(in.N.z,0.,-in.N.x);
    s.normal=normalize(s.normal+(tangent*((.5-groove)*.48+(.5-flake)*detail*.43)+vec3f(0.,.13*scar,0.))*close);
  }
}`;
const CIVIL_CONCRETE = /* wgsl */`{
  let m = vec2f(dot(in.P.xz,vec2f(-in.N.z,in.N.x)),in.P.y);
  let px = max(fwidth(m),vec2f(0.0001));
  let fade = (1.0-smoothstep(0.12,0.6,max(px.x,px.y)))*(1.0-abs(in.N.y));
  // Project the top ledge in plan. Wall coordinates collapse to a
  // single height on a horizontal cap, leaving an unbroken ribbon.
  let capUV=in.P.xz;
  let capPx=max(.0001,length(fwidth(capUV)));
  let cap=smoothstep(.52,.94,abs(in.N.y));
  let pores = skyNoise(m*vec2f(2.6,0.4));
  let salt = skyNoise(m*0.33);
  let form = abs(fract(m/vec2f(2.4,1.2)+.5)-.5)*vec2f(2.4,1.2);
  let line = (1.0-smoothstep(vec2f(0.012)-px,vec2f(0.012)+px,form))*min(vec2f(1.0),0.03/px);
  let seam = max(line.x,line.y);
  let stain = smoothstep(.53,.94,pores)*salt;
  s.albedo *= (0.93+.14*salt)*(1.0-(.28*stain+.34*seam)*fade);
  s.roughness = .87-.13*stain*fade;
  if(cap>.002 && capPx<.45){
    let near=cap*(1.-smoothstep(.083,.45,capPx));
    let mottled=terrainNoise(capUV*vec2f(2.11,1.87));
    let gravel=turfRelief(capUV*28.4);
    let grit=1.-smoothstep(.009,.056,capPx);
    let chips=smoothstep(.68,.94,gravel.x)*grit;
    let wear=.75+.34*mottled+.32*(gravel.x-.5)*grit-.23*chips;
    s.albedo*=mix(vec3f(1.),vec3f(1.04,1.012,.97)*wear,near);
    s.roughness=mix(s.roughness,.72+.16*mottled,near);
    let g=vec3f(gravel.y,0.,gravel.z);
    s.normal=normalize(s.normal-(g-in.N*dot(g,in.N))*(.115*near*grit));
  }
  // Runoff follows the panel edges. Use the existing projection of
  // the cast surface and filter the tie sockets by their actual size.
  if (fade>.002) {
    let course=vec2f(2.4,1.2);
    let panel=fract(m/course)*course;
    let tone=terrainHash(floor(m/course));
    let mottling=skyNoise(m*vec2f(4.8,1.13));
    let drip=(1.-smoothstep(.013,.145+px.x,form.x))*
             smoothstep(.34,.89,.63*mottling+.37*salt);
    let leach=(1.-smoothstep(.012,.11+px.y,course.y-panel.y))*pores;
    let dark=clamp(.21*drip+.14*leach+.095*(.5-mottling)+.068*(.5-tone),-.1,.37);
    s.albedo*=mix(vec3f(1.),vec3f(1.-dark)*mix(vec3f(1.),vec3f(1.025,.972,.894),drip),fade);
    let span=max(px.x,px.y);
    let fine=fade*(1.-smoothstep(.037,.114,span));
    if (fine>.002) {
      let q=fract(m/vec2f(.8,.6))*vec2f(.8,.6)-vec2f(.4,.3);
      let hole=length(q);
      let coverage=min(1.,.034/span);
      let socket=(1.-smoothstep(.019-.54*span,.019+.54*span,hole))*coverage;
      let rim=(1.-smoothstep(.001,.006+.5*span,abs(hole-.024)))*min(1.,.009/span);
      let grit=terrainNoise(m*26.3);
      s.albedo*=1.+fine*(.14*(grit-.5)-.47*socket+.15*rim);
      let lip=vec2f(-in.N.z,in.N.x)*q.x;
      s.normal=normalize(s.normal-vec3f(lip.x,q.y,lip.y)*(fine*rim*11.));
      s.roughness=clamp(s.roughness+fine*(.11*(grit-.5)+.053*socket),.55,.99);
    }
  }
}`;
const RAIL_CAR = /* wgsl */`{
  let glass = (1.0-smoothstep(.04,.12,luminance(s.albedo)))*smoothstep(.001,.019,s.albedo.b-s.albedo.r);
  let silver = smoothstep(.18,.55,luminance(s.albedo));
  let viewDir = normalize(frame.cameraPos-in.P);
  let horizon = smoothstep(-.18,.33,reflect(-viewDir,in.N).y);
  s.albedo += vec3f(.024,.045,.071)*horizon*glass;
  s.metalness = mix(.22+.32*silver,0.0,glass);
  s.roughness = mix(.45-.17*silver,.115,glass);
  s.specularIntensity = .83+.95*glass;
  let lamp = smoothstep(.82,.94,s.albedo.r)*(1.0-smoothstep(.65,.83,s.albedo.b))*smoothstep(.7,.83,s.albedo.g);
  s.emissive += lamp*vec3f(2.7,2.41,1.88)*(.24+.76*frame.night);
}`;
const DISTANT_VEHICLE = /* wgsl */`{
  let region = i32(round(in.uv.x));
  s.roughness=.34;s.metalness=.31;
  if(region==1){
    let rays=reflect(normalize(in.P-frame.cameraPos),in.N);
    s.albedo=vec3f(.012,.025,.037)+smoothstep(-.15,.32,rays.y)*vec3f(.025,.046,.069);
    s.roughness=.12;s.metalness=0.0;s.specularIntensity=1.6;
  }else if(region==2){s.albedo=vec3f(.012);s.roughness=.83;s.metalness=0.0;}
  else if(region>=3){
    let lampColor=select(vec3f(.91,.86,.71),vec3f(.49,.008,.003),region==4);
    s.albedo=lampColor;s.emissive=lampColor*(.14+1.68*frame.night);s.roughness=.16;
  }
}`;
const CAR_MODEL = (linearPaint=false) => /* wgsl */`{
  let part = i32(floor(in.uv.x * 16.0));
  // Model coordinates keep seams, lenses and grille ribs fixed to a
  // moving, turning vehicle. Filter every fine edge before it can alias.
  let bodyP=in.vs.shell;
  let bodyPx=max(vec3f(.0001),fwidth(bodyP));
  let carLength=select(in.uv.y*10.,0.,part==3);
  let rimPoint=(in.uv*vec2f(16.,1.)-vec2f(3.5,.5))/.6;
  let rimPx=max(.001,length(fwidth(rimPoint)));
  let belt=.85+fract(in.uv.x*16.)*.4;
  let tall=smoothstep(.982,1.111,belt);
  let sideX=abs(bodyP.x);
  let fineCar=1.-smoothstep(.022,.087,max(bodyPx.x,bodyPx.y));
  var paint = vec3f(0.8);
#if INSTANCE_COLOR
  paint = clamp(${linearPaint?'in.color.rgb':'(in.color.rgb - 0.3) / 0.7'}, vec3f(0.0), vec3f(1.0));
#endif
  s.clearcoat = 0.0; s.metalness = 0.0; s.roughness = 0.6; s.emissive = vec3f(0.0);
  switch part {
    case 0: {
      let flake = clamp(dot(in.N, normalize(frame.cameraPos - in.P)), 0.0, 1.0);
      s.albedo = paint * (0.73 + 0.24 * flake) * (0.9 + 0.1 * in.N.y);
      // Dielectric clearcoat over metallic base. Preserve the registered
      // fleet colours while lifting the pearlescent highlights at grazing angles.
      let pearl = smoothstep(.45,.91,luminance(paint));
      let rim = (1.-flake)*(1.-flake);
      s.albedo += rim*(vec3f(.012,.019,.024)+pearl*vec3f(.026,.027,.028));
      s.clearcoat = 1.0; s.clearcoatRoughness = .085 + pearl*.018;
      s.roughness = .22+pearl*.065; s.metalness = .41-pearl*.21;
      let bottom=1.-smoothstep(.16,.54,bodyP.y);
      s.albedo*=1.-.38*bottom;
      s.roughness+=.15*bottom;
      if(carLength>3. && fineCar>.001){
        let side=smoothstep(.68,.79,sideX);
        let door=smoothstep(.24,.44,bodyP.y)*(1.-smoothstep(.95,1.17,bodyP.y))*side;
        let edge=min(abs(bodyP.z+.022*carLength),abs(abs(bodyP.z)-.196*carLength));
        let gap=(1.-smoothstep(.002-bodyPx.z,.005+bodyPx.z,edge))*min(1.,.009/bodyPx.z);
        let shoulder=(1.-smoothstep(.006,.034+bodyPx.y,abs(bodyP.y-belt+.183+.025*bodyP.z)));
        // The lower door moulding and stainless window reveal are tied
        // to the body, including the longer cabin of an MPV.
        let sideSpan=side*(1.-smoothstep(.21,.282,abs(bodyP.z/carLength)));
        let sealDist=bodyP.y-belt+.014;
        let seal=(1.-smoothstep(.008,.024+bodyPx.y,abs(sealDist)))*min(1.,.035/bodyPx.y);
        let chrome=(1.-smoothstep(.004,.01+bodyPx.y,abs(sealDist+.018)))*min(1.,.017/bodyPx.y);
        let hem=(1.-smoothstep(.008,.029+bodyPx.y,abs(bodyP.y-.291-.042*tall)));
        let inset=seal*sideSpan*fineCar;
        s.albedo=mix(s.albedo,vec3f(.014,.018,.023)+vec3f(.5,.52,.55)*chrome,inset);
        s.metalness=mix(s.metalness,.85,inset);
        s.albedo*=1.-.45*hem*sideSpan*fineCar;
        s.albedo*=1.+fineCar*door*(.17*shoulder-.72*gap);
        s.roughness+=.18*fineCar*door*gap;
      }
    }
    case 1: {
      let ray = reflect(normalize(in.P-frame.cameraPos),in.N);
      let skyWeight=smoothstep(-.16,.34,ray.y)*(1.0-frame.night);
      let angle=1.-abs(dot(normalize(frame.cameraPos-in.P),in.N));
      let mirror=angle*angle*angle*angle*angle;
      s.albedo=vec3f(.007,.015,.018)+vec3f(.024,.048,.065)*skyWeight;
      s.albedo += frame.horizonColor*.13*mirror*skyWeight;
      let band=1.-smoothstep(.92,1.31,bodyP.y);
      s.albedo*=1.-.32*band;
      s.roughness=.071; s.specularIntensity=1.72;
      s.clearcoat=.36;s.clearcoatRoughness=.062;
    }
    case 2: { s.albedo = vec3f(0.014); s.roughness = 0.55; }
    case 9: {
      s.albedo=vec3f(.014,.015,.017)*(.53+.47*smoothstep(0.,.19,bodyP.y));
      s.roughness=.79;
    }
    case 3: {
      // Five spokes meet the raised outer ring on the kit's 30 segments.
      let r=length(rimPoint);
      let sharp=1.-smoothstep(.065,.29,rimPx);
      var alloy=.64;
      if(r<.74 && sharp>.001){
        let a=atan2(rimPoint.y,rimPoint.x+.00001);
        let d=cos(5.*a-1.0472);
        let window=smoothstep(.13,.19,r)*(1.-smoothstep(.58,.65,r));
        let spoke=smoothstep(.37-rimPx*2.,.68+rimPx*2.,d);
        alloy=mix(alloy,1.-window*(1.-spoke),sharp);
        let stud=1.-smoothstep(.013,.029+rimPx,length(vec2f(r-.108,.08*(d-1.))));
        alloy*=1.-.92*sharp*stud;
      }
      s.albedo=mix(vec3f(.023,.026,.03),vec3f(.62,.64,.67),alloy);
      s.metalness=.49+.5*alloy;s.roughness=.48-.21*alloy;
    }
    case 4: { s.albedo = vec3f(0.78, 0.79, 0.8); s.metalness = 1.0; s.roughness = 0.16; }
    case 5: { s.emissive=vec3f(3.4,3.25,2.8)*(1.0-smoothstep(-.08,.08,frame.sunDir.y)); s.albedo = vec3f(0.85, 0.85, 0.82); s.roughness = 0.12; s.specularIntensity = 2.0; }
    case 6: { s.albedo = vec3f(0.37, 0.009, 0.006); s.emissive = vec3f(0.55, 0.012, 0.004) * (1.0 - smoothstep(-0.06, 0.12, frame.sunDir.y)); s.roughness = 0.14; s.specularIntensity = 2.0; }
    case 7: { s.albedo = vec3f(0.78, 0.78, 0.75); s.roughness = 0.45; }
    case 8: { s.albedo = vec3f(0.95, 0.6, 0.1); s.roughness = 0.4; }
    case 10: { s.albedo = vec3f(0.66, 0.68, 0.7); s.metalness = 0.6; s.roughness = 0.38; }
    case 11: { s.albedo = vec3f(0.86, 0.86, 0.84); s.clearcoat = 1.0; s.clearcoatRoughness = 0.15; s.roughness = 0.35; s.metalness = 0.2; }
    default: { s.albedo = vec3f(0.018); s.roughness = 0.9; }
  }
  if(carLength>3. && fineCar>.001 && part!=7){
    let t=bodyP.z/carLength;
    let glassEdge=smoothstep(.33,.56,sideX);
    if(part==5||part==6){
      // Segmented reflectors, dark rubber edge and a narrow light guide.
      let front=part==5;
      let reflector=abs(fract(sideX/.084+.5)-.5);
      let prism=(1.-smoothstep(.14,.33,reflector))*min(1.,.019/bodyPx.x);
      let y=select(.667,.577,front)+select(.128,.14,front)*tall+.073*sideX;
      let guide=(1.-smoothstep(.013-bodyPx.y,.018+bodyPx.y,abs(bodyP.y-y)))*min(1.,.036/bodyPx.y);
      let lens=select(vec3f(.39,.006,.003),vec3f(.64,.73,.81),front);
      let led=select(vec3f(.95,.014,.003),vec3f(.92,.964,1.),front);
      let rim=select(.12,.05,front);
      let projector=length(vec2f(sideX-(.618+.054*tall),bodyP.y-y-.063));
      let bezel=(1.-smoothstep(.005,.016+bodyPx.y,abs(projector-.049)))*min(1.,.022/bodyPx.y);
      let optic=(1.-smoothstep(.031,.039+bodyPx.y,projector));
      let moduleLight=vec3f(.27,.31,.36)*bezel+vec3f(.106,.173,.199)*optic;
      let turn=(1.-smoothstep(.014,.031+bodyPx.y,abs(bodyP.y-y+.047)))*
        smoothstep(.735,.826,sideX)*(1.-smoothstep(.86,.93,sideX));
      let detail=lens*(rim+.31*prism+.19*glassEdge)+led*guide+
        select(vec3f(.17,.002,.001)*prism,moduleLight,front)+vec3f(.66,.196,.026)*turn;
      s.albedo=mix(s.albedo,detail,fineCar);
      s.emissive=mix(s.emissive,led*(.32*guide+frame.night*(.34+guide*2.55+.56*prism)),fineCar);
      s.clearcoat=.85;
    }
    if(t>.465 && (part==2||part==0||part==5)){
      let aa=max(bodyPx.x,bodyPx.y);
      let height=bodyP.y-.49-.106*tall;
      let shape=max(sideX-.493-.034*tall+.36*abs(height),abs(height)-.157-.068*tall);
      let grille=(1.-smoothstep(-aa,aa,shape))*fineCar;
      let surround=(1.-smoothstep(.006,.016+aa,abs(shape)))*min(1.,.021/aa);
      let gap=abs(fract(bodyP.y/.043+.5)-.5)*.043;
      let vane=(1.-smoothstep(.003-bodyPx.y,.005+bodyPx.y,gap))*min(1.,.009/bodyPx.y);
      let column=abs(fract(sideX/.061+.5)-.5)*.061;
      let post=(1.-smoothstep(.003,.006+bodyPx.x,column))*min(1.,.011/bodyPx.x);
      let slats=mix(vane,max(.7*vane,post),tall);
      let insert=vec3f(.009,.012,.016)+vec3f(.084,.091,.104)*slats+vec3f(.33)*surround;
      // Side intakes leave painted bumper shoulders and wrap the corner.
      let lower=bodyP.y-.327-.065*tall;
      let intake=max(abs(sideX-.664)-.111+.3*abs(lower),abs(lower)-.058-.034*tall);
      let vent=1.-smoothstep(-aa,aa,intake);
      let lip=(1.-smoothstep(.003,.011+aa,abs(intake)))*min(1.,.017/aa);
      let trim=smoothstep(.418,.534,sideX)*smoothstep(.19,.254,bodyP.y);
      let bumper=paint*(.48+.34*smoothstep(.3,.57,bodyP.y));
      let duct=mix(bumper,vec3f(.009)+vec3f(.052)*vane,vent)+vec3f(.28)*lip;
      if(part!=5){
        s.albedo=mix(s.albedo,duct,trim*fineCar);
        s.clearcoat=mix(s.clearcoat,.78,trim*(1.-vent)*fineCar);
      }
      s.albedo=mix(s.albedo,insert,grille);
      s.emissive*=1.-grille;
      s.roughness=mix(s.roughness,.43-.24*surround,grille);
      s.metalness=mix(s.metalness,.42+.46*surround,grille);
    }
  }
}`;

// How strongly each scan shows (albedo grain, relief).
const DETAIL_LOOK = { paint: [0.55, 0.45], granite: [0.6, 0.35], concrete: [0.6, 0.5], roof: [0.55, 0.45] };

// Kenney's cars carry flat colour swatches: the body becomes clear-coated paint (a sharp
// sky reflection over the colour — what makes a car read as one), the windows dark
// reflective glass, tyres and trim matte.
const CAR_PAINT = /* wgsl */`{
  let t = carTex; let tl = luminance(t);
  let glass = smoothstep(0.08, 0.16, t.b - t.r) * smoothstep(0.45, 0.65, tl);
  let dark = 1.0 - smoothstep(0.02, 0.07, tl);
  let body = (1.0 - glass) * (1.0 - dark);
#if INSTANCE_COLOR
  // The repaint was made for multiplying over the swatch (lerped 30 % toward white): here the
  // body takes the paint itself — white, silver, black as on Korean roads, not a red-tinted
  // version of each over the kit's red body.
  let paint = clamp((in.color.rgb - 0.3) / 0.7, vec3f(0.0), vec3f(1.0));
  s.albedo = mix(s.albedo, paint * mat.color * 0.92, body);
#endif
  s.clearcoat = body; s.clearcoatRoughness = 0.085;
  let facing = clamp(dot(in.N,normalize(frame.cameraPos-in.P)),0.0,1.0);
  s.albedo *= mix(1.0,0.78+0.22*facing,body);
  s.roughness = mix(mix(s.roughness, 0.85, dark), 0.3, body);
  s.metalness = mix(s.metalness * (1.0 - dark), 0.3, body);
  s.albedo = mix(s.albedo, vec3f(0.01, 0.012, 0.015), glass);
  s.roughness = mix(s.roughness, 0.12, glass);
  s.metalness = mix(s.metalness, 0.0, glass);
  s.specularIntensity = mix(s.specularIntensity, 1.85, glass);
}`;

/** The device, ahead of the first view (ComplexHologram.warmGpu). */
export function warmDevice() { return device().then(() => warmPipelines()).catch(() => {}); }
async function warmCopies() {
  try {
    // Warming copy pipelines needs only a bitmap, not a second canvas context.
    const bmp = await createImageBitmap(new ImageData(4, 4));
    for (const format of ['rgba8unorm-srgb', 'rgba8unorm']) for (const flipY of [false, true]) {
      const t = GPU.device.createTexture({ size: [4, 4], format, usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
      GPU.queue.copyExternalImageToTexture({ source: bmp, flipY }, { texture: t }, [4, 4]);
      GPU.onSubmit(null, () => t.destroy());
    }
    bmp.close();
  } catch { /* (only a warm-up) */ }
}

const isMoving = mesh => mesh.moving === true;
const NO_STRIPS = typeof location !== 'undefined' && new URLSearchParams(location.search).get('strips') === '0';
// (twin of scenePlants' WebGL fade)
const FOLIAGE_FADE = '0.14, 0.46, face';
const FOLIAGE_STEEP = '0.5, 0.78, abs(v.y)';
function identityMatrix(m) {
  const e = m.elements;
  for (let i = 0; i < 16; i++) if (e[i] !== (i % 5 === 0 ? 1 : 0)) return false;
  return true;
}
function sameMatrix(a, b) {
  const x = a.elements, y = b.elements;
  // Moving parents usually differ first in the translation column.
  // Compare the remaining entries exactly, including shear and scale.
  return x[12]===y[12] && x[13]===y[13] && x[14]===y[14] && x[15]===y[15] &&
    x[0]===y[0] && x[1]===y[1] && x[2]===y[2] && x[3]===y[3] &&
    x[4]===y[4] && x[5]===y[5] && x[6]===y[6] && x[7]===y[7] &&
    x[8]===y[8] && x[9]===y[9] && x[10]===y[10] && x[11]===y[11];
}

export class ComplexRenderer {
  static async create(host, quality = QUALITY.high) {
    await device();
    // a software adapter (no usable GPU): the lightest setting from the start
    if (GPU.adapter.info?.isFallbackAdapter || GPU.adapter.isFallbackAdapter) quality = QUALITY.low;
    const view = new ComplexRenderer(host, quality);
    view.health = new GpuFrameHealth(GPU.device);
    // Compile sky/resolve and allocate the view alongside detail downloads. Scene
    // materials wait for those details, keeping the first building's full quality.
    view.detailReady = false;
    void detailLoad.finally(() => { view.detailReady = true; });
    return view;
  }
  constructor(host, quality = QUALITY.high) {
    this.quality = quality;
    useShadows(quality);
    this.canvas = document.createElement('canvas');
    this.canvas.style.pointerEvents = 'none';
    this.canvas.style.visibility = 'hidden';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.context = this.canvas.getContext('webgpu');
    if (!this.context) throw new Error('WebGPU canvas unavailable');
    this.context.configure({ device: GPU.device, format: GPU.format, alphaMode: 'opaque' });
    host.appendChild(this.canvas);
    this.scene = new Scene();
    // (the scene itself never moves: its meshes' world matrices are worked out only when sync()
    // gives them a new one — not every mesh in every pass, as an auto-updating root forced)
    this.scene.matrixAutoUpdate = false;
    this.camera = new PerspectiveCamera();
    this.renderer = new MeshRenderer();
    this.renderer.deferGeometryDisposal = true;
    // This view consumes every collection within its frame; reuse scratch items
    // instead of allocating hundreds of objects for shadows and color each frame.
    this.renderer.reuseDrawLists = true;
    this.renderer.stableFrameBounds = true;
    this.renderer.flatScene = this.scene;
    // A new complex's pipelines spread over frames (see MeshRenderer._pipeline).
    // (3 a frame, 5 ms apart: at 12 ms apart a new complex's ~35 pipelines came one a frame at
    // the loading view's half rate, and held its first picture back most of a second)
    this.renderer.pipelinesPerFrame = 3;
    this.renderer.pipelineGapMs = 5;
    this.renderer.syncPipelines = false;
    // Unchanged runs of draws replayed as render bundles (MeshRenderer.drawItems); ?bundles=0 draws
    // every one directly, for comparison.
    this.renderer.bundles = typeof location === 'undefined' || new URLSearchParams(location.search).get('bundles') !== '0';
    this.renderer.bundleChunking = true;
    this.renderer.bundleChunkSize = 1;
    this.renderer.dirtyDrawUploads = true;
    this.target = new RenderTarget(1, 1, { colors: ['rgba16float'], depth: 'depth32float', label: 'complex HDR' });
    // What the water sees through and reflects: the opaque scene, copied before the water
    // pass (Tidewater's sceneCopy). Allocated once water is in the scene.
    this.copy = null;
    // (the drone's sky picture: a 1-pixel stand-in until it is in — see droneSkyPicture)
    this.droneSkyTex = new Texture({ label: 'drone sky stand-in', width: 1, height: 1, format: 'rgba8unorm-srgb', usage: ['sample', 'copyDst'] });
    this.droneSkyTex.upload(new Uint8Array([140, 170, 220, 255]));
    this.sky = new FullscreenPass({ label: 'complex atmosphere', modules: [atmosphere], code: skyCode, colorFormats: ['rgba16float'], depthFormat: 'depth32float', depthCompare: 'equal',
      bindings: { droneSkyTex: { texture: () => this.droneSkyTex } } });
    // (?envdebug=1: the captured surroundings as the background, to check the cube's faces)
    if (lookParams.get('envdebug')) this.sky = new FullscreenPass({ label: 'complex env debug', modules: [atmosphere], colorFormats: ['rgba16float'], depthFormat: 'depth32float', depthCompare: 'always',
      bindings: { envCube: { texture: envTexture, viewDimension: 'cube' } }, code: `
      fn fragment(in: FSIn) -> vec4f {
        let p = frame.invProj * vec4f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0, 0.001, 1.0);
        let ray = normalize((frame.invView * vec4f(normalize(p.xyz / p.w), 0.0)).xyz);
        let s = textureSampleLevel(envCube, smpLinearClamp, ray * vec3f(1.0, 1.0, -1.0), 0.0);
        return vec4f(mix(vec3f(1.0, 0.0, 1.0), s.rgb, s.a), 1.0);
      }` });
    // Ambient occlusion (not on the low setting): half-size, blurred across then down.
    this.aoOn = AO_ALLOWED && quality.name !== 'low';
    const depthBinding = { texture: () => this.target.depthTexture, sampleType: 'unfilterable-float' };
    if (this.aoOn) {
      // (occlusion, and the view depth it was taken at: the finish tells the plants in front)
      this.ao = new RenderTarget(1, 1, { colors: ['rg16float'], label: 'complex ao', usage: ['sample', 'render'] });
      this.aoRaw = new RenderTarget(1, 1, { colors: ['rg32float'], label: 'complex ao full depth', usage: ['sample', 'render'] });
      this.aoTmp = new RenderTarget(1, 1, { colors: ['rg32float'], label: 'complex ao blur', usage: ['sample', 'render'] });
    }
    this.depthBinding = depthBinding;
    // Bloom (not on the low setting): half, quarter … 1/32 size levels.
    this.bloomOn = BLOOM_ALLOWED && quality.name !== 'low';
    if (this.bloomOn) {
      this.bloomRT = [];
      for (let i = 0; i < BLOOM_LEVELS; i++) this.bloomRT.push(new RenderTarget(1, 1, { colors: ['rgba16float'], label: 'complex bloom ' + i, usage: ['sample', 'render', ...(import.meta.env.DEV && lookParams.get('probe') ? ['copySrc'] : [])] }));
    }
    // (TAA: two history images, written in turn; what the bloom and the finish read)
    this.taaOn = TAA_ALLOWED;
    if (this.taaOn) {
      this.taaHist = [0, 1].map(i => new RenderTarget(1, 1, { colors: ['rgba16float'], label: 'complex taa ' + i, usage: ['sample', 'render'] }));
      this.taaIdx = 0;
      this.taaPass = new FullscreenPass({ label: 'complex taa', code: TAA_CODE, colorFormats: ['rgba16float'],
        bindings: { src: { texture: () => this.target.texture }, hist: { texture: () => this.taaHist[this.taaIdx ^ 1].texture }, sceneDepth: depthBinding, taa: { uniform: TaaUniforms } } });
    }
    this.resolved = () => (this.taaNow ? this.taaHist[this.taaIdx] : this.target);
    // Keep both probe cubes fixed for the renderer lifetime. A high
    // quality capture resolves finer facade detail with no per-frame copy.
    const probeSize = quality.name === 'high' ? 384 : ENV_SIZE;
    if (ENV_ALLOWED) this.env = {
      size: probeSize,
      // (two cubes: the faces of a new capture go into the back one, one face every few frames,
      // and the two swap once all six are in. With one cube the reflections changed face by
      // face as a capture went on — the windows flickered whenever the sun or the scene moved on)
      tex: new Texture({ width: probeSize, height: probeSize, dimension: 'cube', format: 'rgba16float', usage: ['sample', 'copyDst'], label: 'complex env' }),
      back: new Texture({ width: probeSize, height: probeSize, dimension: 'cube', format: 'rgba16float', usage: ['sample', 'copyDst'], label: 'complex env back' }),
      faceRT: new RenderTarget(probeSize, probeSize, { colors: ['rgba16float'], label: 'complex env face', usage: ['render', 'copySrc'] }),
      depth: new RenderTarget(probeSize, probeSize, { colors: [], depth: 'depth32float', label: 'complex env depth' }),
      block: createViewUniforms('complex env view'), cam: new PerspectiveCamera(90, 1, 0.5, 4000),
      face: -1, dirtyAt: performance.now(), key: '', meshes: 0, on: false,
      centre: [0,25,0,320], previous: [0,25,0,320], target: null, capturedAt: -Infinity,
    };
    if(this.env && supportsLocalProbe() && quality.name==='high'){
      const makeRange=()=>new Texture({width:32,height:32,dimension:'cube',format:'rg16float',
        usage:['sample','render'],label:'complex reflected distance'});
      this.env.range=makeRange();
      this.env.rangeBack=makeRange();
      this.env.rangePass=new FullscreenPass({label:'complex reflected distance',colorFormats:['rg16float'],
        bindings:{probeDepth:{texture:()=>this.env.depth.depthTexture,sampleType:'unfilterable-float'}},
        code:PROBE_RANGE_WGSL});
    }
    this.finish = new FullscreenPass({ label: 'complex filmic resolve', modules: [new ShaderModule({ name: 'complex precipitation', code: PRECIP_WGSL })], code: finishCode, colorFormats: [GPU.format],
      defines: { AO: this.aoOn ? 1 : 0, AO_SHOW: lookParams.get('ao') === 'show' ? 1 : 0, TONEMAP_NEUTRAL: TONEMAP_NEUTRAL ? 1 : 0, BLOOM: this.bloomOn ? 1 : 0 },
      bindings: { src: { texture: () => this.resolved().texture }, sceneDepth: depthBinding, ...(this.aoOn ? { aoTex: { texture: () => this.ao.texture } } : {}),
        ...(this.bloomOn ? { bloomTex: { texture: () => this.bloomRT[0].texture }, bloom: { uniform: BloomUniforms } } : {}) } });
    this.meshes = new Map();
    this.materials = new Map();
    this.textures = new Map();
    this.ready = false;
    // After the first complete frame the view never blanks again: meshes added later
    // (plants, traffic, the next complex) appear once their pipelines are built.
    this.shown = false;
    this.failed = false;
    this.disposed = false;
    this.compiling = false;
    this.stats = this.renderer.stats;
    /** GPU ms per pass (timer.ms.total: the frame), where timestamps exist. */
    this.timer = new GpuTimer();
  }
  /** The AO and bloom passes, made once the first frame is up: their twelve pipelines
   * compiled alongside the scene's held the first frame back by a quarter second. Until
   * they are ready the frame goes without (a white occlusion, no bloom). */
  makePost() {
    if (this.postMade) return;
    this.postMade = true;
    const depthBinding = this.depthBinding;
    if (this.aoOn) {
      this.aoPass = new FullscreenPass({ label: 'complex ao', code: aoCode(true), colorFormats: ['rg32float'], bindings: { sceneDepth: depthBinding } });
      this.aoBlurX = new FullscreenPass({ label: 'complex ao blur x', code: aoBlurCode(0, true), colorFormats: ['rg32float'],
        bindings: { aoSrc: { texture: () => this.aoRaw.texture, sampleType: 'unfilterable-float' }, sceneDepth: depthBinding } });
      this.aoBlurY = new FullscreenPass({ label: 'complex ao blur y', code: aoBlurCode(1, true), colorFormats: ['rg16float'],
        bindings: { aoSrc: { texture: () => this.aoTmp.texture, sampleType: 'unfilterable-float' }, sceneDepth: depthBinding } });
    }
    if (this.bloomOn) {
      const u = { bloom: { uniform: BloomUniforms } };
      this.bloomDown = this.bloomRT.map((_, i) => new FullscreenPass({ label: 'complex bloom down ' + i, code: bloomDownCode(i === 0), colorFormats: ['rgba16float'],
        bindings: { src: { texture: () => (i === 0 ? this.resolved() : this.bloomRT[i - 1]).texture }, ...(i === 0 ? u : {}) } }));
      this.bloomUp = this.bloomRT.slice(1).map((_, i) => new FullscreenPass({ label: 'complex bloom up ' + i, code: bloomUpCode, colorFormats: ['rgba16float'], blend: 'add',
        bindings: { src: { texture: () => this.bloomRT[i + 1].texture } } }));
    }
  }
  /** Development (?probe=1): the smallest bloom level read back each frame; a non-finite or
   * absurd value there is a pixel that would flash the whole frame (window.__hdrBad). */
  probeBloom() {
    if (this.probing) return;
    const rt = this.bloomRT[BLOOM_LEVELS - 1], w = rt.width, h = rt.height, row = Math.ceil(w * 8 / 256) * 256;
    const buf = GPU.device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    GPU.getEncoder().copyTextureToBuffer({ texture: rt.texture.getGPU() }, { buffer: buf, bytesPerRow: row }, [w, h]);
    this.probing = true;
    setTimeout(() => buf.mapAsync(GPUMapMode.READ).then(() => {
      const u = new Uint16Array(buf.getMappedRange());
      let bad = 0, max = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w * 4; x++) {
        const v = u[y * row / 2 + x], e = (v >> 10) & 31;
        if (e === 31) bad++; else max = Math.max(max, e);
      }
      buf.unmap(); buf.destroy(); this.probing = false;
      const g = window; g.__hdrFrames = (g.__hdrFrames ?? 0) + 1;
      if (bad) { g.__hdrBad = (g.__hdrBad ?? 0) + 1; console.warn('[3D probe] non-finite bloom', bad, performance.now().toFixed(0)); }
      g.__hdrMaxExp = Math.max(g.__hdrMaxExp ?? 0, max);
    }).catch(() => { this.probing = false; }), 0);
  }
  setSize(w, h, ratio) {
    const limit = GPU.device.limits.maxTextureDimension2D;
    const width = Math.min(limit, Math.max(1, Math.round(w * ratio)));
    const height = Math.min(limit, Math.max(1, Math.round(h * ratio)));
    if (this.canvas.width === width && this.canvas.height === height) return;
    prepareCanvasResize(this.canvas, width, height, sceneDeviceBudget().maxPixels);
    this.canvas.width = width;
    this.canvas.height = height;
    this.target.setSize(this.canvas.width, this.canvas.height);
    this.copy?.setSize(this.canvas.width, this.canvas.height);
    this.taaHist?.forEach(rt => rt.setSize(this.canvas.width, this.canvas.height));
    this.taaValid = false;
    const hw = Math.max(1, Math.ceil(width / 2)), hh = Math.max(1, Math.ceil(height / 2));
    this.ao?.setSize(hw, hh); this.aoRaw?.setSize(hw, hh); this.aoTmp?.setSize(hw, hh);
    this.bloomRT?.forEach((rt, i) => rt.setSize(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))));
  }
  /** Release scratch images while a view is covered/off screen. Geometry,
   * materials and reflection cubes stay intact; targets are recreated lazily at
   * the identical size and format before the next visible frame. */
  suspendTargets() {
    if (this.suspended || this.disposed || !this.shown) return;
    this.suspended = true;
    for (const rt of [this.target, this.copy, this.ao, this.aoRaw, this.aoTmp, ...(this.taaHist ?? []), ...(this.bloomRT ?? [])]) {
      rt?.textures.forEach(t => t.destroy()); rt?.depthTexture?.destroy();
    }
    this.context.unconfigure();
    this.taaValid = false;
  }
  /** Lower (or raise) the quality: shadow resolution and the water's reflection. */
  /** The sun's shadow cascades' far edges (m), or null for the usual three. */
  setShadowSplits(splits) {
    shadowSplits = splits;
    useShadows(this.quality);
  }
  /** A phone's drone: PCF shadows in two cascades while it flies, and back after. */
  setDroneLite(on) {
    this.halfSync = on && !/[?&]halfsync=0/.test(location.search);
    if (on) {
      shadowSplits = [200, 900];
      useShadows(this.quality);
    } else {
      shadowSplits = null;
      useShadows(this.quality);
    }
  }
  setQuality(quality) {
    if (this.quality === quality) return;
    this.quality = quality;
    useShadows(quality);
    // The water's defines change: a new material; its mesh is re-created on the next sync.
    for (const [src, mat] of this.materials) if (src.userData.water) { mat.dispose(); mat.uniformBlock.buffer?.destroy(); this.materials.delete(src); }
    for (const [obj, mesh] of this.meshes) if (obj.material?.userData?.water) {
      if (mesh.castShadow) this.castersChanged = true;
      this.scene.remove(mesh); this.meshes.delete(obj);
    }
  }
  /** A large painted canvas goes up to the GPU in strips of rows, a few a frame (its pixels
   * read with getImageData — the canvases are drawn by the CPU — and written in): copied at
   * once, a 2048 px canvas held the main thread ~40 ms in the frame that needed it. Returns
   * the filled rgba8unorm texture (with mips to make) once the last strip is in, else null. */
  staged(source) {
    const img = source.image, w = img.width, h = img.height;
    this.stagings ??= new Map();
    let st = this.stagings.get(source);
    if (st && st.version !== source.version) { st.tex.destroy(); st = null; }   // (repainted meanwhile: again)
    if (!st) {
      // Keep the original linear bitmap transfer, including transparent pixel rounding.
      // One-shot colour maps can use the same storage through an sRGB view.
      const viewFormats = source.colorSpace === 'srgb' && (source.userData?.releaseAfterUpload || source.userData?.immutableKey)
        ? ['rgba8unorm-srgb'] : undefined;
      st = { tex: new Texture({ label: 'staged canvas', viewFormats, width: w, height: h, format: 'rgba8unorm', mips: true, usage: ['sample', 'render', 'copySrc', 'copyDst'] }), y: 0, version: source.version, at: this.frameNo };
      this.stagings.set(source, st);
    }
    if (st.y < h) {
      if (this.stageFrame !== this.frameNo) { this.stageFrame = this.frameNo; this.stageBudget = this.shown ? 0.6e6 : 1.2e6; }
      const bitmap = typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap;
      const ctx = bitmap ? null : img.getContext('2d', { willReadFrequently: true });
      if (!bitmap && !ctx) { this.stagings.delete(source); st.tex.destroy(); return null; }
      while (this.stageBudget >= w && st.y < h) {
        // A decoded bitmap needs no CPU readback. Copy its admitted rows once
        // instead of repeatedly entering the browser's image-copy path. Canvas
        // readback keeps its 128-row bound; the per-frame texel budget is shared.
        const rows = Math.min(bitmap ? h : 128, h - st.y, Math.max(1, Math.floor(this.stageBudget / w)));
        if (bitmap) {
          GPU.queue.copyExternalImageToTexture(
            { source: img, origin: { x: 0, y: st.y }, flipY: source.flipY },
            { texture: st.tex.getGPU(), origin: { x: 0, y: source.flipY ? h - st.y - rows : st.y } },
            [w, rows]);
          st.y += rows; this.stageBudget -= w * rows;
          continue;
        }
        const data = ctx.getImageData(0, st.y, w, rows).data;
        let buf = data, y = st.y;
        if (source.flipY) {
          // (the texture's rows bottom-up: the strip lands mirrored, its rows reversed)
          y = h - st.y - rows; buf = new Uint8Array(data.length);
          for (let r = 0; r < rows; r++) buf.set(data.subarray(r * w * 4, (r + 1) * w * 4), (rows - 1 - r) * w * 4);
        }
        GPU.queue.writeTexture({ texture: st.tex.getGPU(), origin: { x: 0, y } }, buf, { bytesPerRow: w * 4, rowsPerImage: rows }, { width: w, height: rows });
        st.y += rows; this.stageBudget -= w * rows;
      }
    }
    return st.y >= h ? st.tex : null;
  }
  /** The staged texture into `into` (BC7: encoded from it; else copied, mips made); it is
   * then freed. */
  fromStaged(source, st, into) {
    this.stagings.delete(source);
    if (into.format.startsWith('bc7')) { encodeBC7(null, { staged: st, into }); return; }
    GPU.getEncoder().copyTextureToTexture({ texture: st.getGPU() }, { texture: into.getGPU() }, [st.width, st.height, 1]);
    generateMipmaps(into);
    GPU.onSubmit(null, () => st.destroy());
  }
  /** Whether a canvas goes up in strips (see staged). */
  stripped(img) {
    if (NO_STRIPS || !img || img.width * img.height < 512 * 512 || img.width % 4 || img.height % 4) return false;
    if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) return true;
    if (!(typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement)) return false;
    // (only a canvas drawn by the CPU: reading a GPU-drawn one back took ~50 ms a strip)
    if (img.__cpu === undefined) img.__cpu = !!img.getContext('2d')?.getContextAttributes?.().willReadFrequently;
    return img.__cpu;
  }
  /** A loaded picture (<img>) is decoded in the background before it is uploaded: copied
   * straight away, its decode ran on the main thread in the frame that needed it (~100 ms for
   * the plants' atlases). A large canvas goes up in strips (staged). Returns the image once
   * ready, else null. */
  snapshot(source, strips = true) {
    const img = source.image;
    if (img && this.stripped(img)) return !strips || this.staged(source) ? img : null;
    if (!(typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement)) return img;
    this.snaps ??= new Map();
    const s = this.snaps.get(source);
    if (s) return s.ready ? img : null;
    const entry = { version: source.version, ready: false };
    this.snaps.set(source, entry);
    const done = () => { entry.ready = true; };
    if (img.decode) img.decode().then(done, done); else done();
    return null;
  }
  /** Done with a picture's decode: forget it. */
  dropSnapshot(source) { this.snaps?.delete(source); }
  /** Whether the pictures a material reads are all decoded (see snapshot). */
  imagesReady(material) {
    let ready = true;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const t of [m.map, m.emissiveMap, m.userData?.sprayMap, m.userData?.farGround?.map]) {
        if (!t || this.textures.has(t) || t.userData?.compressed) continue;
        if (this.immutableKey(t) && this.pool().peek(this.immutableKey(t))) continue;
        if (!this.snapshot(t)) ready = false;
      }
      // (normal and roughness maps are packed together from their canvases — packedSurface —
      // not uploaded in strips: only a picture among them waits for its decode)
      for (const t of [m.normalMap, m.roughnessMap, m.metalnessMap]) {
        if (!t || this.textures.has(t) || t.userData?.compressed || t.userData?.released) continue;
        const key = t.userData?.surfaceKey;
        if (key && this.pool().peek('surface/' + key + '/' + t.image.width + '/' + t.image.height)) continue;
        if (!this.snapshot(t)) ready = false;
      }
    }
    return ready;
  }
  texture(source) {
    if (this.textures.has(source)) return this.textures.get(source);
    const immutable = this.immutableKey(source);
    const shared = immutable && this.pool().acquire(immutable, this);
    if (shared) {
      this.textures.set(source, shared); this.dropStaging(source); this.release(source); return shared;
    }
    // Pre-compressed levels (the plant atlas as BC7): uploaded as they are, a quarter of the memory.
    const packed = source.userData?.compressed;
    if (packed && GPU.features.has(packed.format.startsWith('etc2') ? 'texture-compression-etc2' : 'texture-compression-bc')) {
      const tex = new Texture({ width: packed.width, height: packed.height, format: packed.format, mips: packed.levels.length, usage: ['sample', 'copyDst'] });
      packed.levels.forEach(({ w, h, data }, level) => {
        const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
        GPU.queue.writeTexture({ texture: tex.getGPU(), mipLevel: level }, data, { bytesPerRow: bw * 16, rowsPerImage: bh }, { width: bw * 4, height: bh * 4 });
      });
      tex.sourceVersion = source.version;
      this.textures.set(source, tex);
      return tex;
    }
    const img = source.image;
    if (!img?.width || !img?.height) return null;
    const version = source.version;
    // (a large canvas: from its strips once all are up — a material made before then copies it)
    const st = this.stripped(img) && this.stagings?.get(source)?.version === version ? this.staged(source) : null;
    // (strips begun but not all up: dropped, the canvas copied as it is)
    if (!st && this.stagings?.has(source)) { this.stagings.get(source).tex.destroy(); this.stagings.delete(source); }
    // Painted colour maps (facades, glazing, lit windows, the ground's paint): BC7, made on
    // the GPU — a quarter of the memory, the same look (48–62 dB against the source).
    if (!img.data && source.colorSpace === 'srgb' && canEncodeBC7(img)) {
      const tex = st ? (this.stagings.delete(source), encodeBC7(null, { staged: st })) : encodeBC7(img, { flipY: source.flipY });
      tex.sourceVersion = version;
      this.textures.set(source, tex);
      this.dropSnapshot(source);
      this.release(source);
      return tex;
    }
    const format = source.colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
    // A finished first upload has no live bindings. Keep its allocation and build
    // the full mip chain once. Repaints still go through the bound texture.
    const reuse = st && (st.format === format || st.viewFormats?.includes(format));
    const tex = reuse ? st : new Texture({ width: img.width, height: img.height, format, mips: true, usage: ['sample', 'render', 'copyDst'] });
    if (reuse) {
      this.stagings.delete(source);
      tex.format = format;
      generateMipmaps(tex);
    } else if (st) this.fromStaged(source, st, tex);
    else {
      if (img.data) tex.upload(img.data);
      else GPU.queue.copyExternalImageToTexture({ source: img, flipY: source.flipY }, { texture: tex.getGPU() }, [img.width, img.height]);
      generateMipmaps(tex);
    }
    tex.sourceVersion = version;
    if (immutable) this.pool().acquire(immutable, this, () => tex);
    this.textures.set(source, tex);
    this.dropSnapshot(source);
    this.release(source);
    return tex;
  }
  /** Normal map + roughness (G) / metalness (B) map of the same size and placement as one
   * rgba8 texture (x, y, roughness, metalness): a quarter of a facade's texture memory. */
  packedSurface(source) {
    const n = source.normalMap, r = source.roughnessMap;
    if (!n || !r || (source.metalnessMap && source.metalnessMap !== r)) return null;
    if (this.textures.has(n)) return this.textures.get(n).packed ? this.textures.get(n) : null;
    const a = n.image, b = r.image;
    const same = (u, v) => u.x === v.x && u.y === v.y;
    if (!a?.width || !b?.width || a.width !== b.width || a.height !== b.height || n.flipY !== r.flipY
      || n.wrapS !== 1000 || r.wrapS !== 1000 || !same(n.repeat, r.repeat) || !same(n.offset, r.offset)) return null;
    // These data maps are independent of palette/seed; colour and lit windows
    // remain distinct. Several facade variants can share the identical GPU map.
    const surfaceKey = n.userData.surfaceKey && n.userData.surfaceKey === r.userData.surfaceKey
      ? n.userData.surfaceKey + '/' + a.width + '/' + a.height : null;
    this.surfaceCache ??= new Map();
    const shared = surfaceKey && this.pool().acquire('surface/' + surfaceKey, this);
    if (shared) { this.textures.set(n, shared); this.dropStaging(n); this.dropStaging(r); this.release(n); this.release(r); return shared; }
    const tex = new Texture({ width: a.width, height: a.height, format: 'rgba8unorm', mips: true, usage: ['sample', 'render'] });
    packInto(tex, [this.packSource(n), this.packSource(r)], 'vec4f(A.x, A.y, B.y, B.z)');
    this.dropStaging(n); this.dropStaging(r);
    tex.packed = true;
    tex.sourceVersion = n.version;
    this.textures.set(n, tex);
    if (surfaceKey) this.surfaceCache.set(surfaceKey, tex);
    if (surfaceKey) this.pool().acquire('surface/' + surfaceKey, this, () => tex);
    this.release(n); this.release(r);
    return tex;
  }
  /** A roughness map (read from G) as a single-channel texture: a quarter of its memory. */
  singleChannel(source) {
    const known = this.textures.get(source);
    if (known) return known.channel ? known : null;
    const immutable = this.immutableKey(source);
    const key = immutable && 'channel/G/' + immutable;
    const shared = key && this.pool().acquire(key, this);
    if (shared) { this.textures.set(source, shared); this.dropStaging(source); this.release(source); return shared; }
    const img = source.image;
    if (!img?.width || !img?.height || img.data) return null;
    const tex = new Texture({ width: img.width, height: img.height, format: 'r8unorm', mips: true, usage: ['sample', 'render'] });
    const repack = () => {
      packInto(tex, [this.packSource(source)], 'vec4f(A.y, 0.0, 0.0, 1.0)');
      this.dropStaging(source);
    };
    repack();
    // A shared immutable map must not retain the first view through a callback.
    if (!key) tex.repack = repack;
    tex.channel = true;
    tex.sourceVersion = source.version;
    this.textures.set(source, tex);
    if (key) this.pool().acquire(key, this, () => tex);
    this.release(source);
    return tex;
  }
  /** A canvas painted for one complex and never repainted (userData.releaseAfterUpload):
   * once on the GPU, its pixels are held twice — the page's 2D canvas (GPU-backed in
   * Chrome) or bitmap, and this texture. Emptied here (~100 MB a complex). `released` counts
   * them: a later fall back to WebGL has to paint them again. */
  packSource(source) {
    const st = this.stagings?.get(source);
    return st?.version === source.version && st.y >= source.image.height
      ? { texture: st.tex.getGPU() } : { img: source.image, flipY: source.flipY };
  }
  pool() { return this.sharedTextures ??= sharedTexturesFor(GPU.device); }
  immutableKey(source) {
    const key = source.userData?.immutableKey;
    return key ? 'image/' + key + '/' + source.colorSpace + '/' + source.flipY : null;
  }
  dropStaging(source) {
    const st = this.stagings?.get(source);
    if (!st) return;
    this.stagings.delete(source);
    GPU.onSubmit(null, () => st.tex.destroy());
  }
  release(source) {
    const img = source.image;
    if (!source.userData?.releaseAfterUpload || source.userData.released || !img || img.data || !('width' in img)) return;
    // A canvas is emptied; a bitmap (painted in the worker) let go.
    if (typeof img.close === 'function') img.close(); else { img.width = 1; img.height = 1; }
    source.userData.released = true;
    this.released = (this.released ?? 0) + 1;
  }
  /** The drone's sky picture, fetched the first time the drone flies (a few hundred KB). */
  droneSkyPicture() {
    this.droneSkyAsked = true;
    fetchStatic('/3d/drone/sky.jpg').then(r => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then(b => createImageBitmap(b, { imageOrientation: 'none' }))
      .then(img => {
        if (this.disposed) { img.close(); return; }
        const tex = new Texture({ label: 'drone sky', width: img.width, height: img.height, format: 'rgba8unorm-srgb', mips: true, usage: ['sample', 'render', 'copyDst'] });
        GPU.queue.copyExternalImageToTexture({ source: img }, { texture: tex.getGPU() }, [img.width, img.height]);
        generateMipmaps(tex);
        img.close();
        const old = this.droneSkyTex;
        this.droneSkyTex = tex;
        this.droneSkyReady = true;
        GPU.onSubmit(null, () => old.destroy());
      })
      .catch(err => console.info('[3D] drone sky picture unavailable:', err));
  }
  /** Canvas textures repainted in place (the ground once land use arrives): upload again. */
  refreshTextures() {
    // About one big canvas a frame: the ground repainted with land use and the facades with the
    // survey's colours come in the same moment, and each copy from a canvas holds the main thread
    // (~40–110 ms for 2048 px); together they made one long, visible stall. The rest wait a frame.
    let budget = 4.5e6;
    for (const [source, tex] of this.textures) {
      if (tex.sourceVersion === source.version) continue;
      if (budget <= 0) break;
      const raw = source.image;
      if (!raw?.width || raw.data || raw.width !== tex.width || raw.height !== tex.height || tex.packed) { tex.sourceVersion = source.version; continue; }
      if (tex.repack) {
        if (this.stripped(raw) && !this.staged(source)) continue;
        tex.sourceVersion = source.version; tex.repack(); this.release(source); continue;
      }
      const img = raw;
      if (this.stripped(img)) {
        // (a repainted canvas: up in strips over a few frames, then into the texture)
        const st = this.staged(source);
        if (!st) continue;
        tex.sourceVersion = source.version;
        this.fromStaged(source, st, tex);
        this.release(source);
        continue;
      }
      tex.sourceVersion = source.version;
      budget -= img.width * img.height;
      if (tex.format.startsWith('bc7')) encodeBC7(img, { flipY: source.flipY, into: tex });
      else { GPU.queue.copyExternalImageToTexture({ source: img, flipY: source.flipY }, { texture: tex.getGPU() }, [img.width, img.height]); generateMipmaps(tex); }
      this.dropSnapshot(source);
      this.release(source);
    }
  }
  /** The native material for a three material, made again when the source changed (its
   * version: new maps — the neighbourhood's sharper paint swapped in); the old one is freed
   * next frame, once no mesh draws with it. */
  material(source) {
    const had = this.materials.get(source);
    if (had && had.srcVersion === source.version) return had;
    if (had) { this.materials.delete(source); (this.retired ??= []).push(had); }
    const mat = this.makeMaterial(source);
    mat.source = source;
    mat.srcVersion = source.version;
    return mat;
  }
  makeMaterial(source) {
    if (source.userData.water) {
      this.copy ??= new RenderTarget(this.target.width, this.target.height, { colors: ['rgba16float'], depth: 'depth32float', label: 'complex scene copy', usage: ['sample', 'copyDst'], depthUsage: ['sample', 'copyDst'] });
      const mat = waterMaterial({ atmosphere, scene: this.copy, quality: this.quality });
      this.materials.set(source, mat);
      return mat;
    }
    const textures = {};
    // Per-material numbers (texture placement, the window grid, atlas sizes) as uniforms, not
    // written into the shader: materials of one kind then share one shader source, and the
    // browser compiles it once — a first visit compiled ~70 shaders of ~38 KB, a third of them
    // differing only in such numbers.
    const extra = {};
    // Facades with a glass mask (the lit-window map's alpha): a room behind the clear glass.
    const interior = INTERIOR_ALLOWED && !!(source.userData.interior && source.emissiveMap);
    const car = !!(source.userData.carPaint && source.map);
    const recess = RECESS_ALLOWED && interior && (source.userData.interior === true || source.userData.interior.recess === true);
    let surface = '#if !PASS_DEPTH\nenvP = in.P;\n#endif\nvar puv = in.uv;\nvar reveal = 0.0;\nvar revealUV = in.uv;\n' + (recess ? RECESS_WGSL : '') + (interior ? 'var roomOpen = 0.0;\n' : '') + (car ? 'var carTex = vec3f(0.5);\n' : '');
    // Relief normals and roughness / metalness in one texture where they line up (the
    // facades): normal x, y, roughness, metalness; z comes back from x and y.
    const constructed = !!source.userData.constructedBuilding;
    if (constructed) {
      textures.facadeKitMap=sharedFacadeKit().tex;
      extra.kitLevel=['f32',0];
      for(let i=0;i<4;i++){
        extra['panel'+i]=['vec4f',emptyPanel];
        extra['side'+i]=['vec4f',emptyPanel];
      }
    }
    // The facade payload is constant per triangle, unlike the UVs. Passing
    // its bits as integers selects WGSL flat interpolation. A tiny rounding
    // change in an interpolated seed otherwise randomises a whole window.
    if(constructed)surface+='if (bitcast<f32>(in.vs.facade.z) <= 0.0) {\n';
    if(source.userData.laneWear) surface+='puv=vec2f(in.P.x,-in.P.z)*.25;\n';
    const surfaceTex = this.packedSurface(source);
    // Roughness alone (the ground): its one channel.
    const roughOnly = !surfaceTex && source.roughnessMap && source.roughnessMap !== source.metalnessMap ? this.singleChannel(source.roughnessMap) : null;
    // Number plates: the plate's cell of the atlas from the instance colour (scenePlates).
    const plate = source.userData.plate;
    if (plate && source.map) {
      textures.map = this.texture(source.map);
      extra.plateGrid = ['vec4f', [plate.cols, plate.rows, 0, 0]];
      surface += `{ let pid = floor(in.color.r * 255.0 + 0.5) + 256.0 * floor(in.color.g * 255.0 + 0.5);
        let cell = vec2f(pid % mat.plateGrid.x, floor(pid / mat.plateGrid.x));
        let puv = (cell + clamp(in.uv, vec2f(0.01), vec2f(0.99))) / mat.plateGrid.xy;
        s.albedo = textureSampleLevel(map, smpLinearClamp, puv, 0.0).rgb; s.roughness = 0.45; s.metalness = 0.0; }\n`;
    }
    for (const [key, statement] of plate ? [] : [
      ['map', car ? 's.albedo *= texel.rgb; s.alpha *= texel.a; carTex = texel.rgb;' : 's.albedo *= texel.rgb; s.alpha *= texel.a;'],
      ['roughnessMap', roughOnly ? 's.roughness *= texel.r;' : 's.roughness *= texel.g;'],
      ['metalnessMap', 's.metalness *= texel.b;'],
      ['emissiveMap', interior ? 's.emissive *= texel.rgb; roomOpen = texel.a;' : 's.emissive *= texel.rgb;'],
    ]) {
      if (surfaceTex && (key === 'roughnessMap' || key === 'metalnessMap')) continue;
      const tex = source[key] && (key === 'roughnessMap' && roughOnly ? roughOnly : this.texture(source[key]));
      if (!tex) continue;
      textures[key] = tex;
      const t = source[key];
      extra['uv' + key] = ['vec4f', [t.repeat.x, t.repeat.y, t.offset.x, t.offset.y]];
      const sampler = t.wrapS === 1000 ? 'smpAnisoRepeat' : 'smpAnisoClamp';
      // (the car kit's colour swatches at full resolution, always: mipmapped from afar they
      // blended into the kit's dark red, the paint mask failed and far cars showed red)
      const sample = car && key === 'map' ? `textureSampleLevel(${key}, smpLinearClamp, uv, 0.0)` : `textureSample(${key}, ${sampler}, uv)`;
      surface += `{ let uv = puv * mat.uv${key}.xy + mat.uv${key}.zw; let texel = ${sample}; ${statement} }\n`;
    }
    if (source.normalMap) {
      textures.normalMap = surfaceTex ?? this.texture(source.normalMap);
      const t = source.normalMap;
      extra.uvNormal = ['vec4f', [t.repeat.x, t.repeat.y, t.offset.x, t.offset.y]];
      // Cotangent frame from screen derivatives: works on arbitrary GIS walls.
      surface += `{
        let uv = puv * mat.uvNormal.xy + mat.uvNormal.zw;
        ${surfaceTex ? `let packed = textureSample(normalMap, smpAnisoRepeat, uv);
        var mapN = vec3f(packed.xy * 2.0 - 1.0, 0.0);
        mapN.z = sqrt(max(1.0 - dot(mapN.xy, mapN.xy), 0.0));
        s.roughness *= packed.z;${source.metalnessMap === source.roughnessMap ? ' s.metalness *= packed.w;' : ''}`
          : 'let mapN = textureSample(normalMap, smpAnisoRepeat, uv).xyz * 2.0 - 1.0;'}
        let q0 = dpdx(in.P); let q1 = dpdy(in.P);
        let st0 = dpdx(uv); let st1 = dpdy(uv);
        let q1p = cross(q1, in.N); let q0p = cross(in.N, q0);
        let T = q1p * st0.x + q0p * st1.x;
        let B = q1p * st0.y + q0p * st1.y;
        let inv = inverseSqrt(max(max(dot(T,T), dot(B,B)), 0.000001));
        // Relief reads up close; far away it only sparkles, so it fades out.
        let near = 0.65 * (1.0 - smoothstep(60.0, 260.0, length(in.P - frame.cameraPos)));
        s.normal = normalize(T * inv * mapN.x * near + B * inv * mapN.y * near + in.N * mapN.z);
      }`;
    }
    if (interior) {
      // (the painted grid: bays across, storeys up, and where each storey's ceiling and floor lie;
      // the complex's facade tile unless the material says otherwise — placed as the emissive
      // map is, uvemissiveMap)
      const g = { grid: [8, 8], bay: 3.2, storey: 2.9, ceil: 0.0, floor: 0.9, ...(typeof source.userData.interior === 'object' ? source.userData.interior : {}) };
      extra.room = ['vec4f', [g.grid[0], g.grid[1], g.bay, g.storey]];
      extra.roomCF = ['vec4f', [g.ceil, g.floor, 0, 0]];
      const code = INTERIOR_WGSL.replace('in.uv * REPEAT', 'puv * REPEAT').replace('REPEAT', 'mat.uvemissiveMap.xy').replace('OFFSET', 'mat.uvemissiveMap.zw')
        .replace('GRID', 'mat.room.xy').replaceAll('BAYW', 'mat.room.z').replaceAll('STOREY', 'mat.room.w').replace('CEIL;', 'mat.roomCF.x;').replace('FLOOR;', 'mat.roomCF.y;');
      surface += INTERIOR_DERIVATIVES_WGSL + `if (roomOpen > 0.02) { ${code} }\n`;
      // (the opening's reveal: the wall's paint, shaded — no glass, no room)
      if (recess) surface += `if (reveal > 0.5) {
        let wallTex = textureSampleLevel(map, smpAnisoRepeat, revealUV * mat.uvmap.xy + mat.uvmap.zw, 0.0).rgb;
        s.albedo = mat.color * wallTex * 0.55; s.emissive = vec3f(0.0); s.metalness = 0.0; s.roughness = 0.85; s.specularIntensity = 0.5;
      }\n`;
    }
    // The ground out to 1 km (farGround.ts): past the painted square, the land-use picture; its
    // water (alpha ½) smooth, reflecting. Always bound — a blank until the picture comes — so the
    // picture arriving only swaps a texture, never the shader.
    const far = source.userData.farGround;
    if(source.userData.naturalGround){
      surface += `if(any(in.uv < vec2f(0.0)) || any(in.uv > vec2f(1.0))) {
        let green = skyNoise(in.P.xz * 0.018);
        s.albedo = mix(vec3f(0.035,0.115,0.045),vec3f(0.085,0.19,0.065),green);
        s.roughness=0.96; s.metalness=0.0; s.emissive=vec3f(0.0);
      }\n`;
    }
    if (far?.map) {
      textures.farMap = this.texture(far.map);
      extra.farT = ['vec4f', [far.half, far.on ? 1 : 0, 0, 0]];
      // (farB: the square the near land use covers, in x and z; past it, the picture)
      extra.farB = ['vec4f', far.box ?? [-1e9, -1e9, 1e9, 1e9]];
      surface += `var dryParcel=1.;
      let pz = vec2f(in.P.x, in.P.z);
      if (mat.farT.y > 0.5 && (any(in.uv < vec2f(0.0)) || any(in.uv > vec2f(1.0)) || any(pz < mat.farB.xy) || any(pz > mat.farB.zw))) {
        let fuv = vec2f(in.P.x, in.P.z) / (2.0 * mat.farT.x) + 0.5;
        if (all(fuv > vec2f(0.0)) && all(fuv < vec2f(1.0))) {
          let ft = textureSample(farMap, smpAnisoClamp, fuv);
          dryParcel=smoothstep(.87,.999,ft.a);
          s.albedo = ft.rgb; s.metalness = 0.0; s.emissive = vec3f(0.0);
          ${FAR_BANK}
        }
      }\n`;
    }
    let scans = null;
    if (DETAIL_ALLOWED && (source.userData.groundDetail || source.userData.laneWear)) {
      this.terrainScans = terrainScans ??= new TerrainScans();
      scans = source.userData.groundDetail ? terrainScans.land : terrainScans.roads;
      textures.scanMapA = scans[0].tex;
      textures.scanMapB = scans[1].tex;
      if (scans[2]) {
        textures.soilMap = scans[2].tex;
        extra.soilLevel = ['f32', 0];
      }
      extra.scanA = ['f32', 0];
      extra.scanB = ['f32', 0];
    }
    if (DETAIL_ALLOWED && source.userData.groundDetail) {
      let ground = source.userData.naturalGround ? GROUND_DETAIL.replace('vec3f(0.95, 1.12, 0.62)','vec3f(0.8, 1.2, 0.8)').replace('dry * grass * 0.7 * mid','dry * grass * 0.2 * mid') : GROUND_DETAIL;
      if (details?.concrete && !source.userData.detail) {
        textures.detailMap = details.concrete.tex;
        ground = ground.replace('// GROUND_SCAN', GROUND_SCAN.replace('GROUND_METRES',details.concrete.metres.toFixed(3)));
      }
      if (source.userData.riverMargin) ground=ground.replace('// RIVER_MARGIN',RIVER_MARGIN);
      if (far?.map) ground=ground.replace('1.; // DRY_PARCEL','dryParcel;');
      surface += ground.replace('// GREEN_SCAN', GREEN_SCAN) + '\n';
    }
    if (source.userData.surveyPhoto) {
      const photo=source.userData.surveyPhoto;
      extra.shellOrigin=['vec4f',photo.origin??emptyPanel];
      extra.shellLayout=['vec4f',photo.layout??emptyPanel];
      extra.shellFinish=['vec4f',photo.finish??[.32,.35,.38,4]];
      extra.shellFrame=['vec4f',photo.frame??emptyPanel];
      surface += SURVEY_PHOTO;
    }
    if (source.userData.kerbStone) surface += KERB_STONE;
    if (source.userData.walkFinish) surface += WALK_FINISH;
    if (source.userData.streetPaving) surface += STREET_PAVING;
    if (source.userData.asphalt) surface += STREET_SURFACE;
    if (source.userData.laneWear) surface += scans ? LANE_WEAR.replace('// STREET_SCAN', STREET_SCAN) : LANE_WEAR;
    if (source.userData.civilConcrete) surface += CIVIL_CONCRETE;
    if (source.userData.trackBed) surface += `{
      let fade=1.0-smoothstep(.024,.23,length(fwidth(in.P.xz)));
      let gravel=skyNoise(in.P.xz*11.0);
      s.albedo*=1.0+(gravel-.5)*.86*fade;s.roughness=.94;
    }`;
    if (source.userData.lanePaint) surface += STRIPE;
    const detailName = source.userData.detail ?? (source.userData.civilConcrete ? 'concrete' : undefined);
    const scan = DETAIL_ALLOWED && details?.[detailName];
    if (scan) {
      textures.detailMap = scan.tex;
      const [albedo, relief] = DETAIL_LOOK[detailName] ?? [0.5, 0.4];
      // (not on the clear glass of the windows)
      surface += (interior ? DETAIL_WGSL(scan.metres, albedo, relief, scan.avgRough).replace('let dNear = (', 'let dNear = (1.0 - roomOpen) * (') : DETAIL_WGSL(scan.metres, albedo, relief, scan.avgRough)) + '\n';
    }
    if (source.userData.roofDetail) surface += ROOF_DETAIL + '\n';
    if (interior || source.userData.weathered) surface += WALL_WEATHER + '\n';
    // Leaves let light through: a little transmitted sun on the shaded side.
    if (source.userData.foliage) extra.atlasGrid = ['vec4f', [Number(source.userData.atlasCells ?? 8), Number(source.userData.atlasRows ?? source.userData.atlasCells ?? 8), 0, 0]];
    if (source.userData.foliage) surface += `s.translucency = s.albedo * 0.32;
      // Plant cards thin out as they turn edge-on to the eye (or the sun, in the shadow
      // pass): no flat slabs from the side, no six-pointed star of crossed cards from above.
      // Looked down on steeply, the upright cards squash into streaks round the trunk (a
      // snowflake about every tree): they give way to the crown card seen from above.
      { let ng = normalize(cross(dpdx(in.P), dpdy(in.P))); let v = normalize(frame.cameraPos - in.P);
        let face = abs(dot(ng, v)); let upright = 1.0 - abs(ng.y);
        // (for the sun, harder: a card at a low angle to it casts a thin straight band)
#if PASS_DEPTH
        let faceCut = smoothstep(0.35, 0.75, face);
#else
        let faceCut = smoothstep(${FOLIAGE_FADE});
#endif
        s.alpha *= faceCut * mix(1.0, 1.0 - smoothstep(${FOLIAGE_STEEP}), upright);
        // Crowns cut straight at their card's border read as polygons (and cast polygon
        // shadows): the upright cards soften at their sides and top, the crown card round.
        let cell = fract(in.uv * mat.atlasGrid.xy);
        let side = smoothstep(0.0, 0.12, min(min(cell.x, 1.0 - cell.x), 1.0 - cell.y));
        let crownEdge = 1.0 - smoothstep(0.78, 1.0, length(cell - 0.5) * 2.0);
        s.alpha *= select(crownEdge, side, upright > 0.5);
#if !PASS_DEPTH
        // Lit as a crown, not as flat cards (the foliage normals of SpeedTree and co.): the
        // normal leans out from the middle of the crown — sunlit on one side, shading off
        // smoothly round the other — instead of each card flat-lit, bright or dark, with
        // hard seams where they cross.
        let fq0 = dpdx(in.P); let fq1 = dpdy(in.P); let fu0 = dpdx(in.uv); let fu1 = dpdy(in.uv);
        let facing = select(-ng, ng, dot(ng, v) >= 0.0);
        let fT = normalize(cross(fq1, facing) * fu0.x + cross(facing, fq0) * fu1.x + vec3f(1e-7));
        var round = facing * 0.55;
        if (upright > 0.5) { round += fT * (cell.x - 0.5) * 2.0 + vec3f(0.0, (cell.y - 0.62) * 1.7, 0.0); }
        else { round += vec3f(0.0, 1.0, 0.0) + fT * (cell.x - 0.5) * 1.4; }
        s.normal = normalize(mix(s.normal, normalize(round), 0.75));
#endif
      }`;
    // Leaf-cluster cards of the mesh trees: light through the leaves, and a card turning
    // edge-on thins out (no hard straight line of leaves).
    if (source.userData.volumeFoliage) surface += 's.translucency = s.albedo * 0.12;';
    const twigDetail = source.userData.sprayMap && this.texture(source.userData.sprayMap);
    if (twigDetail) textures.sprayMap = twigDetail;
    if (source.userData.bark) surface += '\n#if !PASS_DEPTH\n' + BARK + '\n#endif\n';
    if (source.userData.meshLeaves) {
      surface += '\n#if !PASS_DEPTH\n' + (twigDetail ? TWIG_SPRAY : TWIG_FALLBACK) + '\n#endif\n';
    }
    if (source.userData.leafCluster) surface += `s.translucency = s.albedo * 0.4;
      { let ng = normalize(cross(dpdx(in.P), dpdy(in.P))); let v = normalize(frame.cameraPos - in.P);
        s.alpha *= smoothstep(0.08, 0.3, abs(dot(ng, v)));
        // Mipmaps average the leaves' edges (and a needle tuft's thin lines) away: the alpha
        // falls under the test and distant crowns go bare. Scaled back up by how far down the
        // mip chain the texel is read (after Golus's alpha-to-coverage notes).
        let texel = in.uv * vec2f(textureDimensions(map));
        let mip = max(0.0, log2(max(length(dpdx(texel)), length(dpdy(texel)))));
        s.alpha *= 1.0 + min(mip, 4.0) * 0.28; }`;
    if (source.userData.volumeFoliage || source.userData.leafCluster || source.userData.foliage) surface += '\n#if !PASS_DEPTH\n' + CANOPY + '\n#endif\n';
    if (source.userData.contextBuilding) surface += WALL_WEATHER + 'if (in.N.y > 0.7) { s.albedo = vec3f(0.24, 0.245, 0.255); s.emissive = vec3f(0.0); s.metalness = 0.0; s.roughness = 0.9;\n' + ROOF_DETAIL + ' }';
    if(constructed)surface+='} else '+BUILDING_APPEARANCE_WGSL+'\n';
    // Weather: rain darkens what faces up and makes it glossy (puddles where the ground
    // dips in the noise); snow settles on it, patchy on slopes. Twin of patchMaterial.
    if (!source.userData.sky) surface += `{
      let up = smoothstep(0.45, 0.9, in.N.y);
      // Uniform weather branches: clear skies need neither procedural noise field.
      // Active rain/snow keep the original samples, arithmetic and order.
      if (frame.debug.y > 0.0) {
        var puddle = 0.;
        if(up>0.){puddle = smoothstep(0.55, 0.75, skyFbm(in.P.xz * 0.35));}
        s.albedo *= 1.0 - frame.debug.y * (0.18 + 0.22 * up + 0.12 * puddle * up);
        s.roughness = mix(s.roughness, 0.12 + 0.2 * (1.0 - puddle), frame.debug.y * up * 0.85);
      }
      if (frame.debug.z > 0.0 && in.N.y > 0.30) {
        let snow = frame.debug.z * smoothstep(0.35, 0.8, in.N.y * (0.8 + 0.35 * skyFbm(in.P.xz * 0.6)));
        s.albedo = mix(s.albedo, vec3f(0.86, 0.88, 0.92), snow);
        s.roughness = mix(s.roughness, 0.9, snow); s.metalness *= 1.0 - snow;
        s.emissive *= 1.0 - snow * 0.8;
      }
    }`;
    // Contact darkening and physical glass response (no procedural grain: it aliases).
    surface += `s.roughness = clamp(s.roughness, ${constructed ? '0.072' : '0.12'}, 1.0);
      s.clearcoat = ${source.clearcoat ? '0.16' : '0.0'}; s.clearcoatRoughness = 0.22;`;
    if(constructed || source.userData.registeredBoard)extra.panelPower=['f32',0];
    if(constructed)surface+=PANEL_SPILL;
    if(source.userData.asphalt){
      for(let i=0;i<16;i++)extra['street'+i]=['vec4f',emptyPanel];
      surface+=STREET_POOLS;
    }
    if(source.userData.registeredBoard){
      surface+=PANEL_FACE;
    }
    if (car) surface += CAR_PAINT;
    if (source.userData.carModel) surface += CAR_MODEL(source.userData.linearTrafficPaint);
    if (source.userData.railCar) surface += RAIL_CAR;
    if (source.userData.distantVehicle) surface += DISTANT_VEHICLE;
    const mat = new Material({ name: 'complex ' + source.id, color: source.color, roughness: source.roughness ?? 0.8,
      metalness: source.metalness ?? 0, vertexColors: source.vertexColors,
      side: source.side === 2 ? 'double' : source.side === 1 ? 'back' : 'front',
      alphaTest: source.alphaTest || 0, transparent: source.transparent, opacity: source.opacity,
      // Sky objects (the moon) sit beyond the haze.
      // (atmosphere: skyFbm for the puddles and the snow's patchiness)
      modules: [atmosphere], textures, surface,
      attributes:constructed?{facade:'vec4f'}:source.userData.riverMargin?{bankReach:'f32'}:{},
      varyings:constructed?{facade:'vec4u'}:source.userData.riverMargin?{bankReach:'f32'}:source.userData.carModel?{shell:'vec3f'}:{},
      vertex:constructed?'o.facade = bitcast<vec4u>(v.facade);':source.userData.riverMargin?'o.bankReach=v.bankReach;':source.userData.carModel?'o.shell=v.position;':source.userData.terrainHorizon?`
        let p=(v.model*vec4f(v.position,1.)).xyz;
        let radius=length(p.xz-frame.cameraPos.xz);
        // SRTM includes rooftops. Lower the overlapping part of the
        // backdrop below the eye to prevent it from obscuring the sky.
        v.worldOffset.y=-(1.-smoothstep(frame.windDir.x,frame.windDir.y+125.,radius))
          *max(32.,p.y-frame.cameraPos.y+54.);`:'',
      output: source.userData.sky ? '' : source.userData.terrainHorizon ? REGIONAL_RELIEF : `// (never a NaN or an overflow into the half-float target: one such pixel, spread by the
        // bloom, would flash the whole frame black or white)
        r.color = vec4f(select(min(r.color.rgb, vec3f(30000.0)), vec3f(0.0), r.color.rgb != r.color.rgb), r.color.a);
        let fog = 1.0 - exp(-length(in.P - frame.cameraPos) * mat.haze * mat.hazeScale);
        // (the drone: everything fades into the horizon's haze toward the edge of the world it has
        // loaded — frame.windDir, unused by this view's water: where the fade starts and ends)
        let distanceXZ=length(in.P.xz-frame.cameraPos.xz);
        let wall = frame.cameraWaterHeight * smoothstep(frame.windDir.x, frame.windDir.y, distanceXZ)${constructed||source.userData.contextBuilding?'*.82':''};
        // Fade the distant skyline into the blue-grey of the surrounding
        // slopes. Keep the shoreline and the close city at their original tint.
        var air=frame.horizonColor;
        if (wall>.0001) {
          let daylight=(1.-.67*frame.debug.x)*(1.-.75*frame.night);
          let visibility=ridgeVisibility(distanceXZ,frame.windDir.y);
          // Elevation alone cannot distinguish a rooftop from a hillside.
          // Keep distant towers neutral and carry slope light across the DEM seam.
          let sun=clamp(dot(in.N,frame.sunDir),0.,1.);
          let mist=${constructed||source.userData.contextBuilding?'frame.horizonColor*mix(vec3f(1.),vec3f(.402,.425,.431),daylight)':'valleyAir(in.P,frame.horizonColor,daylight,sun)'};
          air=mix(air,mist,sqrt(wall)*visibility);
        }
        r.color = vec4f(mix(r.color.rgb, air, max(clamp(fog, 0.0, 0.9), wall)), r.color.a);${source.userData.edgeFade ? `
        // Past the painted (surveyed) ground, uv leaves 0..1: fade into the horizon haze (past the
        // 1 km land use once it is in).
        let pastNear = max(max(-in.uv.x, in.uv.x - 1.0), max(-in.uv.y, in.uv.y - 1.0));${source.userData.farGround ? `
        let fq = abs(vec2f(in.P.x, in.P.z)) / mat.farT.x;
        let past = select(pastNear, (max(fq.x, fq.y) - 1.0) * 0.5, mat.farT.y > 0.5);` : `
        let past = pastNear;`}
        r.color = vec4f(mix(r.color.rgb, mix(frame.horizonColor * 0.92,air,wall), smoothstep(${source.userData.naturalGround?'1.0, 3.0':'-0.05, 0.9'}, past)), r.color.a);` : ''}`,
      uniforms: { haze: ['f32', 0.0005], hazeScale: ['f32', source.userData.hazeScale ?? 1], ...extra }, defines: { BACKGROUND_RELIEF: source.userData.terrainHorizon ? 1 : 0, CLEARCOAT: source.clearcoat || car || source.userData.carModel ? 1 : 0, FOLIAGE: source.userData.leafCluster ? 2 : source.userData.foliage ? 1 : 0 },
      userData: { scans, foliage: !!(source.userData.foliage || source.userData.leafCluster || source.userData.volumeFoliage) },
    });
    this.materials.set(source, mat);
    return mat;
  }
  /** (checks) why a mesh is not drawn yet */
  explain(obj) {
    const mesh = this.meshes.get(obj);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const tex = mats.flatMap(m => [m.map, m.normalMap, m.roughnessMap, m.userData?.farGround?.map].filter(Boolean).map(t => ({ w: t.image?.width, h: t.image?.height, kind: t.image?.constructor?.name, has: this.textures.has(t), stripped: this.stripped(t.image), staged: this.stagings?.get(t) ? this.stagings.get(t).y : null })));
    if (!mesh) return { inScene: false, imagesReady: this.imagesReady(obj.material), tex, pending: this.pending, frame: this.frameNo };
    const passes = [{kind:'color',colorFormats:['rgba16float'],depthFormat:'depth32float'}];
    return { inScene: true, mats: (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m, i) => ({ ver: m.srcVersion === mats[i]?.version, ready: this.renderer.materialReady(mesh, m, passes) })), tex };
  }
  objectsReady(root) {
    let ready = true;
    root.traverseVisible(obj => {
      if (!obj.isMesh || obj.material?.isShaderMaterial) return;
      // Empty traffic LOD/rolling-wheel batches have no draw and therefore no
      // uploaded geometry. Waiting for them freezes traffic before its first
      // update can populate those batches. Active instances still require every
      // exact buffer version and material pass below.
      if (obj.isInstancedMesh && obj.count === 0 && !Object.hasOwn(obj, 'onBeforeRender')) return;
      const proxy = this.meshes.get(obj);
      if (proxy?.parkedBatch) {
        // An explicit request for an original (e.g. a survey append)
        // must wait for the exact new buffers, even if the tile still
        // has a drawable copy. Group readiness follows the live copy.
        const owner = proxy.parkedBatch;
        if (root === obj || obj.userData.batchedInto !== owner || !owner.parent || owner.visible === false || owner.userData.prepareOnly) {
          proxy.requireOriginal = true;
          ready = false;
          return;
        }
        obj = owner;
      }
      const mesh = this.meshes.get(obj);
      if (!mesh) { ready = false; return; }
      if (mesh.geometry !== obj.geometry) ready = false;
      if(!sourceMaterialsMatch(mesh.material,obj.material)){ready=false;return;}
      const passes=mesh.castShadow?READY_CASTER_PASSES:READY_COLOUR_PASSES;
      if(Array.isArray(mesh.material)){
        for(const mat of mesh.material)if(!this.renderer.geometryReady(mesh,mat)||!this.renderer.materialReady(mesh,mat,passes))ready=false;
      }else if(!this.renderer.geometryReady(mesh,mesh.material)||!this.renderer.materialReady(mesh,mesh.material,passes))ready=false;
    });
    if (!ready) this.needsAdmission = true;
    return ready && !this.failed;
  }
  /** A source's draw count, instances or place changed since the native mesh last took them: taken. */
  _moved(obj, mesh) {
    const transformChanged = !sameMatrix(mesh.matrix, obj.matrixWorld);
    const moved = mesh.count !== (obj.count ?? 1) || mesh.instVersion !== obj.instanceMatrix?.version || transformChanged;
    if (moved) {
      if (mesh.castShadow && !mesh.moving) this.castersChanged = true;
      mesh.moving = true; mesh.movedAt = this.frameNo;
      mesh.count = obj.count ?? 1;
      mesh.instVersion = obj.instanceMatrix?.version;
      // A wheel, pedestrian or car can move inside a stationary batch.
      // Its instance buffer is versioned independently. Retain the exact
      // draw uniforms (including the previous transform) in that case.
      if (transformChanged) {
        mesh.matrix.copy(obj.matrixWorld);
        // The proxy is a direct child of the fixed identity root. The
        // source world transform already includes all moving parents.
        mesh.matrixWorld?.copy(obj.matrixWorld);
        mesh.matrixWorldNeedsUpdate = !mesh.matrixWorld;
        mesh.worldTransformVersion++;
        // Also refresh this on the short sync if a parent transform changed.
        mesh.worldInstances = !!obj.isInstancedMesh && identityMatrix(obj.matrixWorld);
        mesh.worldAt = mesh.worldTransformVersion;
      }
    } else if (mesh.moving && this.frameNo - mesh.movedAt > 90) {
      mesh.moving = false;
      if (mesh.castShadow) this.castersChanged = true;
    }
  }
  shadowCasters() {
    // Visibility, caster and motion transitions are reconciled in sync.
    // Reuse the lists on ordinary flight frames, including short syncs.
    const lists = this.casterLists ??= { all: [], moving: [], still: [], survey: [], dirty: true };
    if (lists.dirty || this.castersChanged) {
      lists.all.length = lists.moving.length = lists.still.length = lists.survey.length = 0;
      for (const mesh of this.meshes.values()) {
        if (!mesh.visible || !mesh.castShadow) continue;
        lists.all.push(mesh);
        (mesh.moving ? lists.moving : lists.still).push(mesh);
        if (mesh.geometry.userData?.surveyMaterial !== undefined) lists.survey.push(mesh);
      }
      lists.dirty = false;
    }
    // Appended triangles stay outside the draw range during upload. Their
    // actual handoff may occur after the shadow atlas was already rendered.
    for (const mesh of lists.survey) {
      const count = mesh.geometry.drawRange.count;
      if (mesh.shadowCount !== count) {
        mesh.shadowCount = count;
        this.castersChanged = true;
      }
    }
    return lists;
  }
  sync(source, camera) {
    if (this.detailReady === false) { this.pending = true; this.ready = false; return; }
    // Let Three propagate dirty transforms. Forcing the root dirty recalculated every
    // static building, tree and street mesh on every displayed frame.
    // (three's rule, minus composing again the matrices of objects that did not move: see leanMatrixWorld)
    // (`halfSync`, a phone's drone in flight: the whole tree every other frame — what came, went or
    // changed shows a frame later — and between, only what moved lately (cars, people, the woodland
    // by distance) brought up to date: the walk over a thousand still objects was a third of the frame)
    const movers = this.movers ??= [];
    // (the short walk on the frames the view's own traffic steps — syncShort, set by the caller —
    // or every other one)
    const short = this.syncShort ?? ((this.syncFrame = (this.syncFrame ?? 0) + 1) % 2 === 0);
    // The desktop drone has the same moving-object list as the phone.
    // Keep full shadow cascades, render resolution and per-frame motion.
    // Audit a stationary city every third frame during an uninterrupted
    // flight. A new tile, replacement readiness check or disposal restores
    // the normal admission cadence immediately. Camera, frustum, shadows,
    // live instance buffers and crown draw ranges are still per frame.
    const age = this.frameNo - this.longAt;
    const flightIdle = this.droneSky && !this.halfSync && !this.needsAdmission && !this.forgetSoon?.size;
    // An unusually expensive simulation tick (e.g. new survey requests)
    // can collide with a full static audit. Move that audit by at most one
    // refresh. Handovers, removals, motion and actual draws are not deferred.
    // The middle and outer shadow maps refresh on phases 2/3 and
    // 4/6. A three-frame audit can otherwise collide with the same
    // cascade indefinitely. Aim for phase zero, moving a steady audit
    // by at most one tick inside the existing four-frame upper bound.
    // No change to shadow cadence, draw list quality or pending admissions.
    const steady = flightIdle && !this.pending && this.ready;
    const phase = this.shadowFrame % 3;
    const early = age === 2 && phase === 0 && this.simulationMs <= 3.5;
    const cruiseFrames = !steady ? 1 : early ? 1 : phase === 2 || this.simulationMs > 4 ? 3 : 2;
    if ((this.halfSync || this.droneSky) && this.shown &&
        ((short && age === 1) || (flightIdle && age >= 1 && age <= cruiseFrames))) {
      // (their world matrices too, each on its own: the parents of what moves stand still)
      const base = Object.getPrototypeOf(source).updateMatrixWorld;
      const transformPass=beginLeanPass();
      for (let i = 0; i < movers.length; i += 2) {
        const obj = movers[i], mesh = movers[i + 1];
        if (this.meshes.get(obj) !== mesh || mesh.geometry !== obj.geometry) continue;
        // Empty wheel, plate and pedestrian batches submit no draw. Keep
        // the entry in movers so a newly populated batch is synchronized
        // in this very frame, including any changed parent transform.
        if (obj.isInstancedMesh && obj.count===0 && mesh.count===0 && !obj.userData.forestLod) continue;
        leanUpdateOne(obj, base, transformPass);
        if (camera && obj.userData.forestLod && !obj.geometry.userData.crownPrefixes) updateForestLod(obj, camera);
        if (obj.isInstancedMesh && (mesh.instanceMatrix !== obj.instanceMatrix || mesh.instanceColor !== obj.instanceColor)) continue;
        this._moved(obj, mesh);
      }
      return;
    }
    this.needsAdmission = false;
    movers.length = 0;
    this.longAt = this.frameNo;
    // A visible tree visits each source once. A reusable list and native mesh
    // stamps avoid rebuilding/probing a large hash set on every flight frame.
    const active = this.active ??= [];
    active.length = 0;
    // Gather during matrix propagation. A plain adapter can still supply
    // its own traversal when it does not support the optional output.
    const gathered = leanUpdateMatrixWorld(source,active);
    const syncEpoch = this.syncEpoch = (this.syncEpoch ?? 0) + 1;
    let deferred = false, swapped = false;
    const released = this.releasedGeometry ??= new Set();
    released.clear();
    // A new complex brings dozens of materials, each with textures to upload (and encode as
    // BC7 on the GPU) and a shader to compose: all in one frame that is a long task and a
    // burst of GPU work, and the pointer stalls with it. They come a few per frame instead
    // (behind the loading overlay before the first frame, unseen; later meshes just appear
    // a frame or two on).
    const prepareNow=performance.now();
    const flight=this.droneSky && this.shown && !this.halfSync;
    // A frame's geometry validation is authoritative for every pass.
    // Stagger off-screen audits by epoch rather than wall time, so a
    // long frame cannot make every stationary mesh expire together.
    const auditSlot=syncEpoch & 3;
    const until = prepareNow + (this.shown ? 3 : 6);
    // (and by texels: a 2048 px colour map is a BC7 encode of 260k blocks on the GPU, a
    // 30-50 ms task in the browser's GPU process that the whole page's drawing waits behind)
    const texels = () => { let n = 0; for (const t of this.textures.values()) n += t.width * t.height; return n; };
    const room = (this.shown ? 1 : 1.5) * 1e6;
    let startTexels;
    // (the texels made this frame, counted once a material is made — the sum over every texture,
    // taken for each mesh looked at, ate the frame's 3 ms itself, and a tile's ground late in
    // the list was put off frame after frame)
    let madeTexels = 0;
    let made = 0;
    // Shared facades still bring fresh vertex/index buffers. Count geometry
    // admissions as well as material creation so one tile cannot bypass the
    // visible-frame budget by reusing an already compiled material.
    let introduced = 0, introducedBytes = 0;
    const geometryBytes = geo => {
      const state=this.renderer.geometries?.get(geo);
      const attributes = new Set(Object.values(geo.attributes ?? {}).map(a => a.isInterleavedBufferAttribute ? a.data : a));
      let bytes = 0; for (const a of attributes) {
        const old=state?.buffers.get(a);
        if(old?.array===a.array&&old.version===(a.version??0))continue;
        bytes+=old?.array===a.array&&a.updateRanges?.length?a.updateRanges.reduce((n,r)=>n+r.count*a.array.BYTES_PER_ELEMENT,0):a.array?.byteLength??0;
      }
      if(geo.index&&(!state||state.indexSrc!==geo.index.array||state.indexVersion!==(geo.index.version??0)))bytes+=geo.index.array.byteLength;
      return bytes;
    };
    // Four large merged facades still caused a burst of main-thread buffer
    // copies. Bound bytes too, with one unconditional admission for progress.
    let admissionBytes=0;
    const geometryRoom = geo => {
      // Do not walk every waiting buffer once this frame is already full.
      // The first mesh still advances even when it exceeds the byte budget.
      if(introduced && (introduced>=4 || performance.now()>until))return false;
      admissionBytes=geometryBytes(geo);
      return !introduced || introducedBytes+admissionBytes<=2*1024*1024;
    };
    // Count only the owners present at the beginning of the walk. New
    // admissions cannot cancel a removal, even when the map size is stable.
    let unseen = this.meshes.size;
    const syncObject = obj => {
      if(camera && obj.userData.forestLod && !obj.geometry.userData.crownPrefixes)updateForestLod(obj,camera);
      let mesh = this.meshes.get(obj);
      if (mesh && mesh.syncEpoch !== syncEpoch) {
        mesh.syncEpoch = syncEpoch;
        unseen--;
      }
      let admitted=false;
      // (a caster turned on or off — the drone's far tiles — joins or leaves the shadows)
      const batch = obj.userData.batchedInto;
      // A tile can be detached, hidden, or re-admitted between two
      // budgeted batch audits. A stale owner reference is not a draw.
      // Restore the originals in the very same sync that loses the copy.
      const covered = !!(batch && batch.parent && batch.visible &&
          !batch.userData.prepareOnly && batch.geometry.userData.tileBatch &&
          this.meshes.get(batch)?.geometry === batch.geometry);
      const hidden = covered || !!obj.userData.prepareOnly;
      // stepBatch only sets batchedInto after the merged copy passed
      // the GPU readiness gate. Keep CPU originals for rays and rollback.
      // Never park a prepare-only mesh or a shared instanced allocation.
      if (covered && mesh && !mesh.requireOriginal && !obj.isInstancedMesh && !obj.userData.prepareOnly) {
        if (!mesh.parkedBatch) {
          mesh.visible = false;
          if (mesh.castShadow) this.castersChanged = true;
          mesh.__frameRow = null;
          released.add(mesh.geometry);
          swapped = true;
        }
        mesh.parkedBatch = batch;
        return;
      }
      if (mesh?.parkedBatch) {
        mesh.parkedBatch = null;
        mesh.buffersCheckedAt = -Infinity;
        // Rollback must restore the original in this sync. There is no
        // longer a merged copy to cover a deferred visible admission.
        admitted = !hidden;
      }
      if (!batch && mesh?.requireOriginal) mesh.requireOriginal = false;
      if (flight && mesh && mesh.geometry===obj.geometry && mesh.castShadow===obj.castShadow &&
          mesh.visible!==hidden && mesh.material.source===obj.material &&
          mesh.material.srcVersion===obj.material.version && mesh.buffersCheckedAt!==-Infinity &&
          obj.id!==undefined && (!obj.isInstancedMesh || (
            mesh.instanceMatrix===obj.instanceMatrix && mesh.instanceColor===obj.instanceColor &&
            mesh.boundingSphere===obj.boundingSphere && (!obj.frustumCulled||obj.boundingSphere) &&
            mesh.frustumCulled===obj.frustumCulled &&
            mesh.instanceRanges===(obj.frustumCulled?obj.userData.instanceRanges:undefined) &&
            mesh.instanceLod===(mesh.instanceRanges?obj.userData.instanceLod:undefined) &&
            (!obj.userData.forestLod||obj.geometry.userData.crownPrefixes)))) {
        // A structurally unchanged mesh only needs its movement and the
        // current audit cohort. Dynamic instances still update every frame.
        if ((obj.id&3)!==auditSlot || !this.renderer.geometryReady ||
            this.renderer.geometryReady(mesh,mesh.material,true)) {
          if ((obj.id&3)===auditSlot) mesh.buffersCheckedAt=prepareNow;
          this._moved(obj,mesh);
          if(mesh.moving || (obj.isInstancedMesh && obj.instanceMatrix.usage===DynamicDrawUsage))movers.push(obj,mesh);
          return;
        }
      }
      if (mesh && mesh.castShadow !== obj.castShadow) { mesh.castShadow = obj.castShadow; this.castersChanged = true; }
      if (mesh && !sourceMaterialsMatch(mesh.material, obj.material)) {
        if ((made && (performance.now() > until || madeTexels > room)) || !this.imagesReady(obj.material)) {
          deferred = true;
        } else {
          startTexels ??= texels();
          const replacement = Array.isArray(obj.material) ? obj.material.map(m => this.material(m)) : this.material(obj.material); made++; madeTexels = texels() - startTexels; this.ready = false;
          const passes=mesh.castShadow?READY_CASTER_PASSES:READY_COLOUR_PASSES;
          if(this.shown && !(Array.isArray(replacement) ? replacement : [replacement]).every(m => this.renderer.materialReady(mesh,m,passes)))deferred=true;
          else mesh.material = replacement;
        }
      }
      if (!mesh) {
        // (its painted canvases taken off the page first, in strips within each frame's own budget —
        // asked before the per-frame cap on new materials: asked after it, a big canvas behind a
        // frame's other newcomers never got its strips at all, and the drone's tiles waited on it)
        const imagesIn = this.imagesReady(obj.material);
        startTexels ??= texels();
        if (made && (performance.now() > until || madeTexels > room)) { deferred = true; return; }
        if (!geometryRoom(obj.geometry)) { deferred = true; return; }
        if (!imagesIn) { deferred = true; return; }
        const before = this.materials.size + this.textures.size;
        const material = Array.isArray(obj.material) ? obj.material.map(m => this.material(m)) : this.material(obj.material);
        if (this.materials.size + this.textures.size !== before) { made++; madeTexels = texels() - startTexels; }
        // CPU geometry is shared; no WebGL draw calls are used in this path.
        mesh = new Mesh(obj.geometry, material);
        mesh.syncEpoch = syncEpoch;
        mesh.matrixAutoUpdate = false;
        // Proxies are direct children of the fixed identity root. Admission
        // and _moved copy both matrices from the source, including its parents.
        // Avoid a second per-child matrix walk in the native scene.
        if(mesh.matrixWorld)mesh.matrixWorldAutoUpdate=false;
        // Native meshes are owned here; advance this revision for every world
        // transform change so static bounds can be reused between frames.
        mesh.worldTransformVersion = 0;
        // sync finishes all source mutations before the synchronous native
        // shadow/color passes. Their CPU vertex bindings are stable this frame.
        mesh.frustumCulled = obj.frustumCulled;
        mesh.castShadow = obj.castShadow;
        if (obj.isInstancedMesh) {
          mesh.isInstancedMesh = true;
          mesh.instanceMatrix = obj.instanceMatrix;
          mesh.instanceColor = obj.instanceColor;
          if (obj.frustumCulled && !obj.boundingSphere) obj.computeBoundingSphere();
          mesh.boundingSphere = obj.boundingSphere;
        }
        this.meshes.set(obj, mesh);
        introducedBytes += admissionBytes;
        introduced++;
        admitted=true;
        this.scene.add(mesh);
        this.ready = false;
        // A new caster joins the cached shadows (as still, until it moves).
        if (mesh.castShadow) this.castersChanged = true;
        mesh.matrix.copy(obj.matrixWorld);
        mesh.matrixWorld?.copy(obj.matrixWorld);
        mesh.matrixWorldNeedsUpdate = !mesh.matrixWorld;
        mesh.worldTransformVersion++;
        mesh.count = obj.count ?? 1;
        mesh.instVersion = obj.instanceMatrix?.version;
      }
      // A prepare-only proxy uploads ahead of its eventual visible frame.
      if (mesh.visible === hidden) { mesh.visible = !hidden; if (mesh.castShadow) this.castersChanged = true; }
      // Casters that moved lately (walkers, traffic, boats, the balloon) are drawn into the
      if(mesh.geometry!==obj.geometry){
        if(!admitted&&!geometryRoom(obj.geometry))deferred=true;
        else{released.add(mesh.geometry);introducedBytes+=admissionBytes;mesh.geometry=obj.geometry;introduced++;admitted=true;swapped=true;if(mesh.castShadow)this.castersChanged=true;}
      }
      // shadow maps every frame; the still ones can be kept (SunShadows.render). A change
      // of either set invalidates what is kept.
      // (instance data replaced — a level of trees grown: the old buffers are let go below)
      if (obj.isInstancedMesh && (mesh.instanceMatrix !== obj.instanceMatrix || mesh.instanceColor !== obj.instanceColor)) {
        released.add(mesh.geometry);
        mesh.instanceMatrix = obj.instanceMatrix; mesh.instanceColor = obj.instanceColor; mesh.instVersion = -1; swapped = true;
      }
      // Reused railway supports keep their source object while a clipped batch
      // grows/shrinks. Its world-space instance bounds can change independently
      // of geometry/matrix identity; a first-admission sphere would wrongly cull
      // the updated structure. The same rule applies to other static batches.
      if(obj.isInstancedMesh){
        mesh.frustumCulled=obj.frustumCulled;
        if(obj.frustumCulled&&!obj.boundingSphere)obj.computeBoundingSphere();
        mesh.boundingSphere=obj.boundingSphere;
      }
      // (a pooled mesh's instances in blocks, each with its sphere: drawn as the blocks in sight)
      if(obj.isInstancedMesh){mesh.instanceRanges=obj.frustumCulled?obj.userData.instanceRanges:undefined;mesh.instanceLod=mesh.instanceRanges?obj.userData.instanceLod:undefined;}
      // Pooled woodland/traffic already place instances in world space. Multiplying
      // each vertex's instance matrix by an identity model matrix wastes 64 multiplies.
      this._moved(obj, mesh);
      // (worked out again only when the place changed: _moved compares the whole matrix anyway)
      if (mesh.worldInstances === undefined || mesh.worldAt !== mesh.worldTransformVersion) { mesh.worldInstances = !!obj.isInstancedMesh && identityMatrix(obj.matrixWorld); mesh.worldAt = mesh.worldTransformVersion; }
      if (mesh.moving || (obj.userData.forestLod && !obj.geometry.userData.crownPrefixes) || (obj.isInstancedMesh && obj.instanceMatrix.usage === DynamicDrawUsage)) movers.push(obj, mesh);
      // Prepare buffers even outside the current frustum. The same byte/time
      // admission limit covers new models and appended ranges; readiness then
      // means the exact current geometry is queued on the GPU, not just that a
      // look-alike shader has compiled.
      // Existing off-screen scenery needs bounded ahead preparation, not a
      // full uploaded-attribute audit at display frequency. Admissions always
      // prepare immediately; dirty deferred work retries next frame. Visible
      // draws and objectsReady still check/upload exact versions every frame.
      // Visible draws and GPU handoffs check every time. In flight an
      // off-screen cohort is checked on each full scene walk.
      const inspect = flight && obj.id !== undefined
        ? (obj.id & 3) === auditSlot || mesh.buffersCheckedAt === -Infinity
        : prepareNow-(mesh.buffersCheckedAt??-Infinity)>=(this.halfSync?250:80);
      if(this.renderer.geometryReady&&(admitted||inspect)){
        mesh.buffersCheckedAt=prepareNow;
        const mats=mesh.material;
        const dirty=Array.isArray(mats)?mats.some(mat=>!this.renderer.geometryReady(mesh,mat,true)):!this.renderer.geometryReady(mesh,mats,true);
        if(dirty){
          // Appends keep geometry identity; invalidate stationary shadow
          // layers when its contents change, just as a replacement mesh did.
          if(mesh.castShadow)this.castersChanged=true;
          if(admitted||geometryRoom(mesh.geometry)){
            if(!admitted){introducedBytes+=admissionBytes;introduced++;}
            if(Array.isArray(mats))for(const mat of mats)this.renderer._frameBuffers(mesh,mesh.geometry,mat);
            else this.renderer._frameBuffers(mesh,mesh.geometry,mats);
          }else{deferred=true;mesh.buffersCheckedAt=-Infinity;}
        }
      }
    };
    if(gathered!==active)source.traverseVisible(obj=>{
      if(obj.isMesh&&!obj.material?.isShaderMaterial)active.push(obj);
    });
    for(let i=0;i<active.length;i++)syncObject(active[i]);
    this.pending = deferred;
    if (deferred) this.ready = false;
    let removed = false;
    // The common flight frame has no removals. Avoid allocating a pair
    // for every mesh in a second walk over the entire native scene.
    if (unseen) for (const [obj, mesh] of this.meshes) if (mesh.syncEpoch !== syncEpoch) {
      released.add(mesh.geometry);
      this.scene.remove(mesh); this.meshes.delete(obj); removed = true;
      if (mesh.castShadow && this.casterLists) this.casterLists.dirty = true;
      if (mesh.castShadow && !mesh.moving) this.castersChanged = true;
    }
    // Release what the scene no longer uses — on a change, and every couple of seconds
    // (the scans allocate; most frames change nothing). A material (with its textures)
    // goes only after 20 s out of use: dropping one clears every pipeline, and things
    // shown and hidden again (weather, time of day, a burner's flame) would otherwise
    // rebuild them all each time — a stutter. Switching complexes still frees them.
    this.sweep = (this.sweep ?? 0) + 1;
    // Pure additions cannot release buffers. Sweep dormant materials
    // periodically and process removals and explicit forgets immediately.
    if (!removed && !swapped && !this.forgetSoon?.size && this.sweep % 60 !== 0) return;
    // Adding a mesh cannot orphan an existing buffer. Reconcile immediately
    // for removals/replacements, without scanning every city attribute for
    // each ahead-prepared newcomer. Measured capacity growth frees its own
    // superseded attributes in _frameBuffers.
    if (removed || swapped || this.sweep % 60 === 0) {
      this.renderer.retainGeometry(this.meshes.values(), this.sweep % 60 === 0 ? null : released);
      released.clear();
    }
    const used = new Set();
    for (const obj of active) {
      if (Array.isArray(obj.material)) for (const m of obj.material) used.add(m);
      else used.add(obj.material);
    }
    // Actual bindings survive an asynchronous source replacement, including arrays.
    for (const mesh of this.meshes.values()) {
      const mat = mesh.material;
      if (Array.isArray(mat)) { for (const m of mat) if (m.source) used.add(m.source); }
      else if (mat.source) used.add(mat.source);
    }
    const unusedAt = this.unusedAt ??= new Map();
    const now = performance.now();
    for (const [src, mat] of this.materials) {
      if (used.has(src)) { unusedAt.delete(src); continue; }
      const since = unusedAt.get(src) ?? now;
      unusedAt.set(src, since);
      // (a model taken off the scene — the complex left for another — goes at once: kept 20 s, two
      // or three complexes' facades were held at a time, ~200 MB more while hopping between them)
      const gone = this.forgetSoon?.has(src);
      if (now - since < 20000 && !gone) continue;
      this.renderer.forgetMaterial(mat);
      mat.dispose(); mat.uniformBlock.buffer?.destroy(); this.materials.delete(src); unusedAt.delete(src);
    }
    this.forgetSoon?.clear();
    // forgetMaterial already removes the retiring material's pipelines. Keep
    // every live building's bindings and compiled shaders: clearing the entire
    // cache here recompiles hundreds of photo materials during ongoing flight.
    // Some meshes still draw the previous version while a replacement uploads.
    // Its texture bindings must survive for exactly as long as its uniform block.
    if (this.retired?.length) return;
    // Walk the surviving sources directly. Tile swaps used to allocate
    // seven entries and an intermediate array per material, even untextured.
    const kept = new Set();
    for (const m of this.materials.keys()) {
      if (m.map) kept.add(m.map);
      if (m.normalMap) kept.add(m.normalMap);
      if (m.roughnessMap) kept.add(m.roughnessMap);
      if (m.metalnessMap) kept.add(m.metalnessMap);
      if (m.emissiveMap) kept.add(m.emissiveMap);
      if (m.userData.sprayMap) kept.add(m.userData.sprayMap);
      if (m.userData.farGround?.map) kept.add(m.userData.farGround.map);
    }
    const bound = boundTextures(this.materials.values());
    const unusedTextures = new Set();
    for (const [src, tex] of this.textures) if (!kept.has(src) && !bound.has(tex)) { unusedTextures.add(tex); this.textures.delete(src); }
    const retained = unusedTextures.size ? new Set(this.textures.values()) : null;
    for (const tex of unusedTextures) if (!retained.has(tex)) {
      if (this.sharedTextures?.has(tex)) this.sharedTextures.release(tex, this); else tex.destroy();
      for (const [key, value] of this.surfaceCache ?? []) if (value === tex) this.surfaceCache.delete(key);
    }
    // (strips of a canvas no material uses any more)
    if (this.stagings) for (const [src, st] of this.stagings) if (!kept.has(src) && this.frameNo - (st.at ?? 0) > 600) { st.tex.destroy(); this.stagings.delete(src); }
  }
  /** The materials of a model taken off the scene: freed at the next sweep (with their textures,
   * where nothing else uses them), not after 20 s out of use. */
  forget(sources) { this.forgetSoon ??= new Set(); for (const s of sources) this.forgetSoon.add(s); }
  render(source, camera, look, time) {
    // (a view drawing now compiles what it needs itself: no more ahead — a renderer made and kept
    // out of sight, the map page's rail, draws nothing and compiles nothing)
    stopPipelineWarm();
    if (this.disposed || this.failed) return;
    this.health.check();
    if (this.detailReady === false) { this.pending = true; this.ready = false; GPU.submit(); return; }
    // A rejected shader is a view failure, not a lost shared GPU device. Take
    // the compatibility path immediately rather than wait for the watchdog.
    if (this.finish.handle.failed) throw new Error('WebGPU finish pipeline failed');
    for (const p of this.renderer.pipelines.values()) {
      if (p.handle.failed) throw new Error('WebGPU mesh pipeline failed: ' + p.handle.label);
    }
    if (this.suspended) {
      this.context.configure({ device: GPU.device, format: GPU.format, alphaMode: 'opaque' });
      this.suspended = false;
    }
    if (deviceLost) { this.failed = true; return; }
    GPU.beginFrame();
    this.frameNo = (this.frameNo ?? 0) + 1;
    if (this.retired?.length) {
      retireUnusedMaterials(this.retired, this.meshes.values(), m => { this.renderer.forgetMaterial(m); m.dispose(); m.uniformBlock.buffer?.destroy(); });
      if (!this.retired.length) this.sweep = 119;
    }
    this.shadowFrame = shadows.frame + 1;
    this.sync(source,camera);
    // sync writes both matrices of every new or moved native proxy.
    // The root has no transform and the proxy scene has no subtrees.
    this.scene.__mwFrame = GPU.frame;
    this.refreshTextures();
    const c = this.camera;
    c.position.copy(camera.position); c.quaternion.copy(camera.quaternion);
    this.renderer.lodCamera = this.noTreeLod ? null : c;   // the eye of the woodland's near/far models (instanceLod); noTreeLod: all full models
    if (c.fov !== camera.fov || c.aspect !== camera.aspect || c.near !== camera.near || c.far !== camera.far) {
      c.fov = camera.fov; c.aspect = camera.aspect; c.near = camera.near; c.far = camera.far;
      c.updateProjectionMatrix();
    }
    c.updateMatrixWorld();
    const f = FrameUniforms.fields;
    const elev = look.keyElev * Math.PI / 180, az = look.keyAz * Math.PI / 180;
    f.sunDir.value.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az));
    const solarEl=(look.sunElev??look.keyElev)*Math.PI/180,solarAz=(look.sunAz??look.keyAz)*Math.PI/180;
    f.solarDir.value.set(Math.cos(solarEl)*Math.sin(solarAz),Math.sin(solarEl),Math.cos(solarEl)*Math.cos(solarAz));
    f.solarRadius.value=look.sunRadius??.2666*Math.PI/180;
    f.sunColor.value.copy(look.key).multiplyScalar(look.keyI);
    f.skyIrradiance.value.copy(look.hemiSky).multiplyScalar(Math.max(0.18, look.hemiI));
    // Diffuse fill from pale paving and surrounding facades in a street canyon.
    const fill=(this.droneSky??0)*Math.max(0,Math.min(1,Math.sin(elev)*3))*(1-(look.overcast??0)*.56);
    f.skyIrradiance.value.r*=1+.69*fill;
    f.skyIrradiance.value.g*=1+.46*fill;
    f.skyIrradiance.value.b*=1+.22*fill;
    f.horizonColor.value.copy(look.fog); f.exposure.value = look.exposure * 1.15;
    f.time.value = time; f.night.value = look.stars; f.envIntensity.value = Math.max(0.9, look.env);
    f.debug.value.set(look.overcast ?? 0, look.rain ?? 0, look.snow ?? 0, (look.stars ?? 0) * (1 - (look.overcast ?? 0)));
    f.pad0.value = look.starTurn ?? 0;
    // (the drone's sky: crisper clouds and the sun's corona — see cumulus)
    f.cameraWaterHeight.value = this.droneSky ?? 0;
    f.windDir.value.set(this.droneFog?.[0] ?? 1e7, this.droneFog?.[1] ?? 2e7);
    if (this.droneSky && !this.droneSkyAsked) this.droneSkyPicture();
    f.windSpeed.value = this.droneSkyReady ? 1 : 0;
    // (the look's bloom: faint by day, strong at night; threshold in exposed units)
    this.bloomStrength = (look.bloom ?? 0.2) * 0.5;
    BloomUniforms.set('threshold', Math.max(0.6, (look.bloomAt ?? 4) * 0.35));
    BloomUniforms.set('exposure', f.exposure.value);
    const fadeTime = performance.now();
    // Street lighting remains on during overcast evenings even when
    // the stars are obscured. Only nearby sign receivers need the spill.
    const power = Math.min(1,Math.max(0,((look.lamps??look.stars)-.09)/1.18));
    const panels=this.panels??=[];
    panels.length=0;
    const street=this.streetPools??=[];
    street.length=0;
    if(power>.001){
      for(const src of this.materials.keys()){
        if(src.userData?.streetPools && this.droneSky){
          for(const light of src.userData.streetPools){
            const p=light.centre;
            light.d2=(p[0]-c.position.x)**2+(p[2]-c.position.z)**2;
            if(light.d2<175*175)street.push(light);
          }
        }
        if(!src.userData?.activePanel)continue;
        const b=src.userData.panelBox;
        if(c.position.x<b[0]-110||c.position.x>b[2]+110||-c.position.z<b[1]-110||-c.position.z>b[3]+110)continue;
        for(const light of src.userData.boardLights){
          const p=light.centre;
          light.d2=(p[0]-c.position.x)**2+(p[1]-c.position.y)**2+(p[2]-c.position.z)**2;
          if(light.d2<70*70)panels.push(light);
        }
      }
      panels.sort((a,b)=>a.d2-b.d2);
      street.sort((a,b)=>a.d2-b.d2);
      const reach=Math.max(1,street[16]?.d2??175*175);
      for(let i=0;i<Math.min(16,street.length);i++)
        street[i].centre[3]=power*Math.min(1,4*(1-street[i].d2/reach));
    }
    const haze = (source.fog?.density ?? 0.0005) * 0.5;
    for (const mat of this.materials.values()) {
      const src = mat.source;
      if(src.userData.asphalt){
        for(let i=0;i<Math.min(16,street.length+1);i++)mat.set('street'+i,street[i]?.centre??emptyPanel);
      }
      if(src.userData.constructedBuilding || src.userData.registeredBoard)
        mat.set('panelPower',power);
      if(src.userData.constructedBuilding && power>.001){
        for(let i=0;i<4;i++){
          mat.set('panel'+i,panels[i]?.centre??emptyPanel);
          mat.set('side'+i,panels[i]?.face??emptyPanel);
        }
      }
      if (src.userData.constructedBuilding && facadeKit?.ready!=null)
        mat.set('kitLevel',Math.min(1,Math.max(0,(fadeTime-facadeKit.ready)/650)));
      if (mat.userData?.scans) fadeScans(mat, fadeTime);
      if (src.emissive) mat.emissive.copy(src.emissive).multiplyScalar(src.emissiveIntensity ?? 0);
      else mat.emissive.setRGB(0, 0, 0);
      mat.set('haze', haze);
      // These per-material values are set above and stay unchanged across this
      // view's shadow/reflection/main passes. Global lighting blocks still vary.
      mat.uniformBlock.uploadEpoch = this.frameNo;
    }
    // Shared shadow atlas must be refreshed for each view (including modal views).
    if (shadowOwner !== this) { shadows.cascades.forEach(x => { x.dirty = true; }); shadows.invalidateCache(); }
    shadowOwner = this;
    const casterLists = this.shadowCasters();
    if (this.castersChanged) { shadows.invalidateCache(); this.castersChanged = false; }
    this.shadowStats = shadows.stats;
    this.shadowMapSize = shadows.size;
    this.renderer.precompiling = !this.shown;
    // Parallel asynchronous compilation while the first canvas is hidden. Once
    // visible, retain the smaller per-frame CPU budget for changes and extras.
    this.renderer.pipelinesPerFrame = this.shown ? 3 : 2;
    this.renderer.pipelineGapMs = this.shown ? 5 : 0;
    GPU.deferCompiles = !this.shown;
    this.renderer.starved = false;
    const timer = this.timer;
    timer.begin();
    // (the drone: its view always moving, every caster is drawn again at each refit — the far
    // cascades, whose texels are metres, refit less often; their maps stay put in the world)
    shadows.periods = this.droneSky ? [1, 3, 6] : [1, 2, 4];
    shadows.render(this.scene, this.renderer, shadows.update(c, f.sunDir.value), i => timer.pass('shadow' + i), this.renderer.precompiling ? null : isMoving,casterLists);
    if (this.env && this.shown) this.captureEnv(look);
    // TAA: the frame a sub-pixel off (8 Halton offsets); a jump (a hop, a resize, the balloon's
    // basket) starts the history afresh.
    this.taaNow = this.taaOn && this.shown && !!this.taaPass?.handle.pipeline;
    const camAt = c.position.clone();
    if (this.taaNow && this.taaPrevAt && (camAt.distanceTo(this.taaPrevAt) > 40 || c.fov !== this.taaPrevFov)) this.taaValid = false;
    const k = (this.frameNo % 8) + 1;
    const sampling = this.droneSky && this.taaValid ? stationaryJitter(this.taaRest ?? 0) : 1;
    setFrameCamera(c, this.canvas.width, this.canvas.height, this.taaNow
      ? { jitterX: (HALTON(k, 2) - 0.5)*sampling, jitterY: (HALTON(k, 3) - 0.5)*sampling, prevViewProj: this.taaPrevVP ?? null }
      : {});
    const vp = f.viewProjNoJitter.value;
    if (this.taaNow) {
      const reprojection = this.taaMatrix ??= vp.clone();
      const moving = historyTransform(vp, this.taaPrevVP, reprojection);
      this.taaRest = moving || !this.taaValid ? 0 : Math.min(20,(this.taaRest ?? 0)+1);
      TaaUniforms.set('moving', moving ? 1 : 0);
      TaaUniforms.set('settled', moving ? 0 : 1-sampling);
      TaaUniforms.set('reproject', reprojection);
    }
    this.taaPrevVP = vp;
    this.taaPrevAt = camAt; this.taaPrevFov = c.fov;
    const pass = { camera: c, kind: 'color', colorViews: [this.target.texture.view()], colorFormats: ['rgba16float'], depthView: this.target.depthTexture.view(), depthFormat: 'depth32float' };
    // One collection per frame. Opaque geometry, then the sky where nothing was drawn;
    // with water on screen: a copy of that (colour + depth), the water, then the blended
    // surfaces over it. Without water it stays a single pass.
    const lists = this.renderer.collect(this.scene, pass);
    let water = null;
    for (let i = lists.opaque.length - 1; i >= 0; i--) if (lists.opaque[i].material.userData.water) (water ??= []).push(...lists.opaque.splice(i, 1));
    if (this.shown) this.makePost();
    const aoNow = this.shown && this.aoOn && this.quality.name !== 'low' && !!this.aoPass?.handle.pipeline && !!this.aoBlurX?.handle.pipeline && !!this.aoBlurY?.handle.pipeline;
    const sky = rp => { if (this.shown && this.sky.handle.pipeline) this.sky.draw(rp); };
    if (aoNow) {
      // The occlusion comes from the solid scene alone: buildings, ground, people. Plant
      // cards would shade the ground in a star round each trunk (their bases), so they are
      // drawn after it, and the finish leaves whatever lies in front of that depth unshaded.
      const plants = this.plantItems ??= [], solid = this.solidItems ??= [];
      plants.length = solid.length = 0;
      for (const item of lists.opaque) (item.material.userData.foliage ? plants : solid).push(item);
      this.renderer.render(this.scene, { ...pass, timestampWrites: timer.pass('scene'), items: { opaque: solid, transparent: [] }, clearColors: [[0, 0, 0, 1]], clearDepth: 0 });
      this.aoPass.timestampWrites = timer.pass('ao');
      this.aoPass.render({ colorViews: [this.aoRaw.texture], clear: POST_CLEAR });
      this.aoBlurX.timestampWrites = timer.pass('aoBlur');
      this.aoBlurX.render({ colorViews: [this.aoTmp.texture], clear: POST_CLEAR });
      this.aoBlurY.timestampWrites = timer.pass('aoBlur');
      this.aoBlurY.render({ colorViews: [this.ao.texture], clear: POST_CLEAR });
      this.renderer.render(this.scene, { ...pass, label: 'complex plants', timestampWrites: timer.pass('plants'), items: { opaque: plants, transparent: water ? [] : lists.transparent }, betweenLists: sky });
    } else {
      this.renderer.render(this.scene, { ...pass, timestampWrites: timer.pass('scene'), items: { opaque: lists.opaque, transparent: water ? [] : lists.transparent }, clearColors: [[0, 0, 0, 1]], clearDepth: 0, betweenLists: sky });
      // (no occlusion this frame: the finish reads a white one, never an empty — black — texture,
      // nor the last one taken: with the AO switched off in flight that was the still view's,
      // and its contact shading stayed on screen as dark outlines the moving scene slid past)
      if (this.shown && this.ao) GPU.getEncoder().beginRenderPass({ label: 'complex ao off', colorAttachments: [{ view: this.ao.texture.view(), loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 1] }] }).end();
    }
    if (water) {
      updateWaveTile();
      if (!this.renderer.precompiling) {
        const enc = GPU.getEncoder(), size = [this.target.width, this.target.height];
        enc.copyTextureToTexture({ texture: this.target.texture.getGPU() }, { texture: this.copy.texture.getGPU() }, size);
        enc.copyTextureToTexture({ texture: this.target.depthTexture.getGPU() }, { texture: this.copy.depthTexture.getGPU() }, size);
      }
      this.renderer.render(this.scene, { ...pass, label: 'complex water', timestampWrites: timer.pass('water'), items: { opaque: water, transparent: lists.transparent } });
    }
    this.renderer.precompiling = false;
    if (this.taaNow) {
      this.taaIdx ^= 1;
      TaaUniforms.set('valid', this.taaValid ? 1 : 0);
      this.taaPass.timestampWrites = timer.pass('taa');
      this.taaPass.render({ colorViews: [this.taaHist[this.taaIdx].texture], clear: POST_CLEAR });
      this.taaValid = true;
    } else this.taaValid = false;
    const bloomNow = this.shown && this.bloomOn && this.quality.name !== 'low' && !!this.bloomDown?.every(p => p.handle.pipeline) && !!this.bloomUp?.every(p => p.handle.pipeline);
    BloomUniforms.set('strength', bloomNow ? this.bloomStrength ?? 0 : 0);
    if (bloomNow) {
      this.bloomDown.forEach((p, i) => { p.timestampWrites = timer.pass('bloom'); p.render({ colorViews: [this.bloomRT[i].texture], clear: POST_CLEAR }); });
      for (let i = this.bloomUp.length - 1; i >= 0; i--) { this.bloomUp[i].timestampWrites = timer.pass('bloom'); this.bloomUp[i].render({ colorViews: [this.bloomRT[i].texture] }); }
      if (import.meta.env.DEV && lookParams.get('probe')) this.probeBloom();
    }
    if (this.shown) {
      this.finish.timestampWrites = timer.pass('finish');
      this.finish.render({ colorViews: [this.context.getCurrentTexture().createView()], clear: POST_CLEAR });
    }
    // (a frame that held pipelines back to the pace hasn't got the scene's pipelines yet)
    this.starved = this.renderer.starved;
    const readTimes = this.renderer.precompiling ? null : timer.end(GPU.getEncoder());
    GPU.submit();
    this.health.submitted();
    readTimes?.();
    if (!this.ready && !this.compiling) {
      this.compiling = true;
      GPU.pipelinesReady().then(() => {
        this.compiling = false;
        if (this.disposed) return;
        this.failed = [...this.renderer.pipelines.values()].some(p => p.handle.failed) || this.sky.handle.failed || this.finish.handle.failed
          || !!(this.aoPass?.handle.failed || this.aoBlurX?.handle.failed || this.aoBlurY?.handle.failed);
        this.ready = !this.failed && !this.pending && !this.starved;
        if (this.ready) this.shown = true;
      });
    }
    const vis = this.shown && !this.failed ? 'visible' : 'hidden';
    if (this.canvas.style.visibility !== vis) this.canvas.style.visibility = vis;
  }
  /** The surroundings cube: one face a frame once the light, the weather or the scene has
   * changed and settled (each face drawn as the main view is: no pipelines of its own). */
  captureEnv(look) {
    const e = this.env, now = performance.now();
    envView = this;
    EnvUniforms.set('on', e.on ? 1 : 0);
    EnvUniforms.set('probe', e.centre);
    EnvUniforms.set('localRange',e.range && this.droneSky && this.quality.name==='high' ? 1 : 0);
    EnvUniforms.set('priorProbe', e.previous);
    EnvUniforms.set('fade', e.fadeAt ? Math.min(1, (now - e.fadeAt) / 1000) : 1);
    // (the sun in 3° steps: captured again each degree, the reflections changed every few minutes)
    const key = `${Math.round(look.keyElev / 3)}|${Math.round(look.keyAz / 3)}|${(look.rain ?? 0).toFixed(1)}|${(look.snow ?? 0).toFixed(1)}|${(look.stars ?? 0).toFixed(1)}|${(look.overcast ?? 0).toFixed(1)}`;
    if (key !== e.key) { e.key = key; e.dirtyAt = now; }
    if (Math.abs(this.meshes.size - e.meshes) > Math.max(8, e.meshes * 0.1)) { e.meshes = this.meshes.size; e.dirtyAt = now; }
    // (once the scene has held still for 3 s — a new complex's decoration all in — and then a face
    // every third frame: each is a whole scene drawn again, and in a row they made the load stutter)
    // (not while the last one still fades in: its predecessor, being faded from, is the cube drawn into)
    if (e.face < 0) {
      const eye=this.camera.position;
      const travelled=this.droneSky && Math.hypot(eye.x-e.centre[0],eye.y-e.centre[1],eye.z-e.centre[2])>115;
      const changed=e.dirtyAt && now-e.dirtyAt>=3000;
      if ((!changed&&!travelled)||!this.ready||(e.fadeAt&&now-e.fadeAt<1100))return;
      // Keep one capture origin across all six faces, including turns.
      // The last complete pair remains bound until this one is finished.
      e.target=this.droneSky?[eye.x,eye.y,eye.z,320]:[0,25,0,320];
      e.face=0;e.dirtyAt=0;
    }
    // A cube face is a second view. Keep these off frames doing a full
    // scene sync, and do not schedule another during the next four frames.
    if(this.droneSky){
      if(this.longAt===this.frameNo||this.frameNo-e.capturedAt<5)return;
    }else if(this.frameNo%3)return;
    e.capturedAt=this.frameNo;
    const [dx, dy, dz, ux, uy, uz] = ENV_FACES[e.face];
    const probe = e.target;
    const cam = e.cam;
    cam.far = this.camera.far;
    cam.position.set(probe[0], probe[1], probe[2]);
    cam.up.set(ux, uy, uz);
    cam.lookAt(probe[0] + dx, probe[1] + dy, probe[2] + dz);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    setFrameCamera(cam, e.size, e.size, { block: e.block });
    this.renderer.render(this.scene, {
      label: 'complex env ' + e.face, camera: cam, kind: 'color', frameBlock: e.block, timestampWrites: this.timer.pass('env'),
      colorViews: [e.faceRT.texture.view()], colorFormats: ['rgba16float'],
      depthView: e.depth.depthTexture.view(), depthFormat: 'depth32float', clearColors: [[0, 0, 0, 0]], clearDepth: 0,
    });
    GPU.getEncoder().copyTextureToTexture({ texture: e.faceRT.texture.getGPU() }, { texture: e.back.getGPU(), origin: [0, 0, e.face] }, [e.size, e.size, 1]);
    if(e.rangePass){
      const view=e.rangeBack.view({dimension:'2d',baseArrayLayer:e.face,arrayLayerCount:1,mipLevelCount:1});
      e.rangePass.render({colorViews:[view],clear:POST_CLEAR,frameBlock:e.block});
    }
    if (++e.face === 6) {
      if(e.range)[e.range,e.rangeBack]=[e.rangeBack,e.range];
      e.previous=e.centre;e.centre=e.target;e.target=null;
      e.face=-1;e.on=true;[e.tex,e.back]=[e.back,e.tex];e.fadeAt=performance.now();
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    // Neither the temporary 1x1 sky nor the loaded panorama belongs to
    // the material texture map. The scene is their single owner.
    this.droneSkyTex?.destroy();
    this.droneSkyTex = null;
    this.health.dispose();
    this.plantItems = this.solidItems = this.active = this.movers = null;
    this.snaps = null;
    this.stagings?.forEach(st => st.tex.destroy()); this.stagings = null;
    if (shadowOwner === this) shadowOwner = null;
    this.context.unconfigure();
    this.canvas.remove();
    for (const mat of this.materials.values()) { mat.dispose(); mat.uniformBlock.buffer?.destroy(); }
    for (const mat of this.retired ?? []) { mat.dispose(); mat.uniformBlock.buffer?.destroy(); }
    this.retired = [];
    for (const tex of this.textures.values()) if (!this.sharedTextures?.has(tex)) tex.destroy();
    this.sharedTextures?.releaseOwner(this);
    // Also detaches disposal listeners from CPU geometry shared by later views.
    this.renderer.dispose();
    this.timer.dispose();
    this.target.textures.forEach(t => t.destroy()); this.target.depthTexture.destroy();
    this.copy?.textures.forEach(t => t.destroy()); this.copy?.depthTexture.destroy();
    this.ao?.textures.forEach(t => t.destroy()); this.aoRaw?.textures.forEach(t => t.destroy()); this.aoTmp?.textures.forEach(t => t.destroy());
    this.bloomRT?.forEach(rt => rt.textures.forEach(t => t.destroy()));
    this.taaHist?.forEach(rt => rt.textures.forEach(t => t.destroy()));
    if (this.env) { this.env.tex.destroy(); this.env.back.destroy(); this.env.range?.destroy(); this.env.rangeBack?.destroy(); this.env.faceRT.textures.forEach(t => t.destroy()); this.env.depth.depthTexture.destroy(); this.env.block.buffer?.destroy(); if (envView === this) envView = null; }
    this.renderer.pipelines.clear(); this.materials.clear(); this.textures.clear(); this.meshes.clear(); this.casterLists = null;
    this.casterLists=null;
    this.surfaceCache?.clear();
  }
}
