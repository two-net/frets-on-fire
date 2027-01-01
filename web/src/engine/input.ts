// Keyboard, gamepads and pointer (original: src/Input.py).

import { CANCEL, Controls, KEY1, KEY2 } from "../game/player.ts";
import type { Config } from "./config.ts";
import { isReturn, type InputLike, type KeyListener } from "./types.ts";

const REPEAT_DELAY = 300, REPEAT_INTERVAL = 30;
const AXIS_THRESHOLD = 0.8;
const MODIFIERS = /^(Control|Alt|Meta|Shift)/;

const keyNames: Record<string, string> = {
  Enter: "Return", NumpadEnter: "Enter", ShiftLeft: "Left shift", ShiftRight: "Right shift", ControlLeft: "Left ctrl", ControlRight: "Right ctrl",
  AltLeft: "Left alt", AltRight: "Right alt", MetaLeft: "Left meta", MetaRight: "Right meta", PageUp: "Page up", PageDown: "Page down",
  CapsLock: "Caps lock", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Backquote: "`",
  Backslash: "\\", Comma: ",", Period: ".", Slash: "/",
};
const hats = ["up", "up right", "right", "down right", "down", "down left", "left", "up left"];

/** The name of the direction an axis-style hat points in, if it is pushed. They report 8 steps from -1 to 1, and more than 1 at rest. */
const hatDirection = (value: number) => (Math.abs(value) > 1.05 ? undefined : hats[Math.round(((value + 1) * 7) / 2)]);

export function toggleFullscreen() {
  if (document.fullscreenElement) { void document.exitFullscreen(); return; }
  void document.documentElement.requestFullscreen?.().then(() => {
    // Where the browser allows it, Escape keeps working as a key of the game
    const { keyboard } = navigator as { keyboard?: { lock?(keys: string[]): Promise<void> } };
    void keyboard?.lock?.(["Escape"]).catch(() => {});
  }, () => {});
}

export class Input implements InputLike {
  controls: Controls;
  /** Called when the window loses focus. */
  onBlur: () => void = () => {};
  /** Called for every key press and tap, as these are what allow a page to start playing sound. */
  onActivity: () => void = () => {};
  private listeners: KeyListener[] = [];
  private priorityListeners: KeyListener[] = [];
  private down = new Set<string>();
  private repeating: { key: string; text: string; next: number } | null = null;
  private repeatUsers = 0;
  private textChanged: ((text: string) => void) | null = null;
  private layout: Map<string, string> | null = null;
  private pads = new Map<string, { value: number; key: string | null; hat: boolean }>();

  /** @param atTime  Runs something with the game's clock set to the moment an event happened. */
  constructor(private readonly config: Config, private readonly textField: HTMLInputElement, private readonly atTime: (time: number, run: () => void) => void) {
    this.controls = new Controls(config);
    addEventListener("keydown", (e) => this.keyDown(e));
    addEventListener("keyup", (e) => this.keyUp(e));
    addEventListener("blur", () => { this.releaseAll(); this.onBlur(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) { this.releaseAll(); this.onBlur(); } });
    textField.addEventListener("input", () => this.textChanged?.(textField.value));
    const keyboard = (navigator as { keyboard?: { getLayoutMap?(): Promise<Map<string, string>> } }).keyboard;
    void keyboard?.getLayoutMap?.().then((m) => { this.layout = m; }, () => {});
  }

  reloadControls() { this.controls = new Controls(this.config); }

  addKeyListener(l: KeyListener, priority = false) {
    const list = priority ? this.priorityListeners : this.listeners;
    if (!list.includes(l)) list.unshift(l);
  }
  removeKeyListener(l: KeyListener) {
    this.listeners = this.listeners.filter((x) => x !== l);
    this.priorityListeners = this.priorityListeners.filter((x) => x !== l);
  }

  enableKeyRepeat() { this.repeatUsers++; }
  disableKeyRepeat() { this.repeatUsers = Math.max(0, this.repeatUsers - 1); }

  // ---------------------------------------------------------------- keys

  /** Sends a key press to whoever is listening. Also used by on-screen buttons. */
  press(key: string, text = "", time = performance.now()) {
    if (this.down.has(key)) return;
    this.down.add(key);
    // Keys that open and close things don't repeat, or holding one would carry on into the next screen
    const c = this.controls.getMapping(key);
    const once = MODIFIERS.test(key) || isReturn(key) || key === "Space" || c === KEY1 || c === KEY2 || c === CANCEL;
    this.repeating = once ? null : { key, text, next: time + REPEAT_DELAY };
    this.sendPress(key, text, time);
  }
  release(key: string, time = performance.now()) {
    if (!this.down.delete(key)) return;
    if (this.repeating?.key === key) this.repeating = null;
    this.atTime(time, () => { for (const l of [...this.priorityListeners, ...this.listeners]) if (l.keyReleased?.(key)) return; });
  }
  releaseAll() { for (const key of [...this.down]) this.release(key); }

  private sendPress(key: string, text: string, time: number) {
    this.atTime(time, () => { for (const l of [...this.priorityListeners, ...this.listeners]) if (l.keyPressed(key, text)) return; });
  }

  /** When an event really happened, on the performance.now() clock. */
  eventTime(e: Event) {
    const now = performance.now();
    return e.timeStamp <= now && now - e.timeStamp < 500 ? e.timeStamp : now;
  }

