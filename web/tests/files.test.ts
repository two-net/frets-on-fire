import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { importSongs, openFiles, openZip, zipSong, type ImportReport } from "../src/song/files.ts";
import { parseMidi, readChart, readDifficulties, SongInfo, writeChart } from "../src/song/song.ts";
import { Note, Track } from "../src/song/track.ts";
import type { SongFiles } from "../src/song/stores.ts";

const text = (s: string) => new TextEncoder().encode(s);
const notes = new Uint8Array(readFileSync(new URL("fixtures/synthetic.mid", import.meta.url)));
const ogg = text("OggS and the rest");
const song = (name: string, extra: SongFiles = {}): SongFiles => ({ "song.ini": text(`[song]\nname = ${name}\nartist = Someone\n`), "notes.mid": notes, "guitar.ogg": ogg, ...extra });
const inFolder = (folder: string, files: SongFiles) => Object.fromEntries(Object.entries(files).map(([k, v]) => [`${folder}${k}`, v]));

function memory() {
  const songs = new Map<string, SongFiles>();
  return {
    songs,
    list: async () => [...songs].filter(([, f]) => f["notes.mid"]).map(([id]) => id),
    read: async (id: string, file: string) => songs.get(id)?.[file] ?? null,
    save: async (id: string, files: SongFiles) => void songs.set(id, { ...songs.get(id), ...files }),
  };
}
const empty = (): ImportReport => ({ added: [], problems: [] });
async function addZip(target: ReturnType<typeof memory>, name: string, files: SongFiles) {
  return importSongs(await openZip(name, new Blob([zipSync(files) as BlobPart])), target, empty());
}

describe("adding songs", () => {
  it("takes a zip with one song folder", async () => {
    const t = memory();
    const report = await addZip(t, "download.zip", { ...inFolder("My Song/", song("My Song")), "__MACOSX/My Song/._notes.mid": ogg, "My Song/readme.txt": ogg });
    expect(report).toEqual({ added: [{ id: "My Song", name: "My Song" }], problems: [] });
    expect(Object.keys(t.songs.get("My Song")!).sort()).toEqual(["guitar.ogg", "notes.mid", "song.ini"]);
  });
  it("names a song without a folder after the zip", async () => {
    const t = memory();
    await addZip(t, "Some Song.zip", song(""));
    expect([...t.songs.keys()]).toEqual(["Some Song"]);
    expect(SongInfo.parse(t.songs.get("Some Song")!["song.ini"]).name).toBe("Some Song");
  });
  it("keeps the songs of a pack together, with its library.ini", async () => {
    const t = memory();
    const report = await addZip(t, "x.zip", { ...inFolder("Pack/A/", song("A")), ...inFolder("Pack/B/", song("B")), "Pack/library.ini": text("[library]\nname = The Pack\n") });
    expect(report.added.map((a) => a.id)).toEqual(["Pack/A", "Pack/B"]);
    expect(t.songs.get("Pack")).toHaveProperty(["library.ini"]);
  });
  it("puts loose song folders in a library named after the zip", async () => {
    const t = memory();
    await addZip(t, "Hits.zip", { ...inFolder("A/", song("A")), ...inFolder("B/", song("B")) });
    expect([...t.songs.keys()]).toEqual(["Hits/A", "Hits/B"]);
  });
  it("reports bad songs by name and still adds the good ones", async () => {
    const { "guitar.ogg": _sound, ...silent } = song("x");
    const report = await addZip(memory(), "p.zip", {
      ...inFolder("p/good/", song("Good")), ...inFolder("p/silent/", silent), ...inFolder("p/mp3/", song("x", { "guitar.ogg": text("ID3 not ogg") })),
      ...inFolder("p/broken/", song("x", { "notes.mid": text("nonsense") })), "p/nonotes/song.ini": text("[song]\n"), "p/nonotes/song.ogg": ogg,
      ...inFolder("p/empty/", song("x", { "notes.mid": writeChart({ tracks: [new Track()], bpm: 120 }) })),
    });
    expect(report.added.map((a) => a.name)).toEqual(["Good"]);
    expect(Object.fromEntries(report.problems.map((p) => [p.name, p.reason]))).toEqual({
      silent: "It has no song.ogg or guitar.ogg file.", mp3: "guitar.ogg is not in Ogg format.", broken: "Its notes.mid file could not be read.",
      nonotes: "It has no notes.mid file.", empty: "There are no guitar notes in its notes.mid file.",
    });
  });
  it("accepts file names in capitals, and [Song] sections", async () => {
    const t = memory();
    const report = await addZip(t, "p.zip", { "S/SONG.INI": text("[Song]\nName=Loud\n"), "S/Notes.mid": notes, "S/Song.OGG": ogg });
    expect(report.added).toEqual([{ id: "S", name: "Loud" }]);
  });
  it("reports damaged zip files", async () => {
    const report = empty();
    await openFiles([{ path: "bad.zip", file: new File(["PK not really"], "bad.zip") }], report);
    expect(report.problems).toEqual([{ name: "bad", reason: "This zip file is damaged or incomplete." }]);
  });
  it("does not replace a different song of the same name", async () => {
    const t = memory();
    await addZip(t, "a.zip", inFolder("S/", song("S")));
    await addZip(t, "a.zip", inFolder("S/", song("S")));
    expect([...t.songs.keys()]).toEqual(["S"]);
    const other = new Track();
    other.addEvent(1000, new Note(2, 200));
    const track = [other, new Track(), new Track(), new Track()];
    await addZip(t, "a.zip", inFolder("S/", song("S", { "notes.mid": writeChart({ tracks: track, bpm: 120 }) })));
    expect([...t.songs.keys()]).toEqual(["S", "S (2)"]);
  });
  it("reads back what it exports", async () => {
    const t = memory();
    const zip = zipSong("Röck & Roll", song("Röck & Roll"));
    expect(Object.keys(unzipSync(zip))).toContain("Röck & Roll/notes.mid");
    await importSongs(await openZip("x.zip", new Blob([zip as BlobPart])), t, empty());
    const files = t.songs.get("Röck & Roll")!;
    expect(SongInfo.parse(files["song.ini"]).name).toBe("Röck & Roll");
    expect(files["guitar.ogg"]).toEqual(ogg);
    expect(files["notes.mid"]).toEqual(notes);
  });
});

it("writes a chart for a new song that can be opened again", () => {
  const midi = parseMidi(writeChart({ tracks: [new Track()], bpm: 0 }));
  expect(readDifficulties(midi)).toEqual([]);
  expect(readChart(midi).bpm).toBeCloseTo(122, 0);
});
