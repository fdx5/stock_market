import {
  CompressedTexture, NoColorSpace, RepeatWrapping, Vector2,
  RGBA_ASTC_4x4_Format, RGBA_BPTC_Format, RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT5_Format,
  RGB_ETC2_Format, RGBA_ETC2_EAC_Format, type Texture, type WebGLRenderer,
} from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { cdn } from "../../staticCdn";
import { fetchGitAsset } from "../../gitAssets";

const blockFormats = new Set<number>([
  RGBA_ASTC_4x4_Format, RGBA_BPTC_Format, RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT5_Format,
  RGB_ETC2_Format, RGBA_ETC2_EAC_Format,
]);

// Transcoded 8K gel can occupy 85 MiB including mipmaps. Allocate once,
// then copy complete 4x4 block rows without making a second CPU copy.
// The sampler stays on the analytic material until every level is ready.
function* uploadGel(renderer: WebGLRenderer, tex: CompressedTexture) {
  tex.source.dataReady = false;
  try {
    renderer.initTexture(tex);
  } finally {
    tex.source.dataReady = true;
  }
  yield;
  const stripe = new CompressedTexture([], 1, 1, tex.format);
  const offset = new Vector2();
  const budget = 1024 * 1024;
  let available = budget;
  for (const [level, mip] of tex.mipmaps.entries()) {
    const { width, height, data } = mip;
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const rows = Math.ceil(height / 4);
    const pitch = bytes.length / rows;
    for (let row = 0; row < rows;) {
      if (available < pitch) {
        yield;
        available = budget;
      }
      const count = Math.min(rows - row, Math.floor(available / pitch));
      stripe.mipmaps[level] = {
        width, height: Math.min(count * 4, height - row * 4),
        data: bytes.subarray(row * pitch, (row + count) * pitch),
      };
      renderer.copyTextureToTexture(stripe, tex, null, offset.set(0, row * 4), 0, level);
      available -= count * pitch;
      row += count;
    }
  }
}

// One shared, linear texture across the whole scene. Keep the analytic
// glass active while Basis transcodes the mip chain in its worker.
export class OpticalSurface {
  readonly sampler = { value: null as Texture | null };
  readonly amount = { value: 0 };
  private controller = new AbortController();
  private started = 0;
  private pending?: { texture: CompressedTexture; upload: Generator<void> };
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
          if (size === 8192 && tex instanceof CompressedTexture && blockFormats.has(tex.format)) {
            this.pending = { texture: tex, upload: uploadGel(renderer, tex) };
          } else {
            this.activate(tex);
          }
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
  private activate(texture: Texture) {
    this.sampler.value = texture;
    this.canvas.dataset.materialSize = String((texture.image as {width: number}).width);
    this.started = performance.now();
  }
  update(now: number) {
    if (this.pending) {
      const { upload, texture } = this.pending;
      try {
        if (!upload.next().done) return;
      } catch {
        // Restore Three's standard full upload on an unsupported copy path.
        texture.needsUpdate = true;
      }
      this.pending = undefined;
      this.activate(texture);
    }
    if (this.started) this.amount.value = Math.min(1, Math.max(0, (now - this.started) / 850));
  }
  dispose() {
    this.controller.abort();
    this.pending?.texture.dispose();
    this.pending = undefined;
    this.sampler.value?.dispose();
    this.sampler.value = null;
    delete this.canvas.dataset.materialSize;
  }
}
