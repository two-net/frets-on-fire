// The slice of fixed-function OpenGL the original game draws with: matrix stacks, a current colour,
// begin/vertex/end, and a little render state. Keeping this shape lets the drawing code be ported
// almost line by line. Actual output goes to a backend (WebGL2, or a recorder in the tests).

import * as mat from "./matrix.ts";
import type { Mesh, MeshNode } from "./mesh.ts";

export type Mode = "triangle_strip" | "triangles" | "quads" | "line_loop";
export type Factor = "src_alpha" | "one_minus_src_alpha" | "one" | "zero";
export type Capability = "texture" | "blend" | "depth" | "normalize";
export type MatrixMode = "modelview" | "projection" | "texture";

export interface Texture {
  readonly name: string;
  /** Size the art is laid out at. The actual bitmap may be larger. */
  readonly pixelSize: readonly [number, number];
}

export interface DrawState {
  texture: Texture | null;
  blend: readonly [Factor, Factor] | null;
  depth: boolean;
  depthMask: boolean;
}

/** x, y, z, w in clip space, then r, g, b, a and u, v */
export const VERTEX_SIZE = 10;

export interface MeshDraw {
  mesh: Mesh;
  node: MeshNode;
  modelview: mat.Mat4;
  mvp: mat.Mat4;
  textureMatrix: mat.Mat4;
  color: readonly [number, number, number, number];
  normalize: boolean;
}

export interface Backend {
  clear(r: number, g: number, b: number): void;
  primitives(mode: Mode, vertices: Float32Array, count: number, state: DrawState): void;
  mesh(draw: MeshDraw, state: DrawState): void;
}

const nullBackend: Backend = { clear() {}, primitives() {}, mesh() {} };

export class GL1 {
  backend: Backend = nullBackend;
  private stacks: Record<MatrixMode, mat.Mat4[]> = { modelview: [mat.identity()], projection: [mat.identity()], texture: [mat.identity()] };
  private mode: MatrixMode = "modelview";
  private caps: Record<Capability, boolean> = { texture: false, blend: false, depth: false, normalize: false };
  private blend: readonly [Factor, Factor] = ["one", "zero"];
  private depthWrite = true;
  private bound: Texture | null = null;
  private rgba: [number, number, number, number] = [1, 1, 1, 1];
  private u = 0;
  private v = 0;
  private cachedMvp: mat.Mat4 | null = null;

  private primitive: Mode | null = null;
  private buffer = new Float32Array(1024 * VERTEX_SIZE);
  private count = 0;

  /** Back to a known state. Called at the start of every frame, so one frame's mistakes cannot leak into the next. */
  reset() {
    this.stacks = { modelview: [mat.identity()], projection: [mat.identity()], texture: [mat.identity()] };
    this.mode = "modelview";
    this.caps = { texture: false, blend: true, depth: false, normalize: false };
    this.blend = ["src_alpha", "one_minus_src_alpha"];
    this.depthWrite = false;
    this.bound = null;
    this.rgba = [1, 1, 1, 1];
    this.cachedMvp = null;
  }

  private get top() { const s = this.stacks[this.mode]; return s[s.length - 1]; }
  private set top(m: mat.Mat4) { const s = this.stacks[this.mode]; s[s.length - 1] = m; this.cachedMvp = null; }

  matrixMode(mode: MatrixMode) { this.mode = mode; }
  pushMatrix() { this.stacks[this.mode].push(this.top); }
  popMatrix() {
    if (this.stacks[this.mode].length < 2) throw new Error(`${this.mode} matrix stack underflow`);
    this.stacks[this.mode].pop();
    this.cachedMvp = null;
  }
  loadIdentity() { this.top = mat.identity(); }
  multMatrix(m: mat.Mat4) { this.top = mat.multiply(this.top, m); }
  translate(x: number, y: number, z = 0) { this.multMatrix(mat.translation(x, y, z)); }
  scale(x: number, y: number, z = 1) { this.multMatrix(mat.scaling(x, y, z)); }
  rotate(degrees: number, x: number, y: number, z: number) { this.multMatrix(mat.rotation(degrees, x, y, z)); }

  get mvp(): mat.Mat4 {
    if (!this.cachedMvp) {
      const { projection, modelview } = this.stacks;
      this.cachedMvp = mat.multiply(projection[projection.length - 1], modelview[modelview.length - 1]);
    }
    return this.cachedMvp;
  }
  /** Transforms a point to clip space. */
  project(x: number, y: number, z = 0): [number, number, number, number] {
    const m = this.mvp;
    return [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]) as [number, number, number, number];
  }

  enable(cap: Capability) { this.caps[cap] = true; }
  disable(cap: Capability) { this.caps[cap] = false; }
  blendFunc(src: Factor, dst: Factor) { this.blend = [src, dst]; }
  depthMask(on: boolean) { this.depthWrite = on; }
  bindTexture(t: Texture) { this.bound = t; }

  get state(): DrawState {
    return {
      texture: this.caps.texture ? this.bound : null,
      blend: this.caps.blend ? this.blend : null,
      depth: this.caps.depth,
      depthMask: this.caps.depth && this.depthWrite,
    };
  }

  color(r: number, g: number, b: number, a = 1) { this.rgba = [r, g, b, a]; }
  get currentColor(): readonly [number, number, number, number] { return this.rgba; }
  texCoord(u: number, v: number) { this.u = u; this.v = v; }

  begin(mode: Mode) { this.primitive = mode; this.count = 0; }

  vertex(x: number, y: number, z = 0) {
    let i = this.count * VERTEX_SIZE;
    if (i + VERTEX_SIZE > this.buffer.length) {
      const bigger = new Float32Array(this.buffer.length * 2);
      bigger.set(this.buffer);
      this.buffer = bigger;
    }
    const b = this.buffer, m = this.mvp, t = this.stacks.texture[this.stacks.texture.length - 1];
    b[i++] = m[0] * x + m[4] * y + m[8] * z + m[12];
    b[i++] = m[1] * x + m[5] * y + m[9] * z + m[13];
    b[i++] = m[2] * x + m[6] * y + m[10] * z + m[14];
    b[i++] = m[3] * x + m[7] * y + m[11] * z + m[15];
    b[i++] = this.rgba[0];
    b[i++] = this.rgba[1];
    b[i++] = this.rgba[2];
    b[i++] = this.rgba[3];
    b[i++] = t[0] * this.u + t[4] * this.v + t[12];
    b[i++] = t[1] * this.u + t[5] * this.v + t[13];
    this.count++;
  }

  end() {
    if (this.primitive && this.count) this.backend.primitives(this.primitive, this.buffer, this.count, this.state);
    this.primitive = null;
  }

  drawMesh(mesh: Mesh, node: MeshNode) {
    const { modelview, texture } = this.stacks;
    this.backend.mesh({
      mesh, node, mvp: this.mvp, modelview: modelview[modelview.length - 1], textureMatrix: texture[texture.length - 1],
      color: this.rgba, normalize: this.caps.normalize,
    }, this.state);
  }

  clear(r: number, g: number, b: number) { this.backend.clear(r, g, b); }
}

export const gl = new GL1();
