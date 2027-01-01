import math as _math
import OpenGL.GL as _gl

def gluPerspective(fovy, aspect, n, f):
  n, f = float(n), float(f)
  q = 1.0 / _math.tan(fovy * _math.pi / 360.0)
  _gl.glMultMatrixf([q / aspect, 0, 0, 0,  0, q, 0, 0,  0, 0, (f + n) / (n - f), -1,  0, 0, 2 * f * n / (n - f), 0])

def gluLookAt(ex, ey, ez, cx, cy, cz, ux, uy, uz):
  def norm(v):
    l = _math.sqrt(sum(x * x for x in v)); return [x / l for x in v]
  def cross(a, b):
    return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
  f = norm([cx - ex, cy - ey, cz - ez])
  s = norm(cross(f, [ux, uy, uz]))
  u = cross(s, f)
  _gl.glMultMatrixf([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, 0, 0, 0, 1])
  _gl.glTranslatef(-ex, -ey, -ez)

def gluBuild2DMipmaps(*a): pass
