import * as THREE from "three";
import { windowFace } from "./roomDimensions";
import { api, type MarketMapItem, type MarketMapResponse } from "../../api/client";
import { startVisibilityAwareInterval } from "../../pollVisibility";
import { squarify, type TreemapRect } from "../../treemap";
import { hasReturn, quotePct } from "../marketQuote";
import type { BoardMarket } from "../pulseBoardData";

const WIDTH = 2560;
const HEIGHT = 1350;
const ASPECT = WIDTH / HEIGHT;
const FRAME_PAD = 22;
const FRAME_RADIUS = 24;
/** The treemap field inside the frame, header and footer of every board. */
const MAP_X = FRAME_PAD + 22;
const MAP_Y = FRAME_PAD + 92 + 14;
const MAP_W = WIDTH - FRAME_PAD * 2 - 44;
const MAP_H = HEIGHT - FRAME_PAD * 2 - 92 - 74 - 28;
export const BOARD_SIZE = { width: WIDTH, height: HEIGHT } as const;
const FONT = '"Pretendard", "SUIT", "Inter", "Malgun Gothic", "Noto Sans KR", sans-serif';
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
  fetch: (signal: AbortSignal, limit?: number) => Promise<MarketMapResponse>;
};
export const marketNames = ["KOSPI", "KOSDAQ", "S&P 500", "NASDAQ", "DOW 30"] as const;
export type WaveMarket = typeof marketNames[number];
const markets: PanelSpec[] = [
  { name: "KOSPI", limit: 100, fetch: (signal, limit = 100) => api.marketMap(limit, false, signal) },
  { name: "KOSDAQ", limit: 100, fetch: (signal, limit = 100) => api.kosdaqMap(limit, false, signal) },
  { name: "S&P 500", limit: 100, fetch: signal => usMap("/api/market/sp500-map?limit=503&fresh=false", signal) },
  // The NASDAQ Composite's 100 largest listings; the full 500 live on /nasdaq-map.
  { name: "NASDAQ", limit: 100, fetch: (signal, limit = 100) => usMap(`/api/market/nasdaq-map?limit=${limit}&fresh=false`, signal) },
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

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawWaveEmblem(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.strokeStyle = "rgba(154,244,255,0.92)";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.shadowColor = "rgba(92,232,255,0.65)";
  ctx.shadowBlur = 10;
  for (let i = 0; i < 3; i++) {
    const oy = y + (i - 1) * 9.5;
    ctx.globalAlpha = i === 1 ? 0.96 : 0.62;
    ctx.beginPath();
    ctx.moveTo(x, oy);
    ctx.bezierCurveTo(x + 9, oy - 7, x + 16, oy + 7, x + 25, oy);
    ctx.bezierCurveTo(x + 31, oy - 5, x + 36, oy + 3, x + 41, oy - 1);
    ctx.stroke();
  }
  ctx.restore();
}

type TileStyle = {
  us: boolean;
  /** US boards label tiles by ticker; KR boards by name. */
  codeLabel: boolean;
  dense: boolean;
  maxFont?: number;
  /** Shrink names down to this size before truncating them (zoomed detail layer). */
  minFont?: number;
  /** Add the last price when the tile is tall enough (zoomed detail layer). */
  price?: boolean;
};

function makeInk(ctx: CanvasRenderingContext2D, dense: boolean) {
  return (text: string, x: number, y: number, px: number, color: string, weight = 500, glow = "rgba(2,8,20,0.92)", blur = 8) => {
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.shadowColor = glow;
    ctx.shadowBlur = dense ? 0 : blur;
    ctx.shadowOffsetY = 1.2;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  };
}

/** One treemap facet. The rect is in the target canvas's pixels, so the same
 * label thresholds give more labels when a zoomed window is drawn larger. */
function paintTile(ctx: CanvasRenderingContext2D, item: MarketMapItem, rect: { x: number; y: number; w: number; h: number }, style: TileStyle) {
  const { us, dense } = style;
  const ink = makeInk(ctx, dense);
  const known = hasReturn(item);
  const pct = item.change_pct;
  const strength = Math.min(1, Math.sqrt(Math.abs(pct) / 4.2));

  // Jewel-toned nocturnal crystal palette (KR: rose-ruby up / glacial-sapphire down; US: emerald-jade up / ruby-rose down)
  const tone = !known || pct === 0
    ? "94,144,174"
    : us ? (pct > 0 ? "34,214,140" : "244,74,102")
    : pct > 0
      ? "244,78,114"
      : "44,166,252";
  const borderTone = !known || pct === 0
    ? "166,214,236"
    : us ? (pct > 0 ? "138,254,204" : "255,156,174")
    : pct > 0
      ? "255,160,186"
      : "136,226,255";

  const x = Math.round(rect.x) + 2.5;
  const y = Math.round(rect.y) + 2.5;
  const w = Math.max(0, Math.round(rect.x + rect.w) - x - 2.5);
  const h = Math.max(0, Math.round(rect.y + rect.h) - y - 2.5);
  if (w < 2 || h < 2) return;

  const r = Math.min(9, w * 0.14, h * 0.14);

  // 1. Subtle uniform smoked crystal glass backing so laser-etched text stays razor-crisp over bright waves
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = `rgba(4,14,28,${(0.09 + 0.06 * strength).toFixed(3)})`;
  ctx.fill();

  // 2. Clean uniform translucent jewel-glass fill (no gradient across tile area)
  const fillAlpha = known ? 0.18 + 0.23 * strength : 0.11;
  ctx.fillStyle = `rgba(${tone},${fillAlpha.toFixed(3)})`;
  ctx.fill();

  // 4. Precision luminous crystal rim
  ctx.strokeStyle = `rgba(${borderTone},${(known ? 0.36 + 0.44 * strength : 0.28).toFixed(3)})`;
  ctx.lineWidth = w > 120 && h > 80 ? 1.45 : 1.15;
  ctx.stroke();

  // 5. Delicate top specular glass bevel highlight (clipped cleanly to rounded facet)
  if ((!dense || w > 120) && w > 22 && h > 16) {
    ctx.save();
    roundedRectPath(ctx, x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1), Math.max(0, r - 0.5));
    ctx.clip();
    const specGrad = ctx.createLinearGradient(x, y, x + w, y);
    specGrad.addColorStop(0.0, "rgba(235,252,255,0.05)");
    specGrad.addColorStop(0.28, `rgba(242,253,255,${(known ? 0.34 + 0.26 * strength : 0.22).toFixed(3)})`);
    specGrad.addColorStop(0.72, `rgba(${borderTone},${(known ? 0.22 + 0.18 * strength : 0.12).toFixed(3)})`);
    specGrad.addColorStop(1.0, "rgba(235,252,255,0.04)");
    ctx.fillStyle = specGrad;
    ctx.fillRect(x, y + 0.5, w, 1.8);

    // Hairline left glass catchlight on flagship tiles
    if (w > 110 && h > 72) {
      const leftCatch = ctx.createLinearGradient(x, y, x, y + h * 0.55);
      leftCatch.addColorStop(0, `rgba(238,252,255,${(0.24 + 0.14 * strength).toFixed(3)})`);
      leftCatch.addColorStop(1, "rgba(238,252,255,0)");
      ctx.fillStyle = leftCatch;
      ctx.fillRect(x + 0.5, y + 1, 1.3, h * 0.55);
    }
    ctx.restore();
  }

  // 6. Micro corner reticle jewel on flagship top-cap tiles
  if (w > 190 && h > 120) {
    ctx.fillStyle = `rgba(${borderTone},0.68)`;
    ctx.fillRect(x + 8, y + 8, 9, 1.4);
    ctx.fillRect(x + 8, y + 8, 1.4, 9);
    ctx.fillRect(x + w - 17, y + h - 9.4, 9, 1.4);
    ctx.fillRect(x + w - 9.4, y + h - 17, 1.4, 9);
  }

  if (w < 30 || h < 20) return;
  ctx.textAlign = "center";
  let label = style.codeLabel ? item.code : item.name || item.code;
  let font = Math.min(style.maxFont ?? 56, Math.max(12, Math.floor(Math.min(h * 0.28, w * 0.20))));
  ctx.font = `650 ${font}px ${FONT}`;
  const available = w - 12;
  const labelWidth = ctx.measureText(label).width;
  if (labelWidth > available) {
    font = Math.max(style.minFont ?? 12, Math.floor(font * Math.max(style.minFont ? .55 : .8, available / labelWidth)));
    ctx.font = `650 ${font}px ${FONT}`;
  }
  if (ctx.measureText(label).width > available) {
    let end = label.length - 1;
    while (end > 1 && ctx.measureText(label.slice(0, end) + "…").width > available) end--;
    label = label.slice(0, end) + "…";
  }
  const center = x + w * 0.5;
  const twoLines = h > 2.55 * font;
  const baseline = y + h * 0.5 + (twoLines ? -0.10 : 0.34) * font;
  if (ctx.measureText(label).width <= available) {
    ink(label, center, baseline, font, "#f8feff", 650, "#030d18", Math.min(5, font * 0.18));
  }
  if (twoLines) {
    const prefix = known && w > 110 && pct !== 0 ? (pct > 0 ? "▲ " : "▼ ") : "";
    const change = known ? prefix + quotePct(pct) : "—";
    const size = Math.max(style.minFont ?? 12, Math.floor(font * 0.72));
    ctx.font = `600 ${size}px ${FONT}`;
    const pctColor = !known || pct === 0
      ? "rgba(216,238,248,0.82)"
      : us
        ? (pct > 0 ? "rgba(156,255,212,0.96)" : "rgba(255,176,190,0.96)")
        : (pct > 0 ? "rgba(255,190,206,0.96)" : "rgba(164,228,255,0.96)");
    const trimmedChange = ctx.measureText(change).width <= available ? change : (known ? quotePct(pct) : "—");
    if (ctx.measureText(trimmedChange).width <= available) {
      ink(trimmedChange, center, baseline + font * 0.96, size, pctColor, 600, "rgba(2,8,20,0.92)", 7);
    }
    // Zoomed-in boards have room for the last price beneath the change.
    const priceSize = Math.max(12, Math.floor(font * 0.56));
    if (style.price && Number.isFinite(item.close) && item.close > 0 && h > font * 2.55 + priceSize * 2.6) {
      const price = us ? "$" + item.close.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : item.close.toLocaleString("ko-KR") + "원";
      ctx.font = `500 ${priceSize}px ${FONT}`;
      if (ctx.measureText(price).width <= available) {
        ink(price, center, baseline + font * 0.96 + priceSize * 1.45, priceSize, "rgba(214,236,246,0.86)", 500, "rgba(2,8,20,0.92)", 6);
      }
    }
  }
}

