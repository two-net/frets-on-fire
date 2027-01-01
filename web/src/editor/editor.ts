// The song editor (original: Editor in src/Editor.py).

import { _, format } from "../engine/language.ts";
import type { Engine, KeyListener } from "../engine/types.ts";
import { Layer, type PointerKind } from "../engine/view.ts";
import { Guitar, REFERENCE_FRAME } from "../game/guitar.ts";
import { withCamera } from "../game/guitarScene.ts";
import * as P from "../game/player.ts";
import { colorToHex, hexToColor, isColor, setBaseColor, setSelectedColor } from "../game/theme.ts";
import type { Drawing } from "../gl/drawing.ts";
import { difficulties, type Song } from "../song/song.ts";
import { Note } from "../song/track.ts";
import { estimateBpm, getText, showMessage, withLoading } from "../ui/dialogs.ts";
import { renderBackdrop, wrapText } from "../ui/draw.ts";
import { Menu } from "../ui/menu.ts";

/** What the editor needs from the outside: where songs are saved, and files. */
export interface EditorHost {
  save(song: Song, label: Uint8Array | null): Promise<void>;
  exportZip(song: Song, label: Uint8Array | null): Promise<void>;
  pickLabel(): Promise<Uint8Array | null>;
}

export class Editor extends Layer implements KeyListener {
  readonly guitar: Guitar;
  readonly menu: Menu;
  pos = 0;
  snapPos = 0;
  scrollPos = 0;
  modified = false;
  private time = 0;
  private scrollSpeed = 0;
  private newNotes: Note[] = [];
  private newNotePos = 0;
  private heldFrets = new Set<number>();
  private label: Uint8Array | null = null;
  private readonly controls: P.Controls;
  private readonly background: Drawing;

  constructor(private readonly engine: Engine, readonly song: Song, private readonly host: EditorHost) {
    super();
    this.controls = new P.Controls(engine.config, true);
    this.guitar = new Guitar({
      noteMesh: engine.mesh("note"), keyMesh: engine.mesh("key"), glow: engine.drawing("glow"), neck: engine.drawing("neck"),
      string: engine.drawing("string"), bar: engine.drawing("bar"), note: engine.drawing("note"),
    }, true);
    this.background = engine.drawing("editor");
    const run = (f: () => Promise<void>) => () => void f().catch((e) => showMessage(engine, String(e instanceof Error ? e.message : e)));
    const { info } = song;
    this.menu = new Menu(engine, [
      [_("Save Song"), run(() => this.save())],
      [_("Set Song Name"), run(() => this.setText(_("Enter Song Name"), info.name, (v) => { info.name = v; }))],
      [_("Set Artist Name"), run(() => this.setText(_("Enter Artist Name"), info.artist, (v) => { info.artist = v; }))],
      [_("Set Beats per Minute"), run(() => this.setNumber(_("Enter Beats per Minute Value"), song.bpm, (v) => { if (v > 0) song.setBpm(v); }))],
      [_("Estimate Beats per Minute"), run(() => this.estimateBpm())],
      [_("Set A/V delay"), run(() => this.setNumber(_("Enter A/V delay in milliseconds"), info.delay, (v) => { info.delay = Math.trunc(v); }))],
      [_("Set Cassette Color"), run(() => this.setCassetteColor())],
      [_("Set Cassette Label"), run(() => this.setCassetteLabel())],
      [_("Export as zip"), run(() => host.exportZip(song, this.label))],
      [_("Editing Help"), run(() => this.help())],
      [_("Quit to Main Menu"), run(() => this.quit())],
    ]);
  }

  // ---------------------------------------------------------------- menu

