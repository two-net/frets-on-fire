// Ties everything together and runs the main loop (original: src/GameEngine.py, src/Engine.py, src/Data.py).

import * as gameData from "virtual:game-data";
import { AudioSystem } from "../audio/audio.ts";
import { openTheme, theme } from "../game/theme.ts";
import { Drawing } from "../gl/drawing.ts";
import { Font } from "../gl/font.ts";
import { gl } from "../gl/gl1.ts";
import { CanvasGlyphs } from "../gl/glyphs.ts";
import { GpuTexture, WebGLBackend } from "../gl/webgl.ts";
import { SongLibrary, type SongStore } from "../song/library.ts";
import { HighScores } from "../song/scores.ts";
import { Assets, dataUrl, decodePicture, fetchBytes } from "./assets.ts";
import { defineMod, type Config, type Store } from "./config.ts";
import { Input } from "./input.ts";
import { isRightToLeft, language } from "./language.ts";
import { BALL1, BALL2, LEFT_ARROW, RIGHT_ARROW, STAR1, STAR2, type Data, type Engine, type Sound } from "./types.ts";
import { View, type PointerKind } from "./view.ts";

// The originals may not be passed on, so the public version has others that look similar. They are
// scaled so that text comes out as wide as in the original, and so wraps in the same places.
const textFonts = {
  original: { url: dataUrl("default.ttf"), size: 22, height: 35, ascent: 25 },
  latin: { url: new URL("../../assets/fonts/Risque-Regular.ttf", import.meta.url).href, size: 28, height: 35, ascent: 26 },
  other: { url: new URL("../../assets/fonts/LibertinusSerif-Regular.ttf", import.meta.url).href, size: 29, height: 35, ascent: 26 },
};
const titleFonts = {
  original: { url: dataUrl("title.ttf"), size: 108, height: 132, ascent: 111 },
  free: { url: new URL("../../assets/fonts/MetalMania-Regular.ttf", import.meta.url).href, size: 72, height: 132, ascent: 108 },
};
/** More pixels than this are not worth their cost: it is a full 4K screen. */
const MAX_PIXELS = 3840 * 2160;


export class GameEngine implements Engine {
  readonly view = new View();
  readonly audio = new AudioSystem();
  readonly backend: WebGLBackend;
  readonly assets: Assets;
  readonly input: Input;
  readonly songs: SongLibrary;
  readonly scores: HighScores;
  data!: Data;
  readonly mods: string[];
  /** Called once a frame, before anything is drawn. */
  onFrame: () => void = () => {};
  /** For the tests: how long recent frames took, in milliseconds. */
  readonly frameTimes: number[] = [];
  private readonly sounds = new Map<string, Promise<Sound>>();
  private frameTime = performance.now();
  private eventTime: number | null = null;
  private glyphs: [CanvasGlyphs, number][] = [];
  private lastError = "";

  constructor(private readonly canvas: HTMLCanvasElement, textField: HTMLInputElement, readonly config: Config, store: Store | null, stores: SongStore[]) {
    for (const m of gameData.mods) defineMod(m);
    this.mods = gameData.mods.filter((m) => config.get<boolean>("mods", `mod_${m}`));
    this.backend = gl.backend = new WebGLBackend(canvas);
    this.assets = new Assets(this.backend, this.mods, matchMedia("(pointer: coarse)").matches ? 2048 : 4096);
    this.input = new Input(config, textField, (time, run) => this.handle(time, run));
    this.input.onActivity = () => this.audio.unlock();
    this.scores = new HighScores(store);
    this.songs = new SongLibrary(stores, {
      openAudio: (stems) => this.audio.openSong(stems, () => this.time),
      loadTexture: (name, data) => this.loadTexture(name, data),
    });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.handlePointer();
  }

  get time() { return this.eventTime ?? this.frameTime; }
  /** Runs something with the clock set to the moment an event happened. */
  at<T>(time: number, run: () => T): T {
    const before = this.eventTime;
    this.eventTime = time;
    try { return run(); } finally { this.eventTime = before; }
  }
  private handle(time: number, run: () => void) { try { this.at(time, run); } catch (e) { this.report(e); } }

