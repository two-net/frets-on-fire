// What browsers and computers do differently: sound formats, gamepads, lost graphics, ways of handing over files.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { choose, goTo, menuItems, message, onTop, startGame, testSongZip, watchErrors } from "./game.ts";

declare const fof: any;
const names = (page: Page): Promise<string[]> => page.evaluate(() => fof.engine.view.topLayer.items.map((i: { name: string }) => i.name));

test("songs play in a browser that cannot read Ogg Vorbis itself", async ({ page }) => {
  await page.addInitScript(() => {
    BaseAudioContext.prototype.decodeAudioData = () => Promise.reject(new DOMException("Unable to decode audio data", "EncodingError"));
    Object.assign(globalThis, { workers: 0 });
    globalThis.Worker = class extends Worker { constructor(...args: ConstructorParameters<typeof Worker>) { super(...args); (globalThis as any).workers++; } };
  });
  const errors = watchErrors(page);
  await startGame(page);
  await choose(page, "Tutorial");
  await onTop(page, "Scene", 20_000);
  await page.waitForFunction(() => fof.game.scene?.getSongPosition() > 1500, null, { timeout: 20_000 });
  const before = await page.evaluate(() => [fof.game.scene.getSongPosition(), performance.now()]);
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => [fof.game.scene.getSongPosition(), performance.now()]);
  expect(Math.abs(after[0] - before[0] - (after[1] - before[1]))).toBeLessThan(40);
  expect(await page.evaluate(() => (globalThis as any).workers)).toBe(1);
  expect(errors).toEqual([]);
});

test("gamepad buttons can be assigned and used", async ({ page }) => {
  await page.addInitScript(() => {
    const pad = { index: 0, connected: true, timestamp: 0, axes: [0, 0], buttons: Array.from({ length: 10 }, () => ({ pressed: false, value: 0 })) };
    Object.assign(globalThis, { pad });
    navigator.getGamepads = () => [pad] as unknown as (Gamepad | null)[];
  });
  const button = async (i: number) => {
    for (const pressed of [true, false]) {
      await page.evaluate(([i, pressed]) => { const { pad } = globalThis as any; pad.buttons[i as number].pressed = pressed; pad.timestamp = performance.now(); }, [i, pressed]);
      await page.waitForTimeout(80);
    }
  };
  await startGame(page);
  await choose(page, "Settings");
  await choose(page, "Key Settings");
  await onTop(page, "Menu");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  await button(3);
  await onTop(page, "Menu");
  await expect.poll(() => page.evaluate(() => fof.engine.view.topLayer.choices[1].getText(false))).toBe("Pick: Joy #1, D");
  // In menus, the pick goes up
  const at = () => page.evaluate(() => fof.engine.view.topLayer.currentIndex);
  const before = await at();
  await button(3);
  expect(await at()).toBe(before - 1);
});

/** How much two pictures of the page differ on average, 0 to 255. */
const difference = (page: Page, a: Buffer, b: Buffer) => page.evaluate(async (pictures) => {
  const [x, y] = await Promise.all(pictures.map(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: 96, height: 60 }), c = canvas.getContext("2d")!;
    c.drawImage(image, 0, 0, 96, 60);
    return c.getImageData(0, 0, 96, 60).data;
  }));
  return x.reduce((sum, v, i) => sum + Math.abs(v - y[i]), 0) / x.length;
}, [a, b].map((p) => p.toString("base64")));

test("the picture comes back after the graphics driver was reset", async ({ page }, info) => {
  await startGame(page);
  await choose(page, "Tutorial");
  await onTop(page, "Scene", 20_000);
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await onTop(page, "Menu");
  const before = await page.screenshot({ path: info.outputPath("before.png") });
  await page.evaluate(async () => {
    const lose = document.querySelector<HTMLCanvasElement>("#game")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
    lose.loseContext();
    await new Promise((r) => setTimeout(r, 400));
    lose.restoreContext();
  });
  await page.waitForFunction(() => !fof.engine.backend.lost, null, { timeout: 15_000 });
  await page.waitForTimeout(300);
  const after = await page.screenshot({ path: info.outputPath("after.png") });
  const black = await page.evaluate(() => { const c = Object.assign(document.createElement("canvas"), { width: 96, height: 60 }); c.getContext("2d")!.fillRect(0, 0, 96, 60); return c.toDataURL().split(",")[1]; });
  const changed = await difference(page, before, after), contrast = await difference(page, before, Buffer.from(black, "base64"));
  expect(changed).toBeLessThan(contrast / 5);
  await choose(page, "Return to Song");
  await onTop(page, "Scene");
});

test("songs can be dropped onto the window, or picked as a folder", async ({ page }, info) => {
  const errors = watchErrors(page);
  await startGame(page);
  await choose(page, "Play Game");
  await onTop(page, "Chooser");
  await page.evaluate((data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], "dropped.zip", { type: "application/zip" }));
    document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, testSongZip("Dropped").toString("base64"));
  expect(await message(page)).toBe("Added 'Dropped'.");
  await page.keyboard.press("Enter");
  await onTop(page, "Chooser");
  expect(await names(page)).toEqual(["Dropped", "Tutorial", "Add Songs"]);

  // Playwright cannot hand a folder to an ordinary Firefox
  if (info.project.name === "installed-firefox") return;
  const folder = mkdtempSync(join(tmpdir(), "songs-"));
  try {
    for (const [name, content] of Object.entries(unzipSync(new Uint8Array(testSongZip("From Folder", "pack/mine"))))) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), content);
    }
    await goTo(page, "Add Songs");
    await page.keyboard.press("Enter");
    const picker = page.waitForEvent("filechooser", { timeout: 15_000 });
    await choose(page, "Add a Folder");
    await (await picker).setFiles(join(folder, "pack"));
    expect(await message(page)).toBe("Added 'From Folder'.");
  } finally { rmSync(folder, { recursive: true }); }
  expect(errors).toEqual([]);
});

test("every language can be shown", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await startGame(page);
  const languages: string[] = await page.evaluate(() => fof.game.languages);
  expect(languages.length).toBe(18);
  const seen = new Set<string>();
  for (const language of languages) {
    await page.evaluate((l) => { fof.engine.config.set("game", "language", l); fof.before = true; location.reload(); }, language);
    await page.waitForFunction(() => "fof" in globalThis && !fof.before, null, { timeout: 20_000 });
    await page.keyboard.press("Space");
    await onTop(page, "Menu");
    seen.add((await menuItems(page)).join());
  }
  expect(seen.size).toBeGreaterThan(15);
  expect(errors).toEqual([]);
});
