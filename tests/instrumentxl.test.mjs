import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { readInstrumentBook, writeInstrumentBook, bookChanges, pitOfFile, longTable } from '../web/js/instrumentxl.js';
const require = createRequire(import.meta.url);
globalThis.XLSX = require('../web/vendor/xlsx.full.min.js'); globalThis.JSZip = require('../web/vendor/jszip.min.js');

const UP = '/mnt/user-data/uploads/';
const f = (n) => UP + n;
const real = { gwl: f('cec32204-North-Monitoring_GWL-Pit.xlsx'), drain: f('80766353-01._Monitoring_Debit_Drainhole_2026_North_2.xlsm'), crack: f('11e896a5-Crack_Meter_Utara_P6.xlsx') };
const read = (p) => readInstrumentBook(new Uint8Array(readFileSync(p)), 'Utara');

test('the owner\u2019s GWL file: every hole from its own sheet, which is weeks ahead of Query1 (local file only)', { skip: !existsSync(real.gwl) }, () => {
  const b = read(real.gwl);
  assert.equal(b.kind, 'gwl'); assert.equal(b.instruments.length, 11);
  const h = b.instruments.find((i) => i.id === 'NGP_25_07'), of = (id) => b.readings.filter((r) => r.instrument_id === id);
  assert.deepEqual([h.e, h.n, h.z, h.pit], [576861.36, 129615.03, 134.69, 'Utara']);
  assert.deepEqual([of('NGP_25_07')[0], of('NGP_25_07').at(-1)], [{ instrument_id: 'NGP_25_07', date: '2025-05-28', vals: { depth: 27 } }, { instrument_id: 'NGP_25_07', date: '2026-12-06', vals: { depth: 8.2 } }]);
  assert.equal(of('NGP_26_01').find((r) => r.date === '2026-08-29').vals.depth, 27, 'corrected on the sheet after Query1 was refreshed');
  assert.equal(b.readings.filter((r) => r.date > '2026-11-13').length, 48, 'not in Query1 at all');
  assert.equal(new Set(b.readings.map((r) => `${r.instrument_id}|${r.date}`)).size, b.readings.length, 'one reading per hole per day');
  assert.equal(b.rainfall.find((r) => r.date === '2026-11-28').mm, 27, 'two sheets still say 0 for that day');
});

test('the owner\u2019s drainhole file: debit per hole, coordinates from each hole\u2019s sheet, rain per day (local file only)', { skip: !existsSync(real.drain) }, () => {
  const b = read(real.drain), of = (id, date) => b.readings.find((r) => r.instrument_id === id && r.date === date)?.vals.debit;
  assert.equal(b.kind, 'drainhole'); assert.equal(b.instruments.length, 13);
  const h = b.instruments.find((i) => i.id === 'NGD_26_10');
  assert.deepEqual([h.e, h.n, h.z], [576142.27, 129550.47, 8.96]);
  assert.equal(of('NGD_26_05', '2026-09-04'), 0.7);
  assert.deepEqual([of('NGD_26_12', '2026-06-26'), of('NGD_26_13', '2026-06-26')], [1.2, 0.25], 'a row with the ID of another hole belongs to the sheet it stands on');
  assert.deepEqual(b.skipped.other, [{ id: 'NGD_26_07', date: '2026-09-01' }, { id: 'NGD_26_13', date: '2026-06-26' }]);
  assert.ok(!b.instruments.some((i) => /curah/i.test(i.id)), 'the rain sheet is not an instrument');
  assert.deepEqual(b.rainfall.find((r) => r.date === '2026-05-21'), { pit: 'Utara', date: '2026-05-21', mm: 62, hours: 3 });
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
  test(`${kind}: what the app exports reads back the same (layout of the owner\u2019s file)`, async () => {
    const inst = { gwl: { id: 'NGP_25_07', kind, pit: 'Utara', e: 576861.36, n: 129615.03, z: 134.69 }, drainhole: { id: 'NGD_26_10', kind, pit: 'Utara', e: 576142.27, n: 129550.47, z: 8.96 }, crack: { id: 'CM_P6_01', kind, pit: 'Utara', location: 'Pit Utara', e: 1, n: 2, z: 3 } }[kind];
    const vals = { gwl: [{ depth: 27 }, { depth: 24.88 }], drainhole: [{ debit: 7 }, { debit: 5 }], crack: [{ h: 6.3, v: 6 }, { h: 13.9, v: 13.2 }] }[kind];
    const readings = vals.map((v, i) => ({ instrument_id: inst.id, date: `2026-05-0${i + 1}`, vals: v }));
    const rainfall = kind === 'crack' ? [] : [{ pit: 'Utara', date: '2026-05-02', mm: 12, hours: 1.5 }];
    const bytes = await writeInstrumentBook(kind, [inst], readings, rainfall);
    const wb = XLSX.read(bytes, { type: 'array' });
    const sheets = { gwl: ['RESUME', 'NGP_25_07', 'Query1'], drainhole: ['RESUME', 'NGD_26_10', 'RAW'], crack: ['CM_P6_01'] }[kind];
    assert.deepEqual(wb.SheetNames, sheets);
    const back = readInstrumentBook(bytes, 'Utara');
    assert.equal(back.kind, kind);
    assert.deepEqual(back.readings, readings);
    assert.deepEqual(back.skipped, { undated: [], dup: [], other: [] });
    const bi = back.instruments[0];
    assert.deepEqual([bi.id, bi.e, bi.n, bi.z], [inst.id, inst.e, inst.n, inst.z]);
    if (kind !== 'crack') assert.deepEqual(back.rainfall.map((r) => [r.date, r.mm]), [['2026-05-02', 12]]);
  });
}

test('a workbook that is none of the three is refused', () => {
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 'b']]), 'Sheet1');
  assert.throws(() => readInstrumentBook(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), 'Utara'), /tidak dikenali/);
});

