// Stand-ins for the browser, matching the ones the original was recorded with (reference/record.py).

import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { Config } from "../src/engine/config.ts";
import { Ini } from "../src/engine/ini.ts";
import type { Engine, InputLike, KeyListener, Sound } from "../src/engine/types.ts";
import { View } from "../src/engine/view.ts";
import { Controls } from "../src/game/player.ts";
import { Drawing } from "../src/gl/drawing.ts";
import { Font, type GlyphSource } from "../src/gl/font.ts";
import { gl, VERTEX_SIZE, type Backend, type DrawState, type Texture } from "../src/gl/gl1.ts";
import { Mesh } from "../src/gl/mesh.ts";
import { SongLibrary, type SongStore } from "../src/song/library.ts";
import { HighScores } from "../src/song/scores.ts";
import type { SongAudio } from "../src/song/song.ts";

export const dataDir = new URL("../../data/", import.meta.url);
export const fixture = (name: string) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8"));

export type Item = Record<string, any>;

export class Recorder implements Backend {
  items: Item[] = [];
  private state(s: DrawState) {
    return { tex: s.texture?.name ?? null, blend: s.blend ? [...s.blend] : null, depth: +s.depth, mask: +s.depthMask };
  }
  clear() {}
  primitives(mode: string, vertices: Float32Array, count: number, state: DrawState) {
    const v = Array.from({ length: count }, (_x, i) => [...vertices.subarray(i * VERTEX_SIZE, (i + 1) * VERTEX_SIZE)]);
    this.items.push({ mode, v, ...this.state(state) });
  }
  mesh(d: Parameters<Backend["mesh"]>[0], state: DrawState) {
    this.items.push({ mesh: d.mesh.name, node: d.node.name || null, color: [...d.color], m: [...d.mvp], mv: [...d.modelview], normalize: +d.normalize, ...this.state(state) });
  }
}

const metrics: GlyphSource = {
  height: 30, lineSpacing: 30,
  width: (ch) => 10 + (ch.codePointAt(0)! % 7),
  glyph: () => { throw new Error("not drawn in tests"); },
};
class RecordingFont extends Font {
  constructor(private readonly name: string, private readonly recorder: Recorder) { super(metrics); }
  override render(text: string, pos: readonly [number, number] = [0, 0], scale = 0.002) {
    const p = [[0, 0], [1, 0], [0, 1]].map(([dx, dy]) => gl.project(pos[0] + dx, pos[1] + dy).slice(0, 2));
    this.recorder.items.push({ text, font: this.name, scale, p, color: [...gl.currentColor] });
  }
}
class RecordingMesh extends Mesh {
  constructor(name: string) { super(name, { light: null, nodes: [] }); }
  override render(nodeName?: string) { gl.drawMesh(this, { name: nodeName ?? "", vertices: new Float32Array() }); }
}

export const clock = { now: 0 };

export class FakeAudio implements SongAudio {
  length = 1e9;
  volumes: Record<string, number> = {};
  log: string[] = [];
  private startedAt: number | null = null;
  constructor(readonly stems: string[] = ["song", "guitar"]) {}
  play(at: number) { this.startedAt = clock.now; this.log.push(`play ${at}`); }
  pause() { this.log.push("pause"); }
  unpause() { this.log.push("unpause"); }
  stop() { this.startedAt = null; }
  fadeout() { this.startedAt = null; }
  getPosition() { return this.startedAt === null ? 0 : clock.now - this.startedAt; }
  isPlaying() { return this.startedAt !== null && clock.now - this.startedAt < this.length; }
  hasStem(s: string) { return this.stems.includes(s); }
  setVolume(s: string, v: number) { this.volumes[s] = v; }
  dispose() { this.startedAt = null; }
}

export class FakeInput implements InputLike {
  listeners: KeyListener[] = [];
  controls: Controls;
  constructor(private readonly config: Config) { this.controls = new Controls(config); }
  reloadControls() { this.controls = new Controls(this.config); }
  addKeyListener(l: KeyListener, priority = false) { if (!this.listeners.includes(l)) priority ? this.listeners.unshift(l) : this.listeners.push(l); }
  removeKeyListener(l: KeyListener) { this.listeners = this.listeners.filter((x) => x !== l); }
  enableKeyRepeat() {}
  disableKeyRepeat() {}
  getKeyName(key: string) { return key.replace(/^Arrow/, ""); }
}

export function pngSize(file: URL): [number, number] {
  const d = readFileSync(file);
  return [d.readUInt32BE(16), d.readUInt32BE(20)];
}
const texture = (name: string): Texture => ({ name, pixelSize: pngSize(new URL(name, dataDir)) });

export interface FakeEngine extends Engine { recorder: Recorder; sounds: string[]; input: FakeInput; audio: FakeAudio }

