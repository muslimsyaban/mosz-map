import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrack, addFix, trackStats, trackLine } from '../web/js/track.js';
import { fromUtm50 } from '../web/js/utm.js';

const E0 = 575000, N0 = 130000, T0 = 1_700_000_000_000;
const at = (de, dn, t, extra = {}) => { const { lat, lon } = fromUtm50(E0 + de, N0 + dn); return { t: T0 + t, lat, lon, acc: 5, alt: 100, ...extra }; };

test('inaccurate fix is ignored', () => {
  const s = createTrack(T0);
  assert.equal(addFix(s, at(0, 0, 0, { acc: 45 })), false);
  assert.equal(trackStats(s).points, 0);
});

test('standing still adds no distance', () => {
  const s = createTrack(T0);
  for (let i = 0; i < 20; i++) addFix(s, at((i % 3) * 0.7, (i % 2) * 0.9, i * 1000));
  const st = trackStats(s);
  assert.ok(st.distance < 1, `distance ${st.distance}`);
  assert.equal(st.points, 1);
});

test('straight walk measures distance', () => {
  const s = createTrack(T0);
  for (let i = 0; i <= 10; i++) addFix(s, at(0, i * 10, i * 10_000));
  const st = trackStats(s);
  assert.ok(Math.abs(st.distance - 100) < 1, `distance ${st.distance}`);
  assert.ok(Math.abs(st.movingMs - 100_000) <= 10_000, `moving ${st.movingMs}`);
});

test('long stop pauses moving time', () => {
  const s = createTrack(T0);
  for (let i = 0; i <= 5; i++) addFix(s, at(0, i * 10, i * 10_000));
  for (let i = 1; i <= 30; i++) addFix(s, at(0.5, 50, 50_000 + i * 10_000));
  for (let i = 1; i <= 5; i++) addFix(s, at(0, 50 + i * 10, 350_000 + i * 10_000));
  const st = trackStats(s);
  assert.ok(st.movingMs < 120_000, `moving ${st.movingMs}`);
  assert.ok(st.totalMs >= 300_000, `total ${st.totalMs}`);
});

test('altitude noise below 3 m is not ascent', () => {
  const s = createTrack(T0);
  for (let i = 0; i < 20; i++) addFix(s, at(0, i * 10, i * 10_000, { alt: i % 2 ? 102 : 100 }));
  assert.equal(trackStats(s).ascent, 0);
  const c = createTrack(T0);
  for (let i = 0; i <= 20; i++) addFix(c, at(0, i * 10, i * 10_000, { alt: 100 + i }));
  assert.ok(Math.abs(trackStats(c).ascent - 20) <= 1, `ascent ${trackStats(c).ascent}`);
});

test('line is simplified', () => {
  const s = createTrack(T0);
  for (let i = 0; i < 50; i++) addFix(s, at(i * 5, i * 5, i * 5000));
  assert.equal(trackLine(s).length, 2);
});
