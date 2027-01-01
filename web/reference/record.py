# -*- coding: utf-8 -*-
"""
Runs the ORIGINAL Frets on Fire code (Python 2) with stubbed GL/pygame and records
what it does, as JSON fixtures for the web port's tests. See run.sh.

  pypy record.py <copy of original tree> <public fixture dir> <local fixture dir>
"""
import sys, os, json, struct, random, math, binascii

root, outDir, localDir = [os.path.abspath(p) for p in sys.argv[1:4]]
here = os.path.dirname(os.path.abspath(__file__))
sys.argv = sys.argv[:1]
sys.path[:0] = [os.path.join(here, "stubs"), os.path.join(root, "src")]
os.chdir(os.path.join(root, "src"))

import types
import OpenGL.GL as GL
for _m in ("ARB", "ARB.multisample"): sys.modules["OpenGL.GL." + _m] = types.ModuleType("OpenGL.GL." + _m)
import pygame
from pygame import Clock

import Config, Texture

# --- textures: only the name and size matter
def _loadFile(self, name):
  f = open(name, "rb"); d = f.read(24); f.close()
  self.name      = os.path.abspath(name).split("/data/")[-1]
  self.pixelSize = struct.unpack(">II", d[16:24])
  self.size      = (1.0, 1.0)
def _bind(self, glTarget = None): GL.glBindTexture(0, self.name)
def _init(self, name = None, target = None):
  self.name = name
  if name: self.loadFile(name)
Texture.Texture.__init__ = _init
Texture.Texture.loadFile = _loadFile
Texture.Texture.bind     = _bind
if hasattr(Texture.Texture, "__del__"): del Texture.Texture.__del__

import GameEngine, Engine, View, Input, Resource, Data, Svg, Theme, Mod, Audio, Player, Song
import Dialogs, Menu, Mesh, Guitar, GuitarScene, GameResultsScene, MainMenu, Credits, Settings, SongChoosingScene, Stage

config = Config.load("fretsonfire.ini", setAsDefault = True)
W, H = 640, 480

# --- events in a stable order (the original iterates over a set)
_getEvents = Song.Track.getEvents
def _sortedEvents(self, a, b):
  return sorted(_getEvents(self, a, b), key = lambda e: (e[0], getattr(e[1], "number", -1), e[1].length))
Song.Track.getEvents = _sortedEvents

# --- meshes are recorded as one item with their matrix and colour
_meshRender = Mesh.Mesh.render
_meshInit   = Mesh.Mesh.__init__
def _meshInit2(self, fileName):
  _meshInit(self, fileName); self.fileName = os.path.basename(fileName)
def _meshItem(self, name = None):
  GL.S.out.append(dict(GL.stateOf(), mesh = self.fileName, node = name, color = list(GL.S.color), m = GL.mvp(),
                       mv = list(GL.S.stacks[GL.GL_MODELVIEW][-1]), normalize = int(bool(GL.S.enabled.get(GL.GL_NORMALIZE)))))
  GL.glDisable(GL.GL_LIGHTING)
  for i in range(8): GL.glDisable(GL.GL_LIGHT0 + i)
Mesh.Mesh.__init__ = _meshInit2
Mesh.Mesh.render   = _meshItem

class FakeFont:
  """Fixed, made-up glyph metrics that the port's test font shares."""
  def __init__(self, name, height): self.name, self.h = name, height
  def width(self, ch): return 10 + ord(ch) % 7
  def getStringSize(self, s, scale = 0.002):
    return (sum(self.width(c) for c in s) * scale, (s and self.h or 0) * scale)
  def getHeight(self): return self.h
  def getLineSpacing(self): return self.h
  def render(self, text, pos = (0, 0), direction = (1, 0), scale = 0.002):
    m = GL.mvp()
    p = [GL._xf(m, [pos[0] + dx, pos[1] + dy, 0.0, 1.0])[:2] for dx, dy in ((0, 0), (1, 0), (0, 1))]
    GL.S.out.append({"text": unicode(text), "font": self.name, "scale": scale, "p": p, "color": list(GL.S.color)})

