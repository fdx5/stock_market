/* Anonymous usage records for /my-heatmap (see backend services/my_heatmap_store.py).
 *
 * Two random ids only: the tab session (session.ts) and a per-device "owner" id kept
 * next to the heatmap library. No account, name, contact detail or IP is sent. The
 * heatmaps stay in localStorage; the server keeps a copy of what was saved so the
 * site owner can see which indices and stocks people build maps from. */
import { getSessionId } from "../session";
import { previousInternalPath } from "../router";
import { sessionAttribution } from "../useActivityTracking";
import { deviceInfo } from "../deviceInfo";
import type { HeatmapLibrary } from "./store";

const OWNER_KEY = "kstock.myHeatmaps.owner";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYNC_DELAY_MS = 4000;

function ownerId(): string | null {
  try {
    const stored = localStorage.getItem(OWNER_KEY);
    if (stored && UUID.test(stored)) return stored;
    const id = crypto.randomUUID();
    localStorage.setItem(OWNER_KEY, id);
    return id;
  } catch { return null; }
}

const automated = () => navigator.webdriver === true;

function post(path: string, body: unknown): Promise<Response | null> {
  return fetch(`/api/my-heatmap/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true,
  }).catch(() => null);
}

function navigationType(): string | null {
  const entry = performance.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
  return entry?.type && ["navigate", "reload", "back_forward", "prerender"].includes(entry.type) ? entry.type : null;
}

let visitSent = "";

/** One record per page entry (not per re-render): how the visitor arrived, with the evidence. */
export function reportVisit(heatmapsHeld: number): void {
  const session = getSessionId();
  const from = previousInternalPath();
  const key = `${session}:${from ?? ""}:${history.state?.kstockEntry ?? ""}`;
  if (visitSent === key) return;
  visitSent = key;
  const { referrer, source_channel, source_name, utm_source, utm_medium, utm_campaign, landing_path } = sessionAttribution();
  void post("visit", {
    session_id: session, owner_id: ownerId(), automated: automated(),
    referrer: from ? null : (document.referrer || null)?.slice(0, 500) ?? null,
    from_path: from && from !== "/my-heatmap" ? from.slice(0, 200) : null,
    // The navigation type describes the document load, so it only applies when no in-app move led here.
    navigation: from ? null : navigationType(),
    attribution: { referrer: referrer?.slice(0, 500) || null, source_channel, source_name: source_name?.slice(0, 100),
                   utm_source, utm_medium, utm_campaign, landing_path: landing_path || null },
    device_info: deviceInfo(), heatmaps_held: Math.min(heatmapsHeld, 999),
  });
}

let timer: number | null = null;
let pending: HeatmapLibrary | null = null;
let lastSent = "";

function payload(library: HeatmapLibrary) {
  return library.heatmaps.map(h => ({ id: h.id, name: h.name, index: h.index, codes: h.stocks.map(s => s.code) }));
}

async function flush(): Promise<void> {
  timer = null;
  const library = pending;
  const owner = ownerId();
  if (!library || !owner) return;
  const heatmaps = payload(library);
  const text = JSON.stringify(heatmaps);
  if (text === lastSent) return;
  const response = await post("sync", { session_id: getSessionId(), owner_id: owner, automated: automated(), heatmaps });
  const result = response && response.ok ? await response.json().catch(() => null) as { ok?: boolean } | null : null;
  if (result?.ok) lastSent = text;
  else if (result) scheduleSync(library);  // throttled: try again shortly with the newest state
}

/** Debounced copy of the saved library; only changed heatmaps become new rows server-side. */
export function scheduleSync(library: HeatmapLibrary): void {
  pending = library;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), SYNC_DELAY_MS);
}

/** Send a queued change now (the tab is being hidden or closed). */
export function flushSync(): void {
  if (timer === null) return;
  window.clearTimeout(timer);
  void flush();
}
