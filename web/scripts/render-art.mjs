// Renders the original SVG artwork at up to 4x the size of the PNGs the game shipped with.
// Writes assets/art/*.webp and assets/art.json. Run with --report <dir> for side-by-side pictures.
//
// The PNGs were exported by Inkscape, cropped to the drawing. That crop is not recorded anywhere, so
// each SVG is lined up with its PNG by search. Where the two still differ noticeably (the PNG was
// exported from another version of the drawing, or Inkscape draws something differently) the PNG is kept.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const data = new URL("../../data/", import.meta.url);
const out = new URL("../assets/art/", import.meta.url);
const report = process.argv.includes("--report") ? process.argv[process.argv.indexOf("--report") + 1] : null;
const MAX_SCALE = 4, MAX_SIDE = 4096, MAX_PIXELS = 6e6, KEEP_PNG_ABOVE = 0.3;

// Not used by the game: leftovers, and pictures the original loads nowhere
const unused = new Set(["koopa", "koopa2", "light", "star", "icon"]);
const folders = { "": "", "mods/Chilly/": "mods/Chilly/", "mods/LightGraphics/": "mods/LightGraphics/", "songs/tutorial/": "songs/tutorial/" };

const jobs = new Map(), names = {};
for (const folder of Object.keys(folders)) {
  for (const file of readdirSync(new URL(folder, data)).sort()) {
    const base = file.replace(/\.png$/, "");
    if (base === file || unused.has(base)) continue;
    const png = readFileSync(new URL(folder + file, data));
    const svgUrl = new URL(`${folder}${base}.svg`, data);
    const svg = existsSync(svgUrl) ? readFileSync(svgUrl, "utf8") : null;
    // Many of the mods' pictures are copies of the standard ones
    const hash = createHash("sha1").update(png).update(svg ?? "").digest("hex");
    if (!jobs.has(hash)) jobs.set(hash, { name: (folder + base).replaceAll("/", "-"), png: png.toString("base64"), svg, width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
    names[folder + base] = jobs.get(hash);
  }
}

/** Runs in the browser. */
async function render({ png, svg, width: W, height: H, maxScale, keepAbove, wantReport }) {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext("2d", { willReadFrequently: true })]; };
  const base64 = async (c, type, quality) => {
    const bytes = new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const shipped = await load(`data:image/png;base64,${png}`);
  const [pc, px] = canvas(W, H);
  px.drawImage(shipped, 0, 0);
  const want = px.getImageData(0, 0, W, H).data;

  const original = async (difference, origin) => ({ kept: true, difference, origin, scale: 1, data: await base64(pc, "image/webp", 1) });
  if (!svg) return original(null);

  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  const rasterize = async (x, y, w, h, scale) => {
    root.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
    root.setAttribute("width", w * scale);
    root.setAttribute("height", h * scale);
    root.setAttribute("preserveAspectRatio", "none");
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" }));
    const image = await load(url);
    const [c, ctx] = canvas(Math.round(w * scale), Math.round(h * scale));
    ctx.drawImage(image, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    return [c, ctx];
  };

  // Where the drawing is: outlines included, which getBBox leaves out
  const live = document.body.appendChild(document.importNode(root, true));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const inverse = live.getScreenCTM().inverse();
  for (const el of live.querySelectorAll("path, rect, circle, ellipse, polygon, polyline, line, use")) {
    if (el.closest("defs, clipPath, mask, pattern, marker") || getComputedStyle(el).display === "none") continue;
    const b = el.getBBox(), m = inverse.multiply(el.getScreenCTM()), style = getComputedStyle(el);
    const grow = style.stroke === "none" ? 0 : (parseFloat(style.strokeWidth) * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))) / 2;
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
      const p = new DOMPoint(x, y).matrixTransform(m);
      x0 = Math.min(x0, p.x - grow); x1 = Math.max(x1, p.x + grow);
      y0 = Math.min(y0, p.y - grow); y1 = Math.max(y1, p.y + grow);
    }
  }
  live.remove();

  // How much detail the PNG has: the average distance from its own average colour. Differences are
  // measured against this, or a dark picture like the neck would pass however wrong it was.
  const mean = [0, 0, 0, 0];
  let visible = 0, contrast = 0;
  const eachVisible = (f) => { for (let i = 0; i < want.length; i += 4) if (want[i + 3]) f([want[i] * want[i + 3], want[i + 1] * want[i + 3], want[i + 2] * want[i + 3], want[i + 3] * 255]); };
  eachVisible((c) => { visible++; c.forEach((v, k) => (mean[k] += v)); });
  mean.forEach((v, k) => (mean[k] = v / visible));
  eachVisible((c) => c.forEach((v, k) => (contrast += Math.abs(v - mean[k]))));
  contrast /= visible * 4 * 65025;

  // Mean difference of the blended-in colours relative to that. Only counts where there is something to see.
  const compare = (got, gw, ox, oy, step) => {
    let sum = 0, n = 0;
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4, j = ((y + oy) * gw + x + ox) * 4;
      const a = want[i + 3], b = got[j + 3] ?? 0;
      if (!a && !b) continue;
      n++;
      sum += Math.abs(a - b) * 255;
      for (let k = 0; k < 3; k++) sum += Math.abs(want[i + k] * a - (got[j + k] ?? 0) * b);
    }
    return n ? sum / n / 4 / 65025 / contrast : 1;
  };

  // Line it up: whole pixels first, over every plausible crop, then fractions of a pixel
  const mx = 6 + Math.ceil(Math.abs(x1 - x0 - W)), my = 6 + Math.ceil(Math.abs(y1 - y0 - H));
  const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 20000)));
  const sx = Math.round(x0) - mx, sy = Math.round(y0) - my;
  const [cc, cx] = await rasterize(sx, sy, W + 2 * mx, H + 2 * my, 1);
  const coarse = cx.getImageData(0, 0, cc.width, cc.height).data;
  let best = { d: Infinity, x: 0, y: 0 };
  const scan = (fromX, toX, fromY, toY, stride, sampling) => {
    best.d = Infinity;
    for (let oy = Math.max(0, fromY); oy <= Math.min(2 * my, toY); oy += stride) for (let ox = Math.max(0, fromX); ox <= Math.min(2 * mx, toX); ox += stride) {
      const d = compare(coarse, cc.width, ox, oy, sampling);
      if (d < best.d) best = { d, x: sx + ox, y: sy + oy };
    }
  };
  scan(0, 2 * mx, 0, 2 * my, 3, step * 3);
  scan(best.x - sx - 4, best.x - sx + 4, best.y - sy - 4, best.y - sy + 4, 1, step);
  for (const delta of [0.5, 0.25, 0.125]) {
    const at = { ...best };
    for (const dy of [-delta, 0, delta]) for (const dx of [-delta, 0, delta]) {
      const [, c] = await rasterize(at.x + dx, at.y + dy, W, H, 1);
      const d = compare(c.getImageData(0, 0, W, H).data, W, 0, 0, step);
      if (d < best.d) best = { d, x: at.x + dx, y: at.y + dy };
    }
  }
  const [fc, fx] = await rasterize(best.x, best.y, W, H, 1);
  const difference = compare(fx.getImageData(0, 0, W, H).data, W, 0, 0, 1);
  const [big] = await rasterize(best.x, best.y, W, H, maxScale);
  const result = difference > keepAbove ? await original(difference, best) : { kept: false, difference, origin: best, scale: maxScale, data: await base64(big, "image/webp", 0.95) };
  if (wantReport) {
    const [rc, rx] = canvas(W * 2 + 30, H + 20);
    rx.fillStyle = "#567"; rx.fillRect(0, 0, rc.width, rc.height);
    rx.drawImage(pc, 10, 10); rx.drawImage(fc, W + 20, 10);
    result.report = await base64(rc, "image/png");
  }
  return result;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
