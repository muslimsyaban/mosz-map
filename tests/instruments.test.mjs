import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gwlRows, crackRows, drainRows, crackLevel, LEVELS, crackOther } from '../web/js/instruments.js';
import { nextId, borrowedLimits, parseLimits } from '../web/js/instruments.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test('GWL like NGP_25_07: water level elevation and change since the previous reading', () => {
  const inst = { id: 'NGP_25_07', z: 134.69, pit: 'Utara' };
  const r = gwlRows(inst, [{ date: '2025-05-29', vals: { depth: 24.88 } }, { date: '2025-05-28', vals: { depth: 27 } }], [{ pit: 'Utara', date: '2025-05-29', mm: 12 }]);
  assert.deepEqual(r.map((x) => x.date), ['2025-05-28', '2025-05-29']);
  near(r[0].elev, 107.69, 'elev 1'); assert.equal(r[0].dev, null);
  near(r[1].elev, 109.81, 'elev 2'); near(r[1].dev, 2.12, 'deviasi');
  assert.equal(r[1].rain, 12); assert.equal(r[0].rain, null);
});

test('crack meter like CM_P6_01 and CM_P6_03: changes, rate over the real days, total', () => {
  const r = crackRows([{ date: '2026-10-08', vals: { h: 6.3, v: 6 } }, { date: '2026-10-09', vals: { h: 13.9, v: 13.2 } }]);
  near(r[0].dh, 6.3, 'first ΔH is the reading'); near(r[0].rate, Math.hypot(6.3, 6), 'first rate');
  near(r[1].dh, 7.6, 'ΔH'); near(r[1].dv, 7.2, 'ΔV');
  near(r[1].rate, 10.469001862641921, 'rate matches the owner file'); near(r[1].total, Math.hypot(13.9, 13.2), 'total = √(H²+V²)');
  const gap = crackRows([{ date: '2026-10-08', vals: { h: 11, v: 0.5 } }, { date: '2026-10-10', vals: { h: 43, v: 18 } }]);
  near(gap[1].rate, 36.47259244967377 / 2, 'two days between readings');
});

test('crack warning: the higher of rate and total decides waspada, siaga or awas', () => {
  const limits = { rate: [1, 2, 5], total: [10, 20, 30] };
  assert.equal(crackLevel({ rate: 0.5, total: 5 }, limits), 0);
  assert.equal(crackLevel({ rate: 1.2, total: 5 }, limits), 1);
  assert.equal(crackLevel({ rate: 0.2, total: 25 }, limits), 2);
  assert.equal(crackLevel({ rate: 6, total: 12 }, limits), 3);
  assert.equal(crackLevel({ rate: 9, total: 99 }, {}), 0, 'no limits set: no warning');
  assert.deepEqual(LEVELS.map((l) => l.label), ['Normal', 'Waspada', 'Siaga', 'Awas']);
});

test('drainhole: discharge as entered, with that day\u2019s rain for the pit', () => {
  const r = drainRows({ id: 'NGD_26_05', pit: 'Utara' }, [{ date: '2026-09-04', vals: { debit: 0.7 } }], [{ pit: 'Utara', date: '2026-09-04', mm: 0, hours: 0 }]);
  assert.deepEqual(r, [{ date: '2026-09-04', debit: 0.7, hours: 0, rain: 0 }]);
});

test('the next ID in the series people already use', () => {
  const list = [['NGP_25_06', 'gwl', 'Utara'], ['NGP_25_07', 'gwl', 'Utara'], ['CM_P6_09', 'crack', 'Utara'], ['CM_P6_10', 'crack', 'Utara'], ['CM_S1_02', 'crack', 'Selatan'], ['LAMA', 'gwl', 'Utara']].map(([id, kind, pit]) => ({ id, kind, pit }));
  assert.equal(nextId(list, 'gwl', 'Utara', 26), 'NGP_26_01', 'a new year starts again');
  assert.equal(nextId([...list, { id: 'ngp_26_03', kind: 'gwl', pit: 'Selatan' }], 'gwl', 'Utara', 26), 'NGP_26_04', 'never one that is taken');
  assert.equal(nextId(list, 'gwl', 'Utara', 25), 'NGP_25_08');
  assert.equal(nextId(list, 'crack', 'Utara', 26), 'CM_P6_11');
  assert.equal(nextId(list, 'crack', 'Selatan', 26), 'CM_S1_03');
  assert.equal(nextId(list, 'drainhole', 'Utara', 26), '');
});

test('a new crack meter borrows the limits of its own pit first', () => {
  const l = (n) => ({ rate: [n, n + 1, n + 2], total: [] });
  const list = [{ id: 'A', kind: 'crack', pit: 'Selatan', limits: l(5), updated_at: '2026-12-24' }, { id: 'B', kind: 'crack', pit: 'Utara', limits: l(1), updated_at: '2026-12-01' }, { id: 'C', kind: 'crack', pit: 'Utara', limits: {}, updated_at: '2026-12-23' }];
  assert.equal(borrowedLimits(list, 'Utara').from, 'B'); assert.equal(borrowedLimits(list, 'Lain').from, 'A'); assert.equal(borrowedLimits([], 'Utara'), null);
});

test('limits as an admin types them; anything unclear is refused instead of switching the warning off', () => {
  for (const [t, v] of [['1, 2, 5', [1, 2, 5]], ['0,5; 1; 2', [0.5, 1, 2]], ['0,5, 1, 2,5', [0.5, 1, 2.5]], ['1,2,5', [1, 2, 5]], ['0.5 1 2', [0.5, 1, 2]], ['10', [10]], ['', []], ['5, 2, 1', null], ['satu', null], ['1, 2, 3, 4', null], ['1, 1, 2', null]]) assert.deepEqual(parseLimits(t), v, t);
});

test('a crack meter read either way: the total gives the movement and the movement gives the total, also after days without a reading', () => {
  assert.equal(crackOther(13.3, { moved: 0.6 }), 13.9); assert.equal(crackOther(13.3, { total: 13.9 }), 0.6);
  assert.equal(crackOther(null, { total: 2 }), 2); assert.equal(crackOther(5, { total: 4.2 }), -0.8);
  // read on the 20th, forgotten for four days: the total of the 25th brings the rate per day back
  const [, r] = crackRows([{ date: '2026-12-20', vals: { h: 10, v: 4 } }, { date: '2026-12-25', vals: { h: crackOther(10, { moved: 2.5 }), v: 4 } }]);
  assert.deepEqual([r.h, r.days, r.rate], [12.5, 5, 0.5]);
});
