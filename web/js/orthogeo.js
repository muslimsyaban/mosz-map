// Where an orthophoto lies: its coordinates from what the file says, the way from a map tile to its pixels, and the empty border around it. Pure, so it runs in node tests too.
import { toUtm, fromUtm } from './utm.js';
import { lonLatToPixel, pixelToLonLat } from './pdfgeo.js';

const RAD = 6378137, EXPORT = 'Ekspor ulang ke WGS 84 / UTM zone 50N.';
const utm = (zone, south) => ({ kind: 'utm', zone, south }), LL = { kind: 'll' }, MERC = { kind: 'merc' };
function byCode(c) { // UTM on WGS 84, DGN95 and SRGI2013 (the same ground within about a metre), longitude and latitude, web mercator
  for (const [first, last, less, south] of [[32601, 32660, 32600], [32701, 32760, 32700, true], [23866, 23872, 23820], [23877, 23884, 23830, true], [9476, 9482, 9430], [9487, 9494, 9440, true]]) if (c >= first && c <= last) return utm(c - less, !!south);
  if ([4326, 4979, 4755, 9470].includes(c)) return LL; if ([3857, 3785, 900913, 102100].includes(c)) return MERC; throw new Error(`Koordinat file ini (EPSG:${c}) belum bisa dibaca. ${EXPORT}`);
}
// g: what the file says about itself; [x, y]: one of its coordinates, for the files that say nothing
export function crsOf({ epsg = 0, projection = '', datum = '', citation = '', prj = '', geographic = false }, [x, y]) {
  const code = epsg || Number(/epsg:(\d+)/i.exec(`${projection} ${datum}`)?.[1]); if (code) return byCode(code);
  const words = `${citation} ${prj}`, er = /^([NS])UTM(\d+)$/i.exec(projection), wkt = /UTM[ _]*zone[ _]*(\d+)[ _]*,?[ _]*(north|south|[NS])/i.exec(words), old = /1974|ID74|ID1974|batavia|makassar|segara|serindung/i.exec(`${datum} ${words}`);
  if (old) throw new Error(`Datum lama di file ini (${old[0]}) belum bisa dibaca. ${EXPORT}`);
  if (er) return utm(+er[2], er[1].toUpperCase() === 'S'); if (wkt) return utm(+wkt[1], wkt[2][0].toUpperCase() === 'S');
  if (geographic || projection.toUpperCase() === 'GEODETIC' || (/GEOGC(S|RS)\[/i.test(prj) && !/PROJC(S|RS)\[/i.test(prj))) return LL;
  if (/PROJC(S|RS)\[/i.test(prj) || !['', 'RAW', 'LOCAL'].includes(projection.toUpperCase())) throw new Error(`Koordinat file ini (${/"([^"]+)"/.exec(prj)?.[1] || projection}) belum bisa dibaca. ${EXPORT}`);
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return { ...LL, guessed: true }; if (x > 1e5 && x < 9e5 && y > 0 && y < 1e7) return { ...utm(50, y > 5e6), guessed: true };
  throw new Error(`Angka koordinat file ini tidak dikenal. ${EXPORT}`);
}
// .tfw / .eww: six lines, the last two the middle of the upper left pixel
export function worldFile(text) {
  const [a, d, b, e, c, f] = text.trim().split(/\s+/).map((v) => Number(v.replace(',', '.'))); if (![a, b, c, d, e, f].every(Number.isFinite) || !(a * e - b * d)) throw new Error('File .tfw tidak terbaca.');
  return [a, b, c - (a + b) / 2, d, e, f - (d + e) / 2];
}

const toLonLat = (c, x, y) => { if (c.kind === 'll') return [x, y]; if (c.kind === 'merc') return [(x / RAD) * (180 / Math.PI), (Math.atan(Math.sinh(y / RAD)) * 180) / Math.PI]; const p = fromUtm(x, y, c); return [p.lon, p.lat]; };
const fromLonLat = (c, lon, lat) => { if (c.kind === 'll') return [lon, lat]; if (c.kind === 'merc') return [RAD * lon * (Math.PI / 180), RAD * Math.asinh(Math.tan((lat * Math.PI) / 180))]; const u = toUtm(lat, lon, c); return [u.e, u.n]; };
const lonLatOf = (g, px, py) => { const [a, b, c, d, e, f] = g.matrix; return toLonLat(g.crs, a * px + b * py + c, d * px + e * py + f); };
export function pixelOf(g, lon, lat) { const [a, b, c, d, e, f] = g.matrix, [x, y] = fromLonLat(g.crs, lon, lat), D = a * e - b * d; return [(e * (x - c) - b * (y - f)) / D, (a * (y - f) - d * (x - c)) / D]; }

// the picture's frame on the map, and the zooms at which it is drawn: from one pixel of its smallest version per three of the screen's, to every pixel of its own (256 px tiles)
export function frame(g, w, h, levels) {
  const at = [[0, 0], [w, 0], [0, h], [w, h], [w / 2, 0], [w / 2, h], [0, h / 2], [w, h / 2]].map(([x, y]) => lonLatOf(g, x, y)), lon = at.map((p) => p[0]), lat = at.map((p) => p[1]);
  const [a, b, c, d, e, f] = g.matrix, E = (a * w + b * h) / 2 + c, N = (d * w + e * h) / 2 + f; // UTM only means something within its zone
  if (![...lon, ...lat].every(Number.isFinite) || Math.max(...lat.map(Math.abs)) > 85 || Math.max(...lon.map(Math.abs)) > 180 || (g.crs.kind === 'utm' && (E < 5e4 || E > 9.5e5 || N < -1e6 || N > 1e7))) throw new Error(`Koordinat file ini di luar peta. ${EXPORT}`);
  const m = lonLatOf(g, w / 2, h / 2), n = lonLatOf(g, w / 2 + Math.min(1000, w), h / 2), p = lonLatToPixel(...m, 0), q = lonLatToPixel(...n, 0), own = -Math.log2(Math.hypot(q[0] - p[0], q[1] - p[1]) / Math.min(1000, w));
  return { bounds: [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)], maxzoom: Math.max(0, Math.min(24, Math.ceil(own))), minzoom: Math.max(0, Math.min(24, Math.ceil(own - levels - 0.58))) };
}

// The empty border: black or white (compression makes it a little grey near the picture) and touching the edge. Looked for on a small version of the picture (1 black, 2 white, two cells wider than found); null when there is none.
export function borderOf(px, w, h) {
  const kind = (i) => (Math.max(px[4 * i], px[4 * i + 1], px[4 * i + 2]) <= 20 ? 1 : Math.min(px[4 * i], px[4 * i + 1], px[4 * i + 2]) >= 235 ? 2 : 0), seen = new Uint8Array(w * h), todo = [];
  const visit = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x]) return; const k = kind(y * w + x); if (k) { seen[y * w + x] = k; todo.push(x, y); } };
  for (let x = 0; x < w; x++) { visit(x, 0); visit(x, h - 1); } for (let y = 0; y < h; y++) { visit(0, y); visit(w - 1, y); }
  if (!todo.length) return null;
  while (todo.length) { const y = todo.pop(), x = todo.pop(); visit(x + 1, y); visit(x - 1, y); visit(x, y + 1); visit(x, y - 1); }
  const out = new Uint8Array(w * h); for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (seen[i]) for (let b = Math.max(0, y - 2); b <= Math.min(h - 1, y + 2); b++) for (let a = Math.max(0, x - 2); a <= Math.min(w - 1, x + 2); a++) out[b * w + a] |= seen[i];
  return out;
}
// makes that border transparent in a window of version j that starts at (x0, y0)
export function clearBorder(px, border, j, x0, y0, ww, wh) {
  if (!border) return; const { j: k, w, h, cells } = border, up = Math.max(0, k - j), down = Math.max(0, j - k);
  for (let y = 0, i = 0; y < wh; y++) {
    const r = Math.min(h - 1, ((y + y0) >> up) << down) * w;
    for (let x = 0; x < ww; x++, i += 4) { const c = cells[r + Math.min(w - 1, ((x + x0) >> up) << down)]; if (c && ((c & 1 && px[i] <= 24 && px[i + 1] <= 24 && px[i + 2] <= 24) || (c & 2 && px[i] >= 231 && px[i + 1] >= 231 && px[i + 2] >= 231))) px[i + 3] = 0; }
  }
}

