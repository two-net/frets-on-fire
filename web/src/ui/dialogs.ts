// Dialogs (original: src/Dialogs.py). Where the original ran a nested main loop, these return promises.

import { _, format } from "../engine/language.ts";
import { isReturn, type Engine, type KeyListener } from "../engine/types.ts";
import { Layer, type PointerKind } from "../engine/view.ts";
import * as Player from "../game/player.ts";
import { setBaseColor, setSelectedColor, theme } from "../game/theme.ts";
import { gl } from "../gl/gl1.ts";
import type { Drawing } from "../gl/drawing.ts";
import type { Song } from "../song/song.ts";
import { fadeScreen, renderBackdrop, wrapText } from "./draw.ts";
import { Menu, type Item } from "./menu.ts";

abstract class Dialog extends Layer implements KeyListener {
  protected time = 0;
  protected accepted = false;
  constructor(protected readonly engine: Engine) { super(); }

  override shown() { this.engine.input.addKeyListener(this, true); }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() { this.engine.input.removeKeyListener(this); }
  override run(ticks: number) { this.time += ticks / 50; }
  protected close() { this.accepted = true; this.engine.view.popLayer(this); }
  protected mapping(key: string) { return this.engine.input.controls.getMapping(key); }
  protected isAccept(key: string) { return this.mapping(key) === Player.KEY1 || isReturn(key); }
  protected isCancel(key: string) { const c = this.mapping(key); return c === Player.CANCEL || c === Player.KEY2; }
  abstract keyPressed(key: string, text: string): boolean;

  override render(visibility: number) {
    const v = (1 - visibility) ** 2;
    this.engine.view.withOrtho(() => { fadeScreen(this.engine, v); this.draw(v, visibility); });
  }
  protected abstract draw(v: number, visibility: number): void;
}

export class GetText extends Dialog {
  constructor(engine: Engine, private readonly prompt: string, public text: string | null = "") { super(engine); }

  override shown() {
    super.shown();
    this.engine.input.enableKeyRepeat();
    this.engine.input.setTextEntry?.(this.text, (text) => { this.time = 0; if (!this.accepted) this.text = text; });
  }
  override hidden() {
    super.hidden();
    this.engine.input.disableKeyRepeat();
    this.engine.input.setTextEntry?.(null);
  }

  keyPressed(key: string, text: string) {
    this.time = 0;
    if (this.accepted) return true;
    if (this.isAccept(key)) this.close();
    else if (this.isCancel(key)) { this.text = null; this.close(); }
    else if (key === "Backspace") this.text = this.text!.slice(0, -1);
    else if (text && text >= " ") this.text += text;
    return true;
  }

  protected draw(v: number, visibility: number) {
    const { font } = this.engine.data;
    setBaseColor(1 - v);
    const cursor = this.time % 10 < 5 && visibility > 0.9 ? "|" : "";
    let pos = wrapText(font, [0.1, 0.33 - v], this.prompt);
    setSelectedColor(1 - v);
    if (this.text !== null) {
      pos = wrapText(font, [0.1, pos[1] + v + 0.08 + v / 4], this.text);
      font.render(cursor, pos);
    }
  }
}

export class GetKey extends Dialog {
  constructor(engine: Engine, private readonly prompt: string, public key: string | null = null) { super(engine); }

  keyPressed(key: string) {
    if (!this.accepted) { this.key = this.isCancel(key) ? null : key; this.close(); }
    return true;
  }
  protected draw(v: number) {
    const { font } = this.engine.data;
    setBaseColor(1 - v);
    const pos = wrapText(font, [0.1, 0.33 - v], this.prompt);
    setSelectedColor(1 - v);
    if (this.key !== null) wrapText(font, [0.1, pos[1] + v + 0.08 + v / 4], this.engine.input.getKeyName(this.key));
  }
}

export class LoadingScreen extends Dialog {
  constructor(engine: Engine, public text: string) { super(engine); }
  keyPressed() { return true; }

