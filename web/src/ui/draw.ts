// Drawing helpers shared by the menus (original: the functions at the top of src/Dialogs.py).

import type { Engine } from "../engine/types.ts";
import type { Drawing } from "../gl/drawing.ts";
import type { Font } from "../gl/font.ts";
import { gl } from "../gl/gl1.ts";

export interface WrapOptions { rightMargin?: number; scale?: number; visibility?: number; hide?: boolean; hideString?: string }

/** Wrap text between margins; returns where it ended. With `hide`, cut it off instead of wrapping. */
export function wrapText(font: Font, pos: readonly [number, number], text: string, options: WrapOptions = {}): [number, number] {
  const { scale = 0.002, visibility = 0, hide = false, hideString = "" } = options;
  let [x, y] = pos;
  const space = font.getStringSize(" ", scale)[0];
  const hideWidth = font.getStringSize(hideString, scale)[0];
  const rightMargin = (options.rightMargin ?? 0.9) - hideWidth;
  for (const [n, part] of text.split(" ").entries()) {
    const [w, h] = font.getStringSize(part, scale);
    const over = x + w > rightMargin;
    if ((over && !hide) || part === "\n") { x = pos[0]; y += h; }
    if (part === "\n") continue;
    gl.pushMatrix();
    gl.rotate(visibility * (n + 1) * -45, 0, 0, 1);
    font.render(over && hide ? hideString : part, [x, y + visibility * n], scale);
    gl.popMatrix();
    if (over && hide) { x += hideWidth + space; break; }
    x += w + space;
  }
  return [x - space, y];
}

/** Fade the screen to a dark colour to make whatever is on top easier to read. v = 0 is fully shown. */
export function fadeScreen(engine: Engine, v: number) {
  const { left, right } = engine.view;
  gl.enable("blend");
  gl.blendFunc("src_alpha", "one_minus_src_alpha");
  gl.begin("triangle_strip");
  gl.color(0, 0, 0, 0.3 - v * 0.3);
  gl.vertex(left, 0);
  gl.vertex(right, 0);
  gl.color(0, 0, 0, 0.9 - v * 0.9);
  gl.vertex(left, 1);
  gl.vertex(right, 1);
  gl.end();
}

/** The slowly tumbling picture behind most screens. */
export function renderBackdrop(engine: Engine, drawing: Drawing, time: number, slide: number, swap = false) {
  const t = time / 100, r = 0.5;
  const { width: w, height: h } = engine.view.geometry;
  const [fx, fy] = swap ? [Math.sin, Math.cos] : [Math.cos, Math.sin];
  const zoom = Math.sin(t / 8) + 2;
  drawing.transform.reset();
  drawing.transform.translate(slide * 2 * w + w / 2 + (fx(t / 2) * w * r) / 2, h / 2 + (fy(t) * h * r) / 2);
  drawing.transform.rotate(-t);
  drawing.transform.scale(zoom, zoom);
  drawing.draw();
}
