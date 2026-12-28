import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openTiff, lzw } from '../web/js/tiff.js';

// 90 x 61 px pictures written by GDAL 3.12, one of each kind; the colours follow from x and y. JPEG needs a browser: tests/e2e_ortho.py
const file = (n) => readFileSync(new URL(`./fixtures/ortho/${n}.tif`, import.meta.url)), W = 90, H = 61;
const rgb = (x, y) => [(x * 3 + y) & 255, (x ^ y) & 255, (y * 2 + Math.floor(x / 5)) & 255];
const KINDS = { lzw_strip: rgb, deflate_tile_rgba: (x, y) => (x < 10 ? [0, 0, 0] : rgb(x, y)), packbits_planar: rgb, raw_be_big: rgb, lzw16: rgb, lzw16_be: rgb, grey: (x, y) => [rgb(x, y)[1], rgb(x, y)[1], rgb(x, y)[1]], palette: (x) => { const c = Math.floor(x / 10); return [(c * 13) & 255, (c * 29) & 255, 255 - c]; } };

for (const [name, want] of Object.entries(KINDS)) test(`GeoTIFF ${name}: every pixel, and where it lies`, async () => {
  const t = await openTiff(new Blob([file(name)])); assert.deepEqual([t.width, t.height, t.epsg, t.matrix], [W, H, 32650, [0.5, 0, 576400, 0, -0.5, 130100]]);
  for (let y0 = 0; y0 < H; y0 += t.rows) { const n = Math.min(t.rows, H - y0), px = new Uint8Array(4 * W * n); await t.rowsAt(y0, n, px); for (let y = 0; y < n; y++) for (let x = 0; x < W; x++) assert.deepEqual([...px.subarray(4 * (y * W + x), 4 * (y * W + x) + 3)], want(x, y0 + y), `${x}, ${y0 + y}`); }
});
test('what cannot be shown as a photo says why', async () => {
  await assert.rejects(openTiff(new Blob([file('dem')])), /elevasi/); await assert.rejects(openTiff(new Blob([file('grey').subarray(0, 900)])), /terpotong/); await assert.rejects(openTiff(new Blob(['bukan gambar sama sekali'])), /bukan file TIFF/);
  const odd = Buffer.from(file('grey')); for (let p = odd.readUInt32LE(4) + 2, n = odd.readUInt16LE(odd.readUInt32LE(4)); n--; p += 12) if (odd.readUInt16LE(p) === 259) odd.writeUInt16LE(50000, p + 8); await assert.rejects(openTiff(new Blob([odd])), /ZSTD.*LZW atau JPEG/);
});
test('LZW: a code that stands for itself, and codes that grow past 9 bits', () => {
  const pack = (codes) => { const out = []; let acc = 0, n = 0, width = 9, next = 258; for (const c of codes) { acc = (acc << width) | c; n += width; while (n >= 8) { n -= 8; out.push((acc >> n) & 255); acc &= (1 << n) - 1; } if (c === 256) { width = 9; next = 257; } else { next++; if (next + 1 >= 1 << width && width < 12) width++; } } out.push((acc << (8 - n)) & 255); return Uint8Array.from(out); };
  assert.deepEqual([...lzw(pack([256, 65, 258, 259, 257]), new Uint8Array(6))], [65, 65, 65, 65, 65, 65]);
  const single = Array.from({ length: 700 }, (_, i) => (i * 7) & 255); assert.deepEqual([...lzw(pack([256, ...single, 257]), new Uint8Array(700))], single);
});
