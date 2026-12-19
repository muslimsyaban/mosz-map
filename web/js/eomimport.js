// EOM import on this device: the worker builds the grid, then it is stored with the maps (IndexedDB).
import { saveSurface } from './tilestore.js';

export function importEom(file, { onProgress, signal } = {}) {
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
      const meta = { id: crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, ''), created: Date.now(), bbox: data.bbox, points: data.n,
        tiles: data.tiles.length, bytes: data.tiles.reduce((s, [, b]) => s + b.byteLength, 0) };
      try { await saveSurface(meta, data.tiles); resolve(meta); } catch (e) { reject(e); }
    };
    w.postMessage({ file });
  });
}
