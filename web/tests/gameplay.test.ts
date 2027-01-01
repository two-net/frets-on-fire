// Replays recorded games: the same key presses must give the same hits, scores and pictures.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GuitarScene } from "../src/game/guitarScene.ts";
import { Player } from "../src/game/player.ts";
import { Drawing } from "../src/gl/drawing.ts";
import { Ini } from "../src/engine/ini.ts";
import { PictureEvent } from "../src/song/track.ts";
import { clock, createEngine, dataDir, draw, expectDrawing, keyCode, pngSize } from "./harness.ts";

const files: [string, URL][] = [];
for (const dir of ["fixtures/", "fixtures-local/"]) {
  const url = new URL(dir, import.meta.url);
  if (existsSync(url)) for (const f of readdirSync(url)) if (f.startsWith("play-")) files.push([f.slice(5, -5), new URL(f, url)]);
}

describe.each(files)("game: %s", (_name, file) => {
  const want = JSON.parse(readFileSync(file, "utf8"));

  it("plays out exactly like the original", async () => {
    const engine = createEngine({ ...want.config, player__difficulty: want.difficulty });
    const song = await engine.songs.loadSong(want.song);
    engine.audio.length = want.musicLength;
    const pictures = new Map<string, Drawing>();
    for (const { event } of song.tracks[want.difficulty].allEvents) {
      if (!(event instanceof PictureEvent)) continue;
      const name = `songs/${want.song}/${event.fileName.replace(/\.svg$/, ".png")}`;
      pictures.set(event.fileName, new Drawing({ name, pixelSize: pngSize(new URL(name, dataDir)) }, engine.view.geometry));
    }
    const volumes: number[] = [];
    const setGuitarVolume = song.setGuitarVolume.bind(song);
    song.setGuitarVolume = (v) => { volumes.push(v); setGuitarVolume(v); };
    const player = new Player(engine.config);
    let finished = 0;
    const scene = new GuitarScene(engine, song, player, pictures, { onPause() {}, onFinished: () => void finished++, onMessage() {} });
    scene.autoPlay = want.autoPlay;
    expect(scene.delay).toBe(want.delay);

    const changes: number[][] = [], misses: number[] = [], extras: number[][] = [];
    const renders = new Map(want.renders.map((r: any) => [r.frame, r]));
    let last = "", frame = 0, next = 0, drawn = 0;
    while (!scene.done && frame < want.frames) {
      frame++;
      clock.now += want.dt;
      engine.sounds.length = 0;
      for (; next < want.events.length && want.events[next][0] <= frame; next++) {
        const [, key, down] = want.events[next];
        if (down) scene.keyPressed(keyCode(key)); else scene.keyReleased(keyCode(key));
      }
      scene.run(want.dt);
      for (const s of engine.sounds) if (s === "screwUp") misses.push(frame);
      const now = [Math.trunc(player.score), player.streak, player.notesHit, player.longestStreak, volumes.at(-1) ?? 0, scene.guitar.playedNotes.length];
      if (String(now) !== last) { changes.push([frame, ...now]); last = String(now); }
      if (scene.done) break;
      if (frame % 97 === 0) extras.push([frame, scene.getSongPosition(), scene.getExtraScore(), scene.guitar.currentBpm, scene.guitar.lastBpmChange]);
      const shot: any = renders.get(frame);
      if (shot) {
        expectDrawing(draw(engine, () => scene.render(shot.visibility), drawn === 0), shot.items, `frame ${frame}`);
        drawn++;
      }
    }

    expect(changes).toEqual(want.changes);
    expect(misses).toEqual(want.misses);
    expect(drawn).toBe(want.renders.length);
    extras.forEach((e, i) => e.forEach((v, k) => expect(Math.abs(v - want.extras[i][k]), `frame ${e[0]}, value ${k}`).toBeLessThan(2e-3)));
    expect(frame).toBe(want.frames);
    expect(finished).toBe(want.next.length);
    expect({ score: Math.trunc(player.score), notesHit: player.notesHit, longestStreak: player.longestStreak })
      .toEqual({ score: want.final.score, notesHit: want.final.notesHit, longestStreak: want.final.longestStreak });
  });
});

describe("song.ini files", () => {
  it("reads ConfigParser's dialect", () => {
    const ini = Ini.parse("\uFEFF; comment\n[Song]\nName = A: b = c\nartist: Me ; note\r\ncount=3\nlong = one\n  two\n");
    expect([ini.get("song", "name"), ini.get("song", "artist"), ini.get("song", "COUNT"), ini.get("song", "long")]).toEqual(["A: b = c", "Me", "3", "one\ntwo"]);
  });
});