class FakeInput:
  def __init__(self): self.controls = Player.Controls(); self.listeners = []; self.priority = []
  def addKeyListener(self, l, priority = False):
    q = priority and self.priority or self.listeners
    if l not in q: q.append(l)
  def removeKeyListener(self, l):
    for q in (self.priority, self.listeners):
      if l in q: q.remove(l)
  def enableKeyRepeat(self): pass
  def disableKeyRepeat(self): pass
  def reloadControls(self): self.controls = Player.Controls()

class FakeTimer(object):
  time = property(lambda s: Clock.now)

class SyncResource(Resource.Resource):
  def load(self, target = None, name = None, function = lambda: None, synch = False, onLoad = None):
    r = function()
    if target is not None and name: setattr(target, name, r)
    if onLoad: onLoad(r)
    class Done:
      exception = None
      def cancel(self): pass
      def isAlive(self): return False
    return synch and r or Done()

class FakeVideo:
  fullscreen = False
  def getVideoModes(self): return [(640, 480)]

class FakeEngine:
  def __init__(self):
    self.config   = config
    self.timer    = FakeTimer()
    self.audio    = Audio.Audio()
    self.video    = FakeVideo()
    self.input    = FakeInput()
    self.svg      = Svg.SvgContext((0, 0, W, H))
    self.view     = View.View(self, (0, 0, W, H))
    self.resource = SyncResource(os.path.join(root, "data"))
    Mod.init(self)
    Theme.open(Config.load(self.resource.fileName("theme.ini")))
    _customize = Data.Data.customizeFont
    Data.Font = lambda fileName, size, **a: FakeFont({22: "font", 108: "bigFont"}[size], 30)
    Data.Data.customizeFont = lambda s, f: None
    self.data     = Data.Data(self.resource, self.svg)
  def loadSvgDrawing(self, target, name, fileName, textureSize = None):
    return self.data.loadSvgDrawing(target, name, fileName, textureSize)
  def addTask(self, *a, **k): pass
  def removeTask(self, *a): pass
  def collectGarbage(self): pass
  def boostBackgroundThreads(self, b): pass
  def stopServer(self): pass
  def isServerRunning(self): return False
  def quit(self): pass

Dialogs.showLoadingScreen = lambda *a, **k: True
Dialogs.showMessage       = lambda *a, **k: None

class FakeWorld:
  def __init__(self): self.player = Player.Player(1, "Player"); self.players = [self.player]; self.log = []
  def getLocalPlayer(self): return self.player
  def finishGame(self): self.log.append(["finishGame"])
  def deleteScene(self, s): pass
  def createScene(self, name, **a): self.log.append([name])
class FakeSession:
  id = 1
  def __init__(self): self.world = FakeWorld()
  def sendMessage(self, m): pass

def setConfig(**k):
  for key, v in k.items():
    section, option = key.split("__")
    config.config.set(section, option, str(v))   # without writing the file

DEFAULTS = dict(audio__delay = 0, game__tapping = True, game__leftymode = False, player__name = "Player",
                game__compactlist = False, game__autopreview = False, game__artistsort = False,
                audio__guitarvol = 1.0, audio__songvol = 1.0, audio__rhythmvol = 1.0, audio__screwupvol = 0.25)
def resetConfig(**k): setConfig(**dict(DEFAULTS, **k))

DT = 12.5
engine = FakeEngine()

# ------------------------------------------------------------------ output
def rnd(x):
  if isinstance(x, float):
    r = round(x, 5); return 0.0 if r == 0 else (int(r) if r == int(r) and abs(r) < 1e9 else r)
  if isinstance(x, dict): return dict((k, rnd(v)) for k, v in x.items())
  if isinstance(x, (list, tuple)): return [rnd(v) for v in x]
  return x
def write(name, data, local = False):
  p = os.path.join(local and localDir or outDir, name)
  f = open(p, "w"); json.dump(rnd(data), f, separators = (",", ":"), sort_keys = True); f.write("\n"); f.close()
  print "%-34s %8d bytes" % (name, os.path.getsize(p))
def draw(fn):
  GL.begin_recording(); fn(); return GL.recorded()

# ------------------------------------------------------------------ synthetic song
def vlq(n):
  out = [n & 127]; n >>= 7
  while n: out.insert(0, (n & 127) | 128); n >>= 7
  return "".join(map(chr, out))

