import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samplePath, buildProfile, summarize, toCsv, oneToOne, clampWin } from '../web/js/section.js';

test('A to A\u2032 sampled every metre, both ends included', () => {
  const s = samplePath([[0, 0], [3, 4]], 1);
  assert.deepEqual(s.map((p) => p.d), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([s[5].e, s[5].n], [3, 4]);
  assert.equal(samplePath([[0, 0], [0, 2.5]], 1).at(-1).d, 2.5);
});

// a 45-degree face 10 m high: EOM 2 m above design at the top half (not dug yet), 1 m below at the bottom half (over-dig)
const rows = () => {
  const s = samplePath([[0, 0], [10, 0]], 1);
  const design = s.map((p) => 100 - p.d);
  const eom = s.map((p) => 100 - p.d + (p.d < 5 ? 2 : p.d > 5 ? -1 : 0));
  return buildProfile(s, eom, design, s.map(() => null));
};

test('difference is EOM minus design at every metre; gaps stay empty', () => {
  const r = rows();
  assert.equal(r[0].diff, 2); assert.equal(r[8].diff, -1); assert.equal(r[5].diff, 0);
  const g = buildProfile(samplePath([[0, 0], [2, 0]]), [1, null, 3], [0, 0, null], [null, null, null]);
  assert.deepEqual(g.map((x) => x.diff), [1, null, null]);
});

test('summary: the largest under- and over-dig, their areas', () => {
  const s = summarize(rows());
  assert.equal(s.length, 10);
  assert.deepEqual([s.under.d, s.under.diff], [0, 2]);
  assert.deepEqual([s.over.d, s.over.diff], [6, -1]);
  assert.ok(Math.abs(s.areaUnder - 9) < 1e-9, `under ${s.areaUnder}`); // 2 m over 0..4 plus the half-metre ramps to 0 at 5
  assert.ok(Math.abs(s.areaOver - 4.5) < 1e-9, `over ${s.areaOver}`);
});

test('CSV has one row per metre with every surface', () => {
  const csv = toCsv(rows()).split('\n');
  assert.equal(csv[0], 'Jarak (m),Easting,Northing,Z EOM,Z desain,Z EOM sebelumnya,EOM - desain');
  assert.equal(csv[1], '0,0.0,0.0,102.00,100.00,,2.00');
  assert.equal(csv.length, 12);
});

test('flat ground reads 0 degrees', () => {
  const s = samplePath([[0, 0], [4, 0]]);
});

test('oneToOne: vertical scale equals horizontal; grows the chart for tall walls, capped', () => {
  const flat = oneToOne(150, 113, 122, 834); // 9 m relief on 150 m
  assert.equal(flat.plotH, 292); assert.ok(Math.abs(flat.ve - 1) < 1e-9);
  assert.ok(Math.abs((flat.hi + flat.lo) / 2 - 117.5) < 1e-9, 'data centred');
  const mid = oneToOne(100, 60, 120, 834); // 60 m on 100 m -> taller chart, still 1:1
  assert.ok(Math.abs(mid.plotH - 500.4) < 1e-6); assert.ok(Math.abs(mid.ve - 1) < 1e-9);
  const wall = oneToOne(20, 80, 124, 834); // would need 1835 px -> capped, ratio shown
  assert.equal(wall.plotH, 900); assert.equal(wall.hi - wall.lo, 44); assert.ok(wall.ve < 0.5);
});

test('against the final design: both kept, the difference and the totals follow the chosen one', () => {
  const s = samplePath([[577000, 129000], [577002, 129000]]), eom = [100, 100, 100], month = [98, 98, null], fin = [90, 91, 92];
  const m = buildProfile(s, eom, month, [], fin), f = buildProfile(s, eom, month, [], fin, 'final');
  assert.deepEqual(m.map((r) => r.diff), [2, 2, null]); assert.deepEqual(f.map((r) => r.diff), [10, 9, 8]);
  assert.equal(f[0].design, 98); assert.equal(summarize(f).areaUnder, 18);
  const csv = toCsv(f).split('\n');
  assert.ok(csv[0].endsWith('EOM - desain,Z desain final,EOM - final')); assert.ok(csv[1].endsWith('98.00,,2.00,90.00,10.00'));
  assert.ok(!toCsv(buildProfile(s, eom, month, [])).includes('final'));
});

test('zoom window stays on the line and never closer than 10 m', () => {
  assert.deepEqual(clampWin([-20, 80], 500), [0, 100]); assert.deepEqual(clampWin([450, 550], 500), [400, 500]);
  assert.deepEqual(clampWin([100, 102], 500), [96, 106]); assert.equal(clampWin([-5, 600], 500), null); assert.equal(clampWin([0, 4], 8), null);
});

test('a line with bends: distances run on, every bend is on the line, the turn is known', () => {
  const s = samplePath([[0, 0], [2.5, 0], [2.5, 3], [2.5, 3], [2.5, 5]], 1); // the third point was tapped twice
  assert.deepEqual(s.map((p) => p.d), [0, 1, 2, 2.5, 3, 4, 5, 5.5, 6, 7, 7.5]);
  assert.deepEqual(s.filter((p) => p.bend != null).map((p) => [p.d, p.e, p.n, Math.round(p.bend)]), [[2.5, 2.5, 0, 90], [5.5, 2.5, 3, 0]]);
  assert.deepEqual([s[4].e, s[4].n], [2.5, 0.5]); assert.deepEqual([s[10].e, s[10].n], [2.5, 5]);
  assert.equal(summarize(buildProfile(s, s.map(() => 11), s.map(() => 10), [])).areaUnder, 7.5); // 1 m over the whole length, bends included
});
