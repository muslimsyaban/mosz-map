// Writes tests/fixtures/mini-design.dxf: a small pit design inside the mini-geo.pdf frame (E 576500..577500,
// N 129000..129667), coloured like the owner's MineScape export: crest green (3), toe red (1), ramp cyan (4),
// boundary magenta (6), one polyline coloured BYLAYER on a green layer, a 3D POLYLINE, LINEs and POINTs.
// Run: node tests/fixtures/make-dxf.mjs
import { writeFileSync } from 'node:fs';

const out = [];
const g = (code, value) => out.push(String(code).padStart(3, ' '), String(value));
const lw = (color, z, pts, closed = false, layer = 'Pit') => {
  g(0, 'LWPOLYLINE'); g(8, layer); if (color !== null) g(62, color); g(90, pts.length); g(70, closed ? 1 : 0); g(38, z);
  for (const [e, n] of pts) { g(10, e); g(20, n); }
};
g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1018'); g(0, 'ENDSEC');
g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER');
g(0, 'LAYER'); g(2, 'Pit'); g(62, 7); g(0, 'LAYER'); g(2, 'CrestLayer'); g(62, 3); g(0, 'ENDTAB'); g(0, 'ENDSEC');
g(0, 'SECTION'); g(2, 'ENTITIES');
// bench 1: crest 120 (outer), toe 110; bench 2: crest 110 just inside, toe 100 (pit floor)
lw(3, 120, [[576600, 129100], [577400, 129100], [577400, 129560], [576600, 129560]], true);
lw(1, 110, [[576620, 129120], [577380, 129120], [577380, 129540], [576620, 129540]], true);
lw(3, 110, [[576640, 129140], [577360, 129140], [577360, 129520], [576640, 129520]], true);
lw(1, 100, [[576660, 129160], [577340, 129160], [577340, 129500], [576660, 129500]], true);
lw(null, 125, [[576700, 129600], [577300, 129600]], false, 'CrestLayer'); // BYLAYER -> green
lw(6, 130, [[576550, 129050], [577450, 129050], [577450, 129610], [576550, 129610]], true); // boundary
// 3D ramp polyline (cyan), rising from the floor to the top bench
g(0, 'POLYLINE'); g(8, 'Pit'); g(62, 4); g(66, 1); g(70, 8); g(10, 0); g(20, 0); g(30, 0);
for (const [e, n, z] of [[577000, 129160, 100], [577000, 129130, 105], [577000, 129100, 120]]) { g(0, 'VERTEX'); g(8, 'Pit'); g(10, e); g(20, n); g(30, z); g(70, 32); }
g(0, 'SEQEND'); g(8, 'Pit');
g(0, 'LINE'); g(8, 'Pit'); g(62, 30); g(10, 576600); g(20, 129100); g(30, 120); g(11, 576620); g(21, 129120); g(31, 110);
g(0, 'POINT'); g(8, 'Pit'); g(62, 1); g(10, 577000); g(20, 129330); g(30, 100);
g(0, 'TEXT'); g(8, 'Pit'); g(10, 577000); g(20, 129330); g(30, 0); g(40, 5); g(1, 'PIT');
g(0, 'ENDSEC'); g(0, 'EOF');
writeFileSync(new URL('./mini-design.dxf', import.meta.url), out.join('\r\n') + '\r\n');
console.log('wrote mini-design.dxf');