  // ---------------------------------------------------------------- loading

  /** What is needed to show a loading screen. */
  async loadBasics() {
    // The original font only has the letters that English needs
    const textFont = ["russian", "hebrew"].includes(language) ? textFonts.other
      : gameData.files.includes("default.ttf") && !language ? textFonts.original : textFonts.latin;
    const titleFont = gameData.files.includes("title.ttf") ? titleFonts.original : titleFonts.free;
    const fonts = [["Game Text", textFont.url], ["Game Title", titleFont.url]];
    await Promise.all([
      this.assets.loadInis(["theme.ini", "stage.ini"]),
      this.assets.loadPictures(["loading", "star1", "star2", "left", "right", "ball1", "ball2"]),
      ...fonts.map(async ([family, url]) => { document.fonts.add(await new FontFace(family, `url("${url}")`).load()); }),
    ]);
    openTheme(this.assets.ini("theme.ini"));

    const options = { scale: this.config.get<number>("video", "fontscale"), reversed: isRightToLeft() };
    const text = new CanvasGlyphs(this.backend, "text", `"Game Text", serif`, textFont);
    const title = new CanvasGlyphs(this.backend, "title", `"Game Title", "Game Text", serif`, titleFont, "0123456789");
    this.glyphs = [[text, options.scale], [title, options.scale * 1.25]];
    const font = new Font(text, options), bigFont = new Font(title, options);
    for (const f of [font, bigFont]) {
      for (const [ch, name] of [[STAR1, "star1"], [STAR2, "star2"], [LEFT_ARROW, "left"], [RIGHT_ARROW, "right"], [BALL1, "ball1"], [BALL2, "ball2"]]) {
        f.setCustomGlyph(ch, this.assets.texture(name));
      }
    }
    const silent: Sound = { play() {}, stop() {}, setVolume() {}, fadeout() {} };
    this.data = { font, bigFont, loadingImage: this.drawing("loading"), acceptSound: silent, cancelSound: silent, startSound: silent, selectSound: silent, screwUpSound: silent };
    this.resize();
  }

  async loadRest() {
    const load = async (...names: string[]) => {
      const sounds = await Promise.all(names.map((n) => this.sound(n)));
      return sounds;
    };
    const volume = this.config.get<number>("audio", "guitarvol");
    const [[accept, cancel, start], select, screwUp] = await Promise.all([
      load("in", "out", "start"), load("crunch1", "crunch2", "crunch3"), load("fiba1", "fiba2", "fiba3", "fiba4", "fiba5", "fiba6"),
      this.assets.loadPictures(this.assets.gamePictures), this.assets.loadMeshes(),
    ]);
    for (const s of [accept, cancel, start, ...select]) s.setVolume(volume);
    const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
    const { font, bigFont, loadingImage } = this.data;
    this.data = {
      font, bigFont, loadingImage, acceptSound: accept, cancelSound: cancel, startSound: start,
      get selectSound() { return pick(select); },
      get screwUpSound() { return pick(screwUp); },
    };
  }

  drawing(name: string) { return new Drawing(this.assets.texture(name), this.view.geometry); }
  mesh(name: string) { return this.assets.mesh(name); }
  ini(name: string) { return this.assets.ini(name); }
  sound(name: string): Promise<Sound> {
    let s = this.sounds.get(name);
    if (!s) this.sounds.set(name, (s = fetchBytes(dataUrl(`${name}.ogg`)).then((d) => this.audio.decode(d)).then((b) => this.audio.soundFrom(b))));
    return s;
  }
  private async loadTexture(name: string, data: Uint8Array) {
    const load = () => decodePicture(new Blob([data as BlobPart]), 2048);
    const size = await load();
    const texture = new GpuTexture(name, [size.width, size.height], load, true);
    size.close?.();
    return this.backend.addTexture(texture);
  }

