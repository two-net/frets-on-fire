// The neck, the notes on it, and which of them count as hit (original: src/Guitar.py).

import { gl } from "../gl/gl1.ts";
import type { Drawing } from "../gl/drawing.ts";
import type { Mesh } from "../gl/mesh.ts";
import { Note, Tempo, type TimedNote } from "../song/track.ts";
import type { Song } from "../song/song.ts";
import { ACTION1, ACTION2, KEYS, type Controls } from "./player.ts";
import { setBaseColor, setSelectedColor, theme } from "./theme.ts";

export interface GuitarArt { noteMesh: Mesh; keyMesh: Mesh; glow: Drawing; neck: Drawing; string: Drawing; bar: Drawing; note: Drawing }

const pymod = (a: number, n: number) => ((a % n) + n) % n;
/** The frame length the original's per-frame easing was tuned for (80 frames per second). */
export const REFERENCE_FRAME = 12.5;

export class Guitar {
  readonly boardWidth = 4;
  readonly boardLength = 12;
  readonly beatsPerBoard = 5;
  readonly strings = 5;
  fretWeight = [0, 0, 0, 0, 0];
  fretActivity = [0, 0, 0, 0, 0];
  playedNotes: TimedNote[] = [];
  selectedString = 0;
  time = 0;
  pickStartPos = 0;
  leftyMode = false;
  currentBpm = 50;
  currentPeriod = 60000 / 50;
  targetBpm = 50;
  lastBpmChange = -1;
  baseBeat = 0;
  earlyMargin = 0;
  lateMargin = 0;
  noteReleaseMargin = 0;

  constructor(private readonly art: GuitarArt, readonly editorMode = false) { this.setBPM(this.currentBpm); }

  selectPreviousString() { this.selectedString = pymod(this.selectedString - 1, this.strings); }
  selectString(n: number) { this.selectedString = pymod(n, this.strings); }
  selectNextString() { this.selectedString = pymod(this.selectedString + 1, this.strings); }

  setBPM(bpm: number) {
    this.earlyMargin = this.lateMargin = 60000 / bpm / 3.5;
    this.noteReleaseMargin = 60000 / bpm / 2;
    this.baseBeat = 0;
  }

  // ---------------------------------------------------------------- drawing

  private get beatsPerUnit() { return this.beatsPerBoard / this.boardLength; }

  private renderNeck(visibility: number, pos: number) {
    const w = this.boardWidth, l = this.boardLength, beatsPerUnit = this.beatsPerUnit;
    const project = (beat: number) => (0.5 * beat) / beatsPerUnit;
    const offset = (pos - this.lastBpmChange) / this.currentPeriod + this.baseBeat;
    const row = (z: number, beat: number) => {
      gl.texCoord(0, project(offset + beat));
      gl.vertex(-w / 2, 0, z);
      gl.texCoord(1, project(offset + beat));
      gl.vertex(w / 2, 0, z);
    };
    gl.enable("texture");
    gl.bindTexture(this.art.neck.texture);
    gl.begin("triangle_strip");
    gl.color(1, 1, 1, 0);
    row(-2, -2 * beatsPerUnit);
    gl.color(1, 1, 1, visibility);
    row(-1, -1 * beatsPerUnit);
    row(l * 0.7, l * beatsPerUnit * 0.7);
    gl.color(1, 1, 1, 0);
    row(l, l * beatsPerUnit);
    gl.end();
    gl.disable("texture");
  }

  private renderTracks(visibility: number) {
    const w = this.boardWidth / this.strings;
    let v = 1 - visibility;

    if (this.editorMode) {
      const x = (2 - this.selectedString) * w;
      const s = (2 * w) / this.strings;
      const z1 = -0.5 * visibility ** 2;
      const z2 = (this.boardLength - 0.5) * visibility ** 2;
      gl.color(1, 1, 1, 0.15);
      gl.begin("triangle_strip");
      gl.vertex(x - s, 0, z1);
      gl.vertex(x + s, 0, z1);
      gl.vertex(x - s, 0, z2);
      gl.vertex(x + s, 0, z2);
      gl.end();
    }

    const sw = 0.035;
    gl.enable("texture");
    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    setBaseColor(1 - v);
    gl.bindTexture(this.art.string.texture);
    for (let n = this.strings - 1; n >= 0; n--) {
      gl.begin("triangle_strip");
      gl.texCoord(0, 0); gl.vertex((n - 2) * w - sw, -v, -2);
      gl.texCoord(1, 0); gl.vertex((n - 2) * w + sw, -v, -2);
      gl.texCoord(0, 1); gl.vertex((n - 2) * w - sw, -v, this.boardLength);
      gl.texCoord(1, 1); gl.vertex((n - 2) * w + sw, -v, this.boardLength);
      gl.end();
      v *= 2;
    }
    gl.disable("texture");
  }

