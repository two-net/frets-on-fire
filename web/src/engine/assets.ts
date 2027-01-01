// Finds and loads the game's files, letting active mods replace them (original: src/Resource.py, src/Mod.py).

import * as gameData from "virtual:game-data";
import art from "../../assets/art.json";
import { GpuTexture, type Picture, type WebGLBackend } from "../gl/webgl.ts";
import { Mesh, type MeshData } from "../gl/mesh.ts";
import { decodeText, Ini } from "./ini.ts";

const artUrls = import.meta.glob<string>("../../assets/art/**/*.webp", { eager: true, query: "?url", import: "default" });
const pictures = art as Record<string, { file: string; width: number; height: number }>;

export const dataUrl = (name: string) => new URL(`data/${name}`, document.baseURI).href;

export async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url.split("/").pop()} (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Decodes a picture for the graphics card, making it smaller if a side is longer than `limit`. */
export async function decodePicture(blob: Blob, limit = Infinity): Promise<Picture> {
  const options: ImageBitmapOptions = { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" };
  let bitmap = await createImageBitmap(blob, options);
  const shrink = limit / Math.max(bitmap.width, bitmap.height);
  if (shrink < 1) {
    const large = bitmap;
    bitmap = await createImageBitmap(large, { ...options, resizeWidth: Math.round(large.width * shrink), resizeHeight: Math.round(large.height * shrink), resizeQuality: "high" });
    large.close();
  }
  return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
}

export class Assets {
  private readonly textures = new Map<string, GpuTexture>();
  private readonly inis = new Map<string, Ini>();
  private readonly meshes = new Map<string, Mesh>();

  /**
   * @param mods          Active mods. Later ones win over earlier ones.
   * @param pictureLimit  The longest side a picture may have, to save memory on phones.
   */
  constructor(private readonly backend: WebGLBackend, private readonly mods: string[], private readonly pictureLimit: number) {}

  /** The name of a file in the last active mod that has it, or else its plain name. */
  private resolve(name: string, exists: (name: string) => boolean): string | undefined {
    return [...this.mods].reverse().map((m) => `mods/${m}/${name}`).concat(name).find(exists);
  }

  /** All pictures the game itself uses. Songs' pictures are loaded when needed. */
  get gamePictures() {
    const fromMods = this.mods.flatMap((m) => Object.keys(pictures).filter((n) => n.startsWith(`mods/${m}/`)).map((n) => n.slice(`mods/${m}/`.length)));
    return [...new Set([...Object.keys(pictures).filter((n) => !n.includes("/")), ...fromMods])];
  }

  async loadPictures(names: string[], onEach?: () => void) {
    await Promise.all(names.filter((n) => !this.textures.has(n)).map(async (name) => {
      const found = this.resolve(name, (n) => n in pictures);
      if (!found) throw new Error(`No such picture: ${name}`);
      const { file, width, height } = pictures[found];
      const url = artUrls[`../../assets/art/${file}`];
      const load = async () => decodePicture(new Blob([await fetchBytes(url) as BlobPart]), this.pictureLimit);
      // The neck's picture scrolls by; cassette labels are the other ones that repeat
      this.textures.set(name, await this.backend.addTexture(new GpuTexture(name, [width, height], load, name === "neck")));
      onEach?.();
    }));
  }
  hasPicture(name: string) { return this.resolve(name, (n) => n in pictures) !== undefined; }

  texture(name: string): GpuTexture {
    const t = this.textures.get(name);
    if (!t) throw new Error(`The picture "${name}" has not been loaded.`);
    return t;
  }

  async loadInis(names: string[]) {
    await Promise.all(names.map(async (name) => {
      const found = this.resolve(name, (n) => gameData.files.includes(n));
      this.inis.set(name, found ? Ini.parse(decodeText(await fetchBytes(dataUrl(found)))) : new Ini());
    }));
  }
  ini(name: string) { return this.inis.get(name) ?? new Ini(); }

  async loadMeshes() {
    const data = (await import("../../assets/meshes.json")).default as unknown as Record<string, MeshData>;
    for (const [name, mesh] of Object.entries(data)) this.meshes.set(name, new Mesh(name, mesh));
  }
  mesh(name: string): Mesh {
    const m = this.meshes.get(name);
    if (!m) throw new Error(`No such model: ${name}`);
    return m;
  }
}
