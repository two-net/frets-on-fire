// Helpers for playing the game from a test.

import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { zipSync } from "fflate";
import { difficulties, writeChart } from "../src/song/song.ts";
import { Note, Track } from "../src/song/track.ts";

const data = (name: string) => new Uint8Array(readFileSync(new URL(`../../data/${name}`, import.meta.url)));
/** Five and a half seconds of sound that may be passed on. */
export const shortSound = () => data("jurgen1.ogg");

/** Notes of the test song: time in milliseconds and frets. */
export const testNotes: [number, number[]][] = [[1000, [0]], [1500, [1]], [2000, [2]], [2500, [3]], [3000, [4]], [3500, [0, 2]], [4000, [1]], [4500, [0]]];

export function testSongZip(name = "Test Song", folder = name): Buffer {
  const track = new Track();
  for (const [time, frets] of testNotes) for (const f of frets) track.addEvent(time, new Note(f, 120));
  const tracks = difficulties.map((d) => (d.text === "Medium" ? track : new Track()));
  return Buffer.from(zipSync({
    [`${folder}/song.ini`]: new TextEncoder().encode(`[song]\nname = ${name}\nartist = Testers\ncassettecolor = #3366ff\n`),
    [`${folder}/notes.mid`]: writeChart({ tracks, bpm: 120 }),
    [`${folder}/guitar.ogg`]: shortSound(),
    [`${folder}/song.ogg`]: shortSound(),
  }));
}

/** Runs in the page. `fof` is set by main.ts. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const fof: any;

/** Collects errors so that a test can insist that there were none. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}

export async function startGame(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => "fof" in globalThis, null, { timeout: 20_000 });
  await page.keyboard.press("Space");
  await onTop(page, "Menu");
}

/** The texts of the menu on top, without the values of settings. */
export const menuItems = (page: Page): Promise<string[]> => page.evaluate(() => (fof.engine.view.topLayer?.choices ?? []).map((c: { text: string }) => c.text));

/** Waits until a screen of this kind is on top and has faded in. */
export async function onTop(page: Page, what: string, timeout = 10_000) {
  // Names are shortened in the finished build, so screens are told apart by what they can do
  await page.waitForFunction((kind) => {
    const { view } = fof.engine, top = view.topLayer;
    if (!top || (view.visibility.get(top) ?? 0) < 1) return false;
    const is: Record<string, boolean> = {
      Menu: "choices" in top, Chooser: "togglePreview" in top, Scene: "stage" in top, Results: "highscoreIndex" in top, Text: "prompt" in top && "text" in top && "accepted" in top,
      Message: "finish" in top && "text" in top, Editor: "snapPos" in top, Credits: "elements" in top,
    };
    return is[kind];
  }, what, { timeout, polling: 30 });
}

/** Picks an entry of the menu on top by its text. */
export async function choose(page: Page, text: string) {
  await onTop(page, "Menu");
  const items = await menuItems(page);
  const index = items.indexOf(text);
  expect(index, `"${text}" among ${items.join(", ")}`).toBeGreaterThanOrEqual(0);
  for (let n = 0; n < 40; n++) {
    const at = await page.evaluate(() => fof.engine.view.topLayer.currentIndex);
    if (at === index) break;
    await page.keyboard.press(at < index ? "ArrowDown" : "ArrowUp");
  }
  await page.keyboard.press("Enter");
}

export const message = async (page: Page): Promise<string> => { await onTop(page, "Message"); return page.evaluate(() => fof.engine.view.topLayer.text); };

/** In the chooser, moves to an entry by name. */
export async function goTo(page: Page, name: string) {
  await onTop(page, "Chooser");
  for (let n = 0; n < 30; n++) {
    if ((await page.evaluate(() => fof.engine.view.topLayer.selected?.name)) === name) return;
    await page.keyboard.press("ArrowDown");
  }
  throw new Error(`${name} is not in the list`);
}

/** Opens a song through the chooser's "Add Songs" entry. */
export async function addSong(page: Page, file: { name: string; buffer: Buffer }) {
  await goTo(page, "Add Songs");
  await page.keyboard.press("Enter");
  const picker = page.waitForEvent("filechooser", { timeout: 8000 });
  await choose(page, "Add Zip Files");
  await (await picker).setFiles({ ...file, mimeType: "application/zip" });
}

export const score = (page: Page) => page.evaluate(() => { const { score, notesHit, longestStreak, cheating } = fof.game.player; return { score, notesHit, longestStreak, cheating }; });