  private renderBars(visibility: number, pos: number) {
    const w = this.boardWidth, v = 1 - visibility, sw = 0.04;
    const currentBeat = (pos - this.lastBpmChange) / this.currentPeriod;
    const strip = (y: number, z: number) => {
      gl.begin("triangle_strip");
      gl.texCoord(0, 0); gl.vertex(-w / 2, y, z + sw);
      gl.texCoord(0, 1); gl.vertex(-w / 2, y, z - sw);
      gl.texCoord(1, 0); gl.vertex(w / 2, y, z + sw);
      gl.texCoord(1, 1); gl.vertex(w / 2, y, z - sw);
      gl.end();
    };

    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    gl.enable("texture");
    gl.bindTexture(this.art.bar.texture);
    gl.pushMatrix();
    for (let beat = Math.trunc(currentBeat); beat < currentBeat + this.beatsPerBoard; beat += this.editorMode ? 0.25 : 1) {
      const z = (beat - currentBeat) / this.beatsPerUnit;
      let c = 1;
      if (z > this.boardLength * 0.8) c = (this.boardLength - z) / (this.boardLength * 0.2);
      else if (z < 0) c = Math.max(0, 1 + z);
      // The turns add up from bar to bar, which makes the bars fan in as the board appears
      gl.rotate(v * 90, 0, 0, 1);
      setBaseColor(visibility * c * (pymod(beat, 1) < 0.001 ? 0.75 : 0.5));
      strip(-v, z);
    }
    gl.popMatrix();

    setSelectedColor(visibility * 0.5);
    strip(0, 0);
    gl.disable("texture");
  }

  private renderNote(length: number, color: [number, number, number, number], flat: boolean, tailOnly: boolean, isTappable: boolean) {
    gl.color(...color);
    gl.enable("texture");
    gl.bindTexture(this.art.note.texture);
    if (flat) gl.scale(1, 0.1, 1);

    const s = 0.1, l = length + 0.00001;
    gl.begin("triangle_strip");
    gl.texCoord(0, 0); gl.vertex(-s, 0, 0);
    gl.texCoord(1, 0); gl.vertex(s, 0, 0);
    gl.texCoord(0, 1); gl.vertex(-s, 0, l);
    gl.texCoord(1, 1); gl.vertex(s, 0, l);
    gl.end();
    gl.disable("texture");
    if (tailOnly) return;

    const [r, g, b, a] = color;
    gl.pushMatrix();
    gl.enable("depth");
    gl.depthMask(true);
    if (a > 0.9) gl.disable("blend");
    this.art.noteMesh.render("Mesh_001");
    if (isTappable) this.art.noteMesh.render("Mesh_003");
    gl.color(0.75 * r, 0.75 * g, 0.75 * b, a);
    this.art.noteMesh.render("Mesh");
    gl.color(0.25 * r, 0.25 * g, 0.25 * b, a);
    this.art.noteMesh.render("Mesh_002");
    gl.depthMask(false);
    gl.popMatrix();
    gl.enable("blend");
  }

  private renderNotes(visibility: number, song: Song, pos: number) {
    // Update dynamic period
    this.currentPeriod = 60000 / this.currentBpm;
    const period = this.currentPeriod, beatsPerUnit = this.beatsPerUnit;
    const w = this.boardWidth / this.strings;

    for (const { time, event } of song.track.getEvents(pos - period * 2, pos + period * this.beatsPerBoard)) {
      if (event instanceof Tempo) {
        if ((pos - time > period || this.lastBpmChange < 0) && time > this.lastBpmChange) {
          this.baseBeat += (time - this.lastBpmChange) / period;
          this.targetBpm = event.bpm;
          this.lastBpmChange = time;
        }
        continue;
      }
      if (!(event instanceof Note)) continue;

      const c = theme.fretColors[event.number];
      const x = (2 - event.number) * w;
      let z = (time - pos) / period / beatsPerUnit;
      const z2 = (time + event.length - pos) / period / beatsPerUnit;
      let f = 1;
      if (z > this.boardLength * 0.8) f = (this.boardLength - z) / (this.boardLength * 0.2);
      else if (z < 0) f = Math.min(1, Math.max(0, 1 + z2));

      let color: [number, number, number, number] = [0.1 + 0.8 * c[0], 0.1 + 0.8 * c[1], 0.1 + 0.8 * c[2], visibility * f];
      let length = event.length / period / beatsPerUnit;
      let flat = false, tailOnly = false;

      // Clip the played notes to the origin
      if (z < 0) {
        if (event.played) {
          tailOnly = true;
          length += z;
          z = 0;
          if (length <= 0) continue;
        } else {
          color = [0.6, 0.6, 0.6, 0.5 * visibility * f];
          flat = true;
        }
      }
      gl.pushMatrix();
      gl.translate(x, (1 - visibility) ** (event.number + 1), z);
      this.renderNote(length, color, flat, tailOnly, event.tappable);
      gl.popMatrix();
    }

    // Draw a waveform shape over the currently playing notes
    gl.blendFunc("src_alpha", "one");
    for (const { time, event } of this.playedNotes) this.renderWave(time, event, pos);
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
  }

