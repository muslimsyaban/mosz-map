// Z of the EOM surfaces at a point: tiles read from IndexedDB, unpacked once, kept in a small cache.
import { getSurfaceTile } from './tilestore.js';
import { unpackTile, sampleZ, CELL, TILE } from './eom.js';

const cache = new Map(); // 'id/tx/ty' -> Int16Array | null, least recently used first
const KEEP = 48; // ~6 MB

async function load(id, tx, ty) {
  const k = `${id}/${tx}/${ty}`;
  if (cache.has(k)) { const v = cache.get(k); cache.delete(k); cache.set(k, v); return; }
  const bytes = await getSurfaceTile(id, tx, ty);
  cache.set(k, bytes ? await unpackTile(bytes) : null);
  while (cache.size > KEEP) cache.delete(cache.keys().next().value);
}
export const forgetSurface = (id) => { for (const k of [...cache.keys()]) if (k.startsWith(`${id}/`)) cache.delete(k); };

// Z (m) from the newest surface that has ground here, or null
export async function surfaceZ(surfaces, e, n) {
  const u = e / CELL - 0.5, v = n / CELL - 0.5, cols = [Math.floor(u), Math.floor(u) + 1], rows = [Math.floor(v), Math.floor(v) + 1];
  for (const s of surfaces) {
    const [e0, n0, e1, n1] = s.bbox;
    if (e < e0 - CELL || e > e1 + CELL || n < n0 - CELL || n > n1 + CELL) continue;
    const need = new Set(); for (const c of cols) for (const r of rows) need.add(`${Math.floor(c / TILE)}/${Math.floor(r / TILE)}`);
    await Promise.all([...need].map((k) => load(s.id, ...k.split('/').map(Number))));
    const z = sampleZ((tx, ty) => cache.get(`${s.id}/${tx}/${ty}`) || null, e, n);
    if (z != null) return z;
  }
  return null;
}
