// The owner's three instrument workbooks: read them (first import, with history) and write the same layouts (export).
// Uses the global XLSX (vendored SheetJS), so it runs in the browser and in Node. Pure, tested in node.
import { gwlRows, crackRows, drainRows, crackLevel, LEVELS, hasLimits } from './instruments.js';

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

// rain columns repeat per hole: one row per day (first value seen)
function rainByDay(list, pit) {
  const out = new Map();
  for (const { date, mm, hours } of list) {
    if (!date || (mm == null && hours == null)) continue;
    const r = out.get(date) || { pit, date, mm: null, hours: null };
    r.mm ??= mm; r.hours ??= hours; out.set(date, r);
  }
  return [...out.values()];
}

function readGwl(wb, pit) {
  const [header, ...rows] = rowsOf(wb.Sheets.Query1);
  const c = { date: colOf(header, (h) => h === 'Tanggal'), id: colOf(header, (h) => h === 'Hole ID'), e: colOf(header, (h) => h === 'Easting'), n: colOf(header, (h) => h === 'Northing'),
    z: colOf(header, (h) => h === 'Elevation'), depth: colOf(header, (h) => /^Water Depth/.test(h)), rain: colOf(header, (h) => /^Curah Hujan/.test(h)) };
  const instruments = new Map(), readings = [], rain = [];
  let blank = 0;
  for (const r of rows) {
    const id = r[c.id] && String(r[c.id]).trim(), date = day(r[c.date]);
    if (!id || !date) { if (r.some((v) => v != null)) blank++; continue; }
    if (!instruments.has(id)) instruments.set(id, { id, kind: 'gwl', pit, e: num(r[c.e]), n: num(r[c.n]), z: num(r[c.z]) });
    const depth = num(r[c.depth]);
    if (depth != null) readings.push({ instrument_id: id, date, vals: { depth } }); else blank++;
    if (c.rain >= 0) rain.push({ date, mm: num(r[c.rain]), hours: null });
  }
  return { kind: 'gwl', instruments: [...instruments.values()], readings, rainfall: rainByDay(rain, pit), skipped: { blank } };
}

function readDrain(wb, pit) {
  const [header, ...rows] = rowsOf(wb.Sheets.RAW);
  const c = { date: colOf(header, (h) => h === 'Tanggal'), id: colOf(header, (h) => h === 'ID Hole'), debit: colOf(header, (h) => /^Debit/.test(h)),
    hours: colOf(header, (h) => /^Jam Hujan/.test(h)), rain: colOf(header, (h) => /^Curah Hujan/.test(h)) };
  const ids = new Set(), readings = [], rain = [];
  let blank = 0;
  for (const r of rows) {
    const id = r[c.id] && String(r[c.id]).trim(), date = day(r[c.date]);
    if (!id || !date) { if (r.some((v) => v != null)) blank++; continue; }
    rain.push({ date, mm: num(r[c.rain]), hours: num(r[c.hours]) });
    if (/curah\s*hujan/i.test(id)) continue; // the INPUT sheet's rain line: rain only, its debit cell means nothing
    ids.add(id);
    const debit = num(r[c.debit]);
    if (debit != null) readings.push({ instrument_id: id, date, vals: { debit } }); else blank++;
  }
  const instruments = [...ids].map((id) => { // x, y, z sit in B2:B4 of the hole's own sheet
    const ws = wb.Sheets[id] || Object.values(wb.Sheets).find((s) => String(cell(s, 'B1') ?? '').trim() === id);
    return { id, kind: 'drainhole', pit, e: num(cell(ws, 'B2')), n: num(cell(ws, 'B3')), z: num(cell(ws, 'B4')) };
  });
  return { kind: 'drainhole', instruments, readings, rainfall: rainByDay(rain, pit), skipped: { blank } };
}

function readCrack(wb, names, pit) {
  const instruments = [], readings = [];
  const after = (v) => String(v ?? '').replace(/^\s*:\s*/, '').trim();
  for (const name of names) {
    const ws = wb.Sheets[name], id = after(cell(ws, 'E2'));
    if (!id) continue;
    instruments.push({ id, kind: 'crack', pit, location: after(cell(ws, 'E3')) || null, e: num(cell(ws, 'C2')), n: num(cell(ws, 'C3')), z: num(cell(ws, 'C4')) });
    for (const r of rowsOf(ws).slice(7)) { // table from row 8: No, Tanggal, Horizontal, Vertikal, ...
      const date = day(r[1]), h = num(r[2]), v = num(r[3]);
      if (date && (h != null || v != null)) readings.push({ instrument_id: id, date, vals: { h: h ?? 0, v: v ?? 0 } });
    }
  }
  return { kind: 'crack', instruments, readings, rainfall: [], skipped: { blank: 0 } };
}

// one reading per instrument per day, as the server keeps it: a date typed twice keeps the later row
function oneADay(book) {
  const m = new Map();
  for (const r of book.readings) m.set(`${r.instrument_id}|${r.date}`, r);
  return { ...book, readings: [...m.values()], skipped: { ...book.skipped, dup: book.readings.length - m.size } };
}

