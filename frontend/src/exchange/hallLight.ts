import { Data3DTexture, LinearFilter, type PerspectiveCamera } from "three";
import { float, getViewPosition, mix, screenUV, texture3D, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { STORAGE_ASSETS } from "./market";

// Baked by scripts/bake_exchange_light.py in X, Z, Y texture order. One
// trilinear sample covers all floors, without adding lights per workstation.
export async function loadHallLight(signal: AbortSignal) {
  if (typeof DecompressionStream === "undefined") return;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) return;
  signal.addEventListener("abort", cancel, { once: true });
  const timer = window.setTimeout(cancel, 9000);
  try {
    const response = await fetch(STORAGE_ASSETS + "/hall-light-v1.bin", { signal: controller.signal });
    if (!response.ok || !response.body) return;
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    if (controller.signal.aborted || bytes.length !== 192 * 192 * 72 * 4) return;
    const volume = new Data3DTexture(bytes, 192, 192, 72);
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

export function lightHall(volume: Data3DTexture, camera: PerspectiveCamera, depth: Node<"float">,
  rgb: Node<"vec3">, glow: Node<"float">, golden: Node<"float">, night: Node<"float">) {
  const view = getViewPosition(screenUV, depth, uniform(camera.projectionMatrixInverse));
  const point = uniform(camera.matrixWorld).mul(vec4(view, 1)).xyz;
  const coord = point.xzy.add(vec3(27, 27, .5)).div(vec3(54, 54, 21));
  const weights = texture3D(volume, coord).toVar();
  const sky = mix(vec3(.74, .86, 1.04), vec3(1.2, .66, .29), golden);
  const sun = mix(sky, vec3(.17, .29, .57), night).mul(weights.r);
  const lamps = vec3(1.24, .68, .27).mul(weights.g).mul(night.mul(1.15).add(1));
  const monitors = vec3(.19, .54, .93).mul(weights.a).mul(night.mul(.8).add(1));
  const fill = sun.mul(.72).add(lamps.mul(.86)).add(monitors.mul(.65));
  // Modulate diffuse return in scene-linear space before bloom and AgX.
  // Keep displays and emissive surfaces out of the lighting correction.
  const indirect = rgb.mul(fill.add(.53)).add(lamps.mul(.048)).add(monitors.mul(.009)).mul(weights.b);
  return mix(indirect, rgb, glow.max(float(1).sub(weights.b.mul(8)).max(0)));
}
