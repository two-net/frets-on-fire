// Playing on a touch screen. Either the pads under the neck fret and pick at once, or they only fret
// and there is a separate area for picking.

import type { GameEngine } from "../engine/engine.ts";
import type { GuitarScene } from "../game/guitarScene.ts";
import { theme } from "../game/theme.ts";
import { gl } from "../gl/gl1.ts";
import { Menu } from "../ui/menu.ts";

/** How long to wait for the other fingers of a chord. */
const CHORD_WINDOW = 35;
/** Distance between the strings where the notes are played, in page units. */
const LANE = 0.133;
const TOP = 0.3, BOTTOM = 0.75;

interface Zone { pad: number | "pick"; left: number; right: number }

export class Touch {
  /** Whether the player has used a touch screen, and so wants the on-screen controls. */
  active = matchMedia("(pointer: coarse)").matches;
  private fingers = new Map<number, number | "pick">();
  private group: { pads: Set<number>; time: number } | null = null;
  private readonly back = document.querySelector<HTMLButtonElement>("#back")!;

  constructor(private readonly engine: GameEngine, private readonly getScene: () => GuitarScene | null) {
    const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
    canvas.addEventListener("pointerdown", (e) => this.down(e));
    for (const type of ["pointerup", "pointercancel"] as const) canvas.addEventListener(type, (e) => this.up(e));
    this.back.addEventListener("click", () => {
      engine.input.onActivity();
      const key = engine.config.get<string>("player", "key_cancel");
      engine.input.press(key);
      engine.input.release(key);
    });
  }

  /** The scene, if it is being played right now. */
  private get scene(): GuitarScene | null {
    const scene = this.getScene();
    return scene && !scene.done && !scene.paused && this.engine.view.topLayer === scene ? scene : null;
  }
  private get picking() { return this.engine.config.get<string>("game", "touchmode") === "pick"; }

  private zones(): Zone[] {
    const { left, right } = this.engine.view;
    const lefty = this.engine.config.get<boolean>("game", "leftymode");
    const order = lefty ? [4, 3, 2, 1, 0] : [0, 1, 2, 3, 4];
    if (!this.picking) {
      return order.map((pad, i) => ({ pad, left: i === 0 ? left : 0.5 + (i - 2.5) * LANE, right: i === 4 ? right : 0.5 + (i - 1.5) * LANE }));
    }
    const width = right - left, pads = width * 0.66, from = lefty ? right - pads : left;
    const zones: Zone[] = order.map((pad, i) => ({ pad, left: from + (pads * i) / 5, right: from + (pads * (i + 1)) / 5 }));
    zones.push(lefty ? { pad: "pick", left, right: left + width * 0.3 } : { pad: "pick", left: right - width * 0.3, right });
    return zones;
  }

  private down(e: PointerEvent) {
    if (e.pointerType === "mouse") return;
    this.active = true;
    const { scene } = this;
    if (!scene) return;
    const [x, y] = this.engine.toPage(e.clientX, e.clientY);
    const zone = y > TOP && this.zones().find((z) => x >= z.left && x < z.right);
    if (!zone) return;
    this.fingers.set(e.pointerId, zone.pad);
    const time = this.engine.input.eventTime(e);
    if (this.picking) {
      const key = zone.pad === "pick" ? this.engine.config.get<string>("player", "key_action1") : `Digit${zone.pad + 1}`;
      this.engine.input.press(key, "", time);
    } else if (zone.pad !== "pick") {
      this.group ??= { pads: new Set(), time };
      this.group.pads.add(zone.pad);
      // Play at once if this is all that the next notes need
      const wanted = this.engine.at(this.group.time, () => scene.requiredFrets());
      if (wanted.length === this.group.pads.size && wanted.every((f) => this.group!.pads.has(f))) this.play();
    }
  }

  private up(e: PointerEvent) {
    const pad = this.fingers.get(e.pointerId);
    if (pad === undefined) return;
    this.fingers.delete(e.pointerId);
    if ([...this.fingers.values()].includes(pad)) return;
    const time = this.engine.input.eventTime(e);
    if (this.picking) {
      this.engine.input.release(pad === "pick" ? this.engine.config.get<string>("player", "key_action1") : `Digit${pad + 1}`, time);
    } else if (pad !== "pick") {
      if (this.group?.pads.has(pad)) this.play();
      this.engine.at(time, () => this.scene?.liftFret(pad));
    }
  }

  private play() {
    const { group, scene } = this;
    this.group = null;
    // Judged by when the first finger came down, not by when the chord was complete
    if (group && scene) this.engine.at(group.time, () => scene.strum([...group.pads]));
  }

  /** Call once a frame. */
  run() {
    if (this.group && performance.now() - this.group.time > CHORD_WINDOW) this.play();
    if (!this.scene && this.fingers.size) { this.fingers.clear(); this.group = null; }
    const top = this.engine.view.topLayer;
    const show = this.active && !!top && !(top instanceof Menu && top.options.closable === false) && !!this.engine.data;
    if (this.back.hidden === show) this.back.hidden = !show;
  }

  /** Draws the pads, in page coordinates. */
  render(visibility: number) {
    if (!this.active) return;
    const pressed = new Set(this.fingers.values());
    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    gl.begin("quads");
    for (const z of this.zones()) {
      const [left, right] = this.picking ? [z.left, z.right] : [Math.max(z.left, 0.5 - 2.5 * LANE), Math.min(z.right, 0.5 + 2.5 * LANE)];
      const color = z.pad === "pick" ? theme.baseColor : theme.fretColors[z.pad];
      const strength = (pressed.has(z.pad) ? 0.6 : 0.22) * visibility, gap = 0.005;
      gl.color(...color, strength * 0.15);
      gl.vertex(left + gap, this.picking ? 0.5 : 0.56);
      gl.vertex(right - gap, this.picking ? 0.5 : 0.56);
      gl.color(...color, strength);
      gl.vertex(right - gap, BOTTOM);
      gl.vertex(left + gap, BOTTOM);
    }
    gl.end();
  }
}
