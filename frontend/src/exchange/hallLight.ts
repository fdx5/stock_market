import { Data3DTexture, LinearFilter, type PerspectiveCamera } from "three";
import { float, getViewPosition, mix, screenUV, texture3D, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { STORAGE_ASSETS } from "./market";

// Baked by scripts/bake_exchange_light.py in X, Z, Y texture order. One
// trilinear sample covers all floors, without adding lights per workstation.
async function volumeMap(signal: AbortSignal, file: string, size: number, layers: number) {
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
    if (controller.signal.aborted || bytes.length !== size * size * layers * 4) return;
    const volume = new Data3DTexture(bytes, size, size, layers);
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
  const [volume, bounce] = await Promise.all([
    volumeMap(signal, "hall-light-v2.bin", 192, 72),
    volumeMap(signal, "bounce-v1.bin", 96, 24),
  ]);
  if (!volume) { bounce?.dispose(); return; }
  return { volume, bounce, dispose() { volume.dispose(); bounce?.dispose(); } };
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
  const indirect = rgb.mul(fill.add(flux ? .48 : .53)).add(lamps.mul(.048)).add(monitors.mul(.009)).mul(weights.b);
  return mix(indirect, rgb, glow.max(float(1).sub(weights.b.mul(8)).max(0)));
}