type SectorZone = { sector: string; rect: TreemapRect; headerH: number; avg: number };
const ZONE_GAP = 3;
const ZONE_HEADER = 36;

/**
 * The website heatmap's layout: sectors squarified by their total cap, each
 * with a header strip, and its stocks squarified inside. Returns the tile
 * rects (for picking) with the zones alongside.
 */
function sectorLayout(rows: MarketMapItem[], x: number, y: number, w: number, h: number) {
  const groups = new Map<string, MarketMapItem[]>();
  for (const item of rows) {
    const sector = item.sector?.trim() || "기타";
    const list = groups.get(sector);
    if (list) list.push(item); else groups.set(sector, [item]);
  }
  const inputs = Array.from(groups, ([sector, list]) => ({ sector, list, total: list.reduce((sum, it) => sum + it.marcap, 0) }))
    .sort((a, b) => b.total - a.total);
  const zones: SectorZone[] = [];
  const tiles: TreemapRect[] = [];
  for (const rect of squarify(inputs.map(g => ({ id: g.sector, value: g.total })), x, y, w, h)) {
    const group = inputs.find(g => g.sector === rect.id)!;
    const inner = { x: rect.x + ZONE_GAP, y: rect.y + ZONE_GAP, w: rect.w - ZONE_GAP * 2, h: rect.h - ZONE_GAP * 2 };
    const headerH = inner.h > ZONE_HEADER * 2.6 && inner.w > 72 ? ZONE_HEADER : 0;
    const known = group.list.filter(hasReturn);
    const knownCap = known.reduce((sum, it) => sum + it.marcap, 0);
    zones.push({ sector: group.sector, rect: { ...rect, ...inner }, headerH,
      avg: knownCap > 0 ? known.reduce((sum, it) => sum + it.change_pct * it.marcap, 0) / knownCap : NaN });
    tiles.push(...squarify(group.list.map(it => ({ id: it.code, value: it.marcap })),
      inner.x, inner.y + headerH, Math.max(0, inner.w), Math.max(0, inner.h - headerH)));
  }
  return Object.assign(tiles, { zones });
}

