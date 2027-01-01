// Pit limits: "Batas area" outlines the admin ticked. EOM and designs keep only what lies inside any of them. Pure, tested in node.
import { CELL, TILE, NODATA } from './eom.js';

export const isOutline = (f) => f.type_code === 'batas' && !f.deleted && f.geom?.coordinates?.length >= 3;
// with a pit: its own limits, and those that belong to no pit
export const limitRings = (rows, pit) => rows.filter((f) => isOutline(f) && f.attrs?.batas_pit && (!pit || !f.pit || f.pit === pit)).map((f) => f.geom.coordinates);
// what this phone knows, what it has not sent yet included
export const knownRows = (ctx) => { const wait = ctx.outbox.pending(), ids = new Set(wait.map((f) => f.id)); return [...ctx.featureCache.saved().filter((f) => !ids.has(f.id)), ...wait]; };
export const OUTSIDE = 'Data ini seluruhnya di luar batas pit. Cek batas pit di Admin, atau matikan centangnya.';

export const boxOf = (pts) => pts.reduce(([a, b, c, d], [e, n]) => [Math.min(a, e), Math.min(b, n), Math.max(c, e), Math.max(d, n)], [Infinity, Infinity, -Infinity, -Infinity]);
const crossings = (ring, n) => { const xs = []; ring.forEach(([e1, n1], i) => { const [e2, n2] = ring[(i + 1) % ring.length]; if ((n1 > n) !== (n2 > n)) xs.push(e1 + ((n - n1) * (e2 - e1)) / (n2 - n1)); }); return xs.sort((a, b) => a - b); };
const inside = (rings, e, n) => rings.some((r) => crossings(r, n).filter((x) => x > e).length % 2 === 1);

// tiles: Map('tx/ty' -> Int16Array); returns new tiles, without the empty ones
export function clipSurface({ tiles, bbox }, rings) {
  if (!rings.length) return { tiles, bbox };
  const out = new Map(), b = boxOf(rings.flat());
  for (const [k, t] of tiles) {
    const [tx, ty] = k.split('/').map(Number), c = new Int16Array(t.length).fill(NODATA); let any = false;
    if ((tx + 1) * TILE * CELL <= b[0] || tx * TILE * CELL >= b[2] || (ty + 1) * TILE * CELL <= b[1] || ty * TILE * CELL >= b[3]) continue;
    for (let r = 0; r < TILE; r++) for (const ring of rings) {
      const xs = crossings(ring, (ty * TILE + r + 0.5) * CELL);
      for (let i = 0; i + 1 < xs.length; i += 2) { // cells whose centre lies between two crossings
        const c0 = Math.max(0, Math.ceil(xs[i] / CELL - 0.5) - tx * TILE), c1 = Math.min(TILE, Math.ceil(xs[i + 1] / CELL - 0.5) - tx * TILE);
        for (let q = r * TILE + c0; q < r * TILE + c1; q++) { c[q] = t[q]; if (t[q] !== NODATA) any = true; }
      }
    }
    if (any) out.set(k, c);
  }
  return { tiles: out, bbox: [Math.max(bbox[0], b[0]), Math.max(bbox[1], b[1]), Math.min(bbox[2], b[2]), Math.min(bbox[3], b[3])] };
}

export function clipDesign(d, rings) {
  if (!rings.length) return d;
  const edges = rings.flatMap((r) => r.map((p, i) => [p, r[(i + 1) % r.length]])), lines = [];
  for (const l of d.lines) {
    let cur = null;
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const p = l.pts[i], q = l.pts[i + 1], dx = q[0] - p[0], dy = q[1] - p[1], ts = [0, 1];
      for (const [[ax, ay], [bx, by]] of edges) {
        const ex = bx - ax, ey = by - ay, det = dx * ey - dy * ex; if (!det) continue;
        const t = ((ax - p[0]) * ey - (ay - p[1]) * ex) / det, u = ((ax - p[0]) * dy - (ay - p[1]) * dx) / det;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      ts.sort((a, b) => a - b);
      const at = (t) => (t === 0 ? p : t === 1 ? q : p.map((v, k) => v + (q[k] - v) * t));
      for (let k = 0; k + 1 < ts.length; k++) {
        const m = at((ts[k] + ts[k + 1]) / 2);
        if (!inside(rings, m[0], m[1])) { cur = null; continue; }
        if (!cur) lines.push(cur = { ...l, pts: [at(ts[k])] });
        cur.pts.push(at(ts[k + 1]));
      }
    }
  }
  const points = d.points.filter(([e, n]) => inside(rings, e, n));
  return { ...d, lines, points, bbox: boxOf([...lines.flatMap((l) => l.pts), ...points]) };
}
