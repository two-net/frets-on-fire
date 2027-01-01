// Where songs come from (original: getAvailableLibraries, getAvailableSongs and loadSong in src/Song.py).
// Each source (the bundled songs, the player's own songs, a test's fixtures) is a SongStore.

import type { Texture } from "../gl/gl1.ts";
import { decodeText, Ini } from "../engine/ini.ts";
import { hexToColor, type Color } from "../game/theme.ts";
import { parseMidi, readChart, readDifficulties, Song, SongInfo, type Difficulty, type SongAudio, type Stem } from "./song.ts";

export interface SongItem {
  kind: "song";
  id: string;
  name: string;
  artist: string;
  info: SongInfo;
  difficulties: Difficulty[];
  /** True if it is stored in this browser, and so can be edited, exported and deleted. */
  own: boolean;
}

/** A folder of songs, such as a song pack. */
export interface LibraryItem { kind: "library"; id: string; name: string; color?: Color; songCount: number }

/** Song ids are folder paths: "tutorial", or "some pack/some song" for a song inside a library. */
export const parentLibrary = (id: string) => id.split("/").slice(0, -1).join("/");

export interface SongStore {
  readonly own: boolean;
  /** The ids of all songs. */
  list(): Promise<string[]>;
  /** Resolves to null if the song has no such file. */
  read(id: string, file: string): Promise<Uint8Array | null>;
}

export interface SongMedia {
  openAudio(stems: Partial<Record<Stem, Uint8Array>>): Promise<SongAudio>;
  loadTexture(name: string, data: Uint8Array): Promise<Texture>;
}

export const stemFiles: Record<Stem, string> = { song: "song.ogg", guitar: "guitar.ogg", rhythm: "rhythm.ogg" };

export class SongLibrary {
  constructor(readonly stores: SongStore[], private readonly media: SongMedia) {}

  private async storeOf(id: string): Promise<SongStore> {
    // The player's own songs come first, so an edited copy wins over a bundled song of the same name
    for (const store of this.stores) if ((await store.list()).includes(id)) return store;
    throw new Error(`No such song: ${id}`);
  }

  /** What is in a library: first the libraries inside it, then its songs. */
  async getItems(library = "", options: { sortByArtist?: boolean } = {}): Promise<(LibraryItem | SongItem)[]> {
    const prefix = library && `${library}/`;
    const libraries = new Map<string, number>();
    const songs = new Map<string, SongItem>();
    for (const store of this.stores) {
      const ids = (await store.list()).filter((id) => id.startsWith(prefix) && !songs.has(id));
      for (const id of ids) {
        const [first, ...rest] = id.slice(prefix.length).split("/");
        if (rest.length) libraries.set(prefix + first, (libraries.get(prefix + first) ?? 0) + (rest.length === 1 ? 1 : 0));
      }
      await Promise.all(ids.filter((id) => !id.slice(prefix.length).includes("/")).map(async (id) => {
        try { songs.set(id, await this.readItem(store, id)); }
        catch (e) { console.warn(`Skipping the song "${id}":`, e); }
      }));
    }
    const sorted = <T extends { name: string }>(items: T[], key: (i: T) => string) =>
      items.map((i) => [key(i).toLowerCase(), i] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, i]) => i);
    return [
      ...sorted(await Promise.all([...libraries].map(([id, count]) => this.readLibrary(id, count))), (l) => l.name),
      ...sorted([...songs.values()], (s) => (options.sortByArtist ? s.artist : s.name)),
    ];
  }

  private async readLibrary(id: string, songCount: number): Promise<LibraryItem> {
    let ini = new Ini();
    for (const store of this.stores) {
      const data = await store.read(id, "library.ini");
      if (data) { ini = Ini.parse(decodeText(data)); break; }
    }
    const color = ini.get("library", "color");
    return { kind: "library", id, songCount, name: ini.get("library", "name") || id.split("/").pop()!, color: color ? hexToColor(color) : undefined };
  }

  private async readItem(store: SongStore, id: string): Promise<SongItem> {
    const ini = await store.read(id, "song.ini");
    if (!ini) throw new Error("song.ini is missing");
    const info = SongInfo.parse(ini);
    const notes = await store.read(id, "notes.mid");
    return {
      kind: "song", id, info, own: store.own, name: info.name || id.split("/").pop()!, artist: info.artist,
      difficulties: notes ? readDifficulties(parseMidi(notes), info.tutorial) : [],
    };
  }

  async getItem(id: string): Promise<SongItem> { return this.readItem(await this.storeOf(id), id); }
  async readFile(id: string, file: string): Promise<Uint8Array | null> { return (await this.storeOf(id)).read(id, file); }

  async loadSong(id: string, options: { playbackOnly?: boolean; editing?: boolean } = {}): Promise<Song> {
    const store = await this.storeOf(id);
    const [ini, notes, script, ...stems] = await Promise.all(
      ["song.ini", "notes.mid", "script.txt", stemFiles.song, stemFiles.guitar, stemFiles.rhythm].map((f) => store.read(id, f)));
    const info = SongInfo.parse(ini ?? "");
    const [song, guitar, rhythm] = stems;
    // While editing, only the guitar is heard, which makes it easier to find its notes
    const parts = options.editing && guitar ? { guitar } : { ...(song && { song }), ...(guitar && { guitar }), ...(rhythm && { rhythm }) };
    if (!Object.keys(parts).length) throw new Error(`"${info.name || id}" has no sound files.`);
    const audio = await this.media.openAudio(parts);
    const chart = notes && !options.playbackOnly
      ? readChart(parseMidi(notes), script ? decodeText(script) : undefined)
      : readChart({ format: 0, ticksPerBeat: 480, events: [], trackNames: [] });
    return new Song(id, info, chart, audio);
  }

  /** The picture on a cassette or a library's box, if it has one. */
  async loadLabel(id: string): Promise<Texture | null> {
    for (const store of this.stores) {
      const data = await store.read(id, "label.png");
      if (data) return this.media.loadTexture(`songs/${id}/label.png`, data);
    }
    return null;
  }
}
