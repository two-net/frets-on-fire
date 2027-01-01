// High scores, kept in this browser (original: the highscore methods of SongInfo in src/Song.py).

import type { Store } from "../engine/config.ts";
import type { Difficulty } from "./song.ts";

export interface Score { score: number; stars: number; name: string }

export class HighScores {
  private all: Record<string, Record<string, Score[]>> = {};

  constructor(private readonly store: Store | null, private readonly key = "fretsonfire.scores") {
    try {
      const saved = JSON.parse(store?.getItem(key) ?? "{}");
      if (saved && typeof saved === "object") this.all = saved;
    } catch { /* unreadable: start afresh */ }
  }

  get(songId: string, difficulty: Difficulty): Score[] { return this.all[songId]?.[difficulty.id] ?? []; }

  isHighScore(songId: string, difficulty: Difficulty, score: number): boolean {
    const scores = this.get(songId, difficulty);
    return scores.length < 5 || score > scores[scores.length - 1].score;
  }

  /** Returns the place on the list, from 0, or -1 if it did not make it. */
  add(songId: string, difficulty: Difficulty, entry: Score): number {
    const scores = [...this.get(songId, difficulty), entry].sort((a, b) => b.score - a.score).slice(0, 5);
    (this.all[songId] ??= {})[difficulty.id] = scores;
    this.save();
    return scores.indexOf(entry);
  }
  remove(songId: string) { delete this.all[songId]; this.save(); }

  private save() {
    try { this.store?.setItem(this.key, JSON.stringify(this.all)); }
    catch { /* storage is full or blocked: keep them for this visit */ }
  }
}
