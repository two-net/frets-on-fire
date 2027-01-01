// Which screen comes after which (original: src/MainMenu.py, SongChoosingScene.py and Lobby.py).

import * as gameData from "virtual:game-data";
import { decodePicture } from "./engine/assets.ts";
import type { GameEngine } from "./engine/engine.ts";
import { _, format } from "./engine/language.ts";
import { Editor } from "./editor/editor.ts";
import { createSong } from "./editor/importer.ts";
import { GuitarScene } from "./game/guitarScene.ts";
import { Player } from "./game/player.ts";
import { Drawing } from "./gl/drawing.ts";
import { GpuTexture } from "./gl/webgl.ts";
import { download, droppedFiles, importSongs, openFiles, pickFiles, pickFolder, withPaths, zipSong, type ImportReport } from "./song/files.ts";
import { parentLibrary, type SongItem } from "./song/library.ts";
import type { Song } from "./song/song.ts";
import { PictureEvent } from "./song/track.ts";
import type { SongFiles, UserSongs } from "./song/stores.ts";
import { Touch } from "./touch/touch.ts";
import { Credits, type CreditsMusic } from "./ui/credits.ts";
import { chooseItem, confirm, showMessage, withLoading } from "./ui/dialogs.ts";
import { MainMenu, type MainChoice } from "./ui/mainMenu.ts";
import { Menu } from "./ui/menu.ts";
import { GameResults } from "./ui/results.ts";
import { GameSettingsMenu } from "./ui/settings.ts";
import { SongChooser, type ActionItem } from "./ui/songChooser.ts";