  protected draw(v: number, visibility: number) {
    const { font, loadingImage } = this.engine.data;
    const { width: w, height: h } = this.engine.view.geometry;
    loadingImage.transform.reset();
    loadingImage.transform.translate(w / 2, ((1 - v * 0.25) * h) / 2);
    loadingImage.transform.scale(1, -1);
    loadingImage.draw([1, 1, 1, visibility]);
    setBaseColor(1 - v);
    const [tw, th] = font.getStringSize(this.text);
    font.render(this.text, [0.5 - tw / 2, 0.6 - th / 2 + v * 0.5]);
  }
}

export class MessageScreen extends Dialog {
  constructor(engine: Engine, private readonly text: string, private readonly prompt = _("<OK>")) { super(engine); }

  keyPressed(key: string) {
    if (!this.accepted && (this.isAccept(key) || this.isCancel(key))) this.finish(this.isAccept(key));
    return true;
  }
  protected finish(_accepted: boolean) { this.close(); }
  override pointer(_x: number, _y: number, kind: PointerKind) { if (kind === "tap" && !this.accepted) this.finish(true); }

  protected draw(v: number) {
    const { font } = this.engine.data;
    setBaseColor(1 - v);
    const pos = wrapText(font, [0.1, 0.3 + v * 2], this.text, { visibility: v });
    const [w, h] = font.getStringSize(this.prompt, 0.001);
    setSelectedColor(1 - v);
    font.render(this.prompt, [0.5 - w / 2, pos[1] + 3 * h + v * 2], 0.001);
  }
}

/**
 * A message whose OK does something at once. Browsers only open a file picker in direct response to
 * a key press or tap, so that has to happen here rather than after the dialog has faded out.
 */
export class ActionPrompt<T> extends MessageScreen {
  result: Promise<T> | null = null;
  constructor(engine: Engine, text: string, private readonly action: () => Promise<T>) { super(engine, text); }
  protected override finish(accepted: boolean) {
    if (accepted) this.result = this.action();
    super.finish(accepted);
  }
}

export class KeyTester extends Dialog {
  private readonly controls: Player.Controls;
  constructor(engine: Engine, private readonly prompt = _("Play with the keys and press Escape when you're done.")) {
    super(engine);
    this.controls = new Player.Controls(engine.config, true);
  }
  keyPressed(key: string) {
    if (this.accepted) return true;
    this.controls.keyPressed(key);
    if (this.mapping(key) === Player.CANCEL) this.close();
    return true;
  }
  keyReleased(key: string) { this.controls.keyReleased(key); }

  protected draw(v: number) {
    const { font } = this.engine.data;
    setBaseColor(1 - v);
    wrapText(font, [0.1, 0.2 - v], this.prompt);
    Player.KEYS.forEach((key, n) => {
      if (this.controls.getState(key)) gl.color(...theme.fretColors[n]);
      else gl.color(0.4, 0.4, 0.4);
      font.render(`#${n + 1}`, [0.5 - 0.15 * (2 - n), 0.4 + v]);
    });
    if (this.controls.getState(Player.ACTION1) || this.controls.getState(Player.ACTION2)) setSelectedColor(1 - v);
    else gl.color(0.4, 0.4, 0.4);
    font.render(_("Pick!"), [0.45, 0.5 + v]);
  }
}

export class BpmEstimator extends Dialog {
  bpm: number | null = null;
  private beats: number[] = [];
  constructor(engine: Engine, private readonly song: Song, private readonly prompt: string) { super(engine); }

  override shown() { super.shown(); this.song.play(); }
  override hidden() { super.hidden(); this.song.fadeout(1000); }

  keyPressed(key: string) {
    if (this.accepted) return true;
    if (key === "Space") this.tap();
    else if (this.isCancel(key)) { this.bpm = null; this.close(); }
    else if (this.isAccept(key)) this.close();
    return true;
  }
  private tap() {
    this.beats.push(this.engine.time);
    if (this.beats.length > 12) {
      this.bpm = 60000 / ((this.beats[this.beats.length - 1] - this.beats[0]) / (this.beats.length - 1));
      this.beats = this.beats.slice(-12);
    }
  }
  override pointer(_x: number, y: number, kind: PointerKind) {
    if (kind !== "tap" || this.accepted) return;
    // Tap along anywhere, then tap the result to accept it
    if (this.bpm !== null && y > 0.47 && y < 0.6) this.close();
    else this.tap();
  }

