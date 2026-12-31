import * as THREE from "three";
import { cdn } from "../../../staticCdn";
import { gitSources } from "../../../gitAssets";
import { Pass } from "./gpu";

/** The baked ground: heights kept on the CPU (to stand things on it) and on the GPU (to draw it). */
export const landCentre = { x: 0, z: -1280 };
export const near = { n: 2048, cell: 2.5, span: 5120 }, far = { n: 1024, cell: 25, span: 25600 };
const folder = "/3d/wave-zone/rail/";
export const railFile = (name: string) => cdn(folder + name);
/** The deadline includes the response body. A stalled edge must not strand the
 * loading screen. Retry the exact same Git commit through a second edge. */
async function download<T>(name: string, signal: AbortSignal, decode: (res: Response) => Promise<T>) {
  const path = name.startsWith("/") ? name : folder + name, remote = cdn(path);
  const sources = gitSources(remote);
  for (const url of sources) {
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    const deadline = setTimeout(cancel, url === path ? 30000 : 15000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw Error(`Sky Rail asset ${name}: ${response.status}`);
      return await decode(response);
    } catch (error) {
      if (url === sources[sources.length-1] || signal.aborted) throw error;
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener("abort", cancel);
    }
  }
  throw Error(`Sky Rail asset unavailable: ${name}`);
}

export function fetchRail(name: string, signal: AbortSignal) {
  return download(name, signal, async response => new Response(await response.blob()));
}
export function loadRailTexture(loader: THREE.TextureLoader, name: string, signal: AbortSignal) {
  return download(name, signal, async response => {
    const url = URL.createObjectURL(await response.blob());
    try { return await loader.loadAsync(url); }
    finally { URL.revokeObjectURL(url); }
  });
}

