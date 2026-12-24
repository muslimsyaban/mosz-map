import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadingQueue } from '../web/js/readq.js';

const mem = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const fakeApi = (mode = 'ok') => {
  const sent = { readings: [], rain: [] };
  const go = (list) => async (rows) => {
    if (mode === 'offline') throw Object.assign(new Error('x'), { code: 'offline' });
    if (mode === 'denied' && rows[0].instrument_id === 'NO') throw Object.assign(new Error('Anda tidak boleh mengisi instrumen NO'), { code: 'denied' });
    list.push(...rows); return rows.length;
  };
  return { sent, saveReadings: go(sent.readings), saveRainfall: go(sent.rain) };
};

test('a reading typed twice the same day stays one in the queue, the latest', () => {
  const q = createReadingQueue(mem(), fakeApi());
  q.reading({ instrument_id: 'CM_P6_01', date: '2026-12-21', vals: { h: 6.3, v: 6 } });
  q.reading({ instrument_id: 'CM_P6_01', date: '2026-12-21', vals: { h: 6.5, v: 6 } });
  q.rain({ pit: 'Utara', date: '2026-12-21', mm: 12, hours: 2 });
  assert.equal(q.pending().length, 2);
  assert.equal(q.pending()[0].row.vals.h, 6.5);
  assert.ok(q.pending()[0].row.updated_at);
});

test('offline: everything waits; with signal it is sent and the queue empties', async () => {
  const store = mem();
  const off = createReadingQueue(store, fakeApi('offline'));
  off.reading({ instrument_id: 'NGP_25_07', date: '2026-12-20', vals: { depth: 8.2 } });
  assert.equal((await off.flush()).error, 'offline');
  assert.equal(off.pending().length, 1);
  const api = fakeApi();
  const on = createReadingQueue(store, api);
  const r = await on.flush();
  assert.equal(r.sent, 1); assert.equal(on.pending().length, 0);
  assert.equal(api.sent.readings[0].date, '2026-12-20', 'keeps the day it was typed');
});

test('a reading the server refuses is kept with the reason, the others still go', async () => {
  const api = fakeApi('denied');
  const q = createReadingQueue(mem(), api);
  q.reading({ instrument_id: 'NO', date: '2026-12-21', vals: { depth: 1 } });
  q.reading({ instrument_id: 'NGP_25_07', date: '2026-12-21', vals: { depth: 2 } });
  const r = await q.flush();
  assert.equal(r.sent, 1); assert.equal(r.denied.length, 1);
  assert.equal(q.pending().length, 0, 'not sent over and over');
  const [bad] = q.refused();
  assert.match(bad.refused, /tidak boleh/); assert.equal(bad.row.vals.depth, 1, 'the number is still here');
  q.retry(bad.key); assert.equal(q.pending().length, 1); assert.equal(q.refused().length, 0);
  q.remove(bad.key); assert.equal(q.pending().length, 0);
});

// a server that already has NGP_26_01, added by someone else
const taken = () => {
  const log = [];
  return { log, addInstrument: async (r) => { log.push(`add ${r.id}`); if (r.id === 'NGP_26_01') throw Object.assign(new Error('ID NGP_26_01 sudah dipakai'), { code: 'denied' }); },
    fixInstrument: async (r) => { log.push(`fix ${r.id} z=${r.z}`); }, deleteReading: async (id, d) => { log.push(`hapus ${id} ${d}`); },
    saveReadings: async ([r]) => { log.push(`baca ${r.instrument_id}`); return 1; }, saveRainfall: async () => 1 };
};

test('a new instrument goes before its first reading', async () => {
  const api = taken(), q = createReadingQueue(mem(), api);
  q.reading({ instrument_id: 'NGP_26_02', date: '2026-12-24', vals: { depth: 3 } });
  q.instrument({ id: 'NGP_26_02', kind: 'gwl', pit: 'Utara', e: 577000, n: 129300, z: null });
  assert.equal((await q.flush()).sent, 2);
  assert.deepEqual(api.log, ['add NGP_26_02', 'baca NGP_26_02']);
});

test('ID already used by someone: the reading is held back, and both go after the ID is changed', async () => {
  const api = taken(), q = createReadingQueue(mem(), api);
  q.instrument({ id: 'NGP_26_01', kind: 'gwl', pit: 'Utara', e: 577000, n: 129300, z: null });
  q.reading({ instrument_id: 'NGP_26_01', date: '2026-12-24', vals: { depth: 3 } });
  const r = await q.flush();
  assert.equal(r.denied.length, 1);
  assert.deepEqual(api.log, ['add NGP_26_01'], 'never written into the other instrument');
  assert.equal(q.pending().length, 0); assert.equal(q.held('NGP_26_01').length, 1);
  q.rename('NGP_26_01', 'NGP_26_03');
  await q.flush();
  assert.deepEqual(api.log.slice(1), ['add NGP_26_03', 'baca NGP_26_03']);
  assert.equal(q.all().length, 0);
});

test('correcting an instrument that is not sent yet stays one entry; one already on the server is a correction', async () => {
  const api = taken(), q = createReadingQueue(mem(), api);
  q.instrument({ id: 'NGP_26_02', kind: 'gwl', pit: 'Utara', e: 577000, n: 129300, z: null });
  q.instrument({ id: 'NGP_26_02', fix: true, z: 101.5 });
  assert.equal(q.all().length, 1); assert.equal(q.all()[0].row.kind, 'gwl'); assert.equal(q.all()[0].row.z, 101.5);
  q.instrument({ id: 'NGP_25_07', fix: true, z: 99 });
  await q.flush();
  assert.deepEqual(api.log, ['add NGP_26_02', 'fix NGP_25_07 z=99']);
});

test('a wrong reading: not sent yet is dropped with a delete, sent already is deleted on the server', async () => {
  const api = taken(), q = createReadingQueue(mem(), api);
  q.reading({ instrument_id: 'NGP_25_07', date: '2026-12-24', vals: { depth: 3 } });
  q.reading({ instrument_id: 'NGP_25_07', date: '2026-12-24', deleted: true });
  await q.flush();
  assert.deepEqual(api.log, ['hapus NGP_25_07 2026-12-24']);
});

test('dropping an instrument that was never sent drops its readings too', () => {
  const q = createReadingQueue(mem(), taken());
  q.instrument({ id: 'CM_9', kind: 'crack' }); q.reading({ instrument_id: 'CM_9', date: '2026-12-24', vals: { h: 1, v: 1 } }); q.rain({ pit: 'Utara', date: '2026-12-24', mm: 3 });
  q.remove('i|CM_9');
  assert.deepEqual(q.all().map((x) => x.kind), ['rain']);
});