  private renderWave(time: number, event: Note, pos: number) {
    const end = time + event.length;
    const dt = end - pos;
    if (dt < 1e-3) return;
    const proj = 1 / this.currentPeriod / this.beatsPerUnit;
    // Increase these values to improve performance
    const step1 = dt * proj * 25, step2 = 10;
    const dStep = (step2 - step1) / dt;
    const x = ((2 - event.number) * this.boardWidth) / this.strings;
    const c = theme.fretColors[event.number];
    const waveForm = (t: number) => {
      const u = ((t - time) * -0.1 + pos - time) / 64 + 0.0001;
      return (Math.sin(event.number + this.time * -0.01 + t * 0.03) + Math.cos(event.number + this.time * 0.01 + t * 0.02)) * 0.1 + 0.1 + Math.sin(u) / (5 * u);
    };

    let t = end, step = step1, a1 = 0, zStep = step * proj;
    gl.begin("triangle_strip");
    for (let i = 0; t > time && t - step > pos && i < 4096; i++) {
      const z = (t - pos) * proj;
      const a2 = waveForm(t - step);
      gl.color(c[0], c[1], c[2], 0.5);
      gl.vertex(x - a1, 0, z);
      gl.vertex(x - a2, 0, z - zStep);
      gl.color(1, 1, 1, 0.75);
      gl.vertex(x, 0, z);
      gl.vertex(x, 0, z - zStep);
      gl.color(c[0], c[1], c[2], 0.5);
      gl.vertex(x + a1, 0, z);
      gl.vertex(x + a2, 0, z - zStep);
      gl.vertex(x + a2, 0, z - zStep);
      gl.vertex(x - a2, 0, z - zStep);
      t -= step;
      a1 = a2;
      step = step1 + dStep * (end - t);
      zStep = step * proj;
    }
    gl.end();
  }

  private renderFrets(visibility: number, controls: Controls) {
    const w = this.boardWidth / this.strings;
    let v = 1 - visibility;
    gl.enable("depth");

    for (let n = 0; n < this.strings; n++) {
      const c = theme.fretColors[n];
      let f = this.fretWeight[n];
      if (f && (controls.getState(ACTION1) || controls.getState(ACTION2))) f += 0.25;

      gl.color(0.1 + 0.8 * c[0] + f, 0.1 + 0.8 * c[1] + f, 0.1 + 0.8 * c[2] + f, visibility);
      const y = v + f / 6;
      const x = (2 - n) * w;

      gl.pushMatrix();
      gl.translate(x, y + v * 6, 0);
      gl.depthMask(true);
      gl.rotate(90, 0, 1, 0);
      gl.rotate(-90, 1, 0, 0);
      gl.rotate(-90, 0, 0, 1);
      this.art.keyMesh.render();
      gl.depthMask(false);
      gl.popMatrix();

      f = this.fretActivity[n];
      if (f) {
        gl.blendFunc("src_alpha", "one");
        gl.bindTexture(this.art.glow.texture);
        gl.enable("texture");
        gl.disable("depth");
        gl.pushMatrix();
        gl.translate(x, y, 0);
        gl.rotate(f + this.time * 0.1, 0, 1, 0);
        const size = 0.22 * (f + 1.5) * f;
        const t = this.playedNotes.length ? Math.cos(Math.PI + (this.time - this.playedNotes[0].time) * 0.01) : Math.cos(this.time * 0.01);

        for (let s = 0; s < 0.5; s += 0.2) {
          const ms = (1 - s) * f * t * 0.25 + 0.75;
          gl.color(c[0] * ms, c[1] * ms, c[2] * ms);
          gl.begin("triangle_strip");
          gl.texCoord(0, 0); gl.vertex(-size, 0, -size);
          gl.texCoord(1, 0); gl.vertex(size, 0, -size);
          gl.texCoord(0, 1); gl.vertex(-size, 0, size);
          gl.texCoord(1, 1); gl.vertex(size, 0, size);
          gl.end();
          gl.translate(0, ms * 0.2, 0);
          gl.scale(0.8, 1, 0.8);
          gl.rotate(ms * 20, 0, 1, 0);
        }
        gl.popMatrix();
        gl.enable("depth");
        gl.disable("texture");
        gl.blendFunc("src_alpha", "one_minus_src_alpha");
      }
      v *= 1.5;
    }
    gl.disable("depth");
  }

