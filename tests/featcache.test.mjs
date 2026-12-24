import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeatureCache } from '../web/js/featcache.js';

const memStore = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) }; };
const T = Date.parse('2026-12-18T10:00:00Z');
const row = (id, synced, extra = {}) => ({ id, synced_at: new Date(synced).toISOString(), name: id, ...extra });

function fakeApi(server) {
  const calls = [];
  return {
    calls,
    async features(q = {}) { calls.push(['features', q.since ?? null]); if (server.offline) throw new Error('offline');
      return server.rows.filter((r) => !r.deleted && (!q.since || r.synced_at > q.since)); },
    async deletedSince(since) { calls.push(['deleted', since]); return server.rows.filter((r) => r.deleted && r.synced_at > since).map((r) => r.id); },
  };
}

test('first call downloads everything, later calls only changes', async () => {
  const server = { rows: [row('a', T), row('b', T + 1000)] };
  const api = fakeApi(server), storage = memStore();
  let now = T + 5000;
  const c = createFeatureCache({ api, storage, now: () => now });
  assert.deepEqual((await c.all()).map((r) => r.id), ['a', 'b']);
  assert.deepEqual(api.calls[0], ['features', null]);
  server.rows.push(row('c', T + 60_000));
  now = T + 70_000;
  assert.deepEqual((await c.all()).map((r) => r.id).sort(), ['a', 'b', 'c']);
  const since = api.calls.find((x, i) => i > 0 && x[0] === 'features')[1];
  assert.ok(since && Date.parse(since) <= T + 1000 - 60_000, `asks again with overlap: ${since}`); // overlap covers slow commits
});

test('changed and deleted rows are applied', async () => {
  const server = { rows: [row('a', T), row('b', T)] };
  const api = fakeApi(server);
  let now = T + 1000;
  const c = createFeatureCache({ api, storage: memStore(), now: () => now });
  await c.all();
  server.rows[0] = row('a', T + 50_000, { name: 'A-baru' });
  server.rows[1] = row('b', T + 50_000, { deleted: true });
  now = T + 60_000;
  const got = await c.all();
  assert.deepEqual(got.map((r) => [r.id, r.name]), [['a', 'A-baru']]);
});

test('offline returns the saved copy', async () => {
  const server = { rows: [row('a', T)] };
  const storage = memStore();
  await createFeatureCache({ api: fakeApi(server), storage, now: () => T + 1000 }).all();
  server.offline = true;
  const again = createFeatureCache({ api: fakeApi(server), storage, now: () => T + 2000 }); // e.g. after app restart
  assert.deepEqual((await again.all()).map((r) => r.id), ['a']);
});

test('offline with nothing saved throws', async () => {
  await assert.rejects(createFeatureCache({ api: fakeApi({ rows: [], offline: true }), storage: memStore(), now: () => T }).all());
});

test('a full refresh happens once a day (permission changes, missed rows)', async () => {
  const server = { rows: [row('a', T)] };
  const api = fakeApi(server);
  let now = T + 1000;
  const c = createFeatureCache({ api, storage: memStore(), now: () => now });
  await c.all();
  now = T + 25 * 3_600_000;
  await c.all();
  assert.deepEqual(api.calls.filter((x) => x[0] === 'features').map((x) => x[1]), [null, null]);
});

test('clear forgets the copy (another member signs in)', async () => {
  const storage = memStore();
  const c = createFeatureCache({ api: fakeApi({ rows: [row('a', T)] }), storage, now: () => T });
  await c.all(); c.clear();
  await assert.rejects(createFeatureCache({ api: fakeApi({ rows: [], offline: true }), storage, now: () => T }).all());
});

test('a full phone storage still shows fresh rows', async () => {
  const storage = memStore(); storage.set = () => { throw new Error('QuotaExceededError'); };
  const got = await createFeatureCache({ api: fakeApi({ rows: [row('a', T)] }), storage, now: () => T }).all();
  assert.deepEqual(got.map((r) => r.id), ['a']);
});

test('what the server accepted stays on the phone when the next download fails', async () => {
  const server = { rows: [row('a', T), row('b', T)] }, storage = memStore(), api = fakeApi(server);
  let now = T + 1000;
  const c = createFeatureCache({ api, storage, now: () => now });
  await c.all();
  c.put([row('c', T + 2000), row('b', T + 2000, { deleted: true }), null]);
  server.offline = true; now = T + 3000;
  assert.deepEqual(c.saved().map((r) => r.id), ['a', 'c']);
  assert.deepEqual((await c.all()).map((r) => r.id), ['a', 'c']);
  // nothing downloaded yet: kept too, and the whole list is still asked for later
  const fresh = createFeatureCache({ api, storage: memStore(), now: () => now });
  fresh.put([row('c', T + 2000)]); assert.deepEqual((await fresh.all()).map((r) => r.id), ['c']);
  server.offline = false; server.rows.push(row('c', T + 2000)); assert.deepEqual((await fresh.all()).map((r) => r.id), ['a', 'b', 'c']);
});

test('a slow download that started before the save does not wipe it out', async () => {
  const server = { rows: [row('a', T)] }, api = fakeApi(server); let now = T + 1000, answer;
  const slow = { ...api, features: () => new Promise((r) => { answer = r; }), deletedSince: async () => [] };
  for (const first of [true, false]) {
    const storage = memStore(); if (!first) await createFeatureCache({ api, storage, now: () => now }).all();
    const c = createFeatureCache({ api: slow, storage, now: () => now }), all = c.all();
    now += 1000; c.put([row('baru', now)]); answer([row('a', T)]);
    assert.deepEqual((await all).map((r) => r.id), ['a', 'baru'], `first download: ${first}`);
    assert.deepEqual(c.saved().map((r) => r.id), ['a', 'baru']);
  }
});
