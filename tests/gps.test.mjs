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
