import { expect, test, type Page } from "@playwright/test";
import { addSong, choose, goTo, message, onTop, score, startGame, testNotes, testSongZip, watchErrors } from "./game.ts";

declare const fof: any;

/** Plays the test song by pressing real keys at the right moments. */
async function play(page: Page) {
  const keys = ["1", "2", "3", "4", "5"];
  for (const [time, frets] of testNotes) {
    await page.waitForFunction((t) => fof.game.scene?.getSongPosition() >= t, time - 15, { polling: "raf", timeout: 15_000 });
    for (const f of frets) await page.keyboard.down(keys[f]);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.waitForTimeout(60);
    for (const f of frets) await page.keyboard.up(keys[f]);
  }
}

test("add a song, play it, and find it and the score again after a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await startGame(page);
  await choose(page, "Play Game");
  await addSong(page, { name: "test.zip", buffer: testSongZip() });
  expect(await message(page)).toBe("Added 'Test Song'.");
  await page.keyboard.press("Enter");
  await goTo(page, "Test Song");
  await page.keyboard.press("Enter");
  await choose(page, "Medium");
  await onTop(page, "Scene");
  await play(page);
  const result = await score(page);
  expect(result.notesHit).toBe(9);
  expect(result.longestStreak).toBe(8);

  await onTop(page, "Results", 20_000);
  expect(await page.evaluate(() => { const r = fof.engine.view.topLayer; return [r.stars, r.accuracy]; })).toEqual([5, 100]);
  await page.keyboard.press("Enter");
  await onTop(page, "Text");
  await page.keyboard.type("Ann 12");
  await page.keyboard.press("Enter");
  await choose(page, "Change Song");
  await onTop(page, "Chooser");

  await startGame(page);
  await choose(page, "Play Game");
  await goTo(page, "Test Song");
  const scores = await page.evaluate(() => { const { selected } = fof.engine.view.topLayer; return fof.engine.scores.get(selected.id, selected.difficulties[0]); });
  expect(scores).toEqual([{ score: result.score, stars: 5, name: "Ann 12" }]);

  // Deleting it takes the song and its scores away
  await page.keyboard.press("Delete");
  await choose(page, "Yes");
  await onTop(page, "Chooser");
  await expect.poll(() => page.evaluate(() => fof.engine.view.topLayer.items.map((i: { name: string }) => i.name))).toEqual(["Tutorial", "Add Songs"]);
  expect(errors).toEqual([]);
});

test("pausing holds the song, and restarting starts over", async ({ page }) => {
  await startGame(page);
  await choose(page, "Play Game");
  await addSong(page, { name: "test.zip", buffer: testSongZip() });
  await message(page);
  await page.keyboard.press("Enter");
  await onTop(page, "Chooser");
  await page.keyboard.press("Enter");
  await choose(page, "Medium");
  await onTop(page, "Scene");

  // Pausing during the count-in holds that too
  await page.keyboard.press("Escape");
  await onTop(page, "Menu");
  const count = await page.evaluate(() => fof.game.scene.countdown);
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => fof.game.scene.countdown)).toBe(count);
  await choose(page, "Return to Song");

  await page.waitForFunction(() => fof.game.scene.getSongPosition() > 1200, null, { polling: "raf" });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await onTop(page, "Menu");
  const at = await page.evaluate(() => fof.game.scene.getSongPosition());
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => fof.game.scene.getSongPosition())).toBe(at);
  await page.keyboard.press("Escape");
  await page.waitForFunction((t) => { const p = fof.game.scene.getSongPosition(); return p > t && p < t + 500; }, at, { polling: "raf", timeout: 5000 });

  await page.keyboard.press("Escape");
  await choose(page, "Restart Song");
  await onTop(page, "Scene");
  expect(await page.evaluate(() => fof.game.scene.countdown)).toBeGreaterThan(5);
  await page.keyboard.press("Escape");
  await choose(page, "Quit to Main Menu");
  await page.waitForFunction(() => fof.game.scene === null);
  await choose(page, "Credits");
  await onTop(page, "Credits");
});

test("bad files are reported and do no harm", async ({ page }) => {
  await startGame(page);
  await choose(page, "Play Game");
  await addSong(page, { name: "nothing.zip", buffer: Buffer.from("this is not a zip file") });
  expect(await message(page)).toBe("nothing: This zip file is damaged or incomplete.");
  await page.keyboard.press("Enter");
  await onTop(page, "Chooser");
});