// Map tile z/x/y of the picture `src` lying as `g` says, size x size pixels of RGBA; null when none of it is there
export async function drawTile(src, g, z, x, y, size) {
  const at = (a, b) => { const p = pixelToLonLat((x + a) * 256, (y + b) * 256, z); return pixelOf(g, p.lon, p.lat); }, o = at(0, 0), r = at(1, 0), d = at(0, 1); // straight between the corners: the bend of the projections is far below a pixel here
  const ux = (r[0] - o[0]) / size, uy = (r[1] - o[1]) / size, vx = (d[0] - o[0]) / size, vy = (d[1] - o[1]) / size, scale = Math.max(Math.hypot(ux, uy), Math.hypot(vx, vy));
  const j = Math.max(0, Math.min(src.levels.length - 1, Math.floor(Math.log2(scale) + 0.4))), k = 2 ** j, { w, h } = src.levels[j], mid = src.even ? 0.5 / k : 0.5;
  const U = (p, q) => (o[0] + ux * p + vx * q) / k - mid, V = (p, q) => (o[1] + uy * p + vy * q) / k - mid, us = [U(0, 0), U(size, 0), U(0, size), U(size, size)], vs = [V(0, 0), V(size, 0), V(0, size), V(size, size)];
  const x0 = Math.max(0, Math.floor(Math.min(...us))), y0 = Math.max(0, Math.floor(Math.min(...vs))), x1 = Math.min(w, Math.ceil(Math.max(...us)) + 2), y1 = Math.min(h, Math.ceil(Math.max(...vs)) + 2), ww = x1 - x0; if (ww <= 0 || y1 <= y0) return null;
  const px = await src.region(j, x0, y0, x1, y1), out = new Uint8ClampedArray(4 * size * size), right = src.width / k - mid, bottom = src.height / k - mid; clearBorder(px, g.border, j, x0, y0, ww, y1 - y0);
  for (let q = 0, n = 0; q < size; q++) for (let p = 0; p < size; p++, n += 4) {
    const u = U(p + 0.5, q + 0.5), v = V(p + 0.5, q + 0.5); if (u < -mid || v < -mid || u >= right || v >= bottom) continue;
    const cu = Math.max(0, Math.min(w - 1, u)), cv = Math.max(0, Math.min(h - 1, v)), a = Math.floor(cu), b = Math.floor(cv), fx = cu - a, fy = cv - b, i = 4 * ((b - y0) * ww + a - x0), e = a + 1 < w ? 4 : 0, s = b + 1 < h ? 4 * ww : 0;
    const A = (1 - fx) * (1 - fy) * px[i + 3], B = fx * (1 - fy) * px[i + e + 3], C = (1 - fx) * fy * px[i + s + 3], D = fx * fy * px[i + s + e + 3], sum = A + B + C + D; if (sum < 128) continue; // transparent neighbours do not darken the edge
    for (let c = 0; c < 3; c++) out[n + c] = (A * px[i + c] + B * px[i + e + c] + C * px[i + s + c] + D * px[i + s + e + c]) / sum; out[n + 3] = 255;
  }
  return out;
}