  private async save() {
    if (!this.modified) return showMessage(this.engine, _("There are no changes to save."));
    await withLoading(this.engine, this.host.save(this.song, this.label), _("Saving..."));
    this.modified = false;
    this.label = null;
    await showMessage(this.engine, format(_("'%s' saved."), this.song.info.name));
  }
  private help() {
    return showMessage(this.engine, [_("Editing keys: "), _("Arrows - Move cursor, "), _("Space - Play/pause song, "),
      _("Enter - Make note (hold and move for long notes), "), _("Delete - Delete note, "), _("Page Up/Down - Change difficulty")].join(""));
  }
  private async setText(prompt: string, value: string, set: (v: string) => void) {
    const text = await getText(this.engine, prompt, value);
    if (text) { set(text); this.modified = true; }
  }
  private async setNumber(prompt: string, value: number, set: (v: number) => void) {
    const text = await getText(this.engine, prompt, String(Math.round(value * 1000) / 1000));
    if (!text) return;
    const n = Number(text.replace(",", "."));
    if (!Number.isFinite(n)) return showMessage(this.engine, _("That isn't a number."));
    set(n);
    this.modified = true;
  }
  private async estimateBpm() {
    const bpm = await estimateBpm(this.engine, this.song, _("Tap the Space bar to the beat of the song. Press Enter when done or Escape to cancel."));
    if (bpm !== null) { this.song.setBpm(bpm); this.modified = true; }
  }
  private async setCassetteColor() {
    const { info } = this.song;
    const color = await getText(this.engine, _("Enter cassette color in HTML (#RRGGBB) format."), info.cassetteColor ? colorToHex(info.cassetteColor) : "");
    if (!color) return;
    if (!isColor(color)) return showMessage(this.engine, _("That isn't a color."));
    info.cassetteColor = hexToColor(color);
    this.modified = true;
  }
  private async setCassetteLabel() {
    const label = await this.host.pickLabel();
    if (label) { this.label = label; this.modified = true; }
  }
  private async quit() {
    this.engine.view.popLayer(this);
    this.engine.view.popLayer(this.menu);
  }

  // ---------------------------------------------------------------- input

  override shown() { this.engine.input.addKeyListener(this); }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() { this.song.stop(); this.engine.input.removeKeyListener(this); }

  keyPressed(key: string): boolean {
    if (this.engine.input.controls.getMapping(key) === P.CANCEL) {
      this.controls.releaseAll();
      this.heldFrets.clear();
      this.newNotes = [];
      this.engine.view.pushLayer(this.menu);
      return true;
    }
    if (key === "PageDown") this.changeDifficulty(1);
    else if (key === "PageUp") this.changeDifficulty(-1);
    else if (key === "Delete" || key === "Backspace") this.deleteNotes();
    else if (key === "Space") {
      if (this.song.isPlaying()) this.song.stop();
      else this.song.play(this.pos);
    }
    const c = this.controls.keyPressed(key);
    if (c !== undefined) this.controlPressed(c);
    return true;
  }
  keyReleased(key: string): boolean {
    const c = this.controls.keyReleased(key);
    if (c !== undefined) this.controlReleased(c);
    return true;
  }

  /** Scrolling moves along the song. */
  override pointer(_x: number, _y: number, kind: PointerKind) {
    if (kind === "tap") return;
    this.pos = Math.max(0, this.snapPos + (kind === "up" ? 1 : -1) * (this.song.period / 4));
  }

  private changeDifficulty(step: number) {
    this.song.difficulty = difficulties[(this.song.difficulty.id + step + difficulties.length) % difficulties.length];
  }
  /** Delete the notes under the cursor on the selected string. */
  private deleteNotes() {
    for (const { time, event } of this.song.track.getNotes(this.snapPos, this.snapPos + this.song.period / 4)) {
      if (event.number !== this.guitar.selectedString) continue;
      this.song.track.removeEvent(time, event);
      this.modified = true;
    }
  }