// ---------- invented workbooks in the owner's layouts ----------
const D = (s) => (Date.parse(s) - Date.UTC(1899, 11, 30)) / 86400000; // Excel serial
const book = (sheets) => { const wb = XLSX.utils.book_new(); for (const [n, aoa] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), n); return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })); };
const GH = ['Tanggal', 'Hole ID', 'Easting', 'Northing', 'Elevation', 'Water Depth Measurement (m)', 'Elevation of Water Level', 'Deviasi Yesterday', 'Curah Hujan (mm)'], up = (n) => Array(n).fill([]);
const gwlFile = () => book({
  Query1: [[...GH, 'Name'], [D('2026-12-01'), 'P_01', 100, 200, 50, 9, 41, null, 0, 'P_01'], [D('2026-12-02'), 'P_01', 100, 200, 50, 12, 38, null, 0, 'P_01'], [D('2026-12-01'), 'P_09', 300, 400, 60, 5, 55, null, null, 'P_09']],
  P_01: [...up(15), [null, ...GH], ...[['2026-12-01', 'P_01', 9, 0], ['2026-12-02', 'P_01', 8, 0], ['2026-12-03', 'P_02', 7, 14], ['2026-12-04', 'P_01', null, 0], ['2026-12-05', 'P_01', 6, 0], ['2026-12-05', 'P_01', 5.5, 0]].map(([d, id, v, mm]) => [null, D(d), id, 100, 200, 50, v, null, null, mm]), [null, null, 'P_01', 100, 200, 50, 4]],
  P_02: [...up(15), [null, ...GH], [null, D('2026-12-03'), 'P_02', 110, 210, 51, 3, null, null, 0]],
});
test('GWL: a hole is read from its own sheet, Query1 only for a hole without one', () => {
  const b = readInstrumentBook(gwlFile(), 'Selatan'), of = (id) => b.readings.filter((r) => r.instrument_id === id).map((r) => [r.date.slice(8), r.vals.depth]);
  assert.deepEqual(b.instruments.map((i) => [i.id, i.e, i.n, i.z, i.pit]), [['P_01', 100, 200, 50, 'Selatan'], ['P_02', 110, 210, 51, 'Selatan'], ['P_09', 300, 400, 60, 'Selatan']]);
  assert.deepEqual(of('P_01'), [['01', 9], ['02', 8], ['03', 7], ['05', 5.5]]); assert.deepEqual(of('P_02'), [['03', 3]]); assert.deepEqual(of('P_09'), [['01', 5]]);
  assert.deepEqual(b.skipped, { undated: [{ id: 'P_01' }], dup: [{ id: 'P_01', date: '2026-12-05' }], other: [{ id: 'P_01', date: '2026-12-03' }] });
  assert.deepEqual(b.rainfall.map((r) => [r.date.slice(8), r.mm]), [['01', 0], ['02', 0], ['03', 14], ['04', 0], ['05', 0]]);
});

