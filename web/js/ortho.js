// Orthophotos (ECW, GeoTIFF) picked from this device: taken in once, drawn by a few workers, never sent anywhere.
import { deleteMap } from './tilestore.js';

const worker = () => new Worker(new URL('./orthoworker.js', import.meta.url), { type: 'module' });
const stopped = () => Object.assign(new Error('Dibatalkan'), { name: 'AbortError' });

export function importOrtho(files, { onProgress, signal } = {}) {
  const id = `m${Date.now().toString(36)}`, w = worker();
  return new Promise((resolve, reject) => {
    const fail = (e) => { w.terminate(); deleteMap(id).catch(() => {}).then(() => reject(e)); };
    signal?.addEventListener('abort', () => fail(stopped()));
    w.onerror = (e) => fail(new Error(e.message || 'Gagal memproses ortho (memori perangkat mungkin tidak cukup).'));
    w.onmessage = ({ data }) => { if (data.progress != null) return onProgress?.(data.progress); if (data.error) return fail(new Error(data.error)); w.terminate(); resolve(data.map); };
    w.postMessage({ files, id });
  });
}

// ---------- tiles: newest wish first, those no longer on screen dropped before they are drawn ----------
const pool = [], wishes = [], MOST = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
const SIDE = window.devicePixelRatio > 1.25 ? 512 : 256; // px of a 256 px tile, sharp on a phone too
export const orthoZoom = (m) => Math.max(m.minzoom, m.maxzoom - (SIDE === 512 ? 1 : 0)); // the closest zoom worth drawing; closer ones are enlarged
function next() {
  while (wishes.length) {
    let w = pool.find((x) => !x.job); if (!w) { if (pool.length >= MOST) return; w = worker(); pool.push(w); }
    const job = wishes.pop(), here = w; here.job = job;
    const done = (fn) => { here.job = null; fn(); next(); };
    here.onmessage = ({ data }) => done(() => (data.error ? job.reject(new Error(data.error)) : job.resolve(data.bmp)));
    here.onerror = (e) => { pool.splice(pool.indexOf(here), 1); here.terminate(); done(() => job.reject(new Error(e.message || 'Ortho gagal digambar'))); };
    here.postMessage({ id: job.id, z: job.z, x: job.x, y: job.y, size: SIDE });
  }
}
export const orthoTile = (id, z, x, y, signal) => new Promise((resolve, reject) => {
  const job = { id, z, x, y, resolve, reject }; wishes.push(job); next();
  signal?.addEventListener('abort', () => { const i = wishes.indexOf(job); if (i >= 0) { wishes.splice(i, 1); reject(stopped()); } });
});