// -> { kind: 'gwl'|'drainhole'|'crack', instruments, readings: [{instrument_id, date, vals}], rainfall: [{pit, date, mm, hours}],
//      skipped: { blank: rows without a value or date, dup: second rows of a day } }
export function readInstrumentBook(bytes, pit) {
  const wb = X().read(bytes, { type: 'array' });
  if (wb.Sheets.Query1) return oneADay(readGwl(wb, pit));
  if (wb.Sheets.RAW) return oneADay(readDrain(wb, pit));
  const crack = wb.SheetNames.filter((n) => /ID Crack Meter/i.test(String(cell(wb.Sheets[n], 'D2') ?? '')));
  if (crack.length) return oneADay(readCrack(wb, crack, pit));
  throw new Error('Format file tidak dikenali. Pakai file GWL (sheet Query1), drainhole (sheet RAW) atau crack meter (satu sheet per ID).');
}

// ---------- export, in the owner's layouts ----------
const safeName = (s, used) => { let n = String(s).replace(/[[\]:*?/\\]/g, '_').slice(0, 31); while (used.has(n)) n = `${n.slice(0, 28)}_${used.size}`; used.add(n); return n; };
function sheet(aoa, dateCols = [], from = 0) { // dates as real Excel dates
  const ws = X().utils.aoa_to_sheet(aoa.map((r, i) => (i < from ? r : r.map((v, j) => (dateCols.includes(j) && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? serial(v) : v)))));
  for (let i = from; i < aoa.length; i++) for (const j of dateCols) { const a = X().utils.encode_cell({ r: i, c: j }); if (typeof ws[a]?.v === 'number') ws[a].z = 'dd/mm/yyyy'; }
  return ws;
}
const of = (readings, id) => readings.filter((r) => r.instrument_id === id);
const byId = (a, b) => a.id.localeCompare(b.id);

export function writeInstrumentBook(kind, instruments, readings, rainfall = []) {
  const wb = X().utils.book_new(), used = new Set();
  const add = (ws, name) => X().utils.book_append_sheet(wb, ws, safeName(name, used));
  const list = [...instruments].sort(byId);
  if (kind === 'gwl') {
    const H = ['Tanggal', 'Hole ID', 'Easting', 'Northing', 'Elevation', 'Water Depth Measurement (m)', 'Elevation of Water Level', 'Deviasi Yesterday', 'Curah Hujan (mm)'];
    const per = list.map((i) => [i, gwlRows(i, of(readings, i.id), rainfall)]);
    add(sheet([[...H, 'Name'], ...per.flatMap(([i, rs]) => rs.map((r) => [r.date, i.id, i.e, i.n, i.z, r.depth, r.elev, r.dev, r.rain, i.id]))], [0], 1), 'Query1');
    add(sheet([[], [null, 'RESUME PENGUKURAN HARIAN'], [null, 'No', 'Awal Pengukuran', 'Update Pengukuran', 'Hole ID', 'Easting', 'Northing', 'Elevation', 'Depth Awal', 'Depth Update', 'Deviasi'],
      ...per.filter(([, rs]) => rs.length).map(([i, rs], k) => { const a = rs[0], b = rs[rs.length - 1]; return [null, k + 1, a.date, b.date, i.id, i.e, i.n, i.z, a.depth, b.depth, b.depth != null && a.depth != null ? b.depth - a.depth : null]; })], [2, 3], 3), 'RESUME');
    for (const [i, rs] of per) add(sheet([...Array(15).fill([]), [null, ...H], ...rs.map((r) => [null, r.date, i.id, i.e, i.n, i.z, r.depth, r.elev, r.dev, r.rain])], [1], 16), i.id);
  } else if (kind === 'drainhole') {
    const H = ['Tanggal', 'ID Hole', 'Debit Air (liter/detik)', 'Jam Hujan (hours)', 'Curah Hujan (mm)'];
    const per = list.map((i) => [i, drainRows(i, of(readings, i.id), rainfall)]);
    add(sheet([[...H, 'Name'], ...per.flatMap(([i, rs]) => rs.map((r) => [r.date, i.id, r.debit, r.hours, r.rain, i.id]))], [0], 1), 'RAW');
    for (const [i, rs] of per) add(sheet([['ID ', i.id], ['x', i.e], ['y', i.n], ['z', i.z], ['No', ...H], ...rs.map((r, k) => [k + 1, r.date, i.id, r.debit, r.hours, r.rain])], [1], 5), i.id);
  } else {
    for (const i of list) {
      const rs = crackRows(of(readings, i.id));
      add(sheet([['FORM PENGUKURAN CRACK'], ['x', ':', i.e, 'ID Crack Meter', `: ${i.id}`], ['y', ':', i.n, 'Lokasi', `: ${i.location || (i.pit ? `Pit ${i.pit}` : '')}`], ['z', ':', i.z], [],
        ['No', 'Tanggal', 'Field Measurement (cm)', null, 'Total Pergerakan Harian', null, 'Total Displacement'],
        ['No', 'Tanggal', 'Horizontal', 'Vertikal', 'Δ H', 'Δ V', 'Laju per hari (cm/hari)', 'Total Displacement (cm)', 'Status'],
        ...rs.map((r, k) => [k + 1, r.date, r.h, r.v, r.dh, r.dv, r.rate, r.total, hasLimits(i.limits) ? LEVELS[crackLevel(r, i.limits)].label : 'Batas belum diisi'])], [1], 7), i.id);
    }
  }
  return new Uint8Array(X().write(wb, { type: 'array', bookType: 'xlsx' }));
}
