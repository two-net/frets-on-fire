import { describe, expect, it } from "vitest";
import { SongClock } from "../src/audio/songClock.ts";

/** An audio clock that moves in steps, is late by a fixed delay, and is read with some jitter. */
function simulate(options: { step: number; jitter: number; drift?: number; stallAt?: number; stall?: number; glitchAt?: number }) {
  let now = 1000, seed = 1, stalled = 0;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const truth = (t: number) => (t - 1000) * (1 + (options.drift ?? 0)) - 30 - stalled;
  const clock = new SongClock({
    sample: () => {
      if (options.glitchAt !== undefined && Math.abs(now - options.glitchAt) < 9) return { heard: 1e6, at: now };
      return { heard: Math.floor(truth(now) / options.step) * options.step + options.step / 2 + (random() - 0.5) * options.jitter, at: now };
    },
  });
  const errors: number[] = [], steps: number[] = [];
  let last: number | null = null;
  for (let frame = 0; frame < 1200; frame++) {
    now += 1000 / 60;
    if (options.stallAt !== undefined && now > options.stallAt && !stalled) stalled = options.stall!;
    clock.update();
    const heard = clock.heardAt(now);
    errors.push(heard - truth(now));
    if (last !== null) steps.push(heard - last);
    last = heard;
  }
  return { errors, steps };
}
const worst = (a: number[]) => Math.max(...a.map(Math.abs));

describe("song clock", () => {
  it("is smooth and accurate although the audio clock moves in steps", () => {
    const { errors, steps } = simulate({ step: 11.6, jitter: 6 });
    expect(worst(errors.slice(60))).toBeLessThan(3);
    // Every frame advances by about a frame's length, so notes glide instead of shaking
    expect(worst(steps.slice(60).map((s) => s - 1000 / 60))).toBeLessThan(0.5);
  });
  it("follows clocks that drift apart", () => {
    const { errors } = simulate({ step: 3, jitter: 2, drift: 1e-4 });
    expect(worst(errors.slice(60))).toBeLessThan(3);
  });
  it("catches up when the sound is interrupted", () => {
    const { errors } = simulate({ step: 3, jitter: 2, stallAt: 5000, stall: 400 });
    const after = Math.ceil((5000 - 1000) / (1000 / 60)) + 5;
    expect(worst(errors.slice(after))).toBeLessThan(3);
  });
  it("ignores a single wild reading", () => {
    expect(worst(simulate({ step: 3, jitter: 2, glitchAt: 9000 }).errors.slice(60))).toBeLessThan(3);
  });
  it("judges a key press by its own time, not the frame's", () => {
    const clock = new SongClock({ sample: () => ({ heard: 500, at: 1000 }) });
    clock.update();
    expect(clock.heardAt(1000)).toBe(500);
    expect(clock.heardAt(993)).toBe(493);
  });
});
