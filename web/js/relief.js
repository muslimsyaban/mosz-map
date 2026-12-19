// Relief (hillshade) of an EOM, drawn per map tile: light from the north-west, 45 degrees up. Pure, tested in node.
const L = [-Math.SQRT1_2 * Math.SQRT1_2, Math.SQRT1_2 * Math.SQRT1_2, Math.SQRT1_2]; // azimuth 315, altitude 45 (x east, y north, z up)

// corners: UTM [e, n] of the tile's top-left, top-right, bottom-left, bottom-right; zAt(e, n) -> m or null.
// Returns RGBA pixels: grey by how much each spot faces the light, clear where there is no ground.
export function shadeTile({ corners, size, zAt }) {
  const { tl, tr, bl, br } = corners, img = new Uint8ClampedArray(size * size * 4);
  const step = Math.max(2, Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / size); // metres between slope samples
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const e = (1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0]);
      const n = (1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1]);
      const z = zAt(e, n); if (z == null) continue;
      const gx = ((zAt(e + step, n) ?? z) - (zAt(e - step, n) ?? z)) / (2 * step);
      const gy = ((zAt(e, n + step) ?? z) - (zAt(e, n - step) ?? z)) / (2 * step);
      const s = Math.max(0, (-gx * L[0] - gy * L[1] + L[2]) / Math.hypot(gx, gy, 1));
      const i = (y * size + x) * 4;
      img[i] = img[i + 1] = img[i + 2] = Math.round(255 * s); img[i + 3] = 150;
    }
  }
  return img;
}
