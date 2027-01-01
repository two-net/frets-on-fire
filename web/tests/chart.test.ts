import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMidi } from "../src/song/midi.ts";
import { readChart, readDifficulties, SongInfo, writeChart } from "../src/song/song.ts";
import { Note, PictureEvent, Tempo, TextEvent, type Timed } from "../src/song/track.ts";

const data = new URL("../../data/", import.meta.url);
const charts: { name: string; fixture: URL; midi: URL; dir?: URL }[] = [
  { name: "synthetic", fixture: new URL("fixtures/chart-synthetic.json", import.meta.url), midi: new URL("fixtures/synthetic.mid", import.meta.url) },
  { name: "tutorial", fixture: new URL("fixtures/chart-tutorial.json", import.meta.url), midi: new URL("songs/tutorial/notes.mid", data), dir: new URL("songs/tutorial/", data) },
];
const local = new URL("fixtures-local/", import.meta.url);
if (existsSync(local)) for (const f of readdirSync(local)) {
  const name = /^chart-(.+)\.json$/.exec(f)?.[1];
  if (name) charts.push({ name, fixture: new URL(f, local), midi: new URL(`songs/${name}/notes.mid`, data), dir: new URL(`songs/${name}/`, data) });
}
const read = (u: URL) => new Uint8Array(readFileSync(u));

function describeEvent({ time, event }: Timed): unknown[] {
  if (event instanceof Note) return [time, "note", event.number, event.length, +event.special, +event.tappable];
  if (event instanceof Tempo) return [time, "tempo", event.bpm];
  if (event instanceof TextEvent) return [time, "text", event.text, event.length];
  if (event instanceof PictureEvent) return [time, "pic", event.fileName, event.length];
  return [];
}
/** Notes of a chord can be listed in any order. */
const sorted = (events: unknown[][]) => events.map((e) => [...e]).sort((a, b) =>
  (a[0] as number) - (b[0] as number) || String(a[1]).localeCompare(String(b[1])) || (Number(a[2]) || 0) - (Number(b[2]) || 0));

function expectClose(actual: unknown[][], expected: unknown[][]) {
  const a = sorted(actual), e = sorted(expected);
  expect(a.length).toBe(e.length);
  a.forEach((row, i) => row.forEach((v, k) => {
    const want = e[i][k];
    if (typeof want === "number" && typeof v === "number") expect(Math.abs(v - want), `event ${i}: ${row} vs ${e[i]}`).toBeLessThan(1e-3);
    else expect(v, `event ${i}`).toBe(want);
  }));
}

describe.each(charts)("chart: $name", ({ fixture, midi, dir }) => {
  const want = JSON.parse(readFileSync(fixture, "utf8"));
  const info = dir ? SongInfo.parse(read(new URL("song.ini", dir))) : SongInfo.parse("[song]\nname = Synthetic\nartist = Test\ndelay = 20\n");
  const file = parseMidi(read(midi));
  const scriptFile = dir && new URL("script.txt", dir);
  const chart = readChart(file, scriptFile && existsSync(scriptFile) ? readFileSync(scriptFile, "utf8") : undefined);

  it("reads the same song information", () => {
    expect([info.name, info.artist, info.delay]).toEqual([want.name, want.artist, want.delay]);
    expect(chart.bpm).toBeCloseTo(want.bpm, 4);
    expect(readDifficulties(file, info.tutorial).map((d) => d.id)).toEqual(want.difficulties);
  });
  it.each([0, 1, 2, 3])("reads the same events and tappable notes, difficulty %i", (d) => {
    expectClose(chart.tracks[d].allEvents.map(describeEvent), want.tracks[d]);
  });
  it("finds the same notes around a time", () => {
    for (const [a, b, notes] of want.probes) {
      const got = chart.tracks[0].getNotes(a, b).map(({ time, event }) => [time, event.number]);
      expectClose(got.map(([t, n]) => [t, "n", n]), notes.map(([t, n]: number[]) => [t, "n", n]));
    }
  });
  it("keeps every note within 2 ms when saved and loaded again", () => {
    const again = readChart(parseMidi(writeChart(chart)));
    chart.tracks.forEach((track, d) => {
      const key = (e: Timed<Note>) => e.event.number * 1e9 + e.time;
      const a = track.notes.sort((x, y) => key(x) - key(y)), b = again.tracks[d].notes.sort((x, y) => key(x) - key(y));
      expect(b.length).toBe(a.length);
      a.forEach((n, i) => {
        expect(Math.abs(b[i].time - n.time)).toBeLessThan(2);
        expect(b[i].event.number).toBe(n.event.number);
      });
    });
  });
});
