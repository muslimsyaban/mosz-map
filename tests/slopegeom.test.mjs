import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slopeWalls } from '../web/js/slopegeom.js';

// a pit: crest at 100, two 10 m benches at 45 deg with a 5 m berm, 40 m floor, then a 20 m wall at 30 deg
const KNOTS = [[0, 100], [20, 100], [30, 90], [35, 90], [45, 80], [85, 80], [85 + 20 / Math.tan(Math.PI / 6), 100], [140, 100]];
const zAt = (d) => { const i = Math.max(1, KNOTS.findIndex(([x]) => x >= d)); const [a, b] = [KNOTS[i - 1], KNOTS[i]]; return a[1] + ((b[1] - a[1]) * (d - a[0])) / (b[0] - a[0]); };
const sample = (step, f = zAt) => Array.from({ length: Math.floor(140 / step) + 1 }, (_, i) => ({ d: i * step, z: f(i * step) }));
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`);

test('pit: both walls with overall height, width and angle, benches and berm', () => {
  const [l, r, ...rest] = slopeWalls(sample(0.25), 0.15); assert.equal(rest.length, 0);
  near(l.h, 20, 0.2, 'height'); near(l.w, 25, 0.5, 'width'); near(l.deg, 38.66, 0.6, 'overall');
  assert.equal(l.faces.length, 2); assert.equal(l.berms.length, 1); near(l.berms[0].w, 5, 0.5, 'berm');
  for (const f of l.faces) { near(f.h, 10, 0.3, 'bench height'); near(f.deg, 45, 1.3, 'bench angle'); }
  assert.equal(r.faces.length, 1); assert.equal(r.berms.length, 0); near(r.deg, 30, 0.6, 'other wall'); near(r.h, 20, 0.2, 'other height');
});

test('survey noise and small bumps do not make benches; a gap in the data is not measured across', () => {
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6;
  const w = slopeWalls(sample(1, (d) => zAt(d) + rnd()), 0.75);
  assert.equal(w.length, 2); near(w[0].deg, 38.66, 3, 'noisy overall'); near(w[1].deg, 30, 2, 'noisy other');
  const gap = sample(0.25).map((p) => (p.d > 31 && p.d < 34 ? { d: p.d, z: null } : p)), g = slopeWalls(gap, 0.15);
  assert.ok(g.every((x) => x.to.d <= 31 || x.from.d >= 34));
  assert.deepEqual(slopeWalls(sample(1, () => 50), 0.15), []); assert.deepEqual(slopeWalls([], 0.15), []);
});

test('a line that bends: each straight stretch is measured by itself, a slight kink is not a bend', () => {
  const at = (deg) => sample(0.25).map((p) => (p.d === 32 ? { ...p, bend: deg } : p)); // on the berm of the first wall
  const w = slopeWalls(at(40), 0.15); assert.equal(w.length, 3); assert.ok(w[0].to.d <= 32 && w[1].from.d >= 32); near(w[0].deg, 45, 1.3, 'upper bench'); near(w[1].deg, 45, 1.3, 'lower bench');
  assert.equal(slopeWalls(at(5), 0.15).length, 2);
});
