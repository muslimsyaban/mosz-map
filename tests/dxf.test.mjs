import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseDxf } from '../web/js/dxf.js';

const mini = readFileSync(new URL('./fixtures/mini-design.dxf', import.meta.url), 'latin1');

test('reads polylines, 3D polylines, lines and points with their colours', () => {
  const d = parseDxf(mini);
  assert.equal(d.lines.length, 8); // 6 LWPOLYLINE + 1 POLYLINE + 1 LINE
  assert.equal(d.points.length, 1);
  const crest = d.lines.filter((l) => l.color === 3);
  assert.equal(crest.length, 3, 'two crests + one BYLAYER on a green layer');
  assert.deepEqual(d.lines[0].pts[0], [576600, 129100, 120]);
  assert.equal(d.lines[0].closed, true);
  const ramp = d.lines.find((l) => l.color === 4);
  assert.deepEqual(ramp.pts.map((p) => p[2]), [100, 105, 120]);
  const line = d.lines.find((l) => l.color === 30);
  assert.deepEqual(line.pts, [[576600, 129100, 120], [576620, 129120, 110]]);
  assert.deepEqual(d.colors, { 1: 3, 3: 3, 4: 1, 6: 1, 30: 1 }); // lines and points per colour
});

test('rejects text that is not a DXF', () => {
  assert.throws(() => parseDxf('hello'), /bukan file DXF/);
});

test('the owner\u2019s December design reads like ezdxf counts it (local file only)', { skip: !existsSync('/home/claude/samples/design.dxf') }, () => {
  const d = parseDxf(readFileSync('/home/claude/samples/design.dxf', 'latin1'));
  assert.equal(d.lines.length, 702);
  assert.equal(d.points.length, 532);
  assert.equal(d.lines.reduce((s, l) => s + l.pts.length, 0) + d.points.length, 13116);
  assert.deepEqual(Object.keys(d.colors).map(Number).sort((a, b) => a - b), [1, 3, 4, 5, 6, 7, 30, 192]);
});
