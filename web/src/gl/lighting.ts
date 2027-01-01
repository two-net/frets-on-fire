// The original's lighting: fixed-function GL with one directional lamp per model, whose ambient and
// diffuse material follow the current colour. The vertex shader in webgl.ts does the same thing;
// this version exists so that the tests can compare it with the original.

import { normalMatrix, type Mat4 } from "./matrix.ts";
import type { MeshLight } from "./mesh.ts";

export const GLOBAL_AMBIENT = 0.2;

/** The lamp's direction as seen by the camera. GL transforms lights by the matrix in effect when they are set. */
export function lightDirection(light: MeshLight, modelview: Mat4): [number, number, number] {
  const [x, y, z] = light.direction, m = modelview;
  const d = [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z);
  const l = Math.hypot(...d) || 1;
  return [d[0] / l, d[1] / l, d[2] / l];
}

export function shadeVertex(normal: number[], color: readonly number[], modelview: Mat4, light: MeshLight | null, normalize: boolean): number[] {
  if (!light) return [...color];
  const nm = normalMatrix(modelview);
  let n = [0, 1, 2].map((r) => nm[r] * normal[0] + nm[3 + r] * normal[1] + nm[6 + r] * normal[2]);
  if (normalize) { const l = Math.hypot(...n) || 1; n = n.map((x) => x / l); }
  const d = lightDirection(light, modelview);
  const diffuse = Math.max(0, n[0] * d[0] + n[1] * d[1] + n[2] * d[2]);
  return [...[0, 1, 2].map((i) => Math.min(1, color[i] * (GLOBAL_AMBIENT + diffuse * light.color[i]))), color[3]];
}
