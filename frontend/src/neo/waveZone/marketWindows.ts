import * as THREE from "three";
import { api, type MarketMapItem, type MarketMapResponse } from "../../api/client";
import { startVisibilityAwareInterval } from "../../pollVisibility";
import { squarify } from "../../treemap";
import { hasReturn, quotePct } from "../marketQuote";

const WIDTH = 1280;
const HEIGHT = 688;
const FONT = '"Malgun Gothic", "Noto Sans KR", sans-serif';
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

export type MarketSelection = { market: string; code: string; name: string; change: string };

type PanelSpec = {
  name: string;
  x: number;
  limit: number;
  fetch: (signal: AbortSignal) => Promise<MarketMapResponse>;
};
const markets: PanelSpec[] = [
  { name: "KOSPI", x: -6.6, limit: 200, fetch: signal => api.marketMap(200, false, signal) },
  { name: "KOSDAQ", x: 0, limit: 200, fetch: signal => api.kosdaqMap(200, false, signal) },
  {
    name: "NASDAQ 100", x: 6.6, limit: 100,
    fetch: async signal => {
      // Ask for the complete roster. The public map appends comparison tiles
      // after the constituents, even when a constituent limit is specified.
      const response = await fetch("/api/market/nasdaq100-map?limit=103&fresh=false", { signal });
      if (!response.ok) throw new Error("NASDAQ map unavailable");
      return response.json();
    },
  },
];

function constituents(spec: PanelSpec, data: MarketMapResponse) {
  const unique = new Map<string, MarketMapItem>();
  for (const item of data.items) {
    if (!item.code || !Number.isFinite(item.marcap) || item.marcap <= 0) continue;
    if (spec.limit === 100 && (item.code === "SKHY" || "listed_on" in item)) continue;
    unique.set(item.code, item);
  }
  return Array.from(unique.values()).sort((a, b) => b.marcap - a.marcap).slice(0, spec.limit);
}

