// The stack of screens and the fades between them (original: src/View.py).

import { gl } from "../gl/gl1.ts";
import type { Geometry } from "../gl/drawing.ts";
import * as mat from "../gl/matrix.ts";

export type PointerKind = "tap" | "up" | "down";

export abstract class Layer {
  /** A background layer stays visible when something is opened on top of it. */
  isBackgroundLayer() { return false; }
  render(_visibility: number, _topMost: boolean): void {}
  run(_ticks: number): void {}
  shown(): void {}
  /** It starts to fade out. Time to stop listening, so that the next key already goes to what comes after. */
  closing(): void {}
  /** It has faded out and been taken off the stack. */
  hidden(): void {}
  /** A tap or click, or a scroll step. x runs 0..1 and y 0..0.75 over the 4:3 centre of the screen. */
  pointer?(x: number, y: number, kind: PointerKind): void;
}

export class View {
  layers: Layer[] = [];
  private incoming = new Set<Layer>();
  private outgoing = new Set<Layer>();
  private visibility = new Map<Layer, number>();
  private removal = new Map<Layer, (() => void)[]>();
  readonly transitionTime = 512;
  /** In units of 1/480 of the height. The width follows the window; 640 at 4:3. */
  readonly geometry: Geometry = { width: 640, height: 480 };

  get aspectRatio() { return this.geometry.width / this.geometry.height; }
  setAspectRatio(aspect: number) { this.geometry.width = this.geometry.height * aspect; }

  // Text and menus are laid out on a 1 x 0.75 page in the middle; these are the window's edges on that scale
  get left() { return 0.5 - this.geometry.width / 1280; }
  get right() { return 0.5 + this.geometry.width / 1280; }

  pushLayer(layer: Layer) {
    if (!this.layers.includes(layer)) {
      this.layers.push(layer);
      this.incoming.add(layer);
      this.visibility.set(layer, 0);
      layer.shown();
    } else if (this.outgoing.has(layer)) {
      layer.hidden();
      layer.shown();
      this.outgoing.delete(layer);
    }
  }

  get topLayer(): Layer | undefined { return this.layers.findLast((l) => !this.outgoing.has(l)); }

  popLayer(layer: Layer) {
    this.incoming.delete(layer);
    if (!this.layers.includes(layer) || this.outgoing.has(layer)) return;
    this.outgoing.add(layer);
    layer.closing();
  }
  popAllLayers() { for (const l of [...this.layers]) this.popLayer(l); }

  /** Resolves when the layer has faded out and been taken off the stack. */
  removed(layer: Layer): Promise<void> {
    if (!this.layers.includes(layer)) return Promise.resolve();
    return new Promise((resolve) => this.removal.set(layer, [...(this.removal.get(layer) ?? []), resolve]));
  }

  /** Show a layer until it closes itself. */
  async runDialog(layer: Layer): Promise<void> {
    this.pushLayer(layer);
    await this.removed(layer);
  }

  run(ticks: number) {
    const top = this.topLayer;
    const t = ticks / this.transitionTime;
    for (const layer of [...this.layers]) {
      const v = this.visibility.get(layer);
      if (v === undefined) continue;
      if (this.outgoing.has(layer) || (layer !== top && !layer.isBackgroundLayer())) {
        if (v > 0) {
          this.visibility.set(layer, Math.max(0, v - t));
        } else {
          this.incoming.delete(layer);
          if (this.outgoing.delete(layer)) {
            this.layers.splice(this.layers.indexOf(layer), 1);
            this.visibility.delete(layer);
            layer.hidden();
            const waiting = this.removal.get(layer);
            this.removal.delete(layer);
            waiting?.forEach((resolve) => resolve());
          }
        }
      } else if (this.incoming.has(layer) || layer === top) {
        if (v < 1) this.visibility.set(layer, Math.min(1, v + t));
        else this.incoming.delete(layer);
      }
    }
    for (const layer of [...this.layers]) layer.run(ticks);
  }

  /** Switch to the page coordinates used for text: y runs down from 0 to 0.75. */
  setOrthogonalProjection() {
    gl.matrixMode("projection");
    gl.pushMatrix();
    gl.loadIdentity();
    gl.multMatrix(mat.ortho(this.left, this.right, 0.75, 0, -100, 100));
    gl.matrixMode("modelview");
    gl.pushMatrix();
    gl.loadIdentity();
  }
  resetProjection() {
    gl.matrixMode("projection");
    gl.popMatrix();
    gl.matrixMode("modelview");
    gl.popMatrix();
  }
  /** Draw in page coordinates, restoring the projection afterwards whatever happens. */
  withOrtho(draw: () => void) {
    this.setOrthogonalProjection();
    try { draw(); } finally { this.resetProjection(); }
  }

  render() {
    for (const layer of this.layers) layer.render(this.visibility.get(layer) ?? 0, layer === this.layers[this.layers.length - 1]);
  }
}
