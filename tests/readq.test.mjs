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

test('a reading the server refuses is set aside, the others still go', async () => {
  const api = fakeApi('denied');
  const q = createReadingQueue(mem(), api);
  q.reading({ instrument_id: 'NO', date: '2026-12-21', vals: { depth: 1 } });
  q.reading({ instrument_id: 'NGP_25_07', date: '2026-12-21', vals: { depth: 2 } });
  const r = await q.flush();
  assert.equal(r.sent, 1); assert.equal(r.denied.length, 1);
  assert.equal(q.pending().length, 0);
});
