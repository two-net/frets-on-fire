// Text (original: src/Font.py). Sizes are in the original's units: a font has a nominal pixel size,
// and everything is multiplied by a scale that is usually 0.002.

import { gl, type Texture } from "./gl1.ts";

export interface Glyph {
  texture: Texture;
  u1: number; v1: number; u2: number; v2: number;
  /** How far the picture of the letter reaches beyond its box on each side, in the same units as its size. */
  bleed?: number;
}

/** Where glyph shapes come from: a canvas-drawn atlas in the game, made-up metrics in the tests. */
export interface GlyphSource {
  /** Height of a line at the nominal size. */
  readonly height: number;
  readonly lineSpacing: number;
  width(ch: string): number;
  glyph(ch: string): Glyph;
}

const mirrored: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "<": ">", ">": "<" };
/** Puts a line with Hebrew in it in the order it is drawn from left to right. Names and numbers in it keep theirs. */
export function visualOrder(text: string): string {
  if (!/[\u0590-\u08ff]/.test(text)) return text;
  const pieces = text.match(/(?![\u0590-\u08ff])[\p{L}\p{N}](?:[^\u0590-\u08ff]*(?![\u0590-\u08ff])[\p{L}\p{N}])?|[^]/gu) ?? [];
  return pieces.reverse().map((p) => mirrored[p] ?? p).join("");
}

export interface FontOptions { scale?: number; reversed?: boolean }

export class Font {
  private custom = new Map<string, { texture: Texture; size: [number, number] }>();
  constructor(private readonly source: GlyphSource, private readonly options: FontOptions = {}) {}

  private get scale() { return this.options.scale ?? 1; }

  /** Show a picture in place of a character. */
  setCustomGlyph(ch: string, texture: Texture) {
    const s = (0.75 * this.getHeight()) / texture.pixelSize[0];
    this.custom.set(ch, { texture, size: [texture.pixelSize[0] * s, texture.pixelSize[1] * s] });
  }

  private charSize(ch: string): [number, number] { return this.custom.get(ch)?.size ?? [this.source.width(ch), this.source.height]; }

  getStringSize(text: string, scale = 0.002): [number, number] {
    let w = 0, h = 0;
    for (const ch of text) {
      const s = this.charSize(ch);
      w += s[0];
      h = Math.max(h, s[1]);
    }
    return [w * scale * this.scale, h * scale * this.scale];
  }
  getHeight() { return this.source.height * this.scale; }
  getLineSpacing() { return this.source.lineSpacing * this.scale; }

  render(text: string, pos: readonly [number, number] = [0, 0], scale = 0.002) {
    const chars = [...(this.options.reversed ? visualOrder(text) : text)];
    gl.enable("texture");
    // A dark copy just below and to the right makes text readable over the artwork
    const [r, g, b, a] = gl.currentColor;
    gl.color(0, 0, 0, a);
    this.renderString(chars, pos[0] + 0.003, pos[1] + 0.003, scale);
    gl.color(r, g, b, a);
    this.renderString(chars, pos[0], pos[1], scale);
    gl.disable("texture");
  }

  private renderString(chars: string[], x: number, y: number, scale: number) {
    let texture: Texture | null = null;
    for (const ch of chars) {
      const custom = this.custom.get(ch);
      const g: Glyph = custom ? { texture: custom.texture, u1: 0, v1: 0, u2: 1, v2: 1 } : this.source.glyph(ch);
      if (g.texture !== texture) {
        if (texture) gl.end();
        gl.bindTexture((texture = g.texture));
        gl.begin("quads");
      }
      const s = this.charSize(ch);
      const w = s[0] * scale * this.scale, h = s[1] * scale * this.scale, b = (g.bleed ?? 0) * scale * this.scale;
      gl.texCoord(g.u1, g.v1); gl.vertex(x - b, y - b);
      gl.texCoord(g.u2, g.v1); gl.vertex(x + w + b, y - b);
      gl.texCoord(g.u2, g.v2); gl.vertex(x + w + b, y + h + b);
      gl.texCoord(g.u1, g.v2); gl.vertex(x - b, y + h + b);
      x += w;
    }
    if (texture) gl.end();
  }
}
