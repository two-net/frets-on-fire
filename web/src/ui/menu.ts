// Menus (original: src/Menu.py).

import { LEFT_ARROW, RIGHT_ARROW, isReturn, type Engine, type KeyListener } from "../engine/types.ts";
import { Layer, type PointerKind } from "../engine/view.ts";
import * as Player from "../game/player.ts";
import { setBaseColor, setSelectedColor } from "../game/theme.ts";
import { gl } from "../gl/gl1.ts";
import { fadeScreen } from "./draw.ts";

type Result = Menu | void | unknown;

export class Choice {
  text: string;
  isSubMenu: boolean;

  constructor(text: string, public callback: Menu | ((value?: string) => Result), public values?: string[], public valueIndex = 0) {
    this.isSubMenu = text.endsWith(" >") || callback instanceof Menu;
    this.text = text.endsWith(" >") ? text.slice(0, -2) : text;
  }

  trigger(engine: Engine) {
    const next = this.callback instanceof Menu ? this.callback : this.callback(this.values?.[this.valueIndex]);
    if (next instanceof Menu) engine.view.pushLayer(next);
  }
  selectNextValue(engine: Engine, step = 1) {
    if (!this.values) return;
    this.valueIndex = (this.valueIndex + step + this.values.length) % this.values.length;
    this.trigger(engine);
  }
  getText(selected: boolean): string {
    if (!this.values) return this.isSubMenu ? `${this.text} >` : this.text;
    const value = this.values[this.valueIndex];
    return selected ? `${this.text}: ${LEFT_ARROW}${value}${RIGHT_ARROW}` : `${this.text}: ${value}`;
  }
}

export type Item = Choice | [string, Menu | (() => Result)] | [[string, number, string[]], (value?: string) => Result];

export interface MenuOptions { onClose?: () => void; onCancel?: () => void; pos?: [number, number]; viewSize?: number; fadeScreen?: boolean; closable?: boolean }

export class Menu extends Layer implements KeyListener {
  readonly choices: Choice[];
  currentIndex = 0;
  private time = 0;
  private viewOffset = 0;
  private readonly pos: [number, number];
  private readonly viewSize: number;

  constructor(readonly engine: Engine, items: Item[], readonly options: MenuOptions = {}) {
    super();
    this.pos = options.pos ?? [0.2, 0.66 - 0.35];
    this.viewSize = options.viewSize ?? 6;
    this.choices = items.map((item) => {
      if (item instanceof Choice) return item;
      const [label, callback] = item;
      return typeof label === "string" ? new Choice(label, callback as Menu) : new Choice(label[0], callback, label[2], label[1]);
    });
  }

  selectItem(index: number) { this.currentIndex = index; this.updateSelection(); }

  override shown() {
    // With priority, so that a menu opened on top of a dialog or the song chooser gets the keys
    this.engine.input.addKeyListener(this, true);
    this.engine.input.enableKeyRepeat();
  }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() {
    this.engine.input.removeKeyListener(this);
    this.engine.input.disableKeyRepeat();
    this.options.onClose?.();
  }

  private updateSelection() {
    if (this.currentIndex > this.viewOffset + this.viewSize - 1) this.viewOffset = this.currentIndex - this.viewSize + 1;
    if (this.currentIndex < this.viewOffset) this.viewOffset = this.currentIndex;
  }
  private move(step: number) {
    this.currentIndex = (this.currentIndex + step + this.choices.length) % this.choices.length;
    this.updateSelection();
    this.engine.data.selectSound.play();
  }

