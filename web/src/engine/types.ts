// What game and menu code can use. The real thing is GameEngine; tests supply a stand-in.

import type { Drawing } from "../gl/drawing.ts";
import type { Font } from "../gl/font.ts";
import type { Mesh } from "../gl/mesh.ts";
import type { Ini } from "./ini.ts";
import type { Controls } from "../game/player.ts";
import type { SongLibrary } from "../song/library.ts";
import type { HighScores } from "../song/scores.ts";
import type { Config } from "./config.ts";
import type { View } from "./view.ts";

/** Keys are KeyboardEvent.code values ("KeyA", "F1"), or "Pad0:B3" and the like for gamepads. */
export interface KeyListener {
  /** Return true to stop the key from reaching anything underneath. `text` is the typed character, if any. */
  keyPressed(key: string, text: string): boolean | void;
  keyReleased?(key: string): boolean | void;
}

export interface Sound {
  play(loops?: number): void;
  stop(): void;
  setVolume(volume: number): void;
  fadeout(ms: number): void;
}

export interface InputLike {
  /** Menu controls. Scenes that are played keep their own. */
  controls: Controls;
  reloadControls(): void;
  addKeyListener(listener: KeyListener, priority?: boolean): void;
  removeKeyListener(listener: KeyListener): void;
  enableKeyRepeat(): void;
  disableKeyRepeat(): void;
  getKeyName(key: string): string;
  /** Brings up the on-screen keyboard on touch devices while text is being entered. */
  setTextEntry?(text: string | null, onChange?: (text: string) => void): void;
}

export interface Data {
  font: Font;
  bigFont: Font;
  loadingImage: Drawing;
  acceptSound: Sound;
  cancelSound: Sound;
  startSound: Sound;
  /** Picked at random each time. */
  readonly selectSound: Sound;
  readonly screwUpSound: Sound;
}

export interface Engine {
  readonly config: Config;
  readonly view: View;
  readonly input: InputLike;
  readonly data: Data;
  readonly songs: SongLibrary;
  readonly scores: HighScores;
  /** Milliseconds. While a key press is being handled, this is the moment it was pressed. */
  readonly time: number;
  /** A fresh Drawing of a preloaded picture, by file name without extension. */
  drawing(name: string): Drawing;
  mesh(name: string): Mesh;
  ini(name: string): Ini;
  sound(name: string): Promise<Sound>;
  /** Start the game afresh, to pick up settings that are only read at startup. */
  restart?(): void;
}

/** Custom pictures that stand in for control characters in the fonts. */
export const STAR1 = "\x10", STAR2 = "\x11", LEFT_ARROW = "\x12", RIGHT_ARROW = "\x13", BALL1 = "\x14", BALL2 = "\x15";

export const isReturn = (key: string) => key === "Enter" || key === "NumpadEnter";
