import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitRings, clipSurface, clipDesign } from '../web/js/pitlimit.js';
import { NODATA, TILE } from '../web/js/eom.js';

const L = [[576000, 129000], [576100, 129000], [576100, 129040], [576040, 129040], [576040, 129100], [576000, 129100]]; // an L-shaped pit, 40 m wide
const far = [[580000, 129000], [580020, 129000], [580020, 129020]];
const row = (o) => ({ type_code: 'batas', attrs: { batas_pit: true }, geom: { type: 'LineString', coordinates: L }, ...o });

test('only area outlines the admin ticked are limits', () => {
  assert.deepEqual(limitRings([row({}), row({ attrs: {} }), row({ type_code: 'track' }), row({ deleted: true }), row({ geom: { type: 'LineString', coordinates: L.slice(0, 2) } })]), [L]);
});

test('EOM: cells outside every outline are emptied, tiles left empty are dropped, the source stays whole', () => {
  const tiles = new Map(), full = () => new Int16Array(TILE * TILE).fill(1000);
  for (const k of ['1124/251', '1125/251', '1125/252', '1132/251']) tiles.set(k, full()); // 1125 * 512 = 576000, 251 * 512 = 128512, 1132 * 512 = 579584
  const r = clipSurface({ tiles, bbox: [575488, 128512, 580096, 129536] }, [L, far]);
  assert.deepEqual([...r.tiles.keys()].sort(), ['1125/251', '1125/252', '1132/251']);
  const z = (e, n) => { const c = Math.floor(e / 2), q = Math.floor(n / 2); const t = r.tiles.get(`${Math.floor(c / TILE)}/${Math.floor(q / TILE)}`); return t ? t[(q % TILE) * TILE + (c % TILE)] : NODATA; };
  assert.equal(z(576090, 129010), 1000); assert.equal(z(576010, 129020), 1000); assert.equal(z(576090, 129050) === 1000, false); assert.equal(z(576010, 128990), NODATA); assert.equal(z(580015, 129005), 1000);
  const cells = [...r.tiles.values()].reduce((s, t) => s + t.reduce((m, v) => m + (v !== NODATA), 0), 0);
  assert.ok(Math.abs(cells * 4 - 6600) < 60, `area ${cells * 4}`); // the L is 6 400 m2, the triangle 200 m2
  assert.deepEqual(r.bbox, [576000, 129000, 580020, 129100]);
  assert.ok(tiles.get('1124/251').every((v) => v === 1000));
  assert.equal(clipSurface({ tiles, bbox: [0, 0, 1, 1] }, []).tiles, tiles); // no outline: nothing is cut
});

test('design: a line crossing the outline is cut there with its height, one that leaves and returns becomes two', () => {
  const d = { name: 'D', bbox: [575900, 129000, 576200, 129100], points: [[576010, 129010, 5], [576090, 129090, 5]], lines: [
    { role: 'crest', pts: [[575950, 129020, 0], [576050, 129020, 100]] },
    { role: 'toe', pts: [[576020, 129050, 10], [576070, 129050, 20], [576070, 129020, 30]] },
    { role: 'toe', pts: [[577000, 129050, 10], [577070, 129050, 20]] } ] };
  const r = clipDesign(d, [L]);
  assert.deepEqual(r.lines.map((l) => [l.role, l.pts]), [
    ['crest', [[576000, 129020, 50], [576050, 129020, 100]]],
    ['toe', [[576020, 129050, 10], [576040, 129050, 14]]],
    ['toe', [[576070, 129040, 20 + 10 / 3], [576070, 129020, 30]]]]);
  assert.deepEqual(r.points, [[576010, 129010, 5]]);
  assert.deepEqual(r.bbox, [576000, 129010, 576070, 129050]); assert.equal(r.name, 'D'); assert.equal(clipDesign(d, []), d);
});
