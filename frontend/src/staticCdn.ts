/** The large static files (the 3D view's trees, cars, plants and textures; the planets, sky
 * panoramas and product photos) served by jsDelivr from this repository on GitHub, not by
 * our own server: their bytes were most of the site's bandwidth bill. Pinned to a commit
 * (cached for good there); a file not in it, or the CDN unreachable, comes from our server.
 *
 * When a file under frontend/public/3d or /img changes (or one is added), push it and move
 * STATIC_PIN to that commit — until then the CDN keeps serving the pinned version. */
export const STATIC_PIN = "6e5c5eba83ed60fef2ede76b65bf1a301f43a093";
export const SHOP_PIN = "ce35054aa1e6229418d5ae3ab2add5212a21283d";
export const FACADE_PIN = "30d306e017b51c091464ca9ae0e5a9097c673182";
export const SCENE_STATIC_PIN = "480e72b856f5f2f7597fcea1d0b4afde9e6d3af1";
const SCENE_FILES = new Set(['/3d/trees-compact.bin','/3d/trees-compact.json','/3d/dense-twigs.webp','/3d/dense-twigs.bc7.gz','/3d/dense-twigs.etc2.gz']);
/** Wave Zone's files alone, on the branch asset/wave-zone-20261202. jsDelivr refuses (403, at random)
 * files it has not cached yet from a commit over 50 MB, and the whole repository is; that small commit is not.
 * A new or changed Wave Zone file goes on a new asset commit, and this pin moves to it. */
export const WAVE_STATIC_PIN = "a3e87bcb79fa1660bed2ab1be248b53d3efbbf90";
/** The reef slam videos live on their own asset branch (asset/reef-splash-20261204):
 * together with the rest of the Wave Zone they would pass jsDelivr's 50 MB package limit. */
export const REEF_STATIC_PIN = "cf37d867d8dbe525e5733dfba9f9f9c16157cefc";
// asset/wave-fjord-20261212 is separate to keep both packages under 50 MB.
export const FJORD_STATIC_PIN = "6b22ff287d9515013f0303dfe9a7c4f551be4491";
/** The Sky Rail's terrain, sky and surfaces (~21 MB) on their own asset branch
 * (asset/rail-lumen-20261215) to stay well under jsDelivr's 50 MB package limit. */
export const RAIL_STATIC_PIN = "30450a1ca011a0d6473f06de2cd768883249da39";
export const EXCHANGE_ATELIER_PIN = "caf8192d9f848deeee66e0cd28e2e194e5b3ae4f";
export const FINISH_STATIC_PIN = "24e8794da445895591f57f955e662fcb176ae698";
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
// jsDelivr enforces a 20 MB per-file cap; keep only files exceeding 20 MB on origin.
const OVER_CDN_LIMIT = new Set([
  '/3d/walk/cars/cars.bin',
  '/3d/exchange-floor/trading-hall-v5.glb',
  '/3d/exchange-floor/trading-hall-v5-ktx2.glb',
  '/3d/exchange-floor/trading-hall-v6.glb',
  '/3d/exchange-floor/trading-hall-v6-ktx2.glb',
  '/3d/exchange-floor/trading-hall-v7.glb',
]);
const ROOT = (import.meta.env.VITE_STATIC_CDN as string | undefined || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${STATIC_PIN}/frontend/public`).replace(/\/$/, "");
const SCENE_ROOT = (import.meta.env.VITE_STATIC_CDN as string | undefined || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${SCENE_STATIC_PIN}/frontend/public`).replace(/\/$/, "");

const WAVE_ROOT = (import.meta.env.VITE_STATIC_CDN as string | undefined || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${WAVE_STATIC_PIN}/frontend/public`).replace(/\/$/, "");
const FINISH_ROOT = (import.meta.env.VITE_STATIC_CDN as string | undefined || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${FINISH_STATIC_PIN}/frontend/public`).replace(/\/$/, "");
const FJORD_ROOT = (import.meta.env.VITE_STATIC_CDN as string | undefined || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${FJORD_STATIC_PIN}/frontend/public`).replace(/\/$/, "");
const REEF_ROOT = (import.meta.env.VITE_STATIC_CDN as string | undefined || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${REEF_STATIC_PIN}/frontend/public`).replace(/\/$/, "");

/** The URL a site path ("/3d/trees.bin") is fetched from: the CDN in production. */
export function cdn(path: string): string {
  if (path.startsWith("/3d/exchange-floor/atelier/")) {
    return `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${EXCHANGE_ATELIER_PIN}/frontend/public` + path;
  }
  // The national grid is published only on the small Git asset branch.
  if (path.startsWith('/3d/drone/shops-20260930/'))
    return 'https://cdn.jsdelivr.net/gh/fdx5/stock_market@' + SHOP_PIN + '/frontend/public' + path;
  if (import.meta.env.DEV || !path.startsWith("/")) return path;
  if (path === '/3d/drone/facade-cycles-v1.webp' && !import.meta.env.VITE_STATIC_CDN)
    return 'https://cdn.jsdelivr.net/gh/fdx5/stock_market@' + FACADE_PIN + '/frontend/public' + path;
  if (FINISH_FILES.has(path)) return FINISH_ROOT + path;
  if (FJORD_FILES.has(path)) return FJORD_ROOT + path;
  if (OVER_CDN_LIMIT.has(path)) return path;
  if (path.startsWith("/3d/wave-zone/reef-splash-")) return REEF_ROOT + path;
  if (path.startsWith("/3d/wave-zone/rail/") || path === "/img/sky/milkyway-2k.webp" || path === "/img/sky/milkyway-4k.webp") {
    return import.meta.env.VITE_STATIC_CDN ? ROOT + path : `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${RAIL_STATIC_PIN}/frontend/public` + path;
  }
  if (path.startsWith("/3d/wave-zone/") || WAVE_SHARED_FILES.has(path)) return WAVE_ROOT + path;
  return (SCENE_FILES.has(path) ? SCENE_ROOT : ROOT) + path;
}

/** fetch() of a site path from the CDN, from our server when that fails. */
export async function fetchStatic(path: string, init?: RequestInit): Promise<Response> {
  const url = cdn(path);
  if (url !== path) {
    try { const r = await fetch(url, init); if (r.ok) return r; } catch { /* (the server's copy below) */ }
  }
  return fetch(path, init);
}

/** Complete critical surface downloads before returning. A slow CDN must not
 * block the first GPU frame: race its identical origin copy after 250 ms.
 * Deadlines cover the body too, and losing requests are cancelled. */
export async function fetchCriticalStatic(path: string): Promise<Response> {
  const remote = cdn(path);
  const controllers: AbortController[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  const download = async (url: string, delay = 0) => {
    if (delay) await new Promise<void>(resolve => timers.push(setTimeout(resolve, delay)));
    const controller = new AbortController();
    controllers.push(controller);
    const deadline = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw Error(`Surface asset ${response.status}: ${path}`);
      const body = await response.blob();
      return new Response(body, { status: response.status, headers: response.headers });
    } finally { clearTimeout(deadline); }
  };
  try {
    const requests = remote === path ? [download(path)] : [download(remote), download(path, 250)];
    return await new Promise<Response>((resolve, reject) => {
      let failed = 0;
      for (const request of requests) request.then(resolve, error => {
        if (++failed === requests.length) reject(error);
      });
    });
  } finally {
    timers.forEach(clearTimeout);
    controllers.forEach(controller => controller.abort());
  }
}
