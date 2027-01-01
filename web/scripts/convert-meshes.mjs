// Converts the .dae models to flat triangle lists: assets/meshes.json
import { readFileSync, writeFileSync } from "node:fs";
import { XMLParser } from "fast-xml-parser";

const data = new URL("../../data/", import.meta.url);
const models = ["note", "key", "cassette", "label", "library", "library_label"];

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", preserveOrder: true });
const tagOf = (n) => Object.keys(n).find((k) => k !== ":@");
const wrap = (n) => ({
  tag: tagOf(n), attr: n[":@"] ?? {},
  children: (Array.isArray(n[tagOf(n)]) ? n[tagOf(n)] : []).filter((c) => tagOf(c) !== "#text").map(wrap),
  text: (Array.isArray(n[tagOf(n)]) ? n[tagOf(n)] : []).map((c) => c["#text"] ?? "").join(" "),
});
const all = (n, tag) => [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => all(c, tag))];
const kid = (n, tag) => n.children.find((c) => c.tag === tag);
const numbers = (s) => String(s).trim().split(/\s+/).map(Number);

const mul = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0));
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function transformOf(node) {
  let m = ident();
  for (const c of node.children) {
    const v = numbers(c.text);
    const t = ident();
    if (c.tag === "translate") [t[12], t[13], t[14]] = v;
    else if (c.tag === "scale") [t[0], t[5], t[10]] = v;
    else if (c.tag === "rotate") {
      const n = Math.hypot(v[0], v[1], v[2]), [x, y, z] = v.map((q) => q / n), a = (v[3] * Math.PI) / 180;
      const k = Math.cos(a), s = Math.sin(a), u = 1 - k;
      t.splice(0, 12, x * x * u + k, y * x * u + z * s, x * z * u - y * s, 0, x * y * u - z * s, y * y * u + k, y * z * u + x * s, 0,
        x * z * u + y * s, y * z * u - x * s, z * z * u + k, 0);
    } else continue;
    m = mul(m, t);
  }
  return m;
}
/** Inverse transpose of the upper 3x3. Left unnormalised, as GL does. */
function normalTransform(m) {
  const a = (r, c) => m[(c % 3) * 4 + (r % 3)];
  const cof = (r, c) => a(r + 1, c + 1) * a(r + 2, c + 2) - a(r + 1, c + 2) * a(r + 2, c + 1);
  const det = a(0, 0) * cof(0, 0) + a(0, 1) * cof(0, 1) + a(0, 2) * cof(0, 2);
  return (v) => [0, 1, 2].map((r) => (cof(r, 0) * v[0] + cof(r, 1) * v[1] + cof(r, 2) * v[2]) / det);
}

function geometry(geom) {
  const sources = new Map(all(geom, "source").map((s) => [s.attr.id, numbers(kid(s, "float_array").text)]));
  const perVertex = kid(kid(geom, "mesh"), "vertices").children;
  const source = (input) => sources.get(input.attr.source.slice(1));
  const positions = source(perVertex.find((i) => i.attr.semantic === "POSITION"));
  const out = [];
  for (const prim of kid(geom, "mesh").children.filter((c) => c.tag === "polygons" || c.tag === "triangles")) {
    const inputs = prim.children.filter((c) => c.tag === "input");
    const stride = Math.max(...inputs.map((i) => Number(i.attr.offset))) + 1;
    const find = (s) => inputs.find((i) => i.attr.semantic === s);
    const at = (input) => Number(input.attr.offset);
    const normal = find("NORMAL"), uv = find("TEXCOORD"), vertex = at(find("VERTEX"));
    const normals = normal ? source(normal) : source(perVertex.find((i) => i.attr.semantic === "NORMAL"));
    const uvs = uv && source(uv);
    const corner = (ix) => {
      const p = ix[vertex], n = normal ? ix[at(normal)] : p, t = uv ? ix[at(uv)] : 0;
      return [positions.slice(p * 3, p * 3 + 3), normals.slice(n * 3, n * 3 + 3), uvs ? uvs.slice(t * 2, t * 2 + 2) : [0, 0]];
    };
    for (const p of prim.children.filter((c) => c.tag === "p")) {
      const ix = numbers(p.text);
      const corners = Array.from({ length: ix.length / stride }, (_, i) => corner(ix.slice(i * stride, (i + 1) * stride)));
      if (prim.tag === "triangles") out.push(...corners);
      else for (let i = 1; i < corners.length - 1; i++) out.push(corners[0], corners[i], corners[i + 1]);
    }
  }
  return out;
}

export function convert(xml) {
  const root = wrap({ root: parser.parse(xml) });
  const byId = (tag) => new Map(all(root, tag).filter((n) => n.attr.id).map((n) => [n.attr.id, n]));
  const geometries = byId("geometry"), lights = byId("light");
  const sceneNodes = all(root, "visual_scene").flatMap((s) => s.children.filter((c) => c.tag === "node"));
  let light = null;
  for (const node of sceneNodes) {
    const instance = kid(node, "instance_light");
    const source = instance && lights.get(instance.attr.url.slice(1));
    // The original points every lamp at the same GL light, so the last one wins
    if (source) light = { direction: numbers(kid(node, "translate").text), color: numbers(all(source, "color")[0].text).slice(0, 3) };
  }
  const nodes = [];
  for (const node of sceneNodes) {
    const geom = kid(node, "instance_geometry") && geometries.get(kid(node, "instance_geometry").attr.url.slice(1));
    if (!geom) continue;
    const m = transformOf(node), turn = normalTransform(m);
    const vertices = geometry(geom).flatMap(([p, n, t]) => [
      ...[0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]), ...turn(n), ...t]);
    nodes.push({ name: node.attr.name, vertices: vertices.map((v) => Number(v.toPrecision(7))) });
  }
  return { light, nodes };
}

const out = Object.fromEntries(models.map((name) => [name, convert(readFileSync(new URL(`${name}.dae`, data), "latin1"))]));
writeFileSync(new URL("../assets/meshes.json", import.meta.url), JSON.stringify(out) + "\n");
for (const [name, m] of Object.entries(out)) console.log(name, m.light ? "lit" : "unlit", m.nodes.map((n) => `${n.name}: ${n.vertices.length / 24} triangles`).join(", "));