def makeSynthetic():
  """A chart that covers tempo changes, chords, sustains, hammer-ons, repeats and overlaps."""
  r = random.Random(4242)
  ev = []
  for t, bpm in ((0, 120), (16 * 480, 151.3), (40 * 480, 92)): ev.append((t, 0, "\xff\x51\x03" + struct.pack(">I", int(6e7 / bpm))[1:]))
  for diff, base in enumerate((0x60, 0x54, 0x48, 0x3c)):
    t, prev = 480, None
    while t < 70 * 480:
      kind = r.random()
      step = r.choice([120, 160, 240, 480]) if kind < .6 else r.choice([240, 480, 960])
      frets = r.sample(range(5), 2 if kind > .8 else (3 if kind > .96 else 1))
      if kind > .5 and prev is not None and kind < .6: frets = prev
      length = r.choice([60, step - 60, step, step]) if kind < .8 else max(60, step - r.choice([0, 30, 120]))
      vel = r.random() < .1 and 127 or 100
      for f in frets:
        ev.append((t, 2, "\x90" + chr(base + f) + chr(vel)))
        ev.append((t + length, 1, ("\x80" + chr(base + f) + "\x40") if r.random() < .5 else ("\x90" + chr(base + f) + "\x00")))
      prev = frets; t += step
  ev.sort(key = lambda e: (e[0], e[1]))
  body, last = "", 0
  for t, _, d in ev: body += vlq(t - last) + d; last = t
  body += "\x00\xff\x2f\x00"
  return "MThd" + struct.pack(">IHHH", 6, 0, 1, 480) + "MTrk" + struct.pack(">I", len(body)) + body

synthDir = os.path.join(root, "data", "songs", "synthetic")
if not os.path.isdir(synthDir): os.makedirs(synthDir)
mid = makeSynthetic()
for name, data in (("notes.mid", mid), ("song.ini", "[song]\nname = Synthetic\nartist = Test\ndelay = 20\ncassettecolor = #44aaff\n"), ("guitar.ogg", ""), ("song.ogg", "")):
  f = open(os.path.join(synthDir, name), "wb"); f.write(data); f.close()
f = open(os.path.join(outDir, "synthetic.mid"), "wb"); f.write(mid); f.close()

# ------------------------------------------------------------------ charts
def eventList(track):
  out = []
  for time, e in track.getAllEvents():
    if   isinstance(e, Song.Note):         out.append([time, "note", e.number, e.length, int(e.special), int(e.tappable)])
    elif isinstance(e, Song.Tempo):        out.append([time, "tempo", e.bpm])
    elif isinstance(e, Song.TextEvent):    out.append([time, "text", e.text, e.length])
    elif isinstance(e, Song.PictureEvent): out.append([time, "pic", e.fileName, e.length])
  return out

class Out:
  def __init__(self): self.d = ""
  def write(self, s): self.d += s

def chart(name):
  song = Song.loadSong(engine, name)
  info = song.info
  out  = Out()
  import midi
  try:
    Song.MidiWriter(song, midi.MidiOutFile(out)).write()
    written = binascii.hexlify(out.d)
  except Exception, e:
    written = "error: %r" % e
  probes = []
  r = random.Random(7)
  for i in range(60):
    a = r.uniform(-500, 60000); b = a + r.choice([-1, 1]) * r.uniform(0, 900)
    probes.append([a, b, sorted([[t, e.number] for t, e in _getEvents(song.tracks[0], a, b) if isinstance(e, Song.Note)])])
  return {"name": info.name, "artist": info.artist, "delay": info.delay, "bpm": song.bpm, "period": song.period,
          "difficulties": [d.id for d in info.difficulties], "tracks": [eventList(t) for t in song.tracks],
          "written": written, "probes": probes}

resetConfig()
LOCAL = ("defy", "bangbang", "twibmpg")
for s in ("tutorial", "synthetic") + LOCAL:
  write("chart-%s.json" % s, chart(s), local = s in LOCAL)

# ------------------------------------------------------------------ gameplay traces
FRETS = [pygame.K_F1, pygame.K_F2, pygame.K_F3, pygame.K_F4, pygame.K_F5]

