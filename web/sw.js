// Opens mosz map in a browser without a signal (an iPhone has no APK). Registered by js/offline.js, only for someone who asked for it.
// The app's files are kept by their fingerprint, so a new version downloads only what changed, and a page load never mixes two versions:
// the next set takes over when a page is loaded, not before. In IndexedDB, not in the Cache API: the rock mass app, on the same address, empties every cache that is not its own.
const HOME = new URL('./', self.location).pathname;
let db = null, now = null, busy = null, tell = () => {};

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('mosz-app', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('lists'); }; // files: fingerprint -> { type, body }; lists: 'now' and 'next' -> what files.json said
  r.onsuccess = () => { r.result.onclose = () => { db = null; }; ok(r.result); }; r.onerror = () => no(r.error);
});
async function run(store, mode, fn) {
  let tx; try { tx = (await (db ||= open())).transaction(store, mode); } catch { db = open(); tx = (await db).transaction(store, mode); } // an iPhone drops the connection of an app that slept
  const q = fn(tx.objectStore(store));
  return new Promise((ok, no) => { tx.oncomplete = () => ok(q.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
const list = (key) => run('lists', 'readonly', (s) => s.get(key));
const setList = (key, files) => run('lists', 'readwrite', (s) => s.put(files, key));

async function answer(request, path, load) {
  try {
    if (load) { const next = await list('next'); if (next) { await setList('now', next); await run('lists', 'readwrite', (s) => s.delete('next')); now = Promise.resolve(next); } }
    const [hash] = (await (now ||= list('now')))?.[path] || [], f = hash && await run('files', 'readonly', (s) => s.get(hash));
    if (f) return new Response(f.body, { headers: { 'Content-Type': f.type } });
  } catch { now = null; /* the store cannot be read: the network may still do */ }
  return fetch(request);
}

async function get(url, o) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 180000);
  try { const r = await fetch(url, { cache: 'no-store', signal: c.signal, ...o }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return { type: r.headers.get('content-type'), body: await r.arrayBuffer() }; } finally { clearTimeout(t); }
}
// Fetches what is missing. What did arrive stays, so with a weak signal the next try goes on from there.
// The time in the address of the list: GitHub hands out an old copy of it for ten minutes after a release.
async function update() {
  const files = JSON.parse(new TextDecoder().decode((await get(`files.json?t=${Date.now()}`)).body)), before = await list('now'), have = new Set(await run('files', 'readonly', (s) => s.getAllKeys()));
  const want = [...new Map(Object.entries(files).map(([path, [hash, size]]) => [hash, { path, hash, size }])).values()].filter((f) => !have.has(f.hash));
  const total = want.reduce((sum, f) => sum + f.size, 0); let done = 0; tell({ done, total });
  await Promise.all([0, 1, 2, 3].map(async () => {
    try {
      for (let f; (f = want.shift());) { // the fingerprint in the address: never an older copy from GitHub's own cache
        const got = await get(`${f.path}?h=${encodeURIComponent(f.hash.slice(7, 19))}`, { integrity: f.hash });
        await run('files', 'readwrite', (s) => s.put(got, f.hash)); tell({ done: done += f.size, total });
      }
    } catch (e) { want.length = 0; throw e; }
  }));
  const same = JSON.stringify(before) === JSON.stringify(files);
  if (!before) { await setList('now', files); now = null; } else if (same) await run('lists', 'readwrite', (s) => s.delete('next')); else await setList('next', files); // complete: used from the next page load
  const keep = new Set([...Object.values(before || {}), ...Object.values(files)].map(([hash]) => hash));
  for (const hash of have) if (!keep.has(hash)) await run('files', 'readwrite', (s) => s.delete(hash));
  return { ok: true, fresh: !!before && !same };
}
const refresh = () => (busy ||= update().finally(() => { busy = null; }));

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== self.location.origin || !u.pathname.startsWith(HOME)) return;
  let path = decodeURIComponent(u.pathname.slice(HOME.length)); if (!path || path.endsWith('/')) path += 'index.html';
  const load = e.request.mode === 'navigate' && path === 'index.html';
  e.respondWith(answer(e.request, path, load));
  if (load) e.waitUntil(refresh().catch(() => {})); // here and not in the page, so that a broken version is replaced too
});
self.addEventListener('message', (e) => {
  const port = e.ports[0];
  if (e.data === 'state') return e.waitUntil(Promise.all([list('now'), list('next')]).then(([a, b]) => port.postMessage({ ok: true, kept: !!a, fresh: !!b }), () => port.postMessage({ ok: true })));
  tell = (m) => port.postMessage(m);
  e.waitUntil(refresh().then((r) => port.postMessage(r), (err) => port.postMessage({ error: err.message || 'gagal', full: err.name === 'QuotaExceededError' })).finally(() => { tell = () => {}; }));
});
