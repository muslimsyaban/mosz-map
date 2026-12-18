import { test } from 'node:test';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import { toUtm50, fromUtm50 } from '../web/js/utm.js';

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
