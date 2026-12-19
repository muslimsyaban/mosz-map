// Writes tests/fixtures/mini-eom.xyz: a MineScape-style XYZ (E N Z per line) over the mini-geo.pdf / mini-design.dxf
// area, a plane rising 1 m per 100 m eastward: Z = 112 + 0.01 (E - 576500), so Z = 117.0 at E 577000.
// Run: node tests/fixtures/make-eom.mjs
import { writeFileSync } from 'node:fs';

const lines = [];
for (let e = 576500; e <= 577500; e += 10) for (let n = 129000; n <= 129666; n += 6) lines.push(`${e.toFixed(2)} ${n.toFixed(2)} ${(112 + 0.01 * (e - 576500)).toFixed(2)}`);
writeFileSync(new URL('./mini-eom.xyz', import.meta.url), lines.join('\r\n') + '\r\n');
console.log(`wrote mini-eom.xyz (${lines.length} points)`);
