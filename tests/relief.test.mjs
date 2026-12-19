import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shadeTile } from '../web/js/relief.js';

// a 4 x 4 px tile covering E 0..40, N 40..0 (top row north), 10 m per pixel
const corners = { tl: [0, 40], tr: [40, 40], bl: [0, 0], br: [40, 0] };
const px = (img, x, y) => [...img.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];

test('flat ground gets one even shade; no ground stays clear', () => {
  const img = shadeTile({ corners, size: 4, zAt: (e) => (e < 20 ? 100 : null) });
  assert.deepEqual(px(img, 0, 0), px(img, 1, 3));
  assert.ok(px(img, 0, 0)[3] > 0);
  assert.equal(px(img, 3, 0)[3], 0);
});

test('a slope facing the light (north-west) is brighter than one facing away', () => {
  const nw = shadeTile({ corners, size: 4, zAt: (e, n) => 0.5 * e - 0.5 * n }); // rises to the south-east: faces north-west
  const se = shadeTile({ corners, size: 4, zAt: (e, n) => -0.5 * e + 0.5 * n });
  assert.ok(px(nw, 1, 1)[0] > px(se, 1, 1)[0] + 60, `${px(nw, 1, 1)} vs ${px(se, 1, 1)}`);
});
