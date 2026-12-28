import test from 'node:test';
import assert from 'node:assert/strict';
import { crsOf, worldFile, frame, pixelOf, borderOf, clearBorder, drawTile } from '../web/js/orthogeo.js';
import { lonLatToPixel } from '../web/js/pdfgeo.js';
import { fromUtm50, fromUtm } from '../web/js/utm.js';

const PIT = [576400, 130100], utm = (zone, south = false) => ({ kind: 'utm', zone, south });
test('coordinates: by EPSG code, by the words of ECW, a .prj and a citation, or by the numbers', () => {
  for (const [says, want] of [[{ epsg: 32650 }, utm(50)], [{ epsg: 32750 }, utm(50, true)], [{ epsg: 23870 }, utm(50)], [{ epsg: 23880 }, utm(50, true)], [{ epsg: 9490 }, utm(50, true)], [{ epsg: 4326 }, { kind: 'll' }], [{ epsg: 3857 }, { kind: 'merc' }],
    [{ projection: 'NUTM50', datum: 'WGS84' }, utm(50)], [{ projection: 'SUTM49', datum: 'WGS84' }, utm(49, true)], [{ projection: 'epsg:32650', datum: 'epsg:32650' }, utm(50)], [{ projection: 'GEODETIC', datum: 'WGS84' }, { kind: 'll' }],
    [{ citation: 'UTM Zone 50, Northern Hemisphere|WGS 84' }, utm(50)], [{ prj: 'PROJCS["WGS_1984_UTM_Zone_50N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"' }, utm(50)], [{ prj: 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"' }, { kind: 'll' }]]) assert.deepEqual(crsOf(says, PIT), want, JSON.stringify(says));
  assert.deepEqual(crsOf({ projection: 'RAW', datum: 'RAW' }, PIT), { ...utm(50), guessed: true }); assert.deepEqual(crsOf({}, [576400, 9870000]), { ...utm(50, true), guessed: true }); assert.deepEqual(crsOf({}, [117.6, 1.1]), { kind: 'll', guessed: true });
  assert.throws(() => crsOf({ epsg: 23850 }, PIT), /EPSG:23850/); assert.throws(() => crsOf({ projection: 'NUTM50', datum: 'ID74' }, PIT), /Datum lama/); assert.throws(() => crsOf({ projection: 'L2CAL6M' }, PIT), /L2CAL6M/); assert.throws(() => crsOf({}, [0, 0].map(() => 5e7)), /tidak dikenal/);
});
test('a world file gives the middle of the first pixel', () => {
  assert.deepEqual(worldFile('0.1\n0\n0\n-0.1\n576400.05\n130099.95\n').map((v) => +v.toFixed(6)), [0.1, 0, 576400, 0, -0.1, 130100]); assert.throws(() => worldFile('halo'), /tfw/);
});
// a picture of 400 x 300 px of 0.5 m: every pixel tells where it is, in the colours
const src = { width: 400, height: 300, levels: [{ w: 400, h: 300 }, { w: 200, h: 150 }], async region(j, x0, y0, x1, y1) { const out = new Uint8ClampedArray(4 * (x1 - x0) * (y1 - y0)); for (let y = y0, i = 0; y < y1; y++) for (let x = x0; x < x1; x++, i += 4) { out[i] = ((x + 0.5) * 2 ** j) / 2; out[i + 1] = ((y + 0.5) * 2 ** j) / 2; out[i + 2] = 200; out[i + 3] = 255; } return out; } };
const at = async (g, p, z, size = 256) => { const [X, Y] = lonLatToPixel(p.lon, p.lat, z), px = await drawTile(src, g, z, Math.floor(X / 256), Math.floor(Y / 256), size), k = size / 256, i = 4 * (Math.floor((Y % 256) * k) * size + Math.floor((X % 256) * k)); return px && [...px.subarray(i, i + 4)]; };
test('a map tile shows each pixel of the picture where it lies, in UTM and in degrees, turned or not', async () => {
  const g = { matrix: [0.5, 0, 576400, 0, -0.5, 130100], crs: utm(50) };
  for (const z of [17, 19, 21]) for (const size of [256, 512]) { const c = await at(g, fromUtm50(576500, 130050), z, size); assert.ok(Math.abs(c[0] - 100) < 1.6 && Math.abs(c[1] - 50) < 1.6 && c[3] === 255, `${z} ${size}: ${c}`); }
  const s = { matrix: [0.5, 0, 576400, 0, -0.5, 9870100], crs: utm(50, true) }, q = await at(s, fromUtm(576500, 9870050, utm(50, true)), 19); assert.ok(Math.abs(q[0] - 100) < 1.6 && Math.abs(q[1] - 50) < 1.6);
  const d = { matrix: [5e-6, 0, 117.68, 0, -5e-6, 1.177], crs: { kind: 'll' } }, e = await at(d, { lon: 117.681, lat: 1.1765 }, 19); assert.ok(Math.abs(e[0] - 100) < 1.6 && Math.abs(e[1] - 50) < 1.6);
  const a = Math.PI / 6, turned = { matrix: [0.5 * Math.cos(a), 0.5 * Math.sin(a), 576400, -0.5 * Math.sin(a), -0.5 * Math.cos(a), 130100].map((v, i) => (i === 1 ? -v : i === 3 ? -v : v)), crs: utm(50) }, m = turned.matrix, u = await at(turned, fromUtm50(m[0] * 200 + m[1] * 100 + m[2], m[3] * 200 + m[4] * 100 + m[5]), 20); assert.ok(Math.abs(u[0] - 100) < 1.6 && Math.abs(u[1] - 50) < 1.6, String(u));
  assert.equal(await at(g, fromUtm50(578000, 131500), 19), null, 'beside the picture: nothing'); const [px, py] = pixelOf(g, ...Object.values(fromUtm50(576500, 130050)).reverse()); assert.ok(Math.abs(px - 200) < 1e-3 && Math.abs(py - 100) < 1e-3);
});
test('the zooms go from a small whole to every pixel', () => {
  const f = frame({ matrix: [0.1, 0, 576400, 0, -0.1, 130100], crs: utm(50) }, 30000, 20000, 8); assert.deepEqual([f.minzoom, f.maxzoom], [12, 21]); assert.ok(f.bounds[0] < f.bounds[2] && f.bounds[1] < f.bounds[3] && Math.abs(f.bounds[0] - 117.6867) < 1e-3);
  assert.throws(() => frame({ matrix: [1, 0, 0, 0, -1, 9.9e7], crs: utm(50) }, 100, 100, 1), /di luar peta/);
});
test('the black or white border goes, dark ground inside the picture stays', () => {
  const w = 40, h = 30, px = new Uint8ClampedArray(4 * w * h).fill(255); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = 4 * (y * w + x), v = x < 10 ? 0 : x === 25 && y === 15 ? 3 : 90; px[i] = px[i + 1] = px[i + 2] = v; }
  const cells = borderOf(px, w, h), clear = px.slice(); clearBorder(clear, { j: 0, w, h, cells }, 0, 0, 0, w, h); assert.equal(clear[4 * (5 * w + 3) + 3], 0); assert.equal(clear[4 * (15 * w + 25) + 3], 255); assert.equal(clear[4 * (5 * w + 12) + 3], 255);
  for (let i = 0; i < px.length; i += 4) if (px[i] < 20) px[i] = px[i + 1] = px[i + 2] = 255; const white = px.slice(); clearBorder(white, { j: 0, w, h, cells: borderOf(px, w, h) }, 0, 0, 0, w, h); assert.equal(white[4 * (5 * w + 3) + 3], 0); assert.equal(borderOf(new Uint8ClampedArray(4 * w * h).fill(120), w, h), null);
});
