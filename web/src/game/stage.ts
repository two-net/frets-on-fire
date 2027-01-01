// The animated stage around the neck, described by stage.ini (original: src/Stage.py).

import type { Ini, IniSection } from "../engine/ini.ts";
import type { Engine } from "../engine/types.ts";
import { gl, type Factor } from "../gl/gl1.ts";
import type { Drawing, Geometry } from "../gl/drawing.ts";
import { theme, type Color } from "./theme.ts";

type Profile = (min: number, max: number, x: number) => number;

const linstep: Profile = (min, max, x) => (x < min ? 0 : x > max ? 1 : (x - min) / (max - min));
const profiles: Record<string, Profile> = {
  step: (threshold, _max, x) => (x > threshold ? 1 : 0),
  linstep,
  smoothstep: (min, max, x) => { const t = linstep(min, max, x); return -2 * t ** 3 + 3 * t ** 2; },
  sinstep: (min, max, x) => Math.cos(Math.PI * (1 - linstep(min, max, x))),
};

const num = (s: IniSection, key: string, fallback: number) => { const v = parseFloat(s.get(key) ?? ""); return Number.isNaN(v) ? fallback : v; };

function noteColor(note: number): Color {
  const colors = theme.fretColors;
  if (note >= colors.length - 1) return colors[colors.length - 1];
  if (note <= 0) return colors[0];
  const i = Math.trunc(note), f2 = note - i, f1 = 1 - f2;
  return [0, 1, 2].map((k) => colors[i][k] * f1 + colors[i + 1][k] * f2) as Color;
}

/** How much of the backdrop's width is a solid block. Beyond it there is only the glow in the middle. */
const BACKDROP_MIDDLE = 0.465;

class Layer {
  position: [number, number] = [0, 0];
  scale: [number, number] = [1, 1];
  angle = 0;
  color: [number, number, number, number] = [1, 1, 1, 1];
  srcBlending: Factor = "src_alpha";
  dstBlending: Factor = "one_minus_src_alpha";
  effects: (() => void)[] = [];

  constructor(readonly drawing: Drawing, private readonly geometry: Geometry) {}

  render(visibility: number) {
    const { width: w, height: h } = this.geometry;
    const v = 1 - visibility ** 2;
    const t = this.drawing.transform;
    t.reset();
    t.translate(w / 2, h / 2);
    if (v > 0.01) {
      this.color = [this.color[0], this.color[1], this.color[2], visibility];
      if (this.position[0] < -0.25) t.translate(-v * w, 0);
      else if (this.position[0] > 0.25) t.translate(v * w, 0);
    }
    // The backdrop has to reach the sides of very wide screens, such as phones
    const { name, pixelSize } = this.drawing.texture;
    const stretch = name === "stage_background" ? Math.max(1, w / (pixelSize[0] * this.scale[0] * BACKDROP_MIDDLE)) : 1;
    t.scale(this.scale[0] * stretch, -this.scale[1]);
    t.translate((this.position[0] * w) / 2, (-this.position[1] * h) / 2);
    t.rotate(this.angle);
    for (const effect of this.effects) effect();
    gl.blendFunc(this.srcBlending, this.dstBlending);
    this.drawing.draw(this.color);
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
  }
}

export class Stage {
  private background: Layer[] = [];
  private foreground: Layer[] = [];
  private lastBeatPos = 0;
  private lastQuarterBeatPos = 0;
  private lastMissPos = 0;
  private lastPickPos = 0;
  private beat = 0;
  private quarterBeat = 0;
  private pos = 0;
  private playedNotes: number[] = [];
  private averageNotes = [0];
  private beatPeriod = 0;

  constructor(private readonly engine: Engine, ini: Ini) {
    for (let i = 0; i < 32; i++) {
      if (!ini.has(`layer${i}`)) continue;
      const s = ini.section(`layer${i}`);
      const layer = new Layer(engine.drawing((s.get("texture") ?? "").replace(/\.\w+$/, "")), engine.view.geometry);
      layer.position = [num(s, "xpos", 0), num(s, "ypos", 0)];
      layer.scale = [num(s, "xscale", 1), num(s, "yscale", 1)];
      layer.angle = (Math.PI * num(s, "angle", 0)) / 180;
      layer.srcBlending = (s.get("src_blending") ?? "src_alpha").toLowerCase() as Factor;
      layer.dstBlending = (s.get("dst_blending") ?? "one_minus_src_alpha").toLowerCase() as Factor;
      layer.color = [num(s, "color_r", 1), num(s, "color_g", 1), num(s, "color_b", 1), num(s, "color_a", 1)];
      for (let j = 0; j < 32; j++) {
        if (!ini.has(`layer${i}:fx${j}`)) continue;
        const effect = this.createEffect(layer, ini.section(`layer${i}:fx${j}`));
        if (effect) layer.effects.push(effect);
      }
      (num(s, "foreground", 0) ? this.foreground : this.background).push(layer);
    }
  }

