// Colours (original: src/Theme.py).

import type { Ini } from "../engine/ini.ts";
import { gl } from "../gl/gl1.ts";

export type Color = [number, number, number];

export function hexToColor(color: string): Color {
  if (color[0] !== "#") return [0, 0, 0];
  const hex = color.slice(1);
  const part = (s: string) => { const v = parseInt(s, 16); return Number.isNaN(v) ? 0 : v; };
  if (hex.length === 3) return [part(hex[0]) / 15, part(hex[1]) / 15, part(hex[2]) / 15];
  return [part(hex.slice(0, 2)) / 255, part(hex.slice(2, 4)) / 255, part(hex.slice(4, 6)) / 255];
}
export const isColor = (text: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text);
export const colorToHex = (c: Color) =>
  "#" + c.map((v) => Math.trunc(Math.min(1, Math.max(0, v)) * 255 + 1e-6).toString(16).padStart(2, "0")).join("");

export const theme = {
  backgroundColor: hexToColor("#330000"),
  baseColor: hexToColor("#FFFF80"),
  selectedColor: hexToColor("#FFBF00"),
  fretColors: ["#22FF22", "#FF2222", "#FFFF22", "#3333FF", "#FF22FF"].map(hexToColor),
};

export function openTheme(ini: Ini) {
  const read = (key: string, fallback: Color) => { const v = ini.get("theme", key); return v ? hexToColor(v) : fallback; };
  theme.backgroundColor = read("background_color", theme.backgroundColor);
  theme.baseColor = read("base_color", theme.baseColor);
  theme.selectedColor = read("selected_color", theme.selectedColor);
  theme.fretColors = theme.fretColors.map((c, i) => read(`fret${i}_color`, c));
}

export const setSelectedColor = (alpha = 1) => gl.color(...theme.selectedColor, alpha);
export const setBaseColor = (alpha = 1) => gl.color(...theme.baseColor, alpha);
