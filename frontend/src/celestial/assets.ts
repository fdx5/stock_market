import { cdn, fetchCriticalStatic } from "../staticCdn";
export const remote = cdn;
export async function asset(name: string, signal: AbortSignal) {
  const path =
    (["polar.webp", "ocean.webp", "dawn.webp", "terrace-diff.jpg", "terrace-nor_gl.jpg"].includes(name)
      ? "/3d/voyage/"
      : "/3d/celestial/") + name;
  signal.throwIfAborted();
  const response = await fetchCriticalStatic(path, signal);
  signal.throwIfAborted();
  return response;
}
