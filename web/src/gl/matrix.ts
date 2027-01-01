// Column-major 4x4 matrices, in the OpenGL convention.
export type Mat4 = Float64Array;

export const identity = (): Mat4 => { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export const translation = (x: number, y: number, z: number): Mat4 => { const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m; };
export const scaling = (x: number, y: number, z: number): Mat4 => { const m = identity(); m[0] = x; m[5] = y; m[10] = z; return m; };

export function rotation(degrees: number, x: number, y: number, z: number): Mat4 {
  const n = Math.hypot(x, y, z);
  const m = identity();
  if (!n) return m;
  x /= n; y /= n; z /= n;
  const a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  m.set([x * x * t + c, y * x * t + z * s, x * z * t - y * s, 0, x * y * t - z * s, y * y * t + c, y * z * t + x * s, 0,
    x * z * t + y * s, y * z * t - x * s, z * z * t + c, 0]);
  return m;
}

export function ortho(l: number, r: number, b: number, t: number, n: number, f: number): Mat4 {
  return new Float64Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0,
    -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]);
}

export function perspective(fovy: number, aspect: number, n: number, f: number): Mat4 {
  const q = 1 / Math.tan((fovy * Math.PI) / 360);
  return new Float64Array([q / aspect, 0, 0, 0, 0, q, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
}

type Vec3 = [number, number, number];
export function lookAt(eye: Vec3, center: Vec3, up: Vec3): Mat4 {
  const norm = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const f = norm([center[0] - eye[0], center[1] - eye[1], center[2] - eye[2]]);
  const s = norm(cross(f, up));
  const u = cross(s, f);
  const m = new Float64Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, 0, 0, 0, 1]);
  return multiply(m, translation(-eye[0], -eye[1], -eye[2]));
}

/** Inverse transpose of the upper 3x3, column-major: how GL transforms normals. */
export function normalMatrix(m: Mat4): Float64Array {
  const a = (r: number, c: number) => m[(c % 3) * 4 + (r % 3)];
  const cof = (r: number, c: number) => a(r + 1, c + 1) * a(r + 2, c + 2) - a(r + 1, c + 2) * a(r + 2, c + 1);
  const det = a(0, 0) * cof(0, 0) + a(0, 1) * cof(0, 1) + a(0, 2) * cof(0, 2);
  const out = new Float64Array(9);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) out[c * 3 + r] = det ? cof(r, c) / det : 0;
  return out;
}
