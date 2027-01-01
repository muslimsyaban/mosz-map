// EOM from a DXF: every 3D point, plus the lines cut into short steps so that crest and toe stay sharp in the grid.
// Reads the bytes directly: these files run to 100 MB and more, too much for dxf.js. Pure, tested in node.
import { CELL } from './eom.js';

export const isDxf = (bytes) => /^(\s*999\s[^\n]*\n)*\s*0\s*\r?\n\s*SECTION/.test(new TextDecoder().decode(bytes.subarray(0, 2000)));
const BINARY = 'AutoCAD Binary DXF';
export const isBinaryDxf = (bytes) => new TextDecoder().decode(bytes.subarray(0, BINARY.length)) === BINARY;

// -> { n, xs, ys, zs } like parseXyz. A height of 0 is a height; only when nothing in the file has another one it is a flat drawing.
export function parseDxfPoints(bytes) {
  let cap = 1 << 16, xs = new Float64Array(cap), ys = new Float64Array(cap), zs = new Float32Array(cap), n = 0, high = false, i = 0;
  const grow = (a) => { const b = new a.constructor(cap); b.set(a); return b; };
  const add = (x, y, z) => {
    if (!Number.isFinite(x + y + z)) return;
    if (n === cap) { cap *= 2; xs = grow(xs); ys = grow(ys); zs = grow(zs); }
    xs[n] = x; ys[n] = y; zs[n++] = z; if (z) high = true;
  };
  const line = (pts, closed) => pts.forEach((p, k) => {
    add(...p); const q = pts[k + 1] || (closed && k ? pts[0] : null); if (!q) return;
    const steps = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / CELL);
    for (let s = 1; s < steps; s++) { const t = s / steps; add(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t); }
  });
  const dec = new TextDecoder('latin1');
  const row = () => { let e = bytes.indexOf(10, i); if (e < 0) e = bytes.length; const s = dec.decode(bytes.subarray(i, e)).trim(); i = e + 1; return s; };
  const skip = () => { const e = bytes.indexOf(10, i); i = e < 0 ? bytes.length : e + 1; };
  let section = '', type = '', v = {}, flat = [], poly = null;
  const finish = () => {
    if (section !== 'ENTITIES' || v[67] === 1) return; // 67: on a layout sheet, not in the model
    if (type === 'POINT') add(v[10], v[20], v[30] ?? 0);
    else if (type === 'LINE') line([[v[10], v[20], v[30] ?? 0], [v[11], v[21], v[31] ?? 0]], false);
    else if (type === 'LWPOLYLINE') { if (v[38]) line(flat.map(([x, y]) => [x, y, v[38]]), v[70] & 1); } // 2D: only a height of its own counts
    else if (type === 'POLYLINE') poly = { pts: [], closed: v[70] & 1, solid: v[70] & 8, z: v[30] || 0, mesh: v[70] & 80 };
    else if (type === 'VERTEX' && poly) { if (!(v[70] & 16) && (poly.solid || poly.mesh || poly.z) && v[10] != null) poly.pts.push([v[10], v[20], poly.solid || poly.mesh ? v[30] ?? 0 : poly.z]); }
    else if (type === 'SEQEND' && poly) { if (poly.mesh) poly.pts.forEach((p) => add(...p)); else line(poly.pts, poly.closed); poly = null; }
  };
  while (i < bytes.length) {
    const c = parseInt(row(), 10);
    if (c === 0) { finish(); type = row(); v = {}; flat = []; if (type === 'ENDSEC') section = ''; }
    else if (c === 2 && type === 'SECTION') section = row();
    else if (section === 'ENTITIES' && ((c >= 10 && c <= 11) || (c >= 20 && c <= 21) || (c >= 30 && c <= 31) || c === 38 || c === 67 || c === 70)) {
      const x = Number(row()); v[c] = x;
      if (type === 'LWPOLYLINE') { if (c === 10) flat.push([x, 0]); else if (c === 20 && flat.length) flat[flat.length - 1][1] = x; }
    } else skip();
  }
  if (n && !high) throw new Error('Titik dan garis di DXF ini tidak punya elevasi (semua Z 0).');
  return { n, xs: xs.subarray(0, n), ys: ys.subarray(0, n), zs: zs.subarray(0, n) };
}
