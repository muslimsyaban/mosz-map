// Photos of a point or line, kept on this phone; only those of urgent points, or sent by hand, also go to the server (photoq.js). In the APK the camera's own file goes to the gallery too.
import { bytesOf, blobOf } from './tilestore.js';
let dbp = null;
const open = () => (dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('mosz-photos', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('fid', 'fid'); };
  r.onsuccess = () => { r.result.onclose = () => { dbp = null; }; ok(r.result); }; r.onerror = () => no(r.error); // as in tilestore.js
}));
const run = async (mode, fn) => {
  const tx = (await open()).transaction('photos', mode), q = fn(tx.objectStore('photos'));
  return new Promise((ok, no) => { tx.oncomplete = () => ok(q.result); tx.onerror = tx.onabort = () => no(tx.error || new Error('Penyimpanan perangkat ini menolak fotonya.')); });
};
const plain = ({ buf, type, ...p }) => (buf ? { ...p, blob: blobOf({ buf, type }) } : p);
export const photosOf = async (fid) => (await run('readonly', (s) => s.index('fid').getAll(fid))).map(plain).sort((a, b) => a.t - b.t);
export const photo = async (id) => { const p = await run('readonly', (s) => s.get(id)); return p && plain(p); };
export async function savePhoto({ blob, ...p }) { const x = await bytesOf(blob); return run('readwrite', (s) => s.put({ ...p, ...x })); } // { id, fid, t, blob, sent: where it is on the server }
export const deletePhoto = (id) => run('readwrite', (s) => s.delete(id));

// 1600 px on the long side: enough for a report slide, 300 to 550 kB instead of the camera's 5 to 12 MB. For the server a little less quality until it is under `limit`: 250 to 400 kB, the same size on screen
export const SERVER_MAX = 400e3;
export async function shrink(file, limit = 0, max = 1600) {
  if (limit && file.size <= limit) return file; // made smaller when it was taken
  const url = URL.createObjectURL(file), img = new Image();
  try {
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('Foto tidak terbaca')); img.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let out; for (const q of [0.85, 0.78, 0.7, 0.62, 0.55]) { out = await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Foto tidak terbaca'))), 'image/jpeg', q)); if (!limit || out.size <= limit) break; }
    return out;
  } finally { URL.revokeObjectURL(url); }
}
