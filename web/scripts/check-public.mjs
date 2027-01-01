// Makes sure that nothing that may not be passed on has ended up in the public build.
//   node scripts/check-public.mjs [folder]
// copying.txt does not allow the three songs to be distributed, and the two fonts have unclear or foreign rights.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { repairFont } from "./repair-font.mjs";

const web = join(dirname(fileURLToPath(import.meta.url)), ".."), data = join(web, "../data");
const folder = process.argv[2] ?? join(web, "dist");
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === ".svn" ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const hash = (b) => createHash("sha256").update(b).digest("hex");

const songs = join(data, "songs");
const restricted = [
  ...readdirSync(songs, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== "tutorial" && !e.name.startsWith(".")).flatMap((e) => walk(join(songs, e.name))).map((f) => [f, readFileSync(f)]),
  ...["default.ttf", "title.ttf"].map((f) => join(data, f)).filter((f) => existsSync(f)).flatMap((f) => [[f, readFileSync(f)], [`${f} (repaired)`, repairFont(readFileSync(f))]]),
].map(([file, content]) => {
  // A piece from the middle also finds the file inside another one, as it is or as base64 text
  const piece = content.subarray(Math.floor(content.length / 2), Math.floor(content.length / 2) + 48);
  const encoded = content.length > 400 ? [0, 1, 2].map((i) => Buffer.from(piece.subarray(i, i + 42).toString("base64"))) : [];
  return { file: relative(join(web, ".."), file), hash: hash(content), pieces: content.length > 400 ? [piece, ...encoded] : [] };
});

const problems = [];
const files = existsSync(folder) ? walk(folder) : [];
if (!files.length) problems.push(`${folder} is empty. Run the build first.`);
for (const f of files) {
  const content = readFileSync(f), h = hash(content);
  for (const r of restricted) if (r.hash === h || r.pieces.some((p) => content.includes(p))) problems.push(`${relative(folder, f)} contains ${r.file}`);
}
for (const needed of ["index.html", "copying.txt", "licenses"]) if (!existsSync(join(folder, needed))) problems.push(`${needed} is missing`);

if (problems.length) {
  console.error(`This build must not be published:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(restricted.length ? `Checked ${files.length} files against ${restricted.length} restricted ones: fine to publish.` : "The restricted files are not on this computer, so they cannot be in the build: fine to publish.");
