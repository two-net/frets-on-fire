// Converts the .po files to assets/translations/<language>.json, each reading its own declared charset.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const data = new URL("../../data/translations/", import.meta.url);
const out = new URL("../assets/translations/", import.meta.url);
mkdirSync(out, { recursive: true });

// Codes and names from data/translations/update.py. "cs" and "cz" are both Czech: read both, "cs" last.
const source = readFileSync(new URL("update.py", data), "utf8");
const languages = new Map();
for (const [, id, name] of source.matchAll(/"(\w+)":\s*"(\w+)"/g)) languages.set(name, [...(languages.get(name) ?? []), id].sort().reverse());

function unquote(line) {
  const m = /"((?:[^"\\]|\\.)*)"/.exec(line);
  return m ? m[1].replace(/\\(.)/g, (_, c) => ({ n: "\n", t: "\t" })[c] ?? c) : "";
}

function parsePo(bytes) {
  const charset = /charset=([\w-]+)/i.exec(bytes.toString("latin1"))?.[1] ?? "utf-8";
  const text = new TextDecoder(/^charset$/i.test(charset) ? "utf-8" : charset).decode(bytes);
  const entries = {};
  let id = null, str = null, target = null, fuzzy = false, entryFuzzy = false;
  const flush = () => { if (id && str && !entryFuzzy) entries[id] = str; id = str = target = null; };
  for (const line of text.split(/\r?\n/)) {
    if (/^#~/.test(line)) continue;
    if (/^#,.*fuzzy/.test(line)) fuzzy = true;
    else if (/^msgid\s/.test(line)) { flush(); id = unquote(line); target = "id"; entryFuzzy = fuzzy; fuzzy = false; }
    else if (/^msgstr\s/.test(line)) { str = unquote(line); target = "str"; }
    else if (/^\s*"/.test(line)) { if (target === "id") id += unquote(line); else if (target === "str") str += unquote(line); }
  }
  flush();
  return entries;
}

for (const [name, ids] of [...languages].sort()) {
  const entries = {};
  for (const id of ids) for (const file of ["fretsonfire", "tutorial"]) {
    try { Object.assign(entries, parsePo(readFileSync(new URL(`${file}_${id}.po`, data)))); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  writeFileSync(new URL(`${name}.json`, out), JSON.stringify(entries) + "\n");
  console.log(name.padEnd(22), Object.keys(entries).length, "texts,", entries["Play Game"] ?? "-", "/", entries["Settings >"] ?? entries["Settings"] ?? "-");
}
