# Run by record.py: screens other than gameplay. Only freely licensed songs are visible here.
import shutil, Editor

songs = os.path.join(root, "data", "songs")
for s in LOCAL: shutil.move(os.path.join(songs, s), os.path.join(root, s))

def makeSong(path, name, artist, color, label = None):
  os.makedirs(path)
  for fn in ("notes.mid", "guitar.ogg", "song.ogg"): shutil.copy(os.path.join(synthDir, fn), path)
  f = open(os.path.join(path, "song.ini"), "w")
  f.write("[song]\nname = %s\nartist = %s\n%s" % (name, artist, color and "cassettecolor = %s\n" % color or "")); f.close()
  if label: shutil.copy(os.path.join(root, "data", label), os.path.join(path, "label.png"))
makeSong(os.path.join(songs, "alpha"), "Alpha Song With A Rather Long Name", "Zed", None, "star1.png")
makeSong(os.path.join(songs, "beta"), "Beta", "Yak and the Band", "#f80")
makeSong(os.path.join(songs, "pack", "gamma"), "Gamma", "Xi", "#123456")

ui = {}
K  = pygame
def steps(layer, n, dt = DT):
  for i in range(n): Clock.now += dt; layer.run(dt)
def press(layer, *keys):
  for k in keys:
    if isinstance(k, tuple): layer.keyPressed(*k)
    else: layer.keyPressed(k, u"\0")
def shot(name, layer, visibility = 1.0, top = True):
  def go():
    for l in (isinstance(layer, list) and layer or [layer]): l.render(visibility, top)
  ui[name] = {"visibility": visibility, "items": draw(go)}

resetConfig(); config.config.set("player", "difficulty", "1"); Theme.open(Config.load(engine.resource.fileName("theme.ini")))
GL.S.reset(); random.seed(1); Clock.now = 0.0
class NoMenus: pass

# --- main menu and plain menus
m = MainMenu.MainMenu(engine)
shot("mainMenu-t0", [m, m.menu])
steps(m, 40); steps(m.menu, 40)
shot("mainMenu-fade", [m, m.menu], .6)
press(m.menu, K.K_DOWN, K.K_DOWN); steps(m, 400); steps(m.menu, 33)
shot("mainMenu-sel2", [m, m.menu])
press(m.menu, K.K_UP, K.K_UP, K.K_UP)
shot("mainMenu-wrap", [m, m.menu])

log = []
values = Menu.Menu(engine, [("Choice %d" % i, lambda i = i: log.append(i)) for i in range(9)] +
                           [(("Level", 1, ["Low", "Medium", "High"]), lambda v: log.append(v))], fadeScreen = True)
shot("menu-long-top", values, .9)
press(values, *([K.K_DOWN] * 7)); steps(values, 11)
shot("menu-long-scrolled", values)
press(values, K.K_DOWN, K.K_DOWN, K.K_RIGHT, K.K_RIGHT, K.K_LEFT)
shot("menu-values", values)
press(values, K.K_RETURN, K.K_UP, K.K_F1)
ui["menu-log"] = {"log": log}

# --- dialogs
d = Dialogs.GetText(engine, "Enter a name for the song that is long enough to wrap around", "abc")
press(d, (ord("x"), u"x"), (K.K_BACKSPACE, u"\x08"), (ord("y"), u"y")); steps(d, 5)
shot("getText", d); shot("getText-fade", d, .5); steps(d, 40); shot("getText-nocursor", d)
d = Dialogs.GetKey(engine, "Press a key for 'Pick' or Escape to cancel.", K.K_F3)
shot("getKey", d)
d = Dialogs.LoadingScreen(engine, lambda: False, "Loading...")
shot("loading", d); shot("loading-fade", d, .7)
d = Dialogs.MessageScreen(engine, "Settings saved. Please restart the game to activate the new settings.")
shot("message", d); shot("message-fade", d, .8)
d = Dialogs.KeyTester(engine, "Play with the keys and press Escape when you're done.")
press(d, K.K_F2, K.K_F4, K.K_RETURN); shot("keyTester", d)
d = Dialogs.ItemChooser(engine, [Song.difficulties[i] for i in (3, 2, 1, 0)], selected = Song.difficulties[1], prompt = "Choose a difficulty:")
steps(d, 100); shot("itemChooser", [d, d.menu]); shot("itemChooser-fade", [d, d.menu], .5)
song = Song.loadSong(engine, "synthetic")
d = Dialogs.BpmEstimator(engine, song, "Tap the Space bar to the beat of the song.")
d.shown()
for i in range(15): steps(d, 37 + i % 3); press(d, K.K_SPACE)
shot("bpm", d); ui["bpm"]["bpm"] = d.bpm
d.hidden()

