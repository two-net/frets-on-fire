// Songs (original: src/Song.py).

import { decodeText, Ini } from "../engine/ini.ts";
import { _ } from "../engine/language.ts";
import { colorToHex, hexToColor, type Color } from "../game/theme.ts";
import { MidiWriter, parseMidi, type MidiFile } from "./midi.ts";
import { Note, PictureEvent, Tempo, TextEvent, Track, type SongEvent } from "./track.ts";

export const AMAZING_DIFFICULTY = 0, MEDIUM_DIFFICULTY = 1, EASY_DIFFICULTY = 2, SUPAEASY_DIFFICULTY = 3;

export class Difficulty {
  constructor(readonly id: number, private readonly label: string) {}
  get text() { return _(this.label); }
  toString() { return this.text; }
}
/** Indexed by difficulty id. */
export const difficulties = [
  new Difficulty(AMAZING_DIFFICULTY, "Amazing"),
  new Difficulty(MEDIUM_DIFFICULTY, "Medium"),
  new Difficulty(EASY_DIFFICULTY, "Easy"),
  new Difficulty(SUPAEASY_DIFFICULTY, "Supaeasy"),
];

// The first MIDI note of each difficulty, by difficulty id
const noteBase = [0x60, 0x54, 0x48, 0x3c];
function mapNote(note: number): { difficulty: number; number: number } | undefined {
  const difficulty = noteBase.findIndex((base) => note >= base && note < base + 5);
  return difficulty < 0 ? undefined : { difficulty, number: note - noteBase[difficulty] };
}

/** song.ini */
export class SongInfo {
  constructor(readonly ini = new Ini()) {}
  static parse(data: Uint8Array | string) { return new SongInfo(Ini.parse(typeof data === "string" ? data : decodeText(data))); }

  private get(key: string) { return this.ini.get("song", key) ?? ""; }
  private set(key: string, value: string) { this.ini.set("song", key, value); }

  get name() { return this.get("name"); }
  set name(v: string) { this.set("name", v); }
  get artist() { return this.get("artist"); }
  set artist(v: string) { this.set("artist", v); }
  get delay() { return parseInt(this.get("delay"), 10) || 0; }
  set delay(v: number) { this.set("delay", String(v)); }
  get tutorial() { return parseInt(this.get("tutorial"), 10) === 1; }
  get cassetteColor(): Color | undefined {
    const c = this.get("cassettecolor");
    return c ? hexToColor(c) : undefined;
  }
  set cassetteColor(c: Color | undefined) { this.set("cassettecolor", c ? colorToHex(c) : ""); }
}

/**
 * Which tracks hold the guitar part. The original reads the first two tracks and ignores the rest;
 * song packs made for later games name their tracks, so trust the name when there is one.
 */
function guitarTracks(midi: MidiFile): (track: number) => boolean {
  const named = midi.trackNames.findIndex((n) => /^(PART GUITAR|T1 GEMS)$/i.test(n ?? ""));
  return named >= 0 ? (t) => t === named : (t) => t <= 1;
}

export function readDifficulties(midi: MidiFile, tutorial = false): Difficulty[] {
  // Tutorials only have the medium difficulty
  if (tutorial) return [difficulties[MEDIUM_DIFFICULTY]];
  const wanted = guitarTracks(midi);
  const found = new Set<number>();
  for (const e of midi.events) {
    if (e.type !== "note" || !e.on || !wanted(e.track)) continue;
    const m = mapNote(e.note);
    if (m) found.add(m.difficulty);
  }
  return [...found].sort((a, b) => b - a).map((id) => difficulties[id]);
}

export interface Chart { tracks: Track[]; bpm: number }

