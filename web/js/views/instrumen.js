// Instruments (Tahap 3a): admin page, the reading sheet on the map, and the Data page tabs.
import { $, esc, toast, PITS } from '../ui.js';
import { gwlRows, crackRows, drainRows, crackLevel, LEVELS } from '../instruments.js';
import { readInstrumentBook, writeInstrumentBook } from '../instrumentxl.js';
import { download } from '../export.js';

export const KINDS = { gwl: 'GWL piezometer', drainhole: 'Debit drainhole', crack: 'Crack meter' };
const KIND_COLOR = { gwl: '#2563eb', drainhole: '#0d9488' };
const n2 = (v, d = 2) => (v == null || Number.isNaN(v) ? '' : Number(v).toFixed(d).replace('.', ','));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));

// ---------- data: server when there is signal, this phone's copy otherwise, plus what is still queued ----------
const CACHE = 'gp_inst';
export async function instData(ctx) {
  let d;
  try {
    const [instruments, readings, rainfall] = await Promise.all([ctx.api.instruments(), ctx.api.readings(), ctx.api.rainfall()]);
    d = { instruments, readings, rainfall };
    try { localStorage.setItem(CACHE, JSON.stringify(d)); } catch { /* full: still shown this time */ }
  } catch { d = JSON.parse(localStorage.getItem(CACHE) || '{"instruments":[],"readings":[],"rainfall":[]}'); }
  for (const { kind, row } of ctx.readq.pending()) { // typed here, not sent yet
    const [list, same] = kind === 'rain' ? [d.rainfall, (x) => x.pit === row.pit && x.date === row.date] : [d.readings, (x) => x.instrument_id === row.instrument_id && x.date === row.date];
    const k = list.findIndex(same); if (k >= 0) list.splice(k, 1); list.push({ ...row, pending: true });
  }
  return d;
}
const rowsFor = (d, i) => { const rs = d.readings.filter((r) => r.instrument_id === i.id); return i.kind === 'gwl' ? gwlRows(i, rs, d.rainfall) : i.kind === 'crack' ? crackRows(rs) : drainRows(i, rs, d.rainfall); };
export const levelOf = (d, i) => { if (i.kind !== 'crack') return 0; const rs = rowsFor(d, i); return rs.length ? crackLevel(rs[rs.length - 1], i.limits) : 0; };

// map points: GWL blue, drainhole teal, crack meter by its warning level
export function instGeojson(d, fromUtm) {
  return { type: 'FeatureCollection', features: d.instruments.filter((i) => i.active !== false && i.e != null && i.n != null).map((i) => {
    const p = fromUtm(i.e, i.n), lv = levelOf(d, i);
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { iid: i.id, kind: i.kind, lbl: `lbl:${i.id}`, color: i.kind === 'crack' ? LEVELS[lv].color : KIND_COLOR[i.kind], level: lv } };
  }) };
}

// Lapisan > Instrumen: only what this member may see, by kind; a kind can be switched off on this device
export async function instrumentListHtml(ctx, off) {
  const d = await instData(ctx), kinds = (await ctx.types()).filter((t) => t.kind === 'instrumen');
  const row = (i) => {
    const rs = d.readings.filter((r) => r.instrument_id === i.id).map((r) => r.date).sort(), lv = levelOf(d, i), at = i.e != null && i.n != null;
    return `<li ${at ? `data-act="inst-fly" data-e="${i.e}" data-n="${i.n}"` : ''} data-id="${esc(i.id)}" data-text="${esc(`${i.id} ${KINDS[i.kind]} ${i.pit || ''} ${i.location || ''}`.toLowerCase())}">
      <span class="dot" style="background:${i.kind === 'crack' ? LEVELS[lv].color : KIND_COLOR[i.kind]}"></span>
      <div><b>${esc(i.id)}</b>${i.pit ? ` ${esc(i.pit)}` : ''}<br><small>${rs.length ? `Bacaan terakhir ${rs[rs.length - 1]}` : 'Belum ada bacaan'}${at ? '' : ', tanpa koordinat'}</small></div>
      ${i.kind === 'crack' && rs.length ? `<span class="tag">${LEVELS[lv].label}</span>` : ''}<button class="btn small" data-act="inst-open" data-id="${esc(i.id)}">Bacaan</button></li>`;
  };
  return `<div class="ftab-head"><input id="list-q" class="search" type="search" placeholder="Cari ID, pit, atau lokasi" aria-label="Cari instrumen"></div>
    ${kinds.map((k) => { const list = d.instruments.filter((i) => i.kind === k.code && i.active !== false).sort((a, b) => a.id.localeCompare(b.id, 'id', { numeric: true }));
      return `<label class="lrow inst-kind"><input type="checkbox" data-act="inst-vis" data-kind="${k.code}" ${off[k.code] ? '' : 'checked'}><b>${esc(k.label)}</b><small>${list.length} alat</small></label>
      <ul class="list plist">${list.map(row).join('') || '<li class="empty">Belum ada instrumen</li>'}</ul>`; }).join('')}
    <p class="hint">Hanya terlihat oleh orang yang diberi izin admin.</p>`;
}