/** A sector's frame and header strip; `rect` is the zone in the target canvas's pixels. */
function paintZone(ctx: CanvasRenderingContext2D, zone: SectorZone, rect: { x: number; y: number; w: number; h: number }, scale: number, us: boolean, dense: boolean) {
  const r = Math.min(10, rect.w * .08, rect.h * .08);
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
  ctx.fillStyle = "rgba(120,196,236,0.045)";
  ctx.fill();
  ctx.strokeStyle = "rgba(150,222,255,0.34)";
  ctx.lineWidth = 1.3;
  ctx.stroke();
  const headerH = zone.headerH * scale;
  if (!headerH) return;
  ctx.save();
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
  ctx.clip();
  ctx.fillStyle = "rgba(96,186,232,0.24)";
  ctx.fillRect(rect.x, rect.y, rect.w, headerH);
  ctx.fillStyle = "rgba(170,236,255,0.42)";
  ctx.fillRect(rect.x, rect.y + headerH - 1, rect.w, 1);
  const ink = makeInk(ctx, dense);
  const px = Math.max(11, Math.min(40, Math.round(headerH * .66)));
  const mid = rect.y + headerH * .5 + px * .36;
  let avg = Number.isFinite(zone.avg) ? quotePct(zone.avg) : "";
  ctx.font = `700 ${px}px ${FONT}`;
  const avgW = avg ? ctx.measureText(avg).width : 0;
  let room = rect.w - px * 1.2 - (avg ? avgW + px * .8 : 0);
  // The sector's name matters more than its average: drop the average first.
  if (avg && room < px * 3) { avg = ""; room = rect.w - px * 1.2; }
  let label = zone.sector;
  ctx.font = `650 ${px}px ${FONT}`;
  if (ctx.measureText(label).width > room) {
    let end = label.length - 1;
    while (end > 0 && ctx.measureText(label.slice(0, end) + "…").width > room) end--;
    label = end > 0 ? label.slice(0, end) + "…" : "";
  }
  ctx.textAlign = "left";
  if (label) ink(label, rect.x + px * .6, mid, px, "rgba(236,250,255,0.96)", 650, "rgba(2,8,20,0.92)", 5);
  if (avg && avgW < rect.w - px * 1.2) {
    const color = zone.avg === 0 ? "rgba(216,238,248,0.86)"
      : us ? (zone.avg > 0 ? "rgba(150,254,204,0.98)" : "rgba(255,172,186,0.98)")
      : (zone.avg > 0 ? "rgba(255,188,204,0.98)" : "rgba(160,226,255,0.98)");
    ctx.textAlign = "right";
    ink(avg, rect.x + rect.w - px * .6, mid, px, color, 700, "rgba(2,8,20,0.92)", 5);
  }
  ctx.restore();
}

