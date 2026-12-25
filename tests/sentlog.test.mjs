import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSentLog } from '../web/js/sentlog.js';

const mem = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) }; };

test('what was sent is kept newest first with the time it arrived, the last 300', () => {
  let t = 0; const log = createSentLog(mem(), () => new Date(Date.UTC(2026, 11, 25, 2, t++)).toISOString());
  log.feature([{ id: 'a', type_code: 'failure', name: 'F-01', pit: 'Utara', created_at: '2026-12-25T02:00:00.000Z', synced_at: '2026-12-25T02:00:00.004Z', geom: { type: 'LineString', coordinates: Array(5000).fill([577000, 129000]) }, attrs: { style: { color: '#16a34a' }, bukaan: 3 }, note: 'x' }]);
  log.feature([{ id: 'a', type_code: 'failure', name: 'F-01', pit: 'Utara', created_at: '2026-12-25T02:00:00.000Z', synced_at: '2026-12-25T02:09:00.000Z' }, { id: 'b', type_code: 'track', name: 'TR-01', pit: 'Utara', deleted: true, created_at: '2026-12-01T00:00:00Z', synced_at: '2026-12-25T02:09:00Z' }]);
  log.add({ kind: 'reading', row: { instrument_id: 'CM_P6_07', date: '2026-12-25', vals: { h: 1, v: 2 } } });
  assert.deepEqual(log.all().map((x) => [x.at.slice(14, 16), x.kind, x.act || '', x.row.name || x.row.instrument_id]),
    [['02', 'reading', '', 'CM_P6_07'], ['01', 'feature', 'Dihapus', 'TR-01'], ['01', 'feature', 'Diubah', 'F-01'], ['00', 'feature', 'Baru', 'F-01']]);
  assert.ok(JSON.stringify(log.all()).length < 1500, 'a long track is not copied into the log');
  assert.deepEqual(log.all()[3].row.attrs, { style: { color: '#16a34a' } });
  for (let i = 0; i < 400; i++) log.add({ kind: 'rain', row: { pit: 'Utara', date: '2026-12-25', mm: i } });
  assert.equal(log.all().length, 300); assert.equal(log.all()[0].row.mm, 399);
});

test('a full phone never stops the sending', () => {
  const log = createSentLog({ get: () => null, set() { throw new Error('QuotaExceededError'); }, remove() {} });
  log.add({ kind: 'rain', row: {} }); assert.deepEqual(log.all(), []);
});