// ---------- the reading sheet (phone) ----------
function spark(values) { // last readings as a small trend line
  const v = values.filter((x) => x != null).slice(-12); if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v), w = 220, h = 44, k = (hi - lo) || 1;
  const pts = v.map((x, i) => `${(i / (v.length - 1)) * (w - 8) + 4},${h - 4 - ((x - lo) / k) * (h - 8)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Tren ${v.length} bacaan terakhir"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
}
const FIELDS = { gwl: [['depth', 'Water depth (m)']], drainhole: [['debit', 'Debit (liter/detik)']], crack: [['h', 'Horizontal (cm)'], ['v', 'Vertikal (cm)']] };

export async function instrumentSheetHtml(ctx, id) {
  const d = await instData(ctx), i = d.instruments.find((x) => x.id === id);
  if (!i) return `<div class="sheet-head"><b>${esc(id)}</b><button class="btn small" data-act="close">Tutup</button></div><p class="hint">Instrumen tidak ditemukan.</p>`;
  const rs = rowsFor(d, i), last = rs[rs.length - 1], can = (await ctx.types()).some((t) => t.code === i.kind && t.can_write);
  const lv = i.kind === 'crack' && last ? crackLevel(last, i.limits) : 0;
  const lastTxt = !last ? 'Belum ada bacaan' : i.kind === 'gwl' ? `${last.date}: depth ${n2(last.depth)} m, muka air ${n2(last.elev)} mdpl`
    : i.kind === 'crack' ? `${last.date}: H ${n2(last.h, 1)}, V ${n2(last.v, 1)} cm; laju ${n2(last.rate)} cm/hari, total ${n2(last.total)} cm` : `${last.date}: ${n2(last.debit)} L/detik`;
  const trend = spark(rs.map((r) => (i.kind === 'gwl' ? r.elev : i.kind === 'crack' ? r.total : r.debit)));
  const prev = rs.filter((r) => r.date < today()).pop(), todays = rs.find((r) => r.date === today());
  return `<div class="sheet-head"><div><b>${esc(i.id)}</b> <span class="dot" style="background:${i.kind === 'crack' ? LEVELS[lv].color : KIND_COLOR[i.kind]}"></span> ${KINDS[i.kind]}</div><button class="btn small" data-act="close">Tutup</button></div>
    <p class="hint">${esc(i.pit || '')}${i.location ? `, ${esc(i.location)}` : ''}${i.kind === 'crack' && last ? `, <b style="color:${LEVELS[lv].color}">${LEVELS[lv].label}</b>` : ''}</p>
    <p>${esc(lastTxt)}</p>${trend}
    ${can ? `<form class="reading" data-iid="${esc(i.id)}" data-kind="${i.kind}" data-prev='${esc(JSON.stringify(prev ? { date: prev.date, depth: prev.depth, h: prev.h, v: prev.v } : null))}'>
      <label class="field">Tanggal<input type="date" id="rd-date" value="${today()}" max="${today()}"></label>
      ${FIELDS[i.kind].map(([k, l]) => `<label class="field">${l}<input id="rd-${k}" inputmode="decimal" value="${todays?.[k] ?? ''}" data-change="rd-calc"></label>`).join('')}
      <p class="msg" id="rd-calc" role="status"></p>
      <button class="btn primary" data-act="rd-save" style="width:100%">Simpan bacaan</button></form>
      ${i.kind !== 'crack' ? `<details class="rain"><summary>Curah hujan hari ini (${esc(i.pit || '')})</summary>
        <label class="field">Curah hujan (mm)<input id="rn-mm" inputmode="decimal"></label><label class="field">Jam hujan (jam)<input id="rn-h" inputmode="decimal"></label>
        <button class="btn" data-act="rn-save" data-pit="${esc(i.pit || '')}" style="width:100%">Simpan curah hujan</button></details>` : ''}`
    : '<p class="hint">Anda hanya bisa melihat instrumen ini.</p>'}`;
}

// live numbers while typing: the same formulas as the export
export function readingPreview(form, inst) {
  const g = (k) => num($(`rd-${k}`)?.value), prev = JSON.parse(form.dataset.prev || 'null');
  if (inst.kind === 'gwl') {
    const depth = g('depth'); if (depth == null) return '';
    return `Muka air ${n2(inst.z - depth)} mdpl${prev?.depth != null ? `, deviasi ${n2(prev.depth - depth)} m dari ${prev.date}` : ''}`;
  }
  if (inst.kind === 'crack') {
    const h = g('h'), v = g('v'); if (h == null && v == null) return '';
    const [r] = crackRows([...(prev ? [{ date: prev.date, vals: { h: prev.h, v: prev.v } }] : []), { date: $('rd-date').value, vals: { h: h ?? 0, v: v ?? 0 } }]).slice(-1);
    const lv = crackLevel(r, inst.limits);
    return `ΔH ${n2(r.dh)}, ΔV ${n2(r.dv)} cm; laju ${n2(r.rate)} cm/hari, total ${n2(r.total)} cm — <b style="color:${LEVELS[lv].color}">${LEVELS[lv].label}</b>`;
  }
  return '';
}

export async function saveReading(ctx, form) {
  const kind = form.dataset.kind, vals = {};
  for (const [k] of FIELDS[kind]) { const v = num($(`rd-${k}`).value); if (v == null || Number.isNaN(v)) { toast('Isi angkanya dulu'); return false; } vals[k] = v; }
  const date = $('rd-date').value || today();
  ctx.readq.reading({ instrument_id: form.dataset.iid, date, vals });
  const r = await ctx.sync();
  toast(r.error === 'offline' ? 'Bacaan disimpan, dikirim saat ada sinyal' : 'Bacaan tersimpan');
  if (kind === 'crack') { const d = await instData(ctx), i = d.instruments.find((x) => x.id === form.dataset.iid); const lv = levelOf(d, i); if (lv) toast(`${i.id}: ${LEVELS[lv].label}`); }
  return true;
}
export async function saveRain(ctx, pit) {
  const mm = num($('rn-mm').value), hours = num($('rn-h').value);
  if (mm == null) { toast('Isi curah hujan (mm)'); return false; }
  ctx.readq.rain({ pit, date: today(), mm, hours: hours ?? 0 });
  const r = await ctx.sync();
  toast(r.error === 'offline' ? 'Curah hujan disimpan, dikirim saat ada sinyal' : 'Curah hujan tersimpan');
  return true;
}

// ---------- admin: instruments, import from the owner's Excel, crack limits ----------
let pendingBook = null;
export async function instrumenAdminHtml(ctx) {
  const [list, readings] = await Promise.all([ctx.api.instruments(), ctx.api.readings()]);
  const lastOf = (id) => readings.filter((r) => r.instrument_id === id).map((r) => r.date).sort().pop() || '';
  const lim = (i, k) => (i.limits?.[k] || []).join(', ');
  return `<h1>Instrumen</h1>
    <p class="lead">GWL piezometer, debit drainhole dan crack meter. Bacaan diisi di HP anggota yang diberi izin (menu Jenis titik dan garis). Batas crack meter: tiga angka waspada, siaga, awas.</p>
    <div class="card"><b>Impor dari Excel lama (sekali, beserta riwayat bacaan)</b>
      <div class="row2"><label class="field">Pit<select id="imp-pit">${PITS.map((p) => `<option>${p}</option>`).join('')}</select></label>
      <label class="btn primary" style="align-self:end">Pilih file Excel<input type="file" id="imp-file" accept=".xlsx,.xlsm,.xls" data-change="inst-file" hidden></label></div>
      <div id="imp-sum"></div></div>
    <div class="card"><b>Tambah instrumen</b>
      <div class="addrow"><input id="ni-id" placeholder="ID, mis. CM_P6_07" aria-label="ID instrumen">
        <select id="ni-kind" aria-label="Jenis">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <select id="ni-pit" aria-label="Pit">${PITS.map((p) => `<option>${p}</option>`).join('')}</select>
        <input id="ni-e" inputmode="decimal" placeholder="Easting" aria-label="Easting"><input id="ni-n" inputmode="decimal" placeholder="Northing" aria-label="Northing"><input id="ni-z" inputmode="decimal" placeholder="Elevasi" aria-label="Elevasi">
        <button class="btn primary" data-act="inst-add">Tambah</button></div></div>
    <p class="msg" id="inst-msg" role="status"></p>
    <div class="tbl"><table class="t" style="min-width:980px"><thead><tr><th scope="col">ID</th><th scope="col">Jenis</th><th scope="col">Pit</th><th scope="col" class="num">Easting</th><th scope="col" class="num">Northing</th><th scope="col" class="num">Z</th><th scope="col">Bacaan terakhir</th><th scope="col">Batas laju (cm/hari)</th><th scope="col">Batas total (cm)</th><th scope="col"></th></tr></thead><tbody>
    ${list.map((i) => `<tr><th scope="row">${esc(i.id)}</th><td>${KINDS[i.kind]}</td><td>${esc(i.pit || '')}</td><td class="num">${n2(i.e)}</td><td class="num">${n2(i.n)}</td><td class="num">${n2(i.z)}</td><td>${lastOf(i.id)}</td>
      ${i.kind === 'crack' ? `<td><input data-lim="rate" data-id="${esc(i.id)}" value="${lim(i, 'rate')}" placeholder="1, 2, 5" aria-label="Batas laju ${esc(i.id)}"></td><td><input data-lim="total" data-id="${esc(i.id)}" value="${lim(i, 'total')}" placeholder="10, 20, 30" aria-label="Batas total ${esc(i.id)}"></td>` : '<td></td><td></td>'}
      <td>${i.kind === 'crack' ? `<button class="btn small" data-act="inst-lim" data-id="${esc(i.id)}">Simpan batas</button> ` : ''}<button class="btn small danger" data-act="inst-del" data-id="${esc(i.id)}">Hapus</button></td></tr>`).join('') || '<tr><td colspan="10" class="empty">Belum ada instrumen. Impor dari Excel atau tambah satu.</td></tr>'}
    </tbody></table></div>`;
}
const parseLim = (s) => { const a = String(s || '').split(/[,;\s]+/).filter(Boolean).map(num); return a.length && a.every((x) => !Number.isNaN(x)) ? a.slice(0, 3) : []; };
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
export const instrumenAdminChanges = {
  async 'inst-file'(ctx, el) {
    const file = el.files[0]; el.value = ''; if (!file) return;
    try { pendingBook = readInstrumentBook(new Uint8Array(await file.arrayBuffer()), $('imp-pit').value); }
    catch (e) { $('imp-sum').innerHTML = `<p class="msg">${esc(e.message)}</p>`; return; }
    const b = pendingBook, sk = [b.skipped.blank && `${b.skipped.blank} baris tanpa angka/tanggal`, b.skipped.dup && `${b.skipped.dup} tanggal dobel (dipakai yang terakhir)`].filter(Boolean);
    $('imp-sum').innerHTML = `<p><b>${KINDS[b.kind]}</b>: ${b.instruments.length} instrumen (${esc(b.instruments.map((i) => i.id).join(', '))}), ${b.readings.length} bacaan${b.rainfall.length ? `, ${b.rainfall.length} hari curah hujan` : ''}.</p>
      ${sk.length ? `<p class="hint">Dilewati: ${sk.join('; ')}.</p>` : ''}<button class="btn primary" data-act="inst-import">Simpan ke server</button>`;
  },
};
export const instrumenAdminActions = {
  async 'inst-import'(ctx) {
    const b = pendingBook; if (!b) return; const out = $('imp-sum');
    try {
      const old = new Map((await ctx.api.instruments()).map((i) => [i.id, i]));
      for (const i of b.instruments) { const o = old.get(i.id) || {}; await ctx.api.saveInstrument({ ...o, ...i, e: i.e ?? o.e, n: i.n ?? o.n, z: i.z ?? o.z, limits: o.limits || {}, active: o.active ?? true }); }
      let k = 0; for (const part of chunks(b.readings, 300)) { await ctx.api.saveReadings(part); k += part.length; out.innerHTML = `<p>Mengirim bacaan ${k} / ${b.readings.length}...</p>`; }
      for (const part of chunks(b.rainfall, 300)) await ctx.api.saveRainfall(part);
      pendingBook = null; toast(`${b.instruments.length} instrumen dan ${b.readings.length} bacaan tersimpan`); await ctx.render();
    } catch (e) { out.innerHTML = `<p class="msg">${esc(e.message || 'Gagal menyimpan')}</p>`; }
  },
  async 'inst-add'(ctx) {
    const id = $('ni-id').value.trim(); if (!id) return toast('Isi ID instrumen');
    try { await ctx.api.saveInstrument({ id, kind: $('ni-kind').value, pit: $('ni-pit').value, e: num($('ni-e').value), n: num($('ni-n').value), z: num($('ni-z').value), limits: {} }); toast('Instrumen ditambah'); await ctx.render(); }
    catch (e) { $('inst-msg').textContent = e.message; }
  },
  async 'inst-lim'(ctx, el) {
    const i = (await ctx.api.instruments()).find((x) => x.id === el.dataset.id); if (!i) return;
    const get = (k) => parseLim(document.querySelector(`[data-lim="${k}"][data-id="${CSS.escape(i.id)}"]`).value);
    await ctx.api.saveInstrument({ ...i, limits: { rate: get('rate'), total: get('total') } }); toast(`Batas ${i.id} disimpan`); await ctx.render();
  },
  async 'inst-del'(ctx, el) {
    if (!confirm(`Hapus instrumen ${el.dataset.id} beserta semua bacaannya?`)) return;
    await ctx.api.deleteInstrument(el.dataset.id); toast('Dihapus'); await ctx.render();
  },
};

// ---------- Data page tabs ----------
export async function instrumentTabHtml(ctx, kind, f) {
  const d = await instData(ctx), list = d.instruments.filter((i) => i.kind === kind && (!f.pit || i.pit === f.pit));
  const ids = list.map((i) => i.id), pick = f.id && ids.includes(f.id) ? f.id : '';
  const inRange = (r) => (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to);
  const rows = list.filter((i) => !pick || i.id === pick).flatMap((i) => rowsFor(d, i).filter(inRange).map((r) => ({ i, r })));
  const H = { gwl: ['Tanggal', 'Hole ID', 'Water depth (m)', 'Elevasi muka air', 'Deviasi', 'Curah hujan (mm)'], drainhole: ['Tanggal', 'ID Hole', 'Debit (L/detik)', 'Jam hujan', 'Curah hujan (mm)'], crack: ['Tanggal', 'ID', 'H (cm)', 'V (cm)', 'Δ H', 'Δ V', 'Laju (cm/hari)', 'Total (cm)', 'Status'] }[kind];
  const cells = ({ i, r }) => (kind === 'gwl' ? [r.date, i.id, n2(r.depth), n2(r.elev), n2(r.dev), n2(r.rain, 1)] : kind === 'drainhole' ? [r.date, i.id, n2(r.debit), n2(r.hours, 1), n2(r.rain, 1)]
    : [r.date, i.id, n2(r.h, 1), n2(r.v, 1), n2(r.dh), n2(r.dv), n2(r.rate), n2(r.total), LEVELS[crackLevel(r, i.limits)].label]);
  const trend = pick ? spark(rows.map(({ r }) => (kind === 'gwl' ? r.elev : kind === 'crack' ? r.total : r.debit))) : '';
  return { ids, pick, count: rows.length, html: `${trend ? `<div class="trend"><b>${esc(pick)}</b> ${trend}</div>` : ''}
    <div class="tbl"><table class="t" style="min-width:760px"><thead><tr>${H.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.slice().reverse().map((x) => `<tr>${cells(x).map((c, k) => (k === 1 ? `<th scope="row">${esc(c)}</th>` : `<td${k > 1 ? ' class="num"' : ''}>${esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>
    ${rows.length ? '' : '<p class="hint" style="padding:12px">Belum ada bacaan untuk filter ini.</p>'}</div>` };
}
export async function exportInstruments(ctx, kind, f, ext) {
  const d = await instData(ctx), list = d.instruments.filter((i) => i.kind === kind && (!f.pit || i.pit === f.pit) && (!f.id || i.id === f.id));
  const ids = new Set(list.map((i) => i.id)), readings = d.readings.filter((r) => ids.has(r.instrument_id) && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to));
  const name = `${{ gwl: 'Monitoring_GWL', drainhole: 'Monitoring_Debit_Drainhole', crack: 'Crack_Meter' }[kind]}_${new Date().toISOString().slice(0, 10)}`;
  if (ext === 'xlsx') return download(`${name}.xlsx`, new Blob([writeInstrumentBook(kind, list, readings, d.rainfall)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const wb = XLSX.read(writeInstrumentBook(kind, list, readings, d.rainfall), { type: 'array' }); // CSV = the long table (Query1 / RAW / every crack sheet's rows)
  const first = wb.Sheets[wb.SheetNames[0]];
  download(`${name}.csv`, XLSX.utils.sheet_to_csv(kind === 'crack' ? XLSX.utils.aoa_to_sheet(wb.SheetNames.flatMap((s) => XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1 }).slice(7).map((r) => [s, ...r]))) : first), 'text/csv');
}
