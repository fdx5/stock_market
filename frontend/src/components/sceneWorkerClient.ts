import { releaseSpareWorkers } from "./sceneWorkerPool";
import type { SceneOps } from "./sceneWorker";
import { onSceneMemoryRelease } from "./sceneMemory";

/* The scene workers (sceneWorker.ts), for the session. null where a module worker can't run, or
 * once it has failed: the caller then does the work on the page, in slices. Two of them: painting
 * the ground (one synchronous job, 0.7-1.2 s) has its own, so the jobs the first frame also waits
 * on (terrain, neighbours, water, roads) are not queued behind it. */
type Lane = { worker: Worker | null | undefined; mine: Set<number>; sent: WeakSet<object> };
const lane = (): Lane => ({ worker: undefined, mine: new Set(), sent: new WeakSet() });
// (and the water its own: the drone's streamed tiles ask for a river surface each, ~0.1 s apiece,
// one after another — behind the view's roads and cuts on the main lane they waited 0.3 s more)
// (and the roads' own cuts theirs: queued behind the sidewalks' paving cut — 4.7 s near the
// buildings — the view's asphalt waited ~6 s for it)
// Streamed footprint cuts must not queue ahead of the departure area's asphalt.
// One lazy worker and the tile loader's bounded concurrency bound this queue.
// (and the drone's streamed tiles their street fits two of their own: one tile's fit is ~1-2 s of
// worker time; six tiles load at once)
const lanes: Record<"paint" | "main" | "water" | "cut" | "streets" | "tiles0" | "tiles1", Lane> = { paint: lane(), main: lane(), water: lane(), cut: lane(),streets:lane(),tiles0:lane(),tiles1:lane() };
/* The surface cut's rings (every footprint and road round a complex: thousands of rings, ~0.2 s
 * to copy) are the same for each mesh cut: sent to a worker once, named by their id after. */
const sharedIds = new WeakMap<object, number>();
let nextShared = 0;
let nextId = 0;
const waiting = new Map<number, (r: { result?: unknown; error?: string }) => void>();
onSceneMemoryRelease(() => {
  releaseSpareWorkers();
  for (const lane of Object.values(lanes)) { lane.worker?.terminate(); lane.worker = undefined; lane.mine.clear(); }
  waiting.forEach(done => done({ error: "view released" })); waiting.clear();
});

function get(lane: Lane): Worker | null {
  if (lane.worker !== undefined) return lane.worker;
  lane.worker = null;
  try {
    const w = new Worker(new URL("./sceneWorker.ts", import.meta.url), { type: "module" });
    const mine = lane.mine;
    lane.sent = new WeakSet();
    w.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => { mine.delete(e.data.id); waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
    w.onerror = () => {
      if (lane.worker === w) lane.worker = null;
      w.terminate();
      mine.forEach(id => { waiting.get(id)?.({ error: "worker failed" }); waiting.delete(id); }); mine.clear();
    };
    lane.worker = w;
  } catch { lane.worker = null; }
  return lane.worker;
}

/** The op's result from the worker; rejects when the worker fails (the caller falls back). */
export function sceneWork<K extends keyof SceneOps>(op: K, args: SceneOps[K]["args"], transfer: Transferable[] = []): Promise<SceneOps[K]["result"]> | null {
  const lane = op === "tileStreets" ? (lanes.tiles1.mine.size < lanes.tiles0.mine.size ? lanes.tiles1 : lanes.tiles0) : op === "ground" ? lanes.paint : op === "water" || op === "riverLower" ? lanes.water : op==='surfaceBox'?lanes.cut : op === "surfaceCut" && (args as SceneOps["surfaceCut"]["args"]).zUp ? lanes.streets : op === "surfaceCut" && (args as SceneOps["surfaceCut"]["args"]).roads ? lanes.cut : lanes.main, w = get(lane);
  if (!w) return null;
  if (op === "surfaceCut") {
    const a = args as SceneOps["surfaceCut"]["args"], rings = a.rings!;
    let ringsId = sharedIds.get(rings);
    if (ringsId === undefined) sharedIds.set(rings, ringsId = ++nextShared);
    const first = !lane.sent.has(rings);
    lane.sent.add(rings);
    args = { ...a, rings: first ? rings : null, ringsId } as SceneOps[K]["args"];
  }
  const id = ++nextId;
  lane.mine.add(id);
  return new Promise((resolve, reject) => {
    waiting.set(id, r => r.error ? reject(new Error(r.error)) : resolve(r.result as SceneOps[K]["result"]));
    w.postMessage({ id, op, args }, transfer);
  });
}
