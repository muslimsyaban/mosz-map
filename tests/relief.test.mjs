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

test('a 256 px tile samples the EOM about once per pixel, not five times', () => {
  let calls = 0;
  const c = { tl: [0, 512], tr: [512, 512], bl: [0, 0], br: [512, 0] }; // 2 m per pixel
  const img = shadeTile({ corners: c, size: 256, zAt: (e, n) => { calls++; return 0.3 * e + 0.1 * n; } });
  assert.ok(calls < 70000, `${calls} samples`);
  const a = img[(128 * 256 + 128) * 4];
  assert.ok(img[3] > 0 && img[(255 * 256 + 255) * 4 + 3] > 0, 'corners shaded too');
  assert.equal(img[(10 * 256 + 200) * 4], a, 'one even shade on a plane');
});
