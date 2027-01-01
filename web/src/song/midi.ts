// Standard MIDI file reading and writing (original: src/midi/).

export interface MidiNote { tick: number; on: boolean; track: number; channel: number; note: number; velocity: number }
export interface MidiTempo { tick: number; track: number; bpm: number }
export type MidiEvent = ({ type: "note" } & MidiNote) | ({ type: "tempo" } & MidiTempo);

export interface MidiFile {
  format: number;
  ticksPerBeat: number;
  /** All events in file order: track by track, each with absolute ticks. */
  events: MidiEvent[];
  trackNames: (string | undefined)[];
}

export class MidiError extends Error {}

export function parseMidi(data: Uint8Array): MidiFile {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (p: number) => (p + 4 <= data.length ? String.fromCharCode(...data.subarray(p, p + 4)) : "");
  let pos = 0;
  // Some files are wrapped in a RIFF container
  if (tag(0) === "RIFF") while (pos < data.length && tag(pos) !== "MThd") pos++;
  if (tag(pos) !== "MThd") throw new MidiError("Not a MIDI file");

  const headerLength = view.getUint32(pos + 4);
  const format = view.getUint16(pos + 8);
  // Stop after the promised number of tracks: one of the original songs has a second copy of itself appended
  const trackCount = view.getUint16(pos + 10) || Infinity;
  const division = view.getUint16(pos + 12);
  if (division & 0x8000) throw new MidiError("SMPTE-timed MIDI files are not supported");
  pos += 8 + headerLength;

  const events: MidiEvent[] = [];
  const trackNames: (string | undefined)[] = [];
  let track = 0;

  while (pos + 8 <= data.length && track < trackCount) {
    const isTrack = tag(pos) === "MTrk";
    const end = Math.min(data.length, pos + 8 + view.getUint32(pos + 4));
    let p = pos + 8;
    pos = end;
    if (!isTrack) continue;

    let tick = 0;
    let running = 0;
    const byte = () => {
      if (p >= end) throw new MidiError("Unexpected end of track");
      return data[p++];
    };
    const varLen = () => {
      let v = 0;
      for (let i = 0; i < 5; i++) {
        const b = byte();
        v = v * 128 + (b & 0x7f);
        if (!(b & 0x80)) return v;
      }
      throw new MidiError("Bad variable-length value");
    };

    while (p < end) {
      tick += varLen();
      let status = data[p];
      if (status & 0x80) {
        p++;
        if (status !== 0xff && status !== 0xf0) running = status;
      } else {
        status = running;
      }

      if (status === 0xff) {
        const type = byte();
        const length = varLen();
        const body = data.subarray(p, p + length);
        p += length;
        if (type === 0x2f) break;
        if (type === 0x51 && length === 3) {
          const value = (body[0] << 16) | (body[1] << 8) | body[2];
          if (value) events.push({ type: "tempo", tick, track, bpm: 60e6 / value });
        } else if (type === 0x03 && trackNames[track] === undefined) {
          trackNames[track] = new TextDecoder("latin1").decode(body).trim();
        }
      } else if (status === 0xf0 || status === 0xf7) {
        p += varLen();
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        if (kind === 0x80 || kind === 0x90) {
          const note = byte();
          const velocity = byte();
          // A note-on with zero velocity is a note-off
          events.push({ type: "note", tick, track, channel, note, velocity, on: kind === 0x90 && velocity > 0 });
        } else if (kind === 0xa0 || kind === 0xb0 || kind === 0xe0) {
          p += 2;
        } else if (kind === 0xc0 || kind === 0xd0) {
          p += 1;
        } else {
          throw new MidiError(`Unknown MIDI status 0x${status.toString(16)}`);
        }
      }
    }
    track++;
  }
  for (let i = 0; i < track; i++) trackNames[i] ??= undefined;
  return { format, ticksPerBeat: division || 480, events, trackNames };
}

/** Writes a single-track (format 0) file, as the original editor does. */
export class MidiWriter {
  private body: number[] = [];
  private last = 0;

  constructor(private ticksPerBeat = 480) {}

  private event(tick: number, bytes: number[]) {
    pushVarLen(this.body, Math.max(0, tick - this.last));
    this.last = Math.max(this.last, tick);
    this.body.push(...bytes);
  }

  tempo(tick: number, microsecondsPerBeat: number) {
    const v = microsecondsPerBeat;
    this.event(tick, [0xff, 0x51, 3, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  }
  noteOn(tick: number, note: number, velocity: number) { this.event(tick, [0x90, note, velocity]); }
  noteOff(tick: number, note: number) { this.event(tick, [0x80, note, 0x40]); }

  finish(): Uint8Array {
    const body = [...this.body, 0, 0xff, 0x2f, 0];
    const out = new Uint8Array(22 + body.length);
    const view = new DataView(out.buffer);
    out.set([0x4d, 0x54, 0x68, 0x64]);
    view.setUint32(4, 6);
    view.setUint16(8, 0);
    view.setUint16(10, 1);
    view.setUint16(12, this.ticksPerBeat);
    out.set([0x4d, 0x54, 0x72, 0x6b], 14);
    view.setUint32(18, body.length);
    out.set(body, 22);
    return out;
  }
}

function pushVarLen(out: number[], value: number) {
  const groups = [value & 0x7f];
  while ((value = Math.floor(value / 128)) > 0) groups.unshift((value & 0x7f) | 0x80);
  out.push(...groups);
}