/** Settings are given as section__option, as in the recorder. */
export function createEngine(settings: Record<string, string | number | boolean> = {}, stores: SongStore[] = [repoSongs()]): FakeEngine {
  clock.now = 0;
  const config = new Config(null);
  const defaults = { audio__delay: 0, player__name: "Player", game__autopreview: false, ...settings };
  for (const [k, v] of Object.entries(defaults)) { const [s, o] = k.split("__"); config.set(s, o, v); }
  const recorder = new Recorder();
  const sounds: string[] = [];
  const view = new View();
  const sound = (name: string): Sound => ({ play: () => void sounds.push(name), stop() {}, setVolume() {}, fadeout() {} });
  const audio = new FakeAudio();
  const engine: FakeEngine = {
    config, view, recorder, sounds, audio,
    input: new FakeInput(config),
    data: {
      font: new RecordingFont("font", recorder), bigFont: new RecordingFont("bigFont", recorder),
      loadingImage: new Drawing(texture("loading.png"), view.geometry),
      acceptSound: sound("accept"), cancelSound: sound("cancel"), startSound: sound("start"), selectSound: sound("select"), screwUpSound: sound("screwUp"),
    },
    songs: new SongLibrary(stores, { openAudio: async (stems) => { Object.assign(audio, { stems: Object.keys(stems) }); return audio; }, loadTexture: async (name) => ({ name, pixelSize: pngSize(new URL("star1.png", dataDir)) }) }),
    scores: new HighScores(null),
    get time() { return clock.now; },
    drawing: (name) => new Drawing(texture(`${name}.png`), view.geometry),
    mesh: (name) => new RecordingMesh(`${name}.dae`),
    ini: (name) => Ini.parse(readFileSync(new URL(name, dataDir), "latin1")),
    sound: async (name) => sound(name),
  };
  return engine;
}

/** The song folders of this repository, with the recorder's synthetic song added. */
export function repoSongs(ids = ["tutorial", "synthetic", "defy", "bangbang", "twibmpg"]): SongStore {
  return {
    own: false,
    list: async () => ids,
    read: async (id, file) => {
      if (id === "synthetic") {
        if (file === "notes.mid") return new Uint8Array(readFileSync(new URL("fixtures/synthetic.mid", import.meta.url)));
        if (file === "song.ini") return new TextEncoder().encode("[song]\nname = Synthetic\nartist = Test\ndelay = 20\ncassettecolor = #44aaff\n");
        return file === "guitar.ogg" || file === "song.ogg" ? new Uint8Array() : null;
      }
      try { return new Uint8Array(readFileSync(new URL(`songs/${id}/${file}`, dataDir))); } catch { return null; }
    },
  };
}

/** @param fresh  Start as the recorder's first frame did, before anything had turned blending on. */
export function draw(engine: FakeEngine, fn: () => void, fresh = false): Item[] {
  gl.backend = engine.recorder;
  engine.recorder.items = [];
  gl.reset();
  if (fresh) gl.disable("blend");
  fn();
  return engine.recorder.items;
}

const close = (a: unknown, b: unknown, tolerance: number): boolean => {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tolerance + Math.abs(b) * 2e-5;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i], tolerance));
  return a === b;
};
const brief = (i: Item | undefined) => (i ? JSON.stringify(i, (_k, v) => (typeof v === "number" ? Math.round(v * 1e4) / 1e4 : v)).slice(0, 420) : "nothing");

/**
 * Compare a drawing with the original's, item by item.
 * Colours are compared clamped, and an item that is fully transparent may differ in any way.
 */
export function expectDrawing(actual: Item[], expected: Item[], label: string, tolerance = 2e-4) {
  const n = Math.max(actual.length, expected.length);
  for (let i = 0; i < n; i++) {
    const a = actual[i], e = expected[i];
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(e ?? {})]);
    const bad = !a || !e ? ["missing"] : [...keys].filter((k) => !close(a[k], e[k], tolerance));
    if (bad.length) expect.fail(`${label}: item ${i} of ${expected.length} differs in ${bad.join(", ")}\n  port:     ${brief(a)}\n  original: ${brief(e)}`);
  }
}

const pygameKeys: Record<number, string> = {
  8: "Backspace", 9: "Tab", 13: "Enter", 27: "Escape", 32: "Space", 127: "Delete", 273: "ArrowUp", 274: "ArrowDown", 275: "ArrowRight",
  276: "ArrowLeft", 278: "Home", 280: "PageUp", 281: "PageDown", 282: "F1", 283: "F2", 284: "F3", 285: "F4", 286: "F5",
};
export const keyCode = (k: number) => pygameKeys[k] ?? `Key${String.fromCharCode(k).toUpperCase()}`;
