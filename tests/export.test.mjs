import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureRow, featureSheets, toCsv, toKml, lineStats } from '../web/js/export.js';
import { TYPES } from '../web/js/types.js';

const f = (o) => ({ id: o.name, type_code: 'failure', name: 'F-01', pit: 'Utara', geom: { type: 'Point', coordinates: [576861.36, 129615.03] }, z: null,
  attrs: { jenis: 'Bidang', lebar: 18 }, note: '', created_by: 'm1', created_at: '2026-12-18T02:00:00Z', ...o });

test('one sheet per type with the pinned column order', () => {
  const s = featureSheets([f({ name: 'F-01' }), f({ name: 'F-02' }), f({ name: 'C-01', type_code: 'culvert', attrs: { tersumbat: 60 } })], TYPES, { m1: 'Anggota A' });
  assert.deepEqual(Object.keys(s).sort(), ['Lokasi failure', 'Sumbatan culvert']);
  assert.deepEqual(Object.keys(s['Lokasi failure'][0]).slice(0, 9), ['Nama', 'Jenis', 'Pit', 'Easting', 'Northing', 'Z', 'Tanggal', 'Dibuat oleh', 'Catatan']);
  assert.equal(s['Lokasi failure'][0]['Dibuat oleh'], 'Anggota A');
  assert.equal(s['Lokasi failure'][0]['Lebar (m)'], 18);
  assert.equal(s['Sumbatan culvert'][0]['Tersumbat (%)'], 60);
});

test('lines carry length, bearing and coordinates', () => {
  assert.deepEqual(lineStats([[577000, 129000], [577030, 129040]]), { length: 50, bearing: 37 });
  const s = featureSheets([f({ name: 'LC-01', type_code: 'line_crack', geom: { type: 'LineString', coordinates: [[577000, 129000], [577030, 129040]] }, attrs: {} })], TYPES);
  const r = s['Line crack'][0];
  assert.equal(r['Panjang (m)'], 50); assert.equal(r['Arah umum'], 37); assert.equal(r.Koordinat, '577000 129000; 577030 129040');
});

test('csv quotes commas and starts with a BOM', () => {
  const c = toCsv([{ a: 'x, y', b: 1 }]);
  assert.ok(c.startsWith('\uFEFF'));
  assert.ok(c.includes('"x, y"'));
});

test('kml point at the zone origin is 117,0', () => {
  const k = toKml([f({ geom: { type: 'Point', coordinates: [500000, 0] } })], TYPES);
  assert.match(k, /<coordinates>117(\.0+)?,0(\.0+)?<\/coordinates>/);
});

test('a field with the same name as a fixed column never replaces it', () => {
  const type = { code: 'failure', kind: 'titik', label: 'Lokasi failure', fields: [{ key: 'jenis', label: 'Jenis', type: 'choice' }] };
  const r = featureRow({ name: 'F-01', type_code: 'failure', geom: { type: 'Point', coordinates: [577000, 129300] }, attrs: { jenis: 'Busur' } }, type);
  assert.equal(r.Jenis, 'Lokasi failure'); assert.equal(r['Jenis rinci'], 'Busur');
});
