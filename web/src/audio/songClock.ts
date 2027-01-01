// Works out which moment of the sound is coming out of the speakers at a given time.
//
// The audio clock only moves in steps and the browser's latency figures jitter, so using them directly
// would make the notes shake. Both clocks run at practically the same speed, though, so it is enough
// to keep a smoothed estimate of the difference between them.

export interface ClockSource {
  /** Milliseconds of sound heard so far, and the performance.now() time that is true for. */
  sample(): { heard: number; at: number };
}

const JUMP = 60;

export class SongClock {
  private offset = 0;
  private samples = 0;
  private wild = 0;
  constructor(private readonly source: ClockSource) {}

  /** Call once a frame. */
  update() {
    const { heard, at } = this.source.sample();
    const offset = heard - at;
    if (this.samples && Math.abs(offset - this.offset) > JUMP) {
      // One odd reading is ignored. Several mean that the sound really was interrupted or rerouted.
      if (++this.wild < 3) return;
      this.samples = 0;
    }
    this.wild = 0;
    this.samples++;
    this.offset += (offset - this.offset) * Math.max(1 / this.samples, 0.02);
  }

  /** Milliseconds of sound heard at a performance.now() time. */
  heardAt(time: number): number {
    if (!this.samples) this.update();
    return time + this.offset;
  }
}

/** Reads an AudioContext, using the best information the browser has about its output delay. */
export function contextClock(context: AudioContext): ClockSource {
  return {
    sample() {
      const now = performance.now(), current = context.currentTime * 1000;
      const stamp = context.getOutputTimestamp?.();
      if (stamp?.performanceTime && stamp.contextTime !== undefined) {
        const heard = stamp.contextTime * 1000, at = stamp.performanceTime;
        const delay = current - (heard + now - at);
        // Some browsers fill this in with nonsense at first
        if (at <= now + 100 && now - at < 1000 && delay > -20 && delay < 1000) return { heard, at };
      }
      return { heard: current - (context.outputLatency || context.baseLatency || 0) * 1000, at: now };
    },
  };
}
