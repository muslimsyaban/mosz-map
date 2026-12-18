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
