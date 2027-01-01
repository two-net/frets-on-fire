// Playing a song (original: src/GuitarScene.py).

import { _, format } from "../engine/language.ts";
import { BALL1, BALL2, type Engine, type KeyListener } from "../engine/types.ts";
import { Layer, type View } from "../engine/view.ts";
import type { Drawing } from "../gl/drawing.ts";
import { gl } from "../gl/gl1.ts";
import * as mat from "../gl/matrix.ts";
import type { Song } from "../song/song.ts";
import { Note, PictureEvent, TextEvent } from "../song/track.ts";
import { wrapText } from "../ui/draw.ts";
import { Guitar } from "./guitar.ts";
import { ACTION1, ACTION2, CANCEL, Controls, KEYS, Player } from "./player.ts";
import { Stage } from "./stage.ts";
import { setBaseColor, setSelectedColor } from "./theme.ts";

export interface SceneEvents {
  /** The pause key was pressed. The song is already paused. */
  onPause(scene: GuitarScene): void;
  onFinished(scene: GuitarScene): void;
  onMessage(text: string): void;
}

export interface Camera { origin: [number, number, number]; target: [number, number, number] }

/** Set up a 3D view: 60 degrees high, in the window's own shape (original: Scene.render and Camera.apply). */
export function withCamera(view: View, camera: Camera, draw: () => void) {
  gl.matrixMode("projection");
  gl.pushMatrix();
  gl.loadIdentity();
  gl.multMatrix(mat.perspective(60, view.aspectRatio, 0.1, 1000));
  gl.matrixMode("modelview");
  gl.pushMatrix();
  gl.loadIdentity();
  gl.multMatrix(mat.lookAt(camera.origin, camera.target, [0, 1, 0]));
  try { draw(); }
  finally {
    gl.matrixMode("projection");
    gl.popMatrix();
    gl.matrixMode("modelview");
    gl.popMatrix();
  }
}

const KEY_BURST_PERIOD = 30;

export class GuitarScene extends Layer implements KeyListener {
  readonly guitar: Guitar;
  readonly stage: Stage;
  readonly controls: Controls;
  done = false;
  /** While the pause menu is open. The original lets the count-in run on underneath it. */
  paused = false;
  autoPlay = false;
  countdown = 8;
  /** Draws on-screen controls on top, if there are any. */
  drawControls: (visibility: number) => void = () => {};
  private visibility = 0;
  private lastMultTime: number | null = null;
  private lastPickPos: number | null = null;
  private lastSongPos = 0;
  private keyBurstTimeout: number | null = null;
  private enteredCode = "";
  private screwUpVolume = 0;
  private guitarVolume = 1;
  private songVolume = 1;
  private rhythmVolume = 1;
  delay = 0;
  private readonly camera: Camera = { origin: [0, 3, -3], target: [0, 0, 4] };
  private readonly fx: Record<number, Drawing>;
  private readonly cheatCodes: [string, () => void][] = [
    ["uptomytempo", () => this.toggleAutoPlay()],
    ["fastforward", () => this.finish()],
  ];

  constructor(
    private readonly engine: Engine, readonly song: Song, readonly player: Player,
    private readonly pictures: Map<string, Drawing>, private readonly events: SceneEvents,
  ) {
    super();
    this.controls = new Controls(engine.config, true);
    this.guitar = new Guitar({
      noteMesh: engine.mesh("note"), keyMesh: engine.mesh("key"), glow: engine.drawing("glow"), neck: engine.drawing("neck"),
      string: engine.drawing("string"), bar: engine.drawing("bar"), note: engine.drawing("note"),
    });
    this.stage = new Stage(engine, engine.ini("stage.ini"));
    this.fx = { 2: engine.drawing("2x"), 3: engine.drawing("3x"), 4: engine.drawing("4x") };
    song.difficulty = player.difficulty;
    this.loadSettings();
    // If tapping is disabled, remove the tapping indicators
    if (!engine.config.get<boolean>("game", "tapping")) for (const { event } of song.track.notes) event.tappable = false;
    this.restart();
  }

