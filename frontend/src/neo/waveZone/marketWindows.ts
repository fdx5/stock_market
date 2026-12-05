import * as THREE from "three";
import { windowFace } from "./roomDimensions";
import { api, type MarketMapItem, type MarketMapResponse } from "../../api/client";
import { startVisibilityAwareInterval } from "../../pollVisibility";
import { squarify } from "../../treemap";
import { hasReturn, quotePct } from "../marketQuote";
import type { BoardMarket } from "../pulseBoardData";

const WIDTH = 2048;
const HEIGHT = 1080;
const FONT = '"Malgun Gothic", "Noto Sans KR", sans-serif';
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

export type MarketSelection = {
  market: BoardMarket;
  /** The LED's market name (S&P 500, NASDAQ, DOW 30 share the US board behaviour). */
  label: WaveMarket;
  item: MarketMapItem;
  stocks: MarketMapItem[];
};

const BOARD_MARKET: Record<WaveMarket, BoardMarket> = {
  KOSPI: "kospi",
  KOSDAQ: "kosdaq",
  "S&P 500": "nasdaq100",
  NASDAQ: "nasdaq100",
  "DOW 30": "nasdaq100",
};
const US_MARKETS = new Set<WaveMarket>(["S&P 500", "NASDAQ", "DOW 30"]);
/** What a tile's area means on each US board. */
const BASIS: Partial<Record<WaveMarket, string>> = { "S&P 500": "지수 비중", NASDAQ: "시가총액 비중", "DOW 30": "가격 비중" };
export type WaveIndexQuote = { label: string; value?: number | null; change?: number | null };

type PanelSpec = {
  name: WaveMarket;
  limit: number;
  fetch: (signal: AbortSignal) => Promise<MarketMapResponse>;
};
export const marketNames = ["KOSPI", "KOSDAQ", "S&P 500", "NASDAQ", "DOW 30"] as const;
export type WaveMarket = typeof marketNames[number];
const markets: PanelSpec[] = [
  { name: "KOSPI", limit: 100, fetch: signal => api.marketMap(100, false, signal) },
  { name: "KOSDAQ", limit: 100, fetch: signal => api.kosdaqMap(100, false, signal) },
  { name: "S&P 500", limit: 100, fetch: signal => usMap("/api/market/sp500-map?limit=503&fresh=false", signal) },
  // The NASDAQ Composite's 100 largest listings; the full 500 live on /nasdaq-map.
  { name: "NASDAQ", limit: 100, fetch: signal => usMap("/api/market/nasdaq-map?limit=100&fresh=false", signal) },
  { name: "DOW 30", limit: 30, fetch: signal => usMap("/api/market/dow-map?limit=30&fresh=false", signal) },
];

async function usMap(url: string, signal: AbortSignal): Promise<MarketMapResponse> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("US map unavailable");
  return response.json();
}

function constituents(spec: PanelSpec, data: MarketMapResponse) {
  const unique = new Map<string, MarketMapItem>();
  for (const item of data.items) {
    if (!item.code || !Number.isFinite(item.marcap) || item.marcap <= 0) continue;
    // The S&P map appends comparison tiles (SK hynix, recent listings) after its
    // constituents; they are not members. On the NASDAQ board SKHY is a real listing.
    if (spec.name === "S&P 500" && (item.code === "SKHY" || "listed_on" in item)) continue;
    unique.set(item.code, item);
  }
  return Array.from(unique.values()).sort((a, b) => b.marcap - a.marcap).slice(0, spec.limit);
}

/** US boards and benchmarks follow the American colours: green rise, red fall. */
const isUsBoard = (name: string) => !/^KOS(PI|DAQ)/i.test(name);

