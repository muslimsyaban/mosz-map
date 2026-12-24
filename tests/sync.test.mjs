import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox } from '../web/js/sync.js';

const memStore = () => { const m = new Map(); return { get: (k) => m.get(k), set: (k, v) => m.set(k, v) }; };
const err = (code) => Object.assign(new Error(code), { code });

test('flush removes applied rows', async () => {
  const api = { upsertFeatures: async (rows) => rows.map((r) => ({ id: r.id, status: 'applied', row: { ...r, name: 'F-01' } })) };
  const ob = createOutbox(memStore(), api);
  const row = ob.add({ type_code: 'failure', pit: 'Utara' });
  assert.ok(row.id && row.updated_at);
  const r = await ob.flush();
  assert.equal(r.applied, 1);
  assert.equal(ob.pending().length, 0);
});

test('stale result removes the row and returns the server copy', async () => {
  const server = { id: 'x', note: 'server', updated_at: '2026-12-18T10:00:00Z' };
  const api = { upsertFeatures: async (rows) => rows.map((r) => ({ id: r.id, status: 'stale', row: { ...server, id: r.id } })) };
  const ob = createOutbox(memStore(), api);
  ob.add({ note: 'lama' });
  const r = await ob.flush();
  assert.equal(r.stale.length, 1);
  assert.equal(r.stale[0].note, 'server');
  assert.equal(ob.pending().length, 0);
});

test('revoked keeps every pending row', async () => {
  const api = { upsertFeatures: async () => { throw err('revoked'); } };
  const ob = createOutbox(memStore(), api);
  ob.add({}); ob.add({});
  const r = await ob.flush();
  assert.equal(r.error, 'revoked');
  assert.equal(ob.pending().length, 2);
});

test('offline keeps rows, and rows survive a new outbox on the same storage', async () => {
  const store = memStore();
  const ob = createOutbox(store, { upsertFeatures: async () => { throw err('offline'); } });
  ob.add({ note: 'a' });
  assert.equal((await ob.flush()).error, 'offline');
  const ob2 = createOutbox(store, { upsertFeatures: async (rows) => rows.map((r) => ({ id: r.id, status: 'applied', row: r })) });
  assert.equal(ob2.pending().length, 1);
  assert.equal((await ob2.flush()).applied, 1);
});

test('denied rows stay out of the queue and are reported', async () => {
  const api = { upsertFeatures: async (rows) => rows.map((r) => ({ id: r.id, status: 'denied', row: null })) };
  const ob = createOutbox(memStore(), api);
  ob.add({});
  const r = await ob.flush();
  assert.equal(r.denied.length, 1);
  assert.equal(ob.pending().length, 0);
});

test('denied rows are kept aside for the user, not lost', async () => {
  const api = { upsertFeatures: async (rows) => rows.map((r) => ({ id: r.id, status: 'denied', row: null })) };
  const store = memStore();
  const ob = createOutbox(store, api);
  ob.add({ note: 'catatan penting' });
  await ob.flush();
  assert.equal(ob.pending().length, 0);
  assert.equal(createOutbox(store, api).denied()[0].note, 'catatan penting');
});

test('many rows go in small batches: what already arrived stays sent when the signal drops halfway', async () => {
  let calls = 0;
  const api = { upsertFeatures: async (rows) => { if (++calls > 1) throw err('offline'); return rows.map((r) => ({ id: r.id, status: 'applied', row: r })); } };
  const ob = createOutbox(memStore(), api);
  const track = { type: 'LineString', coordinates: Array.from({ length: 3000 }, (_, i) => [577000.1 + i, 129300.5]) }; // about 57 kB
  for (let i = 0; i < 3; i++) ob.add({ type_code: 'track', geom: track });
  const r = await ob.flush();
  assert.equal(r.error, 'offline'); assert.equal(r.applied, 1); assert.equal(ob.pending().length, 2);
});

test('a refused row can be sent again, changed, or dropped', async () => {
  let ok = false;
  const api = { upsertFeatures: async (rows) => rows.map((r) => ({ id: r.id, status: ok ? 'applied' : 'denied', row: ok ? r : null })) };
  const ob = createOutbox(memStore(), api);
  const [a, b, c] = ['a', 'b', 'c'].map((note) => ob.add({ note }));
  await ob.flush(); assert.equal(ob.denied().length, 3);
  ob.retry(a.id); assert.deepEqual([ob.pending().length, ob.denied().length], [1, 2]);
  ob.add({ ...b, note: 'b diubah' }); assert.deepEqual([ob.pending().length, ob.denied().length], [2, 1], 'the changed copy replaces the refused one');
  ob.remove(c.id); assert.equal(ob.denied().length, 0);
  ob.remove(b.id); assert.equal(ob.pending().length, 1, 'a row that was never sent can be dropped too');
  ok = true; assert.equal((await ob.flush()).applied, 1);
});

test('the server version is handed over before the row leaves the queue', async () => {
  const store = memStore(), kept = [];
  const api = { upsertFeatures: async (rows) => rows.map((r) => (r.note === 'tolak' ? { id: r.id, status: 'denied', row: null } : { id: r.id, status: 'applied', row: { id: r.id, name: 'P-01' } })) };
  const ob = createOutbox(store, api, (rows) => kept.push([rows.map((r) => r?.name), ob.pending().length]));
  ob.add({ note: 'a' }); ob.add({ note: 'tolak' }); await ob.flush();
  assert.deepEqual(kept, [[['P-01', undefined], 2]]); assert.equal(ob.pending().length, 0);
});
