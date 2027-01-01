// The bundled songs, and the player's own songs, which are kept in the browser's database.

import * as gameData from "virtual:game-data";
import { dataUrl, fetchBytes } from "../engine/assets.ts";
import type { SongStore } from "./library.ts";

export const bundledSongs: SongStore = {
  own: false,
  list: async () => Object.keys(gameData.songs),
  read: async (id, file) => (gameData.songs[id]?.includes(file) ? fetchBytes(dataUrl(`songs/${id}/${file}`)) : null),
};

const request = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const finished = (t: IDBTransaction) => new Promise<void>((resolve, reject) => {
  t.oncomplete = () => resolve();
  t.onabort = t.onerror = () => reject(t.error?.name === "QuotaExceededError" ? new Error("There is no room left for songs in this browser.") : t.error);
});

export type SongFiles = Record<string, Uint8Array>;

/** Files are stored under [folder, name]. Folders that hold a notes.mid are songs; others are libraries. */
export class UserSongs implements SongStore {
  readonly own = true;
  private db: Promise<IDBDatabase> | null = null;
  private ids: Promise<string[]> | null = null;

  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open("fretsonfire", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("files");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(new Error("This browser does not allow songs to be stored. Private windows often don't."));
    }));
  }
  private async files(mode: IDBTransactionMode) {
    const transaction = (await this.open()).transaction("files", mode);
    return { transaction, files: transaction.objectStore("files") };
  }

  list(): Promise<string[]> {
    return (this.ids ??= (async () => {
      try {
        const keys = await request((await this.files("readonly")).files.getAllKeys());
        return (keys as [string, string][]).filter(([, file]) => file === "notes.mid").map(([id]) => id);
      } catch (e) {
        // Without a database there are simply no own songs
        console.warn(e);
        return [];
      }
    })());
  }
  async read(id: string, file: string): Promise<Uint8Array | null> {
    try { return (await request((await this.files("readonly")).files.get([id, file]))) ?? null; }
    catch { return null; }
  }
  async readAll(id: string): Promise<SongFiles> {
    const { files } = await this.files("readonly");
    const range = IDBKeyRange.bound([id], [id, []]);
    const [keys, values] = await Promise.all([request(files.getAllKeys(range)), request(files.getAll(range))]);
    return Object.fromEntries((keys as [string, string][]).map(([, file], i) => [file, values[i]]));
  }

  /** Adds these files to a folder, replacing any of the same name. */
  async save(id: string, entries: SongFiles) {
    const { transaction, files } = await this.files("readwrite");
    const done = finished(transaction);
    for (const [file, data] of Object.entries(entries)) files.put(data, [id, file]);
    await done;
    this.ids = null;
    // Ask the browser not to clear the songs away when it needs space
    void navigator.storage?.persist?.().catch(() => {});
  }
  async delete(id: string) {
    const { transaction, files } = await this.files("readwrite");
    const done = finished(transaction);
    files.delete(IDBKeyRange.bound([id], [id, []]));
    await done;
    this.ids = null;
  }
}