export async function inflate(nameOrPath: string, size: number, signal: AbortSignal) {
  const response = await fetchRail(nameOrPath, signal);
  if (!response.ok || !response.body) throw Error(`Sky Rail ground ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // A server may already have undone the gzip (Content-Encoding); the magic number tells.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));
  const raw = new Uint8Array(await stream.arrayBuffer());
  if (size && raw.length !== size) throw Error("Sky Rail ground is incomplete");
  return raw;
}
async function heights(name: string, n: number, signal: AbortSignal) {
  const raw = await inflate(name, n * n * 2, signal), total = n * n;
  const out = new Float32Array(total), row = new Uint16Array(n), edge = new Uint16Array(n);
  // Undo the zigzag, the vertical and then the horizontal difference.
  for (let j = 0, k = 0; j < n; j++) {
    for (let i = 0; i < n; i++, k++) {
      const z = raw[k] | raw[k + total] << 8;
      edge[i] = edge[i] + ((z >>> 1) ^ -(z & 1));
    }
    let left = 0;
    for (let i = 0; i < n; i++) { left = (left + edge[i]) & 0xffff; row[i] = left; }
    for (let i = 0, o = j * n; i < n; i++) out[o + i] = row[i] * .08 - 120;
    if (j % 256 === 255) await new Promise(r => setTimeout(r));
  }
  return out;
}

export async function loadLand(renderer: THREE.WebGLRenderer, manager: THREE.LoadingManager, signal: AbortSignal, mobile: boolean) {
  const track = async <T,>(name: string, job: Promise<T>) => {
    manager.itemStart(name);
    try { return await job; } finally { manager.itemEnd(name); }
  };
  const loader = new THREE.TextureLoader();
  const image = async (name: string) => {
    const t = await track(name, loadRailTexture(loader, name, signal));
    t.flipY = false; t.anisotropy = 4;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const [hNear, hFar, lightNear, lightFar, cover, lamps] = await Promise.all([
    track("height-near.bin", heights("height-near.bin", near.n, signal)), track("height-far.bin", heights("height-far.bin", far.n, signal)),
    image("light-near.webp"), image("light-far.webp"), image("cover.webp"),
    track("lamps.json", fetchRail("lamps.json", signal).then(r => r.json() as Promise<number[]>)),
  ]);
  const single = (data: Float32Array, n: number) => {
    const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.FloatType);
    t.needsUpdate = true;
    return t;
  };
  const heightNear = single(hNear, near.n), heightFar = single(hFar, far.n);

  // Surface normals, with curvature in blue, at the full bake resolution.
  const slopes = (source: THREE.DataTexture, n: number, cell: number) => {
    const target = new THREE.WebGLRenderTarget(n, n, {
      depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      anisotropy: mobile ? 4 : 8,
    });
    const pass = new Pass(`precision highp float; uniform highp sampler2D h; in vec2 uvp; out vec4 o;
      float at(ivec2 p){ return texelFetch(h, clamp(p, ivec2(0), ivec2(${n - 1})), 0).r; }
      void main(){ ivec2 p = ivec2(gl_FragCoord.xy);
        float l = at(p - ivec2(1,0)), r = at(p + ivec2(1,0)), d = at(p - ivec2(0,1)), u = at(p + ivec2(0,1)), c = at(p);
        vec3 n = normalize(vec3(l - r, ${(2 * cell).toFixed(1)}, d - u));
        o = vec4(n.xz * .5 + .5, clamp(.5 + (4. * c - l - r - d - u) * ${(.22 / cell).toFixed(4)}, 0., 1.), 1.); }`, { h: { value: source } });
    pass.render(renderer, target); pass.dispose(); renderer.setRenderTarget(null);
    return target;
  };
  const normalNear = slopes(heightNear, near.n, near.cell), normalFar = slopes(heightFar, far.n, far.cell);
  // A small filterable copy of the far heights, for the mountains mirrored in the water.
  const half = new Uint16Array(512 * 512);
  for (let j = 0; j < 512; j++) for (let i = 0; i < 512; i++) {
    const k = j * 2 * far.n + i * 2;
    half[j * 512 + i] = THREE.DataUtils.toHalfFloat(Math.max(hFar[k], hFar[k + 1], hFar[k + far.n], hFar[k + far.n + 1]));
  }
  const ridge = new THREE.DataTexture(half, 512, 512, THREE.RedFormat, THREE.HalfFloatType);
  ridge.minFilter = ridge.magFilter = THREE.LinearFilter; ridge.needsUpdate = true;

  // Four photographed surfaces in one array texture: normal xy, luminance, height.
  const size = mobile ? 1024 : 2048;
  const surfaces = new THREE.WebGLArrayRenderTarget(size, size, 4, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: mobile ? 4 : 12,
  });
  const sheets = await Promise.all((["cliff", "slabs", "rock", "snow"] as const).map((name, i) => image(`surface-${name}-${!mobile && i < 2 ? 2048 : 1024}.webp`)));
  const pack = new Pass(`precision highp float; uniform sampler2D sheet; in vec2 uvp; out vec4 o;
    float part(float k){ return textureLod(sheet, vec2(uvp.x, (k + clamp(uvp.y, .0005, .9995)) * .25), 0.).r; }
    void main(){ o = vec4(part(0.), part(1.), part(2.), part(3.)); }`, { sheet: { value: null } });
  for (let i = 0; i < 4; i++) {
    sheets[i].generateMipmaps = false; sheets[i].minFilter = THREE.LinearFilter;
    pack.uniforms.sheet.value = sheets[i]; pack.render(renderer, surfaces, i); sheets[i].dispose();
    await new Promise(r => setTimeout(r));
  }
  pack.dispose(); renderer.setRenderTarget(null);

  const sample = (data: Float32Array, n: number, cell: number, x: number, z: number) => {
    const u = THREE.MathUtils.clamp((x - landCentre.x) / cell + n / 2 - .5, 0, n - 1.001), v = THREE.MathUtils.clamp((z - landCentre.z) / cell + n / 2 - .5, 0, n - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * n + i;
    return (data[k] * (1 - a) + data[k + 1] * a) * (1 - b) + (data[k + n] * (1 - a) + data[k + n + 1] * a) * b;
  };
  const inside = (x: number, z: number) => Math.max(Math.abs(x - landCentre.x), Math.abs(z - landCentre.z)) < near.span / 2 - 8;
  const heightAt = (x: number, z: number) => inside(x, z) ? sample(hNear, near.n, near.cell, x, z) : sample(hFar, far.n, far.cell, x, z);

  // Highest and lowest ground per square, for culling: 200 m cells and their pyramid.
  const tiers: { n: number; cell: number; lo: Float32Array; hi: Float32Array }[] = [];
  {
    const n = 128, lo = new Float32Array(n * n).fill(1e9), hi = new Float32Array(n * n).fill(-1e9);
    for (let j = 0; j < far.n; j++) for (let i = 0; i < far.n; i++) {
      const k = (j >> 3) * n + (i >> 3), v = hFar[j * far.n + i];
      if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v;
    }
    for (let j = 0; j < near.n; j += 2) for (let i = 0; i < near.n; i += 2) {
      const x = (i - near.n / 2) * near.cell, z = (j - near.n / 2) * near.cell;
      const k = Math.floor(z / 200 + n / 2) * n + Math.floor(x / 200 + n / 2), v = hNear[j * near.n + i];
      if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v;
    }
    tiers.push({ n, cell: 200, lo, hi });
    while (tiers[tiers.length - 1].n > 1) {
      const t = tiers[tiers.length - 1], m = t.n >> 1, a = new Float32Array(m * m), b = new Float32Array(m * m);
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
        const k = j * 2 * t.n + i * 2;
        a[j * m + i] = Math.min(t.lo[k], t.lo[k + 1], t.lo[k + t.n], t.lo[k + t.n + 1]);
        b[j * m + i] = Math.max(t.hi[k], t.hi[k + 1], t.hi[k + t.n], t.hi[k + t.n + 1]);
      }
      tiers.push({ n: m, cell: t.cell * 2, lo: a, hi: b });
    }
  }
  const range = [0, 0];
  const bounds = (x: number, z: number, size: number) => {
    let k = 0; while (k < tiers.length - 1 && tiers[k].cell < size) k++;
    const t = tiers[k]; let lo = 1e9, hi = -1e9;
    const f = (v: number, c: number) => THREE.MathUtils.clamp(Math.floor((v - c) / t.cell + t.n / 2), 0, t.n - 1);
    for (let j = f(z, landCentre.z); j <= f(z + size - .1, landCentre.z); j++) for (let i = f(x, landCentre.x); i <= f(x + size - .1, landCentre.x); i++) {
      lo = Math.min(lo, t.lo[j * t.n + i]); hi = Math.max(hi, t.hi[j * t.n + i]);
    }
    range[0] = lo - 12; range[1] = hi + 12;
    return range;
  };
  return {
    heightNear, heightFar, normalNear: normalNear.texture, normalFar: normalFar.texture, lightNear, lightFar, cover, ridge, surfaces: surfaces.texture, lamps, heightAt, bounds,
    dispose() {
      for (const t of [heightNear, heightFar, lightNear, lightFar, cover, ridge]) t.dispose();
      surfaces.dispose(); normalNear.dispose(); normalFar.dispose();
    },
  };
}
export type Land = Awaited<ReturnType<typeof loadLand>>;

/** Both height grids, filtered by hand: 32-bit float textures are not filterable on many phones. */
export const landGlsl = `
uniform highp sampler2D heightNear, heightFar;
float nearWeight(vec2 p){ vec2 q = abs(p - vec2(0., -1280.)); return 1. - smoothstep(2380., 2530., max(q.x, q.y)); }
float tap(highp sampler2D t, vec2 c, int n){
  c = clamp(c, vec2(0.), vec2(float(n) - 1.001)); ivec2 i = ivec2(c); vec2 f = c - vec2(i);
  return mix(mix(texelFetch(t, i, 0).r, texelFetch(t, i + ivec2(1,0), 0).r, f.x), mix(texelFetch(t, i + ivec2(0,1), 0).r, texelFetch(t, i + ivec2(1,1), 0).r, f.x), f.y);
}
float groundAt(vec2 p){
  vec2 q = p - vec2(0., -1280.); float w = nearWeight(p);
  float a = w > 0. ? tap(heightNear, q / 2.5 + 1023.5, 2048) : 0.;
  float b = w < 1. ? tap(heightFar, q / 25. + 511.5, 1024) : 0.;
  return mix(b, a, w);
}`;

/** A quadtree of square patches around the eye (CDLOD): each vertex slides onto the next coarser grid as it nears
 * the end of its range, so the level changes are never seen. One instanced draw. */
export class Patches {
  readonly geometry: THREE.InstancedBufferGeometry;
  private data: Float32Array;
  private attribute: THREE.InstancedBufferAttribute;
  private box = new THREE.Box3();
  count = 0;
  constructor(readonly cells: number, readonly finest: number, readonly levels: number, readonly reach: number,
    private limits: (x: number, z: number, size: number) => ArrayLike<number> | null, private max = 900) {
    const g = this.geometry = new THREE.InstancedBufferGeometry(), n = cells + 1;
    const p = new Float32Array(n * n * 3), index: number[] = [];
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 3) { p[k] = i; p[k + 2] = j; }
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      if ((i + j) & 1) index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); else index.push(a, a + n, a + n + 1, a, a + n + 1, a + 1);
    }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setIndex(index);
    this.data = new Float32Array(max * 4);
    this.attribute = new THREE.InstancedBufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute("patch4", this.attribute);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  }
  select(eye: THREE.Vector3, frustum: THREE.Frustum) {
    this.count = 0;
    const top = this.levels - 1, size = this.cells * this.finest * 2 ** top, x0 = Math.floor(eye.x / size) - 1, z0 = Math.floor(eye.z / size) - 1;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) this.visit((x0 + i) * size, (z0 + j) * size, size, top, eye, frustum);
    this.attribute.clearUpdateRanges();
    this.attribute.addUpdateRange(0, this.count * 4);
    this.attribute.needsUpdate = true;
    this.geometry.instanceCount = this.count;
  }
  private visit(x: number, z: number, size: number, level: number, eye: THREE.Vector3, frustum: THREE.Frustum) {
    const r = this.limits(x, z, size);
    if (!r) return;
    this.box.min.set(x, r[0], z); this.box.max.set(x + size, r[1], z + size);
    if (!frustum.intersectsBox(this.box)) return;
    if (level > 0) {
      // Distance from the eye to the square, with its own height counted for the ground right below.
      const dx = Math.max(x - eye.x, 0, eye.x - x - size), dz = Math.max(z - eye.z, 0, eye.z - z - size), dy = Math.max(0, eye.y - r[1]);
      const range = this.reach * this.cells * this.finest * 2 ** (level - 1);
      if (dx * dx + dz * dz + dy * dy < range * range) {
        const h = size / 2;
        this.visit(x, z, h, level - 1, eye, frustum); this.visit(x + h, z, h, level - 1, eye, frustum);
        this.visit(x, z + h, h, level - 1, eye, frustum); this.visit(x + h, z + h, h, level - 1, eye, frustum);
        return;
      }
    }
    if (this.count >= this.max) return;
    this.data.set([x, z, size / this.cells, this.reach * size], this.count++ * 4);
  }
  dispose() { this.geometry.dispose(); }
}
/** Vertex side of Patches: the world (x, z) of this vertex, already eased onto the coarser grid. */
export const patchGlsl = `
in vec4 patch4;
vec2 patchPoint(float eyeDrop){
  vec2 p = patch4.xy + position.xz * patch4.z;
  float d = length(vec3(p - eye.xz, eyeDrop)) / patch4.w;
  float m = smoothstep(.62, .94, d);
  vec2 odd = mod(position.xz, 2.);
  return p - odd * patch4.z * m;
}`;
