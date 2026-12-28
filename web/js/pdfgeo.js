// GeoPDF georeference and web-mercator tile maths. Pure, so it runs in node tests and in the app.
import { toUtm50, fromUtm50 } from './utm.js';

const nums = (s) => s.trim().split(/\s+/).map(Number);
const objText = (text, n) => {
  const m = new RegExp(`(?:^|[^0-9])${n}\\s+0\\s+obj`).exec(text);
  if (!m) return null;
  const end = text.indexOf('endobj', m.index);
  return text.slice(m.index, end < 0 ? undefined : end);
};

// Reads the georeference QGIS (and ISO 32000 GeoPDF writers) store as /VP -> /Measure /GEO.
// Returns { bbox: [x0, y0, x1, y1] page points, gpts: [lat, lon] x4, lpts: [u, v] x4 } or null.
export function parseGeoPdf(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  let best = null;
  for (let i = text.indexOf('/Viewport'); i >= 0; i = text.indexOf('/Viewport', i + 9)) {
    const start = text.lastIndexOf('obj', i), end = text.indexOf('endobj', i);
    const vp = text.slice(start, end < 0 ? undefined : end);
    const bb = /\/BBox\s*\[([^\]]+)\]/.exec(vp), ms = /\/Measure\s+(\d+)\s+0\s+R/.exec(vp);
    if (!bb || !ms) continue;
    const meas = objText(text, ms[1]);
    if (!meas || !/\/Subtype\s*\/GEO/.test(meas)) continue;
    const g = /\/GPTS\s*\[([^\]]+)\]/.exec(meas), l = /\/LPTS\s*\[([^\]]+)\]/.exec(meas);
    if (!g || !l) continue;
    const bbox = nums(bb[1]), gpts = nums(g[1]), lpts = nums(l[1]);
    if (bbox.length !== 4 || gpts.length < 6 || gpts.length !== lpts.length || [...bbox, ...gpts, ...lpts].some((v) => !Number.isFinite(v))) continue;
    const area = Math.abs((bbox[2] - bbox[0]) * (bbox[3] - bbox[1]));
    if (!best || area > best.area) best = { area, bbox, gpts, lpts }; // insets and legends have their own, smaller viewports
  }
  return best && { bbox: best.bbox, gpts: best.gpts, lpts: best.lpts };
}

// solve 3x3 by Cramer (normal equations of a plane fit)
function solve3(A, b) {
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  return [0, 1, 2].map((k) => det(A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)))) / D);
}
function fitPlane(pts, key) { // least squares v = a x + b y + c
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  for (const p of pts) { const row = [p.x, p.y, 1]; for (let i = 0; i < 3; i++) { r[i] += row[i] * p[key]; for (let j = 0; j < 3; j++) S[i][j] += row[i] * row[j]; } }
  return solve3(S, r);
}

// Affine page point <-> UTM 50N, least squares over the control corners
export function makeGeoref({ bbox, gpts, lpts }) {
  const [x0, y0, x1, y1] = bbox, pts = [];
  for (let i = 0; i < gpts.length; i += 2) {
    const { e, n } = toUtm50(gpts[i], gpts[i + 1]);
    pts.push({ x: x0 + lpts[i] * (x1 - x0), y: y0 + lpts[i + 1] * (y1 - y0), e, n });
  }
  const [a, b, c] = fitPlane(pts, 'e'), [d, f, g] = fitPlane(pts, 'n');
  const det = a * f - b * d;
  return {
    bbox,
    toUtm: (x, y) => ({ e: a * x + b * y + c, n: d * x + f * y + g }),
    toPdf: (e, n) => ({ x: (f * (e - c) - b * (n - g)) / det, y: (a * (n - g) - d * (e - c)) / det }),
    toLonLat: (e, n) => fromUtm50(e, n),
  };
}

export function pdfBounds(g) {
  const [x0, y0, x1, y1] = g.bbox;
  const ll = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => { const u = g.toUtm(x, y); return g.toLonLat(u.e, u.n); });
  return { west: Math.min(...ll.map((p) => p.lon)), east: Math.max(...ll.map((p) => p.lon)), south: Math.min(...ll.map((p) => p.lat)), north: Math.max(...ll.map((p) => p.lat)) };
}

// global web-mercator pixel at zoom z (256 px tiles)
export function lonLatToPixel(lon, lat, z) {
  const size = 256 * 2 ** z, s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}
export function pixelToLonLat(x, y, z) {
  const size = 256 * 2 ** z;
  return { lon: (x / size) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI };
}

// Tiles grouped in blocks of up to B x B, so one PDF render fills many tiles
export function tileBlocks(bounds, zMin, zMax, B = 8) {
  const out = [];
  for (let z = zMin; z <= zMax; z++) {
    const [xa, ya] = lonLatToPixel(bounds.west, bounds.north, z).map((v) => Math.floor(v / 256));
    const [xb, yb] = lonLatToPixel(bounds.east, bounds.south, z).map((v) => Math.floor(v / 256));
    for (let x = xa; x <= xb; x += B) for (let y = ya; y <= yb; y += B) out.push({ z, x, y, nx: Math.min(B, xb - x + 1), ny: Math.min(B, yb - y + 1) });
  }
  return out;
}

// canvas matrices [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f
const compose = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const invert = (m) => { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };

// pdf.js `transform` for a block canvas, given the page viewport transform V: device = T(V(page point))
export function blockTransform(block, g, V) {
  const W = 256 * block.nx, H = 256 * block.ny;
  const toPdf = (cx, cy) => { const ll = pixelToLonLat(block.x * 256 + cx, block.y * 256 + cy, block.z); const u = toUtm50(ll.lat, ll.lon); return g.toPdf(u.e, u.n); };
  const o = toPdf(0, 0), ex = toPdf(W, 0), ey = toPdf(0, H);
  const canvasToPdf = [(ex.x - o.x) / W, (ex.y - o.y) / W, (ey.x - o.x) / H, (ey.y - o.y) / H, o.x, o.y];
  return compose(invert(canvasToPdf), invert(V));
}

export const pageToCanvas = (T, V) => compose(T, V); // page points -> block canvas pixels (for clipping)

// What the Android renderer needs for one block: canvas size, page→canvas matrix (page points top-down, as Android
// draws them), the map frame as a clip polygon in canvas pixels, and the tiles inside the frame to write.
export function nativeBlockRequest(b, g, pageH, bbox, id) {
  const V = [1, 0, 0, -1, 0, pageH], T = blockTransform(b, g, V), P = pageToCanvas(T, V);
  const [x0, y0, x1, y1] = bbox;
  const fr = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [P[0] * x + P[2] * y + P[4], P[1] * x + P[3] * y + P[5]]);
  const fx = fr.map((p) => p[0]), fy = fr.map((p) => p[1]);
  const [fx0, fx1, fy0, fy1] = [Math.min(...fx), Math.max(...fx), Math.min(...fy), Math.max(...fy)];
  const tiles = [];
  for (let tx = 0; tx < b.nx; tx++) for (let ty = 0; ty < b.ny; ty++) {
    if (tx * 256 > fx1 || (tx + 1) * 256 < fx0 || ty * 256 > fy1 || (ty + 1) * 256 < fy0) continue;
    tiles.push({ tx, ty, file: `${id}/${b.z}/${b.x + tx}/${b.y + ty}.webp` });
  }
  return { w: 256 * b.nx, h: 256 * b.ny, matrix: T, clip: fr.flat(), tiles };
}
