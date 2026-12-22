import { test } from 'node:test';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import { toUtm50, fromUtm50, toUtm, fromUtm, zoneOf, zoneName, localPts } from '../web/js/utm.js';
import { lineStats, featureRow } from '../web/js/export.js';
import { polygonArea, navInfo } from '../web/js/maplayers.js';

const UTM = '+proj=utm +zone=50 +datum=WGS84 +units=m +no_defs';

test('central meridian on the equator', () => {
  const p = toUtm50(0, 117);
  assert.ok(Math.abs(p.e - 500000) < 0.001 && Math.abs(p.n) < 0.001, JSON.stringify(p));
});

test('matches proj4 around Sangkulirang within 1 cm', () => {
  for (const [lat, lon] of [[0.85, 117.6], [1.2, 118.1], [0.5, 117.0], [1.17, 117.69]]) {
    const [e, n] = proj4('EPSG:4326', UTM, [lon, lat]);
    const p = toUtm50(lat, lon);
    assert.ok(Math.abs(p.e - e) < 0.01 && Math.abs(p.n - n) < 0.01, `${lat},${lon}: ${p.e},${p.n} vs ${e},${n}`);
  }
});

test('inverse returns the input', () => {
  for (const [lat, lon] of [[0.85, 117.6], [1.2, 118.1]]) {
    const p = toUtm50(lat, lon); const q = fromUtm50(p.e, p.n);
    assert.ok(Math.abs(q.lat - lat) < 1e-7 && Math.abs(q.lon - lon) < 1e-7, JSON.stringify(q));
  }
});

test('any zone matches proj4, north and south', () => {
  for (const [lat, lon, want] of [[1.18, 117.69, '50N'], [-3.44, 114.83, '50S'], [-2.8, 122.1, '51S'], [-3.8, 103.5, '48S'], [3.6, 98.7, '47N'], [-2.5, 140.7, '54S']]) {
    const z = zoneOf(lat, lon); assert.equal(zoneName(z), want);
    const [e, n] = proj4('EPSG:4326', `+proj=utm +zone=${z.zone}${z.south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`, [lon, lat]);
    const p = toUtm(lat, lon, z), q = fromUtm(p.e, p.n, z);
    assert.ok(Math.abs(p.e - e) < 0.01 && Math.abs(p.n - n) < 0.01, `${want}: ${p.e},${p.n} vs ${e},${n}`);
    assert.ok(Math.abs(q.lat - lat) < 1e-7 && Math.abs(q.lon - lon) < 1e-7);
  }
});

test('stored 50N metres survive the whole of Indonesia and measure true away from zone 50', () => {
  for (const [lat, lon] of [[5.9, 95], [-11, 141], [-6.2, 106.8]]) { const p = toUtm50(lat, lon), q = fromUtm50(p.e, p.n); assert.ok(Math.abs(q.lat - lat) < 1e-6 && Math.abs(q.lon - lon) < 1e-6, `${lat},${lon} ${JSON.stringify(q)}`); }
  const z = { zone: 48, south: true }, sq = [[300000, 9580000], [301000, 9580000], [301000, 9581000], [300000, 9581000]]
    .map(([e, n]) => { const g = fromUtm(e, n, z), p = toUtm50(g.lat, g.lon); return [p.e, p.n]; });
  assert.ok(Math.abs(lineStats(sq.slice(0, 2)).length - 1000) < 0.2, String(lineStats(sq.slice(0, 2)).length));
  assert.equal(lineStats(sq.slice(0, 2)).bearing, 90);
  assert.ok(Math.abs(polygonArea(sq) - 1e6) < 50, String(polygonArea(sq)));
  assert.equal(navInfo({ e: sq[0][0], n: sq[0][1] }, { e: sq[1][0], n: sq[1][1] }).dist, 1000);
  const home = [[577000, 129000], [577100, 129000]]; assert.equal(localPts(home), home, 'mine coordinates untouched');
});

test('export rows: home zone unchanged, elsewhere in the local zone and named', () => {
  const f = (c) => ({ name: 'P', type_code: 'x', created_at: '2026-12-22T00:00:00Z', geom: { type: 'Point', coordinates: c } });
  const a = featureRow(f([577000, 129000])); assert.deepEqual([a.Easting, a.Northing, 'Zona UTM' in a], [577000, 129000, false]);
  const p = toUtm50(-3.8, 103.5), t = toUtm(-3.8, 103.5, { zone: 48, south: true }), b = featureRow(f([p.e, p.n]));
  assert.ok(Math.abs(b.Easting - t.e) < 0.02 && Math.abs(b.Northing - t.n) < 0.02); assert.equal(b['Zona UTM'], '48S');
});
