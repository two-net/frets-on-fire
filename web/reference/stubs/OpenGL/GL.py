"""
A software stand-in for the fixed-function OpenGL calls the original game makes.

It keeps the real matrix stacks and state, and records every primitive with its
vertices transformed to clip space, so the web port's drawing can be compared
against the original code without needing a GL context.
"""
import math as _math

_consts = """
GL_TRIANGLE_STRIP GL_TRIANGLES GL_QUADS GL_POLYGON GL_LINE_LOOP GL_LINES
GL_MODELVIEW GL_PROJECTION GL_TEXTURE GL_TEXTURE_2D GL_BLEND GL_DEPTH_TEST GL_LIGHTING
GL_LIGHT0 GL_LIGHT1 GL_LIGHT2 GL_LIGHT3 GL_LIGHT4 GL_LIGHT5 GL_LIGHT6 GL_LIGHT7
GL_COLOR_MATERIAL GL_NORMALIZE GL_CULL_FACE GL_SMOOTH GL_FLAT
GL_POSITION GL_AMBIENT GL_DIFFUSE GL_SPECULAR GL_SHININESS GL_FRONT_AND_BACK
GL_SRC_ALPHA GL_ONE_MINUS_SRC_ALPHA GL_ONE GL_ZERO GL_COMPILE
GL_VERTEX_ARRAY GL_COLOR_ARRAY GL_TEXTURE_COORD_ARRAY GL_FLOAT GL_VIEWPORT
GL_CURRENT_BIT GL_CURRENT_COLOR GL_ENABLE_BIT GL_TEXTURE_BIT GL_STENCIL_BUFFER_BIT
GL_TRANSFORM_BIT GL_COLOR_BUFFER_BIT GL_POLYGON_BIT GL_DEPTH_BUFFER_BIT
GL_REPEAT GL_CLAMP GL_TEXTURE_WRAP_S GL_TEXTURE_WRAP_T GL_LINEAR GL_LINEAR_MIPMAP_LINEAR
GL_TEXTURE_MIN_FILTER GL_TEXTURE_MAG_FILTER GL_MODULATE GL_TEXTURE_ENV GL_TEXTURE_ENV_MODE
GL_RGBA GL_RGB GL_LUMINANCE GL_INTENSITY8 GL_UNSIGNED_BYTE GL_MAX_TEXTURE_SIZE
GL_PERSPECTIVE_CORRECTION_HINT GL_NICEST GL_UNPACK_ALIGNMENT
""".split()
for _i, _n in enumerate(_consts):
  globals()[_n] = 0x10000 + _i
for _i in range(8):
  globals()["GL_LIGHT%d" % _i] = 0x20000 + _i
_names = dict((globals()[_n], _n[3:].lower()) for _n in _consts)

def _ident():
  return [1.0 if i % 5 == 0 else 0.0 for i in range(16)]

def _mul(a, b):
  """a * b, column-major"""
  return [sum(a[k * 4 + r] * b[c * 4 + k] for k in range(4)) for c in range(4) for r in range(4)]

def _xf(m, v):
  return [sum(m[k * 4 + r] * v[k] for k in range(4)) for r in range(4)]

class State:
  def __init__(self):
    self.reset()

  def reset(self):
    self.viewport = [0, 0, 640, 480]
    self.stacks   = {GL_MODELVIEW: [_ident()], GL_PROJECTION: [_ident()], GL_TEXTURE: [_ident()]}
    self.mode     = GL_MODELVIEW
    self.color    = [1.0, 1.0, 1.0, 1.0]
    self.tex      = [0.0, 0.0]
    self.normal   = [0.0, 0.0, 1.0]
    self.enabled  = {}
    self.blend    = (GL_ONE, GL_ZERO)
    self.depthMask = 1
    self.texture  = None
    self.lights   = {}
    self.attribs  = []
    self.prim     = None
    self.arrays   = {}
    self.out      = []
    self.lists    = {}
    self.compiling = None
    self.meshes   = {}

S = State()

def begin_recording():
  S.out = []

def recorded():
  return S.out

def mvp():
  return _mul(S.stacks[GL_PROJECTION][-1], S.stacks[GL_MODELVIEW][-1])