type Picked = { path: string; file: File }[];
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Game {
  readonly player: Player;
  /** The song being played, if any. */
  scene: GuitarScene | null = null;
  private chooser: SongChooser | null = null;
  private readonly touch: Touch;

  constructor(private readonly engine: GameEngine, private readonly userSongs: UserSongs, private readonly languages: string[]) {
    this.player = new Player(engine.config);
    engine.input.onBlur = () => { if (this.scene && engine.view.topLayer === this.scene) this.scene.interrupt(); };
    this.touch = new Touch(engine, () => this.scene);
    engine.onFrame = () => this.touch.run();
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) engine.input.onBlur(); });
    this.acceptDrops();
  }

  async run(): Promise<never> {
    for (;;) {
      const choice = await this.mainMenu();
      try {
        if (choice === "play") await this.play();
        else if (choice === "tutorial") await this.play("tutorial");
        else if (choice === "editor") await this.edit();
        else if (choice === "importer") await this.importNewSong();
        else if (choice === "credits") await this.credits();
      } catch (e) {
        console.error(e);
        await showMessage(this.engine, errorText(e));
      }
    }
  }

  private async mainMenu(): Promise<MainChoice | null> {
    const { engine } = this;
    const menu = new MainMenu(engine, [...gameData.mods], this.languages);
    const music = await engine.sound("menu");
    music.setVolume(engine.config.get("audio", "songvol"));
    music.play(-1);
    await engine.view.runDialog(menu);
    music.fadeout(1000);
    return menu.choice;
  }

  // ---------------------------------------------------------------- playing

  private async play(songId?: string) {
    const { engine, player } = this;
    for (let id = songId; ; id = undefined) {
      if (!id) {
        id = await this.chooseSong(_("Choose a Song"), { tutorials: Object.keys(gameData.songs).length === 1, askDifficulty: true });
        if (!id) return;
      }
      const { difficulties } = await engine.songs.getItem(id);
      if (!difficulties.length) throw new Error(_("There are no notes in this song."));
      // Make sure the difficulty we chose is available
      if (!difficulties.includes(player.difficulty)) player.difficulty = difficulties[0];

      const song = await withLoading(engine, engine.songs.loadSong(id), _("Tuning Guitar..."));
      const pictures = await this.loadPictures(song);
      // Playing with a gamepad doesn't count as using the computer, so the screen could go dark
      const awake = await navigator.wakeLock?.request("screen").catch(() => null);
      try {
        let choice: "replay" | "change" | "quit" = "replay";
        while (choice === "replay") choice = await this.perform(song, pictures);
        if (choice === "quit") return;
      } finally {
        song.dispose();
        void awake?.release();
      }
    }
  }

  /** Play a song once, then show the results. */
  private async perform(song: Song, pictures: Map<string, Drawing>): Promise<"replay" | "change" | "quit"> {
    const { engine, player } = this, { view } = engine;
    const outcome = await new Promise<"finished" | "change" | "quit">((resolve) => {
      const leave = (how: "change" | "quit") => () => {
        scene.leave();
        view.popLayer(menu);
        view.popLayer(scene);
        resolve(how);
      };
      const scene: GuitarScene = new GuitarScene(engine, song, player, pictures, {
        // If the menu was still closing, opening it again first finishes that, which resumes the song
        onPause: () => { view.pushLayer(menu); scene.pause(); },
        onFinished: () => { view.popLayer(scene); resolve("finished"); },
        onMessage: (text) => void showMessage(engine, text),
      });
      const menu = new Menu(engine, [
        [_("Return to Song"), () => view.popLayer(menu)],
        [_("Restart Song"), () => { view.popLayer(menu); scene.restart(); }],
        [_("Change Song"), leave("change")],
        [_("Settings"), new GameSettingsMenu(engine)],
        [_("Quit to Main Menu"), leave("quit")],
      ], { fadeScreen: true, onClose: () => scene.resume() });
      scene.drawControls = (v) => this.touch.render(v);
      this.scene = scene;
      view.pushLayer(scene);
    });
    this.scene = null;
    if (outcome !== "finished") return outcome;

    const results = new GameResults(engine, song.id, song.track.notes.length, player);
    await view.runDialog(results);
    return results.choice;
  }

  /** The pictures a song's script shows, which so far only the tutorial has. */
  private async loadPictures(song: Song): Promise<Map<string, Drawing>> {
    const { engine } = this;
    const names = new Set(song.tracks.flatMap((t) => t.allEvents.map((e) => e.event)).filter((e) => e instanceof PictureEvent).map((e) => e.fileName));
    const out = new Map<string, Drawing>();
    await Promise.all([...names].map(async (name) => {
      const plain = name.replace(/\.\w+$/, ""), bundled = `songs/${song.id}/${plain}`;
      try {
        if (engine.assets.hasPicture(bundled)) {
          await engine.assets.loadPictures([bundled]);
          out.set(name, engine.drawing(bundled));
          return;
        }
        const data = await engine.songs.readFile(song.id, `${plain}.png`);
        if (!data) return;
        const load = () => decodePicture(new Blob([data as BlobPart]), 2048);
        const { width, height, close } = await load();
        close?.();
        out.set(name, new Drawing(await engine.backend.addTexture(new GpuTexture(bundled, [width, height], load)), engine.view.geometry));
      } catch (e) { console.warn(`Could not load the picture ${name}:`, e); }
    }));
    return out;
  }

  // ---------------------------------------------------------------- choosing

  private async chooseSong(prompt: string, options: { tutorials?: boolean; askDifficulty?: boolean } = {}): Promise<string | undefined> {
    const { engine, player } = this, { config, view } = engine;
    for (;;) {
      const chooser: SongChooser = new SongChooser(engine, prompt, {
        library: config.get("game", "selected_library"), selected: config.get("game", "selected_song"),
        includeTutorials: options.tutorials, actions: [this.addSongsItem()],
        onDelete: (item) => void this.deleteSong(item),
      });
      await withLoading(engine, chooser.load());
      this.chooser = chooser;
      await view.runDialog(chooser);
      this.chooser = null;
      const { chosen } = chooser;
      if (!chosen) return undefined;
      config.set("game", "selected_library", chooser.library);
      config.set("game", "selected_song", chosen.id);
      if (!options.askDifficulty || chosen.info.tutorial) return chosen.id;
      const difficulty = await chooseItem(engine, chosen.difficulties, _("Choose a difficulty:"), player.difficulty);
      if (difficulty) { player.difficulty = difficulty; return chosen.id; }
    }
  }

  // ---------------------------------------------------------------- the player's own songs

  private addSongsItem(): ActionItem {
    const { engine } = this;
    const add = (pick: () => Promise<File[]>) => () => {
      engine.view.popLayer(menu);
      void pick().then((files) => this.addSongs(withPaths(files)));
    };
    const menu = new Menu(engine, [
      [_("Add Zip Files"), add(() => pickFiles(".zip,.ogg,.mid,.ini,.png", true))],
      [_("Add a Folder"), add(pickFolder)],
      [_("Delete a Song"), () => { engine.view.popLayer(menu); void this.chooseAndDelete(); }],
    ], { fadeScreen: true });
    return {
      kind: "action", id: "+", name: _("Add Songs"),
      description: _("Play songs you have on your computer. You can also drop them here. They stay in this browser."),
      run: () => engine.view.pushLayer(menu),
    };
  }

  private async addSongs(picked: Picked) {
    if (!picked.length) return;
    const { engine } = this;
    const report: ImportReport = { added: [], problems: [] };
    try {
      await withLoading(engine, (async () => importSongs(await openFiles(picked, report), this.userSongs, report))(), _("Importing..."));
    } catch (e) { report.problems.push({ name: "", reason: errorText(e) }); }
    if (report.added.length && this.chooser) {
      // Show the new song, going into its library if it has one
      const { id } = report.added[0];
      this.chooser.library = parentLibrary(id);
      await this.chooser.load(id);
    }
    await showMessage(engine, describe(report));
  }

  private async deleteSong(item: SongItem) {
    const { engine } = this;
    if (!(await confirm(engine, format(_("Delete '%s' from this browser?"), item.name)))) return;
    try { await this.userSongs.delete(item.id); }
    catch (e) { await showMessage(engine, errorText(e)); return; }
    // An edited copy of a bundled song leaves the original behind, and its scores with it
    if (!(await engine.songs.getItem(item.id).then(() => true, () => false))) engine.scores.remove(item.id);
    await this.chooser?.refresh();
  }

  private async chooseAndDelete() {
    const { engine } = this;
    const items = await Promise.all((await this.userSongs.list()).map((id) => engine.songs.getItem(id).catch(() => null)));
    const own = items.filter((i) => i !== null).map((item) => ({ item, toString: () => item.name }));
    if (!own.length) return showMessage(engine, _("You have not added any songs yet."));
    const chosen = await chooseItem(engine, own, _("Choose a song to delete:"));
    if (chosen) await this.deleteSong(chosen.item);
  }

  /** Songs can be dropped onto the window at any time, except while one is being played. */
  private acceptDrops() {
    addEventListener("dragover", (e) => e.preventDefault());
    addEventListener("drop", (e) => {
      e.preventDefault();
      if (!e.dataTransfer || this.scene) return;
      void droppedFiles(e.dataTransfer).then((files) => this.addSongs(files)).catch((error) => showMessage(this.engine, errorText(error)));
    });
  }

  // ---------------------------------------------------------------- editor

  private async edit(songId?: string) {
    const { engine } = this;
    const id = songId ?? (await this.chooseSong(_("Choose a Song")));
    if (!id) return;
    const song = await withLoading(engine, engine.songs.loadSong(id, { editing: true }));
    const allFiles = async (label?: Uint8Array | null): Promise<SongFiles> => {
      const files: SongFiles = {};
      for (const name of ["song.ogg", "guitar.ogg", "rhythm.ogg", "label.png", "script.txt"]) {
        const data = await engine.songs.readFile(id, name);
        if (data) files[name] = data;
      }
      if (label) files["label.png"] = label;
      files["notes.mid"] = song.toMidi();
      files["song.ini"] = new TextEncoder().encode(song.info.ini.toString());
      return files;
    };
    const editor = new Editor(engine, song, {
      save: async (_song, label) => this.userSongs.save(id, await allFiles(label)),
      exportZip: async (_song, label) => {
        const name = (song.info.name || "song").replace(/[\\/:*?"<>|]+/g, " ").trim();
        download(`${name}.zip`, zipSong(name, await withLoading(engine, allFiles(label))));
      },
      pickLabel: async () => {
        const [file] = await pickFiles(".png,image/png");
        return file ? new Uint8Array(await file.arrayBuffer()) : null;
      },
    });
    try { await engine.view.runDialog(editor); } finally { song.dispose(); }
  }

  private async importNewSong() {
    const id = await createSong(this.engine, this.userSongs);
    if (id) await this.edit(id);
  }

  // ---------------------------------------------------------------- credits

  private async credits() {
    const { engine } = this;
    const volume = engine.config.get<number>("audio", "songvol");
    const music = async (): Promise<CreditsMusic> => {
      // The original plays this song, which the public version may not include
      if (gameData.songs.defy) {
        const song = await engine.songs.loadSong("defy", { playbackOnly: true });
        song.setBackgroundVolume(volume);
        song.setGuitarVolume(volume);
        return { play: () => song.play(), fadeout: (ms) => { song.fadeout(ms); setTimeout(() => song.dispose(), ms + 500); } };
      }
      const sound = await engine.sound("menu");
      sound.setVolume(volume);
      return { play: () => sound.play(-1), fadeout: (ms) => sound.fadeout(ms) };
    };
    const about = document.querySelector<HTMLElement>("#about")!;
    about.hidden = false;
    try { await engine.view.runDialog(new Credits(engine, __VERSION__, gameData.sourceUrl, music())); }
    finally { about.hidden = true; }
  }
}

/** What came of adding songs, in a few lines. */
export function describe({ added, problems }: ImportReport): string {
  const lines: string[] = [];
  if (added.length === 1) lines.push(format(_("Added '%s'."), added[0].name));
  else if (added.length) lines.push(format(_("Added %d songs."), added.length));
  for (const { name, reason } of problems.slice(0, 4)) lines.push(name ? `${name}: ${reason}` : reason);
  if (problems.length > 4) lines.push(format(_("%d more could not be added."), problems.length - 4));
  return lines.length ? lines.join(" \n ") : _("No songs were found there. A song is a folder with a notes.mid file and a guitar.ogg or song.ogg file.");
}
