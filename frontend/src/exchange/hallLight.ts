import { Data3DTexture, LinearFilter, RGFormat, type PerspectiveCamera } from "three";
import { dot, float, getViewPosition, length, mix, normalize, rtt, screenUV, smoothstep, texture3D, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { STORAGE_ASSETS } from "./market";

// Baked by scripts/bake_exchange_light.py in X, Z, Y texture order. One
// trilinear sample covers all floors, without adding lights per workstation.
async function volumeMap(signal: AbortSignal, file: string, size: number, layers: number, channels = 4) {
  if (typeof DecompressionStream === "undefined") return;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) return;
  signal.addEventListener("abort", cancel, { once: true });
  const timer = window.setTimeout(cancel, 9000);
  try {
    const response = await fetch(STORAGE_ASSETS + "/" + file, { signal: controller.signal });
    if (!response.ok || !response.body) return;
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    if (controller.signal.aborted || bytes.length !== size * size * layers * channels) return;
    const volume = new Data3DTexture(bytes, size, size, layers);
    if (channels === 2) volume.format = RGFormat;
    volume.minFilter = volume.magFilter = LinearFilter;
    volume.needsUpdate = true;
    return volume;
  } catch {
    // The base hall already contains its Cycles lightmaps.
    return;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

export async function loadHallLight(signal: AbortSignal) {
  const [volume, bounce, shafts] = await Promise.all([
    volumeMap(signal, "hall-light-v2.bin", 192, 72),
    volumeMap(signal, "bounce-v1.bin", 96, 24),
    volumeMap(signal, "shafts-v1.bin", 144, 56, 2),
  ]);
  if (!volume) { bounce?.dispose(); shafts?.dispose(); return; }
  return { volume, bounce, shafts, dispose() { volume.dispose(); bounce?.dispose(); shafts?.dispose(); } };
}

export function lightHall(field: NonNullable<Awaited<ReturnType<typeof loadHallLight>>>, camera: PerspectiveCamera, depth: Node<"float">,
  rgb: Node<"vec3">, glow: Node<"float">, golden: Node<"float">, night: Node<"float">) {
  const view = getViewPosition(screenUV, depth, uniform(camera.projectionMatrixInverse));
  const point = uniform(camera.matrixWorld).mul(vec4(view, 1)).xyz;
  const coord = point.xzy.add(vec3(27, 27, .5)).div(vec3(54, 54, 21));
  const weights = texture3D(field.volume, coord).toVar();
  const sky = mix(vec3(.74, .86, 1.04), vec3(1.2, .66, .29), golden);
  const sun = mix(sky, vec3(.17, .29, .57), night).mul(weights.r);
  const lamps = vec3(1.24, .68, .27).mul(weights.g).mul(night.mul(1.15).add(1));
  const monitors = vec3(.19, .54, .93).mul(weights.a).mul(night.mul(.8).add(1));
  const base = sun.mul(.72).add(lamps.mul(.86)).add(monitors.mul(.65));
  // Cycles irradiance per source. Keep the higher frequency contact and
  // local screen terms in the original volume, including the exterior mask.
  const flux = field.bounce ? texture3D(field.bounce, coord).toVar() : undefined;
  const fill = flux ? base.mul(.68)
    .add(vec3(.86, .95, 1.08).mul(flux.r).mul(float(1).sub(golden).sub(night)).mul(.62))
    .add(vec3(1.36, .65, .26).mul(flux.g).mul(golden).mul(.84))
    .add(vec3(1.17, .69, .33).mul(flux.b).mul(night.mul(.54).add(.12)))
    .add(vec3(.065, .76, 1.03).mul(flux.a).mul(night.mul(.76).add(.08))) : base;
  // Modulate diffuse return in scene-linear space before bloom and AgX.
  // Keep displays and emissive surfaces out of the lighting correction.
  // Let the display banks cast a narrow blue-green pool across the desk
  // at night. Screen pixels themselves are preserved by the emission mask.
  const desk = float(1).sub(smoothstep(.12, .68, point.y.sub(.81).abs()));
  const screenWash = monitors.mul(night.mul(desk).mul(.033).add(.009));
  const indirect = rgb.mul(fill.add(flux ? .48 : .53)).add(lamps.mul(.048)).add(screenWash).mul(weights.b);
  return mix(indirect, rgb, glow.max(float(1).sub(weights.b.mul(8)).max(0)));
}

// Single scattering from the real skylight and window apertures. Integrate
// only up to the first opaque surface. Store the path length too, so bilinear
// filtering cannot pull bright air over a nearby desk or display silhouette.
export function airLight(volume: Data3DTexture, camera: PerspectiveCamera, depth: Node<"float">,
  golden: Node<"float">, night: Node<"float">) {
  const view = getViewPosition(screenUV, depth, uniform(camera.projectionMatrixInverse));
  const origin = uniform(camera.position);
  const delta = uniform(camera.matrixWorld).mul(vec4(view, 0)).xyz;
  const distance = length(delta).min(54);
  const dir = normalize(delta);
  const samples = 20;
  const stride = dir.mul(distance.div(samples));
  const extent = vec3(54, 54, 21);
  const start = origin.xzy.add(vec3(27, 27, .5)).div(extent);
  const increment = stride.xzy.div(extent);
  let path: Node<"float"> = float(0);
  for (let i = 0; i < samples; i++) {
    const uvw = start.add(increment.mul(i + .5));
    const visibility = texture3D(volume, uvw).level(float(0)).rg;
    path = path.add(mix(visibility.x, visibility.y, golden));
  }
  const day = dot(dir, normalize(vec3(26, 60, 19))).max(0);
  const west = dot(dir, normalize(vec3(-50, 25, 20))).max(0);
  const forward = mix(day, west, golden);
  const phase = forward.mul(forward).mul(forward).mul(2.2).add(.68);
  const scatter = path.mul(distance.div(samples)).mul(phase);
  const buffer = rtt(vec4(scatter, distance, 0, 1)).setResolutionScale(.5);
  const edge = float(1).sub(smoothstep(.14, 1.25, buffer.g.sub(distance).abs()));
  const tint = mix(vec3(.0024, .0026, .0029), vec3(.009, .0041, .0014), golden);
  return {
    color: tint.mul(buffer.r).mul(edge).mul(float(1).sub(night)),
    dispose() {
      buffer.renderTarget?.dispose();
      buffer.dispose();
    },
  };
}
