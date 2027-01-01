/// <reference types="vite/client" />
declare const __VERSION__: string;
declare module "virtual:game-data" {
  /** Names of all files under data/. */
  export const files: string[];
  /** The bundled songs, and which files each of them has. */
  export const songs: Record<string, string[]>;
  export const mods: string[];
  /** Where this version's source code is published. Empty in local builds. */
  export const sourceUrl: string;
}
