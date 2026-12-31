// Static files live only in the public, asset-only repository. Keep the
// application repository private. The Pages object map is generated from
// verified Git blobs; the smaller jsDelivr packages have immutable commits.
import { dropsAsset, dropsRoot, fetchGitAsset, gitSources } from "./gitAssets";
import objects from "./publicAssetRoutes.json";

const pages = "https://fdx5.github.io/kospimap-assets";
const gitRoot = (sha: string) => `https://cdn.jsdelivr.net/gh/fdx5/kospimap-assets@${sha}/frontend/public`;
const waveRoot = gitRoot("61e3dac04f3dd662e0e2c3c5aa8e1d6619052cd6");
const finishRoot = gitRoot("1862a5103b66536e5e84d07829a32f1b1f834cf9");
const reefRoot = gitRoot("5b0ba0f01013937f24b6aa8df5e7ab4f4ccef2dd");
const fjordRoot = gitRoot("8e91646f7c67878ea9edd8e48e15c6615353a3c4");
const railRoot = gitRoot("dbabca1b9688b0188e3f98b91568750a94a26057");
const shopsRoot = gitRoot("3dd97bc0ff8f7c61c6b9aa697dc19849ae57ac9b");
const facadeRoot = gitRoot("d71341e3a4b7311f6168d7b991c372e34d18250e");
const atelierRoot = gitRoot("0d59d6a2a40ef5ec05675ec19e7a9a32492dace7");
const celestialRoot = gitRoot("63df69590ff15c88e4ce456d087348451ad11e80");
const voyageRoot = gitRoot("e7b58f54f17d2d1b8a8e913995069ae8d3ca527a");

const FINISH_FILES = new Set([
  'nocturne', 'nocturne-grain', 'oat-boucle', 'boucle-pile', 'tidal-jacquard',
].map(file => '/3d/wave-zone/finishes/' + file + '.webp'));
const FJORD_FILES = new Set([
  '/3d/wave-zone/fjord.webp',
  '/3d/wave-zone/ocean-256.bin',
  '/3d/wave-zone/ocean-512.bin',
  '/img/social/wave-zone-og-v1.png',
]);
const WAVE_SHARED_FILES = new Set([
  '/3d/exchange-floor/art/starry-night-1k.webp',
  '/3d/exchange-floor/art/water-lilies-1k.webp',
  '/3d/moon.webp',
  '/3d/walk/out/coast_sand_01_arm.webp',
  '/3d/walk/out/coast_sand_01_diff.webp',
  '/3d/walk/out/coast_sand_01_nor.webp',
  '/3d/walk/out/forest_ground_06_diff.webp',
  '/3d/walk/out/forest_ground_06_nor.webp',
  '/3d/walk/out/grass_ground_arm.webp',
  '/3d/walk/out/grass_ground_diff.webp',
  '/3d/walk/out/grass_ground_nor.webp',
  '/3d/walk/out/interlocking_concrete_pavers_arm.webp',
  '/3d/walk/out/interlocking_concrete_pavers_diff.webp',
  '/3d/walk/out/interlocking_concrete_pavers_nor.webp',
  '/3d/walk/out/rocky_terrain_02_arm.webp',
  '/3d/walk/out/rocky_terrain_02_diff.webp',
  '/3d/walk/out/rocky_terrain_02_nor.webp',
  '/3d/walk/tex/brown_leather_arm.webp',
  '/3d/walk/tex/brown_leather_diff.webp',
  '/3d/walk/tex/brown_leather_nor.webp',
  '/3d/walk/tex/rough_linen_arm.webp',
  '/3d/walk/tex/rough_linen_diff.webp',
  '/3d/walk/tex/rough_linen_nor.webp',
  '/3d/walk/tex/smoked_walnut_veneer_arm.webp',
  '/3d/walk/tex/smoked_walnut_veneer_diff.webp',
  '/3d/walk/tex/smoked_walnut_veneer_nor.webp',
  '/3d/walk/tex/smooth_concrete_floor_arm.webp',
  '/3d/walk/tex/smooth_concrete_floor_diff.webp',
  '/3d/walk/tex/smooth_concrete_floor_nor.webp',
  '/3d/walk/tex/velour_velvet_arm.webp',
  '/3d/walk/tex/velour_velvet_diff.webp',
  '/3d/walk/tex/velour_velvet_nor.webp',
]);

const pagesObjects: Record<string, string> = objects;
export function cdn(path: string): string {
  if (import.meta.env.DEV || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/api/")) return path;
  const override = import.meta.env.VITE_STATIC_CDN;
  if (override) return override.replace(/\/$/, "") + path;
  const file = path.split(/[?#]/,1)[0];
  const object = pagesObjects[file];
  if (object) return pages + "/objects/" + object + path.slice(file.length);
  if (dropsAsset(file)) return dropsRoot + path;
  if (file.startsWith("/3d/drone/shops-20260930/")) return shopsRoot + path;
  if (file.startsWith("/3d/exchange-floor/atelier/")) return atelierRoot + path;
  if (file === "/3d/drone/facade-cycles-v1.webp" || file.startsWith("/img/wreckfang/") ||
      /^\/3d\/exchange-floor\/(interior-v[1-5]\.glb|hall-light-v1\.bin|joinery-v1\.glb)$/.test(file) ||
      /^\/img\/social\/(christmas-village|space-og-v1|wreckfang-story(-v2)?)\.jpg$/.test(file)) return facadeRoot + path;
  if (FINISH_FILES.has(file)) return finishRoot + path;
  if (FJORD_FILES.has(file)) return fjordRoot + path;
  if (file.startsWith("/3d/wave-zone/reef-splash-")) return reefRoot + path;
  if (file.startsWith("/3d/wave-zone/rail/") || file === "/img/social/sky-rail-og-v1.jpg" ||
      file === "/img/sky/milkyway-2k.webp" || file === "/img/sky/milkyway-4k.webp") return railRoot + path;
  if (file.startsWith("/3d/wave-zone/") || WAVE_SHARED_FILES.has(file)) return waveRoot + path;
  if (file.startsWith("/3d/celestial/")) return celestialRoot + path;
  if (file.startsWith("/3d/voyage/")) return voyageRoot + path;
  return pages + path;
}

export function fetchStatic(path: string, init?: RequestInit) {
  return fetchGitAsset(cdn(path), init);
}

/** Complete critical surface downloads before returning. A slow CDN must not
 * block the first GPU frame: race its second Git edge after 250 ms.
 * Deadlines cover the body too, and losing requests are cancelled. */
export async function fetchCriticalStatic(path: string, signal?: AbortSignal): Promise<Response> {
  const remote = cdn(path);
  const controllers: AbortController[] = [];
  const cancel = () => controllers.forEach(controller => controller.abort());
  if (signal?.aborted) throw signal.reason;
  signal?.addEventListener("abort", cancel, { once: true });
  const download = async (url: string, delay = 0) => {
    const controller = new AbortController();
    controllers.push(controller);
    if (delay) await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, delay);
      controller.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(controller.signal.reason);
      }, { once: true });
    });
    const deadline = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw Error(`Surface asset ${response.status}: ${path}`);
      const body = await response.blob();
      return new Response(body, { status: response.status, headers: response.headers });
    } finally { clearTimeout(deadline); }
  };
  try {
    const requests = gitSources(remote).map((url, i) => download(url, i * 250));
    return await new Promise<Response>((resolve, reject) => {
      let failed = 0;
      for (const request of requests) request.then(resolve, error => {
        if (++failed === requests.length) reject(error);
      });
    });
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
  }
}
