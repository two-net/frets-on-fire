// Every menu, dialog and editor screen, driven by the key presses in reference/record_ui.py.

import { describe, expect, it } from "vitest";
import { Editor, type EditorHost } from "../src/editor/editor.ts";
import type { Engine, KeyListener } from "../src/engine/types.ts";
import type { Layer } from "../src/engine/view.ts";
import { Player } from "../src/game/player.ts";
import { visualOrder } from "../src/gl/font.ts";
import type { SongStore } from "../src/song/library.ts";
import { difficulties } from "../src/song/song.ts";
import { Credits } from "../src/ui/credits.ts";
import { BpmEstimator, GetKey, GetText, ItemChooser, KeyTester, LoadingScreen, MessageScreen } from "../src/ui/dialogs.ts";
import { MainMenu } from "../src/ui/mainMenu.ts";
import { Menu, type Item } from "../src/ui/menu.ts";
import { GameResults } from "../src/ui/results.ts";
import { SongChooser } from "../src/ui/songChooser.ts";
import { clock, createEngine, draw, expectDrawing, fixture, keyCode, repoSongs, type FakeEngine, type Item as Drawn } from "./harness.ts";

const want = fixture("ui");
const DT = 12.5;
const steps = (layer: Layer, n: number) => { for (let i = 0; i < n; i++) { clock.now += DT; layer.run(DT); } };
const press = (l: KeyListener, ...keys: string[]) => { for (const k of keys) l.keyPressed(k, /^[a-z]$/.test(k) ? k : ""); };
const code = (k: string) => (/^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : k);
const type = (l: KeyListener, text: string) => { for (const ch of text) l.keyPressed(code(ch), ch); };

function shot(engine: FakeEngine, name: string, layers: Layer | Layer[], visibility = 1, adjust: (items: Drawn[]) => Drawn[] = (i) => i) {
  const items = draw(engine, () => { for (const l of [layers].flat()) l.render(visibility, true); }, name === "mainMenu-t0");
  expectDrawing(items, adjust(want[name].items), name);
}
const mainEngine = (settings = {}, stores?: SongStore[]) => createEngine({ player__difficulty: 1, ...settings }, stores);

describe("menus", () => {
  it("draws the main menu", () => {
    const engine = mainEngine();
    const m = new MainMenu(engine, [], [], true);
    shot(engine, "mainMenu-t0", [m, m.menu]);
    steps(m, 40); steps(m.menu, 40);
    shot(engine, "mainMenu-fade", [m, m.menu], 0.6);
    press(m.menu, "ArrowDown", "ArrowDown"); steps(m, 400); steps(m.menu, 33);
    shot(engine, "mainMenu-sel2", [m, m.menu]);
    press(m.menu, "ArrowUp", "ArrowUp", "ArrowUp");
    shot(engine, "mainMenu-wrap", [m, m.menu]);
  });

  it("scrolls, changes values and triggers choices", () => {
    const engine = mainEngine();
    const log: unknown[] = [];
    const items: Item[] = Array.from({ length: 9 }, (_x, i) => [`Choice ${i}`, () => void log.push(i)]);
    const m = new Menu(engine, [...items, [["Level", 1, ["Low", "Medium", "High"]], (v) => void log.push(v)]], { fadeScreen: true });
    shot(engine, "menu-long-top", m, 0.9);
    press(m, ...Array(7).fill("ArrowDown")); steps(m, 11);
    shot(engine, "menu-long-scrolled", m);
    press(m, "ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowLeft");
    shot(engine, "menu-values", m);
    press(m, "Enter", "ArrowUp", "F1");
    expect(log).toEqual(want["menu-log"].log);
  });
});

describe("right-to-left text", () => {
  it("turns Hebrew around but not what is written in other letters", () => {
    expect(visualOrder("Play Game >")).toBe("Play Game >");
    expect(visualOrder("שמי הוא יורגן")).toBe("ןגרוי אוה ימש");
    expect(visualOrder("נגן Frets on Fire, 12 פעמים!")).toBe("!םימעפ Frets on Fire, 12 ןגנ");
    expect(visualOrder("(אבג)")).toBe("(גבא)");
  });
});

