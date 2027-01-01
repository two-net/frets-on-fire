// The song picker: a shelf of cassettes, or a compact list (original: SongChooser in src/Dialogs.py).

import { _, format } from "../engine/language.ts";
import { STAR1, STAR2, isReturn, type Engine, type KeyListener } from "../engine/types.ts";
import { Layer, type PointerKind } from "../engine/view.ts";
import { withCamera, type Camera } from "../game/guitarScene.ts";
import * as Player from "../game/player.ts";
import { setBaseColor, setSelectedColor, type Color } from "../game/theme.ts";
import type { Drawing } from "../gl/drawing.ts";
import { gl, type Texture } from "../gl/gl1.ts";
import type { Mesh } from "../gl/mesh.ts";
import { parentLibrary, type LibraryItem, type SongItem } from "../song/library.ts";
import type { Song } from "../song/song.ts";
import { renderBackdrop, wrapText } from "./draw.ts";

/** An entry that does something, like "Add songs". It looks like a library. */
export interface ActionItem { kind: "action"; id: string; name: string; description: string; run: () => void }
export type ChooserItem = SongItem | LibraryItem | ActionItem;

export interface ChooserOptions {
  selected?: string;
  library?: string;
  actions?: ActionItem[];
  includeTutorials?: boolean;
  /** Called for the Delete key on one of the player's own songs. */
  onDelete?: (item: SongItem) => void;
}

const cassetteHeight = 0.8, cassetteWidth = 4, libraryHeight = 1.2, libraryWidth = 4;

export class SongChooser extends Layer implements KeyListener {
  items: ChooserItem[] = [];
  selectedIndex = 0;
  /** The song that was picked, or null if the player backed out. */
  chosen: SongItem | null = null;
  library: string;
  private accepted = false;
  private time = 0;
  private angles: number[] = [];
  private labels = new Map<string, Texture | null>();
  private selectedOffset = 0;
  private cameraOffset = 0;
  private searchText = "";
  private showCassettes: boolean;
  private sortByArtist: boolean;
  private readonly autoPreview: boolean;
  private previewCountdown = 1024;
  private previewRequest = 0;
  private loadingPreview = false;
  private preview: Song | null = null;
  private previewId = "";
  /** Where each item was last drawn, for taps: the item's index, top and bottom. */
  private rows: [number, number, number][] = [];
  private readonly camera: Camera = { origin: [0, 0, 0], target: [0, 0, 0] };
  private readonly background: Drawing;
  private readonly meshes: Record<"cassette" | "label" | "library" | "library_label", Mesh>;

  constructor(private readonly engine: Engine, private readonly prompt: string, private readonly options: ChooserOptions = {}) {
    super();
    this.library = options.library ?? "";
    this.showCassettes = !engine.config.get("game", "compactlist");
    this.autoPreview = engine.config.get("game", "autopreview");
    this.sortByArtist = engine.config.get("game", "artistsort");
    this.background = engine.drawing("cassette");
    this.meshes = { cassette: engine.mesh("cassette"), label: engine.mesh("label"), library: engine.mesh("library"), library_label: engine.mesh("library_label") };
  }

  /** Reads the songs of the current library. Must finish before the chooser is shown. */
  async load(selected = this.options.selected, keepPlace = false) {
    let items = await this.engine.songs.getItems(this.library, { sortByArtist: this.sortByArtist });
    if (!items.length && this.library) {
      this.library = "";
      items = await this.engine.songs.getItems("", { sortByArtist: this.sortByArtist });
    }
    // Look only now, as the player may have moved on while the songs were being read
    if (keepPlace) selected = this.selected?.id;
    this.items = [...items.filter((i) => i.kind !== "song" || !i.info.tutorial || this.options.includeTutorials), ...(this.options.actions ?? [])];
    this.angles = this.items.map(() => 0);
    this.searchText = "";
    const index = this.items.findIndex((i) => i.id === selected);
    this.selectedIndex = index >= 0 ? index : keepPlace ? Math.max(0, Math.min(this.selectedIndex, this.items.length - 1)) : 0;
    await Promise.all([...this.items.filter((i) => i.kind === "library"), ...(this.selected ? [this.selected] : [])].map((i) => this.loadLabel(i)));
    this.select(this.selectedIndex);
  }

  /** Reads the songs again after something changed, leaving the cursor where it is. */
  refresh() { return this.load(undefined, true); }

  get selected(): ChooserItem | undefined { return this.items[this.selectedIndex]; }

  private async loadLabel(item: ChooserItem) {
    if (item.kind === "action" || this.labels.has(item.id)) return;
    this.labels.set(item.id, null);
    try { this.labels.set(item.id, await this.engine.songs.loadLabel(item.id)); }
    catch (e) { console.warn(`Could not load the label of "${item.id}":`, e); }
  }

