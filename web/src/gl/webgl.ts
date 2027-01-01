// Draws what gl1.ts produces, using WebGL2.

import { lightDirection, GLOBAL_AMBIENT } from "./lighting.ts";
import { normalMatrix } from "./matrix.ts";
import { VERTEX_SIZE, type Backend, type DrawState, type Factor, type MeshDraw, type Mode, type Texture } from "./gl1.ts";
import type { MeshNode } from "./mesh.ts";

export interface Picture { source: TexImageSource; width: number; height: number; close?: () => void }

/** A picture on the graphics card. `load` is called again if the browser takes the graphics context away. */
export class GpuTexture implements Texture {
  handle: WebGLTexture | null = null;
  /** Called just before drawing with it, for pictures that change. */
  beforeUse?: () => void;
  constructor(
    readonly name: string, readonly pixelSize: readonly [number, number],
    readonly load: () => Promise<Picture> | Picture, readonly repeat = false,
  ) {}
}

const primitiveShader = {
  vertex: `#version 300 es
    layout(location = 0) in vec4 position;
    layout(location = 1) in vec4 color;
    layout(location = 2) in vec2 uv;
    out vec4 vColor;
    out vec2 vUv;
    void main() { gl_Position = position; vColor = clamp(color, 0.0, 1.0); vUv = uv; }`,
};
const meshShader = {
  // The same sums as shadeVertex in lighting.ts
  vertex: `#version 300 es
    layout(location = 0) in vec3 position;
    layout(location = 1) in vec3 normal;
    layout(location = 2) in vec2 uv;
    uniform mat4 mvp, textureMatrix;
    uniform mat3 normalMatrix;
    uniform vec3 lightDirection, lightColor;
    uniform bool lit, normalizeNormals;
    uniform vec4 color;
    out vec4 vColor;
    out vec2 vUv;
    void main() {
      gl_Position = mvp * vec4(position, 1.0);
      vec3 n = normalMatrix * normal;
      if (normalizeNormals) n = normalize(n);
      vec3 light = lit ? ${GLOBAL_AMBIENT} + max(0.0, dot(n, lightDirection)) * lightColor : vec3(1.0);
      vColor = clamp(vec4(color.rgb * light, color.a), 0.0, 1.0);
      vUv = (textureMatrix * vec4(uv, 0.0, 1.0)).xy;
    }`,
};
// Textures hold premultiplied colour, so that smooth edges do not pick up dark or light fringes.
// With blending the output is premultiplied too, and the source factor becomes one.
const fragmentShader = `#version 300 es
  precision highp float;
  uniform sampler2D image;
  uniform bool textured, premultiplied;
  in vec4 vColor;
  in vec2 vUv;
  out vec4 result;
  void main() {
    vec4 t = textured ? texture(image, vUv, -0.5) : vec4(1.0);
    vec4 c = vec4(t.rgb * vColor.rgb * vColor.a, t.a * vColor.a);
    result = premultiplied ? c : vec4(c.a > 0.0 ? c.rgb / c.a : vec3(0.0), c.a);
  }`;

type Uniforms = Record<string, WebGLUniformLocation | null>;
interface Program { handle: WebGLProgram; uniforms: Uniforms }

export class WebGLBackend implements Backend {
  private readonly g: WebGL2RenderingContext;
  private primitive!: Program;
  private meshProgram!: Program;
  private primitiveArray!: WebGLVertexArrayObject;
  private primitiveBuffer!: WebGLBuffer;
  private meshArrays = new Map<MeshNode, { array: WebGLVertexArrayObject; count: number }>();
  private anisotropy: EXT_texture_filter_anisotropic | null = null;
  private readonly textures = new Set<GpuTexture>();
  private readonly maxTextureSize: number;

