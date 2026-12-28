import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timed, withRows, feed, lastPlaces, placeOf, initials } from '../web/js/livefeed.js';
import { dayOf } from '../web/js/ui.js';

const at = (h, m = 0, d = 25) => new Date(2026, 11, d, h, m).toISOString(), ms = (...a) => Date.parse(at(...a));
const pt = (id, o = {}) => ({ id, type_code: 'rembesan', name: id, pit: 'Utara', geom: { type: 'Point', coordinates: [577000, 129000] }, created_by: 'm1', updated_by: 'm1', created_at: at(9), updated_at: at(9), synced_at: at(9), ...o });
const CM = { id: 'CM_1', kind: 'crack', pit: 'Utara', e: 577100, n: 129100, limits: { rate: [1, 2, 5], total: [10, 20, 30] }, active: true };
const rd = (id, date, vals, o = {}) => ({ instrument_id: id, date, vals, member_id: 'm2', updated_at: `${date}T02:00:00Z`, ...o });
const data = (o = {}) => ({ instruments: [CM], readings: [], rainfall: [], ...o });

test('a point counts from the clock of the phone, not from its arrival; an edit from the editor and his time', () => {
  const [offline, edited, fast, waiting] = timed([pt('x', { updated_at: at(8), created_at: at(12), synced_at: at(12) }), pt('y', { updated_at: at(13), synced_at: at(13), updated_by: 'm2' }), pt('z', { updated_at: at(23) }), { id: 'w', type_code: 'foto', geom: pt('w').geom, updated_at: at(14) }], 'me');
  assert.deepEqual([offline.t, offline.edited], [ms(8), false]); assert.deepEqual([edited.edited, edited.made, edited.by, edited.maker], [true, ms(9), 'm2', 'm1']);
  assert.equal(fast.t, ms(9), 'a clock that runs ahead does not put a point in the future'); assert.deepEqual([waiting.t, waiting.by], [ms(14), 'me'], 'not sent yet: mine');
  assert.equal(timed([pt('track', { local: true })], 'me').length, 0, 'a track that never left this phone is not news');
});
test('warning level per reading: rate or total, none without limits; one no longer in use keeps its mark', () => {
  const [a, b, c] = withRows(data({ instruments: [CM, { ...CM, id: 'CM_2', limits: {} }, { ...CM, id: 'CM_3', active: false }], readings: [rd('CM_1', '2026-12-24', { h: 7.5, v: 0 }), rd('CM_1', '2026-12-23', { h: 5, v: 0 }), rd('CM_2', '2026-12-24', { h: 99, v: 0 })] }));
  assert.deepEqual([a.level, a.last.rate, a.rows[0].date], [2, 2.5, '2026-12-23']); assert.equal(b.level, null); assert.equal(c.active, false);
});
test('newest first; a month imported from Excel is one line', () => {
  const readings = Array.from({ length: 30 }, (_, i) => rd('CM_1', `2026-11-${String(i + 1).padStart(2, '0')}`, { h: i, v: 0 }, { updated_at: at(10) }));
  assert.deepEqual(feed(timed([pt('a'), pt('b', { updated_at: at(11), created_at: at(11), synced_at: at(11) })]), withRows(data({ readings }))).map((x) => x.id), ['b', 'CM_1 2026-11-30', 'a']);
});
test('last place of a person: only what was recorded in the field, a track by its end', () => {
  const pts = timed([pt('a', { updated_at: at(7), created_at: at(7) }), pt('t', { type_code: 'track', geom: { type: 'LineString', coordinates: [[1, 2], [577500, 129500]] }, updated_at: at(11), created_at: at(11), synced_at: at(11) }), pt('lim', { type_code: 'batas', created_by: 'adm', geom: { type: 'LineString', coordinates: [[1, 2], [3, 4], [5, 6]] } }), pt('fixed', { created_by: 'm2', created_at: at(6), updated_at: at(14), synced_at: at(14), updated_by: 'adm' })]);
  const insts = withRows(data({ readings: [rd('CM_1', '2026-12-25', { h: 1, v: 0 }, { updated_at: at(10) }), rd('CM_1', '2026-12-01', { h: 1, v: 0 }, { member_id: 'adm', updated_at: at(14) })] }));
  assert.deepEqual(lastPlaces(pts, insts, { m1: 'Budi', m2: 'Sari', adm: 'Admin' }).map((p) => [p.name, p.e, p.n, dayOf(new Date(p.t))]), [['Budi', 577500, 129500, '2026-12-25'], ['Sari', 577100, 129100, '2026-12-25']]);
  assert.equal(placeOf({ ...CM, e: null }), null); assert.deepEqual(['Budi Santoso', 'sari', "Al'x", ''].map(initials), ['BS', 'SA', 'AL', '?']);
});
