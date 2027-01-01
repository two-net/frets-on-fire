// Sound (original: src/Audio.py), on top of Web Audio.

import type { OggVorbisDecoderWebWorker } from "@wasm-audio-decoders/ogg-vorbis";
import type { Sound } from "../engine/types.ts";
import type { SongAudio, Stem } from "../song/song.ts";
import { contextClock, SongClock } from "./songClock.ts";

/** Starting this far ahead lets all the parts of a song begin on the same sample. */
const LEAD = 0.03;

export class AudioSystem {
  readonly context = new AudioContext({ latencyHint: "interactive" });
  readonly clock = new SongClock(contextClock(this.context));
  private nativeOgg = true;

  /** Browsers keep sound off until there is a key press, click or tap. Call this from one. */
  unlock() { if (this.context.state !== "running") void this.context.resume().catch(() => {}); }
  get running() { return this.context.state === "running"; }

  async decode(data: Uint8Array): Promise<AudioBuffer> {
    if (this.nativeOgg) {
      // Decoding takes the data away, so hand over a copy
      try { return await this.context.decodeAudioData(data.slice().buffer as ArrayBuffer); }
      catch { /* an older Safari, or a damaged file: the other decoder will tell */ }
    }
    const result = this.fallback.then(() => this.decodeWithWasm(data));
    this.fallback = result.catch(() => {});
    return result;
  }

  /** One file at a time, as a dozen decoders at once take a lot of memory and have crashed WebKit. */
  private fallback: Promise<unknown> = Promise.resolve();
  private decoder: OggVorbisDecoderWebWorker | null = null;

  private async decodeWithWasm(data: Uint8Array): Promise<AudioBuffer> {
    if (!this.decoder) {
      const { OggVorbisDecoderWebWorker } = await import("@wasm-audio-decoders/ogg-vorbis");
      this.decoder = new OggVorbisDecoderWebWorker();
    }
    const { decoder } = this;
    try {
      await decoder.ready;
      const { channelData, samplesDecoded, sampleRate } = await decoder.decodeFile(data);
      if (!samplesDecoded) throw new Error("This sound file could not be read. Songs need to be in Ogg Vorbis format.");
      const buffer = this.context.createBuffer(channelData.length, samplesDecoded, sampleRate);
      channelData.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      this.nativeOgg = false;
      await decoder.reset();
      return buffer;
    } catch (e) {
      // A damaged file may leave it in a bad state, so the next file gets a new one
      this.decoder = null;
      void decoder.free();
      throw e;
    }
  }

  soundFrom(buffer: AudioBuffer): Sound { return new BufferSound(this.context, buffer); }

  async openSong(stems: Partial<Record<Stem, Uint8Array>>, time: () => number): Promise<SongAudio> {
    const names = Object.keys(stems) as Stem[];
    const buffers = await Promise.all(names.map((n) => this.decode(stems[n]!)));
    return new StemPlayer(this.context, this.clock, time, new Map(names.map((n, i) => [n, buffers[i]])));
  }
}

class BufferSound implements Sound {
  private volume = 1;
  private playing = new Set<{ source: AudioBufferSourceNode; gain: GainNode }>();
  constructor(private readonly context: AudioContext, private readonly buffer: AudioBuffer) {}

  play(loops = 0) {
    const source = this.context.createBufferSource(), gain = this.context.createGain();
    source.buffer = this.buffer;
    source.loop = loops !== 0;
    if (loops > 0) source.stop(this.context.currentTime + this.buffer.duration * (loops + 1));
    gain.gain.value = this.volume;
    source.connect(gain).connect(this.context.destination);
    const entry = { source, gain };
    this.playing.add(entry);
    source.onended = () => { this.playing.delete(entry); gain.disconnect(); };
    source.start();
  }
  stop() { for (const { source } of this.playing) source.stop(); }
  setVolume(volume: number) {
    this.volume = volume;
    for (const { gain } of this.playing) gain.gain.setTargetAtTime(volume, this.context.currentTime, 0.005);
  }
  fadeout(ms: number) {
    const end = this.context.currentTime + ms / 1000;
    for (const { source, gain } of this.playing) { fade(gain.gain, this.context.currentTime, end); source.stop(end); }
  }
}

function fade(param: AudioParam, from: number, to: number) {
  param.cancelScheduledValues(from);
  param.setValueAtTime(param.value, from);
  param.linearRampToValueAtTime(0, to);
}

/** Plays the parts of a song in step: they start on the same sample and share one clock. */
export class StemPlayer implements SongAudio {
  private readonly gains = new Map<Stem, GainNode>();
  private sources: AudioBufferSourceNode[] = [];
  private state: "stopped" | "playing" | "paused" = "stopped";
  /** Where in the song play() began, and how much was heard before the last pause. Milliseconds. */
  private start = 0;
  private heardBefore = 0;
  private startedAt = 0;
  private readonly duration: number;

  constructor(private readonly context: AudioContext, private readonly clock: SongClock, private readonly time: () => number,
    private readonly buffers: Map<Stem, AudioBuffer>) {
    const main = buffers.get("song");
    this.duration = (main ? main.duration : Math.max(0, ...[...buffers.values()].map((b) => b.duration))) * 1000;
  }

  hasStem(stem: Stem) { return this.buffers.has(stem); }

  private gain(stem: Stem): GainNode {
    let g = this.gains.get(stem);
    if (!g) {
      g = this.context.createGain();
      g.connect(this.context.destination);
      this.gains.set(stem, g);
    }
    return g;
  }
  setVolume(stem: Stem, volume: number) {
    if (!this.hasStem(stem)) return;
    const { gain } = this.gain(stem);
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setTargetAtTime(volume, this.context.currentTime, 0.005);
  }

  private startSources() {
    const at = this.context.currentTime + LEAD;
    const offset = (this.start + this.heardBefore) / 1000;
    this.sources = [...this.buffers].filter(([, b]) => offset < b.duration).map(([stem, buffer]) => {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.gain(stem));
      source.start(at, offset);
      return source;
    });
    this.startedAt = at * 1000;
    this.state = "playing";
  }
  private stopSources(at = 0) {
    for (const s of this.sources) s.stop(at);
    this.sources = [];
  }

  play(startMs: number) {
    this.stopSources();
    this.start = startMs;
    this.heardBefore = 0;
    this.startSources();
  }
  pause() {
    if (this.state !== "playing") return;
    this.heardBefore = this.getPosition();
    this.state = "paused";
    this.stopSources();
  }
  unpause() { if (this.state === "paused") this.startSources(); }
  stop() { this.state = "stopped"; this.stopSources(); }
  fadeout(ms: number) {
    const now = this.context.currentTime, end = now + ms / 1000;
    for (const g of this.gains.values()) fade(g.gain, now, end);
    this.state = "stopped";
    this.stopSources(end);
  }

  getPosition(): number {
    if (this.state === "stopped") return 0;
    if (this.state === "paused") return this.heardBefore;
    return this.heardBefore + Math.max(0, this.clock.heardAt(this.time()) - this.startedAt);
  }
  isPlaying() { return this.state === "paused" || (this.state === "playing" && this.start + this.getPosition() < this.duration); }
  dispose() {
    this.stop();
    for (const g of this.gains.values()) g.disconnect();
    this.gains.clear();
  }
}
