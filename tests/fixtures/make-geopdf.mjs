// Writes tests/fixtures/mini-geo.pdf: a 400x300 pt page whose frame [50 50 350 250] covers
// UTM 50N E 576500..577500, N 129000..129666.7, georeferenced like QGIS (/VP /Measure /GEO).
// Run: node tests/fixtures/make-geopdf.mjs
import { writeFileSync } from 'node:fs';
import { fromUtm50 } from '../../web/js/utm.js';

const ll = (e, n) => { const p = fromUtm50(e, n); return [p.lat, p.lon]; };
const [E0, E1, N0, N1] = [576500, 577500, 129000, 129000 + 1000 * 200 / 300];
// QGIS order: LPTS (0,1) (1,1) (0,0) (1,0) = top-left, top-right, bottom-left, bottom-right
const gpts = [...ll(E0, N1), ...ll(E1, N1), ...ll(E0, N0), ...ll(E1, N0)].map((v) => v.toFixed(12)).join(' ');
const content = [
  '1 1 1 rg 0 0 400 300 re f',                       // white page
  '0.85 0.92 0.85 rg 50 50 300 200 re f',             // frame fill (pale green)
  '0 0 1 RG 4 w 50 50 m 350 250 l S',                 // blue diagonal corner to corner
  '1 0 0 rg 195 145 10 10 re f',                      // red square at the frame centre
  '0 0 0 RG 1 w 50 50 300 200 re S',                  // frame border
  '0 0 0 rg 10 280 30 10 re f',                       // legend block outside the frame (must be clipped)
].join('\n');
const objs = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R /VP [5 0 R] >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  '<< /Type /Viewport /BBox [50 50 350 250] /Measure 6 0 R /Name (Layers) >>',
  `<< /Bounds [0 1 1 1 1 0 0 0 0 1] /GCS 7 0 R /GPTS [${gpts}] /LPTS [0 1 1 1 0 0 1 0] /Subtype /GEO /Type /Measure >>`,
  '<< /EPSG 32650 /Type /PROJCS /WKT (PROJCS["WGS_1984_UTM_Zone_50N"]) >>',
];
function write(name, list) {
  let out = '%PDF-1.7\n'; const offs = [];
  list.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${list.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${list.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(new URL(`./${name}`, import.meta.url), out, 'latin1');
  console.log('wrote', name, out.length, 'bytes');
}
write('mini-geo.pdf', objs);
// same drawing, no /VP: an ordinary PDF the importer must refuse with a clear message
write('mini-plain.pdf', [objs[0], objs[1], objs[2].replace(' /VP [5 0 R]', ''), objs[3]]);
