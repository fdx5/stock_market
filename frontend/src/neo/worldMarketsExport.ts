import { drawMapExportFooter, loadImage, MAP_EXPORT_FOOTER_HEIGHT, truncateToWidth } from "../components/mapExport";
import { TILE_FONT_FAMILY } from "../mapTile";
import { indexReturn, number, signed, type BoardPeriod, type IndexRow } from "./worldMarketModel";

/* PNG of the 세계 지수 시세판 as the reader has it set (period, region filter and
 * sort), for the page's 이미지 다운로드 / 카카오톡 공유 — the same export the maps
 * offer (useMapExport). Drawn on a canvas from the row data, not a DOM screenshot, so
 * it looks the same on every device. Like the map exports it always uses the night
 * palette; US indices take the US colours (rise green, fall red), the rest rise red,
 * fall blue, as on the page. */

const BG = "#0b070e";
const PANEL = "#19111e";
const EDGE = "#2a3442";
const TEXT = "#f8f6f1";
const MUTED = "#a594af";
const FLAT = "#baafc1";
const KR_TONE = { up: "#ff6c83", down: "#64aaff" };
const US_TONE = { up: "#3ddc84", down: "#ff5a6a" };

const WIDTH = 1200;
const PAD = 28;
const COLUMNS = 5;
const GAP = 10;
const TILE_H = 112;
const HEAD_H = 118;
const GROUP_HEAD_H = 34;

export type ExportGroup = { name: string | null; rows: IndexRow[] };

function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** `color` mixed into `base` at `share` (0-1), like CSS color-mix in srgb. */
function mix(color: string, base: string, share: number): string {
  const a = hexToRgb(color), b = hexToRgb(base);
  return `rgb(${a.map((v, i) => Math.round(v * share + b[i] * (1 - share))).join(",")})`;
}

