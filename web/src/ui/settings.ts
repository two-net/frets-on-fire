// The settings menus (original: src/Settings.py), without the options a browser decides for itself.

import { definitions, type Value } from "../engine/config.ts";
import { _, format } from "../engine/language.ts";
import { toggleFullscreen } from "../engine/input.ts";
import type { Engine } from "../engine/types.ts";
import { getKey, testKeys } from "./dialogs.ts";
import { Choice, Menu, type Item } from "./menu.ts";

class ConfigChoice extends Choice {
  private pending: Value | undefined;

  constructor(protected readonly engine: Engine, private readonly section: string, private readonly option: string, private readonly autoApply = false) {
    const def = definitions[section][option];
    const options = def.options!();
    const index = Math.max(0, options.findIndex(([v]) => v === engine.config.get(section, option)));
    super(_(def.text ?? option), () => this.change(options[this.valueIndex][0]), options.map(([, label]) => label), index);
  }
  protected change(value: Value) { this.pending = value; if (this.autoApply) this.apply(); }
  apply(): boolean {
    if (this.pending === undefined || this.pending === this.engine.config.get(this.section, this.option)) return false;
    this.engine.config.set(this.section, this.option, this.pending);
    return true;
  }
}

class VolumeChoice extends ConfigChoice {
  protected override change(value: Value) {
    super.change(value);
    const sound = this.engine.data.screwUpSound;
    sound.setVolume(value as number);
    sound.play();
  }
}

class KeyChoice extends Choice {
  constructor(private readonly engine: Engine, private readonly option: string) { super("", () => void this.ask()); }
  private get label() { return _(definitions.player[this.option].text!); }
  override getText() { return `${this.label}: ${this.engine.input.getKeyName(this.engine.config.get("player", this.option))}`; }
  private async ask() {
    const key = await getKey(this.engine, format(_("Press a key for '%s' or Escape to cancel."), this.label));
    if (!key) return;
    this.engine.config.set("player", this.option, key);
    this.engine.input.reloadControls();
  }
}

/** Takes effect at once. The label follows what the window really is, as the browser can leave full screen by itself. */
class FullscreenChoice extends Choice {
  constructor() { super(_("Fullscreen Mode"), () => toggleFullscreen()); }
  override getText() { return `${this.text}: ${document.fullscreenElement ? _("Yes") : _("No")}`; }
}

export const volumeChoices = (engine: Engine, autoApply: boolean) =>
  ["guitarvol", "songvol", "rhythmvol", "screwupvol"].map((o) => new VolumeChoice(engine, "audio", o, autoApply));

/** The volume settings offered while a song is paused. */
export class GameSettingsMenu extends Menu {
  constructor(engine: Engine) { super(engine, volumeChoices(engine, true), { fadeScreen: true }); }
}

export class SettingsMenu extends Menu {
  constructor(engine: Engine, mods: string[], languages: string[]) {
    const toApply: ConfigChoice[] = [];
    const later = (section: string, option: string) => { const c = new ConfigChoice(engine, section, option); toApply.push(c); return c; };
    const now = (section: string, option: string) => new ConfigChoice(engine, section, option, true);
    const apply: Item = [_("Apply New Settings"), () => {
      // Languages, mods and text size are set up at startup, so start again
      if (toApply.map((c) => c.apply()).some(Boolean)) engine.restart?.();
      else engine.view.popLayer(this);
    }];

    definitions.game.language.options = () => [["", "English"], ...languages.map((l): [Value, string] => [l, languageName(l)])];
    const volumes = volumeChoices(engine, false);
    toApply.push(...volumes);

    super(engine, [
      [_("Game Settings"), new Menu(engine, [
        ...(mods.length ? [[_("Mod settings"), new Menu(engine, [...mods.map((m) => later("mods", `mod_${m}`)), apply])] as Item] : []),
        later("game", "language"), now("game", "leftymode"), now("game", "tapping"), now("game", "compactlist"),
        now("game", "autopreview"), now("game", "artistsort"), now("game", "touchmode"), apply,
      ])],
      [_("Key Settings"), new Menu(engine, [
        [_("Test Keys"), () => void testKeys(engine)],
        ...["action1", "action2", "1", "2", "3", "4", "5", "left", "right", "up", "down", "cancel"].map((k) => new KeyChoice(engine, `key_${k}`)),
      ])],
      [_("Video Settings"), new Menu(engine, [...(globalThis.document?.fullscreenEnabled ? [new FullscreenChoice()] : []), later("video", "fontscale"), apply])],
      [_("Audio Settings"), new Menu(engine, [[_("Volume Settings"), new Menu(engine, [...volumes, apply])], later("audio", "delay"), apply])],
    ]);
  }
}

const ownNames: Record<string, string> = {
  french: "Français", german: "Deutsch", polish: "Polski", russian: "Русский", swedish: "Svenska", brazilian_portuguese: "Português (Brasil)",
  hebrew: "עברית", spanish: "Español", italian: "Italiano", galician: "Galego", czech: "Čeština", finnish: "Suomi", hungarian: "Magyar",
  dutch: "Nederlands", turkish: "Türkçe", croatian: "Hrvatski", esperanto: "Esperanto", luxembourgish: "Lëtzebuergesch",
};
export const languageName = (id: string) => ownNames[id] ?? id;
