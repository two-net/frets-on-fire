// The credits (original: src/Credits.py).

import { _, format } from "../engine/language.ts";
import { isReturn, type Engine, type KeyListener } from "../engine/types.ts";
import { Layer, type PointerKind } from "../engine/view.ts";
import * as Player from "../game/player.ts";
import type { Drawing } from "../gl/drawing.ts";
import type { Font } from "../gl/font.ts";
import { gl } from "../gl/gl1.ts";

interface Element { height: number; render(offset: number): void }
export interface CreditsMusic { play(): void; fadeout(ms: number): void }

const pymod = (a: number, n: number) => ((a % n) + n) % n;

export class Credits extends Layer implements KeyListener {
  private time = 0;
  private offset = 1;
  private music: CreditsMusic | null = null;
  private ready = false;
  private closed = false;
  private readonly backgrounds: Drawing[];
  private readonly elements: Element[];

  constructor(private readonly engine: Engine, version: string, sourceUrl: string, music: Promise<CreditsMusic | null>) {
    super();
    this.backgrounds = ["editor", "keyboard", "cassette"].map((n) => engine.drawing(n));
    // Start scrolling when the music does, or without it if it cannot be played
    void music.catch(() => null).then((m) => {
      this.ready = true;
      if (!m || this.closed) return;
      this.music = m;
      m.play();
    });

    const ns = 0.002, bs = 0.001, hs = 0.003;
    const c1 = [1, 1, 0.5] as const, c2 = [1, 0.75, 0] as const;
    const text = (scale: number, color: readonly [number, number, number], align: "left" | "right" | "center", s: string): Element => {
      const font: Font = engine.data.font;
      const [w, height] = font.getStringSize(s, scale);
      const x = align === "left" ? 0.1 : align === "right" ? 0.9 - w : 0.5 - w / 2;
      return { height, render: (y) => { gl.color(...color); font.render(s, [x, y], scale); } };
    };
    const logo = engine.drawing("logo");
    const space = text(hs, c1, "center", " ");
    const heading = (s: string) => text(ns, c1, "left", s), entry = (s: string) => text(ns, c2, "right", s), note = (s: string) => text(bs, c2, "right", s);
    this.elements = [
      text(ns, c2, "center", _("Unreal Voodoo")), text(ns, c1, "center", _("presents")), text(bs, c2, "center", " "),
      { height: 0.25, render: (y) => {
        const { width, height } = engine.view.geometry;
        logo.transform.reset();
        logo.transform.translate(0.5 * width, height - (0.125 + y) * 640);
        logo.transform.scale(1, -1);
        logo.draw();
      } },
      text(bs, c2, "center", " "), text(bs, c2, "center", format(_("Version %s"), version)), space,
      heading(_("Game Design,")), heading(_("Programming:")), entry("Sami Kyostila"), space,
      heading(_("Music,")), heading(_("Sound Effects:")), entry("Tommi Inkila"), space,
      heading(_("Graphics:")), entry("Joonas Kerttula"), space,
      heading(_("Introducing:")), entry("Mikko Korkiakoski"), entry(_("as Jurgen, Your New God")), space,
      entry("Marjo Hakkinen"), entry(_("as Groupie")), space,
      heading(_("Song Credits:")), entry(_("Bang Bang, Mystery Man")), note(_("music by Mary Jo and Tommi Inkila")), note(_("lyrics by Mary Jo")), space,
      entry(_("Defy The Machine")), note(_("music by Tommi Inkila")), space,
      entry(_("This Week I've Been")), entry(_("Mostly Playing Guitar")), note(_("composed and performed by Tommi Inkila")), space,
      heading(_("Testing:")), ...["Mikko Korkiakoski", "Tomi Kyostila", "Jani Vaarala", "Juho Jamsa", "Olli Jakola"].map(entry), space,
      heading(_("Mac OS X port:")), entry("Tero Pihlajakoski"), space,
      heading(_("Special thanks to:")), entry("Tutorial inspired by adam02"), space,
      heading(_("Made with:")),
      entry("Python"), note("http://www.python.org"), space, entry("PyGame"), note("http://www.pygame.org"), space,
      entry("PyOpenGL"), note("http://pyopengl.sourceforge.net"), space, entry("Amanith Framework"), note("http://www.amanith.org"), space,
      entry("Illusoft Collada module 1.4"), note("http://colladablender.illusoft.com"), space,
      entry("Psyco specializing compiler"), note("http://psyco.sourceforge.net"), space,
      entry("MXM Python Midi Package 0.1.4"), note("http://www.mxm.dk/products/public/pythonmidi"), space, space,
      text(bs, c1, "center", _("Source Code available under the GNU General Public License")), text(bs, c2, "center", "http://www.unrealvoodoo.org"),
      ...(sourceUrl ? [text(bs, c2, "center", sourceUrl)] : []),
      space, space, space, space, text(bs, c1, "center", _("Copyright 2006-2008 by Unreal Voodoo")),
    ];
  }

  override shown() { this.engine.input.addKeyListener(this); }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() { this.closed = true; this.music?.fadeout(1000); this.engine.input.removeKeyListener(this); }

  keyPressed(key: string): boolean {
    const c = this.engine.input.controls.getMapping(key);
    if (c === Player.CANCEL || c === Player.KEY1 || c === Player.KEY2 || isReturn(key)) this.engine.view.popLayer(this);
    return true;
  }
  override pointer(_x: number, _y: number, kind: PointerKind) { if (kind === "tap") this.engine.view.popLayer(this); }

  override run(ticks: number) {
    this.time += ticks / 50;
    if (this.ready) this.offset -= ticks / 5000;
    if (this.offset < -6.1) this.engine.view.popLayer(this);
  }

  override render(visibility: number) {
    const s = (1 - visibility) ** 2;
    const t = this.time / 100 + 34, r = 0.5;
    const { width: w, height: h } = this.engine.view.geometry;
    this.backgrounds.forEach((b, i) => {
      const zoom = Math.sin(t / 8) + 3;
      b.transform.reset();
      b.transform.translate(s * 2 * w + w / 2 + (Math.cos(t / 2) * w * r) / 2, h / 2 + (Math.sin(t) * h * r) / 2);
      b.transform.translate(0, -h * (pymod(this.offset + i * 2, 6) - 3));
      b.transform.rotate(Math.sin(t * 4 + i) / 2);
      b.transform.scale(zoom, zoom);
      b.draw();
    });
    this.engine.view.withOrtho(() => {
      gl.translate(-s, 0, 0);
      let y = this.offset;
      for (const e of this.elements) {
        if (y + e.height > 0 && y < 1) e.render(y);
        y += e.height;
        if (y > 1) break;
      }
    });
  }
}