  loadSettings() {
    const { config } = this.engine;
    // The original forgets the song's own delay when you come back from the pause menu; this does not
    this.delay = config.get<number>("audio", "delay") + this.song.info.delay;
    this.screwUpVolume = config.get("audio", "screwupvol");
    this.guitarVolume = config.get("audio", "guitarvol");
    this.songVolume = config.get("audio", "songvol");
    this.rhythmVolume = config.get("audio", "rhythmvol");
    this.guitar.leftyMode = config.get("game", "leftymode");
    this.song.setBackgroundVolume(this.songVolume);
    this.song.setRhythmVolume(this.rhythmVolume);
  }

  override shown() { this.engine.input.addKeyListener(this); }
  override closing() { this.engine.input.removeKeyListener(this); }
  override hidden() { this.engine.input.removeKeyListener(this); }
  override isBackgroundLayer() { return true; }

  pause() {
    // Keys let go while the pause menu is open would otherwise stay held
    this.controls.releaseAll();
    this.keyBurstTimeout = null;
    this.paused = true;
    this.song.pause();
  }
  resume() {
    this.paused = false;
    if (this.done) return;
    this.loadSettings();
    this.song.unpause();
  }
  /** Pause and say so, as if the pause key had been pressed. */
  interrupt() {
    if (this.done || this.paused) return;
    this.pause();
    this.events.onPause(this);
  }
  /** Stop playing for good, without going to the results. */
  leave() { this.done = true; this.song.stop(); }

  restart() {
    this.engine.data.startSound.play();
    this.player.reset();
    this.stage.reset();
    this.enteredCode = "";
    this.autoPlay = this.paused = false;
    this.countdown = 8;
    this.lastPickPos = this.lastMultTime = this.keyBurstTimeout = null;
    this.guitar.playedNotes = [];
    this.guitar.lastBpmChange = -1;
    this.guitar.baseBeat = 0;
    this.song.stop();
  }

  override run(ticks: number) {
    if (this.paused) return;
    const pos = this.getSongPosition();
    if (!this.done) {
      this.stage.run(pos, this.guitar.currentPeriod);
      if (this.countdown <= 0 && !this.song.isPlaying()) { this.finish(); return; }
      if (this.autoPlay) this.playAutomatically(pos);

      if (this.countdown > 0) {
        this.guitar.setBPM(this.song.bpm);
        this.countdown = Math.max(this.countdown - ticks / this.song.period, 0);
        if (!this.countdown) {
          this.song.setGuitarVolume(this.guitarVolume);
          this.song.setBackgroundVolume(this.songVolume);
          this.song.setRhythmVolume(this.rhythmVolume);
          this.song.play();
        }
      }
    }

    // Done playing the current notes
    if (!this.guitar.run(ticks, pos, this.controls)) this.endPick();
    if (this.done) return;

    // Missed some notes?
    if (!this.guitar.playedNotes.length && this.guitar.getMissedNotes(this.song, pos).length) {
      this.song.setGuitarVolume(0);
      this.player.streak = 0;
    }

    // Late pick
    if (this.keyBurstTimeout !== null && this.engine.time > this.keyBurstTimeout) {
      this.keyBurstTimeout = null;
      if (this.guitar.controlsMatchNotes(this.controls, this.guitar.getRequiredNotes(this.song, pos))) this.doPick();
    }
  }

  private playAutomatically(pos: number) {
    const notes = this.guitar.getRequiredNotes(this.song, pos).map((n) => n.event.number);
    let changed = false, held = 0;
    KEYS.forEach((k, n) => {
      const wanted = notes.includes(n);
      if (wanted !== this.controls.getState(k)) { changed = true; this.controls.toggle(k, wanted); }
      if (wanted) held++;
    });
    if (changed && held) this.doPick();
  }

