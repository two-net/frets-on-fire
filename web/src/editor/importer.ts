// Making a new song from sound files (original: Importer in src/Editor.py, createSong in src/Song.py).

import { _ } from "../engine/language.ts";
import type { Engine } from "../engine/types.ts";
import { pickFiles, type ImportTarget } from "../song/files.ts";
import { SongInfo, writeChart } from "../song/song.ts";
import { Track } from "../song/track.ts";
import type { SongFiles } from "../song/stores.ts";
import { getText, promptAction, showMessage, withLoading } from "../ui/dialogs.ts";

/** Asks for a name and the sound files. Returns the new song's id, or undefined if the player gave up. */
export async function createSong(engine: Engine, target: ImportTarget): Promise<string | undefined> {
  let name: string | null = "", id = "";
  for (;;) {
    name = await getText(engine, _("Enter a name for the song."), name ?? "");
    id = (name ?? "").replace(/[\\/]+/g, " ").trim();
    if (!name || !id) return undefined;
    if (!(await target.list()).includes(id)) break;
    await showMessage(engine, _("That song already exists."));
  }

  const pickSound = async (prompt: string) => {
    for (;;) {
      const files = await promptAction(engine, prompt, () => pickFiles(".ogg,audio/ogg"));
      if (!files?.length) return undefined;
      const data = new Uint8Array(await files[0].arrayBuffer());
      if (String.fromCharCode(...data.subarray(0, 4)) === "OggS") return data;
      await showMessage(engine, _("That file is not in Ogg format."));
    }
  };
  const guitar = await pickSound(_("Choose the Instrument Track (OGG format)."));
  if (!guitar) return undefined;
  const background = await pickSound(_("Choose the Background Track (OGG format) or press Escape to skip."));

  const info = new SongInfo();
  info.name = name;
  const files: SongFiles = {
    "guitar.ogg": guitar, ...(background && { "song.ogg": background }),
    "song.ini": new TextEncoder().encode(info.ini.toString()),
    "notes.mid": writeChart({ tracks: [new Track()], bpm: 0 }),
  };
  await withLoading(engine, target.save(id, files), _("Importing..."));
  return id;
}