  private keyDown(e: KeyboardEvent) {
    const key = e.code || e.key;
    if (!key || e.isComposing) return;
    // Links and buttons on the page keep their own keys
    if (e.target instanceof Element && e.target.closest("a, button") && /^(Enter|Tab|Space)$/.test(key)) return;
    if (e.altKey && e.key === "Enter") { e.preventDefault(); if (!e.repeat) toggleFullscreen(); return; }
    // Leave the browser's own shortcuts alone, unless the modifier is one of the game's controls
    const modifier = e.metaKey ? "Meta" : e.ctrlKey ? "Control" : e.altKey && e.key.length > 1 ? "Alt" : "";
    const inUse = ["Left", "Right"].some((side) => this.controls.getMapping(modifier + side) !== undefined);
    if (modifier && !inUse && !key.startsWith(modifier)) return;
    if (/^F(6|7|8|9|1\d)$/.test(key) && this.controls.getMapping(key) === undefined) return;

    this.onActivity();
    if (this.textChanged) {
      // Letters and Backspace go to the text field, which also knows about accents and pasting
      if (e.key.length === 1 || e.key === "Dead" || e.key === "Process" || key === "Backspace" || MODIFIERS.test(key)) { this.textField.focus(); return; }
    }
    e.preventDefault();
    if (!e.repeat) this.press(key, e.key.length === 1 ? e.key : "", this.eventTime(e));
  }
  private keyUp(e: KeyboardEvent) {
    this.release(e.code || e.key, this.eventTime(e));
    // macOS does not report other keys being let go while Command is down
    if (e.key === "Meta") this.releaseAll();
  }

  /** Call once a frame. */
  run() {
    this.pollGamepads();
    const now = performance.now();
    const r = this.repeating;
    if (!r || !this.repeatUsers) { if (r) r.next = Math.max(r.next, now); return; }
    for (let n = 0; n < 4 && this.repeating === r && now >= r.next; n++) {
      r.next += REPEAT_INTERVAL;
      this.sendPress(r.key, r.text, now);
    }
    if (now > r.next + 200) r.next = now;
  }

  // ---------------------------------------------------------------- typing

  setTextEntry(text: string | null, onChange?: (text: string) => void) {
    this.textChanged = text === null ? null : onChange ?? null;
    this.textField.value = text ?? "";
    if (text === null) this.textField.blur();
    else this.focusText();
  }
  /** Phones only bring up their keyboard if this is called from a tap. */
  focusText() {
    if (!this.textChanged) return;
    this.textField.focus({ preventScroll: true });
    this.textField.setSelectionRange(this.textField.value.length, this.textField.value.length);
  }

  // ---------------------------------------------------------------- gamepads

  get hasGamepad() { return (navigator.getGamepads?.() ?? []).some(Boolean); }

  /** Buttons and axes act as keys with names like "Pad0:B3", "Pad0:A1+" and "Pad0:H9:up". */
  pollGamepads() {
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad?.connected) continue;
      const now = performance.now();
      const time = pad.timestamp <= now && now - pad.timestamp < 50 ? pad.timestamp : now;
      pad.buttons.forEach((b, i) => this.padState(`Pad${pad.index}:B${i}`, +b.pressed, () => (b.pressed ? `Pad${pad.index}:B${i}` : null), time));
      pad.axes.forEach((value, i) => this.padState(`Pad${pad.index}:A${i}`, value, (hat) => {
        if (hat) { const d = hatDirection(value); return d ? `Pad${pad.index}:H${i}:${d}` : null; }
        return value > AXIS_THRESHOLD ? `Pad${pad.index}:A${i}+` : value < -AXIS_THRESHOLD ? `Pad${pad.index}:A${i}-` : null;
      }, time));
    }
  }
  private padState(id: string, value: number, toKey: (hat: boolean) => string | null, time: number) {
    const before = this.pads.get(id);
    const hat = before?.hat || Math.abs(value) > 1.05;
    // Some axes rest at one end, like the whammy bar. Where they are at first does not count as pushed.
    if (!before) { this.pads.set(id, { value, key: toKey(hat), hat }); return; }
    if (before.value === value) return;
    const key = toKey(hat);
    if (key !== before.key) {
      if (before.key) this.release(before.key, time);
      if (key) { this.onActivity(); this.press(key, "", time); }
    }
    this.pads.set(id, { value, key, hat });
  }

  // ---------------------------------------------------------------- names

  getKeyName(key: string): string {
    const pad = /^Pad(\d+):([BAH])(\d+)(?::?(.*))$/.exec(key);
    if (pad) {
      const joy = `Joy #${Number(pad[1]) + 1}`, n = Number(pad[3]);
      if (pad[2] === "B") return `${joy}, ${n < 26 ? String.fromCharCode(65 + n) : n}`;
      return pad[2] === "A" ? `${joy}, axis ${n} ${pad[4] === "+" ? "high" : "low"}` : `${joy}, hat ${n} ${pad[4]}`;
    }
    if (keyNames[key]) return keyNames[key];
    const letter = this.layout?.get(key) ?? /^(?:Key|Digit)(.)$/.exec(key)?.[1];
    if (letter) return letter.toUpperCase();
    const words = key.replace(/^Arrow/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase();
    return words[0].toUpperCase() + words.slice(1);
  }
}
