// 3D models (original: src/Mesh.py and src/Collada.py). The .dae files are converted to flat triangle
// lists at build time by scripts/convert-meshes.mjs, with each node's own transform already applied.

import { gl } from "./gl1.ts";

export interface MeshNode {
  name: string;
  /** Per vertex: x, y, z, nx, ny, nz, u, v. Normals are deliberately not unit length; see the README. */
  vertices: Float32Array;
}
export interface MeshLight { direction: [number, number, number]; color: [number, number, number] }
export interface MeshData { light: MeshLight | null; nodes: { name: string; vertices: number[] }[] }

export class Mesh {
  readonly nodes: MeshNode[];
  readonly light: MeshLight | null;

  constructor(readonly name: string, data: MeshData) {
    this.light = data.light;
    this.nodes = data.nodes.map((n) => ({ name: n.name, vertices: new Float32Array(n.vertices) }));
  }

  /** Draw one named part, or all of them. */
  render(nodeName?: string) {
    for (const node of this.nodes) if (nodeName === undefined || node.name === nodeName) gl.drawMesh(this, node);
  }
}
