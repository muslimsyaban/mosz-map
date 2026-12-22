// Z of the EOM surfaces at a point: tiles read from IndexedDB, unpacked once, kept in a small cache.
import { getSurfaceTile } from './tilestore.js';
import { unpackTile, sampleZ, CELL, TILE } from './eom.js';
import { shadeTile } from './relief.js';
import { toUtm50, fromUtm50 } from './utm.js';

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

// ---- relief: a raster layer per EOM, each map tile shaded from the 2 m grid when it is first shown ----

const lonLat = (z, x, y) => { const k = 2 ** z, lon = (x / k) * 360 - 180, lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / k))) * 180) / Math.PI; return [lon, lat]; };
let blank = null;
export async function reliefTile(surface, z, x, y) {
  const c = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]].map(([a, b]) => { const [lon, lat] = lonLat(z, a, b); const u = toUtm50(lat, lon); return [u.e, u.n]; });
  const span = CELL * TILE, pad = Math.max(4, Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) / 256 + 4);
  const e0 = Math.min(...c.map((p) => p[0])) - pad, e1 = Math.max(...c.map((p) => p[0])) + pad;
  const n0 = Math.min(...c.map((p) => p[1])) - pad, n1 = Math.max(...c.map((p) => p[1])) + pad;
  const [be0, bn0, be1, bn1] = surface.bbox;
  if (e1 < be0 || e0 > be1 || n1 < bn0 || n0 > bn1) return (blank ||= await png(new Uint8ClampedArray(4 * 256 * 256)));
  const keys = [];
  for (let tx = Math.floor(e0 / span); tx <= Math.floor(e1 / span); tx++) for (let ty = Math.floor(n0 / span); ty <= Math.floor(n1 / span); ty++) keys.push([tx, ty]);
  if (keys.length > 16) return (blank ||= await png(new Uint8ClampedArray(4 * 256 * 256))); // zoomed far out: too coarse to be useful
  await Promise.all(keys.map(([tx, ty]) => load(surface.id, tx, ty)));
  const local = new Map(keys.map(([tx, ty]) => [tx * 100000 + ty, cache.get(`${surface.id}/${tx}/${ty}`) || null])); // number keys: no string per sample
  const get = (tx, ty) => local.get(tx * 100000 + ty) || null;
  return png(shadeTile({ corners: { tl: c[0], tr: c[1], bl: c[2], br: c[3] }, size: 256, zAt: (e, n) => sampleZ(get, e, n) }));
}
async function png(rgba) {
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  cv.getContext('2d').putImageData(new ImageData(rgba, 256, 256), 0, 0);
  const blob = cv.convertToBlob ? await cv.convertToBlob({ type: 'image/png' }) : await new Promise((r) => cv.toBlob(r, 'image/png'));
  return blob.arrayBuffer();
}

const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
export function addReliefLayer(map, s, on) {
  const id = `relief-${s.id}`;
  if (map.getSource(id)) return;
  const [w, so] = ll([s.bbox[0], s.bbox[1]]), [ea, no] = ll([s.bbox[2], s.bbox[3]]);
  map.addSource(id, { type: 'raster', tiles: [`relief://${s.id}/{z}/{x}/{y}`], tileSize: 256, minzoom: 12, maxzoom: 16, bounds: [w, so, ea, no] });
  map.addLayer({ id, type: 'raster', source: id, layout: { visibility: on ? 'visible' : 'none' }, paint: { 'raster-fade-duration': 0 } }, 'grid');
}
export function showRelief(map, id, on) { if (map.getLayer(`relief-${id}`)) map.setLayoutProperty(`relief-${id}`, 'visibility', on ? 'visible' : 'none'); }
export function removeReliefLayer(map, id) {
  if (map?.getLayer(`relief-${id}`)) map.removeLayer(`relief-${id}`);
  if (map?.getSource(`relief-${id}`)) map.removeSource(`relief-${id}`);
}