  getSongPosition(): number {
    // Nice speeding up animation at the end of the song
    if (this.done) return this.lastSongPos + 4 * (1 - this.visibility) * this.song.period - this.delay;
    this.lastSongPos = this.song.getPosition();
    return this.lastSongPos - this.countdown * this.song.period - this.delay;
  }

  private endPick() {
    const score = this.getExtraScore();
    // Like the original, whether a note was let go too early is judged without the delay setting
    if (!this.guitar.endPick(this.song.getPosition())) this.song.setGuitarVolume(0);
    this.player.addScore(score);
  }

  /** Points for holding down the notes being played. */
  getExtraScore(): number {
    if (this.done) return 0;
    const pickLength = this.guitar.getPickLength(this.getSongPosition());
    if (pickLength <= (1.1 * this.song.period) / 4) return 0;
    return Math.trunc(0.1 * pickLength * this.guitar.playedNotes.length);
  }

  doPick() {
    if (this.done) return;
    const pos = this.getSongPosition();

    if (this.guitar.playedNotes.length) {
      // If all the played notes are tappable, there are no required notes and the last note was
      // played recently enough, ignore this pick
      if (this.guitar.areNotesTappable(this.guitar.playedNotes) && !this.guitar.getRequiredNotes(this.song, pos).length &&
          pos - (this.lastPickPos ?? 0) <= this.song.period / 2) return;
      this.endPick();
    }
    this.lastPickPos = pos;

    if (this.guitar.startPick(this.song, pos, this.controls)) {
      const played = this.guitar.playedNotes;
      this.song.setGuitarVolume(this.guitarVolume);
      this.player.streak += 1;
      this.player.notesHit += played.length;
      this.player.addScore(played.length * 50);
      this.stage.triggerPick(pos, played.map((n) => n.event.number));
      if (this.player.streak % 10 === 0) this.lastMultTime = pos;
    } else {
      this.song.setGuitarVolume(0);
      this.player.streak = 0;
      this.stage.triggerMiss(pos);
      const sound = this.engine.data.screwUpSound;
      sound.setVolume(this.screwUpVolume);
      sound.play();
    }
  }

  // Touch play, where touching a fret also picks it

  requiredFrets(): number[] { return this.guitar.getRequiredNotes(this.song, this.getSongPosition()).map((n) => n.event.number); }

  /** Fret and pick in one go. Frets still held from earlier notes are let go of. */
  strum(frets: number[]) {
    this.controls.releaseAll();
    for (const f of frets) this.controls.toggle(KEYS[f], true);
    this.doPick();
  }
  liftFret(fret: number) {
    if (!this.controls.getState(KEYS[fret])) return;
    this.controls.toggle(KEYS[fret], false);
    if (this.lastPickPos !== null && this.getSongPosition() - this.lastPickPos > this.song.period / 2) this.endPick();
  }

  toggleAutoPlay() {
    this.autoPlay = !this.autoPlay;
    this.controls.releaseAll();
    this.events.onMessage(this.autoPlay ? _("Jurgen will show you how it is done.") : _("Jurgen has left the building."));
  }

  private finish() {
    if (this.done) return;
    this.song.stop();
    this.done = true;
    this.events.onFinished(this);
  }

  /** Whether the required notes can be hammered on or pulled off with the frets now held. */
  private canTap(pos: number): boolean {
    if (this.player.streak <= 0) return false;
    const notes = this.guitar.getRequiredNotes(this.song, pos);
    return this.guitar.areNotesTappable(notes) && this.guitar.controlsMatchNotes(this.controls, notes);
  }

  keyPressed(key: string): boolean {
    const control = this.controls.keyPressed(key);
    if (this.done) return true;

    if (control === ACTION1 || control === ACTION2) {
      if (KEYS.some((k) => this.controls.getState(k))) {
        this.keyBurstTimeout = null;
        this.doPick();
      } else {
        // Picked with no frets held: give the frets a moment to arrive
        this.keyBurstTimeout = this.engine.time + KEY_BURST_PERIOD;
      }
    } else if (control !== undefined && KEYS.includes(control)) {
      if (this.canTap(this.getSongPosition())) this.doPick();
    } else if (control === CANCEL) {
      this.interrupt();
    } else if (/^Key[A-Z]$/.test(key)) {
      this.cheat(key[3].toLowerCase());
    }
    return true;
  }