function toneColor(row: IndexRow, value: number | null | undefined): string {
  if (value == null || value === 0) return FLAT;
  const palette = row.market.code === "US" ? US_TONE : KR_TONE;
  return value > 0 ? palette.up : palette.down;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function sparkline(ctx: CanvasRenderingContext2D, row: IndexRow, x: number, y: number, w: number, h: number) {
  const values = (row.quote?.points ?? []).slice(-20).map(point => point.close);
  if (values.length < 2) return;
  const low = Math.min(...values), high = Math.max(...values);
  const at = (value: number, i: number): [number, number] =>
    [x + (w * i) / (values.length - 1), high === low ? y + h / 2 : y + h - (h * (value - low)) / (high - low)];
  ctx.save();
  ctx.strokeStyle = toneColor(row, values[values.length - 1] - values[0]);
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.beginPath();
  values.forEach((value, i) => {
    const [px, py] = at(value, i);
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  });
  ctx.stroke();
  ctx.restore();
}

export async function renderWorldBoardPng(groups: ExportGroup[], period: BoardPeriod, periodLabel: string): Promise<Blob | null> {
  const visible = groups.filter(group => group.rows.length);
  const rows = visible.flatMap(group => group.rows);
  if (!rows.length) return null;

  const tileW = (WIDTH - PAD * 2 - GAP * (COLUMNS - 1)) / COLUMNS;
  const bodyH = visible.reduce((sum, group) =>
    sum + (group.name ? GROUP_HEAD_H : 0) + Math.ceil(group.rows.length / COLUMNS) * (TILE_H + GAP) + 8, 0);
  const height = HEAD_H + bodyH + PAD - 8;

  const flags = new Map<string, HTMLImageElement | null>();
  await Promise.all([...new Set(rows.map(row => row.market.code))].map(async code => {
    flags.set(code, await loadImage(`/img/world-flags/${code.toLowerCase()}.svg`));
  }));

  const scale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 2);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * scale;
  canvas.height = (height + MAP_EXPORT_FOOTER_HEIGHT) * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, WIDTH, height + MAP_EXPORT_FOOTER_HEIGHT);
  ctx.textBaseline = "alphabetic";

  // Header: title, basis and time, and the up/flat/down count of what is drawn.
  const now = new Date().toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  ctx.fillStyle = "#bf85ff";
  ctx.font = `700 12px ${TILE_FONT_FAMILY}`;
  ctx.fillText("GLOBAL MARKETS", PAD, PAD + 10);
  ctx.fillStyle = TEXT;
  ctx.font = `800 30px ${TILE_FONT_FAMILY}`;
  ctx.fillText("세계 지수 시세판", PAD, PAD + 48);
  ctx.fillStyle = MUTED;
  ctx.font = `500 14px ${TILE_FONT_FAMILY}`;
  ctx.fillText(`${periodLabel} 등락률 · ${now} KST 기준 · ${rows.length}개 지수`, PAD, PAD + 76);

  const moves = rows.map(row => (row.quote?.stale ? null : indexReturn(row.quote, period))).filter((v): v is number => v != null);
  const counts: [string, number, string][] = [
    ["상승", moves.filter(v => v > 0).length, KR_TONE.up],
    ["보합", moves.filter(v => v === 0).length, FLAT],
    ["하락", moves.filter(v => v < 0).length, KR_TONE.down],
  ];
  ctx.textAlign = "right";
  let cx = WIDTH - PAD;
  for (const [label, count, color] of [...counts].reverse()) {
    ctx.font = `600 13px ${TILE_FONT_FAMILY}`;
    ctx.fillStyle = MUTED;
    ctx.fillText(label, cx, PAD + 76);
    cx -= ctx.measureText(label).width + 6;
    ctx.font = `800 26px ${TILE_FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.fillText(String(count), cx, PAD + 76);
    cx -= ctx.measureText(String(count)).width + 22;
  }
  ctx.textAlign = "left";

  let y = HEAD_H;
  for (const group of visible) {
    if (group.name) {
      ctx.fillStyle = TEXT;
      ctx.font = `700 15px ${TILE_FONT_FAMILY}`;
      ctx.fillText(group.name, PAD, y + 20);
      const w = ctx.measureText(group.name).width;
      ctx.fillStyle = MUTED;
      ctx.font = `600 12px ${TILE_FONT_FAMILY}`;
      ctx.fillText(String(group.rows.length), PAD + w + 8, y + 20);
      y += GROUP_HEAD_H;
    }
    group.rows.forEach((row, i) => {
      const x = PAD + (i % COLUMNS) * (tileW + GAP);
      const top = y + Math.floor(i / COLUMNS) * (TILE_H + GAP);
      const value = indexReturn(row.quote, period);
      const color = toneColor(row, value);
      // Same heat as the page's card: stronger tint for a bigger move.
      const strength = value == null ? 0 : Math.min(32, 6 + Math.abs(value) * (period === 1 ? 8 : 3)) / 100;
      const fill = ctx.createLinearGradient(x, top, x + tileW, top + TILE_H);
      fill.addColorStop(0, value == null || value === 0 ? PANEL : mix(color, PANEL, strength));
      fill.addColorStop(1, PANEL);
      roundRect(ctx, x, top, tileW, TILE_H, 10);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = value == null || value === 0 ? EDGE : mix(color, EDGE, 0.29);
      ctx.lineWidth = 1;
      ctx.stroke();

      const inner = tileW - 28;
      const flag = flags.get(row.market.code);
      if (flag) ctx.drawImage(flag, x + 14, top + 13, 18, 12);
      ctx.fillStyle = MUTED;
      ctx.font = `600 12px ${TILE_FONT_FAMILY}`;
      ctx.fillText(truncateToWidth(ctx, row.market.name, inner - 24), x + 14 + (flag ? 24 : 0), top + 24);
      ctx.fillStyle = TEXT;
      ctx.font = `750 16px ${TILE_FONT_FAMILY}`;
      ctx.fillText(truncateToWidth(ctx, row.label, inner), x + 14, top + 48);
      ctx.fillStyle = value == null ? MUTED : color;
      ctx.font = `800 23px ${TILE_FONT_FAMILY}`;
      ctx.fillText(value == null ? "—" : signed(value), x + 14, top + 80);
      ctx.fillStyle = MUTED;
      ctx.font = `500 12px ${TILE_FONT_FAMILY}`;
      ctx.fillText(`${number(row.quote?.close)} pt`, x + 14, top + 100);
      sparkline(ctx, row, x + tileW - 82, top + 64, 68, 26);
    });
    y += Math.ceil(group.rows.length / COLUMNS) * (TILE_H + GAP) + 8;
  }

  drawMapExportFooter(ctx, WIDTH, height, BG, TEXT, TILE_FONT_FAMILY);
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
}
