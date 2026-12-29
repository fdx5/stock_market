import { useSyncExternalStore } from "react";
import { getTone, isNeoDesign, subscribeDesignSettings } from "./neo/settings";

export type ThemeMode = "dark" | "light";

export interface ThemeColors {
  surface: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  gridline: string;
  baseline: string;
  up: string;
  down: string;
  blue: string;
  aqua: string;
  yellow: string;
  violet: string;
  good: string;
  critical: string;
  /** Stable categorical colors; chart legends and source tables carry identity as well. */
  series: string[];
}

const DARK: ThemeColors = {
  surface: "#1a1a19", textPrimary: "#ffffff", textSecondary: "#c3c2b7", textMuted: "#898781",
  gridline: "#2c2c2a", baseline: "#383835", up: "#e66767", down: "#3987e5",
  blue: "#3987e5", aqua: "#199e70", yellow: "#c98500", violet: "#9085e9", good: "#0ca30c", critical: "#d03b3b",
  series: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9"],
};
const NEO: ThemeColors = {
  surface: "#083d40", textPrimary: "#f2fff9", textSecondary: "#c2e7e2", textMuted: "#a3cac6",
  gridline: "#235257", baseline: "#6ba6a4", up: "#ff947f", down: "#78bcff",
  blue: "#78bcff", aqua: "#59e0c6", yellow: "#d5fa92", violet: "#b3b4ff", good: "#65ebc3", critical: "#ff947f",
  series: ["#78bcff", "#ff947f", "#5de5c1", "#d5fa92", "#f598ce", "#ffc268", "#b3b4ff"],
};
// Match the light chart surfaces and signals to the shared neoLight.css tokens.
const NEO_LIGHT: ThemeColors = {
  surface: "#edf8f5", textPrimary: "#0c3134", textSecondary: "#204f51", textMuted: "#396469",
  gridline: "#c0d9d5", baseline: "#5d8985", up: "#a42946", down: "#21579f",
  blue: "#21579f", aqua: "#30664f", yellow: "#765315", violet: "#653c9e", good: "#30664f", critical: "#a42946",
  series: ["#21579f", "#a53b35", "#30664f", "#765315", "#9b397d", "#5e556e", "#653c9e"],
};
// A single dark appearance. Stored former light-mode preferences are left intact,
// but no longer control the UI. Presentation never mutates saved user data.
const listeners = new Set<() => void>();
function applyDomAttribute() {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getTone() === "light" ? "#d9ece9" : isNeoDesign() ? "#062e32" : "#0d0d0d");
}
applyDomAttribute();
export function getThemeMode(): ThemeMode { return "dark"; }
export function syncThemeForPath(_path: string): void { applyDomAttribute(); }
function subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useThemeMode(): ThemeMode { return useSyncExternalStore(subscribe, getThemeMode, getThemeMode); }
export function getThemeColors(): ThemeColors { return isNeoDesign() ? getTone() === "light" ? NEO_LIGHT : NEO : DARK; }
export function watchTheme(callback: (colors: ThemeColors) => void): () => void { return subscribe(() => callback(getThemeColors())); }
subscribeDesignSettings(() => { applyDomAttribute(); listeners.forEach(listener => listener()); });
