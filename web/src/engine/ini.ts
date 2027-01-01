// Reads and writes the .ini dialect of Python's ConfigParser, which song.ini files are written in.

export type IniSection = Map<string, string>;

export class Ini {
  sections = new Map<string, IniSection>();

  static parse(text: string): Ini {
    const ini = new Ini();
    let section: IniSection | undefined;
    let lastKey: string | undefined;
    for (const raw of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
      if (!raw.trim() || /^[#;]/.test(raw)) continue;
      const header = /^\s*\[([^\]]+)\]/.exec(raw);
      if (header) {
        // Section names are matched case-insensitively, since many song packs use [Song]
        section = ini.section(header[1].trim());
        lastKey = undefined;
      } else if (section) {
        const pair = /^\s*([^=:]+?)\s*[=:]\s*(.*)$/.exec(raw);
        if (/^\s/.test(raw) && lastKey && !pair) {
          section.set(lastKey, `${section.get(lastKey)}\n${raw.trim()}`);
        } else if (pair) {
          lastKey = pair[1].toLowerCase();
          section.set(lastKey, pair[2].replace(/\s+;.*$/, "").trim());
        }
      }
    }
    return ini;
  }

  section(name: string): IniSection {
    const key = name.toLowerCase();
    let s = this.sections.get(key);
    if (!s) this.sections.set(key, (s = new Map()));
    return s;
  }
  has(name: string) { return this.sections.has(name.toLowerCase()); }
  get(section: string, key: string): string | undefined { return this.sections.get(section.toLowerCase())?.get(key.toLowerCase()); }
  set(section: string, key: string, value: string) { this.section(section).set(key.toLowerCase(), value.replace(/[\r\n]+/g, " ")); }

  toString(): string {
    return [...this.sections].map(([name, s]) => `[${name}]\n${[...s].map(([k, v]) => `${k} = ${v}\n`).join("")}`).join("\n");
  }
}

/** Song files come in UTF-8 or a legacy Western encoding, with nothing to say which. */
export function decodeText(data: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { return new TextDecoder("windows-1252").decode(data); }
}
