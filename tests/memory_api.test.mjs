import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makeMemoryApi, demoSeed } from '../web/js/memory-api.js';

const memStore = () => { const m = new Map(); return { get: (k) => m.get(k), set: (k, v) => m.set(k, v) }; };
const pt = (o = {}) => ({ id: randomUUID(), type_code: 'failure', pit: 'Utara', geom: { type: 'Point', coordinates: [1, 2] }, attrs: {}, note: '', updated_at: '2026-12-18T10:00:00Z', ...o });

function api() { const store = memStore(); demoSeed(store); return { store, a: makeMemoryApi({ store, session: memStore() }) }; }

test('redeem accepts sloppy code', async () => {
  const { a } = api();
  const me = await a.redeem('gam 7k3p q9xd', 'HP');
  assert.equal(me.role, 'anggota');
});

test('names, stale and pit rules match the database', async () => {
  const { a } = api();
  await a.redeem('GAM-7K3P-Q9XD', 'HP');
  const r = await a.upsertFeatures([pt(), pt()]);
  assert.deepEqual(r.map((x) => x.row.name), ['F-01', 'F-02']);
  const old = { ...r[0].row, updated_at: '2026-12-18T09:00:00Z' };
  assert.equal((await a.upsertFeatures([old]))[0].status, 'stale');
  assert.equal((await a.upsertFeatures([pt({ type_code: 'rockmass' })]))[0].status, 'denied');
});

test('revoked code throws revoked', async () => {
  const { store, a } = api();
  await a.redeem('GAM-7K3P-Q9XD', 'HP');
  const admin = makeMemoryApi({ store, session: memStore() });
  await admin.signInAdmin('admin@demo', 'demo');
  await admin.revokeCode('GAM-7K3P-Q9XD');
  await assert.rejects(a.upsertFeatures([pt()]), (e) => e.code === 'revoked');
});

test('offline flag throws offline', async () => {
  const { a } = api();
  await a.redeem('GAM-7K3P-Q9XD', 'HP');
  a.offline = true;
  await assert.rejects(a.upsertFeatures([pt()]), (e) => e.code === 'offline');
});