def humanInput(song, seed, skill, offset):
  """A seeded, imperfect player. Returns [frame, key, down] sorted by frame."""
  r = random.Random(seed)
  chords = {}
  for t, e in song.track.getAllEvents():
    if isinstance(e, Song.Note): chords.setdefault(t, []).append(e)
  ev, held = [], set()
  times = sorted(chords)
  fr = lambda ms: max(1, int(round(ms / DT)))
  for i, t in enumerate(times):
    need = set(e.number for e in chords[t]); length = max(e.length for e in chords[t])
    tap  = all(e.tappable for e in chords[t])
    when = offset + t + r.gauss(0, 35 * (1.2 - skill))
    if r.random() > skill: need = set(r.sample(range(5), r.choice([0, 1, 1, 2])))
    early = when - r.uniform(5, 60)
    if r.random() < .08: early = when + r.uniform(0, 25)           # frets after the pick (the 30 ms grace)
    for f in held - need: ev.append((fr(early), 0, FRETS[f], 0))
    for f in need - held: ev.append((fr(early), 1, FRETS[f], 1))
    held = need
    if r.random() < .06: continue                                  # forgot to pick
    if tap and r.random() < .7: pass                               # hammer-on
    else:
      ev.append((fr(when), 2, pygame.K_RETURN, 1)); ev.append((fr(when) + 2, 3, pygame.K_RETURN, 0))
    nextT = i + 1 < len(times) and offset + times[i + 1] or 1e12
    release = offset + t + length * r.choice([.3, .7, 1, 1, 1.05])
    if length > 300 and release < nextT - 80:
      for f in held: ev.append((fr(release), 4, FRETS[f], 0))
      held = set()
  ev.sort(key = lambda e: (e[0], e[1]))
  return [[e[0], e[2], e[3]] for e in ev]

def play(songName, difficulty, seed = 1, skill = .9, autoPlay = False, renderAt = (), maxFrames = 10 ** 9, **cfg):
  resetConfig(**cfg)
  Clock.now = 0.0
  Theme.open(Config.load(engine.resource.fileName("theme.ini")))
  config.config.set("player", "difficulty", str(difficulty))
  GL.S.reset(); random.seed(1)
  pygame.mixer.music.length = 1e9
  session = FakeSession()
  volumes = []
  scene   = GuitarScene.GuitarSceneClient(engine, 1, session, libraryName = "songs", songName = songName)
  scene.addPlayer(session.world.player)
  player  = session.world.player
  song    = scene.song
  base    = song.setGuitarVolume
  def setGuitarVolume(v): volumes.append(v); base(v)
  song.setGuitarVolume = setGuitarVolume
  lastNote = max([t + e.length for t, e in song.track.getAllEvents() if isinstance(e, Song.Note)])
  pygame.mixer.music.length = lastNote + 1500
  offset  = 8 * song.period + scene.delay
  if autoPlay: scene.autoPlay = True; events = []
  else: events = humanInput(song, seed, skill, offset)
  changes, renders, extras, last, i, frame = [], [], [], None, 0, 0
  Clock.log[:] = []
  while not scene.done and frame < maxFrames:
    frame += 1; Clock.now += DT
    while i < len(events) and events[i][0] <= frame:
      _, k, down = events[i]; i += 1
      if down: scene.keyPressed(k, u"\0")
      else:    scene.keyReleased(k)
    scene.run(DT)
    cur = [int(player.score), player.streak, player.notesHit, player.longestStreak, volumes and volumes[-1] or 0, len(scene.guitar.playedNotes)]
    if cur != last: changes.append([frame] + cur); last = cur
    if scene.done: break
    if frame % 97 == 0: extras.append([frame, scene.getSongPosition(), scene.getExtraScoreForCurrentlyPlayedNotes(), scene.guitar.currentBpm, scene.guitar.lastBpmChange])
    vis = frame <= 60 and frame / 60.0 or 1.0
    if frame in renderAt: renders.append({"frame": frame, "visibility": vis, "items": draw(lambda: scene.render(vis, True))})
  misses = [t for t in Clock.log if t[1] == "play" and "fiba" in t[2]]
  notes  = len([1 for t, e in song.track.getAllEvents() if isinstance(e, Song.Note)])
  f = float(player.notesHit) / notes
  return {"song": songName, "difficulty": difficulty, "config": cfg, "autoPlay": autoPlay, "dt": DT, "musicLength": lastNote + 1500,
          "events": events, "changes": changes, "extras": extras, "renders": renders, "frames": frame,
          "misses": [int(round(t[0] / DT)) for t in misses], "next": session.world.log, "delay": scene.delay,
          "final": {"score": int(player.score), "notesHit": player.notesHit, "longestStreak": player.longestStreak, "notes": notes,
                    "stars": int(5.0 * (f + .05)), "accuracy": int(100.0 * f)}}

