// Relief (hillshade) of an EOM, drawn per map tile: light from the north-west, 45 degrees up. Pure, tested in node.
const L = [-Math.SQRT1_2 * Math.SQRT1_2, Math.SQRT1_2 * Math.SQRT1_2, Math.SQRT1_2]; // azimuth 315, altitude 45 (x east, y north, z up)

// corners: UTM [e, n] of the tile's top-left, top-right, bottom-left, bottom-right; zAt(e, n) -> m or null.
// Returns RGBA pixels: grey by how much each spot faces the light, clear where there is no ground.
export function shadeTile({ corners, size, zAt }) {
  const { tl, tr, bl, br } = corners, img = new Uint8ClampedArray(size * size * 4);
  const st = Math.max(2, Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / size); // grid spacing = slope baseline, never finer than the 2 m EOM
  const es = [tl[0], tr[0], bl[0], br[0]], ns = [tl[1], tr[1], bl[1], br[1]];
  const e0 = Math.min(...es) - st / 2, n0 = Math.min(...ns) - st / 2; // nodes on pixel centres (map tiles and UTM are nearly parallel)
  const w = Math.ceil((Math.max(...es) - e0) / st) + 3, h = Math.ceil((Math.max(...ns) - n0) / st) + 3;
  const z = new Float32Array(w * h); // one sample per grid node (north-up UTM), NaN where there is no ground
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = zAt(e0 + i * st, n0 + j * st); z[j * w + i] = v == null ? NaN : v; }
  const sh = new Int16Array(w * h).fill(-1), at = (k, c) => (Number.isNaN(z[k]) ? c : z[k]);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const k = j * w + i, c = z[k]; if (Number.isNaN(c)) continue;
    const gx = (at(k + 1, c) - at(k - 1, c)) / (2 * st), gy = (at(k + w, c) - at(k - w, c)) / (2 * st);
    sh[k] = Math.round(255 * Math.max(0, (-gx * L[0] - gy * L[1] + L[2]) / Math.hypot(gx, gy, 1)));
  }
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const e = (1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0]);
      const n = (1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1]);
      const s = sh[Math.round((n - n0) / st) * w + Math.round((e - e0) / st)]; if (s < 0) continue;
      const i = (y * size + x) * 4;
      img[i] = img[i + 1] = img[i + 2] = s; img[i + 3] = 150;
    }
  }
  return img;
}