def stateOf():
  on = lambda x: 1 if S.enabled.get(x) else 0
  return {
    "tex":   S.texture if on(GL_TEXTURE_2D) else None,
    "blend": [_names[S.blend[0]], _names[S.blend[1]]] if on(GL_BLEND) else None,
    "depth": on(GL_DEPTH_TEST),
    "mask":  S.depthMask if on(GL_DEPTH_TEST) else 0,
  }

def _lit(eyeNormal, color):
  """Per-vertex GL lighting with GL_COLOR_MATERIAL (ambient and diffuse) and default global ambient."""
  out = [.2 * c for c in color[:3]]
  for i, l in S.lights.items():
    if not S.enabled.get(GL_LIGHT0 + i): continue
    p = l["pos"]
    n = _math.sqrt(sum(x * x for x in p[:3])) or 1.0
    d = max(0.0, sum(a * b / n for a, b in zip(eyeNormal, p[:3])))
    for k in range(3):
      out[k] += color[k] * (l["ambient"][k] + d * l["diffuse"][k])
  return [min(1.0, max(0.0, c)) for c in out] + [color[3]]

def _invTranspose3(m):
  a = [[m[c * 4 + r] for c in range(3)] for r in range(3)]
  cof = [[a[(r + 1) % 3][(c + 1) % 3] * a[(r + 2) % 3][(c + 2) % 3] -
          a[(r + 1) % 3][(c + 2) % 3] * a[(r + 2) % 3][(c + 1) % 3] for c in range(3)] for r in range(3)]
  det = sum(a[0][c] * cof[0][c] for c in range(3))
  return [[cof[r][c] / det for c in range(3)] for r in range(3)]

def _emitVertex(x, y, z):
  mv  = S.stacks[GL_MODELVIEW][-1]
  eye = _xf(mv, [x, y, z, 1.0])
  clip = _xf(S.stacks[GL_PROJECTION][-1], eye)
  color = list(S.color)
  if S.enabled.get(GL_LIGHTING):
    it = _invTranspose3(mv)
    n = [sum(it[r][c] * S.normal[c] for c in range(3)) for r in range(3)]
    if S.enabled.get(GL_NORMALIZE):
      l = _math.sqrt(sum(x * x for x in n)) or 1.0
      n = [x / l for x in n]
    color = _lit(n, color)
  t = _xf(S.stacks[GL_TEXTURE][-1], [S.tex[0], S.tex[1], 0.0, 1.0])
  S.prim["v"].append(clip + color + t[:2])

# Every call goes through here so that display lists can be compiled and replayed
def _command(f):
  def wrapper(*args):
    if S.compiling is not None:
      S.compiling.append((f, args))
    else:
      return f(*args)
  wrapper.__name__ = f.__name__
  return wrapper

@_command
def glMatrixMode(m): S.mode = m
@_command
def glPushMatrix(): S.stacks[S.mode].append(list(S.stacks[S.mode][-1]))
@_command
def glPopMatrix(): S.stacks[S.mode].pop()
@_command
def glLoadIdentity(): S.stacks[S.mode][-1] = _ident()
@_command
def glMultMatrixf(m): S.stacks[S.mode][-1] = _mul(S.stacks[S.mode][-1], [float(x) for x in m])
@_command
def glTranslatef(x, y, z):
  m = _ident(); m[12], m[13], m[14] = float(x), float(y), float(z)
  S.stacks[S.mode][-1] = _mul(S.stacks[S.mode][-1], m)
@_command
def glScalef(x, y, z):
  m = _ident(); m[0], m[5], m[10] = float(x), float(y), float(z)
  S.stacks[S.mode][-1] = _mul(S.stacks[S.mode][-1], m)
@_command
def glRotatef(a, x, y, z):
  n = _math.sqrt(x * x + y * y + z * z)
  if not n: return
  x, y, z = x / n, y / n, z / n
  a = a * _math.pi / 180.0
  c, s = _math.cos(a), _math.sin(a); t = 1 - c
  m = [x*x*t+c, y*x*t+z*s, x*z*t-y*s, 0,  x*y*t-z*s, y*y*t+c, y*z*t+x*s, 0,
       x*z*t+y*s, y*z*t-x*s, z*z*t+c, 0,  0, 0, 0, 1.0]
  S.stacks[S.mode][-1] = _mul(S.stacks[S.mode][-1], m)