function drawPanel(ctx: CanvasRenderingContext2D, spec: PanelSpec, rows: MarketMapItem[], stamp: string, status: string) {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const ink = (text: string, x: number, y: number, px: number, color: string, weight = 500) => {
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  ctx.textAlign = "left";
  ink(spec.name, 12, 64, 60, "#e2fff8", 650);
  const basis = spec.limit === 100 ? "지수 비중" : "시가총액";
  ctx.textAlign = "right";
  ink(`${basis} 상위  ·  ${rows.length} / ${spec.limit} 종목`, WIDTH - 12, 58, 24, "#c6f3eb");
  ctx.fillStyle = "rgba(157,246,223,0.69)";
  ctx.fillRect(11, 83, WIDTH - 22, 2);

  const byCode = new Map(rows.map(item => [item.code, item]));
  const rects = squarify(rows.map(item => ({ id: item.code, value: item.marcap })), 11, 99, WIDTH - 22, HEIGHT - 166);
  for (const rect of rects) {
    const item = byCode.get(rect.id)!;
    const known = hasReturn(item);
    const pct = item.change_pct;
    const strength = Math.min(1, Math.sqrt(Math.abs(pct) / 4));
    // Red is up and blue is down, following the parent market maps.
    const tone = !known || pct === 0 ? "110,141,153" : pct > 0 ? "249,99,113" : "62,163,244";
    const alpha = known ? 0.22 + 0.31 * strength : 0.24;
    const x = Math.round(rect.x) + 1, y = Math.round(rect.y) + 1;
    const w = Math.max(0, Math.round(rect.x + rect.w) - x - 1), h = Math.max(0, Math.round(rect.y + rect.h) - y - 1);
    ctx.fillStyle = `rgba(${tone},${alpha})`;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = `rgba(${tone},0.82)`;
    ctx.fillRect(x, y, w, 1);
    if (w < 25 || h < 15) continue;
    ctx.textAlign = "center";
    let label = spec.limit === 100 ? item.code : item.name || item.code;
    const font = Math.min(36, Math.max(10, Math.floor(Math.min(h * 0.29, w * 0.22))));
    ctx.font = `600 ${font}px ${FONT}`;
    const available = w - 5;
    if (ctx.measureText(label).width > available) {
      let end = label.length - 1;
      while (end > 1 && ctx.measureText(label.slice(0, end) + "…").width > available) end--;
      label = label.slice(0, end) + "…";
    }
    const center = x + w / 2;
    const twoLines = h > 2.55 * font;
    const baseline = y + h / 2 + (twoLines ? -0.08 : 0.35) * font;
    if (ctx.measureText(label).width <= available) ink(label, center, baseline, font, "#f2fcff", 600);
    if (twoLines) {
      const change = known ? quotePct(pct) : "—";
      const size = Math.max(10, Math.floor(font * 0.76));
      ctx.font = `500 ${size}px ${FONT}`;
      if (ctx.measureText(change).width <= available) ink(change, center, baseline + font, size, "#ebf9ff");
    }
  }

  if (!rows.length) {
    ctx.textAlign = "center";
    ink(status, WIDTH / 2, HEIGHT / 2, 30, "#c6f3eb");
  }
  ctx.textAlign = "left";
  ink("상승", 15, HEIGHT - 20, 21, "#ff9baf");
  ink("하락", 85, HEIGHT - 20, 21, "#8dcaff");
  ink("보합·미확인", 155, HEIGHT - 20, 21, "#bacecf");
  ctx.textAlign = "right";
  ink([stamp, rows.length ? status : ""].filter(Boolean).join("   ·   "), WIDTH - 12, HEIGHT - 20, 20, "#cee9e6");
  return rects;
}

export function buildMarketWindows(scene: THREE.Scene, onStatus: (s: string) => void) {
  const group = new THREE.Group();
  group.name = "Wave Zone market glass";
  scene.add(group);
  const geometry = new THREE.PlaneGeometry(5.85, 5.85 * HEIGHT / WIDTH);
  const summaries = markets.map(() => "연결 중");
  let disposed = false;
  const panels = markets.map((spec, index) => {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d")!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(spec.x, 3.12, -5.94);
    mesh.renderOrder = 4;
    group.add(mesh);

    let busy: AbortController | undefined;
    let rows: MarketMapItem[] = [];
    let stamp = "";
    let layout: ReturnType<typeof drawPanel> = [];
    const paint = (status: string) => {
      layout = drawPanel(ctx, spec, rows, stamp, status);
      texture.needsUpdate = true;
    };
    paint("시세 연결 중");
    const refresh = async () => {
      if (disposed || busy || !group.visible || document.hidden) return;
      const controller = new AbortController();
      busy = controller;
      const timeout = window.setTimeout(() => controller.abort(), 18_000);
      try {
        const data = await spec.fetch(controller.signal);
        if (disposed) return;
        const next = constituents(spec, data);
        if (!next.length) throw new Error("Empty map");
        rows = next;
        const time = Date.parse(data.generated_at);
        stamp = Number.isFinite(time) ? "맵 생성 " + clock.format(time) + " KST" : "";
        const missing = rows.length < spec.limit;
        summaries[index] = rows.length + "/" + spec.limit;
        paint(missing ? "일부 종목 미수신" : "");
      } catch {
        if (disposed) return;
        summaries[index] = rows.length ? `${rows.length} · 갱신 지연` : "수신 대기";
        paint(rows.length ? "갱신 지연" : "시세 수신 대기");
      } finally {
        clearTimeout(timeout);
        busy = undefined;
        if (!disposed) onStatus(markets.map((m, i) => m.name + " " + summaries[i]).join("  ·  "));
      }
    };
    void refresh();
    const stop = startVisibilityAwareInterval(() => { void refresh(); }, 60_000);
    return {
      mesh,
      refresh,
      stockAt(uv: THREE.Vector2): MarketSelection | null {
        const x = uv.x * WIDTH, y = (1 - uv.y) * HEIGHT;
        const cell = layout.find(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
        const stock = cell && rows.find(row => row.code === cell.id);
        if (!stock) return null;
        return { market: spec.name, code: stock.code, name: stock.name, change: hasReturn(stock) ? quotePct(stock.change_pct) : "—" };
      },
      dispose() {
        stop();
        busy?.abort();
        material.dispose();
        texture.dispose();
      },
    };
  });
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const panes = panels.map(p => p.mesh);
  return {
    pick(camera: THREE.Camera, x: number, y: number) {
      if (disposed || !group.visible) return null;
      ray.setFromCamera(pointer.set(x,y), camera);
      const hit = ray.intersectObjects(panes, false)[0];
      if (!hit?.uv) return null;
      return panels[panels.findIndex(panel => panel.mesh === hit.object)].stockAt(hit.uv);
    },
    setEnabled(enabled: boolean) {
      if (group.visible === enabled || disposed) return;
      group.visible = enabled;
      if (enabled) for (const p of panels) void p.refresh();
    },
    dispose() {
      disposed = true;
      scene.remove(group);
      for (const p of panels) p.dispose();
      geometry.dispose();
    },
  };
}
