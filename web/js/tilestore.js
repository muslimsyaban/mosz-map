// Map tiles cut from PDFs and the PDFs themselves, kept on this device only (IndexedDB). Never synced.
const DB = 'mosz-maps';
let dbp = null;
const open = () => (dbp ||= new Promise((ok, fail) => {
  const r = indexedDB.open(DB, 2); // v2 adds the source PDFs, for drawing close zooms on demand
  r.onupgradeneeded = () => { for (const s of ['maps', 'tiles', 'pdfs']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, s === 'maps' ? { keyPath: 'id' } : undefined); };
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
}));
const run = async (store, mode, fn) => {
  const db = await open();
  return new Promise((ok, fail) => {
    const tx = db.transaction(store, mode); let out;
    Promise.resolve(fn(tx.objectStore(store))).then((v) => { out = v; });
    tx.oncomplete = () => ok(out); tx.onerror = () => fail(tx.error); tx.onabort = () => fail(tx.error);
  });
};
const req = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export const putTiles = (entries) => run('tiles', 'readwrite', (s) => { for (const [k, blob] of entries) s.put(blob, k); });
export const getTile = (key) => run('tiles', 'readonly', (s) => req(s.get(key)));
export const tileKeys = () => run('tiles', 'readonly', (s) => req(s.getAllKeys()));
export const putPdf = (id, blob) => run('pdfs', 'readwrite', (s) => { s.put(blob, id); });
export const getPdf = (id) => run('pdfs', 'readonly', (s) => req(s.get(id)));
export const saveMap = (meta) => run('maps', 'readwrite', (s) => { s.put(meta); });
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
