// Rebuilds everything in assets/ that is derived from the original's data. Only needed if that changes.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

for (const script of ["convert-meshes", "convert-translations", "render-art"]) {
  console.log(`> ${script}`);
  const { status } = spawnSync(process.execPath, [fileURLToPath(new URL(`${script}.mjs`, import.meta.url))], { stdio: "inherit" });
  if (status) process.exit(status);
}
