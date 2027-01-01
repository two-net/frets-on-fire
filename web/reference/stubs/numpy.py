"""Just enough numpy for the original game's 3x3 matrices and vertex caches."""
float32 = float
int16 = int

class _Mat(object):
  def __init__(self, rows): self.rows = [[float(x) for x in r] for r in rows]
  def __getitem__(self, k): return self.rows[k[0]][k[1]]
  def __setitem__(self, k, v): self.rows[k[0]][k[1]] = float(v)
  def __iadd__(self, o):
    for r, q in zip(self.rows, o.rows):
      for i in range(len(r)): r[i] += q[i]
    return self
  def copy(self): return _Mat(self.rows)

def identity(n, t = None): return _Mat([[1.0 if i == j else 0.0 for j in range(n)] for i in range(n)])
def zeros(shape, t = None, dtype = None): return _Mat([[0.0] * shape[1] for i in range(shape[0])])
def dot(a, b): return _Mat([[sum(a.rows[i][k] * b.rows[k][j] for k in range(3)) for j in range(3)] for i in range(3)])
def empty(shape, t = None): return [[0.0] * shape[1] for i in range(shape[0])]
def array(x): return list(x)
def reshape(e, shape): return _Mat([e[0:3], e[3:6], e[6:9]])
def transpose(a): return _Mat(zip(*a.rows))
