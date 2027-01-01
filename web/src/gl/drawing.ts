// 2D pictures placed with a 3x3 transform (original: SvgTransform and SvgDrawing in src/Svg.py).

import { gl, type Texture } from "./gl1.ts";
import * as mat from "./matrix.ts";

export class Transform {
  // | a c e |
  // | b d f |
  a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;

  reset() { this.a = this.d = 1; this.b = this.c = this.e = this.f = 0; }

  /** Moves in screen space: earlier rotation and scaling do not affect it. The stage layout relies on this. */
  translate(dx: number, dy: number) { this.e += dx; this.f += dy; }

  rotate(angle: number) {
    const s = Math.sin(angle), k = Math.cos(angle);
    const { a, b, c, d } = this;
    this.a = a * k + c * s; this.b = b * k + d * s;
    this.c = c * k - a * s; this.d = d * k - b * s;
  }
  scale(sx: number, sy: number) { this.a *= sx; this.b *= sx; this.c *= sy; this.d *= sy; }

  toMat4(): mat.Mat4 {
    const m = mat.identity();
    m[0] = this.a; m[1] = this.b; m[4] = this.c; m[5] = this.d; m[12] = this.e; m[13] = this.f;
    return m;
  }
}

/** The drawing surface for pictures: 480 units high, and as wide as the window's shape makes it. */
export interface Geometry { width: number; height: number }

export class Drawing {
  readonly transform = new Transform();
  constructor(readonly texture: Texture, private readonly geometry: Geometry) {}

  draw(color: readonly [number, number, number, number] = [1, 1, 1, 1]) {
    gl.matrixMode("projection");
    gl.pushMatrix();
    gl.loadIdentity();
    gl.multMatrix(mat.ortho(0, this.geometry.width, 0, this.geometry.height, -100, 100));
    gl.matrixMode("modelview");
    gl.pushMatrix();
    gl.loadIdentity();
    gl.multMatrix(this.transform.toMat4());
    gl.scale(this.texture.pixelSize[0], this.texture.pixelSize[1], 1);
    gl.translate(-0.5, -0.5, 0);
    gl.color(...color);
    gl.bindTexture(this.texture);
    gl.enable("texture");
    gl.begin("triangle_strip");
    for (const [x, y] of [[0, 1], [1, 1], [0, 0], [1, 0]]) { gl.texCoord(x, y); gl.vertex(x, y); }
    gl.end();
    gl.disable("texture");
    gl.popMatrix();
    gl.matrixMode("projection");
    gl.popMatrix();
    gl.matrixMode("modelview");
  }
}