  // ---------------------------------------------------------------- the main loop

  start() {
    const frame = () => {
      requestAnimationFrame(frame);
      const now = performance.now();
      const ticks = Math.min(now - this.frameTime, 200);
      this.frameTime = now;
      this.audio.clock.update();
      this.input.run();
      try {
        this.onFrame();
        this.view.run(ticks);
        if (!this.backend.lost) this.draw();
      } catch (e) { this.report(e); }
      this.frameTimes.push(ticks);
      if (this.frameTimes.length > 600) this.frameTimes.splice(0, 300);
    };
    requestAnimationFrame(frame);
  }
  private draw() {
    gl.reset();
    this.backend.beginFrame();
    gl.clear(...theme.backgroundColor);
    this.view.render();
    this.backend.endFrame();
  }

  /** The loop must go on, so log a problem once instead of stopping, or repeating it for every frame. */
  private report(e: unknown) {
    const text = String(e instanceof Error ? e.stack : e);
    if (text !== this.lastError) console.error(e);
    this.lastError = text;
  }

  restart() { location.reload(); }

  // ---------------------------------------------------------------- the window

  /** The part of the canvas that is drawn on, in canvas pixels from the top left. */
  private area = { x: 0, y: 0, width: 1, height: 1 };

  private resize() {
    const { canvas } = this;
    const cssWidth = canvas.clientWidth || 1, cssHeight = canvas.clientHeight || 1;
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (cssWidth * cssHeight)));
    const w = Math.max(1, Math.round(cssWidth * ratio)), h = Math.max(1, Math.round(cssHeight * ratio));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    // Everything is laid out for at least 4:3. A narrower window gets bars above and below.
    const height = Math.min(h, Math.round((w * 3) / 4));
    this.area = { x: 0, y: Math.round((h - height) / 2), width: w, height };
    this.backend.setViewport(0, h - height - this.area.y, w, height);
    this.view.setAspectRatio(w / height);
    for (const [g, scale] of this.glyphs) g.setResolution((height / 480) * 1.28 * scale);
  }

  /** Where a point in the window is on the 1 x 0.75 page that menus are laid out on. */
  toPage(clientX: number, clientY: number): [number, number] {
    const box = this.canvas.getBoundingClientRect(), ratio = this.canvas.width / box.width;
    const x = ((clientX - box.left) * ratio - this.area.x) / this.area.width, y = ((clientY - box.top) * ratio - this.area.y) / this.area.height;
    return [this.view.left + x * (this.view.right - this.view.left), y * 0.75];
  }

  /** Taps and clicks, and scrolling by wheel or swipe. */
  private handlePointer() {
    const STEP = 36;
    let start: { id: number; x: number; y: number; last: number; moved: boolean } | null = null;
    const send = (x: number, y: number, kind: PointerKind, time: number) =>
      this.handle(time, () => this.view.topLayer?.pointer?.(...this.toPage(x, y), kind));
    this.canvas.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, last: e.clientY, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (start?.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) start.moved = true;
      for (; Math.abs(e.clientY - start.last) >= STEP; start.last += STEP * Math.sign(e.clientY - start.last)) {
        send(start.x, start.y, e.clientY < start.last ? "down" : "up", performance.now());
      }
    });
    this.canvas.addEventListener("pointerup", (e) => {
      // Touches only count as permission to play sound when they end
      this.input.onActivity();
      this.input.focusText();
      if (start?.id === e.pointerId && !start.moved) send(e.clientX, e.clientY, "tap", performance.now());
      start = null;
    });
    this.canvas.addEventListener("pointercancel", () => { start = null; });
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    let wheel = 0;
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      wheel += e.deltaMode ? e.deltaY * 40 : e.deltaY;
      for (; Math.abs(wheel) >= 50; wheel -= 50 * Math.sign(wheel)) send(e.clientX, e.clientY, wheel > 0 ? "down" : "up", performance.now());
    }, { passive: false });
  }
}
