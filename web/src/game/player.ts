// The player and their controls (original: src/Player.py).

import type { Config } from "../engine/config.ts";
import { difficulties, type Difficulty } from "../song/song.ts";

export const LEFT = 0x1, RIGHT = 0x2, UP = 0x4, DOWN = 0x8, ACTION1 = 0x10, ACTION2 = 0x20;
export const KEY1 = 0x40, KEY2 = 0x80, KEY3 = 0x100, KEY4 = 0x200, KEY5 = 0x400, CANCEL = 0x800;
export const KEYS = [KEY1, KEY2, KEY3, KEY4, KEY5];

const mapping: [string, number][] = [
  ["key_left", LEFT], ["key_right", RIGHT], ["key_up", UP], ["key_down", DOWN], ["key_action1", ACTION1], ["key_action2", ACTION2],
  ["key_1", KEY1], ["key_2", KEY2], ["key_3", KEY3], ["key_4", KEY4], ["key_5", KEY5], ["key_cancel", CANCEL],
];

export class Controls {
  flags = 0;
  private readonly map = new Map<string, number>();
  private readonly held = new Map<number, Set<string>>();

  /**
   * @param playing  Also accept the number keys as frets. Only for playing: in menus fret 1 means
   *                 accept and fret 2 cancel, which would get in the way of typing numbers.
   */
  constructor(config: Config, playing = false) {
    if (playing) KEYS.forEach((k, i) => { this.map.set(`Digit${i + 1}`, k); this.map.set(`Numpad${i + 1}`, k); });
    for (const [name, control] of mapping) this.map.set(config.get<string>("player", name), control);
  }

  getMapping(key: string): number | undefined { return this.map.get(key); }

  keyPressed(key: string): number | undefined {
    const c = this.map.get(key);
    if (c === undefined) return undefined;
    let held = this.held.get(c);
    if (!held) this.held.set(c, (held = new Set()));
    held.add(key);
    this.toggle(c, true);
    return c;
  }
  /** Returns the control if this released it, i.e. no other key is still holding it down. */
  keyReleased(key: string): number | undefined {
    const c = this.map.get(key);
    if (c === undefined) return undefined;
    const held = this.held.get(c);
    held?.delete(key);
    if (held?.size) return undefined;
    this.toggle(c, false);
    return c;
  }
  toggle(control: number, state: boolean) { this.flags = state ? this.flags | control : this.flags & ~control; }
  getState(control: number) { return (this.flags & control) !== 0; }
  releaseAll() { this.flags = 0; this.held.clear(); }
}

export class Player {
  score = 0;
  notesHit = 0;
  longestStreak = 0;
  cheating = false;
  private _streak = 0;

  constructor(private readonly config: Config) {}

  reset() { this.score = this._streak = this.notesHit = this.longestStreak = 0; this.cheating = false; }

  get name() { return this.config.get<string>("player", "name"); }
  set name(v: string) { this.config.set("player", "name", v); }
  get difficulty(): Difficulty { return difficulties[this.config.get<number>("player", "difficulty")] ?? difficulties[2]; }
  set difficulty(d: Difficulty) { this.config.set("player", "difficulty", d.id); }

  get streak() { return this._streak; }
  set streak(v: number) { this._streak = v; this.longestStreak = Math.max(v, this.longestStreak); }

  addScore(score: number) { this.score += score * this.getScoreMultiplier(); }
  getScoreMultiplier() { return Math.min(4, Math.floor(this._streak / 10) + 1); }
}