  private batch = new Float32Array(6 * 1024 * VERTEX_SIZE);
  private count = 0;
  private batchState: DrawState | null = null;
  private viewport: [number, number, number, number] = [0, 0, 1, 1];
  lost = false;
  /** Draw calls in the last frame. */
  drawCalls = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    const g = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!g) throw new Error("This game needs WebGL 2, which this browser does not offer.");
    this.g = g;
    this.maxTextureSize = g.getParameter(g.MAX_TEXTURE_SIZE);
    this.setUp();
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => void this.restore());
  }

  private setUp() {
    const { g } = this;
    this.anisotropy = g.getExtension("EXT_texture_filter_anisotropic");
    this.primitive = this.program(primitiveShader.vertex, ["image", "textured", "premultiplied"]);
    this.meshProgram = this.program(meshShader.vertex, ["image", "textured", "premultiplied", "mvp", "textureMatrix", "normalMatrix",
      "lightDirection", "lightColor", "lit", "normalizeNormals", "color"]);
    this.primitiveArray = g.createVertexArray()!;
    this.primitiveBuffer = g.createBuffer()!;
    g.bindVertexArray(this.primitiveArray);
    g.bindBuffer(g.ARRAY_BUFFER, this.primitiveBuffer);
    this.attributes([4, 4, 2]);
    g.enable(g.SCISSOR_TEST);
    g.depthFunc(g.LESS);
  }

  private async restore() {
    // Everything that was on the graphics card is gone, and what pointed to it is useless now
    this.meshArrays.clear();
    for (const t of this.textures) t.handle = null;
    this.setUp();
    this.setViewport(...this.viewport);
    await Promise.all([...this.textures].map((t) => this.upload(t)));
    // If it was lost again in the meantime, the next event starts this over
    if (!this.g.isContextLost()) this.lost = false;
  }

  private program(vertex: string, names: string[]): Program {
    const { g } = this;
    const handle = g.createProgram()!;
    for (const [type, source] of [[g.VERTEX_SHADER, vertex], [g.FRAGMENT_SHADER, fragmentShader]] as const) {
      const shader = g.createShader(type)!;
      g.shaderSource(shader, source);
      g.compileShader(shader);
      g.attachShader(handle, shader);
      if (!g.getShaderParameter(shader, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(shader) ?? "shader error");
    }
    g.linkProgram(handle);
    return { handle, uniforms: Object.fromEntries(names.map((n) => [n, g.getUniformLocation(handle, n)])) };
  }

  private attributes(sizes: number[]) {
    const stride = sizes.reduce((a, b) => a + b) * 4;
    let offset = 0;
    sizes.forEach((size, i) => {
      this.g.enableVertexAttribArray(i);
      this.g.vertexAttribPointer(i, size, this.g.FLOAT, false, stride, offset);
      offset += size * 4;
    });
  }

  setViewport(x: number, y: number, width: number, height: number) {
    this.viewport = [x, y, width, height];
    this.g.viewport(x, y, width, height);
  }

  // ---------------------------------------------------------------- textures

  async addTexture(t: GpuTexture): Promise<GpuTexture> {
    await this.upload(t);
    this.textures.add(t);
    return t;
  }

  private async upload(t: GpuTexture) { this.updateTexture(t, await t.load()); }

  /** Sends a picture to the graphics card, replacing what the texture held before. */
  updateTexture(t: GpuTexture, picture: Picture) {
    const { g } = this;
    let { source } = picture;
    const shrink = this.maxTextureSize / Math.max(picture.width, picture.height);
    if (shrink < 1) {
      const canvas = new OffscreenCanvas(Math.floor(picture.width * shrink), Math.floor(picture.height * shrink));
      canvas.getContext("2d")!.drawImage(source as CanvasImageSource, 0, 0, canvas.width, canvas.height);
      source = canvas;
    }
    t.handle ??= g.createTexture();
    g.bindTexture(g.TEXTURE_2D, t.handle);
    // ImageBitmaps ignore these and are made with matching options instead
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
    g.generateMipmap(g.TEXTURE_2D);
    const wrap = t.repeat ? g.REPEAT : g.CLAMP_TO_EDGE;
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, wrap);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, wrap);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    if (this.anisotropy) g.texParameterf(g.TEXTURE_2D, this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    picture.close?.();
  }

  removeTexture(t: GpuTexture) {
    this.textures.delete(t);
    if (t.handle) this.g.deleteTexture(t.handle);
    t.handle = null;
  }

  // ---------------------------------------------------------------- drawing

  /** Start a frame: black outside the picture, which only shows when the window is narrower than 4:3. */
  beginFrame() {
    const { g } = this;
    this.count = this.drawCalls = 0;
    g.disable(g.SCISSOR_TEST);
    g.clearColor(0, 0, 0, 1);
    g.clear(g.COLOR_BUFFER_BIT);
    g.enable(g.SCISSOR_TEST);
    g.scissor(...this.viewport);
  }
  endFrame() { this.flush(); }

  clear(r: number, gr: number, b: number) {
    const { g } = this;
    this.flush();
    g.depthMask(true);
    g.clearColor(r, gr, b, 1);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
  }

  private applyState(s: DrawState, program: Program) {
    const { g } = this;
    g.useProgram(program.handle);
    const factor = (f: Factor) => ({ src_alpha: g.SRC_ALPHA, one_minus_src_alpha: g.ONE_MINUS_SRC_ALPHA, one: g.ONE, zero: g.ZERO })[f];
    const premultiplied = s.blend?.[0] === "src_alpha";
    if (s.blend) {
      g.enable(g.BLEND);
      g.blendFunc(premultiplied ? g.ONE : factor(s.blend[0]), factor(s.blend[1]));
    } else {
      g.disable(g.BLEND);
    }
    if (s.depth) g.enable(g.DEPTH_TEST); else g.disable(g.DEPTH_TEST);
    g.depthMask(s.depthMask);
    const texture = s.texture as GpuTexture | null;
    texture?.beforeUse?.();
    g.uniform1i(program.uniforms.textured, texture ? 1 : 0);
    g.uniform1i(program.uniforms.premultiplied, premultiplied ? 1 : 0);
    g.bindTexture(g.TEXTURE_2D, texture?.handle ?? null);
  }

  private sameState(s: DrawState) {
    const b = this.batchState;
    return !!b && b.texture === s.texture && b.depth === s.depth && b.depthMask === s.depthMask && b.blend?.[0] === s.blend?.[0] && b.blend?.[1] === s.blend?.[1];
  }

  flush() {
    if (!this.count || !this.batchState) { this.count = 0; return; }
    const { g } = this;
    this.applyState(this.batchState, this.primitive);
    g.bindVertexArray(this.primitiveArray);
    g.bindBuffer(g.ARRAY_BUFFER, this.primitiveBuffer);
    g.bufferData(g.ARRAY_BUFFER, this.batch.subarray(0, this.count * VERTEX_SIZE), g.STREAM_DRAW);
    g.drawArrays(g.TRIANGLES, 0, this.count);
    this.drawCalls++;
    this.count = 0;
  }

  private push(vertices: Float32Array, index: number) {
    const from = index * VERTEX_SIZE, to = this.count++ * VERTEX_SIZE;
    for (let i = 0; i < VERTEX_SIZE; i++) this.batch[to + i] = vertices[from + i];
  }

  primitives(mode: Mode, v: Float32Array, n: number, state: DrawState) {
    if (!this.sameState(state)) { this.flush(); this.batchState = state; }
    const needed = (this.count + n * 6) * VERTEX_SIZE;
    if (needed > this.batch.length) {
      const bigger = new Float32Array(Math.max(needed, this.batch.length * 2));
      bigger.set(this.batch);
      this.batch = bigger;
    }
    const triangle = (a: number, b: number, c: number) => { this.push(v, a); this.push(v, b); this.push(v, c); };
    if (mode === "triangles") for (let i = 0; i + 2 < n; i += 3) triangle(i, i + 1, i + 2);
    else if (mode === "triangle_strip") for (let i = 0; i + 2 < n; i++) triangle(i, i + 1, i + 2);
    else if (mode === "quads") for (let i = 0; i + 3 < n; i += 4) { triangle(i, i + 1, i + 2); triangle(i, i + 2, i + 3); }
    else for (let i = 0; i < n; i++) this.line(v, i, (i + 1) % n);
  }

  /** WebGL lines are always one device pixel wide, so draw them as thin boxes that grow with the screen. */
  private line(v: Float32Array, a: number, b: number) {
    const [, , w, h] = this.viewport;
    const ia = a * VERTEX_SIZE, ib = b * VERTEX_SIZE;
    const dx = (v[ib] - v[ia]) * w, dy = (v[ib + 1] - v[ia + 1]) * h, length = Math.hypot(dx, dy) || 1;
    const width = Math.max(1, h / 480);
    const nx = (-dy / length) * (width / w), ny = (dx / length) * (width / h);
    const corner = (i: number, side: number) => {
      const to = this.count * VERTEX_SIZE;
      this.push(v, i);
      this.batch[to] += nx * side;
      this.batch[to + 1] += ny * side;
    };
    corner(a, 1); corner(a, -1); corner(b, 1);
    corner(b, 1); corner(a, -1); corner(b, -1);
  }

  mesh(d: MeshDraw, state: DrawState) {
    this.flush();
    const { g } = this;
    let data = this.meshArrays.get(d.node);
    if (!data) {
      const array = g.createVertexArray()!;
      g.bindVertexArray(array);
      g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
      g.bufferData(g.ARRAY_BUFFER, d.node.vertices, g.STATIC_DRAW);
      this.attributes([3, 3, 2]);
      this.meshArrays.set(d.node, (data = { array, count: d.node.vertices.length / 8 }));
    }
    this.applyState(state, this.meshProgram);
    const u = this.meshProgram.uniforms, { light } = d.mesh;
    g.uniformMatrix4fv(u.mvp, false, d.mvp);
    g.uniformMatrix4fv(u.textureMatrix, false, d.textureMatrix);
    g.uniformMatrix3fv(u.normalMatrix, false, normalMatrix(d.modelview));
    g.uniform4f(u.color, ...d.color);
    g.uniform1i(u.lit, light ? 1 : 0);
    g.uniform1i(u.normalizeNormals, d.normalize ? 1 : 0);
    if (light) {
      g.uniform3fv(u.lightDirection, lightDirection(light, d.modelview));
      g.uniform3fv(u.lightColor, light.color);
    }
    g.bindVertexArray(data.array);
    g.drawArrays(g.TRIANGLES, 0, data.count);
    this.drawCalls++;
  }
}
