import { NoColorSpace, RepeatWrapping, type Texture, type WebGLRenderer } from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { cdn } from "../../staticCdn";
import { fetchGitAsset } from "../../gitAssets";

// One shared, linear texture across the whole scene. Keep the analytic
// glass active while Basis transcodes the mip chain in its worker.
export class OpticalSurface {
  readonly sampler = { value: null as Texture | null };
  readonly amount = { value: 0 };
  private controller = new AbortController();
  private started = 0;
  private canvas: HTMLCanvasElement;

  constructor(renderer: WebGLRenderer) {
    this.canvas = renderer.domElement;
    void this.load(renderer);
  }

  private async load(renderer: WebGLRenderer) {
    const loader = new KTX2Loader().setWorkerLimit(1).detectSupport(renderer);
    const { signal } = this.controller;
    const compressed = [
      "WEBGL_compressed_texture_astc",
      "WEBGL_compressed_texture_s3tc",
      "WEBGL_compressed_texture_etc",
      "EXT_texture_compression_bptc",
    ].some((extension) => renderer.extensions.has(extension));
    const sizes = renderer.capabilities.maxTextureSize >= 8192 && compressed ? [8192, 2048] : [2048];
    try {
      for (const size of sizes) {
        if (signal.aborted) return;
        try {
          const res = await fetchGitAsset(cdn(`/3d/bubbles/gel-${size}-v1.ktx2`), { signal });
          if (!res.ok) continue;
          const bytes = await res.arrayBuffer();
          if (signal.aborted) return;
          const tex = await new Promise<Texture>((resolve, reject) => loader.parse(bytes, resolve, reject));
          if (signal.aborted) {
            tex.dispose();
            return;
          }
          const image = tex.image as { width: number; height: number };
          if (image.width !== size || image.height !== size) {
            tex.dispose();
            continue;
          }
          tex.colorSpace = NoColorSpace;
          tex.wrapS = tex.wrapT = RepeatWrapping;
          tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
          tex.needsUpdate = true;
          this.sampler.value = tex;
          this.canvas.dataset.materialSize = String(size);
          this.started = performance.now();
          return;
        } catch {
          if (signal.aborted) return;
        }
      }
      this.canvas.dataset.materialSize = "analytic";
    } finally {
      loader.dispose();
    }
  }
  update(now: number) {
    if (this.started) this.amount.value = Math.min(1, Math.max(0, (now - this.started) / 850));
  }
  dispose() {
    this.controller.abort();
    this.sampler.value?.dispose();
    this.sampler.value = null;
    delete this.canvas.dataset.materialSize;
  }
}