if (report) mkdirSync(report, { recursive: true });
const browser = await chromium.launch();
const queue = [...jobs.values()].sort((a, b) => b.width * b.height - a.width * a.height);
await Promise.all(Array.from({ length: Math.min(6, availableParallelism()) }, async () => {
  const page = await browser.newPage();
  for (let job; (job = queue.shift()); ) {
    const maxScale = Math.min(MAX_SCALE, MAX_SIDE / Math.max(job.width, job.height), Math.sqrt(MAX_PIXELS / (job.width * job.height)));
    job.result = await page.evaluate(render, { ...job, maxScale, keepAbove: KEEP_PNG_ABOVE, wantReport: !!report });
    const bytes = Buffer.from(job.result.data, "base64");
    job.size = bytes.length;
    writeFileSync(new URL(`${job.name}.webp`, out), bytes);
    if (job.result.report) writeFileSync(`${report}/${job.name}.png`, Buffer.from(job.result.report, "base64"));
  }
}));
await browser.close();

const index = Object.fromEntries(Object.entries(names).map(([name, job]) => [name, { file: `${job.name}.webp`, width: job.width, height: job.height }]));
writeFileSync(new URL("../assets/art.json", import.meta.url), JSON.stringify(index, null, 1) + "\n");
const done = [...jobs.values()].sort((a, b) => (b.result.difference ?? 0) - (a.result.difference ?? 0));
for (const j of done) console.log(`${j.result.kept ? "PNG" : "svg"} ${((j.result.difference ?? 0) * 100).toFixed(2).padStart(6)}%  ${j.result.scale.toFixed(2)}x ${String(Math.round(j.size / 1024)).padStart(5)} KB  ${j.name} (${j.width}x${j.height})`);
console.log(`${done.length} pictures, ${Math.round(done.reduce((s, j) => s + j.size, 0) / 1024)} KB, in ${fileURLToPath(out)}`);
