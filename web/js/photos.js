// Photos of a point or line. They stay on this phone (agreed: the server is for data); in the APK the camera's own file also goes to the gallery.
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
export const photosOf = async (fid) => (await run('readonly', (s) => s.index('fid').getAll(fid))).map(({ buf, type, ...p }) => (buf ? { ...p, blob: blobOf({ buf, type }) } : p)).sort((a, b) => a.t - b.t);
export async function savePhoto({ blob, ...p }) { const x = await bytesOf(blob); return run('readwrite', (s) => s.put({ ...p, ...x })); } // { id, fid, t, blob }
export const deletePhoto = (id) => run('readwrite', (s) => s.delete(id));

// 1600 px on the long side: enough for a report slide, about 400 kB instead of the camera's 5 to 12 MB
export async function shrink(file, max = 1600) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('Foto tidak terbaca')); img.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Foto tidak terbaca'))), 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}