R = (20, 60, 200, 400, 520, 700, 900, 1400, 2200, 3000)
runs = [
  ("tutorial-auto",     dict(songName = "tutorial", difficulty = 1, autoPlay = True)),
  ("tutorial-human",    dict(songName = "tutorial", difficulty = 1, seed = 3, skill = .93, renderAt = R + (5200, 7300, 9000))),
  ("synthetic-0",       dict(songName = "synthetic", difficulty = 0, seed = 11, skill = .95, renderAt = R)),
  ("synthetic-1",       dict(songName = "synthetic", difficulty = 1, seed = 12, skill = .8)),
  ("synthetic-2-delay", dict(songName = "synthetic", difficulty = 2, seed = 13, skill = 1.0, audio__delay = 100)),
  ("synthetic-3-notap", dict(songName = "synthetic", difficulty = 3, seed = 14, skill = .97, game__tapping = False)),
  ("synthetic-lefty",   dict(songName = "synthetic", difficulty = 0, seed = 15, skill = .9, game__leftymode = True, renderAt = (700, 1400), maxFrames = 1500)),
  ("synthetic-auto",    dict(songName = "synthetic", difficulty = 0, autoPlay = True)),
  ("defy-human",        dict(songName = "defy", difficulty = 0, seed = 21, skill = .96)),
  ("bangbang-human",    dict(songName = "bangbang", difficulty = 1, seed = 22, skill = .94)),
  ("twibmpg-human",     dict(songName = "twibmpg", difficulty = 0, seed = 23, skill = .97)),
]
for name, k in runs:
  d = play(**k)
  write("play-%s.json" % name, d, local = k["songName"] in LOCAL)
  print "   ", d["final"], "frames", d["frames"], "misses", len(d["misses"])

# ------------------------------------------------------------------ meshes, with real vertices and lighting
GL.S.reset()
Mesh.Mesh.render = _meshRender
meshes = {}
for fileName, nodes in (("note.dae", ("Mesh", "Mesh_001", "Mesh_002", "Mesh_003")), ("key.dae", (None,)), ("cassette.dae", ("Mesh", "Mesh_001")),
                        ("label.dae", ("Mesh_001",)), ("library.dae", ("Mesh", "Mesh_001")), ("library_label.dae", (None,))):
  for node in nodes:
    m = Mesh.Mesh(engine.resource.fileName(fileName))
    GL.S.reset()
    GL.glMatrixMode(GL.GL_MODELVIEW); GL.glLoadIdentity(); GL.glTranslatef(.3, -.2, -5); GL.glRotatef(37, .2, 1, .4)
    GL.glColor4f(.8, .5, .2, 1)
    if fileName.startswith("library"): GL.glEnable(GL.GL_NORMALIZE)
    prims = draw(lambda: m.render(node))
    # Fan-triangulate so that the order matches the port's converter
    tris = []
    for p in prims:
      assert p["mode"] in ("polygon", "triangles"), p["mode"]
      v = p["v"]
      if p["mode"] == "triangles": tris += v
      else:
        for i in range(1, len(v) - 1): tris += [v[0], v[i], v[i + 1]]
    meshes["%s/%s" % (fileName, node or "*")] = {"count": len(tris), "sample": tris[::max(1, len(tris) // 90)], "step": max(1, len(tris) // 90)}
write("meshes.json", meshes)
Mesh.Mesh.render = _meshItem

execfile(os.path.join(here, "record_ui.py"))