  render(visibility: number, song: Song | null, pos: number, controls: Controls) {
    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    if (this.leftyMode) gl.scale(-1, 1, 1);
    if (song) this.renderNeck(visibility, pos);
    this.renderTracks(visibility);
    if (song) {
      this.renderBars(visibility, pos);
      this.renderNotes(visibility, song, pos);
    }
    this.renderFrets(visibility, controls);
    if (this.leftyMode) gl.scale(-1, 1, 1);
  }

  // ---------------------------------------------------------------- playing

  getMissedNotes(song: Song | null, pos: number): TimedNote[] {
    if (!song) return [];
    const m1 = this.lateMargin, m2 = this.lateMargin * 2;
    return song.track.getNotes(pos - m1, pos - m2).filter(({ time, event }) => time >= pos - m2 && time <= pos - m1 && !event.played);
  }

  /** The next note or chord that could be picked right now. */
  getRequiredNotes(song: Song, pos: number): TimedNote[] {
    const notes = song.track.getNotes(pos - this.lateMargin, pos + this.earlyMargin)
      .filter(({ time, event }) => !event.played && time >= pos - this.lateMargin && time <= pos + this.earlyMargin);
    return notes.filter(({ time }) => time - notes[0].time < 1e-3);
  }

  controlsMatchNotes(controls: Controls, notes: TimedNote[]): boolean {
    if (!notes.length) return false;
    const chords = new Map<number, number[]>();
    for (const { time, event } of notes) chords.set(time, [...(chords.get(time) ?? []), event.number]);
    for (const required of chords.values()) {
      const highest = Math.max(...required);
      for (let n = 0; n < KEYS.length; n++) {
        const held = controls.getState(KEYS[n]);
        if (required.includes(n) ? !held : held && n > highest) return false;   // lower frets can be held down
      }
    }
    return true;
  }

  areNotesTappable(notes: TimedNote[]) { return notes.length > 0 && notes.every((n) => n.event.tappable); }

  startPick(song: Song, pos: number, controls: Controls): boolean {
    this.playedNotes = [];
    const notes = this.getRequiredNotes(song, pos);
    if (!this.controlsMatchNotes(controls, notes)) return false;
    this.pickStartPos = pos;
    for (const { time, event } of notes) {
      this.pickStartPos = Math.max(this.pickStartPos, time);
      event.played = true;
    }
    this.playedNotes = notes;
    return true;
  }

  /** Returns false if the notes were let go too early. */
  endPick(pos: number): boolean {
    const early = this.playedNotes.some(({ time, event }) => time + event.length > pos + this.noteReleaseMargin);
    this.playedNotes = [];
    return !early;
  }

  getPickLength(pos: number): number {
    if (!this.playedNotes.length) return 0;
    // The pick length is limited by the played notes
    return Math.min(pos - this.pickStartPos, ...this.playedNotes.map((n) => n.event.length));
  }

  /** Returns false once the notes being played have ended. */
  run(ticks: number, pos: number, controls: Controls): boolean {
    this.time += ticks;

    let activeFrets: number[] = [];
    if (!this.editorMode) {
      activeFrets = this.playedNotes.map((n) => n.event.number);
    } else if (controls.getState(ACTION1) || controls.getState(ACTION2)) {
      activeFrets = KEYS.flatMap((k, i) => (controls.getState(k) ? [i] : []));
      if (!activeFrets.length) activeFrets = [this.selectedString];
    }
    for (let n = 0; n < this.strings; n++) {
      if (controls.getState(KEYS[n]) || (this.editorMode && this.selectedString === n)) this.fretWeight[n] = 0.5;
      else this.fretWeight[n] = Math.max(this.fretWeight[n] - ticks / 64, 0);
      if (activeFrets.includes(n)) this.fretActivity[n] = Math.min(this.fretActivity[n] + ticks / 32, 1);
      else this.fretActivity[n] = Math.max(this.fretActivity[n] - ticks / 64, 0);
    }

    if (this.playedNotes.some(({ time, event }) => pos > time + event.length)) return false;

    // Ease towards the current tempo
    this.currentBpm += (this.targetBpm - this.currentBpm) * (1 - 0.97 ** (ticks / REFERENCE_FRAME));
    return true;
  }
}
