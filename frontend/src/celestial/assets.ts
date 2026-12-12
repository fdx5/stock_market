// Isolate this package from the repository-wide jsDelivr size limit.
const pin = "92b7a0a2cfffc3d44b376741c24bf33771e5531e";
export async function asset(name: string, signal: AbortSignal) {
  const path = "/3d/celestial/" + name;
  if (!import.meta.env.DEV) {
    const root =
      import.meta.env.VITE_STATIC_CDN || `https://cdn.jsdelivr.net/gh/fdx5/stock_market@${pin}/frontend/public`;
    try {
      const res = await fetch(root.replace(/\/$/, "") + path, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
      });
      if (res.ok) return new Response(await res.blob());
    } catch {
      /* use the bundled original if CDN delivery fails */
    }
  }
  const res = await fetch(path, { signal });
  if (!res.ok) throw new Error("Missing celestial asset " + name);
  return res;
}
