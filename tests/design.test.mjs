import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseDxf } from '../web/js/dxf.js';
import { defaultRoles, buildDesign, designGeojson, makeDesignIndex, ROLES } from '../web/js/design.js';

const parsed = parseDxf(readFileSync(new URL('./fixtures/mini-design.dxf', import.meta.url), 'latin1'));

test('green is crest and red is toe unless the admin chose otherwise last time', () => {
  assert.deepEqual(defaultRoles(parsed.colors), { 1: 'toe', 3: 'crest', 4: 'lain', 6: 'lain', 30: 'lain' });
  assert.deepEqual(defaultRoles(parsed.colors, { 6: 'batas', 1: 'floor', 99: 'crest' }), { 1: 'floor', 3: 'crest', 4: 'lain', 6: 'batas', 30: 'lain' });
});

test('ignored colours are left out; the rest keep their role and the bbox covers them', () => {
  const d = buildDesign(parsed, { ...defaultRoles(parsed.colors), 30: 'abaikan', 6: 'batas' }, 'Desember');
  assert.equal(d.name, 'Desember');
  assert.equal(d.lines.length, 7);
  assert.equal(d.lines.filter((l) => l.role === 'crest').length, 3);
  assert.deepEqual(d.bbox, [576550, 129050, 577450, 129610]);
  const fc = designGeojson(d);
  assert.equal(fc.features.filter((f) => f.geometry.type === 'LineString').length, 7);
  assert.equal(fc.features.find((f) => f.properties.role === 'toe').properties.color, ROLES.toe.color);
  assert.ok(Math.abs(fc.features[0].geometry.coordinates[0][0] - 117.6885) < 1e-3, 'lon/lat, not UTM');
});

test('between crest 120 and toe 110: both 10 m away, crest to the south, design Z about 115', () => {
  const ix = makeDesignIndex(buildDesign(parsed, defaultRoles(parsed.colors), 'x'));
  const c = ix.nearest(577000, 129110, 'crest'), t = ix.nearest(577000, 129110, 'toe');
  assert.equal(Math.round(c.dist), 10); assert.equal(c.compass, 'S'); assert.equal(Math.round(c.z), 120);
  assert.equal(Math.round(t.dist), 10); assert.equal(t.compass, 'U');
  assert.ok(Math.abs(ix.zAt(577000, 129110) - 115) < 0.6, `z ${ix.zAt(577000, 129110)}`);
  assert.ok(Math.abs(ix.zAt(576700, 129150) - 105) < 0.6, `z ${ix.zAt(576700, 129150)}`);
});

test('no design Z far from the design or across the open pit floor', () => {
  const ix = makeDesignIndex(buildDesign(parsed, defaultRoles(parsed.colors), 'x'));
  assert.equal(ix.zAt(576000, 129000), null);
  assert.equal(ix.zAt(576800, 129330), null); // 140 m from any design line
  assert.equal(ix.nearest(577000, 129110, 'floor'), null);
});

test('the owner\u2019s December design: index builds fast and answers inside the pit (local file only)', { skip: !existsSync('/home/claude/samples/design.dxf') }, () => {
  const p = parseDxf(readFileSync('/home/claude/samples/design.dxf', 'latin1'));
  const t0 = performance.now();
  const ix = makeDesignIndex(buildDesign(p, defaultRoles(p.colors), 'real'));
  const built = performance.now() - t0;
  assert.ok(built < 3000, `built in ${built} ms`);
  const crest = p.lines.find((l) => l.color === 3), [e, n, z] = crest.pts[0];
  assert.equal(Math.round(ix.nearest(e + 1, n, 'crest').dist), 1);
  assert.ok(Math.abs(ix.zAt(e, n) - z) < 2, `z ${ix.zAt(e, n)} vs crest ${z}`);
  const t1 = performance.now(); for (let i = 0; i < 100; i++) { ix.zAt(e + i, n); ix.nearest(e + i, n, 'toe'); }
  assert.ok((performance.now() - t1) / 100 < 5, 'each readout under 5 ms');
});

test('the coordinate bar line: crest, toe and design Z near the design, nothing far away', async () => {
  const { designReadout, zLine } = await import('../web/js/designmap.js');
  const rec = { id: 'a', design: buildDesign(parsed, defaultRoles(parsed.colors), 'x') };
  const here = designReadout([rec], 577000, 129110);
  assert.equal(here.near, 'Crest 10 m S · Toe 10 m U'); assert.equal(zLine(here.z, null), 'Z desain 115,0');
  assert.deepEqual(designReadout([rec], 570000, 129110), { near: '', z: null });
  assert.deepEqual(designReadout([], 577000, 129110), { near: '', z: null });
  assert.equal(zLine(115, 117), 'Z desain 115,0 · EOM 117,0 · EOM−desain +2,0');
  assert.equal(zLine(115, 113.75), 'Z desain 115,0 · EOM 113,8 · EOM−desain −1,2');
  assert.equal(zLine(115, 115.02), 'Z desain 115,0 · EOM 115,0 · EOM−desain 0,0');
  assert.equal(zLine(129.14, 129.36), 'Z desain 129,1 · EOM 129,4 · EOM−desain +0,3', 'difference of the numbers shown');
  assert.equal(zLine(null, 98.25), 'EOM 98,3');
  assert.equal(zLine(null, null), '');
});
