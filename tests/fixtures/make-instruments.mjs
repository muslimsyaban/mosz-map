// Writes tests/fixtures/mini-crack.xlsx and mini-gwl.xlsx in the owner's layouts (through the app's own exporter),
// with values from his files (CM_P6_01, NGP_25_07) placed inside the mini-geo.pdf frame. Run: node tests/fixtures/make-instruments.mjs
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { writeInstrumentBook } from '../../web/js/instrumentxl.js';
globalThis.XLSX = createRequire(import.meta.url)('../../web/vendor/xlsx.full.min.js'); globalThis.JSZip = createRequire(import.meta.url)('../../web/vendor/jszip.min.js');

const crack = { id: 'CM_P6_01', kind: 'crack', pit: 'Utara', location: 'Pit Utara', e: 577000, n: 129300, z: 110 };
writeFileSync(new URL('./mini-crack.xlsx', import.meta.url), await writeInstrumentBook('crack', [crack], [
  { instrument_id: 'CM_P6_01', date: '2026-10-08', vals: { h: 6.3, v: 6 } }, { instrument_id: 'CM_P6_01', date: '2026-10-09', vals: { h: 13.9, v: 13.2 } }]));
const gwl = { id: 'NGP_25_07', kind: 'gwl', pit: 'Utara', e: 576800, n: 129200, z: 134.69 };
writeFileSync(new URL('./mini-gwl.xlsx', import.meta.url), await writeInstrumentBook('gwl', [gwl], [
  { instrument_id: 'NGP_25_07', date: '2025-05-28', vals: { depth: 27 } }, { instrument_id: 'NGP_25_07', date: '2025-05-29', vals: { depth: 24.88 } }],
  [{ pit: 'Utara', date: '2025-05-29', mm: 12, hours: 1.5 }]));
console.log('wrote mini-crack.xlsx, mini-gwl.xlsx');
