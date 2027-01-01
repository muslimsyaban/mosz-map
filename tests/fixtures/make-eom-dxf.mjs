// Writes tests/fixtures/mini-eom-south.dxf: the invented ground of mini-eom.xyz, 10 km further south and 7 m lower, as 3D points and one 3D polyline.
import { readFileSync, writeFileSync } from 'node:fs';
const at = (f) => new URL(f, import.meta.url), P = readFileSync(at('mini-eom.xyz'), 'utf8').split(/\r?\n/).map((l) => l.trim().split(/[\s,]+/).map(Number)).filter((p) => p.length === 3 && p.every(Number.isFinite)).map(([e, n, z]) => [e, n - 10000, z - 7]);
const xyz = ([e, n, z]) => ` 10\r\n${e}\r\n 20\r\n${n}\r\n 30\r\n${z}\r\n`, ent = (t, rest) => `  0\r\n${t}\r\n  8\r\ntopo\r\n${rest}`;
const body = P.map((p) => ent('POINT', xyz(p))).join('') + ent('POLYLINE', ` 66\r\n1\r\n${xyz([0, 0, 0])} 70\r\n8\r\n`) + P.slice(0, 2).map((p) => ent('VERTEX', `${xyz(p)} 70\r\n32\r\n`)).join('') + ent('SEQEND', '');
writeFileSync(at('mini-eom-south.dxf'), `  0\r\nSECTION\r\n  2\r\nENTITIES\r\n${body}  0\r\nENDSEC\r\n  0\r\nEOF\r\n`);
