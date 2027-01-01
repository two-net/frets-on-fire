import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { addSong, choose, goTo, message, onTop, shortSound, startGame, watchErrors } from "./game.ts";

declare const fof: any;

const notes = (page: Page): Promise<[number, number, number][]> => page.evaluate(() => {
  const { song } = fof.engine.view.layers.find((l: object) => "snapPos" in l);
  return song.track.notes.map((n: any) => [Math.round(n.time), n.event.number, Math.round(n.event.length)]).sort((a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1]);
});
async function pickSound(page: Page) {
  await message(page);
  const picker = page.waitForEvent("filechooser", { timeout: 8000 });
  await page.keyboard.press("Enter");
  await (await picker).setFiles({ name: "sound.ogg", mimeType: "audio/ogg", buffer: Buffer.from(shortSound()) });
}

test("make a song, edit it, export it and add it again", async ({ page }) => {
  const errors = watchErrors(page);
  await startGame(page);
  await choose(page, "Song Editor");
  await choose(page, "Import New Song");
  await onTop(page, "Text");
  await page.keyboard.type("My Tune");
  await page.keyboard.press("Enter");
  await pickSound(page);
  await onTop(page, "Message");
  await pickSound(page);
  await onTop(page, "Editor");
  expect(await notes(page)).toEqual([]);

  // A note on the first string, a long one further on, and a chord made by holding frets
  await page.keyboard.press("Enter");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight", { delay: 40 });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.down("Enter");
  await page.waitForTimeout(80);
  await page.keyboard.press("ArrowRight", { delay: 40 });
  await page.waitForTimeout(80);
  await page.keyboard.press("ArrowRight", { delay: 40 });
  await page.waitForTimeout(80);
  await page.keyboard.up("Enter");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight", { delay: 40 });
  for (const k of ["F3", "5"]) await page.keyboard.down(k);
  await page.keyboard.press("Enter");
  for (const k of ["F3", "5"]) await page.keyboard.up(k);
  await page.waitForTimeout(100);
  const made = await notes(page);
  expect(made.map((n) => n[1])).toEqual([0, 1, 2, 4]);
  expect(made[1][2]).toBeGreaterThan(made[0][2] * 1.5);
  expect(made[2][0]).toBe(made[3][0]);

  await page.keyboard.press("Escape");
  await choose(page, "Set Artist Name");
  await onTop(page, "Text");
  await page.keyboard.type("Zoë");
  await page.keyboard.press("Enter");
  await choose(page, "Save Song");
  expect(await message(page)).toBe("'My Tune' saved.");
  await page.keyboard.press("Enter");

  const download = page.waitForEvent("download");
  await choose(page, "Export as zip");
  const file = await (await download).path();
  const zip = readFileSync(file);
  expect(Object.keys(unzipSync(new Uint8Array(zip))).sort()).toEqual(["My Tune/guitar.ogg", "My Tune/notes.mid", "My Tune/song.ini", "My Tune/song.ogg"]);
  await choose(page, "Quit to Main Menu");

  // Delete it, then bring it back from the zip
  await choose(page, "Play Game");
  await goTo(page, "Add Songs");
  await page.keyboard.press("Enter");
  await choose(page, "Delete a Song");
  await choose(page, "My Tune");
  await choose(page, "Yes");
  await addSong(page, { name: "My Tune.zip", buffer: zip });
  expect(await message(page)).toBe("Added 'My Tune'.");
  await page.keyboard.press("Enter");
  await onTop(page, "Chooser");
  expect(await page.evaluate(() => fof.engine.view.topLayer.selected.artist)).toBe("Zoë");
  await page.keyboard.press("Escape");

  await choose(page, "Song Editor");
  await choose(page, "Edit Existing Song");
  await goTo(page, "My Tune");
  await page.keyboard.press("Enter");
  await onTop(page, "Editor");
  const again = await notes(page);
  expect(again.length).toBe(made.length);
  again.forEach((n, i) => { expect(n[1]).toBe(made[i][1]); expect(Math.abs(n[0] - made[i][0])).toBeLessThanOrEqual(2); expect(Math.abs(n[2] - made[i][2])).toBeLessThanOrEqual(2); });
  expect(errors).toEqual([]);
});
