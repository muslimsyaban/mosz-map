// Map tiles cut from PDFs, kept on this device only (IndexedDB). Never synced: maps stay local like in Avenza.
const DB = 'mosz-maps';
let dbp = null;
const open = () => (dbp ||= new Promise((ok, fail) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('maps', { keyPath: 'id' }); r.result.createObjectStore('tiles'); };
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
export const saveMap = (meta) => run('maps', 'readwrite', (s) => { s.put(meta); });
export const listMaps = async () => (await run('maps', 'readonly', (s) => req(s.getAll()))).sort((a, b) => b.created - a.created);
export async function deleteMap(id) {
  await run('tiles', 'readwrite', (s) => { s.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)); });
  await run('maps', 'readwrite', (s) => { s.delete(id); });
}