const DH = ['No', 'Tanggal', 'ID Hole', 'Debit Air (liter/detik)', 'Jam Hujan (hours)', 'Curah Hujan (mm)'];
test('drainhole: the ID in the corner of the sheet, not the name of the sheet; the entry form is not a hole', () => {
  const hole = (id, xyz, rows) => [['ID ', id], ['x', xyz[0]], ['y', xyz[1]], ['z', xyz[2]], DH, ...rows.map(([d, q, h, mm], i) => [i + 1, D(d), id, q, h, mm])];
  const b = readInstrumentBook(book({ INPUT: [[null, 'INPUT DEBIT AIR'], [], [null, ...DH.slice(1)], [null, null, 'D_01']], RAW: [[...DH.slice(1), 'Name']], D_JO_1: hole('D_01', [10, 20, 3], [['2026-12-01', 1.5, 2, 30]]), 'CURAH HUJAN': hole('Curah Hujan (mm)', [10, 20, 3], [['2026-12-02', 0, 1, 7]]) }), 'Utara');
  assert.deepEqual(b.instruments, [{ id: 'D_01', kind: 'drainhole', pit: 'Utara', e: 10, n: 20, z: 3 }]); assert.deepEqual(b.readings, [{ instrument_id: 'D_01', date: '2026-12-01', vals: { debit: 1.5 } }]);
  assert.deepEqual(b.rainfall, [{ pit: 'Utara', date: '2026-12-01', mm: 30, hours: 2 }, { pit: 'Utara', date: '2026-12-02', mm: 7, hours: 1 }]);
});

test('the pit is guessed from the name of the file, then from the IDs', () => {
  const ids = (...l) => ({ instruments: l.map((id) => ({ id })) });
  assert.equal(pitOfFile('cec32204-North-Monitoring_GWL-Pit.xlsx', ids('X_1')), 'Utara'); assert.equal(pitOfFile('Crack Meter Selatan.xlsx', ids('NGD_1')), 'Selatan'); assert.equal(pitOfFile('Monitoring south pit.xlsm', ids()), 'Selatan');
  assert.equal(pitOfFile('Monitoring 2026.xlsx', ids('SGP_26_01', 'SGP_26_02', 'NGP_1')), 'Selatan'); assert.equal(pitOfFile('Monitoring 2026.xlsx', ids('NGP_26_01')), 'Utara'); assert.equal(pitOfFile('Monitoring 2026.xlsx', ids('CM_01')), '');
});

test('a second time only what is new or different goes in, and what the app already knows about the place stays', () => {
  const inst = (id, e, n, z = 1) => ({ id, kind: 'drainhole', pit: 'Utara', e, n, z }), r = (id, date, debit) => ({ instrument_id: id, date, vals: { debit } });
  const b = { kind: 'drainhole', instruments: [inst('A', 10, 20), inst('B', 10, 20), inst('C', 30, 40), inst('D', 50, 60), inst('E', 70, 80)], readings: [r('A', '2026-12-01', 1), r('A', '2026-12-02', 2), r('C', '2026-12-01', 3), r('E', '2026-12-01', 9)], rainfall: [{ pit: 'Utara', date: '2026-12-01', mm: 0, hours: 0 }, { pit: 'Utara', date: '2026-12-02', mm: 5, hours: 1 }, { pit: 'Utara', date: '2026-12-03', mm: 6, hours: null }], skipped: {} };
  const now = { instruments: [{ ...inst('A', 11, 21), limits: { x: 1 } }, inst('D', null, null, null), { ...inst('E', 70, 80), kind: 'gwl' }], readings: [r('A', '2026-12-01', 1.0000001), r('A', '2026-12-02', 2.02), r('A', '2026-12-09', 4)], rainfall: [{ pit: 'Utara', date: '2026-12-02', mm: 0, hours: 0 }, { pit: 'Utara', date: '2026-12-03', mm: 9, hours: 2 }] };
  const c = bookChanges(b, now);
  assert.deepEqual(c.fresh.map((i) => [i.id, i.e]), [['B', 10], ['C', 30]]); assert.deepEqual(c.placed.map((i) => [i.id, i.e, i.n, i.z]), [['D', 50, 60, 1]], 'a place that was still empty is filled in');
  assert.deepEqual(c.moved, ['A'], 'said, not overwritten'); assert.deepEqual(c.twins, [['A', 'B']]); assert.deepEqual(c.wrong, ['E'], 'the same ID is another kind of instrument in the app');
  assert.deepEqual(c.add, [r('C', '2026-12-01', 3)]); assert.deepEqual(c.change, [{ ...r('A', '2026-12-02', 2), was: { debit: 2.02 } }]); assert.equal(c.same, 1);
  assert.deepEqual(c.rain, [{ pit: 'Utara', date: '2026-12-01', mm: 0, hours: 0 }, { pit: 'Utara', date: '2026-12-02', mm: 5, hours: 1 }], 'rain that somebody wrote down in the field stays');
  assert.deepEqual(bookChanges(b, { instruments: b.instruments, readings: b.readings, rainfall: b.rainfall }).add, []);
});

