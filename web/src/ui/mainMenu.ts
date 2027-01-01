// The main menu (original: src/MainMenu.py).

import { _ } from "../engine/language.ts";
import type { Engine } from "../engine/types.ts";
import { Layer } from "../engine/view.ts";
import type { Drawing } from "../gl/drawing.ts";
import { renderBackdrop } from "./draw.ts";
import { Menu, type Item } from "./menu.ts";
import { SettingsMenu } from "./settings.ts";

export type MainChoice = "play" | "tutorial" | "editor" | "importer" | "credits" | "quit";

export class MainMenu extends Layer {
  readonly menu: Menu;
  choice: MainChoice | null = null;
  private time = 0;
  private readonly background: Drawing;
  private readonly guy: Drawing;
  private readonly logo: Drawing;

  /** @param canQuit  A web page has nothing to quit to, so the game leaves this out. */
  constructor(private readonly engine: Engine, mods: string[] = [], languages: string[] = [], canQuit = false) {
    super();
    this.background = engine.drawing("keyboard");
    this.guy = engine.drawing("pose");
    this.logo = engine.drawing("logo");
    const choose = (choice: MainChoice) => () => {
      if (this.choice) return;
      this.choice = choice;
      engine.view.popAllLayers();
    };
    const editorMenu = new Menu(engine, [
      [_("Edit Existing Song"), choose("editor")],
      [_("Import New Song"), choose("importer")],
    ]);
    const items: Item[] = [
      [_("Play Game"), choose("play")],
      [_("Tutorial"), choose("tutorial")],
      [_("Song Editor"), editorMenu],
      [_("Settings >"), new SettingsMenu(engine, mods, languages)],
      [_("Credits"), choose("credits")],
    ];
    if (canQuit) items.push([_("Quit"), choose("quit")]);
    this.menu = new Menu(engine, items, { closable: canQuit });
  }

  override isBackgroundLayer() { return true; }
  override shown() { this.engine.view.pushLayer(this.menu); }
  override run(ticks: number) { this.time += ticks / 50; }

  override render(visibility: number) {
    const s = (1 - visibility) ** 2;
    const t = this.time / 100;
    const { width: w, height: h } = this.engine.view.geometry;
    renderBackdrop(this.engine, this.background, this.time, s);

    this.logo.transform.reset();
    this.logo.transform.translate(0.5 * w, 0.8 * h);
    this.logo.transform.scale(1 + Math.sin(t * 16) * 0.025 + s ** 3, -1 + Math.cos(t * 17) * 0.025 + s ** 3);
    this.logo.draw();

    this.guy.transform.reset();
    this.guy.transform.translate(0.75 * w + s * 2 * w, 0.35 * h);
    this.guy.transform.scale(-0.9, 0.9);
    this.guy.transform.rotate(Math.PI);
    this.guy.draw();
  }
}