glTranslate, glScale, glRotate = glTranslatef, glScalef, glRotatef
@_command
def glOrtho(l, r, b, t, n, f):
  l, r, b, t, n, f = [float(x) for x in (l, r, b, t, n, f)]
  m = [2/(r-l),0,0,0, 0,2/(t-b),0,0, 0,0,-2/(f-n),0, -(r+l)/(r-l),-(t+b)/(t-b),-(f+n)/(f-n),1]
  S.stacks[S.mode][-1] = _mul(S.stacks[S.mode][-1], m)

@_command
def glColor4f(r, g, b, a): S.color = [float(r), float(g), float(b), float(a)]
def glColor3f(r, g, b): glColor4f(r, g, b, 1.0)
@_command
def glTexCoord2f(u, v): S.tex = [float(u), float(v)]
@_command
def glNormal3f(x, y, z): S.normal = [float(x), float(y), float(z)]
@_command
def glVertex3f(x, y, z): _emitVertex(float(x), float(y), float(z))
def glVertex2f(x, y): glVertex3f(x, y, 0.0)
@_command
def glBegin(mode):
  S.prim = dict(stateOf(), mode = _names[mode], v = [])
@_command
def glEnd():
  S.out.append(S.prim)
  S.prim = None

@_command
def glEnable(x): S.enabled[x] = True
@_command
def glDisable(x): S.enabled[x] = False
@_command
def glBlendFunc(s, d): S.blend = (s, d)
@_command
def glDepthMask(m): S.depthMask = int(bool(m))
@_command
def glShadeModel(m): pass
@_command
def glLightfv(light, name, v):
  l = S.lights.setdefault(light - GL_LIGHT0, {"pos": [0, 0, 1, 0], "ambient": [0, 0, 0], "diffuse": [1, 1, 1]})
  if name == GL_POSITION:
    l["pos"] = _xf(S.stacks[GL_MODELVIEW][-1], [float(x) for x in v])
  elif name == GL_AMBIENT: l["ambient"] = [float(x) for x in v]
  elif name == GL_DIFFUSE: l["diffuse"] = [float(x) for x in v]
@_command
def glBindTexture(target, t): S.texture = t or None
def glGenTextures(n): return 0
def glTexParameteri(*a): pass
def glTexParameterf(*a): pass
def glTexEnvf(*a): pass
def glHint(*a): pass
def glPixelStorei(*a): pass
def glTexImage2D(*a): pass
def glTexSubImage2D(*a): pass
def glMaterialf(*a): pass
def glMaterialfv(*a): pass
def glClearColor(*a): pass
def glClear(*a): pass
def glScissor(*a): pass
def glViewport(x, y, w, h): S.viewport = [x, y, w, h]
def glGetIntegerv(x):
  assert x == GL_VIEWPORT
  return list(S.viewport)
def glGetInteger(x): return 1024
def glGetFloatv(x):
  assert x == GL_CURRENT_COLOR
  return list(S.color)
@_command
def glPushAttrib(bits): S.attribs.append((list(S.color), dict(S.enabled), S.blend, S.depthMask, S.texture, bits))
@_command
def glPopAttrib():
  color, enabled, blend, mask, texture, bits = S.attribs.pop()
  S.color = color

def glEnableClientState(x): S.arrays[x] = S.arrays.get(x)
def glDisableClientState(x): S.arrays.pop(x, None)
def glVertexPointer(n, t, stride, a): S.arrays[GL_VERTEX_ARRAY] = a
def glColorPointer(n, t, stride, a): S.arrays[GL_COLOR_ARRAY] = a
def glTexCoordPointer(n, t, stride, a): S.arrays[GL_TEXTURE_COORD_ARRAY] = a
def glDrawArrays(mode, first, count):
  glBegin(mode)
  for i in range(first, first + count):
    if S.arrays.get(GL_COLOR_ARRAY) is not None: glColor4f(*S.arrays[GL_COLOR_ARRAY][i])
    if S.arrays.get(GL_TEXTURE_COORD_ARRAY) is not None: glTexCoord2f(*S.arrays[GL_TEXTURE_COORD_ARRAY][i])
    v = S.arrays[GL_VERTEX_ARRAY][i]
    glVertex3f(v[0], v[1], v[2] if len(v) > 2 else 0.0)
  glEnd()

def glGenLists(n):
  k = len(S.lists) + 1
  S.lists[k] = []
  return k
def glNewList(k, mode): S._list = k; S.compiling = []
def glEndList(): S.lists[S._list] = S.compiling; S.compiling = None
@_command
def glCallList(k):
  for f, args in S.lists[k]: f(*args)
