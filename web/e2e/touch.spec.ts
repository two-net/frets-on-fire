import { expect, test, type Page } from "@playwright/test";
import { message, onTop, score, testNotes, testSongZip, watchErrors } from "./game.ts";

declare const fof: any;

test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true });
test.skip(({ browserName }) => browserName !== "chromium", "Only Chromium can be sent touches with several fingers");

/** The middle of a menu entry or pad, in window coordinates, from its place on the 1 x 0.75 page. */
const toWindow = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { left, right } = fof.engine.view;
  return { x: ((x - left) / (right - left)) * innerWidth, y: (y / 0.75) * innerHeight };
}, [x, y]);
async function tapItem(page: Page, text: string) {
  await onTop(page, "Menu");
  const at = await page.evaluate((text) => {
    const m = fof.engine.view.topLayer, i = m.choices.findIndex((c: any) => c.text === text);
    return { i: i - m.viewOffset, pos: m.pos, h: fof.engine.data.font.getStringSize("_")[1] };
  }, text);
  expect(at.i, text).toBeGreaterThanOrEqual(0);
  const p = await toWindow(page, at.pos[0] + 0.05, at.pos[1] + at.h * (at.i + 0.5));
  await page.touchscreen.tap(p.x, p.y);
}

for (const mode of ["tap", "pick"] as const) {
  test(`play by touch: ${mode}`, async ({ page }, info) => {
    const errors = watchErrors(page);
    await page.goto("/");
    await page.waitForFunction(() => "fof" in globalThis, null, { timeout: 20_000 });
    await page.evaluate((mode) => fof.engine.config.set("game", "touchmode", mode), mode);
    await page.touchscreen.tap(400, 200);
    await tapItem(page, "Play Game");
    await onTop(page, "Chooser");

    const session = await page.context().newCDPSession(page);
    const touch = (type: string, points: { x: number; y: number; id: number }[]) => session.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: points });

    // The second entry is "Add Songs": swipe to it, then tap the page beside the shelf
    await touch("touchStart", [{ x: 300, y: 250, id: 0 }]);
    for (const y of [235, 220, 205]) await touch("touchMove", [{ x: 300, y, id: 0 }]);
    await touch("touchEnd", []);
    await page.waitForFunction(() => fof.engine.view.topLayer.selected.name === "Add Songs");
    const side = await toWindow(page, 0.8, 0.5);
    await page.touchscreen.tap(side.x, side.y);
    const picker = page.waitForEvent("filechooser", { timeout: 8000 });
    await tapItem(page, "Add Zip Files");
    await (await picker).setFiles({ name: "t.zip", mimeType: "application/zip", buffer: testSongZip() });
    await message(page);
    await page.touchscreen.tap(400, 200);
    await onTop(page, "Chooser");
    await page.touchscreen.tap(side.x, side.y);
    await tapItem(page, "Medium");
    await onTop(page, "Scene");

    const zones: { pad: number | "pick"; left: number; right: number }[] = await page.evaluate(() => fof.game.touch.zones());
    const pad = async (p: number | "pick") => { const z = zones.find((z) => z.pad === p)!; 
      // In tap mode the outer pads reach to the edges of the screen, far away from where they are drawn
      const [left, right] = mode === "tap" ? [Math.max(z.left, 0.1), Math.min(z.right, 0.9)] : [z.left, z.right];
      return toWindow(page, (left + right) / 2, 0.65);
    };
    for (const [time, frets] of testNotes) {
      const points = await Promise.all(frets.map(async (f, id) => ({ ...(await pad(f)), id })));
      const pickPoint = { ...(await pad(mode === "pick" ? "pick" : 0)), id: 9 };
      await page.waitForFunction((t) => fof.game.scene?.getSongPosition() >= t, time - 15, { polling: "raf", timeout: 15_000 });
      // Fingers of a chord never land at quite the same time
      for (let n = 1; n <= points.length; n++) await touch("touchStart", points.slice(0, n));
      if (mode === "pick") await touch("touchStart", [...points, pickPoint]);
      await page.waitForTimeout(80);
      await touch("touchEnd", []);
      if (time === 2000) await page.screenshot({ path: info.outputPath(`touch-${mode}.png`) });
    }
    expect((await score(page)).notesHit).toBe(9);

    // The on-screen button pauses
    await page.locator("#back").tap();
    await tapItem(page, "Quit to Main Menu");
    await onTop(page, "Menu");
    await expect(page.locator("#back")).toBeHidden();
    expect(errors).toEqual([]);
  });
}
