import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtLatLon, parseLatLon } from '../web/js/coordfmt.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('formats match Avenza for the same point', () => {
  const lat = 1 + 11 / 60 + 6.2 / 3600, lon = 117 + 41 / 60 + 35.5 / 3600;
  assert.equal(fmtLatLon(lat, lon, 'dms'), `1°11'06.2" N, 117°41'35.5" E`);
  assert.equal(fmtLatLon(lat, lon, 'ddm'), "1°11.103' N, 117°41.592' E");
  assert.equal(fmtLatLon(lat, lon, 'dd'), '1.185056, 117.693194');
  assert.equal(fmtLatLon(-2.5, -0.000001, 'dms'), `2°30'00.0" S, 0°00'00.0" W`);
  assert.equal(fmtLatLon(0.99999999, 117, 'dms'), `1°00'00.0" N, 117°00'00.0" E`, 'seconds round up into the degree');
});

test('reads what people paste or type', () => {
  const want = { lat: 1 + 11 / 60 + 6.2 / 3600, lon: 117 + 41 / 60 + 35.5 / 3600 };
  for (const s of [`1°11'06.2" N, 117°41'35.5" E`, '1°11′06.2″ U, 117°41′35.5″ T', '1 11 6.2 N 117 41 35.5 E', 'N 1 11 6.2 E 117 41 35.5', '117°41\'35.5"E 1°11\'06.2"N']) {
    const p = parseLatLon(s); near(p.lat, want.lat); near(p.lon, want.lon);
  }
  const ddm = parseLatLon("1°11.103' N, 117°41.592' E"); near(ddm.lat, 1 + 11.103 / 60); near(ddm.lon, 117 + 41.592 / 60);
  const dd = parseLatLon('1.185056, 117.693194'); near(dd.lat, 1.185056); near(dd.lon, 117.693194);
  const comma = parseLatLon('-2,5 116,25'); near(comma.lat, -2.5); near(comma.lon, 116.25);
  const s = parseLatLon('2°30\' S 115°45\' E'); near(s.lat, -2.5); near(s.lon, 115.75);
  for (const bad of ['', '577120 130993', '1 70 0 N 117 0 0 E', '95 117', 'abc']) assert.equal(parseLatLon(bad), null, bad);
});
