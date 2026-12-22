import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featuresGeojson, utmGrid, TYPE_COLORS } from '../web/js/maplayers.js';
import { toUtm50 } from '../web/js/utm.js';

const types = [{ code: 'failure', label: 'Lokasi failure', kind: 'titik' }, { code: 'line_crack', label: 'Line crack', kind: 'garis' }];

test('point converts to lon/lat', () => {
  const fc = featuresGeojson([{ id: 'a', type_code: 'failure', geom: { type: 'Point', coordinates: [575000, 130000] } }], types);
  const [lon, lat] = fc.features[0].geometry.coordinates;
  const back = toUtm50(lat, lon);
  assert.ok(Math.abs(back.e - 575000) < 0.01 && Math.abs(back.n - 130000) < 0.01, JSON.stringify(back));
  assert.equal(fc.features[0].properties.label, 'Lokasi failure');
  assert.equal(fc.features[0].properties.kind, 'titik');
});

test('line keeps every vertex', () => {
  const fc = featuresGeojson([{ id: 'l', type_code: 'line_crack', geom: { type: 'LineString', coordinates: [[575000, 130000], [575010, 130000], [575020, 130005]] } }], types);
  assert.equal(fc.features[0].geometry.type, 'LineString');
  assert.equal(fc.features[0].geometry.coordinates.length, 3);
  assert.equal(fc.features[0].properties.kind, 'garis');
});

test('pending flag set for outbox rows', () => {
  const fc = featuresGeojson([{ id: 'a', type_code: 'failure', geom: { type: 'Point', coordinates: [575000, 130000] } }], types, new Set(['a']));
  assert.equal(fc.features[0].properties.pending, true);
});

test('unknown type gets fallback colour', () => {
  const fc = featuresGeojson([{ id: 'x', type_code: 'zzz', geom: { type: 'Point', coordinates: [575000, 130000] } }], types);
  assert.equal(fc.features[0].properties.color, '#6b7280');
  assert.ok(TYPE_COLORS.failure.startsWith('#'));
});

test('rows without usable geometry are skipped', () => {
  const fc = featuresGeojson([{ id: 'x', type_code: 'failure', geom: null }, { id: 'y', type_code: 'failure', geom: { type: 'Point', coordinates: ['a', 1] } }], types);
  assert.equal(fc.features.length, 0);
});

test('grid lines every 100 m inside bbox', () => {
  const fc = utmGrid([575000, 130000, 576000, 130500], 100);
  const v = fc.features.filter((f) => f.properties.axis === 'e'), h = fc.features.filter((f) => f.properties.axis === 'n');
  assert.equal(v.length, 11);
  assert.equal(h.length, 6);
  assert.equal(v[0].properties.label, '575000');
});

test('bounds cover every point and line vertex', async () => {
  const { featuresBounds } = await import('../web/js/maplayers.js');
  const fc = featuresGeojson([
    { id: 'a', type_code: 'failure', geom: { type: 'Point', coordinates: [575000, 130000] } },
    { id: 'l', type_code: 'line_crack', geom: { type: 'LineString', coordinates: [[575500, 129000], [576000, 131000]] } },
  ], types);
  const [[w, s], [e, n]] = featuresBounds(fc);
  for (const f of fc.features) for (const [x, y] of f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.coordinates) assert.ok(x >= w && x <= e && y >= s && y <= n);
  assert.equal(featuresBounds({ features: [] }), null);
});

test('distance and bearing to a target, with compass point', async () => {
  const { navInfo } = await import('../web/js/maplayers.js');
  assert.deepEqual(navInfo({ e: 0, n: 0 }, { e: 100, n: 100 }), { dist: 141, bearing: 45, compass: 'TL' });
  assert.equal(navInfo({ e: 0, n: 0 }, { e: 0, n: -50 }).compass, 'S');
  assert.equal(navInfo({ e: 0, n: 0 }, { e: -10, n: 0 }).bearing, 270);
});

test('area of a closed outline in square metres', async () => {
  const { polygonArea } = await import('../web/js/maplayers.js');
  assert.equal(polygonArea([[577000, 129000], [577100, 129000], [577100, 129050], [577000, 129050]]), 5000);
  assert.equal(polygonArea([[0, 0], [10, 0]]), 0);
});

test('a feature can carry its own colour, line width and dash, or point symbol; bad values fall back', () => {
  const types = [{ code: 'track', label: 'Track', kind: 'garis' }, { code: 'failure', label: 'Failure', kind: 'titik' }];
  const line = { id: 'l', type_code: 'track', geom: { type: 'LineString', coordinates: [[577000, 129000], [577100, 129000]] } };
  const pt = { id: 'p', type_code: 'failure', geom: { type: 'Point', coordinates: [577000, 129000] } };
  const fc = featuresGeojson([
    { ...line, attrs: { style: { color: '#2563EB', width: 6, dash: 'dash' } } },
    { ...pt, attrs: { style: { color: '#16a34a', symbol: 'triangle' } } },
    line, pt,
    { ...pt, id: 'x', attrs: { style: { color: 'red;background:url(x)', symbol: 'skull', width: 99, dash: 'zigzag' } } },
  ], types);
  const p = fc.features.map((f) => f.properties);
  assert.deepEqual([p[0].color, p[0].w, p[0].dash], ['#2563eb', 6, 'dash']);
  assert.deepEqual([p[1].color, p[1].sym], ['#16a34a', 'triangle']);
  assert.deepEqual([p[2].color, p[2].w, p[2].dash], [TYPE_COLORS.track, 3.5, 'solid']);
  assert.deepEqual([p[3].color, p[3].sym], [TYPE_COLORS.failure, 'circle']);
  assert.deepEqual([p[4].color, p[4].sym, p[4].w, p[4].dash], [TYPE_COLORS.failure, 'circle', 3.5, 'solid']);
});
