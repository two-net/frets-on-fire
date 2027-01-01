// Note tracks (original: Track and the event classes in src/Song.py).

export class SongEvent { constructor(public length: number) {} }

export class Note extends SongEvent {
  played = false;
  constructor(public number: number, length: number, public special = false, public tappable = false) { super(length); }
}
export class Tempo extends SongEvent { constructor(public bpm: number) { super(0); } }
export class TextEvent extends SongEvent { constructor(public text: string, length: number) { super(length); } }
export class PictureEvent extends SongEvent { constructor(public fileName: string, length: number) { super(length); } }

export interface Timed<E extends SongEvent = SongEvent> { time: number; event: E }
export type TimedNote = Timed<Note>;

export const isNote = (e: Timed): e is TimedNote => e.event instanceof Note;

const order = (e: SongEvent) => (e instanceof Note ? e.number : -1);

export class Track {
  static readonly granularity = 50;
  /** 50 ms buckets; an event sits in every bucket it overlaps. */
  private buckets: Timed[][] = [];
  allEvents: Timed[] = [];

  private range(time: number, length: number): [number, number] {
    const g = Track.granularity;
    return [Math.trunc(time / g), Math.trunc((time + length) / g)];
  }

  addEvent(time: number, event: SongEvent) {
    const entry = { time, event };
    const [from, to] = this.range(time, event.length);
    for (let t = from; t <= to; t++) (this.buckets[t] ??= []).push(entry);
    this.allEvents.push(entry);
  }

  removeEvent(time: number, event: SongEvent) {
    const same = (e: Timed) => e.event === event && e.time === time;
    const [from, to] = this.range(time, event.length);
    for (let t = from; t <= to; t++) {
      const bucket = this.buckets[t];
      const i = bucket ? bucket.findIndex(same) : -1;
      if (i >= 0) bucket.splice(i, 1);
    }
    const i = this.allEvents.findIndex(same);
    if (i >= 0) this.allEvents.splice(i, 1);
  }

  /**
   * Events near a time range, in time order. The range is rounded to whole buckets and the last
   * bucket is left out. That looks like an off-by-one, but the game's hit window depends on it.
   */
  getEvents(startTime: number, endTime: number): Timed[] {
    let t1 = Math.trunc(startTime / Track.granularity);
    let t2 = Math.trunc(endTime / Track.granularity);
    if (t1 > t2) [t1, t2] = [t2, t1];
    const found = new Set<Timed>();
    for (let t = Math.max(t1, 0); t < Math.min(this.buckets.length, t2); t++) {
      const bucket = this.buckets[t];
      if (bucket) for (const e of bucket) found.add(e);
    }
    return [...found].sort((a, b) => a.time - b.time || order(a.event) - order(b.event) || a.event.length - b.event.length);
  }

  getNotes(startTime: number, endTime: number): TimedNote[] { return this.getEvents(startTime, endTime).filter(isNote); }
  get notes(): TimedNote[] { return this.allEvents.filter(isNote); }

  reset() { for (const { event } of this.notes) event.played = false; }

  /**
   * Determine which notes are tappable. The rules are:
   *  1. Not the first note of the track
   *  2. Previous note not the same as this one
   *  3. Previous note not a chord
   *  4. Previous note ends at most 161 ticks before this one
   */
  update() {
    const ticksPerBeat = 480, tickThreshold = 161, epsilon = 1e-3;
    let bpm = 0;
    let prevNotes: Note[] = [], currentNotes: Note[] = [];
    let currentTicks = 0, prevTicks = 0;
    const beatsToTicks = (time: number) => (time * bpm * ticksPerBeat) / 60000;

    if (!this.allEvents.length) return;
    for (const { time, event } of [...this.allEvents, this.allEvents[this.allEvents.length - 1]]) {
      if (event instanceof Tempo) {
        bpm = event.bpm;
      } else if (event instanceof Note) {
        // All notes are initially not tappable
        event.tappable = false;
        const ticks = beatsToTicks(time);
        // Part of a chord?
        if (ticks < currentTicks + epsilon) { currentNotes.push(event); continue; }

        if (prevNotes.length === 1) {
          const prevEndTicks = prevTicks + beatsToTicks(prevNotes[0].length);
          if (currentTicks - prevEndTicks <= tickThreshold && currentNotes.every((n) => n.number !== prevNotes[0].number)) {
            for (const note of currentNotes) note.tappable = true;
          }
        }
        prevNotes = currentNotes;
        prevTicks = currentTicks;
        currentNotes = [event];
        currentTicks = ticks;
      }
    }
  }
}