// ---------- the file itself ----------
const parts = async (bytes) => { const z = await JSZip.loadAsync(bytes); return async (n) => (await z.file(n)?.async('string')) ?? null; };
test('GWL export: his RESUME form, formulas beside the numbers, a table and a chart per hole', async () => {
  const i = { id: 'NGP_25_07', kind: 'gwl', pit: 'Utara', e: 576861.36, n: 129615.03, z: 134.69 }, days = ['2026-05-01', '2026-05-02', '2026-05-09'], readings = [27, 24.5, 26].map((depth, k) => ({ instrument_id: i.id, date: days[k], vals: { depth } }));
  const bytes = await writeInstrumentBook('gwl', [i], readings, []), wb = XLSX.read(bytes, { cellFormula: true }), R = wb.Sheets.RESUME, H = wb.Sheets.NGP_25_07, part = await parts(bytes);
  assert.deepEqual(['B2', 'E6', 'F6', 'I6', 'J6', 'K6'].map((a) => R[a].v), ['RESUME PENGUKURAN HARIAN PIEZOMETER', 'NGP_25_07', 576861.36, 27, 26, -1]); assert.equal(R.K6.f, 'J6-I6'); assert.equal(R.C6.f, 'MIN(NGP_25_07[Tanggal])');
  assert.deepEqual([H.B16.v, H.G16.v, H.G19.v, H.H19.v, H.I19.v, H.I19.f], ['Tanggal', 'Water Depth Measurement (m)', 26, 134.69 - 26, -1.5, 'H19-H18']);
  assert.match(await part('xl/tables/table1.xml'), /name="NGP_25_07" displayName="NGP_25_07" ref="B16:J19"/);
  const chart = await part('xl/charts/chart2.xml'); for (const x of ["'NGP_25_07'!$H$17:$H$19", "'NGP_25_07'!$B$17:$B$19", "'NGP_25_07'!$F$17:$F$19", 'Grafik Data Piezometer NGP_25_07']) assert.ok(chart.includes(x), x);
});
test('export: IDs that no sheet or table may carry, a hole without readings, a gap of days', async () => {
  const at = { pit: 'Utara', e: 1, n: 2, z: null }, list = [{ id: 'AB12', kind: 'gwl', ...at }, { id: "P 1/A & 'b'", kind: 'gwl', ...at }, { id: 'P 1:A & _b_', kind: 'gwl', ...at }];
  const bytes = await writeInstrumentBook('gwl', list, [{ instrument_id: "P 1/A & 'b'", date: '2026-12-01', vals: { depth: 3 } }, { instrument_id: "P 1/A & 'b'", date: '2026-12-05', vals: { depth: 4 } }], []), wb = XLSX.read(bytes), part = await parts(bytes);
  assert.equal(new Set(wb.SheetNames.map((n) => n.toUpperCase())).size, 5); assert.ok(wb.SheetNames.every((n) => n.length <= 31 && !/[[\]:*?/\\']/.test(n)), wb.SheetNames);
  const names = []; for (let k = 1; k <= 4; k++) names.push((await part(`xl/tables/table${k}.xml`)).match(/displayName="([^"]*)"/)[1]); assert.equal(new Set(names).size, 4); assert.ok(names.every((n) => /^[A-Za-z_][\w.]*$/.test(n) && !/^[A-Z]{1,3}\d+$/i.test(n)), names);
  assert.deepEqual(readInstrumentBook(bytes, 'Utara').readings.map((r) => [r.instrument_id, r.vals.depth]), [["P 1/A & 'b'", 3], ["P 1/A & 'b'", 4]]);
  const c = XLSX.read(await writeInstrumentBook('crack', [{ id: 'CM_1', kind: 'crack', ...at, limits: { rate: [1, 2, 5], total: [10, 20, 30] } }], [['2026-12-01', 3, 4], ['2026-12-05', 9, 12]].map(([date, h, v]) => ({ instrument_id: 'CM_1', date, vals: { h, v } }))), { cellFormula: true }).Sheets.CM_1;
  assert.deepEqual([c.G9.v, c.G9.f, c.H9.v, c.I9.v], [2.5, 'SQRT(E9^2+F9^2)/(B9-B8)', 15, 'Siaga'], 'the movement is spread over the four days');
});
test('CSV is the long table: every hole under each other', () => {
  const t = longTable('drainhole', [{ id: 'D_2', kind: 'drainhole', pit: 'Utara' }, { id: 'D_1', kind: 'drainhole', pit: 'Utara' }], [{ instrument_id: 'D_2', date: '2026-12-01', vals: { debit: 1 } }, { instrument_id: 'D_1', date: '2026-12-02', vals: { debit: 2 } }], [{ pit: 'Utara', date: '2026-12-02', mm: 5, hours: 1 }]);
  assert.deepEqual(t, [['Tanggal', 'ID Hole', 'Debit Air (liter/detik)', 'Jam Hujan (hours)', 'Curah Hujan (mm)', 'Name'], ['2026-12-02', 'D_1', 2, 1, 5, 'D_1'], ['2026-12-01', 'D_2', 1, null, null, 'D_2']]);
});
