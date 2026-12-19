import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseXyz, buildSurface, packTile, unpackTile, sampleZ, NODATA, TILE } from '../web/js/eom.js';

const enc = (s) => new TextEncoder().encode(s);

test('reads MineScape xyzfree lines: CRLF, negatives, blank and text lines skipped', () => {
  const p = parseXyz(enc('# header\r\n574472.27 138187.01 63.00\r\n\r\n574477.25 138213.56 -20.5\r\n574482 138214 7\nnot a point\n574490,138220,.5\n'));
  assert.equal(p.n, 4);
  assert.equal(p.zs[3], 0.5);
  assert.deepEqual([...p.xs.subarray(0, 3)], [574472.27, 574477.25, 574482]);
  assert.deepEqual([...p.ys.subarray(0, 3)], [138187.01, 138213.56, 138214]);
  assert.deepEqual([...p.zs.subarray(0, 3)], [63, -20.5, 7]);
});

// points on a tilted plane z = 100 + 0.05 (e - 576000) - 0.02 (n - 129000), scattered like contour strings
function plane(e0, n0, size, step) {
  const pts = [];
  for (let e = e0; e <= e0 + size; e += step) for (let n = n0; n <= n0 + size; n += step) {
    const de = ((e * 7919) % 13) / 13 - 0.5, dn = ((n * 104729) % 11) / 11 - 0.5; // deterministic jitter
    pts.push(e + de, n + dn, 100 + 0.05 * (e + de - 576000) - 0.02 * (n + dn - 129000));
  }
  return parseXyz(enc(pts.reduce((s, v, i) => s + v.toFixed(3) + (i % 3 === 2 ? '\n' : ' '), '')));
}

test('the 2 m grid follows the surface between the points, and is empty away from them', async () => {
  const s = buildSurface(plane(576000, 129000, 600, 7));
  const get = (tx, ty) => s.tiles.get(`${tx}/${ty}`) || null;
  for (const [e, n] of [[576123.4, 129321.9], [576555.5, 129010.2], [576300, 129300]]) {
    const want = 100 + 0.05 * (e - 576000) - 0.02 * (n - 129000);
    assert.ok(Math.abs(sampleZ(get, e, n) - want) < 0.1, `${e},${n}: ${sampleZ(get, e, n)} vs ${want}`);
  }
  assert.equal(sampleZ(get, 575000, 129000), null);
  assert.equal(sampleZ(get, 576300, 130000), null);
  assert.ok(s.tiles.size >= 4 && s.tiles.size <= 6, `tiles ${s.tiles.size}`); // 600 m crosses 512 m tile edges
});

test('no surface across a wide gap between two mined areas', () => {
  const a = plane(576000, 129000, 200, 7), b = plane(577000, 129000, 200, 7);
  const both = parseXyz(enc([a, b].map((p) => Array.from({ length: p.n }, (_, i) => `${p.xs[i]} ${p.ys[i]} ${p.zs[i]}`).join('\n')).join('\n')));
  const s = buildSurface(both);
  const get = (tx, ty) => s.tiles.get(`${tx}/${ty}`) || null;
  assert.equal(sampleZ(get, 576600, 129100), null);
  assert.notEqual(sampleZ(get, 576100, 129100), null);
});

test('a tile packs small and unpacks exactly', async () => {
  const t = new Int16Array(TILE * TILE).fill(NODATA);
  for (let r = 0; r < 200; r++) for (let c = 0; c < TILE; c++) t[r * TILE + c] = 1000 + r * 3 - c;
  const packed = await packTile(t);
  assert.ok(packed.byteLength < 6000, `packed ${packed.byteLength} bytes`);
  assert.deepEqual(await unpackTile(packed), t);
});

test('the owner\u2019s November EOM: grid built, Z read back near the survey points (local file only)', { skip: !existsSync('/home/claude/samples/eom/sit_2611_comb.dat'), timeout: 300000 }, async () => {
  const pts = parseXyz(readFileSync('/home/claude/samples/eom/sit_2611_comb.dat'));
  assert.equal(pts.n, 4027585);
  const t0 = performance.now();
  const s = buildSurface(pts);
  const built = performance.now() - t0;
  const get = (tx, ty) => s.tiles.get(`${tx}/${ty}`) || null;
  const errs = [];
  for (let i = 0; i < pts.n; i += 4001) { const z = sampleZ(get, pts.xs[i], pts.ys[i]); if (z != null) errs.push(Math.abs(z - pts.zs[i])); }
  errs.sort((a, b) => a - b);
  const p95 = errs[Math.floor(errs.length * 0.95)], worst = errs[errs.length - 1];
  let bytes = 0; for (const t of s.tiles.values()) bytes += (await packTile(t)).byteLength;
  console.log(`  EOM: ${s.tiles.size} tiles, built in ${(built / 1000).toFixed(1)} s, packed ${(bytes / 1048576).toFixed(1)} MB, |dZ| at survey points p95 ${p95.toFixed(2)} m, worst ${worst.toFixed(2)} m (${errs.length} checked)`);
  assert.ok(p95 < 0.5, `p95 ${p95}`); // steep bench faces: a 2 m cell can sit metres off a contour there
  assert.ok(bytes < 40 * 1048576);
});
