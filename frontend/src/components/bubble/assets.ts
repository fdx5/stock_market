import * as THREE from "three";
import { usLogoUrl } from "../../prediction";
import { cdn } from "../../staticCdn";
import { gitSources } from "../../gitAssets";

/* Logos, palettes and name labels for the 증시버블 spheres. Everything here is
 * drawn once per company (and redrawn only when its quote changes), then handed to
 * WebGL as a texture — nothing is laid out by the browser per frame. */

// For the top Nasdaq names, use the pinned Git files even when the API is
// unavailable. Additional 128px marks use the app's existing logo provider:
// https://companiesmarketcap.com/img/company-logos/128/{symbol}.webp
const extraLogos = new Set(["AAPL", "AMZN", "WMT", "ASML", "COST", "CSCO", "PLTR", "PANW"]);
const logos = new Map<string, Promise<HTMLImageElement | null>>();
const logoPaletteCache = new Map<string, Promise<[string, string]>>();

function localLogo(code: string) {
  if (code === "ANT") return "/img/ticker/anthropic.webp";
  if (code === "SKHY") return "/img/ticker/skhynix.webp";
  return extraLogos.has(code) ? `/img/ticker/${code.toLowerCase()}.webp` : usLogoUrl(code);
}

// One decoded image feeds both the WebGL texture and the colour sampler.
// Leave white strokes intact, especially for white-on-dark wordmarks.
export function loadBubbleLogo(src: string, code: string): Promise<HTMLImageElement | null> {
  const cached = logos.get(src);
  if (cached) return cached;
  const request = new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    const bundled = src.startsWith("/api/market/us-logo/") ? localLogo(code) : null;
    image.crossOrigin = "anonymous";
    const asset = bundled || src;
    const sources = asset.startsWith("/img/ticker/") ? gitSources(cdn(asset)) : [asset];
    if (bundled) sources.push(src);
    image.onload = () => resolve(image);
    image.onerror = () => {
      if (sources.length) {
        image.src = sources.shift()!;
        return;
      }
      // Let a later market switch retry a transient failure.
      logos.delete(src);
      logoPaletteCache.delete(src);
      resolve(null);
    };
    image.src = sources.shift()!;
  });
  logos.set(src, request);
  return request;
}

/** The logo's dominant hue, as a light and a deep shade — the glass is tinted with it. */
export function logoPalette(src: string, code: string): Promise<[string, string]> {
  const cached = logoPaletteCache.get(src);
  if (cached) return cached;
  const request = loadBubbleLogo(src, code).then<[string, string]>((image) => {
    if (!image) return ["#a9bfd2", "#58748d"];
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 40;
      canvas.height = 40;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no canvas");
      ctx.drawImage(image, 0, 0, 40, 40);
      const data = ctx.getImageData(0, 0, 40, 40).data;
      const bins = Array.from({ length: 18 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
      const c = new THREE.Color();
      const hsl = { h: 0, s: 0, l: 0 };
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 70) continue;
        const r = data[i],
          g = data[i + 1],
          b = data[i + 2];
        const hi = Math.max(r, g, b),
          lo = Math.min(r, g, b);
        if (hi - lo < 14) continue;
        c.setRGB(r / 255, g / 255, b / 255);
        c.getHSL(hsl);
        const bin = bins[Math.min(17, Math.floor(hsl.h * 18))];
        const w = (data[i + 3] / 255) * (0.35 + hsl.s) * (1 - Math.abs(hsl.l - 0.5) * 0.55);
        bin.w += w;
        bin.r += r * w;
        bin.g += g * w;
        bin.b += b * w;
      }
      const top = bins.reduce((a, b) => (b.w > a.w ? b : a), bins[0]);
      if (top.w <= 1) return ["#8c8c8c", "#474747"];
      c.setRGB(top.r / top.w / 255, top.g / top.w / 255, top.b / top.w / 255).getHSL(hsl);
      // The pixel samples above are in sRGB. Preserve the logo hue
      // through the hex round trip, including neutral graphite logos.
      const sat = Math.min(0.97, Math.max(0.69, hsl.s * 1.08));
      const space = THREE.SRGBColorSpace;
      const light = new THREE.Color().setHSL(hsl.h, sat, 0.52, space);
      const deep = new THREE.Color().setHSL(hsl.h, sat, 0.28, space);
      return [`#${light.getHexString()}`, `#${deep.getHexString()}`];
    } catch {
      return ["#a9bfd2", "#58748d"];
    }
  });
  logoPaletteCache.set(src, request);
  return request;
}

/** A monogram for a company whose logo will not load. */
export function monogramCanvas(text: string, tint: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = tint;
  ctx.font = `800 ${text.length > 2 ? 78 : 104}px ${LABEL_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 136);
  return canvas;
}

export const LABEL_FONT = `"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif`;
export const LABEL_W = 640;
export const LABEL_H = 320;

export interface LabelData {
  rank: number;
  name: string;
  price: string;
  changePct: number;
  cap: string | null;
  /** Name and move only. */
  compact?: boolean;
  /** A US name: rise green, fall red. */
  us?: boolean;
}

// Draw once per quote. The shader projects the texture onto the inside
// of the droplet so neighbours can no longer cover a hanging label.
export function drawLabel(canvas: HTMLCanvasElement, d: LabelData): void {
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, LABEL_W, LABEL_H);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(1,3,14,.94)";
  ctx.shadowBlur = 7;
  const name = d.name;
  const size = d.compact ? 116 : 90;
  ctx.font = `750 ${size}px ${LABEL_FONT}`;
  ctx.fillStyle = "#f4fbff";
  if (d.compact && ctx.measureText(name).width > 790) {
    const split = Math.ceil(name.length / 2);
    ctx.font = `750 85px ${LABEL_FONT}`;
    ctx.fillText(name.slice(0,split), 320, 45, 530);
    ctx.fillText(name.slice(split), 320, 130, 566);
  } else {
    ctx.fillText(name, 320, d.compact ? 80 : 55, 586);
  }
  const positive = d.changePct > 0.04,
    negative = d.changePct < -0.04;
  const signed = (positive ? "+" : negative ? "−" : "") + Math.abs(d.changePct).toFixed(2) + "%";
  ctx.font = `780 ${d.compact ? 108 : 90}px ${LABEL_FONT}`;
  ctx.fillStyle = positive ? (d.us ? "#76ffba" : "#ff8c9f") : negative ? (d.us ? "#ff8c9f" : "#81c6ff") : "#c9daeb";
  ctx.fillText(signed, 320, d.compact ? 229 : 161, 522);
  if (!d.compact) {
    ctx.fillStyle = "#c6deec";
    ctx.font = `650 64px ${LABEL_FONT}`;
    ctx.fillText(d.price, 320, 247, 425);
  }
}