function drawPanel(ctx: CanvasRenderingContext2D, spec: PanelSpec, rows: MarketMapItem[], stamp: string, status: string, indices: WaveIndexQuote[] = [], dense = false) {
  const us = isUsBoard(spec.name);
  ctx.clearRect(0, 0, WIDTH, HEIGHT);

  const fx = FRAME_PAD;
  const fy = FRAME_PAD;
  const fw = WIDTH - FRAME_PAD * 2;
  const fh = HEIGHT - FRAME_PAD * 2;

  // Clip all interior glass graphics neatly inside the architectural rounded crystal silhouette
  ctx.save();
  roundedRectPath(ctx, fx, fy, fw, fh, FRAME_RADIUS);
  ctx.clip();

  // Clean uniform translucent sapphire-glass backing (zero patchy gradient across the map interior)
  ctx.fillStyle = "rgba(4,13,25,0.23)";
  ctx.fillRect(fx, fy, fw, fh);

  // Frosted header & footer architectural glass bars
  const headerH = 92;
  const footerH = 74;
  const headGrad = ctx.createLinearGradient(0, fy, 0, fy + headerH);
  headGrad.addColorStop(0, "rgba(116,226,255,0.09)");
  headGrad.addColorStop(0.5, "rgba(8,24,44,0.16)");
  headGrad.addColorStop(1, "rgba(5,16,32,0.24)");
  ctx.fillStyle = headGrad;
  ctx.fillRect(fx, fy, fw, headerH);

  const footGrad = ctx.createLinearGradient(0, fy + fh - footerH, 0, fy + fh);
  footGrad.addColorStop(0, "rgba(5,16,32,0.22)");
  footGrad.addColorStop(1, "rgba(10,28,50,0.34)");
  ctx.fillStyle = footGrad;
  ctx.fillRect(fx, fy + fh - footerH, fw, footerH);

  // Precision micro-tick optical calibration ruler along top & bottom edges
  ctx.fillStyle = "rgba(176,240,255,0.26)";
  for (let x = fx + 84; x < fx + fw - 84; x += 24) {
    const major = ((x - fx) % 120) === 0;
    const hTick = major ? 6 : 3;
    ctx.fillRect(x, fy + 2, 1.2, hTick);
    ctx.fillRect(x, fy + fh - 2 - hTick, 1.2, hTick);
  }

  const ink = makeInk(ctx, dense);

  // --- Editorial Luxury Header ---
  const headMidY = fy + 58;
  drawWaveEmblem(ctx, fx + 34, fy + 45);
  ctx.textAlign = "left";
  ink(spec.name, fx + 92, headMidY, 48, "rgba(244,253,255,0.98)", 700, "rgba(64,218,255,0.42)", 14);
  const nameWidth = ctx.measureText(spec.name).width;

  // Sleek translucent glass pill badge next to market title
  const pillX = fx + 92 + nameWidth + 18;
  const pillY = fy + 27;
  const pillW = 148;
  const pillH = 34;
  roundedRectPath(ctx, pillX, pillY, pillW, pillH, 17);
  const pillGrad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
  pillGrad.addColorStop(0, "rgba(116,232,255,0.20)");
  pillGrad.addColorStop(1, "rgba(56,162,224,0.08)");
  ctx.fillStyle = pillGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(168,244,255,0.52)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  drawDiamond(ctx, pillX + 20, pillY + pillH * 0.5, 4.2, "rgba(130,252,255,0.95)");
  ctx.textAlign = "left";
  ink("LIVE MAP", pillX + 33, pillY + 23.5, 17, "rgba(220,249,255,0.94)", 600, "rgba(3,10,22,0.85)", 4);

  // Center luminous brand emblem: ─── ✦  W A V E   Z O N E  ✦ ───
  ctx.textAlign = "center";
  const brandText = "W A V E   Z O N E";
  ink(brandText, WIDTH * 0.5, fy + 55, 27, "rgba(238,252,255,0.95)", 500, "rgba(96,232,255,0.52)", 14);
  ctx.font = `500 27px ${FONT}`;
  const brandW = ctx.measureText(brandText).width;
  drawDiamond(ctx, WIDTH * 0.5 - brandW * 0.5 - 24, fy + 45.5, 4.8, "rgba(180,248,255,0.94)");
  drawDiamond(ctx, WIDTH * 0.5 + brandW * 0.5 + 24, fy + 45.5, 4.8, "rgba(180,248,255,0.94)");

  const wingL = ctx.createLinearGradient(WIDTH * 0.5 - brandW * 0.5 - 170, 0, WIDTH * 0.5 - brandW * 0.5 - 40, 0);
  wingL.addColorStop(0, "rgba(148,236,255,0.0)");
  wingL.addColorStop(1, "rgba(196,248,255,0.72)");
  ctx.fillStyle = wingL;
  ctx.fillRect(WIDTH * 0.5 - brandW * 0.5 - 170, fy + 44.8, 130, 1.4);

  const wingR = ctx.createLinearGradient(WIDTH * 0.5 + brandW * 0.5 + 40, 0, WIDTH * 0.5 + brandW * 0.5 + 170, 0);
  wingR.addColorStop(0, "rgba(196,248,255,0.72)");
  wingR.addColorStop(1, "rgba(148,236,255,0.0)");
  ctx.fillStyle = wingR;
  ctx.fillRect(WIDTH * 0.5 + brandW * 0.5 + 40, fy + 44.8, 130, 1.4);

  // Right metadata capsule
  const basis = BASIS[spec.name] ?? "시가총액";
  const metaText = `${basis} 상위  ·  ${rows.length} / ${spec.limit} 종목`;
  ctx.font = `500 23px ${FONT}`;
  const metaW = ctx.measureText(metaText).width + 48;
  const metaX = fx + fw - 34 - metaW;
  const metaY = fy + 24;
  roundedRectPath(ctx, metaX, metaY, metaW, 40, 20);
  ctx.fillStyle = "rgba(8,28,50,0.42)";
  ctx.fill();
  ctx.strokeStyle = "rgba(168,238,255,0.48)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.textAlign = "right";
  ink(metaText, fx + fw - 58, fy + 51.5, 23, "rgba(232,250,255,0.96)", 500, "rgba(2,9,20,0.90)", 6);

  // Luminous glass divider beneath header
  const divY = fy + headerH;
  const lineGrad = ctx.createLinearGradient(fx + 20, 0, fx + fw - 20, 0);
  lineGrad.addColorStop(0.0, "rgba(140,224,255,0.08)");
  lineGrad.addColorStop(0.18, "rgba(176,244,255,0.58)");
  lineGrad.addColorStop(0.50, "rgba(232,253,255,0.88)");
  lineGrad.addColorStop(0.82, "rgba(176,244,255,0.58)");
  lineGrad.addColorStop(1.0, "rgba(140,224,255,0.08)");
  ctx.fillStyle = lineGrad;
  ctx.fillRect(fx + 20, divY, fw - 40, 1.6);

  // --- Jewel-Glass Treemap Facets ---
  const mapX = MAP_X, mapY = MAP_Y, mapW = MAP_W, mapH = MAP_H;
  const byCode = new Map(rows.map(item => [item.code, item]));
  const rects = sectorLayout(rows, mapX, mapY, mapW, mapH);

  for (const zone of rects.zones) paintZone(ctx, zone, zone.rect, 1, us, dense);
  for (const rect of rects) {
    paintTile(ctx, byCode.get(rect.id)!, rect, { us, codeLabel: US_MARKETS.has(spec.name), dense });
  }

  // Ultra-delicate transparent-OLED micro-mesh scanlines across the map field
  ctx.fillStyle = "rgba(176,238,255,0.026)";
  for (let sy = mapY + 2; sy < mapY + mapH; sy += 6) {
    ctx.fillRect(mapX, sy, mapW, 1);
  }

  if (!rows.length) {
    ctx.textAlign = "center";
    ink(status, WIDTH * 0.5, HEIGHT * 0.5, 34, "rgba(214,246,255,0.88)", 500, "rgba(48,204,255,0.45)", 14);
  }

  // Luminous glass divider above footer telemetry dock
  const footDivY = fy + fh - footerH;
  ctx.fillStyle = lineGrad;
  ctx.fillRect(fx + 20, footDivY, fw - 40, 1.3);

  // --- Luxury Bottom Telemetry Dock ---
  const footTextY = fy + fh - 28;
  const dotY = footTextY - 7;
  const drawGemDot = (cx: number, fill: string, glow: string) => {
    ctx.save();
    ctx.shadowColor = glow;
    ctx.shadowBlur = 10;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(cx, dotY, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.arc(cx - 1.5, dotY - 1.5, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  ctx.textAlign = "left";
  drawGemDot(fx + 38, us ? "rgba(62,232,158,0.95)" : "rgba(252,102,134,0.95)", us ? "rgba(56,232,158,0.75)" : "rgba(252,102,134,0.75)");
  ink("상승", fx + 54, footTextY, 22, us ? "rgba(182,254,220,0.94)" : "rgba(255,196,210,0.94)", 500);
  drawGemDot(fx + 122, us ? "rgba(250,92,118,0.95)" : "rgba(74,186,255,0.95)", us ? "rgba(250,92,118,0.75)" : "rgba(74,186,255,0.75)");
  ink("하락", fx + 138, footTextY, 22, us ? "rgba(255,186,198,0.94)" : "rgba(176,230,255,0.94)", 500);
  drawGemDot(fx + 206, "rgba(136,180,204,0.84)", "rgba(136,180,204,0.45)");
  ink("보합·미확인", fx + 222, footTextY, 22, "rgba(206,230,242,0.84)", 500);

  // Right-aligned live timestamp
  const rightMeta = [stamp, rows.length ? status : ""].filter(Boolean).join("   ·   ");
  ctx.textAlign = "right";
  ink(rightMeta, fx + fw - 58, footTextY, 20, "rgba(222,246,254,0.92)", 500);
  if (rightMeta) {
    ctx.font = `500 20px ${FONT}`;
    const rw = ctx.measureText(rightMeta).width;
    drawDiamond(ctx, fx + fw - 58 - rw - 16, dotY, 4.2, "rgba(138,250,255,0.92)");
  }

  // Benchmark strip along the bottom rail: Dow, S&P 500, NASDAQ, KOSPI, KOSDAQ.
  const shown = indices.filter(q => q.value != null && Number.isFinite(q.value) && (q.value as number) > 0);
  if (shown.length) {
    const left = fx + 375;
    const right = fx + fw - 445;
    const slot = (right - left) / shown.length;
    shown.forEach((q, i) => {
      const cx = left + slot * i + slot * 0.5;
      const change = q.change;
      const up = change != null && change > 0;
      const down = change != null && change < 0;
      const value = (q.value as number).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const pct = change == null || !Number.isFinite(change) ? "—" : quotePct(change);
      ctx.font = `600 21px ${FONT}`;
      const a = ctx.measureText(q.label + "  ").width;
      const b = ctx.measureText(value + "  ").width;
      const c = ctx.measureText(pct).width;
      let x = cx - (a + b + c) * 0.5;
      ctx.textAlign = "left";
      ink(q.label, x, footTextY, 21, "rgba(168,230,248,0.84)", 600);
      x += a;
      ink(value, x, footTextY, 21, "rgba(246,253,255,0.96)", 600);
      x += b;
      const usQ = isUsBoard(q.label);
      const col = up
        ? (usQ ? "rgba(150,254,204,0.96)" : "rgba(255,188,204,0.96)")
        : down
          ? (usQ ? "rgba(255,172,186,0.96)" : "rgba(168,228,255,0.96)")
          : "rgba(214,234,244,0.86)";
      ink(pct, x, footTextY, 21, col, 600);

      // Subtle translucent vertical separator between indices
      if (i > 0) {
        ctx.fillStyle = "rgba(164,234,255,0.22)";
        ctx.fillRect(left + slot * i, footDivY + 20, 1.1, footerH - 36);
      }
    });
  }

  ctx.restore();

  // Subtle etched inner glass perimeter rim (the live HDR edge-light shader layers optical glow right on top of this)
  roundedRectPath(ctx, fx + 0.75, fy + 0.75, fw - 1.5, fh - 1.5, FRAME_RADIUS);
  ctx.strokeStyle = "rgba(182,244,255,0.44)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Architectural inner hairline groove
  roundedRectPath(ctx, fx + 5.5, fy + 5.5, fw - 11, fh - 11, FRAME_RADIUS - 4);
  ctx.strokeStyle = "rgba(148,226,255,0.14)";
  ctx.lineWidth = 1.0;
  ctx.stroke();

  return rects;
}

// --- Shared GLSL Helpers for the 3-Layer Transparent Crystal OLED Display ---
const GLASS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ROUNDED_BOX_GLSL = /* glsl */ `
  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }
`;

/** Layer 1 (Rear, z = -0.026): Subtle physical glass thickness & parallax midnight-sapphire depth plane */
const BACK_GLASS_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uAspect;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  ${ROUNDED_BOX_GLSL}

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec2 b = vec2(uAspect * 0.5, 0.5) - vec2(0.0163);
    float d = sdRoundedBox(p, b, 0.0178);
    float inside = 1.0 - smoothstep(-0.002, 0.0025, d);
    if (inside < 0.002) discard;

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(vWorldNormal);
    float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 2.4);

    // Subtle deep-sea frosted crystal backing that keeps bright waves from washing out text
    float edgeMask = smoothstep(-0.16, 0.0, d);
    float rails = smoothstep(0.35, 0.48, abs(vUv.y - 0.5));
    float alpha = inside * (0.18 + 0.14 * edgeMask + 0.11 * rails + 0.12 * fresnel);

    // Slow mystical deep-aurora drift inside the laminated glass core
    float wave = 0.5 + 0.5 * sin(vUv.x * 5.2 + vUv.y * 2.6 - uTime * 0.32)
                     * cos(vUv.x * 3.1 - vUv.y * 4.4 + uTime * 0.21);
    vec3 coreCol = mix(vec3(0.008, 0.028, 0.062), vec3(0.022, 0.088, 0.145), wave * 0.55 + fresnel * 0.45);
    // Faint beveled rear glass edge refraction
    float rearRim = exp(-abs(d) * 280.0);
    coreCol += vec3(0.18, 0.62, 0.85) * rearRim * (0.45 + 0.35 * fresnel);
    alpha = clamp(alpha + rearRim * 0.28, 0.0, 0.52);

    gl_FragColor = vec4(coreCol, alpha);
  }
`;

/** Layer 2 (Main, z = 0): Crisp linear-decoded Transparent OLED Canvas Display with self-luminous ink */
const OLED_DISPLAY_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uAspect;
  uniform vec4 uHoverRect;
  uniform float uHoverStrength;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    if (tex.a < 0.004) discard;

    // The sRGB CanvasTexture is decoded by the GPU when sampled.
    vec3 col = tex.rgb;

    // Self-luminous micro-OLED optical emission lift: keeps crisp text & jewel borders vivid after ACES Filmic
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float inkBoost = mix(1.04, 1.12, smoothstep(0.18, 0.85, luma));
    col *= inkBoost;

    // Subtle crystalline hover illumination on the active tile
    if (uHoverStrength > 0.005) {
      vec2 inMin = step(uHoverRect.xy, vUv);
      vec2 inMax = step(vUv, uHoverRect.zw);
      float inTile = inMin.x * inMin.y * inMax.x * inMax.y;
      col *= 1.0 + inTile * uHoverStrength * 0.28;
    }

    // Gentle Fresnel glass clarity response (slight luminous edge warmth at oblique lounge angles)
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(vWorldNormal);
    float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.8);
    col += vec3(0.04, 0.16, 0.24) * fresnel * (0.35 + 0.65 * luma);

    gl_FragColor = vec4(col, tex.a);
  }
`;

/** Layer 3 (Front, z = +0.008, AdditiveBlending): Mystical aurora caustics, moonlight sweep, HDR edge-light & corner prisms */
const FRONT_OPTICS_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uAspect;
  uniform vec2 uHoverUv;
  uniform vec4 uHoverRect;
  uniform float uHoverStrength;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  ${ROUNDED_BOX_GLSL}

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec2 b = vec2(uAspect * 0.5, 0.5) - vec2(0.0163);
    float d = sdRoundedBox(p, b, 0.0178);

    // Smooth fade to zero before quad boundary so outer HDR aura never clips
    float outerFade = 1.0 - smoothstep(0.0005, 0.016, max(d, 0.0));
    if (outerFade < 0.001) discard;
    float inside = 1.0 - smoothstep(-0.0015, 0.002, d);

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(vWorldNormal);
    float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 2.5);

    vec3 glow = vec3(0.0);

    // 1. Mystical slow aurora / moonlight caustic veil drifting gently across the crystal pane
    float c1 = sin(p.x * 4.4 + p.y * 2.8 + uTime * 0.36);
    float c2 = cos(p.x * 3.1 - p.y * 5.2 - uTime * 0.27);
    float c3 = sin((p.x - p.y) * 6.8 + uTime * 0.44);
    float caustic = pow(clamp(0.5 + 0.25 * c1 + 0.18 * c2 + 0.12 * c3, 0.0, 1.0), 2.4);
    vec3 auroraCol = mix(vec3(0.08, 0.62, 0.92), vec3(0.28, 0.96, 0.88), 0.5 + 0.5 * sin(p.x * 1.9 - uTime * 0.22));
    glow += auroraCol * caustic * (0.048 + 0.085 * fresnel) * inside;

    // 2. Silky diagonal dichromatic moonlight reflection sweep every ~10.5 seconds
    float sweepCycle = fract(uTime * 0.095);
    float sweepPos = mix(-1.45, 1.45, smoothstep(0.0, 0.62, sweepCycle));
    float diag = p.x * 0.68 + p.y * 0.73;
    float sweepBand = exp(-pow((diag - sweepPos) * 7.5, 2.0));
    float sweepCore = exp(-pow((diag - sweepPos) * 26.0, 2.0));
    vec3 prismTint = mix(vec3(0.32, 0.88, 1.0), vec3(0.76, 0.94, 1.0), 0.5 + 0.5 * sin(p.y * 5.0 + uTime * 0.6));
    float bevel = smoothstep(-.055, -.005, d);
    glow += prismTint * (sweepBand * .075 + sweepCore * .095) * bevel * inside;

    // 3. Precision HDR Edge-Lit Crystal Bezel + Orbiting Luminous Light Filaments
    float rimSharp = exp(-abs(d) * 560.0);
    float rimSoft = exp(-abs(d) * 92.0) * outerFade;
    float angle = atan(p.y, p.x);
    float orbit1 = pow(0.5 + 0.5 * sin(angle * 2.0 - uTime * 0.55), 5.0);
    float orbit2 = pow(0.5 + 0.5 * cos(angle * 3.0 + uTime * 0.38), 6.0);
    float edgeBreathe = 0.88 + 0.12 * sin(uTime * 1.15);

    vec3 bezelCol = mix(vec3(.28,.91,.83), vec3(.77,.57,1.), smoothstep(.18,.91,vUv.x));
    glow += bezelCol * exp(-abs(d + .0065) * 860.) * .46 * inside;
    // Razor-crisp optical light-guide edge that delicately crosses Bloom threshold along orbiting filaments
    glow += bezelCol * rimSharp * (0.48 + 0.64 * orbit1 + 0.30 * orbit2 + 0.28 * fresnel) * edgeBreathe;
    // Soft luminous crystal halo embracing the bezel
    glow += vec3(0.14, 0.68, 0.96) * rimSoft * (0.12 + 0.18 * orbit1 + 0.10 * fresnel) * edgeBreathe;

    // 4. Four Architectural Precision HDR Corner Brackets & Diamond Prisms
    vec2 ap = abs(p);
    vec2 cornerVec = ap - (b - vec2(0.0178));
    float cornerDist = length(max(cornerVec, 0.0));
    float nearCorner = smoothstep(0.105, 0.022, length(ap - b));
    float cornerAccent = rimSharp * nearCorner;
    // Subtle jewel prism glint at each rounded corner tangent
    float cornerJewel = exp(-pow(abs(cornerDist - 0.0178) * 320.0, 2.0)) * smoothstep(0.052, 0.005, length(ap - b));
    vec3 champagneIce = mix(vec3(0.62, 0.95, 1.0), vec3(1.0, 0.96, 0.86), 0.38);
    glow += champagneIce * (cornerAccent * 0.72 + cornerJewel * 0.68);

    // 5. Subtle Fresnel iridescent sheen across the outer 18% of the glass pane
    float edgeDepth = smoothstep(-0.22, 0.0, d) * inside;
    vec3 irid = mix(vec3(0.12, 0.72, 1.0), vec3(0.54, 0.44, 1.0), 0.5 + 0.5 * sin(vUv.x * 4.5 + uTime * 0.3));
    glow += irid * edgeDepth * fresnel * 0.14;

    // 6. Interactive Cursor Optical Resonance + Hovered Stock Tile Luminous Rim
    if (uHoverStrength > 0.005) {
      vec2 hp = (uHoverUv - 0.5) * vec2(uAspect, 1.0);
      float hDist = length(p - hp);
      float cursorAura = exp(-hDist * hDist * 42.0) * inside;
      glow += vec3(0.28, 0.88, 1.0) * cursorAura * 0.14 * uHoverStrength;

      // Exact glowing crystal outline around the hovered stock tile
      vec2 rCenter = 0.5 * (uHoverRect.xy + uHoverRect.zw);
      vec2 rHalf = 0.5 * max(uHoverRect.zw - uHoverRect.xy, vec2(0.0001));
      if (rHalf.x > 0.001 && rHalf.y > 0.001) {
        vec2 tp = (vUv - rCenter) * vec2(uAspect, 1.0);
        vec2 tb = rHalf * vec2(uAspect, 1.0) - vec2(0.0022);
        float td = sdRoundedBox(tp, max(tb, vec2(0.001)), 0.0055);
        float tileEdge = exp(-abs(td) * 560.0);
        float tileHalo = exp(-abs(td) * 105.0) * (1.0 - smoothstep(0.0, 0.014, td));
        glow += vec3(0.68, 0.97, 1.0) * (tileEdge * 0.92 + tileHalo * 0.18) * uHoverStrength * inside;
      }
    }

    gl_FragColor = vec4(glow, 1.0);
  }