  private createEffect(layer: Layer, o: IniSection): (() => void) | undefined {
    const intensity = num(o, "intensity", 1), period = num(o, "period", 500), delay = num(o, "delay", 0);
    const profile = profiles[o.get("profile") ?? "linstep"] ?? linstep;
    const since = (start: number, length: number) =>
      !start ? 0 : intensity * (1 - profile(0, length, this.pos - delay * length - start));
    const triggers: Record<string, () => number> = {
      none: () => 0,
      beat: () => since(this.lastBeatPos, this.beatPeriod),
      quarterbeat: () => since(this.lastQuarterBeatPos, this.beatPeriod / 4),
      pick: () => since(this.lastPickPos, period),
      miss: () => since(this.lastMissPos, period),
    };
    const trigger = triggers[o.get("trigger") ?? "none"] ?? triggers.none;
    const transform = layer.drawing.transform;

    switch (o.get("type")) {
      case "light": {
        const light = num(o, "light_number", 0), ambient = num(o, "ambient", 0.5), contrast = num(o, "contrast", 0.5);
        return () => {
          if (this.averageNotes.length < light + 2) { layer.color = [0, 0, 0, 0]; return; }
          const t = ambient + contrast * trigger();
          const c = noteColor(this.averageNotes[light]);
          layer.color = [c[0] * t, c[1] * t, c[2] * t, intensity];
        };
      }
      case "rotate": {
        const angle = (Math.PI / 180) * num(o, "angle", 45);
        return () => { if (this.lastMissPos) transform.rotate(trigger() * angle); };
      }
      case "wiggle": {
        const freq = num(o, "frequency", 6), xmag = num(o, "xmagnitude", 0.1), ymag = num(o, "ymagnitude", 0.1);
        return () => {
          const t = trigger(), p = t * 2 * Math.PI * freq;
          const { width, height } = this.engine.view.geometry;
          transform.translate(xmag * width * t * Math.sin(p), ymag * height * t * Math.cos(p));
        };
      }
      case "scale": {
        const xmag = num(o, "xmagnitude", 0.1), ymag = num(o, "ymagnitude", 0.1);
        return () => { const t = trigger(); transform.scale(1 + xmag * t, 1 + ymag * t); };
      }
    }
    return undefined;
  }

  reset() {
    this.lastBeatPos = this.lastQuarterBeatPos = this.lastMissPos = this.lastPickPos = 0;
    this.beat = this.quarterBeat = this.pos = this.beatPeriod = 0;
    this.playedNotes = [];
    this.averageNotes = [0];
  }

  triggerPick(pos: number, notes: number[]) {
    if (!notes.length) return;
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    this.lastPickPos = pos;
    this.playedNotes = [...this.playedNotes.slice(-3), mean(notes)];
    this.averageNotes[this.averageNotes.length - 1] = mean(this.playedNotes);
  }
  triggerMiss(pos: number) { this.lastMissPos = pos; }

  run(pos: number, period: number) {
    this.pos = pos;
    this.beatPeriod = period;
    const quarterBeat = Math.trunc((4 * pos) / period);
    if (quarterBeat > this.quarterBeat) { this.lastQuarterBeatPos = pos; this.quarterBeat = quarterBeat; }
    const beat = Math.floor(quarterBeat / 4);
    if (beat > this.beat) {
      this.lastBeatPos = pos;
      this.beat = beat;
      this.averageNotes = [...this.averageNotes.slice(-4), this.averageNotes[this.averageNotes.length - 1]];
    }
  }

  render(visibility: number, renderGuitar: () => void) {
    this.engine.view.withOrtho(() => this.background.forEach((l) => l.render(visibility)));
    renderGuitar();
    this.engine.view.withOrtho(() => this.foreground.forEach((l) => l.render(visibility)));
  }
}
