// Mine design from a DXF: colours mapped to roles, drawn on the map, and read under the crosshair
// (distance to the nearest crest/toe, design Z from a TIN of the design lines). Pure, tested in node.
import Delaunator from '../vendor/delaunator/delaunator.js';
import { fromUtm50 } from './utm.js';
import { navInfo } from './maplayers.js';

export const ROLES = {
  crest: { label: 'Crest', color: '#16a34a' },
  toe: { label: 'Toe', color: '#dc2626' },
  floor: { label: 'Floor batubara', color: '#111827' },
  batas: { label: 'Batas desain', color: '#9333ea' },
  lain: { label: 'Garis lain', color: '#64748b' },
  abaikan: { label: 'Abaikan' },
};
const NEAR = 30; // design Z only this close (m) to a design line
const STEP = 10; // lines are densified to this spacing (m) before the TIN
const LONG = 150; // triangles with a longer edge bridge open ground (pit floor, gaps): no Z there
const CELL = 50;

// { colour: role } for the colours in this file: the admin's last choice, else green crest, red toe, rest "garis lain"
export function defaultRoles(colors, saved = {}) {
  const out = {};
  for (const c of Object.keys(colors)) out[c] = ROLES[saved[c]] ? saved[c] : c === '3' ? 'crest' : c === '1' ? 'toe' : 'lain';
  return out;
}

// { name, lines: [{ role, pts: [[e, n, z]] }], points: [[e, n, z]], bbox: [e0, n0, e1, n1] }
export function buildDesign(parsed, roles, name) {
  const keep = (c) => roles[c] && roles[c] !== 'abaikan';
  const lines = parsed.lines.filter((l) => keep(l.color)).map((l) => ({ role: roles[l.color], pts: l.closed ? [...l.pts, l.pts[0]] : l.pts }));
  const points = parsed.points.filter((p) => keep(p.color)).map((p) => p.pt);
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (const [e, n] of [...lines.flatMap((l) => l.pts), ...points]) { e0 = Math.min(e0, e); n0 = Math.min(n0, n); e1 = Math.max(e1, e); n1 = Math.max(n1, n); }
  return { name, lines, points, bbox: [e0, n0, e1, n1] };
}

const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
export function designGeojson(d) {
  return { type: 'FeatureCollection', features: [
    ...d.lines.map((l) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.pts.map(ll) }, properties: { role: l.role, color: ROLES[l.role].color } })),
    ...d.points.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: ll(p) }, properties: { role: 'titik', color: ROLES.lain.color } })),
  ] };
}

export function makeDesignIndex(d) {
  // vertices every STEP m along the lines, plus the points, for the TIN
  const xs = [], ys = [], zs = [];
  const add = (e, n, z) => { xs.push(e); ys.push(n); zs.push(z); };
  for (const { pts } of d.lines) {
    for (let i = 0; i < pts.length; i++) {
      const [e, n, z] = pts[i]; add(e, n, z);
      const q = pts[i + 1]; if (!q) continue;
      const k = Math.floor(Math.hypot(q[0] - e, q[1] - n) / STEP);
      for (let j = 1; j < k; j++) { const t = j / k; add(e + (q[0] - e) * t, n + (q[1] - n) * t, z + (q[2] - z) * t); }
    }
  }
  for (const [e, n, z] of d.points) add(e, n, z);
  const [ox, oy] = d.bbox; // local coordinates keep the TIN's arithmetic precise
  const coords = new Float64Array(xs.length * 2);
  for (let i = 0; i < xs.length; i++) { coords[2 * i] = xs[i] - ox; coords[2 * i + 1] = ys[i] - oy; }
  const tri = xs.length >= 3 ? new Delaunator(coords).triangles : new Uint32Array(0);

  const cells = new Map(); // grid cell -> triangle indexes (short triangles only) and vertex indexes
  const key = (cx, cy) => cx * 1e6 + cy;
  const put = (k, v, f) => { let c = cells.get(k); if (!c) cells.set(k, (c = { t: [], v: [] })); c[f].push(v); };
  for (let i = 0; i < xs.length; i++) put(key(Math.floor((xs[i] - ox) / CELL), Math.floor((ys[i] - oy) / CELL)), i, 'v');
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    const edge = Math.max(Math.hypot(xs[a] - xs[b], ys[a] - ys[b]), Math.hypot(xs[b] - xs[c], ys[b] - ys[c]), Math.hypot(xs[c] - xs[a], ys[c] - ys[a]));
    if (edge > LONG) continue;
    const cx0 = Math.floor((Math.min(xs[a], xs[b], xs[c]) - ox) / CELL), cx1 = Math.floor((Math.max(xs[a], xs[b], xs[c]) - ox) / CELL);
    const cy0 = Math.floor((Math.min(ys[a], ys[b], ys[c]) - oy) / CELL), cy1 = Math.floor((Math.max(ys[a], ys[b], ys[c]) - oy) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) put(key(cx, cy), t, 't');
  }
  const near = (e, n) => { // any TIN vertex within NEAR m?
    const cx = Math.floor((e - ox) / CELL), cy = Math.floor((n - oy) / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const i of cells.get(key(cx + dx, cy + dy))?.v || []) if (Math.hypot(xs[i] - e, ys[i] - n) <= NEAR) return true;
    }
    return false;
  };

  function zAt(e, n) {
    if (!near(e, n)) return null;
    for (const t of cells.get(key(Math.floor((e - ox) / CELL), Math.floor((n - oy) / CELL)))?.t || []) {
      const a = tri[t], b = tri[t + 1], c = tri[t + 2];
      const det = (ys[b] - ys[c]) * (xs[a] - xs[c]) + (xs[c] - xs[b]) * (ys[a] - ys[c]);
      if (!det) continue;
      const l1 = ((ys[b] - ys[c]) * (e - xs[c]) + (xs[c] - xs[b]) * (n - ys[c])) / det;
      const l2 = ((ys[c] - ys[a]) * (e - xs[c]) + (xs[a] - xs[c]) * (n - ys[c])) / det;
      const l3 = 1 - l1 - l2, eps = -1e-9;
      if (l1 >= eps && l2 >= eps && l3 >= eps) return l1 * zs[a] + l2 * zs[b] + l3 * zs[c];
    }
    return null;
  }

  // nearest point on any line of this role: { dist, bearing, compass, z } or null when the design has none
  function nearest(e, n, role) {
    let best = null, bd = Infinity;
    for (const l of d.lines) {
      if (l.role !== role) continue;
      for (let i = 0; i + 1 < l.pts.length; i++) {
        const [x1, y1, z1] = l.pts[i], [x2, y2, z2] = l.pts[i + 1];
        const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, ((e - x1) * dx + (n - y1) * dy) / len)) : 0;
        const px = x1 + dx * t, py = y1 + dy * t, dd = Math.hypot(px - e, py - n);
        if (dd < bd) { bd = dd; best = { e: px, n: py, z: z1 + (z2 - z1) * t }; }
      }
    }
    if (!best) return null;
    const nav = navInfo({ e, n }, best);
    return { dist: bd, bearing: nav.bearing, compass: nav.compass, z: best.z };
  }

  return { zAt, nearest };
}