export function readChart(midi: MidiFile, script?: string): Chart {
  const tracks = difficulties.map(() => new Track());
  const wanted = guitarTracks(midi);
  const tempoMarkers: { tick: number; bpm: number }[] = [];
  let firstBpm = 0;

  const ticksToMs = (ticks: number, bpm: number) => (60000 * ticks) / (bpm * midi.ticksPerBeat);
  const absTime = (tick: number) => {
    if (!firstBpm) return 0;
    let scaled = 0, markerTick = 0, bpm = firstBpm;
    for (const m of tempoMarkers) {
      if (m.tick > tick) break;
      scaled += ticksToMs(m.tick - markerTick, bpm);
      markerTick = m.tick;
      bpm = m.bpm;
    }
    return scaled + ticksToMs(tick - markerTick, bpm);
  };
  const addToAll = (time: number, event: SongEvent) => { for (const t of tracks) t.addEvent(time, event); };

  // Without a tempo the original leaves every note at time zero; MIDI defines 120 as the default
  if (!midi.events.some((e) => e.type === "tempo")) firstBpm = 120;

  const held = new Map<string, { start: number; velocity: number }>();
  for (const e of midi.events) {
    if (e.type === "tempo") {
      tempoMarkers.push({ tick: e.tick, bpm: e.bpm });
      firstBpm ||= e.bpm;
      addToAll(absTime(e.tick), new Tempo(e.bpm));
    } else if (wanted(e.track)) {
      const key = `${e.track}/${e.channel}/${e.note}`;
      if (e.on) {
        held.set(key, { start: absTime(e.tick), velocity: e.velocity });
      } else {
        const start = held.get(key);
        held.delete(key);
        const m = mapNote(e.note);
        if (start && m) tracks[m.difficulty].addEvent(start.start, new Note(m.number, absTime(e.tick) - start.start, start.velocity === 127));
      }
    }
  }

  // Tutorial script: timed captions and pictures
  for (const line of (script ?? "").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const m = /^([\d.]+)[\t ]+([\d.]+)[\t ]+(\S+)[\t ]+(.*)$/.exec(line.trim());
    if (!m) continue;
    const time = parseFloat(m[1]), length = parseFloat(m[2]);
    if (m[3] === "text") addToAll(time, new TextEvent(m[4], length));
    else if (m[3] === "pic") addToAll(time, new PictureEvent(m[4], length));
  }

  for (const t of tracks) t.update();
  return { tracks, bpm: firstBpm };
}

/** Writes notes.mid. Like the original, this keeps note times but only the first tempo. */
export function writeChart(chart: Chart): Uint8Array {
  const ticksPerBeat = 480;
  const midiTime = (time: number) => Math.trunc((chart.bpm * ticksPerBeat * time) / 60000);
  const out = new MidiWriter(ticksPerBeat);
  out.tempo(0, Math.trunc(60e6 / (chart.bpm || 122)));

  const notes = chart.tracks
    .flatMap((track, difficulty) => track.notes.map(({ time, event }) => ({ time, event, note: noteBase[difficulty] + event.number })))
    .sort((a, b) => a.time - b.time);
  let held: { note: number; end: number }[] = [];
  for (const { time, event, note } of notes) {
    const tick = midiTime(time);
    for (const h of held) if (h.end <= tick) out.noteOff(h.end, h.note);
    held = held.filter((h) => h.end > tick);
    out.noteOn(tick, note, event.special ? 127 : 100);
    held.push({ note, end: tick + midiTime(event.length) });
    held.sort((a, b) => a.end - b.end);
  }
  for (const h of held) out.noteOff(h.end, h.note);
  return out.finish();
}

/** What a Song needs from the audio system. Times are in milliseconds. */
export interface SongAudio {
  play(startMs: number): void;
  pause(): void;
  unpause(): void;
  stop(): void;
  fadeout(ms: number): void;
  /** Milliseconds heard since play(); does not include the start offset. */
  getPosition(): number;
  isPlaying(): boolean;
  hasStem(stem: Stem): boolean;
  setVolume(stem: Stem, volume: number): void;
  dispose(): void;
}
export type Stem = "song" | "guitar" | "rhythm";

export class Song {
  readonly tracks: Track[];
  bpm = 0;
  period = 0;
  difficulty = difficulties[AMAZING_DIFFICULTY];
  private playing = false;
  private start = 0;

  constructor(readonly id: string, readonly info: SongInfo, chart: Chart, readonly audio: SongAudio) {
    this.tracks = chart.tracks;
    this.setBpm(chart.bpm || 120);
  }

  get track() { return this.tracks[this.difficulty.id]; }

  setBpm(bpm: number) { this.bpm = bpm; this.period = 60000 / bpm; }

  play(start = 0) { this.start = start; this.audio.play(start); this.playing = true; }
  pause() { this.audio.pause(); }
  unpause() { this.audio.unpause(); }

  setGuitarVolume(volume: number) {
    // With no rhythm track the guitar is never silenced completely
    if (!this.audio.hasStem("rhythm")) volume = Math.max(0.1, volume);
    this.audio.setVolume(this.audio.hasStem("guitar") ? "guitar" : "song", volume);
  }
  setRhythmVolume(volume: number) { if (this.audio.hasStem("rhythm")) this.audio.setVolume("rhythm", volume); }
  setBackgroundVolume(volume: number) { this.audio.setVolume("song", volume); }

  stop() {
    for (const t of this.tracks) t.reset();
    this.audio.stop();
    this.playing = false;
  }
  fadeout(ms: number) {
    for (const t of this.tracks) t.reset();
    this.audio.fadeout(ms);
    this.playing = false;
  }
  dispose() { this.playing = false; this.audio.dispose(); }

  getPosition() { return (this.playing ? Math.max(0, this.audio.getPosition()) : 0) + this.start; }
  isPlaying() { return this.playing && this.audio.isPlaying(); }

  toMidi() { return writeChart(this); }
}

export { parseMidi };