  keyPressed(key: string): boolean {
    this.time = 0;
    const choice = this.choices[this.currentIndex];
    const c = this.engine.input.controls.getMapping(key);
    if (c === Player.KEY1 || isReturn(key)) {
      choice.trigger(this.engine);
      this.engine.data.acceptSound.play();
    } else if (c === Player.CANCEL || c === Player.KEY2) {
      if (this.options.closable === false) return true;
      this.options.onCancel?.();
      this.engine.view.popLayer(this);
      this.engine.input.removeKeyListener(this);
      this.engine.data.cancelSound.play();
    } else if (c === Player.DOWN || c === Player.ACTION2) {
      this.move(1);
    } else if (c === Player.UP || c === Player.ACTION1) {
      this.move(-1);
    } else if (c === Player.RIGHT || c === Player.KEY4) {
      choice.selectNextValue(this.engine);
    } else if (c === Player.LEFT || c === Player.KEY3) {
      choice.selectNextValue(this.engine, -1);
    }
    return true;
  }

  override pointer(x: number, y: number, kind: PointerKind) {
    if (kind !== "tap") { this.time = 0; this.move(kind === "down" ? 1 : -1); return; }
    const font = this.engine.data.font;
    const row = Math.floor((y - this.pos[1]) / font.getStringSize("_")[1]);
    const index = row + this.viewOffset;
    if (row < 0 || row >= this.viewSize || index >= this.choices.length) return;
    const choice = this.choices[index];
    if (x < this.pos[0] - 0.08 || x > this.pos[0] + font.getStringSize(choice.getText(true))[0] + 0.08) return;
    this.time = 0;
    this.currentIndex = index;
    if (choice.values) {
      // Tap the left part of the value to go back, anywhere else to go on
      const valueX = this.pos[0] + font.getStringSize(`${choice.text}: `)[0];
      const back = x >= valueX - 0.02 && x < valueX + font.getStringSize(choice.values[choice.valueIndex])[0] / 2;
      choice.selectNextValue(this.engine, back ? -1 : 1);
      this.engine.data.selectSound.play();
    } else {
      choice.trigger(this.engine);
      this.engine.data.acceptSound.play();
    }
  }

  override run(ticks: number) { this.time += ticks / 50; }

  private renderTriangle(x: number, y: number, up: number, s: number) {
    gl.pushMatrix();
    gl.translate(x, y, 0);
    gl.begin("triangles");
    gl.vertex(0, up * s);
    gl.vertex(-2 * up * s + up * s, -up * s);
    gl.vertex(up * s, -up * s);
    gl.end();
    gl.popMatrix();
  }

  override render(visibility: number) {
    if (!visibility) return;
    this.engine.view.withOrtho(() => {
      let v = (1 - visibility) ** 2;
      const font = this.engine.data.font;
      if (this.options.fadeScreen) fadeScreen(this.engine, v);

      gl.enable("blend");
      gl.blendFunc("src_alpha", "one_minus_src_alpha");

      const n = this.choices.length;
      const x = this.pos[0];
      let y = this.pos[1];
      const [w, h] = font.getStringSize("_");

      this.choices.slice(this.viewOffset, this.viewOffset + this.viewSize).forEach((choice, i) => {
        const selected = i + this.viewOffset === this.currentIndex;
        gl.pushMatrix();
        gl.rotate(v * 45, 0, 0, 1);

        // Draw arrows if scrolling is needed to see all items
        const below = n - this.viewOffset - this.viewSize;
        if (i === 0 && this.viewOffset > 0) {
          setBaseColor((1 - v) * Math.max(0.1, 1 - 1 / this.viewOffset / 3));
          this.renderTriangle(x - v / 4 - w * 2, y + h / 2, -1, 0.015);
        } else if (i === this.viewSize - 1 && below > 0) {
          setBaseColor((1 - v) * Math.max(0.1, 1 - 1 / below / 3));
          this.renderTriangle(x - v / 4 - w * 2, y + h / 2, 1, 0.015);
        }

        if (selected) {
          const a = (Math.sin(this.time) * 0.15 + 0.75) * (1 - v * 2);
          setSelectedColor(a);
          gl.translate(a * -0.005, a * -0.005, a * -0.005);
        } else {
          setBaseColor(1 - v);
        }
        font.render(choice.getText(selected), [x - v / 4, y]);
        v *= 2;
        y += h;
        gl.popMatrix();
      });
    });
  }
}
