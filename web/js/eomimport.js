// EOM import on this device: the worker builds the grid, then it is stored with the maps (IndexedDB).
import { saveSurface } from './tilestore.js';

// the grid without storing it: { meta: { bbox, points }, tiles: [[key, packed bytes]] } (the admin uploads this)
export function buildEom(file, { onProgress, signal, rings } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./eomworker.js', import.meta.url), { type: 'module' });
    const stop = () => { w.terminate(); reject(Object.assign(new Error('Impor dibatalkan.'), { name: 'AbortError' })); };
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop);
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'Gagal memproses EOM (memori HP mungkin tidak cukup).')); };
    w.onmessage = async ({ data }) => {
      if (data.progress != null) return onProgress?.(data.progress);
      w.terminate(); signal?.removeEventListener('abort', stop);
      if (data.error) return reject(new Error(data.error));
      const [e0, n0, e1, n1] = data.bbox;
      if (!(e0 > 100000 && e1 < 900000 && n0 >= 0 && n1 < 10000000)) return reject(new Error('Koordinat di file ini bukan UTM 50N (meter).'));
      resolve({ meta: { bbox: data.bbox, points: data.n }, tiles: data.tiles });
    };
    w.postMessage({ file, rings });
  });
}

export async function importEom(file, opts) {
  const { meta, tiles } = await buildEom(file, opts);
  const rec = { ...meta, id: crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, ''), created: Date.now(), tiles: tiles.length, bytes: tiles.reduce((s, [, b]) => s + b.byteLength, 0) };
  await saveSurface(rec, tiles);
  return rec;
}
