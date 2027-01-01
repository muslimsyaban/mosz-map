import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDxf, isBinaryDxf, parseDxfPoints } from '../web/js/eomdxf.js';

const enc = (s) => new TextEncoder().encode(s), g = (...p) => p.map(([c, v]) => `${c}\n${v}\n`).join('');
const at = (x, y, z) => [[10, x], [20, y], [30, z]], file = (...e) => enc(g([0, 'SECTION'], [2, 'HEADER'], [9, '$EXTMIN'], ...at(1, 2, 3), [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES'], ...e.flat(), [0, 'ENDSEC'], [0, 'EOF']));
const list = (p) => Array.from({ length: p.n }, (_, i) => [p.xs[i], p.ys[i], p.zs[i]]);

test('points count as they are, a height of 0 or below included', () => {
  const b = file([[0, 'POINT'], [8, 'a'], ...at(500000, 100000, 0)], [[0, 'POINT'], ...at(500001, 100000, -3.5)]);
  assert.ok(isDxf(b)); assert.deepEqual(list(parseDxfPoints(b)), [[500000, 100000, 0], [500001, 100000, -3.5]]);
});
test('a line is cut into steps of 2 m at most, a closed one comes back to its start', () => {
  assert.deepEqual(list(parseDxfPoints(file([[0, 'LINE'], ...at(0, 0, 10), [11, 6], [21, 0], [31, 16]]))), [[0, 0, 10], [2, 0, 12], [4, 0, 14], [6, 0, 16]]);
  const vx = (...p) => [[0, 'VERTEX'], ...at(...p), [70, 32]], sq = (f) => [[0, 'POLYLINE'], ...at(0, 0, 0), [70, f], ...vx(0, 0, 5), ...vx(2, 0, 5), ...vx(2, 4, 5), [0, 'SEQEND']];
  assert.equal(parseDxfPoints(file(sq(8))).n, 4); assert.equal(parseDxfPoints(file(sq(9))).n, 6);
});
test('flat lines without a height of their own are left out, contours with one are used', () => {
  const lw = (z) => [[0, 'LWPOLYLINE'], ...(z == null ? [] : [[38, z]]), [70, 0], [10, 0], [20, 0], [10, 2], [20, 0]], p = [[0, 'POINT'], ...at(9, 9, 9)];
  assert.equal(parseDxfPoints(file(lw(null), p)).n, 1); assert.deepEqual(list(parseDxfPoints(file(lw(25), p)))[1], [2, 0, 25]);
});
test('a drawing without any height is refused; text XYZ is no DXF; binary is recognised', () => {
  assert.throws(() => parseDxfPoints(file([[0, 'POINT'], ...at(1, 1, 0)])), /tidak punya elevasi/);
  assert.equal(isDxf(enc('574472.27 138187.01 63.00\n')), false); assert.ok(isBinaryDxf(enc('AutoCAD Binary DXF\r\n')));
});
