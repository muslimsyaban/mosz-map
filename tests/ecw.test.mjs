import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openEcw } from '../web/js/ecw.js';
import { writeEcw, pit } from './ecwwrite.mjs';

// synth_multi.ecw and the digests of what a well-tested other reader makes of it: github.com/itamarwe/ecw2tiff (MIT). It holds all six encodings.
const DIR = new URL('./fixtures/ortho/', import.meta.url), file = (n) => new Blob([readFileSync(new URL(n, DIR))]);
const tmp = mkdtempSync(join(tmpdir(), 'ecw-')); test.after(() => rmSync(tmp, { recursive: true }));
const made = (opts) => { const p = join(tmp, 'a.ecw'); writeEcw(p, opts); return readFileSync(p); };
const meanDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

test('any window at any size is the same, to the last bit, as another reader draws it', async () => {
  const e = await openEcw(file('synth_multi.ecw')), cases = readFileSync(new URL('synth_multi.txt', DIR), 'utf8').trim().split('\n'); assert.ok(cases.length > 10); assert.deepEqual([e.version, e.width, e.height, e.projection, e.datum], [2, 260, 190, 'NUTM36', 'WGS84']);
  for (const line of cases) {
    const f = line.split(' '), [x, y, w, h, nx, ny] = f.slice(1, 7).map(Number); let j = 0, x0 = x, y0 = y, x1 = x + w - 1, y1 = y + h - 1; while (y1 - y0 + 1 > 2 * ny && x1 - x0 + 1 > 2 * nx && j < e.levels.length - 2) { x0 >>= 1; x1 >>= 1; y0 >>= 1; y1 >>= 1; j++; }
    if (nx === 1) x1 = x0 += (x1 - x0) >> 1; if (ny === 1) y1 = y0 += (y1 - y0) >> 1; const ow = x1 - x0 + 1, oh = y1 - y0 + 1, step = BigInt(Math.trunc((ow / nx) * 65536)) * 65536n, px = await e.region(j, x0, y0, x1 + 1, y1 + 1), out = new Uint8Array(nx * ny * 3);
    for (let r = 0, q = 0; r < ny; r++) for (let i = 0; i < nx; i++) for (let c = 0; c < 3; c++) out[q++] = px[((Math.trunc(y0 + (oh / ny) * r) - y0) * ow + Number((BigInt(i) * step) >> 32n)) * 4 + c];
    assert.equal(createHash('sha256').update(out).digest('hex'), f[7], line);
  }
});
test('versions 2 and 3: colour, size, place, and the same picture in every smaller version', async () => {
  for (const version of [2, 3]) {
    const w = 333, h = 402, rgba = pit(w, h), e = await openEcw(new Blob([made({ rgba, w, h, version, step: 1, stages: 3, origin: [576400, 130100] })]));
    assert.deepEqual([e.version, e.width, e.height, e.levels.map((l) => l.w), e.origin, Math.abs(e.cell[0])], [version, w, h, [333, 167, 84, 42], [576400, 130100], 0.1]); assert.equal(version === 3 ? e.epsg : e.projection, version === 3 ? 32650 : 'NUTM50');
    const whole = await e.region(0, 0, 0, w, h); assert.ok(meanDiff(whole, rgba) < 1, 'colours');
    const part = await e.region(0, 101, 57, 160, 90); for (let y = 0; y < 33; y++) assert.deepEqual(part.subarray(y * 59 * 4, (y + 1) * 59 * 4), whole.subarray(((57 + y) * w + 101) * 4, ((57 + y) * w + 160) * 4), 'a window equals that part of the whole');
    const half = await e.region(1, 0, 0, 167, 201), every = new Uint8Array(half.length); for (let y = 0; y < 201; y++) for (let x = 0; x < 167; x++) every.set(rgba.subarray((2 * y * w + 2 * x) * 4, (2 * y * w + 2 * x) * 4 + 4), (y * 167 + x) * 4); assert.ok(meanDiff(half, every) < 14, 'the half-size version lies on the even pixels');
  }
});
test('a version 3 file with transparency keeps it', async () => {
  const w = 128, h = 128, rgba = pit(w, h, { outline: false }); for (let i = 0; i < w * h; i++) if (i % w < 40) rgba[4 * i + 3] = 0; const e = await openEcw(new Blob([made({ rgba, w, h, version: 3, step: 1, stages: 2, alpha: true })])), px = await e.region(0, 0, 0, w, h);
  assert.ok(e.alpha); assert.ok(px[4 * (64 * w + 20) + 3] < 20 && px[4 * (64 * w + 90) + 3] > 235);
});
test('a file cut short, damaged or of another kind gives a message or a picture, never a hang', async () => {
  await assert.rejects(openEcw(new Blob([readFileSync(new URL('grey.tif', DIR))])), /bukan file ECW/);
  const warn = console.warn; console.warn = () => {};
  try {
    for (const version of [2, 3]) {
      const good = made({ rgba: pit(200, 160), w: 200, h: 160, version, stages: 3 }); await assert.rejects(openEcw(new Blob([good.subarray(0, good.length - 500)])), /terpotong/); let seed = 5; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
      for (let i = 0; i < 150; i++) { const b = Buffer.from(i % 3 ? good : good.subarray(0, rnd(good.length))); for (let k = 0; k < 1 + (i % 20); k++) if (b.length) b[rnd(i % 2 ? Math.min(400, b.length) : b.length)] = rnd(256); const t = Date.now(); try { const e = await openEcw(new Blob([b])); await e.region(0, 0, 0, Math.min(300, e.width), Math.min(300, e.height)); } catch (e) { assert.match(e.message, /ECW/, e.stack); } assert.ok(Date.now() - t < 4000); }
    }
  } finally { console.warn = warn; }
});
