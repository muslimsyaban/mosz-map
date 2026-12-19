import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packEom, unpackEom, packDesign, unpackDesign } from '../web/js/surfacefile.js';

test('an EOM travels as one file: index first, tiles after, read back byte for byte', async () => {
  const tiles = [['1127/252', Uint8Array.from([1, 2, 3])], ['1128/252', Uint8Array.from([9, 8])]];
  const blob = packEom({ bbox: [1, 2, 3, 4], points: 7 }, tiles);
  const back = unpackEom(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(back.meta, { bbox: [1, 2, 3, 4], points: 7 });
  assert.deepEqual(back.tiles.map(([k, b]) => [k, [...b]]), [['1127/252', [1, 2, 3]], ['1128/252', [9, 8]]]);
});

test('a file that is not an EOM bundle is refused', () => {
  assert.throws(() => unpackEom(new TextEncoder().encode('hello world, not a bundle')), /bukan file EOM/);
});

test('a design travels as compressed JSON', async () => {
  const rec = { roles: { 3: 'crest' }, design: { name: 'D', lines: [{ role: 'crest', pts: [[1, 2, 3]] }], points: [], bbox: [1, 2, 1, 2] } };
  const blob = await packDesign(rec);
  assert.ok(blob.size < JSON.stringify(rec).length + 40);
  assert.deepEqual(await unpackDesign(new Uint8Array(await blob.arrayBuffer())), rec);
});
