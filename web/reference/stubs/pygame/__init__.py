"""A pygame stand-in driven by a fake clock; it logs what the game plays instead of making sound."""
import sys

class Clock:
  now = 0.0           # milliseconds
  log = []            # (time, event, ...) audio log

K_BACKSPACE, K_TAB, K_RETURN, K_ESCAPE, K_SPACE, K_DELETE = 8, 9, 13, 27, 32, 127
K_UP, K_DOWN, K_RIGHT, K_LEFT, K_HOME, K_END, K_PAGEUP, K_PAGEDOWN = 273, 274, 275, 276, 278, 279, 280, 281
for _i in range(1, 16): globals()["K_F%d" % _i] = 281 + _i
K_RSHIFT, K_LSHIFT, K_LALT = 303, 304, 308
for _c in "abcdefghijklmnopqrstuvwxyz0123456789": globals()["K_" + _c] = ord(_c)
USEREVENT, KEYDOWN, KEYUP, MOUSEMOTION, MOUSEBUTTONDOWN, MOUSEBUTTONUP, VIDEORESIZE, QUIT = range(24, 32)
SRCALPHA = 1
OPENGL = DOUBLEBUF = HWPALETTE = HWSURFACE = FULLSCREEN = RESIZABLE = 0
_keyNames = {13: "return", 27: "escape", 32: "space", 273: "up", 274: "down", 275: "right", 276: "left", 303: "right shift"}

class _NS(object): pass
time = _NS(); time.get_ticks = lambda: Clock.now; time.wait = lambda n: None
key = _NS()
key.name = lambda k: _keyNames.get(k) or ("f%d" % (k - 281) if 282 <= k <= 296 else chr(k))
key.set_repeat = lambda *a: None
mouse = _NS(); font = _NS(); font.init = lambda: None

class _Sound(object):
  def __init__(self, name): self.name = str(name).replace("\\", "/").split("/data/")[-1]; self.volume = 1.0
  def play(self, loops = 0): Clock.log.append((Clock.now, "play", self.name, loops))
  def stop(self): Clock.log.append((Clock.now, "stop", self.name))
  def set_volume(self, v): self.volume = v; Clock.log.append((Clock.now, "volume", self.name, v))
  def fadeout(self, t): Clock.log.append((Clock.now, "fadeout", self.name, t))

class _Channel(object):
  def __init__(self, id): self.id = id
  def play(self, s): Clock.log.append((Clock.now, "play", s.name, 0))
  def stop(self): pass
  def set_volume(self, v): Clock.log.append((Clock.now, "channelVolume", self.id, v))
  def fadeout(self, t): pass

class _Music(object):
  length = 1e9
  def __init__(self): self.start = None
  def load(self, name): self.name = str(name).replace("\\", "/").split("/data/")[-1]
  def play(self, loops = 0, pos = 0.0): self.start = Clock.now; Clock.log.append((Clock.now, "play", self.name, loops))
  def stop(self): self.start = None
  def rewind(self): pass
  def pause(self): pass
  def unpause(self): pass
  def set_volume(self, v): Clock.log.append((Clock.now, "volume", self.name, v))
  def fadeout(self, t): self.start = None
  def get_busy(self): return self.start is not None and Clock.now - self.start < self.length
  def get_pos(self): return -1 if self.start is None else Clock.now - self.start
  def set_endevent(self, e): pass

mixer = _NS()
mixer.music = _Music(); mixer.Sound = _Sound; mixer.Channel = _Channel
mixer.pre_init = mixer.init = mixer.quit = mixer.pause = mixer.unpause = lambda *a: None
mixer.get_num_channels = lambda: 8