`;

export const panelZ = windowFace + .115;
// Wide panoramic LED glass spanning across mullions (+33% wider than 12.2m for crisp TOP 100 readability!)
export const panelWidth = 16.2;
export const panelHeight = panelWidth * HEIGHT / WIDTH;
const panelBottom = 1.52;
export const panelCenter = (scale: number) => panelBottom + panelHeight * scale * .5;
/** The market buttons hang from the middle of the LED's bottom edge. */
export const windowControlsAnchor = new THREE.Vector3(0, panelBottom, panelZ);

type MarketSnapshot = {
  rows: MarketMapItem[];
  stamp: string;
  status: string;
  updatedAt: number;
};

export const panoramaMarkets = ["KOSPI", "KOSDAQ", "NASDAQ"] as const;
export type PanoramaMarket = typeof panoramaMarkets[number];

async function loadSnapshot(spec: PanelSpec, signal: AbortSignal): Promise<MarketSnapshot> {
  const data = await spec.fetch(signal, spec.limit);
  const rows = constituents(spec, data);
  if (!rows.length) throw new Error("Empty map");
  const time = Date.parse(data.generated_at);
  return {
    rows, stamp: Number.isFinite(time) ? clock.format(time) + " KST" : "",
    status: rows.length < spec.limit ? "일부 종목 미수신" : "", updatedAt: Date.now(),
  };
}

export function panoramaBoard(name: PanoramaMarket, anisotropy: number) {
  const spec = { ...markets.find(m => m.name === name)!, limit: name === "KOSDAQ" ? 200 : 500 };
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  let snapshot: MarketSnapshot = { rows: [], stamp: "", status: "시세 연결 중", updatedAt: 0 };
  let rects: ReturnType<typeof drawPanel> = Object.assign([], { zones: [] });
  let request: AbortController | undefined;
  const paint = () => {
    rects = drawPanel(ctx, spec, snapshot.rows, snapshot.stamp, snapshot.status, [], true);
    // Composite the translucent inks over smoked glass so scenery cannot wash out small type.
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#07151d";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.restore();
    texture.needsUpdate = true;
  };
  paint();
  return {
    texture,
    async refresh() {
      if (request || Date.now() - snapshot.updatedAt < 45_000) return;
      const controller = new AbortController();
      request = controller;
      const timer = window.setTimeout(() => controller.abort("timeout"), 18_000);
      try {
        const next = await loadSnapshot(spec, controller.signal);
        if (controller.signal.aborted) return;
        snapshot = next;
      } catch {
        if (controller.signal.aborted && controller.signal.reason !== "timeout") return;
        snapshot.status = snapshot.rows.length ? "갱신 지연" : "시세 수신 대기";
      } finally {
        clearTimeout(timer);
        request = undefined;
      }
      paint();
    },
    /**
     * Redraw the board's window [x0, x0 + canvas.width / scale) × [y0, …) in
     * board texels into `target` at `scale` canvas pixels per texel. Tiles keep
     * their place but labels are sized in canvas pixels, so zooming in reveals
     * names and changes on tiles too small to carry them on the whole board.
     * Only the treemap field is painted; the rest stays transparent.
     */
    paintDetail(target: CanvasRenderingContext2D, x0: number, y0: number, scale: number) {
      const { width, height } = target.canvas;
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.clearRect(0, 0, width, height);
      const x1 = x0 + width / scale, y1 = y0 + height / scale;
      const mx = Math.max(MAP_X, x0), my = Math.max(MAP_Y, y0);
      const mr = Math.min(MAP_X + MAP_W, x1), mb = Math.min(MAP_Y + MAP_H, y1);
      if (mr <= mx || mb <= my) return false;
      target.fillStyle = "#07151d";
      target.fillRect((mx - x0) * scale, (my - y0) * scale, (mr - mx) * scale, (mb - my) * scale);
      target.fillStyle = "rgba(4,13,25,0.23)";
      target.fillRect((mx - x0) * scale, (my - y0) * scale, (mr - mx) * scale, (mb - my) * scale);
      target.save();
      target.beginPath();
      target.rect((mx - x0) * scale, (my - y0) * scale, (mr - mx) * scale, (mb - my) * scale);
      target.clip();
      const byCode = new Map(snapshot.rows.map(item => [item.code, item]));
      const overlaps = (r: { x: number; y: number; w: number; h: number }) => r.x < x1 && r.y < y1 && r.x + r.w > x0 && r.y + r.h > y0;
      const shown = rects.filter(overlaps);
      // Text glow costs a blur per label; skip it while hundreds of tiles are in view.
      const style: TileStyle = { us: isUsBoard(name), codeLabel: US_MARKETS.has(name), dense: shown.length > 140, maxFont: 64, minFont: 10, price: true };
      for (const zone of rects.zones) if (overlaps(zone.rect)) {
        const z = zone.rect;
        paintZone(target, zone, { x: (z.x - x0) * scale, y: (z.y - y0) * scale, w: z.w * scale, h: z.h * scale }, scale, style.us, style.dense);
      }
      for (const r of shown) {
        const item = byCode.get(r.id);
        if (item) paintTile(target, item, { x: (r.x - x0) * scale, y: (r.y - y0) * scale, w: r.w * scale, h: r.h * scale }, style);
      }
      target.restore();
      return true;
    },
    /** Changes whenever the board repaints with new quotes. */
    get version() { return snapshot.updatedAt; },
    pick(u: number, v: number): MarketSelection | null {
      const x = u * WIDTH, y = (1 - v) * HEIGHT;
      const cell = rects.find(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
      const item = cell && snapshot.rows.find(row => row.code === cell.id);
      return item ? { market: BOARD_MARKET[name], label: name, item, stocks: snapshot.rows } : null;
    },
    dispose() { request?.abort(); texture.dispose(); },
  };
}

export function buildMarketWindows(
  scene: THREE.Scene,
  onStatus: (s: string) => void,
  initial: WaveMarket,
  renderer?: THREE.WebGLRenderer,
) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;

  const hoverRectUniform = new THREE.Vector4(0, 0, 0, 0);
  const hoverUvUniform = new THREE.Vector2(0.5, 0.5);
  let targetHoverStrength = 0;
  let currentHoverStrength = 0;
  const targetHoverUv = new THREE.Vector2(0.5, 0.5);

  const geometry = new THREE.PlaneGeometry(panelWidth, panelHeight);

  // Layer 2 (Main): Linear-decoded Transparent OLED Canvas Material
  const mainMaterial = new THREE.ShaderMaterial({
    vertexShader: GLASS_VERT,
    fragmentShader: OLED_DISPLAY_FRAG,
    uniforms: {
      uMap: { value: texture },
      uTime: { value: 0 },
      uAspect: { value: ASPECT },
      uHoverRect: { value: hoverRectUniform },
      uHoverStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });

  // Layer 1 (Rear, -2.6cm Z): Physical glass depth & frosted midnight-sapphire backplane
  const backMaterial = new THREE.ShaderMaterial({
    vertexShader: GLASS_VERT,
    fragmentShader: BACK_GLASS_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uAspect: { value: ASPECT },
    },
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });

  // Layer 3 (Front, +0.8cm Z): Additive optical aurora caustics, moonlight sweep, HDR edge-light & corner prisms
  const frontMaterial = new THREE.ShaderMaterial({
    vertexShader: GLASS_VERT,
    fragmentShader: FRONT_OPTICS_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uAspect: { value: ASPECT },
      uHoverUv: { value: hoverUvUniform },
      uHoverRect: { value: hoverRectUniform },
      uHoverStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const mesh = new THREE.Mesh(geometry, mainMaterial);
  mesh.name = "Wave Zone panoramic LED";
  mesh.position.set(0, panelCenter(1), panelZ);
  mesh.renderOrder = 4;

  const backMesh = new THREE.Mesh(geometry, backMaterial);
  backMesh.name = "Wave Zone LED crystal backplane";
  backMesh.position.z = -0.026;
  backMesh.renderOrder = 3;
  mesh.add(backMesh);

  const frontMesh = new THREE.Mesh(geometry, frontMaterial);
  frontMesh.name = "Wave Zone LED optical sheen";
  frontMesh.position.z = 0.008;
  frontMesh.renderOrder = 5;
  mesh.add(frontMesh);

  scene.add(mesh);

  const cache = new Map<WaveMarket, MarketSnapshot>();
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  let market = initial, request: AbortController | undefined, disposed = false;
  let indices: WaveIndexQuote[] = [], indexKey = "";
  let layout: ReturnType<typeof drawPanel> = Object.assign([], { zones: [] });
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
      const snapshot = await loadSnapshot(selected, controller.signal);
      if (disposed || controller.signal.aborted) return;
      cache.set(selected.name, snapshot);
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
    /** The live board canvas, also carried by the atrium's holographic ring. */
    texture,
    update(elapsed: number) {
      if (!mesh.visible) return;
      backMaterial.uniforms.uTime.value = elapsed;
      mainMaterial.uniforms.uTime.value = elapsed;
      frontMaterial.uniforms.uTime.value = elapsed;
      currentHoverStrength += (targetHoverStrength - currentHoverStrength) * 0.16;
      if (currentHoverStrength < 0.002 && targetHoverStrength === 0) currentHoverStrength = 0;
      hoverUvUniform.lerp(targetHoverUv, 0.24);
      mainMaterial.uniforms.uHoverStrength.value = currentHoverStrength;
      frontMaterial.uniforms.uHoverStrength.value = currentHoverStrength;
    },
    hover(camera: THREE.Camera, x: number, y: number): boolean {
      if (!mesh.visible) {
        targetHoverStrength = 0;
        return false;
      }
      ray.setFromCamera(pointer.set(x, y), camera);
      const uv = ray.intersectObject(mesh, false)[0]?.uv;
      if (!uv) {
        targetHoverStrength = 0;
        return false;
      }
      targetHoverUv.copy(uv);
      targetHoverStrength = 1;
      const px = uv.x * WIDTH, py = (1 - uv.y) * HEIGHT;
      const cell = layout.find(r => px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h);
      if (cell) {
        hoverRectUniform.set(
          cell.x / WIDTH,
          1 - (cell.y + cell.h) / HEIGHT,
          (cell.x + cell.w) / WIDTH,
          1 - cell.y / HEIGHT,
        );
        return true;
      }
      hoverRectUniform.set(0, 0, 0, 0);
      return false;
    },
    clearHover() {
      targetHoverStrength = 0;
    },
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
      hoverRectUniform.set(0, 0, 0, 0);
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
      else {
        cancel();
        targetHoverStrength = 0;
        currentHoverStrength = 0;
      }
    },
    setDisplayScale(scale: number) {
      mesh.scale.set(scale, scale, 1);
      mesh.position.y = panelCenter(scale);
    },
    dispose() {
      disposed = true;
      stop();
      cancel();
      scene.remove(mesh);
      mainMaterial.dispose();
      backMaterial.dispose();
      frontMaterial.dispose();
      texture.dispose();
      geometry.dispose();
    },
  };
}
