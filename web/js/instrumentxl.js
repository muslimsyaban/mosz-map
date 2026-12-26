// The owner's three instrument workbooks: read them (with their history, as often as he likes) and write the same layouts (export).
// Uses the globals XLSX and JSZip (vendored), so it runs in the browser and in Node. Pure, tested in node.
import { gwlRows, crackRows, drainRows, crackLevel, LEVELS, hasLimits } from './instruments.js';
import { writeXlsx } from './xlsxwrite.js';

const X = () => globalThis.XLSX;
const pad = (n) => String(n).padStart(2, '0');
const num = (v) => (typeof v === 'number' ? v : v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null);
function day(v) { // Excel serial, Date or text -> YYYY-MM-DD
  if (typeof v === 'number') { const d = X().SSF.parse_date_code(v); return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : null; }
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  const m = typeof v === 'string' && v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
const serial = (d) => { const [y, m, dd] = d.split('-').map(Number); return (Date.UTC(y, m - 1, dd) - Date.UTC(1899, 11, 30)) / 86400000; };
const rowsOf = (ws) => X().utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
const cell = (ws, a) => ws?.[a]?.v ?? null;
const head = (h) => String(h ?? '').replace(/^Content\./, '').trim();
const colOf = (header, test) => header.findIndex((h) => test(head(h)));

// The rain of a day is written on the sheet of every hole; some still say 0 when another already has it: the larger one counts
function rainByDay(list, pit) {
  const out = new Map(), most = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
  for (const { date, mm, hours } of list) {
    if (!date || (mm == null && hours == null)) continue;
    const r = out.get(date) || { pit, date, mm: null, hours: null };
    r.mm = most(r.mm, mm); r.hours = most(r.hours, hours); out.set(date, r);
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// GWL and drainhole: the sheet of each hole is what the owner keeps up to date. Query1 and RAW are copies that wait for "Refresh All"
// (three weeks behind in his file of 26 Dec 2026), so they only speak for a hole without a sheet of its own.
const HOLES = { gwl: { long: 'Query1', id: /^Hole ID$/, val: /^Water Depth/, key: 'depth' }, drainhole: { long: 'RAW', id: /^ID Hole$/, val: /^Debit/, key: 'debit' } };
const RAIN = /curah\s*hujan/i;
function table(ws, k) { // the header row, wherever it stands, and the rows below it
  const all = rowsOf(ws), at = all.findIndex((r) => [/^Tanggal$/, k.id, k.val].every((t) => colOf(r, (h) => t.test(h)) >= 0)); if (at < 0) return null;
  const c = Object.fromEntries(Object.entries({ date: /^Tanggal$/, id: k.id, val: k.val, e: /^Easting$/, n: /^Northing$/, z: /^Elevation$/, hours: /^Jam Hujan/, mm: /^Curah Hujan/ }).map(([x, t]) => [x, colOf(all[at], (h) => t.test(h))]));
  const get = (r, x) => (c[x] < 0 ? null : r[c[x]]);
  return all.slice(at + 1).map((r) => ({ date: day(get(r, 'date')), id: String(get(r, 'id') ?? '').trim(), ...Object.fromEntries(['val', 'e', 'n', 'z', 'hours', 'mm'].map((x) => [x, num(get(r, x))])) }));
}
function readHoles(wb, kind, pit) {
  const k = HOLES[kind], instruments = new Map(), readings = [], rain = [], skipped = { undated: [], other: [] };
  const take = (id, rows, xyz) => {
    for (const r of rows) { if (r.date) rain.push(r); else if (r.val != null) skipped.undated.push({ id }); }
    if (RAIN.test(id)) return; // the line or sheet that only holds the rain
    const at = rows.find((r) => r.e != null && r.n != null); instruments.set(id, { id, kind, pit, ...(xyz || { e: at?.e ?? null, n: at?.n ?? null, z: at?.z ?? null }) });
    for (const r of rows) { if (r.id && r.id !== id && r.date && r.val != null) skipped.other.push({ id, date: r.date }); if (r.date && r.val != null) readings.push({ instrument_id: id, date: r.date, vals: { [k.key]: r.val } }); }
  };
  for (const name of wb.SheetNames) {
    if (name === k.long) continue;
    const ws = wb.Sheets[name], rows = table(ws, k); if (!rows?.some((r) => r.date)) continue; // the entry form has a table, but no dates
    const drain = kind === 'drainhole', seen = {}; for (const r of rows) if (r.id) seen[r.id] = (seen[r.id] || 0) + 1;
    const id = (drain && String(cell(ws, 'B1') ?? '').trim()) || Object.entries(seen).sort((a, b) => b[1] - a[1])[0]?.[0] || name; // a drainhole's ID and x, y, z stand in the corner of its sheet
    take(id, rows, drain ? { e: num(cell(ws, 'B2')), n: num(cell(ws, 'B3')), z: num(cell(ws, 'B4')) } : null);
  }
  const rest = new Map(); for (const r of (wb.Sheets[k.long] && table(wb.Sheets[k.long], k)) || []) if (r.id && !instruments.has(r.id) && !RAIN.test(r.id)) rest.set(r.id, [...(rest.get(r.id) || []), r]);
  for (const [id, rows] of rest) take(id, rows);
  return { kind, instruments: [...instruments.values()], readings, rainfall: rainByDay(rain, pit), skipped };
}

function readCrack(wb, names, pit) {
  const instruments = [], readings = [], undated = [];
  const after = (v) => String(v ?? '').replace(/^\s*:\s*/, '').trim();
  for (const name of names) {
    const ws = wb.Sheets[name], id = after(cell(ws, 'E2'));
    if (!id) continue;
    instruments.push({ id, kind: 'crack', pit, location: after(cell(ws, 'E3')) || null, e: num(cell(ws, 'C2')), n: num(cell(ws, 'C3')), z: num(cell(ws, 'C4')) });
    for (const r of rowsOf(ws).slice(7)) { // table from row 8: No, Tanggal, Horizontal, Vertikal, ...
      const date = day(r[1]), h = num(r[2]), v = num(r[3]);
      if (h == null && v == null) continue;
      if (date) readings.push({ instrument_id: id, date, vals: { h: h ?? 0, v: v ?? 0 } }); else undated.push({ id });
    }
  }
  return { kind: 'crack', instruments, readings, rainfall: [], skipped: { undated, other: [] } };
}

// one reading per instrument per day, as the server keeps it: a date typed twice keeps the later row
function oneADay(book) {
  const m = new Map(), dup = [];
  for (const r of book.readings) { const k = `${r.instrument_id}|${r.date}`; if (m.has(k)) dup.push({ id: r.instrument_id, date: r.date }); m.set(k, r); }
  return { ...book, readings: [...m.values()], skipped: { ...book.skipped, dup } };
}

// -> { kind: 'gwl'|'drainhole'|'crack', instruments, readings: [{instrument_id, date, vals}], rainfall: [{pit, date, mm, hours}],
//      skipped, each [{ id, date }]: { undated: numbers without a date, dup: second rows of a day, other: rows with the ID of another hole, read as this sheet's } }
export function readInstrumentBook(bytes, pit) {
  const wb = X().read(bytes, { type: 'array' });
  for (const kind of ['gwl', 'drainhole']) if (wb.SheetNames.some((n) => table(wb.Sheets[n], HOLES[kind]))) return oneADay(readHoles(wb, kind, pit));
  const crack = wb.SheetNames.filter((n) => /ID Crack Meter/i.test(String(cell(wb.Sheets[n], 'D2') ?? '')));
  if (crack.length) return oneADay(readCrack(wb, crack, pit));
  throw new Error('Format file tidak dikenali. Pakai file GWL, debit drainhole, atau crack meter dengan satu lembar per ID.');
}

// "North-Monitoring_GWL-Pit.xlsx" -> Utara; without a name that says it, the first letter of most IDs: NGP, SGD
export function pitOfFile(name, { instruments }) {
  if (/north|utara/i.test(name)) return 'Utara'; if (/south|selatan/i.test(name)) return 'Selatan';
  const n = (x) => instruments.filter((i) => i.id[0] === x && !/^[NS]_/.test(i.id)).length; return n('N') > n('S') ? 'Utara' : n('S') > n('N') ? 'Selatan' : '';
}

// what a workbook brings that the app does not have yet, so the same file can come again tomorrow. Readings follow the workbook;
// places follow the app once they are known there, and rain somebody wrote down stays
export function bookChanges(book, now) {
  const old = new Map(now.instruments.map((i) => [i.id, i])), had = new Map(now.readings.map((r) => [`${r.instrument_id}|${r.date}`, r.vals])), wet = new Map(now.rainfall.map((r) => [`${r.pit}|${r.date}`, r]));
  const near = (a, b) => a == null || b == null || Math.abs(a - b) < 0.05, equal = (a, b) => a != null && Math.abs(a - b) < 1e-6, out = { fresh: [], placed: [], moved: [], wrong: [], twins: [], add: [], change: [], same: 0, rain: [] }, spots = new Map();
  for (const i of book.instruments) {
    if (i.e != null && i.n != null) spots.set(`${i.e}|${i.n}`, [...(spots.get(`${i.e}|${i.n}`) || []), i.id]);
    const o = old.get(i.id); if (!o) { out.fresh.push(i); continue; }
    if (o.kind !== book.kind) { out.wrong.push(i.id); continue; }
    if (o.e == null && i.e != null) out.placed.push({ ...o, e: i.e, n: i.n, z: o.z ?? i.z }); else if (!near(o.e, i.e) || !near(o.n, i.n)) out.moved.push(i.id);
  }
  out.twins = [...spots.values()].filter((l) => l.length > 1);
  for (const r of book.readings) {
    if (out.wrong.includes(r.instrument_id)) continue;
    const was = had.get(`${r.instrument_id}|${r.date}`); if (!was) out.add.push(r); else if (Object.keys(r.vals).every((k) => equal(was[k], r.vals[k]))) out.same++; else out.change.push({ ...r, was });
  }
  out.rain = book.rainfall.filter((r) => { const o = wet.get(`${r.pit}|${r.date}`); return !o || (!o.mm && !o.hours && (r.mm || r.hours)); });
  return out;
}

// ---------- export, in the owner's layouts: RESUME, a sheet per instrument with its table and chart, and the long table ----------
const uniq = (used, name) => { let n = name; for (let k = 2; used.has(n.toUpperCase()); k++) n = `${name.slice(0, 27)}_${k}`; used.add(n.toUpperCase()); return n; };
const sheetName = (id) => id.replace(/[[\]:*?/\\']/g, '_').slice(0, 31), tableName = (id) => { const n = id.replace(/[^A-Za-z0-9_.]/g, '_'); return /^[A-Za-z_]/.test(n) && !/^([A-Z]{1,3}\d+|R\d*C\d*|[RC])$/i.test(n) ? n : `T_${n}`; }; // his tables are named after the ID; one that reads as a cell cannot be
const of = (readings, id) => readings.filter((r) => r.instrument_id === id), byId = (a, b) => a.id.localeCompare(b.id, 'id', { numeric: true }), blanks = (n) => Array(n).fill([]);
const GREY = { border: 'thin', line: 'BFBFBF', h: 'center' }, HEAD = { ...GREY, bold: true, color: 'FFFFFF', fill: '4472C4', wrap: true }, NUM = { ...GREY, fmt: '0.00' }, FORM = { border: 'thin', bold: true, h: 'center', wrap: true }, LINE = { border: 'thin', h: 'center' };
const DATE = { gwl: '[$-409]d\\-mmm\\-yyyy;@', drainhole: '[$-409]dd/mmm/yy;@', crack: '[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy' }, FALL = '[Color10]\\↓\\ * #,##0.00;[Color3]\\↑\\ * #,##0.00;[Color16]\\•\\ * #,##0.00'; // the water went down: green; it rose: red
const dated = (kind, d, s = GREY) => ({ v: serial(d), s: { ...s, fmt: DATE[kind] } }), cell2 = (v, s = GREY) => ({ v, s });
const LONG = { gwl: ['Tanggal', 'Hole ID', 'Easting', 'Northing', 'Elevation', 'Water Depth Measurement (m)', 'Elevation of Water Level', 'Deviasi Yesterday', 'Curah Hujan (mm)', 'Name'], drainhole: ['Tanggal', 'ID Hole', 'Debit Air (liter/detik)', 'Jam Hujan (hours)', 'Curah Hujan (mm)', 'Name'],
  crack: ['ID Crack Meter', 'No', 'Tanggal', 'Horizontal', 'Vertikal', 'Δ H', 'Δ V', 'Cum. Disp (cm/day)', 'Total Displacement (cm)', 'Status'] };
const status = (r, i) => (hasLimits(i.limits) ? LEVELS[crackLevel(r, i.limits)].label : 'Batas belum diisi');
const rowsOfKind = (kind, i, readings, rainfall) => { const rs = of(readings, i.id); return kind === 'gwl' ? gwlRows(i, rs, rainfall) : kind === 'crack' ? crackRows(rs) : drainRows(i, rs, rainfall); };
// the long table alone, for CSV: his Query1 and RAW, and for the crack meters all forms under each other
export function longTable(kind, instruments, readings, rainfall = []) {
  return [LONG[kind], ...[...instruments].sort(byId).flatMap((i) => rowsOfKind(kind, i, readings, rainfall).map((r, k) => (kind === 'gwl' ? [r.date, i.id, i.e, i.n, i.z, r.depth, r.elev, r.dev, r.rain, i.id] : kind === 'drainhole' ? [r.date, i.id, r.debit, r.hours, r.rain, i.id] : [i.id, k + 1, r.date, r.h, r.v, r.dh, r.dv, r.rate, r.total, status(r, i)])))];
}

function chartOf(kind, i, rs, name, from, to) { // the chart on the sheet of a hole; RESUME shows all of them again
  const x = rs.map((r) => serial(r.date)), n = rs.length, col = (c, first) => `${c}${first}:${c}${first + n - 1}`;
  if (n < 2) return [];
  if (kind === 'gwl') {
    const one = (c, label, v, more) => ({ sheet: name, name: `${c}16`, cats: col('B', 17), vals: col(c, 17), label, x, v, ...more });
    return [{ from, to, title: `Grafik Data Piezometer ${i.id}`, y: i.z == null ? 'Water depth (m)' : 'Elevation (m)', series: i.z == null ? [one('G', LONG.gwl[5], rs.map((r) => r.depth), { color: '00B0F0', marks: true, labels: 'b' })]
      : [one('H', LONG.gwl[6], rs.map((r) => r.elev), { color: '00B0F0', marks: true, labels: 'b' }), one('F', LONG.gwl[4], rs.map(() => i.z), { color: 'ED7D31' })] }];
  }
  const one = (c, label, v, more) => ({ sheet: name, name: `${c}5`, cats: col('B', 6), vals: col(c, 6), label, x, v, ...more }), rain = rs.some((r) => r.rain != null);
  return [{ from, to, title: `Debit Air Drainhole ${i.id}`, y: 'Debit Air (l/s)', y2: 'Curah Hujan (mm)', series: [one('D', LONG.drainhole[2], rs.map((r) => r.debit), { color: '00B0F0', marks: true, labels: 't' }), ...(rain ? [one('F', LONG.drainhole[4], rs.map((r) => r.rain), { color: 'ED7D31', second: true })] : [])] }];
}
function resume(kind, per) { // his form: first and last measurement of every hole, and what changed between them
  const gwl = kind === 'gwl', head = { ...FORM, fill: gwl ? 'E2EFDA' : 'DDEBF7' }, h = (v) => cell2(v, head), H = (l) => [null, ...l.map((v) => h(v))], last = 5 + per.length, val = gwl ? LONG.gwl[5] : LONG.drainhole[2], key = gwl ? 'depth' : 'debit';
  const rows = [[], H([gwl ? 'RESUME PENGUKURAN HARIAN PIEZOMETER' : 'RESUME DEBIT AIR DRAINHOLE', ...Array(9).fill('')]), H(['No', 'Awal Pengukuran', 'Update Pengukuran', gwl ? 'Hole ID' : 'ID Hole', 'Koordinat', '', '', val, '', '']), H(['', '', '', '', 'Easting', 'Northing', 'Elevation', 'Awal Pengukuran', 'Update Pengukuran', gwl ? 'Deviasi' : 'Perubahan']), H(Array(10).fill(''))];
  per.forEach(({ i, rs, table: t }, k) => {
    const r = 6 + k, a = rs[0], b = rs[rs.length - 1], n = (v, f, fmt = '0.00') => ({ v, f, s: { ...LINE, fmt } }), at = (c) => `INDEX(${t}[${val}],MATCH(${c}${r},${t}[Tanggal],0))`;
    rows.push([null, cell2(k + 1, LINE), a ? { ...dated('gwl', a.date, LINE), f: `MIN(${t}[Tanggal])` } : cell2('', LINE), a ? { ...dated('gwl', b.date, LINE), f: `MAX(${t}[Tanggal])` } : cell2('', LINE), cell2(i.id, { ...LINE, h: 'left' }), n(i.e), n(i.n), n(i.z),
      a ? n(a[key], at('C')) : cell2('', LINE), a ? n(b[key], at('D')) : cell2('', LINE), a ? { v: b[key] - a[key], f: `J${r}-I${r}`, s: { ...LINE, bold: true, fmt: gwl ? FALL : '+0.00;-0.00;0.00' } } : cell2('', LINE)]);
  });
  const drawn = per.filter((p) => p.rs.length > 1), high = Math.ceil(drawn.length / 2), charts = drawn.flatMap((p, k) => { const c = k % 2 ? 6 : 1, r = last + 1 + Math.floor(k / 2) * 17; return chartOf(kind, p.i, p.rs, p.name, [c, r], [c + 5, r + 16]).map((x) => ({ ...x, few: true })); });
  const breaks = []; for (let n = Math.max(0, Math.floor((36 - last) / 17)); n < high; n += 2) breaks.push(last + n * 17); // on A4 no chart is cut in two: 37 rows fit
  return { name: 'RESUME', widths: { A: 3, B: 5, C: 17, D: 18, E: 15, F: 12, G: 12, H: 11, I: 17, J: 18, K: 13 }, rows, merges: ['B2:K2', 'B3:B5', 'C3:C5', 'D3:D5', 'E3:E5', 'F3:H3', 'I3:K3', ...['F', 'G', 'H', 'I', 'J', 'K'].map((c) => `${c}4:${c}5`)], charts, freeze: 'A6', breaks };
}

export function writeInstrumentBook(kind, instruments, readings, rainfall = []) {
  const used = new Set(['RESUME', LONG[kind] && HOLES[kind]?.long.toUpperCase()]), names = new Set(), per = [...instruments].sort(byId).map((i) => ({ i, rs: rowsOfKind(kind, i, readings, rainfall), name: uniq(used, sheetName(i.id)), table: uniq(names, tableName(i.id)) }));
  const box = (first, n, a, b) => `${a}${first}:${b}${first + Math.max(1, n)}`, num2 = (v, f) => ({ v, f, s: NUM });
  if (kind === 'crack') {
    const F = { ...FORM, fill: 'DDEBF7' }, dots = { border: { bottom: 'dotted' } }, B = { ...LINE, fmt: '0.00' };
    return writeXlsx(per.map(({ i, rs, name, table: t }) => ({
      name, widths: { A: 6, B: 28, C: 15, D: 16, E: 15, F: 15, G: 20, H: 24, I: 18 }, merges: ['A1:I1', 'C6:D6', 'E6:F6', 'G6:H6'], heights: { 1: 24 },
      rows: [[cell2('FORM PENGUKURAN CRACK METER', { bold: true, size: 16, h: 'center' })], ['x', cell2(':', dots), cell2(i.e, { ...dots, fmt: '0.00', h: 'left' }), 'ID Crack Meter', cell2(`: ${i.id}`, dots), cell2('', dots)], ['y', cell2(':', dots), cell2(i.n, { ...dots, fmt: '0.00', h: 'left' }), 'Lokasi', cell2(`: ${i.location || (i.pit ? `Pit ${i.pit}` : '')}`, dots), cell2('', dots)], ['z', cell2(':', dots), cell2(i.z, { ...dots, fmt: '0.00', h: 'left' })], [],
        ['', '', 'Field Measurement (cm)', '', 'Total Pergerakan Harian (cm)', '', 'Total Displacement', '', ''].map((v) => cell2(v, F)), LONG.crack.slice(1).map((v) => cell2(v, F)),
        ...rs.map((r, k) => { const n = 8 + k, m = n - 1, f = (v, x) => ({ v, f: x, s: B }); return [cell2(k + 1, LINE), dated('crack', r.date, LINE), cell2(r.h, B), cell2(r.v, B), f(r.dh, k ? `C${n}-C${m}` : `C${n}`), f(r.dv, k ? `D${n}-D${m}` : `D${n}`), f(r.rate, k ? `SQRT(E${n}^2+F${n}^2)/(B${n}-B${m})` : `SQRT(E${n}^2+F${n}^2)`), f(r.total, `SQRT(C${n}^2+D${n}^2)`), cell2(status(r, i), LINE)]; })],
      tables: [{ name: t, ref: box(7, rs.length, 'A', 'I'), columns: LONG.crack.slice(1) }], freeze: 'A8',
    })));
  }
  const gwl = kind === 'gwl', long = longTable(kind, instruments, readings, rainfall), COLS = LONG[kind].slice(0, -1);
  const hole = ({ i, rs, name, table: t }) => (gwl ? {
    name, widths: { A: 4, B: 13, C: 13, D: 13, E: 13.7, F: 11.6, G: 17, H: 16, I: 17, J: 14 }, heights: { 16: 32 }, freeze: 'A17', charts: chartOf(kind, i, rs, name, [1, 0], [10, 14]),
    rows: [...blanks(15), [null, ...COLS.map((v) => cell2(v, HEAD))], ...rs.map((r, k) => { const n = 17 + k, z = i.z != null; return [null, dated(kind, r.date), cell2(i.id), num2(i.e), num2(i.n), num2(i.z), num2(r.depth), num2(r.elev, z ? `${t}[[#This Row],[Elevation]]-${t}[[#This Row],[${COLS[5]}]]` : undefined), num2(r.dev, k ? (z ? `H${n}-H${n - 1}` : `G${n - 1}-G${n}`) : undefined), num2(r.rain)]; })],
    tables: [{ name: t, ref: box(16, rs.length, 'B', 'J'), columns: COLS.map((c, k) => (k === 6 && i.z != null ? { name: c, calc: `${t}[[#This Row],[Elevation]]-${t}[[#This Row],[${COLS[5]}]]` } : c)) }],
  } : {
    name, widths: { A: 6, B: 12, C: 13, D: 12, E: 11, F: 11 }, heights: { 5: 46 }, freeze: 'A6', charts: chartOf(kind, i, rs, name, [7, 1], [19, 24]),
    rows: [['ID ', i.id], ...[['x', i.e], ['y', i.n], ['z', i.z]].map(([l, v]) => [l, cell2(v, { fmt: '0.000', h: 'left' })]), ['No', ...COLS].map((v) => cell2(v, HEAD)), ...rs.map((r, k) => [{ v: k + 1, f: 'ROW()-ROW($A$5)', s: GREY }, dated(kind, r.date), cell2(i.id), num2(r.debit), num2(r.hours), num2(r.rain)])],
    tables: [{ name: t, ref: box(5, rs.length, 'A', 'F'), columns: ['No', ...COLS] }],
  });
  const all = { name: HOLES[kind].long, widths: gwl ? { A: 13, B: 13, C: 12, D: 12, E: 11, F: 17, G: 15, H: 12, I: 13, J: 13 } : { A: 13, B: 13, C: 13, D: 12, E: 13, F: 13 }, heights: { 1: 32 }, freeze: 'A2',
    rows: [long[0].map((v) => cell2(v, { ...HEAD, fill: '70AD47' })), ...long.slice(1).map((r) => r.map((v, c) => (c === 0 ? dated(kind, v) : typeof v === 'number' ? num2(v) : cell2(v ?? ''))))], tables: [{ name: uniq(names, HOLES[kind].long), ref: box(1, long.length - 1, 'A', gwl ? 'J' : 'F'), columns: long[0], style: 'TableStyleMedium7' }] };
  return writeXlsx([resume(kind, per), ...per.map(hole), all]);
}
