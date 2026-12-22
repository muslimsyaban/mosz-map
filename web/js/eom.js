// EOM surface: MineScape XYZ points -> TIN -> 2 m grid in 512 m tiles (Z in decimetres, Int16), and Z read back
// at any E/N. Heavy part (buildSurface) runs on the admin's laptop; phones only read tiles. Pure, tested in node.
import Delaunator from '../vendor/delaunator/delaunator.js';

export const CELL = 2; // m
export const TILE = 256; // cells per tile side (512 m)
export const NODATA = -32768;
const SPAN = CELL * TILE;

// "E N Z" per line (space, tab or comma); lines that are not three numbers are skipped
export function parseXyz(bytes) {
  let cap = Math.max(16, bytes.length >> 5);
  let xs = new Float64Array(cap), ys = new Float64Array(cap), zs = new Float32Array(cap), n = 0;
  const vals = [0, 0, 0];
  let col = 0, v = 0, div = 0, neg = false, inNum = false, bad = false;
  const end = () => {
    if (col >= 3 && !bad) {
      if (n === cap) { cap *= 2; const g = (a, T) => { const b = new T(cap); b.set(a); return b; }; xs = g(xs, Float64Array); ys = g(ys, Float64Array); zs = g(zs, Float32Array); }
      xs[n] = vals[0]; ys[n] = vals[1]; zs[n] = vals[2]; n++;
    }
    col = 0; bad = false;
  };
  for (let i = 0; i <= bytes.length; i++) {
    const c = i < bytes.length ? bytes[i] : 10;
    if (c >= 48 && c <= 57) { v = v * 10 + (c - 48); if (div) div *= 10; inNum = true; continue; }
    if (c === 46 && !div) { div = 1; inNum = true; continue; }
    if (c === 45 && !inNum && !neg) { neg = true; continue; }
    if (inNum) { const x = div ? v / div : v; if (col < 3) vals[col] = neg ? -x : x; col++; }
    else if (neg) bad = true;
    v = 0; div = 0; neg = false; inNum = false;
    if (c === 10 || c === 13) end();
    else if (c !== 32 && c !== 9 && c !== 44) bad = true; // a letter: not a data line
  }
  return { n, xs: xs.subarray(0, n), ys: ys.subarray(0, n), zs: zs.subarray(0, n) };
}

// TIN of the points, sampled at the 2 m cell centres. Triangles with an edge longer than maxEdge bridge
// unmined ground or gaps between pits: left empty. Returns { tiles: Map('tx/ty' -> Int16Array), bbox }.
export function buildSurface({ n, xs, ys, zs }, { maxEdge = 200, onProgress } = {}) {
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (let i = 0; i < n; i++) { e0 = Math.min(e0, xs[i]); e1 = Math.max(e1, xs[i]); n0 = Math.min(n0, ys[i]); n1 = Math.max(n1, ys[i]); }
  const coords = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) { coords[2 * i] = xs[i] - e0; coords[2 * i + 1] = ys[i] - n0; }
  const tri = new Delaunator(coords).triangles;
  const tiles = new Map();
  const tileOf = (tx, ty) => { const k = `${tx}/${ty}`; let t = tiles.get(k); if (!t) tiles.set(k, (t = new Int16Array(TILE * TILE).fill(NODATA))); return t; };
  const max2 = maxEdge * maxEdge;
  for (let t = 0; t < tri.length; t += 3) {
    if (onProgress && t % 300000 === 0) onProgress(t / tri.length);
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    const ax = coords[2 * a], ay = coords[2 * a + 1], bx = coords[2 * b], by = coords[2 * b + 1], cx = coords[2 * c], cy = coords[2 * c + 1];
    if ((ax - bx) ** 2 + (ay - by) ** 2 > max2 || (bx - cx) ** 2 + (by - cy) ** 2 > max2 || (cx - ax) ** 2 + (cy - ay) ** 2 > max2) continue;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (!det) continue;
    // global cell columns/rows whose centres may fall inside
    const gc0 = Math.ceil((Math.min(ax, bx, cx) + e0) / CELL - 0.5), gc1 = Math.floor((Math.max(ax, bx, cx) + e0) / CELL - 0.5);
    const gr0 = Math.ceil((Math.min(ay, by, cy) + n0) / CELL - 0.5), gr1 = Math.floor((Math.max(ay, by, cy) + n0) / CELL - 0.5);
    for (let gr = gr0; gr <= gr1; gr++) {
      const py = (gr + 0.5) * CELL - n0, ty = Math.floor(gr / TILE), row = gr - ty * TILE;
      for (let gc = gc0; gc <= gc1; gc++) {
        const px = (gc + 0.5) * CELL - e0;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
        const tx = Math.floor(gc / TILE);
        tileOf(tx, ty)[row * TILE + (gc - tx * TILE)] = Math.round((l1 * zs[a] + l2 * zs[b] + l3 * zs[c]) * 10);
      }
    }
  }
  onProgress?.(1);
  return { tiles, bbox: [e0, n0, e1, n1] };
}

// row deltas then deflate: smooth ground packs to a few kB per tile
export async function packTile(t) {
  const d = new Int16Array(t.length);
  for (let i = 0; i < t.length; i++) d[i] = i % TILE ? t[i] - t[i - 1] : t[i];
  const s = new Blob([d.buffer]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export async function unpackTile(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const t = new Int16Array(await new Response(s).arrayBuffer());
  for (let i = 0; i < t.length; i++) if (i % TILE) t[i] += t[i - 1];
  return t;
}

// bilinear Z (m) between the 4 nearest cell centres; empty cells are left out; null when all 4 are empty.
// getTile(tx, ty) -> Int16Array | null (already unpacked)
export function sampleZ(getTile, e, n) {
  const u = e / CELL - 0.5, v = n / CELL - 0.5, c0 = Math.floor(u), r0 = Math.floor(v), fu = u - c0, fv = v - r0;
  let sum = 0, w = 0;
  for (let k = 0; k < 4; k++) { // no arrays per call: relief samples this ~65 000 times per map tile
    const dc = k & 1, dr = k >> 1, wt = (dc ? fu : 1 - fu) * (dr ? fv : 1 - fv); if (wt <= 0) continue;
    const gc = c0 + dc, gr = r0 + dr, tx = Math.floor(gc / TILE), ty = Math.floor(gr / TILE);
    const t = getTile(tx, ty), z = t ? t[(gr - ty * TILE) * TILE + (gc - tx * TILE)] : NODATA;
    if (z !== NODATA) { sum += z * wt; w += wt; }
  }
  return w > 1e-6 ? sum / w / 10 : null;
}
export const tileSpan = SPAN;
