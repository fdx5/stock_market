// Public files from the dedicated market assets tree. This file
// is imported by both Vite and the browser and must not depend on import.meta.env.
const pin = "41cba9d5958c7c8cc3ccbb5f6cd594912594ebb5";
export const dropsRoot = `https://cdn.jsdelivr.net/gh/fdx5/kospimap-assets@${pin}/frontend/public`;
const icons = new Set([
  "/neo/codex-gold-pointer-v3.svg", "/neo/codex-gold-hand-v1.svg",
  "/neo/gold-text-cursor.svg", "/neo/kstock-favicon.svg",
]);
export function dropsAsset(path: string) {
  return path.startsWith("/3d/bubbles/") || path.startsWith("/img/ticker/") ||
    icons.has(path.split("?")[0]) || path === "/img/social/market-bubbles-3703d449fe.png" ||
    path === "/img/social/market-bubbles2-89307149f5.png";
}

// A different edge, with the same repository, immutable commit and path.
// Leave development URLs, object URLs and configured private hosts alone.
export function gitSources(url: string) {
  const primary = "https://cdn.jsdelivr.net/gh/fdx5/kospimap-assets@";
  const pages = "https://fdx5.github.io/kospimap-assets/";
  if (url.startsWith(pages)) return [url, primary + "eb63a8f220c8d4d187eec460f38060c2c87563f0/" + url.slice(pages.length)];
  return url.startsWith(primary)
    ? [url, url.replace("https://cdn.jsdelivr.net/", "https://fastly.jsdelivr.net/")]
    : [url];
}

export async function fetchGitAsset(url: string, init?: RequestInit) {
  const [first, backup] = gitSources(url);
  try {
    const response = await fetch(first, init);
    if (response.ok || !backup || init?.signal?.aborted) return response;
  } catch (err) {
    if (!backup || init?.signal?.aborted) throw err;
  }
  return fetch(backup, init);
}