# --- song chooser
d = Dialogs.SongChooser(engine, "Choose a Song", selectedSong = "beta", selectedLibrary = "songs")
ui["chooser-items"] = {"items": [], "list": [[i.name, isinstance(i, Song.LibraryInfo) and i.songCount or 0] for i in d.items], "selected": d.selectedIndex}
shot("chooser-t0", d)
steps(d, 200); shot("chooser-settled", d); shot("chooser-fade", d, .7)
press(d, K.K_DOWN); steps(d, 6); shot("chooser-moving", d)
press(d, K.K_UP, K.K_UP); steps(d, 200); shot("chooser-label", d)
press(d, K.K_UP); steps(d, 200); shot("chooser-library", d)
press(d, (ord("s"), u"s"), (ord("y"), u"y")); steps(d, 200); shot("chooser-filter", d)
press(d, (ord("q"), u"q")); shot("chooser-notfound", d)
press(d, *([(K.K_BACKSPACE, u"\x08")] * 3))
press(d, K.K_TAB); steps(d, 30); shot("chooser-compact", d)
press(d, K.K_HOME); shot("chooser-compact-artist", d)

# high scores shown in the chooser and the results screen
info = Song.loadSongInfo(engine, "synthetic")
for s in ((500, 3, "Ann"), (9000, 5, "Bob"), (700, 2, "Cy")): info.addHighscore(Song.difficulties[1], *s)
info.save()
d = Dialogs.SongChooser(engine, "Choose a Song", selectedSong = "synthetic", selectedLibrary = "songs")
steps(d, 200); shot("chooser-scores", d)

# --- results
def results(score, hit, streak):
  session = FakeSession(); p = session.world.player
  p.score, p.notesHit, p.longestStreak = score, hit, streak
  return GameResultsScene.GameResultsSceneClient(engine, 1, session, libraryName = "songs", songName = "synthetic")
d = results(12345, 88, 42)
ui["results-stats"] = {"items": [], "stars": d.stars, "accuracy": d.accuracy}
steps(d, 40); shot("results-500ms", d)
steps(d, 60); shot("results-1250ms", d)
steps(d, 300); shot("results-5000ms", d); shot("results-fade", d, .4)
Dialogs.getText = lambda e, prompt, text: (ui.__setitem__("results-prompt", {"items": [], "prompt": prompt, "text": text}), "Dee")[1]
press(d, K.K_RETURN); shot("results-scores", [d, d.menu])
ui["results-scores"]["index"] = d.highscoreIndex

# --- credits
d = Credits.Credits(engine)
for n in (20, 400, 700, 900): steps(d, n); shot("credits-%d" % n, d)
shot("credits-fade", d, .5)

# --- editor
# Page Up and Down step through difficulties.values(). The game ran on CPython 2, where that is in order
# of the small integer keys; PyPy keeps the order of the literal in Song.py instead.
class CPythonOrder(dict):
  def values(self): return [self[k] for k in sorted(self)]
Editor.difficulties = CPythonOrder(Editor.difficulties)
class Ed(Editor.Editor):
  def shown(self): pass
e = Ed(engine, songName = "synthetic")
e.song = Song.loadSong(engine, "synthetic", seekable = True)
steps(e, 1); shot("editor-t0", e)
script = [(K.K_RIGHT, 1, 30), (K.K_RIGHT, 0, 10), (K.K_DOWN, 1, 1), (K.K_DOWN, 0, 1), (K.K_RETURN, 1, 1), (K.K_RIGHT, 1, 40), (K.K_RIGHT, 0, 2),
          (K.K_RETURN, 0, 20), (K.K_F2, 1, 1), (K.K_F4, 1, 1), (K.K_RETURN, 1, 3), (K.K_RETURN, 0, 1), (K.K_F4, 0, 1), (K.K_F2, 0, 5),
          (K.K_RIGHT, 1, 2), (K.K_RIGHT, 0, 20), (K.K_DELETE, 1, 1), (K.K_LEFT, 1, 25), (K.K_LEFT, 0, 12)]
trace = []
for k, down, n in script:
  if down: e.keyPressed(k, u"\0")
  else:    e.keyReleased(k)
  steps(e, n)
  trace.append([e.pos, e.snapPos, e.scrollPos, e.guitar.selectedString, int(e.modified)])
shot("editor-edited", e)
ui["editor-edited"].update(script = script, trace = trace, notes = sorted([[t, n.number, n.length] for t, n in e.song.track.getAllEvents() if isinstance(n, Song.Note)]))
press(e, K.K_PAGEDOWN); shot("editor-pagedown", e)
ui["editor-pagedown"]["difficulty"] = e.song.difficulty.id

write("ui.json", ui)