function drawPanel(ctx: CanvasRenderingContext2D, spec: PanelSpec, rows: MarketMapItem[], stamp: string, status: string, indices: WaveIndexQuote[] = []) {
  const us = isUsBoard(spec.name);
  ctx.clearRect(0, 0, WIDTH, HEIGHT);

  // Subtle architectural micro-LED dot-matrix perimeter fading softly into clear panoramic glass
  for (let row = 0; row < 3; row++) {
    const a = 0.22 - row * 0.065;
    ctx.fillStyle = `rgba(186,232,255,${a.toFixed(3)})`;
    const yTop = 6 + row * 8;
    const yBot = HEIGHT - 8 - row * 8;
    for (let x = 18; x < WIDTH - 18; x += 14) {
      ctx.fillRect(x, yTop, 2, 2);
      ctx.fillRect(x, yBot, 2, 2);
    }
  }

  // Ultra-subtle ambient glass backing veil only behind header & map so whitewater never muddies text
  const frameGrad = ctx.createLinearGradient(0, 24, 0, HEIGHT - 20);
  frameGrad.addColorStop(0, "rgba(6,16,30,0.16)");
  frameGrad.addColorStop(0.5, "rgba(6,16,30,0.06)");
  frameGrad.addColorStop(1, "rgba(6,16,30,0.14)");
  ctx.fillStyle = frameGrad;
  ctx.fillRect(14, 24, WIDTH - 28, HEIGHT - 48);

  const ink = (text: string, x: number, y: number, px: number, color: string, weight = 500) => {
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.shadowColor = "rgba(3,10,22,0.78)";
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  };

  ctx.textAlign = "left";
  ink(`${spec.name} MAP`, 22, 68, 52, "rgba(236,251,255,0.94)", 600);
  ctx.textAlign = "center";
  ink("WAVE ZONE", WIDTH / 2, 64, 30, "rgba(210,240,252,0.74)", 500);
  const basis = BASIS[spec.name] ?? "시가총액";
  ctx.textAlign = "right";
  ink(`${basis} 상위  ·  ${rows.length} / ${spec.limit} 종목`, WIDTH - 22, 60, 22, "rgba(202,236,246,0.86)", 500);

  // Luminous hairline glass divider
  const lineGrad = ctx.createLinearGradient(18, 0, WIDTH - 18, 0);
  lineGrad.addColorStop(0, "rgba(170,235,250,0.18)");
  lineGrad.addColorStop(0.15, "rgba(186,244,255,0.62)");
  lineGrad.addColorStop(0.85, "rgba(186,244,255,0.62)");
  lineGrad.addColorStop(1, "rgba(170,235,250,0.18)");
  ctx.fillStyle = lineGrad;
  ctx.fillRect(18, 86, WIDTH - 36, 1.5);

  const byCode = new Map(rows.map(item => [item.code, item]));
  const rects = squarify(rows.map(item => ({ id: item.code, value: item.marcap })), 18, 102, WIDTH - 36, HEIGHT - 172);
  for (const rect of rects) {
    const item = byCode.get(rect.id)!;
    const known = hasReturn(item);
    const pct = item.change_pct;
    const strength = Math.min(1, Math.sqrt(Math.abs(pct) / 4.2));
    // Harmonized architectural nocturnal glass-LED palette (refined rose-crimson up, oceanic sapphire down)
    const tone = !known || pct === 0
      ? "104,142,162"
      : us ? (pct > 0 ? "40,196,110" : "236,72,88")
      : pct > 0
        ? "236,84,104"
        : "52,154,238";
    const borderTone = !known || pct === 0
      ? "154,196,216"
      : us ? (pct > 0 ? "120,240,170" : "255,134,146")
      : pct > 0
        ? "255,134,150"
        : "106,196,255";
    const topAlpha = known ? .11 + .23 * strength : .10;
    const botAlpha = known ? .05 + .13 * strength : .05;

    const x = Math.round(rect.x) + 2, y = Math.round(rect.y) + 2;
    const w = Math.max(0, Math.round(rect.x + rect.w) - x - 2), h = Math.max(0, Math.round(rect.y + rect.h) - y - 2);
    if (w < 2 || h < 2) continue;

    // Airy vertical glass-LED gradient: softly luminous at top edge, crystal-clear toward bottom so waves shine through
    const tileGrad = ctx.createLinearGradient(x, y, x, y + h);
    tileGrad.addColorStop(0, `rgba(${tone},${topAlpha.toFixed(3)})`);
    tileGrad.addColorStop(1, `rgba(${tone},${botAlpha.toFixed(3)})`);
    ctx.fillStyle = tileGrad;
    ctx.fillRect(x, y, w, h);

    // Subtle micro-LED inner glass rim + delicate top specular edge
    ctx.strokeStyle = `rgba(${borderTone},${(known ? .34 + .36 * strength : .26).toFixed(3)})`;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(x + .5, y + .5, Math.max(0, w - 1), Math.max(0, h - 1));
    ctx.fillStyle = `rgba(235,250,255,${(known ? .16 + .20 * strength : .12).toFixed(3)})`;
    ctx.fillRect(x + 1, y, Math.max(0, w - 2), 1.5);

    if (w < 26 || h < 16) continue;
    ctx.textAlign = "center";
    let label = US_MARKETS.has(spec.name) ? item.code : item.name || item.code;
    const font = Math.min(34, Math.max(10, Math.floor(Math.min(h * 0.28, w * 0.21))));
    ctx.font = `600 ${font}px ${FONT}`;
    const available = w - 8;
    if (ctx.measureText(label).width > available) {
      let end = label.length - 1;
      while (end > 1 && ctx.measureText(label.slice(0, end) + "…").width > available) end--;
      label = label.slice(0, end) + "…";
    }
    const center = x + w / 2;
    const twoLines = h > 2.55 * font;
    const baseline = y + h / 2 + (twoLines ? -0.10 : 0.34) * font;
    if (ctx.measureText(label).width <= available) ink(label, center, baseline, font, "rgba(246,253,255,0.95)", 600);
    if (twoLines) {
      const change = known ? quotePct(pct) : "—";
      const size = Math.max(10, Math.floor(font * 0.74));
      ctx.font = `500 ${size}px ${FONT}`;
      const pctColor = !known || pct === 0
        ? "rgba(216,236,244,0.82)"
        : pct > 0
          ? "rgba(255,198,206,0.94)"
          : "rgba(182,226,255,0.94)";
      if (ctx.measureText(change).width <= available) ink(change, center, baseline + font * 0.96, size, pctColor, 500);
    }
  }

  // Subtle horizontal transparent-OLED micro-mesh scanline pass across the map region
  ctx.fillStyle = "rgba(180,232,255,0.032)";
  for (let sy = 104; sy < HEIGHT - 70; sy += 6) {
    ctx.fillRect(18, sy, WIDTH - 36, 1);
  }

  if (!rows.length) {
    ctx.textAlign = "center";
    ink(status, WIDTH / 2, HEIGHT / 2, 28, "rgba(206,242,246,0.84)");
  }

  ctx.textAlign = "left";
  ctx.fillStyle = us ? "rgba(60,214,124,0.82)" : "rgba(245,104,122,0.82)"; ctx.fillRect(22, HEIGHT - 39, 10, 10);
  ink("상승", 38, HEIGHT - 27, 20, us ? "rgba(178,250,206,0.90)" : "rgba(255,184,196,0.90)");
  ctx.fillStyle = us ? "rgba(245,90,106,0.82)" : "rgba(72,172,250,0.82)"; ctx.fillRect(94, HEIGHT - 39, 10, 10);
  ink("하락", 110, HEIGHT - 27, 20, us ? "rgba(255,184,192,0.90)" : "rgba(168,218,255,0.90)");
  ctx.fillStyle = "rgba(128,162,180,0.72)"; ctx.fillRect(166, HEIGHT - 39, 10, 10);
  ink("보합·미확인", 182, HEIGHT - 27, 20, "rgba(198,220,228,0.82)");
  ctx.textAlign = "right";
  ink([stamp, rows.length ? status : ""].filter(Boolean).join("   ·   "), WIDTH - 22, HEIGHT - 27, 19, "rgba(202,232,236,0.82)");

  // Benchmark strip along the bottom rail: Dow, S&P 500, NASDAQ, KOSPI, KOSDAQ.
  const shown = indices.filter(q => q.value != null && Number.isFinite(q.value) && (q.value as number) > 0);
  if (shown.length) {
    const left = 330, right = WIDTH - 470, slot = (right - left) / shown.length;
    shown.forEach((q, i) => {
      const cx = left + slot * i + slot / 2, change = q.change;
      const up = change != null && change > 0, down = change != null && change < 0;
      const value = (q.value as number).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const pct = change == null || !Number.isFinite(change) ? "—" : quotePct(change);
      ctx.font = `600 19px ${FONT}`;
      const a = ctx.measureText(q.label + "  ").width, b = ctx.measureText(value + "  ").width, c = ctx.measureText(pct).width;
      let x = cx - (a + b + c) / 2;
      ctx.textAlign = "left";
      ink(q.label, x, HEIGHT - 27, 19, "rgba(176,226,240,0.86)", 600); x += a;
      ink(value, x, HEIGHT - 27, 19, "rgba(244,252,255,0.94)", 600); x += b;
      const usQ = isUsBoard(q.label);
      ink(pct, x, HEIGHT - 27, 19, up ? (usQ ? "rgba(150,246,190,0.95)" : "rgba(255,186,198,0.95)") : down ? (usQ ? "rgba(255,170,180,0.95)" : "rgba(176,222,255,0.95)") : "rgba(214,232,240,0.85)", 600);
    });
  }
  return rects;
}