  override shown() {
    this.engine.input.addKeyListener(this, true);
    this.engine.input.enableKeyRepeat();
  }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() {
    this.stopPreview();
    this.engine.input.removeKeyListener(this);
    this.engine.input.disableKeyRepeat();
  }

  private select(index: number) {
    this.selectedIndex = index;
    this.previewCountdown = 1024;
    if (this.selected) void this.loadLabel(this.selected);
  }

  private move(step: number) {
    const n = this.items.length;
    if (!n) return;
    if (this.selected && this.matches(this.selected)) {
      // With a filter, skip to the next match. Steps of ten could miss every match, so finish in steps of one.
      let i = (((this.selectedIndex + step) % n) + n) % n;
      for (let tries = 0; !this.matches(this.items[i]) && tries < n; tries++) i = (i + Math.sign(step) + n) % n;
      this.select(i);
    }
    if (!this.preview && this.autoPreview) this.engine.data.selectSound.play();
  }

  private accept() {
    const item = this.selected;
    if (!item || !this.matches(item)) return;
    if (item.kind === "action") {
      item.run();
    } else if (item.kind === "library") {
      this.library = item.id;
      void this.load("");
    } else {
      this.chosen = item;
      this.close();
    }
    if (!this.preview && this.autoPreview) this.engine.data.acceptSound.play();
  }

  /** Close without choosing anything. */
  close() { this.accepted = true; this.engine.view.popLayer(this); }

  keyPressed(key: string, text: string): boolean {
    if (this.accepted) return true;
    const c = this.engine.input.controls.getMapping(key);
    if (c === Player.KEY1 || isReturn(key)) {
      this.accept();
    } else if (c === Player.CANCEL || c === Player.KEY2) {
      if (this.library) {
        const from = this.library;
        this.library = parentLibrary(from);
        void this.load(from);
      } else {
        this.close();
      }
      if (!this.preview) this.engine.data.cancelSound.play();
    } else if (c === Player.UP || c === Player.ACTION1) this.move(-1);
    else if (c === Player.DOWN || c === Player.ACTION2) this.move(1);
    else if (key === "PageUp") this.move(-10);
    else if (key === "PageDown") this.move(10);
    else if (key === "Backspace") { this.searchText = this.searchText.slice(0, -1); this.search(); }
    else if (key === "Delete") { if (this.selected?.kind === "song" && this.selected.own) this.options.onDelete?.(this.selected); }
    else if (key === "Space") this.togglePreview();
    else if (key === "Home") this.toggleSort();
    else if (key === "Tab") this.showCassettes = !this.showCassettes;
    else if (text && text > " ") { this.searchText += text; this.search(); }
    return true;
  }

  override pointer(x: number, y: number, kind: PointerKind) {
    if (this.accepted) return;
    if (kind !== "tap") { this.move(kind === "down" ? 1 : -1); return; }
    const row = this.rows.find(([, top, bottom]) => y >= top && y < bottom);
    if (x > 0.58 || (row && row[0] === this.selectedIndex)) this.accept();
    else if (row) { this.select(row[0]); if (!this.preview) this.engine.data.selectSound.play(); }
  }

