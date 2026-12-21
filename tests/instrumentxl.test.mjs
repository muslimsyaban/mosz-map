import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { readInstrumentBook, writeInstrumentBook } from '../web/js/instrumentxl.js';
const require = createRequire(import.meta.url);
globalThis.XLSX = require('../web/vendor/xlsx.full.min.js');

const UP = '/mnt/user-data/uploads/';
const f = (n) => UP + n;
const real = { gwl: f('161de985-North-Monitoring_GWL-Pit.xlsx'), drain: f('d0bafd9b-01._Monitoring_Debit_Drainhole_2026_North_2.xlsm'), crack: f('11e896a5-Crack_Meter_Utara_P6.xlsx') };
const read = (p) => readInstrumentBook(new Uint8Array(readFileSync(p)), 'Utara');

test('the owner\u2019s GWL file: holes with coordinates, daily depths, rain (local file only)', { skip: !existsSync(real.gwl) }, () => {
  const b = read(real.gwl);
  assert.equal(b.kind, 'gwl');
  const h = b.instruments.find((i) => i.id === 'NGP_25_07');
  assert.deepEqual([h.e, h.n, h.z, h.pit], [576861.36, 129615.03, 134.69, 'Utara']);
  const first = b.readings.find((r) => r.instrument_id === 'NGP_25_07' && r.date === '2025-05-28');
  assert.equal(first.vals.depth, 27);
  assert.equal(b.readings.length + b.skipped.blank + b.skipped.dup, 387, 'every row of Query1 accounted for');
  assert.equal(b.skipped.blank, 14);
  assert.equal(new Set(b.readings.map((r) => `${r.instrument_id}|${r.date}`)).size, b.readings.length, 'one reading per hole per day');
  assert.ok(b.instruments.length >= 10);
});

test('the owner\u2019s drainhole file: debit per hole, coordinates from each hole\u2019s sheet, rain per day (local file only)', { skip: !existsSync(real.drain) }, () => {
  const b = read(real.drain);
  assert.equal(b.kind, 'drainhole');
  const h = b.instruments.find((i) => i.id === 'NGD_26_10');
  assert.deepEqual([h.e, h.n, h.z], [576142.27, 129550.47, 8.96]);
  assert.equal(b.readings.find((r) => r.instrument_id === 'NGD_26_05' && r.date === '2026-09-04').vals.debit, 0.7);
  const rainLines = 42; // dated rows named "Curah Hujan (mm)": rain only, not a hole (2 more have no date: counted blank)
  assert.equal(b.readings.length + b.skipped.blank + b.skipped.dup + rainLines, 561, 'every row of RAW accounted for');
  assert.equal(b.skipped.blank, 9, '4 without debit, 5 without date');
  assert.ok(!b.instruments.some((i) => /curah/i.test(i.id)), 'the rain line is not an instrument');
  assert.deepEqual(b.rainfall.find((r) => r.date === '2026-05-21'), { pit: 'Utara', date: '2026-05-21', mm: 62, hours: 3 });
  assert.ok(b.rainfall.every((r) => r.pit === 'Utara'));
  assert.equal(new Set(b.rainfall.map((r) => r.date)).size, b.rainfall.length, 'one rain row per day');
});

test('the owner\u2019s crack meter file: one instrument per sheet, H and V per date (local file only)', { skip: !existsSync(real.crack) }, () => {
  const b = read(real.crack);
  assert.equal(b.kind, 'crack');
  assert.deepEqual(b.instruments.map((i) => i.id), ['CM_P6_01', 'CM_P6_02', 'CM_P6_03', 'CM_P6_04', 'CM_P6_05', 'CM_P6_06']);
  assert.equal(b.instruments[0].location, 'Pit Utara');
  const r = b.readings.filter((x) => x.instrument_id === 'CM_P6_01');
  assert.equal(r.length, 10); assert.deepEqual(r[1], { instrument_id: 'CM_P6_01', date: '2026-10-09', vals: { h: 13.9, v: 13.2 } });
});

for (const kind of ['gwl', 'drainhole', 'crack']) {
  test(`${kind}: what the app exports reads back the same (layout of the owner\u2019s file)`, () => {
    const inst = { gwl: { id: 'NGP_25_07', kind, pit: 'Utara', e: 576861.36, n: 129615.03, z: 134.69 }, drainhole: { id: 'NGD_26_10', kind, pit: 'Utara', e: 576142.27, n: 129550.47, z: 8.96 }, crack: { id: 'CM_P6_01', kind, pit: 'Utara', location: 'Pit Utara', e: 1, n: 2, z: 3 } }[kind];
    const vals = { gwl: [{ depth: 27 }, { depth: 24.88 }], drainhole: [{ debit: 7 }, { debit: 5 }], crack: [{ h: 6.3, v: 6 }, { h: 13.9, v: 13.2 }] }[kind];
    const readings = vals.map((v, i) => ({ instrument_id: inst.id, date: `2026-05-0${i + 1}`, vals: v }));
    const rainfall = kind === 'crack' ? [] : [{ pit: 'Utara', date: '2026-05-02', mm: 12, hours: 1.5 }];
    const bytes = writeInstrumentBook(kind, [inst], readings, rainfall);
    const wb = XLSX.read(bytes, { type: 'array' });
    const sheets = { gwl: ['Query1', 'RESUME', 'NGP_25_07'], drainhole: ['RAW', 'NGD_26_10'], crack: ['CM_P6_01'] }[kind];
    assert.deepEqual(wb.SheetNames, sheets);
    const back = readInstrumentBook(bytes, 'Utara');
    assert.equal(back.kind, kind);
    assert.deepEqual(back.readings, readings);
    assert.deepEqual(back.skipped, { blank: 0, dup: 0 });
    const bi = back.instruments[0];
    assert.deepEqual([bi.id, bi.e, bi.n, bi.z], [inst.id, inst.e, inst.n, inst.z]);
    if (kind !== 'crack') assert.deepEqual(back.rainfall.map((r) => [r.date, r.mm]), [['2026-05-02', 12]]);
  });
}

test('a workbook that is none of the three is refused', () => {
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 'b']]), 'Sheet1');
  assert.throws(() => readInstrumentBook(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), 'Utara'), /tidak dikenali/);
});
