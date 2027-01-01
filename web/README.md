# Frets on Fire in the browser

A port of Frets on Fire 1.3.110 to TypeScript and WebGL 2. It reads sounds, songs and settings from the
original's `../data` folder and does not change anything there or in `../src`.

## Running it

Needs Node 22 or later.

    npm install
    npm run dev           # play while working on it, with all songs
    npm run build:local   # the same as files in dist-local/, for your own use only
    SOURCE_URL=https://... npm run build    # the version to publish, in dist/

`dist/` works from any static web server, in any folder. Sound and WebGL need `https://` or `localhost`.

### As a container

Pushing a tag like `web-1.0.0` makes `.github/workflows/ci.yml` test the game and publish it as
`ghcr.io/<owner>/<repository>:1.0.0` and `:latest`, for x86 and ARM servers. Its source link goes to that tag.

    docker run -d -p 8080:8080 ghcr.io/two-net/frets-on-fire

The web server in it speaks plain HTTP on port 8080, so put something in front that adds HTTPS.
To build it yourself, see the first lines of `Dockerfile`.

## What may be published

`../copying.txt` does not allow *Bang Bang, Mystery Man*, *Defy The Machine* and *This Week I've Been Mostly
Playing Guitar* to be passed on, and the two original fonts have unclear or foreign rights. So `npm run build`

- leaves them out, and uses the open fonts Risque, Metal Mania and (for Russian and Hebrew) Libertinus Serif;
- plays the menu music during the credits, where the original plays *Defy The Machine*;
- fails if any of those files is found in `dist/` after all (`scripts/check-public.mjs`);
- needs `SOURCE_URL`, the address where the source code of this version is published. The GPL requires that.

The Git repository leaves those songs and fonts out too, along with everything derived from them. The game works
without them. To have them in your own local builds, copy `default.ttf`, `title.ttf` and the folders `bangbang`,
`defy` and `twibmpg` from the original game's `data/` into this one, where Git ignores them.

Never publish `dist-local/`, or `tests/fixtures-local/`, which is derived from those songs. Subversion does not
read `.gitignore`, so leave the folders it lists out by hand when adding `web/` there.
The game is under the GPL, version 2 or later. The fallback sound decoder brings parts under the LGPL 3, so a
build as a whole is under version 3.

## Tests

    npm test            # logic and drawing, against recordings of the original. About a second.
    npm run typecheck
    npm run e2e         # plays the game in Chromium, Firefox and WebKit. About three minutes.

`npx playwright install` fetches the browsers. `INSTALLED=1` adds the Chrome and Edge on this computer as the
projects `chrome` and `msedge`, and `FIREFOX=<path of the program>` adds `installed-firefox`. The first two use recordings in `tests/fixtures`, made by running
the original Python code with a stand-in for OpenGL: what it drew, which notes it counted and the points it gave.
`reference/run.sh` makes them again; it needs PyPy 2.7.

## Finding your way around

| Folder | What | Original |
|---|---|---|
| `src/gl` | A small imitation of old OpenGL, fonts, models | `Font`, `Mesh`, `Svg`, `Texture` |
| `src/engine` | Main loop, input, settings, files and mods | `GameEngine`, `Input`, `Config`, `View`, `Mod` |
| `src/audio` | Sounds, and the clock that keeps notes in time | `Audio` |
| `src/song` | Charts, song folders, zip files, high scores | `Song`, `midi/` |
| `src/game` | Playing: neck, stage, scoring | `Guitar`, `Stage`, `GuitarScene`, `Player` |
| `src/ui`, `src/editor` | Menus, song picker, results, editor | `Menu`, `Dialogs`, `Editor`, ... |
| `src/touch` | Playing on a touch screen | new |
| `assets` | Pictures drawn from the SVGs at four times the size, models, translations | made by `npm run assets` |

`src/game.ts` decides which screen follows which.

## Differences from the original

- Frets are F1-F5 or 1-5. Text and menus keep their shape on wide screens.
- The A/V delay starts at 0, as the browser reports how late its sound is. Bluetooth headphones may still need some.
- Pausing also holds the count-in, and leaving the window pauses the song.
- Charts from later games work: the track called `PART GUITAR` is used if there is one.
- Your own songs are kept in the browser's database and never leave it. Clearing the site's data deletes them;
  the editor can export a song as a zip file.
- Gone: multiplayer, the Guitar Hero disc importer, and uploading scores to World Charts.
- The song editor needs a keyboard.
- In Hebrew, which only the tutorial is translated into, English words are no longer written backwards.

Two things look like mistakes but are not. The normals of the models are not unit length, because the original
did not correct them after scaling, and that decides how bright the notes and cassettes look. And the hit window
is shorter for early notes than for late ones, as in the original.
