import { sourceUrl } from "virtual:game-data";
import { Config, type Store } from "./engine/config.ts";
import { GameEngine } from "./engine/engine.ts";
import { _, setCatalogue } from "./engine/language.ts";
import { Game } from "./game.ts";
import { bundledSongs, UserSongs } from "./song/stores.ts";
import { LoadingScreen } from "./ui/dialogs.ts";

const catalogues = import.meta.glob<Record<string, string>>("../assets/translations/*.json", { import: "default" });
const catalogueName = (path: string) => /([^/]+)\.json$/.exec(path)![1];
const languages = Object.keys(catalogues).map(catalogueName).sort();

/** Settings storage, if the browser allows it. */
function openStore(): Store | null {
  try { localStorage.setItem("fretsonfire.test", "1"); localStorage.removeItem("fretsonfire.test"); return localStorage; }
  catch { return null; }
}

/** Waits for a key press, click or tap, without which browsers don't play any sound. */
function firstInput(engine: GameEngine, screen: LoadingScreen): Promise<void> {
  return new Promise((resolve) => {
    const activity = engine.input.onActivity;
    engine.input.onActivity = () => {
      activity();
      engine.input.onActivity = activity;
      engine.view.popLayer(screen);
      resolve();
    };
  });
}

async function main() {
  const notice = document.querySelector<HTMLElement>("#notice")!;
  const source = document.querySelector<HTMLAnchorElement>("#source")!;
  source.href = sourceUrl;
  source.hidden = !sourceUrl;
  try {
    const store = openStore();
    const config = new Config(store);
    const wanted = config.get<string>("game", "language");
    const catalogue = Object.entries(catalogues).find(([path]) => catalogueName(path) === wanted);
    if (catalogue) setCatalogue(wanted, await catalogue[1]());

    const userSongs = new UserSongs();
    const engine = new GameEngine(document.querySelector<HTMLCanvasElement>("#game")!, document.querySelector<HTMLInputElement>("#text")!, config, store, [userSongs, bundledSongs]);
    await engine.loadBasics();
    const screen = new LoadingScreen(engine, _("Loading..."));
    engine.view.pushLayer(screen);
    engine.start();
    await engine.loadRest();

    screen.text = matchMedia("(pointer: coarse)").matches ? _("Tap to start") : _("Press any key to start");
    const game = new Game(engine, userSongs, languages);
    // For the browser tests, and for the curious
    (window as unknown as { fof: unknown }).fof = { engine, game };
    await firstInput(engine, screen);
    document.querySelector<HTMLElement>("#about")!.hidden = true;
    await game.run();
  } catch (e) {
    console.error(e);
    notice.textContent = e instanceof Error ? e.message : String(e);
    notice.hidden = false;
  }
}

void main();
