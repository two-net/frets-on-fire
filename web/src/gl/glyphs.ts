// Letters, drawn with the browser's own text rendering at the size they appear on the screen.

import type { Glyph, GlyphSource } from "./font.ts";
import { GpuTexture, type WebGLBackend } from "./webgl.ts";

export interface FontMetrics {
  /** The size the original opened the font at, and the line height and ascent SDL_ttf gave it there. */
  size: number;
  height: number;
  ascent: number;
}

interface Page { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D; texture: GpuTexture; x: number; y: number; changed: boolean }

const PAGE_SIZE = 2048;
const common = Array.from({ length: 95 }, (_x, i) => String.fromCharCode(32 + i)).join("");

export class CanvasGlyphs implements GlyphSource {
  readonly height: number;
  readonly lineSpacing: number;
  private pages: Page[] = [];
  private glyphs = new Map<string, Glyph>();
  private widths = new Map<string, number>();
  private readonly measure: OffscreenCanvasRenderingContext2D;
  private pixelsPerUnit = 0;

  /**
   * @param family   A CSS font-family list. Letters the first font lacks come from the next.
   * @param preload  Characters to draw in advance, so that they don't hold up a frame later.
   */
  constructor(private readonly backend: WebGLBackend, private readonly name: string, private readonly family: string,
    private readonly metrics: FontMetrics, private readonly preload = common) {
    this.height = this.lineSpacing = metrics.height;
    this.measure = new OffscreenCanvas(1, 1).getContext("2d")!;
    this.measure.font = `${metrics.size * 8}px ${family}`;
  }

  /** Screen pixels for each unit of the nominal font size. Letters are redrawn when it changes. */
  setResolution(pixelsPerUnit: number) {
    const cell = PAGE_SIZE / (this.metrics.height * 1.6);
    const wanted = Math.min(pixelsPerUnit, cell);
    if (Math.abs(wanted / (this.pixelsPerUnit || 1e-9) - 1) < 0.02) return;
    this.pixelsPerUnit = wanted;
    for (const p of this.pages) this.backend.removeTexture(p.texture);
    this.pages = [];
    this.glyphs.clear();
    for (const ch of this.preload) this.glyph(ch);
  }

  width(ch: string): number {
    let w = this.widths.get(ch);
    if (w === undefined) this.widths.set(ch, (w = this.measure.measureText(ch).width / 8));
    return w;
  }

  glyph(ch: string): Glyph {
    let g = this.glyphs.get(ch);
    if (!g) this.glyphs.set(ch, (g = this.draw(ch)));
    return g;
  }

  private draw(ch: string): Glyph {
    const k = this.pixelsPerUnit || 1, { size, height, ascent } = this.metrics;
    // Letters may reach outside their box, and mipmaps blend in neighbouring pixels, so leave room around them
    const bleed = height * 0.15, gap = 8;
    const w = Math.ceil((this.width(ch) + 2 * bleed) * k), h = Math.ceil((height + 2 * bleed) * k);
    let page = this.pages[this.pages.length - 1];
    if (page && page.x + w + gap > PAGE_SIZE) { page.x = gap; page.y += h + gap; }
    if (!page || page.y + h + gap > PAGE_SIZE) this.pages.push((page = this.newPage(gap)));
    const c = page.context;
    c.font = `${size * k}px ${this.family}`;
    c.fillText(ch, page.x + bleed * k, page.y + (bleed + ascent) * k);
    const u1 = page.x / PAGE_SIZE, v1 = page.y / PAGE_SIZE;
    page.x += w + gap;
    page.changed = true;
    return { texture: page.texture, bleed, u1, v1, u2: u1 + ((this.width(ch) + 2 * bleed) * k) / PAGE_SIZE, v2: v1 + ((height + 2 * bleed) * k) / PAGE_SIZE };
  }

  private newPage(gap: number): Page {
    const canvas = new OffscreenCanvas(PAGE_SIZE, PAGE_SIZE);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.textBaseline = "alphabetic";
    const texture = new GpuTexture(`${this.name} letters`, [PAGE_SIZE, PAGE_SIZE], () => ({ source: canvas, width: PAGE_SIZE, height: PAGE_SIZE }));
    const page: Page = { canvas, context, texture, x: gap, y: gap, changed: true };
    texture.beforeUse = () => {
      if (!page.changed) return;
      page.changed = false;
      this.backend.updateTexture(texture, { source: canvas, width: PAGE_SIZE, height: PAGE_SIZE });
    };
    void this.backend.addTexture(texture);
    return page;
  }
}
