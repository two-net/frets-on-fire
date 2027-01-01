import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import pkg from "./package.json" with { type: "json" };
import { repairFont } from "./scripts/repair-font.mjs";

// The game's sounds, settings files and songs are used straight from the original's data folder.
const dataDir = join(import.meta.dirname, "../data");
const numbered = (name: string, n: number) => Array.from({ length: n }, (_x, i) => `${name}${i + 1}.ogg`);
const songFiles = ["song.ini", "notes.mid", "script.txt", "song.ogg", "guitar.ogg", "rhythm.ogg", "label.png"];

const freeFiles = [
  "in.ogg", "out.ogg", "start.ogg", "menu.ogg", "myhero.ogg",
  ...numbered("crunch", 3), ...numbered("fiba", 6), ...numbered("jurgen", 5), ...numbered("perfect", 3),
  "theme.ini", "stage.ini", "mods/Chilly/theme.ini", "mods/LightGraphics/stage.ini",
];
const freeSongs = ["tutorial"];
// copying.txt does not allow these to be passed on, so only local builds get them, if they are there at all
const restrictedFiles = ["default.ttf", "title.ttf"];
const restrictedSongs = ["bangbang", "defy", "twibmpg"];

/** Licences of other people's work that the game includes, by the name they get in the build. */
const licenses: Record<string, string> = {
  "Risque.txt": "assets/fonts/Risque-OFL.txt", "MetalMania.txt": "assets/fonts/MetalMania-OFL.txt", "LibertinusSerif.txt": "assets/fonts/LibertinusSerif-OFL.txt",
  "fflate.txt": "node_modules/fflate/LICENSE", "codec-parser.txt": "node_modules/codec-parser/LICENSE",
  "simple-yenc.txt": "node_modules/simple-yenc/LICENSE", "web-worker.txt": "node_modules/@eshaz/web-worker/LICENSE",
};

/** Makes data files available under data/, and lists them in the module "virtual:game-data". */
function gameData(restricted: boolean, sourceUrl: string): Plugin {
  const songs = Object.fromEntries([...freeSongs, ...(restricted ? restrictedSongs.filter((s) => existsSync(join(dataDir, "songs", s, "song.ini"))) : [])].map((s) =>
    [s, songFiles.filter((f) => existsSync(join(dataDir, "songs", s, f)))]));
  const files = [...freeFiles, ...(restricted ? restrictedFiles.filter((f) => existsSync(join(dataDir, f))) : []), ...Object.entries(songs).flatMap(([s, list]) => list.map((f) => `songs/${s}/${f}`))];
  const mods = readdirSync(join(dataDir, "mods")).filter((m) => !m.startsWith(".") && statSync(join(dataDir, "mods", m)).isDirectory()).sort();
  const read = (name: string) => { const data = readFileSync(join(dataDir, name)); return name.endsWith(".ttf") ? repairFont(data) : data; };
  const id = "\0virtual:game-data";
  return {
    name: "game-data",
    resolveId: (name) => (name === "virtual:game-data" ? id : undefined),
    load: (name) => (name === id ? Object.entries({ files, songs, mods, sourceUrl }).map(([k, v]) => `export const ${k} = ${JSON.stringify(v)};`).join("\n") : undefined),
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname).replace(/^\/data\//, "");
        if (!files.includes(name)) return next();
        response.setHeader("Content-Type", name.endsWith(".ogg") ? "audio/ogg" : "application/octet-stream");
        response.end(read(name));
      });
    },
    generateBundle() {
      for (const f of files) this.emitFile({ type: "asset", fileName: `data/${f}`, source: read(f) });
      this.emitFile({ type: "asset", fileName: "copying.txt", source: readFileSync(join(dataDir, "../copying.txt")) });
      for (const [name, file] of Object.entries(licenses)) this.emitFile({ type: "asset", fileName: `licenses/${name}`, source: readFileSync(join(import.meta.dirname, file)) });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const isPublic = mode === "production";
  const sourceUrl = process.env.SOURCE_URL ?? "";
  if (command === "build" && isPublic && !/^https?:\/\//.test(sourceUrl)) {
    throw new Error("The public build has to link to its source code (GPL). Set SOURCE_URL to the address where it is published, for example:\n  SOURCE_URL=https://example.org/frets-on-fire npm run build");
  }
  return {
    base: "./",
    plugins: [gameData(!isPublic, sourceUrl)],
    define: { __VERSION__: JSON.stringify(pkg.version) },
    build: { outDir: isPublic ? "dist" : "dist-local", emptyOutDir: true, assetsInlineLimit: 0, target: "es2022", chunkSizeWarningLimit: 1000 },
    worker: { format: "es" },
    test: { include: ["tests/**/*.test.ts"] },
  };
});