  private controlPressed(control: number) {
    const quarter = this.song.period / 4;
    if (control === P.UP) this.guitar.selectPreviousString();
    else if (control === P.DOWN) this.guitar.selectNextString();
    else if (control === P.LEFT) this.pos = this.snapPos - quarter;
    else if (control === P.RIGHT) this.pos = this.snapPos + quarter;
    else if (P.KEYS.includes(control)) this.heldFrets.add(P.KEYS.indexOf(control));
    else if (control === P.ACTION1 || control === P.ACTION2) {
      this.newNotePos = this.snapPos;
      // Add notes for the frets that are held down or for the selected string
      const frets = this.heldFrets.size ? [...this.heldFrets].sort() : [this.guitar.selectedString];
      this.newNotes = frets.map((f) => new Note(f, quarter));
      this.modified = true;
    }
  }
  private controlReleased(control: number) {
    // A quick press can begin and end between two frames. It should still leave a note behind.
    if (this.newNotes.length) this.updateNewNotes();
    if ((control === P.ACTION1 || control === P.ACTION2) && !this.heldFrets.size) this.newNotes = [];
    else if (P.KEYS.includes(control)) {
      this.heldFrets.delete(P.KEYS.indexOf(control));
      if (!this.heldFrets.size) this.newNotes = [];
    }
  }

  override run(ticks: number) {
    const { song } = this;
    const frames = ticks / REFERENCE_FRAME;
    this.time += ticks / 50;
    this.guitar.run(ticks, this.scrollPos, this.controls);

    const playing = song.isPlaying();
    if (playing) {
      this.pos = song.getPosition() - song.info.delay;
    } else {
      const left = this.controls.getState(P.LEFT), right = this.controls.getState(P.RIGHT);
      if (left !== right) {
        this.pos += (right ? 1 : -1) * song.period * this.scrollSpeed * frames;
        this.scrollSpeed += ticks / 4096;
      } else {
        this.scrollSpeed = 0;
      }
    }
    this.pos = Math.max(0, this.pos);
    const quarter = song.period / 4;
    this.snapPos = Math.trunc(this.pos / quarter + 0.5) * quarter;
    this.updateNewNotes();

    // Ease the view towards the cursor
    if (playing) this.scrollPos = this.pos;
    else this.scrollPos = this.snapPos + (this.scrollPos - this.snapPos) * 0.5 ** frames;
  }

  /** Stretch the notes being added up to the cursor, replacing what was there. */
  private updateNewNotes() {
    if (!this.newNotes.length) return;
    const { track, period } = this.song;
    if (this.snapPos < this.newNotePos) this.newNotes = [];
    for (const note of this.newNotes) {
      track.removeEvent(this.newNotePos, note);
      note.length = Math.max(period / 4, this.snapPos - this.newNotePos);
      for (const { time, event } of track.getNotes(this.newNotePos, this.newNotePos + note.length)) {
        if (event.number !== note.number) continue;
        track.removeEvent(time, event);
        if (time < this.newNotePos) {
          event.length = this.newNotePos - time;
          track.addEvent(time, event);
        }
      }
      track.addEvent(this.newNotePos, note);
    }
  }

  override render(visibility: number) {
    const v = 1 - (1 - visibility) ** 2;
    const { view, data: { font } } = this.engine;
    renderBackdrop(this.engine, this.background, this.time + 3400, 0, true);
    withCamera(view, { origin: [-2, 9, 5.5], target: [2, 0, 5.5] }, () => this.guitar.render(v, this.song, this.scrollPos, this.controls));

    view.withOrtho(() => {
      setSelectedColor();
      const h = font.getStringSize(" ")[1];
      const pad = (n: number, w: number) => String(Math.trunc(n)).padStart(w, "0");
      font.render(`${Math.trunc(this.pos / 60000)}.${pad((this.pos % 60000) / 1000, 2)}'${pad(this.pos % 1000, 3)}`, [0.05, 0.05 - h / 2]);
      font.render(this.song.isPlaying() ? _("Playing") : _("Stopped"), [0.05, 0.05 + h / 2]);
      font.render(this.song.difficulty.text, [0.05, 0.05 + (3 * h) / 2]);
      setBaseColor();
      wrapText(font, [0.5, 0.05 - h / 2], this.song.info.name + (this.modified ? "*" : ""));
    });
  }
}