describe("dialogs", () => {
  it("enters text", () => {
    const engine = mainEngine();
    const d = new GetText(engine, "Enter a name for the song that is long enough to wrap around", "abc");
    type(d, "x"); press(d, "Backspace"); type(d, "y"); steps(d, 5);
    shot(engine, "getText", d); shot(engine, "getText-fade", d, 0.5); steps(d, 40); shot(engine, "getText-nocursor", d);
  });
  it("asks for a key", () => shot2((e) => new GetKey(e, "Press a key for 'Pick' or Escape to cancel.", "F3"), ["getKey", 1]));
  it("shows the loading screen", () => shot2((e) => new LoadingScreen(e, "Loading..."), ["loading", 1], ["loading-fade", 0.7]));
  it("shows a message", () => shot2((e) => new MessageScreen(e, "Settings saved. Please restart the game to activate the new settings."), ["message", 1], ["message-fade", 0.8]));
  function shot2(make: (e: Engine) => Layer, ...shots: [string, number][]) {
    const engine = mainEngine();
    const layer = make(engine);
    for (const [name, v] of shots) shot(engine, name, layer, v);
  }
  it("tests keys", () => {
    const engine = mainEngine();
    const d = new KeyTester(engine);
    press(d, "F2", "F4", "Enter");
    shot(engine, "keyTester", d);
  });
  it("chooses an item", () => {
    const engine = mainEngine();
    const d = new ItemChooser(engine, [3, 2, 1, 0].map((i) => difficulties[i]), "Choose a difficulty:", difficulties[1]);
    steps(d, 100);
    shot(engine, "itemChooser", [d, d.menu]); shot(engine, "itemChooser-fade", [d, d.menu], 0.5);
  });
  it("measures the tempo", async () => {
    const engine = mainEngine();
    const d = new BpmEstimator(engine, await engine.songs.loadSong("synthetic"), "Tap the Space bar to the beat of the song.");
    d.shown();
    for (let i = 0; i < 15; i++) { steps(d, 37 + (i % 3)); press(d, "Space"); }
    shot(engine, "bpm", d);
    expect(d.bpm).toBeCloseTo(want.bpm.bpm, 3);
  });
});