export const panelZ = windowFace + .115;
// Wide panoramic LED glass spanning across mullions (+33% wider than 12.2m for crisp TOP 100 readability!)
export const panelWidth = 16.2;
export const panelHeight = panelWidth * HEIGHT / WIDTH;
const panelBottom = 1.52;
export const panelCenter = (scale: number) => panelBottom + panelHeight * scale * .5;
export const windowControlsAnchor = new THREE.Vector3(0, 1.04, panelZ);

type MarketSnapshot = {
  rows: MarketMapItem[];
  stamp: string;
  status: string;
  updatedAt: number;
};

export function buildMarketWindows(scene: THREE.Scene, onStatus: (s: string) => void, initial: WaveMarket) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
  const geometry = new THREE.PlaneGeometry(panelWidth, panelHeight);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Wave Zone panoramic LED";
  mesh.position.set(0, panelCenter(1), panelZ);
  mesh.renderOrder = 4;
  scene.add(mesh);

  const cache = new Map<WaveMarket, MarketSnapshot>();
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  let market = initial, request: AbortController | undefined, disposed = false;
  let indices: WaveIndexQuote[] = [], indexKey = "";
  let layout: ReturnType<typeof drawPanel> = [];
  const spec = () => markets.find(m => m.name === market)!;
  const paint = () => {
    const data = cache.get(market);
    layout = drawPanel(ctx, spec(), data?.rows ?? [], data?.stamp ?? "", data?.status || (data?.rows.length ? "" : "시세 연결 중"), indices);
    texture.needsUpdate = true;
    onStatus(market + " " + (data?.rows.length ?? 0) + "/" + spec().limit + (data?.status ? "  " + data.status : ""));
  };
  const refresh = async () => {
    if (disposed || request || !mesh.visible || document.hidden) return;
    const selected = spec();
    if (Date.now() - (cache.get(selected.name)?.updatedAt ?? 0) < 45_000) return;
    const controller = new AbortController();
    request = controller;
    const timeout = window.setTimeout(() => controller.abort("timeout"), 18_000);
    try {
      const data = await selected.fetch(controller.signal);
      if (disposed || controller.signal.aborted) return;
      const next = constituents(selected, data);
      if (!next.length) throw new Error("Empty map");
      const time = Date.parse(data.generated_at);
      cache.set(selected.name, {
        rows: next,
        stamp: Number.isFinite(time) ? clock.format(time) + " KST" : "",
        status: next.length < selected.limit ? "일부 종목 미수신" : "",
        updatedAt: Date.now(),
      });
    } catch {
      if (disposed || (controller.signal.aborted && controller.signal.reason !== "timeout")) return;
      const previous = cache.get(selected.name);
      cache.set(selected.name, {
        rows: previous?.rows ?? [], stamp: previous?.stamp ?? "", updatedAt: 0,
        status: previous?.rows.length ? "갱신 지연" : "시세 수신 대기",
      });
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = undefined;
      if (!disposed && market === selected.name && mesh.visible) paint();
    }
  };
  const cancel = () => { request?.abort(); request = undefined; };
  paint();
  void refresh();
  const stop = startVisibilityAwareInterval(() => { void refresh(); }, 60_000);
  return {
    pick(camera: THREE.Camera, x: number, y: number): MarketSelection | null {
      if (!mesh.visible) return null;
      ray.setFromCamera(pointer.set(x, y), camera);
      const uv = ray.intersectObject(mesh, false)[0]?.uv;
      if (!uv) return null;
      const px = uv.x * WIDTH, py = (1 - uv.y) * HEIGHT;
      const cell = layout.find(r => px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h);
      const rows = cache.get(market)?.rows;
      const stock = cell && rows?.find(row => row.code === cell.id);
      return stock && rows ? { market: BOARD_MARKET[market], label: market, item: stock, stocks: rows } : null;
    },
    setMarket(next: WaveMarket) {
      if (next === market) return;
      cancel();
      market = next;
      paint();
      void refresh();
    },
    /** The benchmark strip; repaints only when a figure actually changed. */
    setIndices(next: WaveIndexQuote[]) {
      const key = next.map(q => `${q.label}:${q.value}:${q.change}`).join("|");
      if (key === indexKey) return;
      indexKey = key;
      indices = next;
      if (!disposed && mesh.visible) paint();
    },
    setEnabled(enabled: boolean) {
      mesh.visible = enabled;
      if (enabled) void refresh();
      else cancel();
    },
    setDisplayScale(scale: number) {
      mesh.scale.set(scale,scale,1);
      mesh.position.y = panelCenter(scale);
    },
    dispose() {
      disposed = true;
      stop();
      cancel();
      scene.remove(mesh);
      material.dispose();
      texture.dispose();
      geometry.dispose();
    },
  };
}