  private cheat(letter: string) {
    const typed = this.enteredCode + letter;
    const match = this.cheatCodes.find(([code]) => code.startsWith(typed));
    this.enteredCode = match ? typed : "";
    if (match && match[0] === typed) {
      this.enteredCode = "";
      this.player.cheating = true;
      match[1]();
    }
  }

  keyReleased(key: string): boolean {
    const control = this.controls.keyReleased(key);
    if (this.done || control === undefined || !KEYS.includes(control)) return true;
    const pos = this.getSongPosition();
    if (this.canTap(pos)) this.doPick();
    // Otherwise end the pick if the notes have been playing long enough
    else if (this.lastPickPos !== null && pos - this.lastPickPos > this.song.period / 2) this.endPick();
    return true;
  }

  // ---------------------------------------------------------------- drawing

  override render(visibility: number) {
    const { view } = this.engine;
    withCamera(view, this.camera, () => {
      // The original draws the 3D part with the previous frame's value, which is invisible in practice
      this.stage.render(this.visibility, () => this.guitar.render(this.visibility, this.done ? null : this.song, this.getSongPosition(), this.controls));
    });
    const v = (this.visibility = 1 - (1 - visibility) ** 2);
    view.withOrtho(() => { this.renderOverlay(v); if (!this.done) this.drawControls(v); });
  }

  private renderOverlay(v: number) {
    const { font, bigFont } = this.engine.data;
    const { song, player, countdown, done } = this;
    const period = song.period;

    if (countdown > 1) {
      setBaseColor(Math.min(1, 3 - Math.abs(4 - countdown)));
      let text = _("Get Ready to Rock");
      font.render(text, [0.5 - font.getStringSize(text)[0] / 2, 0.3]);
      if (countdown < 6) {
        const scale = 0.002 + 0.0005 * (countdown % 1) ** 3;
        text = String(Math.trunc(countdown));
        const [w, h] = bigFont.getStringSize(text, scale);
        setSelectedColor();
        bigFont.render(text, [0.5 - w / 2, 0.45 - h / 2], scale);
      }
    }

    const h = font.getStringSize(" ")[1];
    const y = 0.05 - h / 2 - (1 - v) * 0.2;

    // Song name
    if (countdown && !done) {
      setBaseColor(Math.min(1, 4 - Math.abs(4 - countdown)));
      wrapText(font, [0.05, 0.05 - h / 2], `${song.info.name} \n ${song.info.artist}`, { rightMargin: 0.6, scale: 0.0015 });
    }

    setSelectedColor();
    font.render(String(Math.trunc(player.score + this.getExtraScore())), [0.6, y]);
    font.render(`${player.getScoreMultiplier()}x`, [0.6, y + h]);

    // The streak counter, or the miss message
    const sincePick = this.lastPickPos === null ? 0 : this.getSongPosition() - this.lastPickPos;
    if (player.streak > 0 && !done) {
      const text = format(_("%d hit"), player.streak);
      const pop = this.lastPickPos && sincePick > 0 && sincePick < period * 2 ? 0.25 * (1 - sincePick / (period * 2)) ** 2 : 0;
      const scale = (1 + pop) * 0.002;
      const [tw, th] = font.getStringSize(text, scale);
      font.render(text, [0.16 - tw / 2, y + h / 2 - th / 2], scale);
    } else if (this.lastPickPos !== null && countdown <= 0) {
      const alpha = 1 - sincePick * 0.005;
      if (alpha > 0.1) {
        setSelectedColor(alpha);
        gl.pushMatrix();
        gl.translate(0.1, y + 0.000005 * sincePick ** 2, 0);
        gl.rotate(Math.sin(this.lastPickPos) * 25, 0, 0, 1);
        font.render(_("Missed!"), [0, 0]);
        gl.popMatrix();
      }
    }

    // The streak balls
    if (player.streak >= 30) gl.color(0.5, 0.5, 1);
    else if (player.streak >= 20) gl.color(1, 1, 0.5);
    else if (player.streak >= 10) gl.color(1, 0.5, 0.5);
    else gl.color(0.5, 1, 0.5);
    const s = (Math.min(39, player.streak) % 10) + 1;
    font.render(BALL2.repeat(s) + BALL1.repeat(10 - s), [0.67, y + h * 1.3], 0.0011);

    if (!done) {
      this.renderMultiplier();
      if (song.info.tutorial) this.renderScript();
    }
  }

