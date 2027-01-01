// Settings (original: src/Config.py and the Config.define calls spread over the code).

import { _ } from "./language.ts";

export type Value = string | number | boolean;
interface Option { default: Value; text?: string; options?: () => [Value, string][] }

const yesNo = (): [Value, string][] => [[false, _("No")], [true, _("Yes")]];
// The labels really do go 0..8, 10, 11
const volumes = (): [Value, string][] => Array.from({ length: 11 }, (_x, i) => [i / 10, `${String(Math.floor((i * 10) / 9)).padStart(2, "0")}/10`]);
const range = (from: number, to: number, step: number, label: (n: number) => string): [Value, string][] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_x, i) => [from + i * step, label(from + i * step)]);

export const definitions: Record<string, Record<string, Option>> = {
  player: {
    key_left: { default: "ArrowLeft", text: "Move left" },
    key_right: { default: "ArrowRight", text: "Move right" },
    key_up: { default: "ArrowUp", text: "Move up" },
    key_down: { default: "ArrowDown", text: "Move down" },
    key_action1: { default: "Enter", text: "Pick" },
    key_action2: { default: "ShiftRight", text: "Secondary Pick" },
    key_1: { default: "F1", text: "Fret #1" },
    key_2: { default: "F2", text: "Fret #2" },
    key_3: { default: "F3", text: "Fret #3" },
    key_4: { default: "F4", text: "Fret #4" },
    key_5: { default: "F5", text: "Fret #5" },
    key_cancel: { default: "Escape", text: "Cancel" },
    name: { default: "" },
    difficulty: { default: 2 },
  },
  game: {
    language: { default: "", text: "Language" },
    leftymode: { default: false, text: "Lefty mode", options: yesNo },
    tapping: { default: true, text: "Tappable notes", options: yesNo },
    compactlist: { default: false, text: "Compact song list", options: yesNo },
    autopreview: { default: true, text: "Song auto preview", options: yesNo },
    artistsort: { default: false, text: "Sort by artist", options: yesNo },
    touchmode: { default: "tap", text: "Touch controls", options: () => [["tap", _("Tap the frets")], ["pick", _("Frets and pick")]] },
    selected_library: { default: "" },
    selected_song: { default: "" },
  },
  video: {
    fontscale: { default: 1, text: "Text scale", options: () => range(50, 250, 10, (n) => `${n}%`).map(([n, l]) => [(n as number) / 100, l]) },
  },
  audio: {
    // The original's default was 100, to make up for its audio buffering. The port measures that instead.
    delay: { default: 0, text: "A/V delay", options: () => range(-200, 300, 5, String) },
    screwupvol: { default: 0.25, text: "Screw Up Sounds", options: () => [[0, _("Off")], [0.25, _("Quiet")], [0.5, _("Loud")], [1, _("Painful")]] },
    guitarvol: { default: 1, text: "Guitar Volume", options: volumes },
    songvol: { default: 1, text: "Song Volume", options: volumes },
    rhythmvol: { default: 1, text: "Rhythm Volume", options: volumes },
  },
  mods: {},
};

export const defineMod = (name: string) => {
  definitions.mods[`mod_${name}`] = { default: false, text: name, options: () => [[false, _("Off")], [true, _("On")]] };
};

export interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void }

export class Config {
  private values: Record<string, Value> = {};
  constructor(private readonly store: Store | null, private readonly key = "fretsonfire.config") {
    try {
      const saved = JSON.parse(store?.getItem(key) ?? "{}");
      if (saved && typeof saved === "object") this.values = saved;
    } catch { /* start with the defaults */ }
  }

  get<T extends Value>(section: string, option: string): T {
    const def = definitions[section]?.[option];
    if (!def) throw new Error(`Config key ${section}.${option} not defined`);
    const v = this.values[`${section}.${option}`];
    return (typeof v === typeof def.default ? v : def.default) as T;
  }
  set(section: string, option: string, value: Value) {
    this.values[`${section}.${option}`] = value;
    try { this.store?.setItem(this.key, JSON.stringify(this.values)); }
    catch { /* private browsing or full storage: keep the setting for this visit */ }
  }
}
