// Keep the two independent jsDelivr packages below the per-revision size limit.
const original = "a5a4b3a37cda0fc8a335bb2710122d92ba9d134b";
const voyage = "b7713921b8cc4af87a8b8c24962a08cc974683fa";
export function remote(path: string) {
  if (import.meta.env.DEV) return path;
  const pin = path.startsWith("/3d/voyage/") ? voyage : original;
  const root =
    import.meta.env.VITE_STATIC_CDN || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${pin}/frontend/public`;
  return root.replace(/\/$/, "") + path;
}
export async function asset(name: string, signal: AbortSignal) {
  const path =
    (["polar.webp", "ocean.webp", "dawn.webp", "terrace-diff.jpg", "terrace-nor_gl.jpg"].includes(name)
      ? "/3d/voyage/"
      : "/3d/celestial/") + name;
  const url = remote(path);
  if (url !== path) {
    try {
      const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]) });
      if (res.ok) return new Response(await res.blob());
    } catch {
      /* local copy */
    }
  }
  const res = await fetch(path, { signal });
  if (!res.ok) throw new Error("Missing celestial asset " + name);
  return res;
}
