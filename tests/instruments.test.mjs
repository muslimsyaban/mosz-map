import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gwlRows, crackRows, drainRows, crackLevel, LEVELS } from '../web/js/instruments.js';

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
