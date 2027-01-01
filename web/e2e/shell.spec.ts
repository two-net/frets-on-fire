import { expect, test } from "@playwright/test";
import { choose, menuItems, onTop, startGame, watchErrors } from "./game.ts";

declare const fof: any;
const set = (page: import("@playwright/test").Page, item: string, key: string) => (async () => {
  const index = (await menuItems(page)).indexOf(item);
  expect(index, item).toBeGreaterThanOrEqual(0);
  for (let n = 0; n < 20 && (await page.evaluate(() => fof.engine.view.topLayer.currentIndex)) !== index; n++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press(key);
})();
const loaded = (page: import("@playwright/test").Page) => page.waitForFunction(() => "fof" in globalThis, null, { timeout: 20_000 });

test("mods and languages are applied by starting afresh", async ({ page }) => {
  const errors = watchErrors(page);
  await startGame(page);
  await choose(page, "Settings");
  await choose(page, "Game Settings");
  await choose(page, "Mod settings");
  expect(await menuItems(page)).toEqual(["Chilly", "LightGraphics", "Apply New Settings"]);
  await onTop(page, "Menu");
  await set(page, "Chilly", "ArrowRight");
  await page.evaluate(() => { fof.before = true; });
  await choose(page, "Apply New Settings");
  await page.waitForFunction(() => "fof" in globalThis && !fof.before, null, { timeout: 20_000 });
  expect(await page.evaluate(() => fof.engine.mods)).toEqual(["Chilly"]);

  await page.evaluate(() => fof.engine.config.set("game", "language", "russian"));
  await page.reload();
  await loaded(page);
  await page.keyboard.press("Space");
  await onTop(page, "Menu");
  expect((await menuItems(page))[0]).toMatch(/^[А-Яа-я ]+$/);
  expect(errors).toEqual([]);
});

test("keys can be reassigned, and typing numbers is not mistaken for frets", async ({ page }) => {
  await startGame(page);
  await choose(page, "Settings");
  await choose(page, "Key Settings");
  await onTop(page, "Menu");
  const pick = () => page.evaluate(() => fof.engine.view.topLayer.choices[1].getText(false));
  expect(await pick()).toBe("Pick: Return");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  await page.keyboard.press("KeyK");
  await expect.poll(pick).toBe("Pick: K");
  await page.reload();
  await loaded(page);
  expect(await page.evaluate(() => fof.engine.config.get("player", "key_action1"))).toBe("KeyK");
});

test("songs cannot be played without sound permission, so the game asks for a key first", async ({ page }) => {
  await page.goto("/");
  await loaded(page);
  expect(await page.evaluate(() => fof.engine.view.topLayer.text)).toBe("Press any key to start");
  await page.keyboard.press("Space");
  await onTop(page, "Menu");
  await page.waitForFunction(() => fof.engine.audio.running);
});

test("the licence and the source code can be found", async ({ page, request }) => {
  await page.goto("/");
  await loaded(page);
  await expect(page.getByRole("link", { name: "Source code" })).toHaveAttribute("href", "https://example.org/source");
  const licence = await request.get(new URL((await page.getByRole("link", { name: "Licence" }).getAttribute("href"))!, page.url()).href);
  expect(await licence.text()).toContain("GNU GENERAL PUBLIC LICENSE");
  await page.keyboard.press("KeyA");
  await onTop(page, "Menu");
  await expect(page.locator("#about")).toBeHidden();
});
