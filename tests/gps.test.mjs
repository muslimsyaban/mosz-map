import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRecorder } from '../web/js/gps.js';

const memStore = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) }; };
function fakeGeo() {
  const g = { cb: null, cleared: 0,
    watchPosition(ok) { g.cb = ok; return 7; },
    clearWatch() { g.cleared++; g.cb = null; },
    emit(i) { g.cb({ timestamp: 1000 * i, coords: { latitude: 1.2, longitude: 117.7 + i * 1e-4, accuracy: 5, altitude: 100 } }); },
  };
  return g;
}

test('browser recorder stores fixes and reads from offset', async () => {
  const geo = fakeGeo(), storage = memStore();
  const r = makeRecorder({ geolocation: geo, storage });
  await r.start('a');
  geo.emit(1); geo.emit(2); geo.emit(3);
  const got = await r.read('a', 1);
  assert.equal(got.total, 3);
  assert.equal(got.fixes.length, 2);
  assert.deepEqual(Object.keys(got.fixes[0]).sort(), ['acc', 'alt', 'lat', 'lon', 't']);
  await r.stop();
  assert.equal(geo.cleared, 1);
  assert.deepEqual(await r.status(), { running: false, id: null });
});

test('browser recorder resumes after a page reload', async () => {
  const storage = memStore();
  await makeRecorder({ geolocation: fakeGeo(), storage }).start('a');
  const geo2 = fakeGeo();
  const again = makeRecorder({ geolocation: geo2, storage });
  assert.deepEqual(await again.status(), { running: true, id: 'a' });
  geo2.emit(1);
  assert.equal((await again.read('a', 0)).total, 1);
});

test('native recorder forwards to plugin', async () => {
  const calls = [];
  const plugin = new Proxy({}, { get: (_, name) => async (arg) => { calls.push([name, arg]); return name === 'read' ? { fixes: [], total: 0 } : {}; } });
  const r = makeRecorder({ plugin, geolocation: fakeGeo(), storage: memStore() });
  await r.start('a');
  await r.read('a', 5);
  await r.stop();
  assert.deepEqual(calls, [['start', { id: 'a' }], ['read', { id: 'a', from: 5 }], ['stop', undefined]]);
});

test('status after reopen comes from the plugin', async () => {
  const plugin = { status: async () => ({ running: true, id: 'a' }) };
  assert.deepEqual(await makeRecorder({ plugin, storage: memStore() }).status(), { running: true, id: 'a' });
});

test('browser recorder does not rewrite the whole track on every fix', async () => {
  const geo = fakeGeo(), storage = memStore();
  let writes = 0; const set = storage.set; storage.set = (k, v) => { if (k === 'track_a') writes++; set(k, v); };
  const r = makeRecorder({ geolocation: geo, storage });
  await r.start('a');
  for (let i = 1; i <= 40; i++) geo.emit(i);
  assert.ok(writes <= 6, `writes ${writes}`);
  assert.equal((await r.read('a', 0)).total, 40);
  await r.stop();
  assert.equal(JSON.parse(storage.get('track_a')).length, 40); // flushed on stop
});

test('discard removes a finished browser track', async () => {
  const geo = fakeGeo(), storage = memStore();
  const r = makeRecorder({ geolocation: geo, storage });
  await r.start('a'); geo.emit(1); await r.stop();
  await r.discard('a');
  assert.equal(storage.get('track_a'), null);
});

test('live position uses the native plugin when present', async () => {
  const { watchPosition } = await import('../web/js/gps.js');
  const calls = []; let cb = null;
  const plugin = {
    addListener: (ev, fn) => { calls.push(['listen', ev]); cb = fn; return { remove: async () => calls.push(['remove']) }; }, // the bridge inside the APK answers at once, not with a promise
    watch: async () => calls.push(['watch']),
    unwatch: async () => calls.push(['unwatch']),
  };
  const got = [];
  const stop = watchPosition((f) => got.push(f), () => {}, null, plugin);
  await new Promise((r) => setTimeout(r, 0));
  cb({ t: 1, lat: 1.2, lon: 117.7, acc: 12, alt: null });
  assert.deepEqual(got, [{ t: 1, lat: 1.2, lon: 117.7, acc: 12, alt: null }]);
  stop();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.map((c) => c[0]), ['listen', 'watch', 'unwatch', 'remove']);
});

test('native live position failure reaches the error handler', async () => {
  const { watchPosition } = await import('../web/js/gps.js');
  const plugin = { addListener: () => ({ remove: async () => {} }), watch: async () => { throw Object.assign(new Error('Izin lokasi ditolak'), { code: 'DENIED' }); }, unwatch: async () => {} };
  const errs = [];
  watchPosition(() => {}, (e) => errs.push(e), null, plugin);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(errs[0].code, 1);
});

test('Lokasi switched on later: the live position starts by itself; an old fix is dated by its real age', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { watchPosition } = await import('../web/js/gps.js');
  let on = false, tries = 0, emit; const errors = [], fixes = [];
  const plugin = { addListener: (_, cb) => { emit = cb; return { remove() {} }; }, unwatch: async () => {}, watch: async () => { tries++; if (!on) throw Object.assign(new Error('Lokasi HP mati'), { code: 'GPS_OFF' }); } };
  const stop = watchPosition((f) => fixes.push(f), (e) => errors.push(e.code), null, plugin);
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  await settle(); assert.deepEqual([tries, errors.length], [1, 1]);
  on = true; t.mock.timers.tick(4000); await settle(); assert.deepEqual([tries, errors.length], [2, 1]);
  emit({ lat: 1, lon: 117, acc: 4, t: 5, age: 3600000 }); // last known position, an hour old, on a phone with a wrong clock
  assert.ok(Math.abs(Date.now() - 3600000 - fixes[0].t) < 1000);
  stop();
});
