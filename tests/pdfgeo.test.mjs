import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGeoPdf, makeGeoref, tileBlocks, blockTransform, lonLatToPixel, pdfBounds } from '../web/js/pdfgeo.js';

const mini = readFileSync(new URL('./fixtures/mini-geo.pdf', import.meta.url));
// the georeference objects exactly as QGIS 3.44 wrote them in the owner's monthly plan PDF
const QGIS = `69 0 obj << /BBox [ 18.1894680134680158 201.7271639048190082 1665.810531986532169 2233.0638858501783943 ] /Measure 70 0 R /Name (Layer) /Type /Viewport >> endobj
70 0 obj << /Bounds [ 0 1 1 1 1 0 0 0 0 1 ] /GCS 71 0 R /GPTS [ 1.2115997529634892 117.6565240418229763 1.2115823356831854 117.7244306861748413 1.1273237081312546 117.6565044600078807 1.1273075026676149 117.724409079353606 ] /LPTS [ -0.0000014453561847 0.9999709531365347 0.9998676327667697 0.9999709531365347 -0.0000014453561847 -0.0000026239918276 0.9998676327667697 -0.0000026239918276 ] /Subtype /GEO /Type /Measure >> endobj`;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('reads the QGIS georeference', () => {
  const m = parseGeoPdf(new TextEncoder().encode(QGIS));
  near(m.bbox[0], 18.19, 0.01, 'x0'); near(m.bbox[3], 2233.06, 0.01, 'y1');
  assert.equal(m.gpts.length, 8); assert.equal(m.lpts.length, 8);
});

test('reads the test PDF and refuses a PDF without georeference', () => {
  assert.deepEqual(parseGeoPdf(mini).bbox, [50, 50, 350, 250]);
  assert.equal(parseGeoPdf(new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj')), null);
});

test('page points map to UTM and back', () => {
  const g = makeGeoref(parseGeoPdf(mini));
  let u = g.toUtm(50, 50); near(u.e, 576500, 0.05, 'E bottom-left'); near(u.n, 129000, 0.05, 'N bottom-left');
  u = g.toUtm(350, 250); near(u.e, 577500, 0.05, 'E top-right'); near(u.n, 129666.67, 0.05, 'N top-right');
  const p = g.toPdf(577000, 129333.33); near(p.x, 200, 0.01, 'x'); near(p.y, 150, 0.01, 'y');
});

test('the monthly plan spans about 7.5 x 9.3 km in UTM', () => {
  const g = makeGeoref(parseGeoPdf(new TextEncoder().encode(QGIS)));
  const [x0, y0, x1, y1] = g.bbox;
  const a = g.toUtm(x0, y0), b = g.toUtm(x1, y1);
  near(b.e - a.e, 7560, 60, 'width m'); near(b.n - a.n, 9320, 60, 'height m');
});

test('blocks cover every tile of the map once, at most 8x8 tiles each', () => {
  const bounds = pdfBounds(makeGeoref(parseGeoPdf(mini)));
  const blocks = tileBlocks(bounds, 14, 17);
  for (let z = 14; z <= 17; z++) {
    const seen = new Set();
    for (const b of blocks.filter((k) => k.z === z)) {
      assert.ok(b.nx <= 8 && b.ny <= 8);
      for (let i = 0; i < b.nx; i++) for (let j = 0; j < b.ny; j++) { const k = `${b.x + i}/${b.y + j}`; assert.ok(!seen.has(k), `twice ${k}`); seen.add(k); }
    }
    const [xa, ya] = lonLatToPixel(bounds.west, bounds.north, z).map((v) => Math.floor(v / 256));
    const [xb, yb] = lonLatToPixel(bounds.east, bounds.south, z).map((v) => Math.floor(v / 256));
    assert.equal(seen.size, (xb - xa + 1) * (yb - ya + 1), `z${z}`);
  }
});

test('render transform puts a page point on its web-mercator pixel', () => {
  const g = makeGeoref(parseGeoPdf(mini));
  const block = tileBlocks(pdfBounds(g), 17, 17)[0];
  const V = [1, 0, 0, -1, 0, 300]; // pdf.js viewport at scale 1 for a 300 pt high page
  const T = blockTransform(block, g, V);
  const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  for (const [px, py] of [[50, 50], [350, 250], [200, 150]]) {
    const got = apply(T, apply(V, [px, py]));
    const { e, n } = g.toUtm(px, py);
    const { lat, lon } = g.toLonLat(e, n);
    const [mx, my] = lonLatToPixel(lon, lat, 17);
    near(got[0], mx - block.x * 256, 0.5, `x of ${px},${py}`); near(got[1], my - block.y * 256, 0.5, `y of ${px},${py}`);
  }
});

test('native render request: same placement as pdf.js, frame clip, only tiles inside the frame', async () => {
  const { nativeBlockRequest } = await import('../web/js/pdfgeo.js');
  const meta = parseGeoPdf(mini), g = makeGeoref(meta);
  const block = tileBlocks(pdfBounds(g), 17, 17)[0];
  const r = nativeBlockRequest(block, g, 300, meta.bbox, 'mX');
  assert.equal(r.w, 256 * block.nx); assert.equal(r.h, 256 * block.ny);
  assert.deepEqual(r.matrix, blockTransform(block, g, [1, 0, 0, -1, 0, 300])); // Android draws page points top-down, like pdf.js at scale 1
  assert.equal(r.clip.length, 8);
  const xs = r.clip.filter((_, i) => i % 2 === 0), ys = r.clip.filter((_, i) => i % 2 === 1);
  for (const t of r.tiles) {
    assert.match(t.file, new RegExp(`^mX/17/${block.x + t.tx}/${block.y + t.ty}\\.webp$`));
    assert.ok(t.tx * 256 <= Math.max(...xs) && (t.tx + 1) * 256 >= Math.min(...xs) && t.ty * 256 <= Math.max(...ys) && (t.ty + 1) * 256 >= Math.min(...ys));
  }
  assert.ok(r.tiles.length > 0);
  const far = nativeBlockRequest({ ...block, x: block.x + 40 }, g, 300, meta.bbox, "mX"); // a block away from the map
  assert.equal(far.tiles.length, 0);
});
