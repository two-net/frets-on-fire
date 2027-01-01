// Translations (original: src/Language.py). The catalogue is loaded once at startup.

let catalogue: Record<string, string> = {};
export let language = "";

export function setCatalogue(name: string, entries: Record<string, string>) { language = name; catalogue = entries; }

export function _(text: string): string { return catalogue[text] || text; }

/** Fills the %d, %s and %% placeholders used in the translated texts. */
export function format(text: string, ...args: (string | number)[]): string {
  let i = 0;
  return text.replace(/%(?:\.(\d+))?([dsf%])/g, (_m, digits, kind) => {
    if (kind === "%") return "%";
    const v = args[i++];
    if (kind === "d") return String(Math.trunc(Number(v)));
    if (kind === "f") return Number(v).toFixed(digits === undefined ? 6 : Number(digits));
    return String(v);
  });
}

export const isRightToLeft = () => _("__lefttoright__") === "__righttoleft__";
