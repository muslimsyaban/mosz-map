// Map tiles cut from PDFs, the PDFs themselves and imported designs, kept on this device only (IndexedDB). Never synced.
const DB = 'mosz-maps';
let dbp = null;
const open = () => (dbp ||= new Promise((ok, fail) => {
  const r = indexedDB.open(DB, 4); // v2 adds the source PDFs, for drawing close zooms on demand; v3 designs; v4 EOM surfaces
  r.onupgradeneeded = () => { for (const s of ['maps', 'tiles', 'pdfs', 'designs', 'surfaces', 'surftiles']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, s === 'maps' || s === 'designs' || s === 'surfaces' ? { keyPath: 'id' } : undefined); };
  r.onsuccess = () => { r.result.onclose = () => { dbp = null; }; ok(r.result); }; r.onerror = () => fail(r.error); // an iPhone drops the connection of an app that slept
}));
const run = async (store, mode, fn) => {
  const db = await open();
  return new Promise((ok, fail) => {
    const tx = db.transaction(store, mode); let out;
    Promise.resolve(fn(tx.objectStore(store))).then((v) => { out = v; });
    tx.oncomplete = () => ok(out); tx.onerror = tx.onabort = () => fail(tx.error || new Error('Penyimpanan perangkat ini menolak datanya.')); // Safari can refuse without a reason
  });
};
const req = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

// Pictures and PDFs are kept as bytes, not as Blobs: Safari's database refuses Blobs or breaks on them (webkit.org/b/268037, webkit.org/b/292142). What older versions kept is still a Blob.
export const bytesOf = async (blob) => ({ buf: await blob.arrayBuffer(), type: blob.type });
export const blobOf = (x) => (x?.buf ? new Blob([x.buf], { type: x.type }) : x);
export async function putTiles(entries) { const rows = await Promise.all(entries.map(async ([k, blob]) => [k, await bytesOf(blob)])); return run('tiles', 'readwrite', (s) => { for (const [k, x] of rows) s.put(x, k); }); }
export const getTile = async (key) => blobOf(await run('tiles', 'readonly', (s) => req(s.get(key))));
// an ECW is kept as it is, in parts of 256 KB: only the parts under the picture on screen are read back
export const PART = 1 << 18;
export const putParts = (id, first, parts) => run('tiles', 'readwrite', (s) => { parts.forEach((b, i) => s.put(b, `${id}/part/${first + i}`)); });
export const getPart = (id, n) => run('tiles', 'readonly', (s) => req(s.get(`${id}/part/${n}`)));
export const tileKeys = () => run('tiles', 'readonly', (s) => req(s.getAllKeys()));
export async function putPdf(id, blob) { const x = await bytesOf(blob); return run('pdfs', 'readwrite', (s) => { s.put(x, id); }); }
export const getPdf = async (id) => blobOf(await run('pdfs', 'readonly', (s) => req(s.get(id))));
export const saveMap = (meta) => run('maps', 'readwrite', (s) => { s.put(meta); });
export const getMap = (id) => run('maps', 'readonly', (s) => req(s.get(id)));
export const listMaps = async () => (await run('maps', 'readonly', (s) => req(s.getAll()))).sort((a, b) => b.created - a.created);
// remove a map's tiles at zoom fromZ and closer (detail drawn while viewing); the overview stays
export const deleteTilesFrom = (id, fromZ) => run('tiles', 'readwrite', async (s) => {
  const keys = await req(s.getAllKeys(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)));
  for (const k of keys) if (Number(k.split('/')[1]) >= fromZ) s.delete(k);
});
export async function deleteMap(id) {
  await run('tiles', 'readwrite', (s) => { s.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)); });
  await run('pdfs', 'readwrite', (s) => { s.delete(id); });
  await run('maps', 'readwrite', (s) => { s.delete(id); });
}
export const saveDesign = (rec) => run('designs', 'readwrite', (s) => { s.put(rec); });
export const listDesigns = async () => (await run('designs', 'readonly', (s) => req(s.getAll()))).sort((a, b) => b.created - a.created);
export const deleteDesign = (id) => run('designs', 'readwrite', (s) => { s.delete(id); });
// EOM surfaces: meta { id, name, created, bbox, tiles, bytes } and packed tiles keyed 'id/tx/ty'
export async function saveSurface(meta, tiles) {
  await run('surftiles', 'readwrite', (s) => { for (const [k, bytes] of tiles) s.put(bytes, `${meta.id}/${k}`); });
  await run('surfaces', 'readwrite', (s) => { s.put(meta); });
}
export const listSurfaces = async () => (await run('surfaces', 'readonly', (s) => req(s.getAll()))).sort((a, b) => b.created - a.created);
export const getSurfaceTile = (id, tx, ty) => run('surftiles', 'readonly', (s) => req(s.get(`${id}/${tx}/${ty}`)));
export async function deleteSurface(id) {
  await run('surftiles', 'readwrite', (s) => { s.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)); });
  await run('surfaces', 'readwrite', (s) => { s.delete(id); });
}
