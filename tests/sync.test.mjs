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
