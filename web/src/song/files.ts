// Getting songs in and out of the browser as folders and zip files.

import { unzipSync, zipSync, type Zippable } from "fflate";
import { parseMidi, readDifficulties, SongInfo } from "./song.ts";
import type { SongFiles } from "./stores.ts";

export interface SourceFile { path: string; read(): Promise<Uint8Array> }
export interface ImportReport { added: { id: string; name: string }[]; problems: { name: string; reason: string }[] }
/** Where imported songs go. */
export interface ImportTarget { list(): Promise<string[]>; read(id: string, file: string): Promise<Uint8Array | null>; save(id: string, files: SongFiles): Promise<void> }

const SOUNDS = ["song.ogg", "guitar.ogg", "rhythm.ogg"];
const WANTED = new Set(["song.ini", "notes.mid", "label.png", "script.txt", "library.ini", ...SOUNDS]);

const split = (path: string) => { const parts = path.split(/[\\/]+/).filter((p) => p && p !== "." && p !== ".."); return { folder: parts.slice(0, -1).join("/"), file: (parts[parts.length - 1] ?? "").toLowerCase() }; };
const isJunk = (path: string) => /(^|[\\/])(__MACOSX|\._|\.DS_Store)/.test(path);
const isWanted = (path: string) => !isJunk(path) && WANTED.has(split(path).file);
const baseName = (path: string) => path.split("/").pop()!.replace(/\.zip$/i, "");

/** Lists what is in a zip file. Files are only unpacked when they are read. */
export async function openZip(name: string, blob: Blob): Promise<SourceFile[]> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const paths: string[] = [];
  try { unzipSync(data, { filter: (f) => { if (isWanted(f.name)) paths.push(f.name); return false; } }); }
  catch { throw new Error("This zip file is damaged or incomplete."); }
  // Songs that are not inside one common folder are kept together under the name of the zip file
  const tops = new Set(paths.map((p) => split(p).folder.split("/")[0]));
  const prefix = tops.size === 1 && !tops.has("") ? "" : `${baseName(name)}/`;
  return paths.map((path) => ({
    path: prefix + path,
    read: async () => {
      const file = unzipSync(data, { filter: (f) => f.name === path })[path];
      if (!file) throw new Error(`${path} could not be unpacked.`);
      return file;
    },
  }));
}

/** Turns picked files into a list, looking inside zip files. */
export async function openFiles(files: { path: string; file: File }[], report: ImportReport): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  for (const { path, file } of files) {
    if (/\.zip$/i.test(path)) {
      try { out.push(...(await openZip(path, file))); }
      catch (e) { report.problems.push({ name: baseName(path), reason: e instanceof Error ? e.message : String(e) }); }
    } else if (isWanted(path)) {
      out.push({ path, read: async () => new Uint8Array(await file.arrayBuffer()) });
    }
  }
  return out;
}

const startsWith = (data: Uint8Array, text: string) => [...text].every((c, i) => data[i] === c.charCodeAt(0));
const same = (a: Uint8Array | null, b: Uint8Array | null) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

/** Checks one song and gives the files to store. Throws with a readable reason if it can't be played. */
export function checkSong(files: SongFiles, folder: string): { files: SongFiles; name: string } {
  if (!files["notes.mid"]) throw new Error("It has no notes.mid file.");
  const sounds = SOUNDS.filter((s) => files[s]);
  if (!sounds.some((s) => s !== "rhythm.ogg")) throw new Error("It has no song.ogg or guitar.ogg file.");
  for (const s of sounds) if (!startsWith(files[s], "OggS")) throw new Error(`${s} is not in Ogg format.`);

  const info = SongInfo.parse(files["song.ini"] ?? "");
  info.name ||= baseName(folder) || "Untitled Song";
  let difficulties;
  try { difficulties = readDifficulties(parseMidi(files["notes.mid"]), info.tutorial); }
  catch { throw new Error("Its notes.mid file could not be read."); }
  if (!difficulties.length) throw new Error("There are no guitar notes in its notes.mid file.");
  return { files: { ...files, "song.ini": new TextEncoder().encode(info.ini.toString()) }, name: info.name };
}

export async function importSongs(sources: SourceFile[], target: ImportTarget, report: ImportReport, progress: (name: string) => void = () => {}): Promise<ImportReport> {
  const folders = new Map<string, Map<string, SourceFile>>();
  for (const s of sources) {
    const { folder, file } = split(s.path);
    if (!folders.has(folder)) folders.set(folder, new Map());
    folders.get(folder)!.set(file, s);
  }
  const taken = new Set(await target.list());

  for (const [folder, entries] of folders) {
    // A folder with only a library.ini describes the songs inside it
    const isSong = entries.has("notes.mid") || entries.has("song.ini") || SOUNDS.some((s) => entries.has(s));
    const name = baseName(folder) || "Untitled Song";
    try {
      const files: SongFiles = {};
      for (const [file, source] of entries) files[file] = await source.read();
      if (!isSong) {
        if (folder && files["library.ini"]) await target.save(folder, files);
        continue;
      }
      const song = checkSong(files, folder);
      progress(song.name);
      const wanted = folder || song.name.replace(/[\\/]+/g, " ").trim();
      // Importing the same song again refreshes it. A different one of the same name must not replace it.
      let id = wanted;
      for (let n = 2; taken.has(id) && !same(await target.read(id, "notes.mid"), files["notes.mid"]); n++) id = `${wanted} (${n})`;
      await target.save(id, song.files);
      taken.add(id);
      report.added.push({ id, name: song.name });
    } catch (e) {
      report.problems.push({ name, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return report;
}

/** A song as a zip file with one folder in it, which both this game and the original can read. */
export function zipSong(folder: string, files: SongFiles): Uint8Array {
  const entries: Zippable = {};
  // Sounds and pictures are already compressed
  for (const [file, data] of Object.entries(files)) entries[`${folder}/${file}`] = [data, { level: /\.(ogg|png)$/.test(file) ? 0 : 6 }];
  return zipSync(entries);
}

// ------------------------------------------------------------------ talking to the browser

function pick(set: (input: HTMLInputElement) => void): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.style.display = "none";
    set(input);
    const done = (files: File[]) => { input.remove(); resolve(files); };
    input.addEventListener("change", () => done([...(input.files ?? [])]));
    input.addEventListener("cancel", () => done([]));
    // Safari only reports changes of inputs that are part of the page
    document.body.append(input);
    input.click();
  });
}
/** These open the browser's file window, which only works directly after a key press or tap. */
export const pickFiles = (accept: string, multiple = false) => pick((i) => { i.accept = accept; i.multiple = multiple; });
export const pickFolder = () => pick((i) => { i.webkitdirectory = true; });
export const withPaths = (files: File[]) => files.map((file) => ({ file, path: file.webkitRelativePath || file.name }));

/** The files behind a drop, including those inside folders. */
export async function droppedFiles(data: DataTransfer): Promise<{ path: string; file: File }[]> {
  // All of this has to be asked for right away, as the browser forgets the drop after the event
  const files = [...data.files];
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.some((e) => e.isDirectory)) return withPaths(files);
  const out: { path: string; file: File }[] = [];
  const visit = async (entry: FileSystemEntry): Promise<void> => {
    const path = entry.fullPath.replace(/^\//, "");
    if (entry.isFile) {
      out.push({ path, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) });
    } else {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // Folders are handed out in batches of 100
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const e of batch) await visit(e);
      }
    }
  };
  for (const e of entries) await visit(e);
  return out;
}

export function download(name: string, data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const isPng = (data: Uint8Array) => startsWith(data.subarray(1), "PNG");
