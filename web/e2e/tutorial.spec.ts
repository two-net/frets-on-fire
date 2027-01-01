import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { choose, message, onTop, score, startGame, watchErrors } from "./game.ts";

declare const fof: any;
const original = JSON.parse(readFileSync(new URL("../tests/fixtures/play-tutorial-auto.json", import.meta.url), "utf8"));

// The whole song has to be played, which takes two and a half minutes
test("Jurgen plays the tutorial exactly as he does in the original", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await startGame(page);
  await choose(page, "Tutorial");
  await onTop(page, "Scene");
  await page.keyboard.type("uptomytempo");
  expect(await message(page)).toBe("Jurgen will show you how it is done.");
  await page.keyboard.press("Enter");

  await onTop(page, "Results", 200_000);
  const { notesHit, score: points, longestStreak } = await score(page);
  const { stars, accuracy } = await page.evaluate(() => fof.engine.view.topLayer);
  // Points for holding notes depend on when exactly a frame is drawn, so the total may differ by a few
  expect({ notesHit, longestStreak, stars, accuracy }).toEqual({ notesHit: original.final.notesHit, longestStreak: original.final.longestStreak, stars: 5, accuracy: 100 });
  expect(Math.abs(points - original.final.score)).toBeLessThan(150);
  await page.keyboard.press("Enter");
  expect(await message(page)).toBe("No highscores for cheaters!");
  expect(errors).toEqual([]);
});
