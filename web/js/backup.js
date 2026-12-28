// Backup ZIP: data.json (everything), data.xlsx (readable) and foto/<pit>/<point>/<date time>.jpg. Codes are masked: a backup must not hand out access.
// Uses the global XLSX and JSZip (vendored), so it runs in the browser and in Node.
import { featureSheets } from './export.js';
import { TYPES } from './types.js';

const maskCode = (c) => { const n = String(c || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(); return `${n.slice(0, 3)}-****-${n.slice(7, 11)}`; };

export async function buildBackup({ workspace: ws, members = [], codes = [], permissions = [], features = [], history = [], instruments = [], readings = [], rainfall = [], photos = [] }) {
  const safeCodes = codes.map(({ code, code_norm, ...rest }) => ({ ...rest, code: maskCode(code || code_norm) }));
  const names = Object.fromEntries(members.map((m) => [m.id, m.name]));
  const { basemap_key: _key, ...workspace } = ws || {}; // the map key stays on the server
  const json = { dibuat: new Date().toISOString(), workspace, members, codes: safeCodes, permissions, features, history, instruments, readings, rainfall };
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(featureSheets(features, TYPES, names))) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(members.map((m) => ({ Nama: m.name, Peran: m.role, 'Akses pit': m.pits?.join(', ') || 'Semua', Aktif: m.active ? 'Ya' : 'Tidak',
    Kode: safeCodes.filter((c) => c.member_id === m.id).map((c) => `${c.code}${c.active ? '' : ' (nonaktif)'}`).join(', ') }))), 'Anggota');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(history.map((h) => ({ Waktu: h.at, Aksi: h.action, 'ID data': h.feature_id,
    Nama: h.before?.name || features.find((f) => f.id === h.feature_id)?.name || '', Oleh: names[h.by_member] || '' }))), 'Riwayat');
  const day = (d) => String(d).slice(0, 10);
  for (const [name, rows] of Object.entries({ Instrumen: instruments.map((i) => ({ ID: i.id, Jenis: i.kind, Pit: i.pit, Easting: i.e, Northing: i.n, Z: i.z, Lokasi: i.location, 'Ditambah oleh': names[i.created_by] || '' })),
    Bacaan: readings.map((r) => ({ ID: r.instrument_id, Tanggal: day(r.date), ...r.vals, Oleh: names[r.member_id] || '' })), 'Curah hujan': rainfall.map((r) => ({ Pit: r.pit, Tanggal: day(r.date), 'mm': r.mm, Jam: r.hours })) })) {
    if (rows.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name);
  }
  const zip = new JSZip();
  zip.file('data.json', JSON.stringify(json, null, 1));
  zip.file('data.xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 60) || 'Tanpa nama', p2 = (v) => String(v).padStart(2, '0');
  for (const { path, point, data } of photos) { const d = new Date(Number(path.split('/').pop().split('-')[0])), base = `foto/${clean(point?.pit)}/${clean(point?.name)}/${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}`; let n = 1, name = `${base}.jpg`; while (zip.file(name)) name = `${base} (${++n}).jpg`; zip.file(name, data, { compression: 'STORE' }); }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
