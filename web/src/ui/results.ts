// The results screen (original: src/GameResultsScene.py).

import { _, format } from "../engine/language.ts";
import { STAR1, STAR2, isReturn, type Engine, type KeyListener, type Sound } from "../engine/types.ts";
import { Layer, type PointerKind } from "../engine/view.ts";
import * as P from "../game/player.ts";
import { setBaseColor, setSelectedColor } from "../game/theme.ts";
import type { Drawing } from "../gl/drawing.ts";
import { gl } from "../gl/gl1.ts";
import { getText, showMessage } from "./dialogs.ts";
import { renderBackdrop } from "./draw.ts";
import { Menu } from "./menu.ts";

export type ResultsChoice = "replay" | "change" | "quit";

/** 5 stars at 95%, 4 stars at 75% */
export function rate(notesHit: number, notes: number): { stars: number; accuracy: number } {
  const f = notes ? notesHit / notes : 0;
  return { stars: notes ? Math.trunc(5 * (f + 0.05)) : 0, accuracy: Math.trunc(100 * f) };
}

const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export class GameResults extends Layer implements KeyListener {
  readonly stars: number;
  readonly accuracy: number;
  readonly menu: Menu;
  choice: ResultsChoice = "quit";
  highscoreIndex = -1;
  private showHighscores = false;
  private busy = false;
  private time = 0;
  private counter = 0;
  private taunt: Promise<Sound> | null = null;
  private readonly background: Drawing;

  constructor(private readonly engine: Engine, private readonly songId: string, notes: number, private readonly player: P.Player) {
    super();
    ({ stars: this.stars, accuracy: this.accuracy } = rate(player.notesHit, notes));
    const choose = (c: ResultsChoice) => () => { this.choice = c; engine.view.popLayer(this.menu); engine.view.popLayer(this); };
    this.menu = new Menu(engine, [
      [_("Replay"), choose("replay")],
      [_("Change Song"), choose("change")],
      [_("Quit to Main Menu"), choose("quit")],
    ], { onCancel: choose("quit"), pos: [0.2, 0.5] });
    this.background = engine.drawing("keyboard");

    const name = !notes ? null
      : player.score === 0 ? "jurgen1"
      : this.accuracy >= 99 ? "myhero"
      : this.stars <= 1 ? pick(["jurgen2", "jurgen3", "jurgen4", "jurgen5"])
      : this.stars === 5 ? pick(["perfect1", "perfect2", "perfect3"]) : null;
    if (name) this.taunt = engine.sound(name);
    this.taunt?.catch(() => {});
  }

  override isBackgroundLayer() { return true; }
  override shown() { this.engine.input.addKeyListener(this); }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() { this.engine.input.removeKeyListener(this); }

  keyPressed(key: string): boolean {
    const c = this.engine.input.controls.getMapping(key);
    if (isReturn(key) || (c !== undefined && [P.KEY1, P.KEY2, P.CANCEL, P.ACTION1, P.ACTION2].includes(c))) void this.proceed();
    return true;
  }
  override pointer(_x: number, _y: number, kind: PointerKind) { if (kind === "tap") void this.proceed(); }

  async proceed() {
    if (this.busy) return;
    this.busy = true;
    const { engine, player, songId } = this;
    if (engine.scores.isHighScore(songId, player.difficulty, player.score)) {
      if (player.cheating) {
        await showMessage(engine, _("No highscores for cheaters!"));
      } else {
        const name = await getText(engine, format(_("%d points is a new high score! Please enter your name:"), player.score), player.name);
        if (name) player.name = name;
        this.highscoreIndex = engine.scores.add(songId, player.difficulty, { score: player.score, stars: this.stars, name: player.name });
      }
    }
    this.showHighscores = true;
    engine.view.pushLayer(this.menu);
  }

  override run(ticks: number) {
    this.time += ticks / 25;
    this.counter += ticks;
    if (this.counter > 5000 && this.taunt) {
      void this.taunt.then((s) => { s.setVolume(this.engine.config.get("audio", "guitarvol")); s.play(); }, () => {});
      this.taunt = null;
    }
  }

  private anim(start: number, ticks: number) { return Math.min(1, Math.max(start, this.counter) / ticks); }

  override render(visibility: number) {
    const v = (1 - visibility) ** 2;
    gl.enable("blend");
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    this.engine.view.withOrtho(() => {
      renderBackdrop(this.engine, this.background, this.time, v);
      if (this.showHighscores) this.renderScores(v);
      else this.renderStats(v);
    });
  }

  private renderScores(v: number) {
    const { font } = this.engine.data;
    const scale = 0.0017, { difficulty } = this.player;
    const text = format(_("Highest Scores (%s)"), difficulty.text);
    const [w, h] = font.getStringSize(text);
    setBaseColor(1 - v);
    font.render(text, [0.5 - w / 2, 0.05 - v]);

    const x = 0.1;
    let y = 0.15 + v;
    this.engine.scores.get(this.songId, difficulty).forEach(({ score, stars, name }, i) => {
      if (i === this.highscoreIndex && this.time % 10 < 5) setSelectedColor(1 - v);
      else setBaseColor(1 - v);
      font.render(`${i + 1}.`, [x, y], scale);
      font.render(String(Math.trunc(score)), [x + 0.05, y], scale);
      font.render(STAR2.repeat(stars) + STAR1.repeat(5 - stars), [x + 0.25, y], scale * 0.9);
      font.render(name, [x + 0.5, y], scale);
      y += h;
    });
  }

  private renderStats(v: number) {
    const { font, bigFont } = this.engine.data;
    setBaseColor(1 - v);
    let text = _("Song Finished!");
    font.render(text, [0.5 - font.getStringSize(text)[0] / 2, 0.05 - v]);

    text = String(Math.trunc(this.player.score * this.anim(1000, 2000)));
    bigFont.render(text, [0.5 - bigFont.getStringSize(text)[0] / 2, 0.11 + v + (1 - this.anim(0, 1000) ** 3)], 0.0025);

    if (this.counter > 1000) {
      const scale = 0.0017;
      const stars = STAR2.repeat(this.stars) + STAR1.repeat(5 - this.stars);
      const w = bigFont.getStringSize(STAR1, scale)[0];
      let x = 0.5 - (w * stars.length) / 2;
      [...stars].forEach((ch, i) => {
        bigFont.render(ch, [x + 100 * (1 - this.anim(1000 + i * 200, 1000 + (i + 1) * 200)) ** 2, 0.35 + v], scale);
        x += w;
      });
    }
    if (this.counter > 2500) {
      text = format(_("Accuracy: %d%%"), this.accuracy);
      const [w, h] = font.getStringSize(text);
      font.render(text, [0.5 - w / 2, 0.55 + v]);
      text = format(_("Longest note streak: %d"), this.player.longestStreak);
      font.render(text, [0.5 - font.getStringSize(text)[0] / 2, 0.55 + h + v]);
    }
  }
}
