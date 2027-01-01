// The converted models, drawn and lit by hand, against what the original sends to OpenGL.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as mat from "../src/gl/matrix.ts";
import { Mesh } from "../src/gl/mesh.ts";
import { shadeVertex } from "../src/gl/lighting.ts";
import { fixture } from "./harness.ts";

const meshes = JSON.parse(readFileSync(new URL("../assets/meshes.json", import.meta.url), "utf8"));
const want = fixture("meshes");

describe.each(Object.keys(want))("model %s", (key) => {
  it("has the same triangles, shading and texture coordinates", () => {
    const [file, node] = key.split("/");
    const name = file.replace(".dae", "");
    const mesh = new Mesh(name, meshes[name]);
    const mv = mat.multiply(mat.translation(0.3, -0.2, -5), mat.rotation(37, 0.2, 1, 0.4));
    const v = mesh.nodes.filter((n) => node === "*" || n.name === node).flatMap((n) => [...n.vertices]);
    expect(v.length / 8).toBe(want[key].count);
    want[key].sample.forEach((w: number[], i: number) => {
      const at = v.slice(i * want[key].step * 8, i * want[key].step * 8 + 8);
      const clip = [0, 1, 2, 3].map((r) => mv[r] * at[0] + mv[4 + r] * at[1] + mv[8 + r] * at[2] + mv[12 + r]);
      const color = shadeVertex([at[3], at[4], at[5]], [0.8, 0.5, 0.2, 1], mv, mesh.light, file.startsWith("library"));
      [...clip, ...color, at[6], at[7]].forEach((x, k) => expect(Math.abs(x - w[k]), `vertex ${i}, value ${k}: ${x} vs ${w[k]}`).toBeLessThan(2e-4 + Math.abs(w[k]) * 1e-5));
    });
  });
});