  private renderMultiplier() {
    const { period } = this.song;
    const diff = this.lastMultTime === null ? 0 : this.getSongPosition() - this.lastMultTime;
    if (diff <= 0 || diff >= period * 2) return;
    const m = this.player.getScoreMultiplier();
    const fx = this.player.streak >= 40 || m === 1 ? undefined : this.fx[m];
    const c = !fx ? [1, 1, 1] : m === 2 ? [1, 0.5, 0.5] : m === 3 ? [1, 1, 0.5] : [0.5, 0.5, 1];

    // Flash the screen
    const { left, right } = this.engine.view;
    let f = (1 - Math.abs(period - diff) / period) ** 2;
    gl.begin("triangle_strip");
    gl.color(c[0], c[1], c[2], f - 0.5);
    gl.vertex(left, 0);
    gl.vertex(right, 0);
    gl.color(c[0], c[1], c[2], (f - 0.5) * 0.25);
    gl.vertex(left, 1);
    gl.vertex(right, 1);
    gl.end();
    if (!fx) return;

    const [w, h] = fx.texture.pixelSize.map((s) => s * 0.002);
    gl.pushMatrix();
    gl.enable("texture");
    gl.bindTexture(fx.texture);
    gl.translate(0.5, 0.15, 0);
    gl.blendFunc("src_alpha", "one");
    f = 0.5 + 0.5 * (diff / period) ** 3;
    gl.color(1, 1, 1, Math.min(1, 2 - f));
    gl.begin("triangle_strip");
    gl.texCoord(0, 0); gl.vertex(-w * f, -h * f);
    gl.texCoord(1, 0); gl.vertex(w * f, -h * f);
    gl.texCoord(0, 1); gl.vertex(-w * f, h * f);
    gl.texCoord(1, 1); gl.vertex(w * f, h * f);
    gl.end();
    gl.blendFunc("src_alpha", "one_minus_src_alpha");
    gl.disable("texture");
    gl.popMatrix();
  }

  /** The tutorial's pictures and captions. */
  private renderScript() {
    const { font } = this.engine.data;
    const { width: w, height: h } = this.engine.view.geometry;
    const pos = this.getSongPosition(), { period } = this.song;
    gl.color(1, 1, 1);
    for (const { time, event } of this.song.track.getEvents(pos - period * 2, pos + period * 4)) {
      if (event instanceof Note || pos < time || pos > time + event.length) continue;
      if (event instanceof PictureEvent) {
        const picture = this.pictures.get(event.fileName);
        if (!picture) continue;
        const fade = (t: number) => Math.min(1, Math.abs(t) / 500);
        const f = (1 - fade(pos - time) * fade(pos - time - event.length)) ** 2;
        picture.transform.reset();
        picture.transform.translate(w / 2, ((f * -2 + 1) * h) / 2);
        picture.transform.scale(1, -1);
        picture.draw();
      } else if (event instanceof TextEvent) {
        const text = _(event.text);
        font.render(text, [0.5 - font.getStringSize(text)[0] / 2, 0.67]);
      }
    }
  }
}