  private toggleSort() {
    this.sortByArtist = !this.sortByArtist;
    const key = (i: ChooserItem) => i.kind === "action" ? "\uffff" : this.sortByArtist ? (i.kind === "song" ? i.artist.toLowerCase() : "0") : i.name.toLowerCase();
    // As in the original, the cursor stays where it is on the shelf and the songs move underneath it
    this.items = this.items.map((item) => ({ item, key: key(item) })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((o) => o.item);
    this.select(this.selectedIndex);
  }

  private matches(item: ChooserItem): boolean {
    const needle = this.searchText.toLowerCase();
    return !needle || item.name.toLowerCase().includes(needle) || (item.kind === "song" && item.artist.toLowerCase().includes(needle));
  }
  private search() {
    if (!this.searchText) return;
    const i = this.items.findIndex((item) => this.matches(item));
    if (i >= 0) this.select(i);
  }

  // ---------------------------------------------------------------- preview

  private stopPreview() {
    this.previewRequest++;
    this.loadingPreview = false;
    this.previewId = "";
    const song = this.preview;
    this.preview = null;
    if (song) { song.fadeout(1000); setTimeout(() => song.dispose(), 1500); }
  }

  private togglePreview() {
    if (this.selected?.kind !== "song") return;
    if (this.previewId === this.selected.id) this.stopPreview();
    else void this.startPreview();
  }

  private async startPreview() {
    const item = this.selected;
    if (item?.kind !== "song") return;
    this.stopPreview();
    const request = this.previewRequest;
    this.previewId = item.id;
    this.loadingPreview = true;
    try {
      const song = await this.engine.songs.loadSong(item.id, { playbackOnly: true });
      if (request !== this.previewRequest) { song.dispose(); return; }
      const { config } = this.engine;
      song.setGuitarVolume(config.get("audio", "guitarvol"));
      song.setBackgroundVolume(config.get("audio", "songvol"));
      song.setRhythmVolume(config.get("audio", "rhythmvol"));
      song.play();
      this.preview = song;
    } catch (e) {
      console.warn(`Could not preview "${item.id}":`, e);
    } finally {
      if (request === this.previewRequest) this.loadingPreview = false;
    }
  }

  override run(ticks: number) {
    this.time += ticks / 50;
    if (this.previewCountdown > 0) {
      this.previewCountdown -= ticks;
      if (this.previewCountdown <= 0 && this.autoPreview && !this.accepted && this.previewId !== this.selected?.id) void this.startPreview();
    }
    this.cameraOffset -= (this.cameraOffset - this.selectedOffset) * Math.min(1, ticks / 192);
    this.angles = this.angles.map((a, i) => (i === this.selectedIndex ? Math.min(90, a + ticks / 2) : Math.max(0, a - ticks / 2)));
  }

  // ---------------------------------------------------------------- drawing

  override render(visibility: number) {
    const v = (1 - visibility) ** 2;
    const { view } = this.engine;
    renderBackdrop(this.engine, this.background, this.time, v, true);
    this.rows = [];
    if (this.showCassettes) this.renderShelf(v);
    else view.withOrtho(() => this.renderList(v));
    view.withOrtho(() => this.renderInfo(v));
  }

  private renderShelf(v: number) {
    const offset = 10 * v ** 2;
    this.camera.origin = [-10 + offset, -this.cameraOffset, 4 + offset];
    this.camera.target = [offset, -this.cameraOffset, 2.5 + offset];
    gl.enable("depth");
    gl.depthMask(true);
    withCamera(this.engine.view, this.camera, () => {
      let y = 0;
      this.items.forEach((item, i) => {
        if (!this.matches(item)) return;
        const isSong = item.kind === "song", selected = i === this.selectedIndex;
        const c = Math.sin((this.angles[i] * Math.PI) / 180);
        const h = isSong ? c * cassetteWidth + (1 - c) * cassetteHeight : c * libraryWidth + (1 - c) * libraryHeight;
        const d = (y + h * 0.5 + this.camera.origin[1]) / (4 * (this.camera.target[2] - this.camera.origin[2]));
        if (selected) { this.selectedOffset = y + h / 2; setSelectedColor(); }
        else setBaseColor();

        const top = gl.project(0, 0);
        gl.translate(0, -h / 2, 0);
        gl.pushMatrix();
        if (Math.abs(d) < 1.2) {
          const label = this.labels.get(item.id) ?? null;
          if (isSong) {
            gl.rotate(this.angles[i], 0, 0, 1);
            this.renderCassette(item.info.cassetteColor, label);
          } else {
            gl.rotate(-this.angles[i], 0, 0, 1);
            if (selected) gl.rotate(this.time * 4, 1, 0, 0);
            this.renderLibrary(item.kind === "library" ? item.color : undefined, label);
          }
        }
        gl.popMatrix();
        gl.translate(0, -h / 2, 0);
        const bottom = gl.project(0, 0);
        this.rows.push([i, 0.375 * (1 - top[1] / top[3]), 0.375 * (1 - bottom[1] / bottom[3])]);
        y += h;
      });
    });
    gl.disable("depth");
    gl.depthMask(false);
  }

  private renderCassette(color: Color | undefined, label: Texture | null) {
    if (color) gl.color(...color);
    this.meshes.cassette.render("Mesh_001");
    gl.color(0.1, 0.1, 0.1);
    this.meshes.cassette.render("Mesh");
    if (label) this.renderLabel(label, () => this.meshes.label.render("Mesh_001"));
  }
  private renderLibrary(color: Color | undefined, label: Texture | null) {
    if (color) gl.color(...color);
    gl.enable("normalize");
    this.meshes.library.render("Mesh_001");
    gl.color(0.1, 0.1, 0.1);
    this.meshes.library.render("Mesh");
    if (label) this.renderLabel(label, () => this.meshes.library_label.render());
    gl.disable("normalize");
  }
  private renderLabel(label: Texture, draw: () => void) {
    gl.enable("texture");
    gl.bindTexture(label);
    gl.color(1, 1, 1);
    gl.matrixMode("texture");
    gl.scale(1, -1, 1);
    gl.matrixMode("modelview");
    draw();
    gl.matrixMode("texture");
    gl.loadIdentity();
    gl.matrixMode("modelview");
    gl.disable("texture");
  }

  private renderList(v: number) {
    const { font } = this.engine.data;
    const box = (x1: number, y1: number, x2: number, y2: number) => { gl.vertex(x1, y1); gl.vertex(x1, y2); gl.vertex(x2, y2); gl.vertex(x2, y1); };
    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    gl.begin("quads");
    gl.color(0, 0, 0, 0.2);
    box(0.04, 0.02, 0.58, 0.652);
    gl.end();
    gl.begin("line_loop");
    setBaseColor(1 - v);
    box(0.04, 0.02, 0.58, 0.652);
    gl.end();

    const shown = this.items.map((item, i) => ({ item, i })).filter(({ item }) => this.matches(item));
    const select = shown.findIndex(({ i }) => i === this.selectedIndex) + 1;
    const scale = 0.0008, line = font.getHeight() * scale;
    const wrap = { rightMargin: 0.57, scale, hide: true, hideString: "..." };
    let y = 0;
    for (const [n, { item, i }] of shown.entries()) {
      if (n + 1 < select - 5) continue;
      gl.begin("quads");
      if (i === this.selectedIndex) gl.color(1, 1, 1, 0.1);
      else gl.color(0, 0, 0, (n + 1) % 2 === 0 ? 0.3 : 0.5);
      box(0.045, y + line, 0.575, y + 3 * line);
      gl.end();
      this.rows.push([i, y + line, y + 3 * line]);
      const artist = item.kind === "song" ? item.artist : item.kind === "library" ? _("Songs library") : item.description;
      const [first, second] = this.sortByArtist ? [artist, item.name] : [item.name, artist];
      setSelectedColor(1 - v);
      y = wrapText(font, [0.05, y + line], first, wrap)[1];
      setBaseColor(1 - v);
      y = wrapText(font, [0.07, y + line], second, wrap)[1];
      if (y + 2 * line >= 0.65) break;
    }

    // Scrollbar
    const top = 0.02 + 0.59 * (shown.length > 1 ? (select - 1) / (shown.length - 1) : 0);
    gl.begin("quads");
    setBaseColor(1 - v);
    gl.vertex(0.575, top);
    setBaseColor((1 - v) * 0.3);
    gl.vertex(0.575, top + 0.04);
    gl.vertex(0.586, top + 0.04);
    gl.vertex(0.586, top);
    gl.end();
  }

  private renderInfo(v: number) {
    const { font } = this.engine.data;
    const item = this.selected;
    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    setBaseColor(1 - v);

    if (this.searchText) {
      let text = `${format(_("Filter: %s"), this.searchText)}|`;
      if (!item || !this.matches(item)) text += ` (${_("Not found")})`;
      font.render(text, [0.05, 0.7 + v], 0.001);
    } else if (this.loadingPreview) {
      font.render(_("Loading Preview..."), [0.05, 0.7 + v], 0.001);
    } else if (!this.autoPreview) {
      font.render(_("Press Space to Preview"), [0.05, 0.7 + v], 0.001);
    }

    const x = 0.6;
    font.render(this.prompt, [x, 0.05 - v]);
    setSelectedColor(1 - v);
    if (!item || !this.matches(item)) return;

    const f = ((90 - this.angles[this.selectedIndex]) / 90) ** 2;
    const pos = wrapText(font, [x, 0.15], item.name, { visibility: f, scale: 0.0016 });
    const line = font.getHeight() * 0.0016;
    setBaseColor(1 - v);
    if (item.kind === "library") {
      const count = item.songCount === 1 ? _("One song in this library") : format(_("%d songs in this library"), item.songCount);
      wrapText(font, [x, pos[1] + 3 * line], count, { visibility: f, scale: 0.0016 });
      return;
    }
    if (item.kind === "action") {
      wrapText(font, [x, pos[1] + 2 * line], item.description, { visibility: f, scale: 0.0012 });
      return;
    }
    wrapText(font, [x, pos[1] + line], item.artist, { visibility: f, scale: 0.0016 });

    const scale = 0.0011;
    const h = font.getStringSize(this.prompt, scale)[1];
    let y = (item.difficulties.length > 3 ? 0.42 : 0.5) + f / 2;
    for (const d of item.difficulties) {
      const best = this.engine.scores.get(item.id, d)[0];
      const stars = best?.stars ?? 0;
      setBaseColor(1 - v);
      font.render(d.text, [x, y], scale);
      font.render(STAR2.repeat(stars) + STAR1.repeat(5 - stars), [x, y + h], scale * 0.9);
      setSelectedColor(1 - v);
      font.render(best ? String(Math.trunc(best.score)) : "---", [x + 0.15, y], scale);
      font.render(best?.name ?? "---", [x + 0.15, y + h], scale);
      y += 2 * h + f / 4;
    }
  }
}