  protected draw(v: number) {
    const { font } = this.engine.data;
    setBaseColor(1 - v);
    wrapText(font, [0.1, 0.2 - v], this.prompt);
    if (this.bpm !== null) {
      setSelectedColor(1 - v);
      wrapText(font, [0.1, 0.5 + v], format(_("%.2f beats per minute"), this.bpm));
    }
  }
}

/** A titled menu with a picture behind it. */
export class ItemChooser<T extends { toString(): string }> extends Layer {
  selectedItem: T | null = null;
  readonly menu: Menu;
  private time = 0;
  private readonly background: Drawing;

  constructor(private readonly engine: Engine, items: T[], private readonly prompt: string, selected?: T) {
    super();
    const choose = (item: T) => () => { this.selectedItem = item; engine.view.popLayer(this.menu); engine.view.popLayer(this); };
    this.menu = new Menu(engine, items.map((i): Item => [String(i), choose(i)]), {
      onClose: () => engine.view.popLayer(this), onCancel: () => engine.view.popLayer(this),
    });
    const index = selected === undefined ? -1 : items.indexOf(selected);
    if (index >= 0) this.menu.selectItem(index);
    this.background = engine.drawing("editor");
  }

  override isBackgroundLayer() { return true; }
  override shown() { this.engine.view.pushLayer(this.menu); }
  override run(ticks: number) { this.time += ticks / 50; }
  override render(visibility: number) {
    const v = (1 - visibility) ** 2;
    renderBackdrop(this.engine, this.background, this.time, v, true);
    this.engine.view.withOrtho(() => {
      gl.enable("blend");
      gl.blendFunc("src_alpha", "one_minus_src_alpha");
      setBaseColor(1 - v);
      wrapText(this.engine.data.font, [0.1, 0.05 - v], this.prompt);
    });
  }
}

// ------------------------------------------------------------------ shortcuts

export async function getText(engine: Engine, prompt: string, text = ""): Promise<string | null> {
  const d = new GetText(engine, prompt, text);
  await engine.view.runDialog(d);
  return d.text;
}
export async function getKey(engine: Engine, prompt: string): Promise<string | null> {
  const d = new GetKey(engine, prompt);
  await engine.view.runDialog(d);
  return d.key;
}
export const showMessage = (engine: Engine, text: string) => engine.view.runDialog(new MessageScreen(engine, text));
export const testKeys = (engine: Engine) => engine.view.runDialog(new KeyTester(engine));

/** Shows a prompt; on OK runs the action, and gives its result. Null if it was cancelled. */
export async function promptAction<T>(engine: Engine, text: string, action: () => Promise<T>): Promise<T | null> {
  const d = new ActionPrompt(engine, text, action);
  await engine.view.runDialog(d);
  return d.result && (await d.result);
}
export async function chooseItem<T extends { toString(): string }>(engine: Engine, items: T[], prompt: string, selected?: T): Promise<T | null> {
  const d = new ItemChooser(engine, items, prompt, selected);
  await engine.view.runDialog(d);
  return d.selectedItem;
}
export async function estimateBpm(engine: Engine, song: Song, prompt: string): Promise<number | null> {
  const d = new BpmEstimator(engine, song, prompt);
  await engine.view.runDialog(d);
  return d.bpm;
}

export const confirm = async (engine: Engine, question: string): Promise<boolean> =>
  (await chooseItem(engine, [_("No"), _("Yes")], question)) === _("Yes");

/** Waits for some work, showing a loading screen if it takes more than a moment. */
export async function withLoading<T>(engine: Engine, work: Promise<T>, text = _("Loading...")): Promise<T> {
  const screen = new LoadingScreen(engine, text);
  const timer = setTimeout(() => engine.view.pushLayer(screen), 300);
  try { return await work; }
  finally {
    clearTimeout(timer);
    engine.view.popLayer(screen);
  }
}