/** The songs record_ui.py makes up. */
function madeUpSongs(): SongStore {
  const base = repoSongs(["synthetic"]);
  const songs: Record<string, string> = {
    alpha: "[song]\nname = Alpha Song With A Rather Long Name\nartist = Zed\n",
    beta: "[song]\nname = Beta\nartist = Yak and the Band\ncassettecolor = #f80\n",
    "pack/gamma": "[song]\nname = Gamma\nartist = Xi\ncassettecolor = #123456\n",
  };
  return {
    own: false,
    list: async () => [...Object.keys(songs), "synthetic"],
    read: async (id, file) => {
      if (file === "song.ini" && songs[id]) return new TextEncoder().encode(songs[id]);
      if (file === "label.png") return id === "alpha" ? new Uint8Array(1) : null;
      if (file === "library.ini") return null;
      return base.read("synthetic", file);
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("song chooser", () => {
  it("browses, filters and lists songs", async () => {
    const engine = mainEngine({}, [madeUpSongs()]);
    const d = new SongChooser(engine, "Choose a Song", { selected: "beta" });
    await d.load();
    expect(d.items.map((i) => [i.name, i.kind === "library" ? i.songCount : 0])).toEqual(want["chooser-items"].list);
    expect(d.selectedIndex).toBe(want["chooser-items"].selected);
    shot(engine, "chooser-t0", d);
    steps(d, 200); shot(engine, "chooser-settled", d); shot(engine, "chooser-fade", d, 0.7);
    press(d, "ArrowDown"); steps(d, 6); shot(engine, "chooser-moving", d);
    press(d, "ArrowUp", "ArrowUp"); await settle(); steps(d, 200); shot(engine, "chooser-label", d);
    press(d, "ArrowUp"); steps(d, 200); shot(engine, "chooser-library", d);
    type(d, "sy"); steps(d, 200); shot(engine, "chooser-filter", d);
    type(d, "q"); shot(engine, "chooser-notfound", d);
    press(d, "Backspace", "Backspace", "Backspace");
    press(d, "Tab"); steps(d, 30); shot(engine, "chooser-compact", d);
    press(d, "Home"); shot(engine, "chooser-compact-artist", d);
  });
  it("keeps the cursor in place when a song is deleted", async () => {
    const store = madeUpSongs(), deleted = new Set<string>();
    const engine = mainEngine({}, [{ ...store, own: store.own, list: async () => (await store.list()).filter((id) => !deleted.has(id)), read: (id, name) => store.read(id, name) } as SongStore]);
    const add = { kind: "action" as const, id: "+", name: "Add Songs", description: "", run: () => {} };
    const d = new SongChooser(engine, "Choose a Song", { actions: [add] });
    await d.load();
    const songs = d.items.filter((i) => i.kind === "song"), last = d.items.length - 1;
    for (let i = 0; i < last; i++) press(d, "ArrowDown");
    deleted.add(songs[0].id);
    await d.refresh();
    expect(d.items.length).toBe(last);
    expect(d.selected?.name).toBe("Add Songs");

    // If the song under the cursor goes, the next one takes its place
    press(d, "ArrowUp");
    const at = d.selectedIndex;
    deleted.add(d.selected!.id);
    await d.refresh();
    expect(d.selectedIndex).toBe(at);
  });
  it("shows high scores", async () => {
    const engine = mainEngine({}, [madeUpSongs()]);
    for (const [score, stars, name] of [[500, 3, "Ann"], [9000, 5, "Bob"], [700, 2, "Cy"]] as const) engine.scores.add("synthetic", difficulties[1], { score, stars, name });
    const d = new SongChooser(engine, "Choose a Song", { selected: "synthetic" });
    await d.load();
    steps(d, 200); shot(engine, "chooser-scores", d);
  });
});

describe("results", () => {
  it("shows the score, stars and high scores", async () => {
    const engine = mainEngine();
    const song = await engine.songs.loadSong("synthetic");
    for (const [score, stars, name] of [[500, 3, "Ann"], [9000, 5, "Bob"], [700, 2, "Cy"]] as const) engine.scores.add("synthetic", difficulties[1], { score, stars, name });
    const player = new Player(engine.config);
    Object.assign(player, { score: 12345, notesHit: 88, longestStreak: 42 });
    const d = new GameResults(engine, "synthetic", song.tracks[1].notes.length, player);
    expect({ stars: d.stars, accuracy: d.accuracy }).toEqual({ stars: want["results-stats"].stars, accuracy: want["results-stats"].accuracy });
    steps(d, 40); shot(engine, "results-500ms", d);
    steps(d, 60); shot(engine, "results-1250ms", d);
    steps(d, 300); shot(engine, "results-5000ms", d); shot(engine, "results-fade", d, 0.4);

    const done = d.proceed();
    const prompt = engine.view.topLayer as GetText;
    expect(prompt).toBeInstanceOf(GetText);
    expect(prompt.text).toBe(want["results-prompt"].text);
    prompt.text = "Dee";
    prompt.keyPressed("Enter", "");
    for (let i = 0; i < 100; i++) engine.view.run(DT);
    await done;
    expect(d.highscoreIndex).toBe(want["results-scores"].index);
    d.menu.selectItem(0);
    (d.menu as unknown as { time: number }).time = 0;
    shot(engine, "results-scores", [d, d.menu]);
  });
});

describe("credits", () => {
  it("scrolls", async () => {
    const engine = mainEngine();
    const d = new Credits(engine, "1.3.110", "", Promise.resolve(null));
    await settle();
    for (const n of [20, 400, 700, 900]) { steps(d, n); shot(engine, `credits-${n}`, d); }
    shot(engine, "credits-fade", d, 0.5);
  });
});

describe("editor", () => {
  const host: EditorHost = { save: async () => {}, exportZip: async () => {}, pickLabel: async () => null };
  it("moves, adds, stretches and deletes notes", async () => {
    const engine = mainEngine();
    const song = await engine.songs.loadSong("synthetic");
    const e = new Editor(engine, song, host);
    steps(e, 1); shot(engine, "editor-t0", e);
    want["editor-edited"].script.forEach(([key, down, n]: number[], i: number) => {
      if (down) e.keyPressed(keyCode(key)); else e.keyReleased(keyCode(key));
      steps(e, n);
      const got = [e.pos, e.snapPos, e.scrollPos, e.guitar.selectedString, +e.modified];
      got.forEach((v, k) => expect(Math.abs(v - want["editor-edited"].trace[i][k]), `step ${i}, value ${k}`).toBeLessThan(1e-3));
    });
    shot(engine, "editor-edited", e);
    const notes = song.track.notes.map(({ time, event }) => [time, event.number, event.length]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    expect(notes.length).toBe(want["editor-edited"].notes.length);
    notes.forEach((n, i) => n.forEach((v, k) => expect(Math.abs(v - want["editor-edited"].notes[i][k])).toBeLessThan(1e-3)));
    press(e, "PageDown");
    expect(song.difficulty.id).toBe(want["editor-pagedown"].difficulty);
    shot(engine, "editor-pagedown", e);
  });
});
