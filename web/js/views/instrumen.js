// Instruments: the reading sheet, the list in Lapisan, rainfall, the admin page and the Data page tabs.
import { $, esc, toast, ask, num, numEN, today, dayOf, fmtDay, fullDay, PITS } from '../ui.js';
import { gwlRows, crackRows, drainRows, crackLevel, crackOther, LEVELS, FIELDS, hasLimits, parseLimits, groupOf, groupOff } from '../instruments.js';
import { readingChart, fit } from '../readingchart.js';
import { readInstrumentBook, writeInstrumentBook, longTable, bookChanges, pitOfFile } from '../instrumentxl.js';
import { badge, icon } from '../icons.js';
import { download } from '../export.js';

export const KINDS = { gwl: 'GWL piezometer', drainhole: 'Debit drainhole', crack: 'Crack meter' };
export const KIND_COLOR = { gwl: '#2563eb', drainhole: '#0d9488', crack: '#64748b' };
export const IDLE = '#9aa9b2'; // not in use any more
const NO_LIMIT = { label: 'Batas belum diisi', color: '#64748b' }; // never "Normal": nobody has said yet what normal is
const n2 = (v, d = 2) => (v == null || Number.isNaN(v) ? '' : Number(v).toFixed(d).replace('.', ',').replace('-', '−'));
const signed = (v, d = 2) => (v == null ? '' : `${v > 0 ? '+' : ''}${n2(v, d)}`);

// ---------- data: this phone's copy at once, the server's when it answers, plus what is still queued ----------
const CACHE = 'gp_inst', EMPTY = { instruments: [], readings: [], rainfall: [] };
let mem = null, pulling = null, pulledAt = 0, wholeAt = 0, sent = []; // mem: only when the phone's storage is too full for the copy
const copy = () => { if (mem) return mem; try { return JSON.parse(localStorage.getItem(CACHE)); } catch { return null; } };
function store(d) {
  const d0 = new Date(); d0.setDate(d0.getDate() - 120); const recent = (r) => r.date >= d0.toISOString().slice(0, 10);
  mem = null;
  try { localStorage.setItem(CACHE, JSON.stringify(d)); } catch { mem = d; try { localStorage.setItem(CACHE, JSON.stringify({ ...d, readings: d.readings.filter(recent), rainfall: d.rainfall.filter(recent) })); } catch { /* this session only */ } }
}
export const keptInst = copy; // null: this device never had any
// true when the server answered. recent: only the last two weeks are asked again, for a screen that stays open all day (free egress)
export function pullInst(ctx, recent = false) {
  return (pulling ||= (async () => {
    sent = [];
    try {
      const old = recent && Date.now() - wholeAt < 86400000 ? copy() : null, from = old ? dayOf(new Date(Date.now() - 14 * 86400000)) : undefined, before = (list) => (old ? list.filter((r) => r.date < from) : []);
      const [instruments, readings, rainfall] = await Promise.all([ctx.api.instruments(), ctx.api.readings(from), ctx.api.rainfall(from)]);
      store(overlay(ctx, { instruments, readings: [...before(old?.readings), ...readings], rainfall: [...before(old?.rainfall), ...rainfall] }, sent)); // sent while these lists were on their way: not in them yet
      pulledAt = Date.now(); if (!old) wholeAt = pulledAt; return true;
    } catch { return false; }
  })().finally(() => { pulling = null; }));
}
// accepted by the server just now: in the copy at once, because on weak signal the next list may not come
export function keepInst(ctx, entry) { sent.push(entry); store(overlay(ctx, copy() || EMPTY, [entry])); }
export const staleInst = (ms = 300000) => Date.now() - pulledAt > ms; // the whole list comes down each time: not more often than needed (free egress)
export const canFix = (ctx, i) => ['admin', 'supervisor'].includes(ctx.me.role) || (i.created_by != null && i.created_by === ctx.me.member_id);
export async function instData(ctx) {
  if (!copy()) await Promise.race([pullInst(ctx), new Promise((r) => setTimeout(r, 6000))]); // only a phone that never had any waits, and not for long
  return overlay(ctx, copy() || EMPTY, ctx.readq.pending(), { pending: true });
}
// what was typed on this phone, laid over the server's lists
function overlay(ctx, { instruments, readings, rainfall }, entries, mark = {}) {
  const d = { instruments: [...instruments], readings: [...readings], rainfall: [...rainfall] };
  for (const { kind, row } of entries) {
    if (kind === 'instrument') {
      const k = d.instruments.findIndex((x) => x.id === row.id), i = d.instruments[k];
      if (!i && !row.fix) d.instruments.push({ active: true, ...row, ...mark });
      else if (i && row.fix) { const own = canFix(ctx, i); d.instruments[k] = { ...i, ...mark, ...Object.fromEntries(['e', 'n', 'z', 'location'].map((f) => [f, own ? row[f] : i[f] || row[f]])), ...(own && row.active != null ? { active: row.active } : {}) }; }
      continue;
    }
    const [list, same] = kind === 'rain' ? [d.rainfall, (x) => x.pit === row.pit && x.date === row.date] : [d.readings, (x) => x.instrument_id === row.instrument_id && x.date === row.date];
    const k = list.findIndex(same); if (k >= 0) list.splice(k, 1); if (!row.deleted) list.push({ ...row, member_id: ctx.me.member_id, ...mark });
  }
  return d;
}
const rowsFor = (d, i) => { const rs = d.readings.filter((r) => r.instrument_id === i.id); return i.kind === 'gwl' ? gwlRows(i, rs, d.rainfall) : i.kind === 'crack' ? crackRows(rs) : drainRows(i, rs, d.rainfall); };
export const levelOf = (d, i) => { if (i.kind !== 'crack' || !hasLimits(i.limits)) return null; const rs = rowsFor(d, i); return rs.length ? crackLevel(rs[rs.length - 1], i.limits) : null; };
const levelInfo = (row, i) => (hasLimits(i.limits) ? LEVELS[crackLevel(row, i.limits)] : NO_LIMIT);
const colorNow = (d, i) => { if (i.active === false) return IDLE; const lv = levelOf(d, i); return lv == null ? KIND_COLOR[i.kind] : LEVELS[lv].color; };

// map points: GWL blue, drainhole teal, crack meter by its warning level (grey while it has none)
export function instGeojson(d, fromUtm) {
  return { type: 'FeatureCollection', features: d.instruments.filter((i) => i.e != null && i.n != null).map((i) => {
    const p = fromUtm(i.e, i.n);
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { iid: i.id, kind: i.kind, group: groupOf(i), lbl: `lbl:${i.id}`, color: colorNow(d, i), level: levelOf(d, i) ?? -1, pending: !!i.pending } };
  }) };
}

export const valueText = (i, r) => (i.kind === 'gwl' ? `${n2(r.depth)} m` : i.kind === 'drainhole' ? `${n2(r.debit)} L/detik` : `H ${n2(r.h, 1)}, V ${n2(r.v, 1)} cm`);
// Lapisan > Instrumen: only what this member may see, by kind; a kind can be switched off on this device
export async function instrumentListHtml(ctx, off) {
  const d = await instData(ctx), kinds = (await ctx.types()).filter((t) => t.kind === 'instrumen'), now = today();
  const row = (i) => {
    const rs = rowsFor(d, i), last = rs[rs.length - 1], at = i.e != null && i.n != null, read = last?.date === now;
    return `<li class="${i.active === false ? 'read idle' : read ? 'read' : ''}" ${at ? `data-act="inst-fly" data-e="${i.e}" data-n="${i.n}"` : `data-act="inst-open"`} data-id="${esc(i.id)}" data-text="${esc(`${i.id} ${KINDS[i.kind]} ${i.pit || ''} ${i.location || ''}`.toLowerCase())}">
      ${badge(i.kind, colorNow(d, i), true)}<div><b>${esc(i.id)}</b> ${esc(i.pit || '')}<small>${last ? `${read ? 'Hari ini' : fmtDay(last.date)}: ${valueText(i, last)}` : 'Belum ada bacaan'}${at ? '' : ', belum ada koordinat'}${i.pending ? ', belum terkirim' : ''}</small></div>
      ${i.kind === 'crack' && last && i.active !== false ? `<span class="tag lv" style="--c:${levelInfo(last, i).color}">${levelInfo(last, i).label}</span>` : ''}<button class="btn small" data-act="inst-open" data-id="${esc(i.id)}">Bacaan</button></li>`;
  };
  const write = kinds.filter((k) => k.can_write), rain = write.some((k) => k.code !== 'crack');
  return `<div class="ftab-head"><input id="list-q" class="search" type="search" placeholder="Cari ID, pit, atau lokasi" aria-label="Cari instrumen"></div>
    <label class="lrow due"><input type="checkbox" id="due"><span>Hanya yang belum dibaca hari ini</span></label>
    ${kinds.map((k) => { const all = d.instruments.filter((i) => i.kind === k.code).sort(byId), list = all.filter((i) => i.active !== false), idle = all.filter((i) => i.active === false), done = list.filter((i) => d.readings.some((r) => r.instrument_id === i.id && r.date === now)).length;
      return `<label class="lrow inst-kind"><input type="checkbox" data-act="inst-vis" data-kind="${k.code}" ${groupOff(off, k.code) ? '' : 'checked'} aria-label="Tampilkan ${esc(k.label)} di peta"><b>${esc(k.label)}</b><small>${list.length ? `${done} dari ${list.length} dibaca hari ini` : ''}</small></label>
      <ul class="list rows plist">${list.map(row).join('') || '<li class="empty">Belum ada instrumen</li>'}</ul>${idle.length ? `
      <label class="lrow inst-kind"><input type="checkbox" data-act="inst-vis" data-kind="x${k.code}" ${groupOff(off, `x${k.code}`) ? '' : 'checked'} aria-label="Tampilkan ${esc(k.label)} tidak aktif di peta"><b>${esc(k.label)} tidak aktif</b><small>${idle.length} alat</small></label>
      <ul class="list rows plist">${idle.map(row).join('')}</ul>` : ''}`; }).join('')}
    ${write.length ? `<div class="btns">${write.map((k) => `<button class="btn small" data-act="add-titik" data-type="${k.code}">Tambah ${esc(k.label)}</button>`).join('')}${rain ? '<button class="btn small" data-act="rain">Curah hujan</button>' : ''}</div>` : ''}`;
}

// ---------- the reading sheet ----------
// last readings over real time (a crack meter has the full chart instead)
function trend(i, rows) {
  const y = (r) => (i.kind === 'gwl' ? r.elev ?? -r.depth : r.debit), pts = rows.filter((r) => y(r) != null).slice(-30); if (pts.length < 2) return '';
  const W = 340, H = 92, L = 4, R = 46, T = 10, B = 18, t = (r) => Date.parse(r.date), t0 = t(pts[0]), t1 = t(pts[pts.length - 1]);
  const vs = pts.map(y);
  const lo = Math.min(...vs, ...(i.kind === 'gwl' ? [] : [0])), hi = Math.max(...vs), k = hi - lo || 1;
  const X = (r) => L + ((t(r) - t0) / (t1 - t0 || 1)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / k) * (H - T - B), last = pts[pts.length - 1];
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tren ${pts.length} bacaan, ${fmtDay(pts[0].date)} sampai ${fmtDay(last.date)}">
    <path class="ax" d="M${L} ${H - B}H${W - R}"/>
    <polyline points="${pts.map((r) => `${X(r).toFixed(1)},${Y(y(r)).toFixed(1)}`).join(' ')}"/>${pts.length <= 15 ? pts.map((r) => `<circle cx="${X(r).toFixed(1)}" cy="${Y(y(r)).toFixed(1)}" r="2"/>`).join('') : ''}<circle class="now" cx="${X(last).toFixed(1)}" cy="${Y(y(last)).toFixed(1)}" r="4"/>
    <text x="${W - R + 8}" y="${(Y(y(last)) + 4).toFixed(1)}" class="v">${n2(i.kind === 'gwl' && last.elev == null ? last.depth : y(last))}</text><text x="${L}" y="${H - 4}">${fmtDay(pts[0].date)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${fmtDay(last.date)}</text></svg>`;
}
const cell = (label, value, cls = '', style = '') => `<div class="${cls}"${style ? ` style="${style}"` : ''}><dt>${label}</dt><dd>${value || '–'}</dd></div>`;
function lastCells(i, r) {
  if (i.kind === 'gwl') return cell('Depth', `${n2(r.depth)} m`) + cell('Muka air', r.elev == null ? '' : `${n2(r.elev)}`) + cell('Deviasi', signed(r.dev)) + cell('Hujan', r.rain == null ? '' : `${n2(r.rain, 1)} mm`);
  if (i.kind === 'drainhole') return cell('Debit', `${n2(r.debit)} L/detik`) + cell('Hujan', r.rain == null ? '' : `${n2(r.rain, 1)} mm`) + cell('Jam hujan', n2(r.hours, 1));
  const lv = levelInfo(r, i);
  return cell('H total', `${n2(r.h, 1)} cm`) + cell('V total', `${n2(r.v, 1)} cm`) + cell('Laju/hari', `${n2(r.rate)} cm`) + cell('Total disp.', `${n2(r.total)} cm`) + cell('Status', lv.label, 'lv', `--c:${lv.color}`);
}
const histRow = (i, r, by, can) => `<li><button type="button" class="link" data-act="rd-pick" data-date="${r.date}" ${can ? '' : 'disabled'}>${fmtDay(r.date)}</button><div><b>${valueText(i, r)}</b><small>${[i.kind === 'crack' ? `Laju ${n2(r.rate)} cm/hari` : '', esc(by)].filter(Boolean).join(', ')}</small></div>${can ? `<button type="button" class="ib" data-act="rd-del" data-date="${r.date}" aria-label="Hapus bacaan ${fmtDay(r.date)}">${icon('trash', 18)}</button>` : ''}</li>`;

const inputs = (kind, pre) => FIELDS[kind].map(([k, l, u], _, all) => `<label class="field${all.length === 1 ? ' w2' : ''}"><span>${l} <small>${u}</small></span><input id="${pre}${k}" inputmode="decimal" autocomplete="off"></label>`).join('');
export async function instrumentSheetHtml(ctx, id) {
  const d = await instData(ctx), i = d.instruments.find((x) => x.id === id), close = `<button class="ib" data-act="close" aria-label="Tutup">${icon('close')}</button>`;
  if (!i) return `<div class="sheet-head"><div><b>${esc(id)}</b></div>${close}</div><p class="hint">Instrumen tidak ada di HP ini.</p>`;
  const rs = rowsFor(d, i), last = rs[rs.length - 1], can = (await ctx.types()).some((t) => t.code === i.kind && t.can_write), names = ctx.names(), at = i.e != null && i.n != null;
  const by = (r) => { const x = d.readings.find((y) => y.instrument_id === i.id && y.date === r.date); return x?.pending ? 'Belum terkirim' : names[x?.member_id] || ''; };
  const idle = i.active === false, missing = [at ? '' : 'koordinat', i.z == null && i.kind === 'gwl' ? 'elevasi' : ''].filter(Boolean);
  return `<div class="sheet-head">${badge(i.kind, colorNow(d, i), true)}<div><b>${esc(i.id)}</b><small>${KINDS[i.kind]}, Pit ${esc(i.pit || '-')}${i.location ? `, ${esc(i.location)}` : ''}${i.pending ? ', belum terkirim' : ''}</small></div>${close}</div>
    ${idle ? `<p class="note">Tidak aktif. Bacaan lamanya tetap tersimpan.${can && canFix(ctx, i) ? ' Untuk mengisi bacaan lagi, ubah statusnya jadi aktif.' : ''}</p>` : ''}${missing.length ? `<p class="note">${missing.join(' dan ').replace(/^./, (c) => c.toUpperCase())} belum diisi${missing.includes('elevasi') ? ', jadi muka air belum bisa dihitung' : ''}. ${can ? `<button type="button" class="link" data-act="inst-edit" data-id="${esc(i.id)}">Isi sekarang</button>` : ''}</p>` : ''}
    ${last ? `<p class="hint">Bacaan terakhir ${last.date === today() ? 'hari ini' : fmtDay(last.date)}</p><dl class="cells">${lastCells(i, last)}</dl>${i.kind === 'crack' ? '' : trend(i, rs)}` : '<p class="hint">Belum ada bacaan.</p>'}
    ${can && idle ? '' : can ? `<form class="reading" data-iid="${esc(i.id)}" data-kind="${i.kind}"><div class="row2">
      <label class="field w2">Tanggal<input type="date" id="rd-date" value="${today()}" max="${today()}"></label>
      ${i.kind === 'crack' ? `<fieldset class="pair w2"><legend>Total sejak dipasang</legend><div class="row2">${inputs('crack', 'rd-')}</div></fieldset>
      <fieldset class="pair w2" id="rd-day"><legend id="rd-since"></legend><div class="row2">${inputs('crack', 'rd-d')}</div></fieldset>
      <p class="hint w2">Isi salah satu, yang lain terhitung sendiri.</p>` : inputs(i.kind, 'rd-')}</div>
      <p class="msg" id="rd-calc" role="status"></p>
      <button type="button" class="btn primary" data-act="rd-save">Simpan bacaan</button></form>` : '<p class="hint">Akun ini hanya bisa melihat instrumen ini.</p>'}
    ${i.kind === 'crack' && rs.length > 1 ? '<div><p class="read" id="sh-read"></p><div class="rchart" id="sh-chart"></div></div>' : ''}
    <div class="btns">${at ? `<button class="btn" data-act="inst-nav" data-id="${esc(i.id)}">${icon('go', 18)}Navigasi ke sini</button>` : ''}${can && (canFix(ctx, i) || !at || i.z == null || !i.location) ? `<button type="button" class="btn" data-act="inst-edit" data-id="${esc(i.id)}">${icon('edit', 18)}${canFix(ctx, i) ? 'Ubah' : 'Isi posisi'}</button>` : ''}</div>
    ${rs.length ? `<details class="fold"${can ? '' : ' open'}><summary>Riwayat bacaan (${rs.length})</summary><ul class="list hist">${rs.slice(-15).reverse().map((r) => histRow(i, r, by(r), can)).join('')}</ul>${rs.length > 15 ? '<p class="hint">15 terakhir. Semuanya ada di halaman Data.</p>' : ''}</details>` : ''}`;
}

export async function sheetChart(ctx, id) { // the crack meter's chart in the window over the map: its last 30 readings
  const el = $('sh-chart'), d = el && await instData(ctx), i = d?.instruments.find((x) => x.id === id); if (!i || !el.isConnected) return;
  const rs = rowsFor(d, i).slice(-30); drawReadings(el, i, chartParts(i, rs, [], ''), (r) => { $('sh-read').innerHTML = readText(i, r); });
}
// the reading form comes alive: numbers of the chosen day are filled in, and the result shows while typing
export async function bindReading(ctx, form) {
  const d = await instData(ctx), i = d.instruments.find((x) => x.id === form.dataset.iid), rows = i ? rowsFor(d, i) : [], keys = FIELDS[form.dataset.kind].map(([k]) => k), btn = form.querySelector('[data-act=rd-save]');
  if (!i || !form.isConnected) return;
  const prev = () => rows.filter((r) => r.date < $('rd-date').value).pop(), put = (id, v) => { $(id).value = v == null ? '' : String(v).replace('.', ','); };
  // crack meter: the total since it was installed and the movement since the last reading, whichever is typed gives the other
  const pair = (id) => {
    const [, moved, k] = (i.kind === 'crack' && id.match(/^rd-(d?)([hv])$/)) || []; if (!k) return;
    const v = num($(id).value); put(moved ? `rd-${k}` : `rd-d${k}`, v == null || Number.isNaN(v) ? null : crackOther(prev()?.[k], moved ? { moved: v } : { total: v }));
  };
  const typed = {}; // what was typed stays when the date turns out to be another day without a reading
  const fill = () => {
    const r = rows.find((x) => x.date === $('rd-date').value), p = prev();
    if (i.kind === 'crack') { const days = p ? crackRows([{ ...p, vals: p }, { date: $('rd-date').value, vals: p }])[1].days : 0; $('rd-day').hidden = !p; $('rd-since').textContent = !p ? '' : days === 1 ? `Harian, sejak ${fmtDay(p.date)}` : `Gerak ${days} hari, sejak ${fmtDay(p.date)}`; }
    keys.forEach((k) => { if (r || !typed[k]) { delete typed[k]; put(`rd-${k}`, r?.[k]); } pair(typed[k] || `rd-${k}`); });
    btn.textContent = r ? `Ganti bacaan ${fmtDay(r.date)}` : 'Simpan bacaan'; calc();
  };
  const calc = () => { $('rd-calc').innerHTML = readingPreview(i, prev(), (k) => num($(`rd-${k}`).value)); };
  form.addEventListener('input', ({ target: { id } }) => { if (id === 'rd-date') return fill(); const k = keys.find((x) => id === `rd-${x}` || id === `rd-d${x}`); if (k) typed[k] = id; pair(id); calc(); }); $('rd-date').addEventListener('change', fill);
  form.addEventListener('submit', (e) => e.preventDefault()); fill();
}
// the same formulas as the export; prev = the reading before the chosen day
export function readingPreview(i, prev, get) {
  if (i.kind === 'gwl') {
    const depth = get('depth'); if (depth == null || Number.isNaN(depth)) return '';
    return `${i.z == null ? 'Elevasi belum diisi, muka air belum bisa dihitung' : `Muka air ${n2(i.z - depth)} mdpl`}${prev?.depth != null ? `, deviasi ${signed(prev.depth - depth)} m dari ${fmtDay(prev.date)}` : ''}`;
  }
  if (i.kind === 'crack') {
    const h = get('h'), v = get('v'); if ((h == null && v == null) || Number.isNaN(h) || Number.isNaN(v)) return '';
    const [r] = crackRows([...(prev ? [{ date: prev.date, vals: { h: prev.h, v: prev.v } }] : []), { date: $('rd-date').value, vals: { h: h ?? 0, v: v ?? 0 } }]).slice(-1), lv = levelInfo(r, i);
    return `Laju ${n2(r.rate)} cm/hari${r.days > 1 ? ` (rata-rata ${r.days} hari)` : ''}, total displacement ${n2(r.total)} cm. <b class="lv" style="--c:${lv.color}">${lv.label}</b>`;
  }
  return '';
}

const sentText = (what) => (navigator.onLine === false ? `${what} disimpan di HP, dikirim saat ada sinyal` : `${what} tersimpan`);
export async function saveReading(ctx, form) {
  const kind = form.dataset.kind, vals = {}, date = $('rd-date').value || today();
  for (const [k, label] of FIELDS[kind]) { const v = num($(`rd-${k}`).value); if (v == null || Number.isNaN(v)) { toast(v == null ? `Isi ${label}` : `${label} harus angka`); $(`rd-${k}`).focus(); return false; } vals[k] = v; }
  if (date > today()) { toast('Tanggalnya belum terjadi'); return false; }
  ctx.readq.reading({ instrument_id: form.dataset.iid, date, vals });
  const d = await instData(ctx), i = d.instruments.find((x) => x.id === form.dataset.iid), lv = i && levelOf(d, i);
  toast(lv ? `${i.id}: ${LEVELS[lv].label}` : sentText('Bacaan')); ctx.sync();
  return true;
}
export async function deleteReading(ctx, id, date) {
  if (!(await ask(`Hapus bacaan ${id} tanggal ${fmtDay(date)}?`, { ok: 'Hapus', danger: true }))) return false;
  ctx.readq.reading({ instrument_id: id, date, deleted: true }); toast('Bacaan dihapus'); ctx.sync();
  return true;
}

// ---------- rainfall: one number per pit per day ----------
export async function rainSheetHtml(ctx) {
  const pits = ctx.me.pits || PITS, last = JSON.parse(localStorage.getItem('gp_last') || '{}').pit;
  return `<div class="sheet-head">${badge('rain', '#0b62d6', true)}<div><b>Curah hujan</b><small>Satu angka per pit per hari</small></div><button class="ib" data-act="close" aria-label="Tutup">${icon('close')}</button></div>
    <form class="rain" id="rain"><div class="row2"><label class="field">Pit<select id="rn-pit">${pits.map((p) => `<option ${p === last ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label class="field">Tanggal<input type="date" id="rn-date" value="${today()}" max="${today()}"></label>
      <label class="field"><span>Curah hujan <small>mm</small></span><input id="rn-mm" inputmode="decimal" autocomplete="off"></label><label class="field"><span>Lama hujan <small>jam</small></span><input id="rn-h" inputmode="decimal" autocomplete="off"></label></div>
      <button type="button" class="btn primary" data-act="rn-save">Simpan curah hujan</button></form><ul class="list hist" id="rn-list"></ul>`;
}
export async function bindRain(ctx) {
  const d = await instData(ctx), form = $('rain'); if (!form) return;
  const fill = () => {
    const mine = d.rainfall.filter((r) => r.pit === $('rn-pit').value).sort((a, b) => b.date.localeCompare(a.date)), r = mine.find((x) => x.date === $('rn-date').value);
    $('rn-mm').value = String(r?.mm ?? '').replace('.', ','); $('rn-h').value = String(r?.hours ?? '').replace('.', ',');
    $('rn-list').innerHTML = mine.slice(0, 7).map((x) => `<li><span>${fmtDay(x.date)}</span><div><b>${n2(x.mm, 1)} mm</b><small>${x.hours ? `${n2(x.hours, 1)} jam` : ''}${x.pending ? ' belum terkirim' : ''}</small></div></li>`).join('');
  };
  form.addEventListener('submit', (e) => e.preventDefault()); $('rn-pit').addEventListener('change', fill); $('rn-date').addEventListener('change', fill); fill();
}
export async function saveRain(ctx) {
  const mm = num($('rn-mm').value), hours = num($('rn-h').value);
  if (mm == null || Number.isNaN(mm) || Number.isNaN(hours)) { toast(mm == null ? 'Isi curah hujan (0 kalau tidak hujan)' : 'Curah hujan dan jam harus angka'); return false; }
  ctx.readq.rain({ pit: $('rn-pit').value, date: $('rn-date').value || today(), mm, hours: hours ?? 0 });
  toast(sentText('Curah hujan')); ctx.sync();
  return true;
}

// ---------- admin: instruments from the owner's Excel as often as he likes, one table per kind, crack limits ----------
const byId = (a, b) => a.id.localeCompare(b.id, 'id', { numeric: true });
const names = (l, n = 6) => (l.length > n + 1 ? `${l.slice(0, n).join(', ')}, dan ${l.length - n} lainnya` : l.length > 1 ? `${l.slice(0, -1).join(', ')} dan ${l[l.length - 1]}` : l[0]);
export async function instrumenAdminHtml(ctx) {
  const [list, readings] = await Promise.all([ctx.api.instruments(), ctx.api.readings()]), who = ctx.names(), last = new Map();
  for (const r of readings) if (!(last.get(r.instrument_id)?.date > r.date)) last.set(r.instrument_id, r);
  const lim = (i, k) => (i.limits?.[k] || []).map((x) => String(x).replace('.', ',')).join('; '), limit = (i, k, what, eg) => `<td><input data-change="inst-lim" data-lim="${k}" data-id="${esc(i.id)}" value="${lim(i, k)}" placeholder="${eg}" autocomplete="off" aria-label="${what} ${esc(i.id)}: waspada, siaga, awas"></td>`;
  const cell = (i, f, what, v) => `<td class="num"><input data-change="inst-set" data-f="${f}" data-id="${esc(i.id)}" value="${esc(v)}" inputmode="${f === 'location' ? 'text' : 'decimal'}" autocomplete="off" aria-label="${what} ${esc(i.id)}"></td>`, plain = (v) => (v == null ? '' : String(Math.round(v * 1000) / 1000).replace('.', ','));
  const pick = (i, f, what, o, cur) => `<td><select data-change="inst-set" data-f="${f}" data-id="${esc(i.id)}" aria-label="${what} ${esc(i.id)}">${o.map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`).join('')}</select></td>`;
  const row = (i) => { const r = last.get(i.id); return `<tr><th scope="row"><span class="idc">${badge(i.kind, KIND_COLOR[i.kind], true)}<span>${esc(i.id)}${i.created_by ? `<small>oleh ${esc(who[i.created_by] || 'anggota')}</small>` : ''}</span></span></th>${pick(i, 'active', 'Status', [['1', 'Aktif'], ['0', 'Tidak aktif']], i.active === false ? '0' : '1')}${pick(i, 'pit', 'Pit', [...(PITS.includes(i.pit) ? [] : [[esc(i.pit || ''), esc(i.pit || '-')]]), ...PITS.map((p) => [p, p])], i.pit || '')}
      ${cell(i, 'e', 'Easting', plain(i.e))}${cell(i, 'n', 'Northing', plain(i.n))}${cell(i, 'z', 'Elevasi', plain(i.z))}${cell(i, 'location', 'Lokasi', i.location || '')}<td>${r ? `${fullDay(r.date)}<small>${valueText(i, r.vals)}</small>` : '–'}</td>${i.kind === 'crack' ? limit(i, 'rate', 'Batas laju', '1; 2; 5') + limit(i, 'total', 'Batas total', '10; 20; 30') : ''}
      <td class="act"><button class="ib" data-act="inst-del" data-id="${esc(i.id)}" aria-label="Hapus ${esc(i.id)}">${icon('trash', 18)}</button></td></tr>`; };
  const table = (k, l) => `<div class="tbl"><table class="t inst"><thead><tr><th scope="col">ID</th><th scope="col">Status</th><th scope="col">Pit</th><th scope="col">Easting</th><th scope="col">Northing</th><th scope="col">Elevasi</th><th scope="col">Lokasi</th><th scope="col">Bacaan terakhir</th>${k === 'crack' ? '<th scope="col">Batas laju, cm/hari</th><th scope="col">Batas total, cm</th>' : ''}<th scope="col"><span class="vh">Tindakan</span></th></tr></thead><tbody>${l.map(row).join('')}</tbody></table></div>`;
  const part = (k) => { const all = list.filter((i) => i.kind === k).sort(byId), l = all.filter((i) => i.active !== false), idle = all.filter((i) => i.active === false), open = document.querySelector(`details[data-idle="${k}"]`)?.open; return all.length ? `<h2>${KINDS[k]} <small>${l.length} aktif${idle.length ? `, ${idle.length} tidak aktif` : ''}</small></h2>${k === 'crack' ? '<p class="hint">Batas: tiga angka naik untuk waspada, siaga, awas, tersimpan begitu diketik. Kosong berarti tidak ada peringatan.</p>' : ''}
    ${l.length ? table(k, l) : ''}${idle.length ? `<details class="fold" data-idle="${k}"${open ? ' open' : ''}><summary>Tidak aktif (${idle.length})</summary>${table(k, idle)}</details>` : ''}` : ''; };
  return `<h1>Instrumen</h1>
    <p class="lead">Ambil langsung dari Excel GWL, debit drainhole, dan crack meter, atau tambah satu per satu. Anggota yang dicentang di Jenis dan izin juga bisa menambah dan mengisi bacaan dari lapangan.</p>
    <div class="btns"><label class="btn primary">${icon('table', 20)}Ambil dari Excel<input type="file" id="imp-file" ${window.Capacitor?.isNativePlatform?.() || matchMedia('(pointer: coarse)').matches ? '' : 'accept=".xlsx,.xlsm,.xls"'} multiple data-change="inst-file" class="vh"></label>${Object.entries(KINDS).map(([k, l]) => `<a class="btn" href="#/catat?type=${k}">Tambah ${l}</a>`).join('')}</div>
    <p class="hint">Isi tabel di bawah bisa langsung diubah, tersimpan begitu pindah kolom.</p>
    <p class="hint">Excel boleh beberapa berkas sekaligus, dan boleh diulang kapan saja: yang masuk hanya alat baru, bacaan baru, dan bacaan yang berubah.</p>
    <div id="imp-sum">${booksHtml()}</div><p class="msg" id="inst-msg" role="status"></p>
    ${['crack', 'gwl', 'drainhole'].map(part).join('') || '<p class="empty">Belum ada instrumen.</p>'}`;
}

let books = [], had = EMPTY; // the workbooks being looked at: { name, book, pit, apart, c: what they change }, and what the server had when they were opened
function compare(b) { // apart: instruments with one and the same place in Excel come in without a place, so that the field can fill it in
  const mine = { ...b.book, instruments: b.book.instruments.map((i) => ({ ...i, pit: b.pit })), rainfall: b.book.rainfall.map((r) => ({ ...r, pit: b.pit })) }; b.c = bookChanges(mine, had);
  const twin = new Set(b.c.twins.flat()); b.twins = [...b.c.fresh, ...b.c.placed].filter((i) => twin.has(i.id)).map((i) => i.id);
  if (b.apart) { b.c.fresh = b.c.fresh.map((i) => (twin.has(i.id) ? { ...i, e: null, n: null, z: null } : i)); b.c.placed = b.c.placed.filter((i) => !twin.has(i.id)); }
  return b;
}
const sum = (f) => books.reduce((n, b) => n + (b.c ? f(b.c) : 0), 0);
function booksHtml() {
  if (!books.length) return '';
  const one = (b, k) => {
    if (!b.book) return `<section class="panel"><h2>${esc(b.name)}</h2><p class="msg bad">${esc(b.error)}</p></section>`;
    const { c, book } = b, sk = book.skipped, where = (l) => esc(names(l.map((x) => `${x.id}${x.date ? ` ${fullDay(x.date)}` : ''}`), 4)), said = [
      c.moved.length && `Posisi ${esc(names(c.moved))} di Excel berbeda dengan di aplikasi. Yang dipakai tetap posisi di aplikasi.`, c.wrong.length && `${esc(names(c.wrong))} sudah terdaftar sebagai jenis alat lain, jadi dilewati.`,
      sk.other.length && `${sk.other.length} baris memakai ID alat lain, dibaca sebagai milik lembar tempatnya: ${where(sk.other)}.`, sk.dup.length && `${sk.dup.length} tanggal ditulis dua kali, dipakai baris yang terakhir: ${where(sk.dup)}.`, sk.undated.length && `${sk.undated.length} angka tanpa tanggal, dilewati: lembar ${where(sk.undated)}.`].filter(Boolean);
    return `<section class="panel" data-book="${k}"><div class="head"><div><h2>${KINDS[book.kind]}, ${book.instruments.length} alat</h2><p class="hint">${esc(b.name)}</p></div><label class="field">Pit<select data-change="imp-pit" data-k="${k}">${b.pit ? '' : '<option value="">Pilih pit</option>'}${PITS.map((p) => `<option ${p === b.pit ? 'selected' : ''}>${p}</option>`).join('')}</select></label></div>
      <dl class="cells">${[['Alat baru', c.fresh.length], ['Bacaan baru', c.add.length], ['Bacaan berubah', c.change.length], ['Sudah ada', c.same], ...(book.kind === 'crack' ? [] : [['Hari hujan baru', c.rain.length]])].map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl>
      ${b.twins.length ? `<label class="lrow twins"><input type="checkbox" data-change="imp-apart" data-k="${k}" ${b.apart ? 'checked' : ''}><span>Di Excel, koordinat ${b.twins.length} alat ini sama persis: ${esc(names(b.twins))}. Kosongkan dulu posisinya, supaya tidak bertumpuk di peta dan bisa diisi dari lapangan.</span></label>` : ''}
      ${said.length ? `<ul class="said">${said.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
      ${c.change.length ? `<details class="fold"><summary>Bacaan yang berubah, mengikuti Excel</summary><div class="tbl"><table class="t"><thead><tr><th scope="col">Tanggal</th><th scope="col">ID</th><th scope="col">Di aplikasi</th><th scope="col">Di Excel</th></tr></thead><tbody>${c.change.slice(0, 60).map((r) => `<tr><td>${fullDay(r.date)}</td><td>${esc(r.instrument_id)}</td><td>${valueText(book, r.was)}</td><td><b>${valueText(book, r.vals)}</b></td></tr>`).join('')}</tbody></table></div>${c.change.length > 60 ? `<p class="hint">60 dari ${c.change.length}.</p>` : ''}</details>` : ''}</section>`;
  };
  const inst = sum((c) => c.fresh.length + c.placed.length), read = sum((c) => c.add.length + c.change.length), rain = sum((c) => c.rain.length), what = names([inst && `${inst} alat`, read && `${read} bacaan`, rain && `${rain} hari hujan`].filter(Boolean)), open = books.some((b) => b.c && !b.pit);
  return `${books.map(one).join('')}${sum(() => 1) && !what ? '<p class="note">Isinya sudah ada semua di aplikasi, tidak ada yang perlu disimpan.</p>' : ''}
    <div class="btns">${what ? `<button class="btn primary" data-act="inst-import" ${open ? 'disabled' : ''}>${open ? 'Pilih pit dulu' : `Simpan ${what}`}</button>` : ''}<button class="btn" data-act="imp-close">${what ? 'Batal' : 'Tutup'}</button></div>`;
}
const drawBooks = () => { if ($('imp-sum')) $('imp-sum').innerHTML = booksHtml(); };
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
// One cell at a time, on top of what the server has now; one after the other, because two quick changes to one instrument would undo each other.
let patching = Promise.resolve();
const patchInst = (ctx, id, change) => (patching = patching.catch(() => {}).then(async () => {
  const i = (await ctx.api.instruments()).find((x) => x.id === id); if (!i) throw new Error(`${id} sudah tidak ada`);
  await ctx.api.saveInstrument({ ...i, ...(typeof change === 'function' ? change(i) : change) }); pullInst(ctx);
}));
// what was typed in a cell -> the value to keep, undefined when it cannot be one
function cellValue(f, raw) {
  const s = raw.trim(); if (f === 'active') return s === '1'; if (f === 'pit' || f === 'location') return s; if (!s) return null;
  if (f === 'z') { const v = num(s); return Number.isNaN(v) ? undefined : v; }
  return (f === 'e' ? numEN(s, '0')?.e : numEN('500000', s)?.n);
}
export const instrumenAdminChanges = {
  async 'inst-set'(ctx, el) {
    const { id, f } = el.dataset, v = cellValue(f, el.value), bad = (on) => el.setAttribute('aria-invalid', on);
    if (v === undefined) { bad(true); toast({ e: 'Easting harus 6 angka, dalam meter UTM', n: 'Northing dalam meter UTM' }[f] || 'Elevasi harus angka'); return el.focus(); }
    try { await patchInst(ctx, id, { [f]: v }); bad(false); } catch (e) { bad(true); throw e; } // marked: it is on the screen but not on the server
    toast(f === 'active' ? `${id} ${v ? 'aktif lagi' : 'jadi tidak aktif'}` : `${id} disimpan`);
    if (f === 'active' && el.isConnected) { const y = scrollY; await ctx.render(); scrollTo(0, y); }
  },
  async 'inst-file'(ctx, el) {
    const files = [...el.files]; el.value = ''; if (!files.length) return;
    $('imp-sum').innerHTML = '<p class="loading" role="status">Membaca Excel...</p>';
    const [instruments, readings, rainfall] = await Promise.all([ctx.api.instruments(), ctx.api.readings(), ctx.api.rainfall()]).catch((e) => { books = []; drawBooks(); throw e; }); had = { instruments, readings, rainfall }; books = [];
    for (const f of files) {
      try { const book = readInstrumentBook(new Uint8Array(await f.arrayBuffer()), ''); books.push(compare({ name: f.name, book, pit: pitOfFile(f.name, book), apart: true })); }
      catch (e) { books.push({ name: f.name, error: /dikenali/.test(e.message) ? e.message : 'Berkas ini tidak bisa dibaca. Simpan ulang di Excel, lalu coba lagi.' }); }
    }
    drawBooks();
  },
  'imp-pit'(ctx, el) { const b = books[el.dataset.k]; b.pit = el.value; compare(b); drawBooks(); },
  'imp-apart'(ctx, el) { const b = books[el.dataset.k]; b.apart = el.checked; compare(b); drawBooks(); },
  async 'inst-lim'(ctx, el) {
    const { id } = el.dataset, v = parseLimits(el.value); if (!v) { toast('Batas harus tiga angka yang naik: waspada; siaga; awas. Contoh 1; 2; 5'); return el.focus(); }
    await patchInst(ctx, id, (i) => ({ limits: { ...i.limits, [el.dataset.lim]: v } })); toast(v.length ? `Batas ${id} disimpan` : `Batas ${id} dikosongkan, tidak ada peringatan`);
  },
};
export const instrumenAdminActions = {
  'imp-close'() { books = []; drawBooks(); },
  async 'inst-import'(ctx) {
    const out = $('imp-sum'), all = books.filter((b) => b.c), inst = all.flatMap((b) => [...b.c.fresh.map((i) => ({ limits: {}, active: true, ...i })), ...b.c.placed]), read = all.flatMap((b) => [...b.c.add, ...b.c.change.map(({ was, ...r }) => r)]), rain = all.flatMap((b) => b.c.rain);
    const say = (t) => { out.innerHTML = `<p class="loading" role="status">${t}</p>`; }; let k = 0;
    try {
      for (const i of inst) { say(`Menyimpan alat ${++k} dari ${inst.length}...`); await ctx.api.saveInstrument(i); }
      k = 0; for (const part of chunks(read, 300)) { say(`Menyimpan bacaan ${k} dari ${read.length}...`); await ctx.api.saveReadings(part); k += part.length; }
      for (const part of chunks(rain, 300)) await ctx.api.saveRainfall(part);
    } catch (e) { out.innerHTML = `<p class="msg bad">${e.code === 'offline' ? 'Sinyal terputus' : esc(e.message || 'Gagal menyimpan')}. Ambil lagi Excel yang sama untuk melanjutkan: yang sudah masuk tidak dikirim dua kali.</p>`; books = []; return; }
    books = []; pullInst(ctx); await ctx.render(); toast(`Tersimpan: ${names([inst.length && `${inst.length} alat`, read.length && `${read.length} bacaan`, rain.length && `${rain.length} hari hujan`].filter(Boolean))}`);
  },
  async 'inst-del'(ctx, el) {
    if (!(await ask(`Hapus instrumen ${el.dataset.id}?`, { text: 'Semua bacaannya ikut terhapus dan tidak bisa dipulihkan.', ok: 'Hapus', danger: true }))) return;
    await ctx.api.deleteInstrument(el.dataset.id); toast('Dihapus'); pullInst(ctx); await ctx.render();
  },
};

// ---------- the chart of one instrument, the same on Live and on the Data page: rows are its readings from that day on ----------
export function chartParts(i, rows, rainfall, from) {
  const lim = i.limits || {}, known = rows.every((r) => r.elev != null), y = i.kind === 'crack' ? (r) => r.total : i.kind === 'drainhole' ? (r) => r.debit : known ? (r) => r.elev : (r) => (r.depth == null ? null : -r.depth);
  const levels = i.kind === 'crack' && Array.isArray(lim.total) ? lim.total.map((v, k) => ({ v, label: LEVELS[k + 1].label, color: LEVELS[k + 1].color })).filter((k) => k.v != null) : [];
  return {
    line: { title: i.kind === 'crack' ? 'Total pergerakan, cm' : i.kind === 'drainhole' ? 'Debit, L/detik' : known ? 'Muka air tanah, mdpl' : 'Kedalaman air dari permukaan, m', data: rows.map((r) => ({ date: r.date, v: y(r), r })).filter((p) => p.v != null), color: i.kind === 'crack' ? '#10263a' : KIND_COLOR[i.kind], zero: i.kind !== 'gwl', limits: levels },
    bars: i.kind === 'crack' ? { title: 'Pergerakan harian, cm/hari', height: 84, data: rows.map((r) => { const k = crackLevel({ rate: r.rate, total: 0 }, { rate: lim.rate }); return { date: r.date, v: r.rate, color: k ? LEVELS[k].color : '#8fa1ac' }; }) }
      : { title: `Hujan${i.pit ? ` Pit ${esc(i.pit)}` : ''}, mm`, data: rainfall.filter((h) => h.pit === i.pit && h.mm != null && h.date >= from).map((h) => ({ date: h.date, v: h.mm, color: '#7fa6c9' })) },
  };
}

const readText = (i, r) => `<b>${fullDay(r.date)}</b> ${i.kind === 'crack' ? `H ${n2(r.h)}, V ${n2(r.v)} cm, laju ${n2(r.rate)} cm/hari, total ${n2(r.total)} cm` : i.kind === 'gwl' ? [`Depth ${n2(r.depth)} m`, r.elev != null && `muka air ${n2(r.elev)} mdpl`, r.dev != null && `deviasi ${signed(r.dev)} m`, r.rain != null && `hujan ${n2(r.rain, 1)} mm`].filter(Boolean).join(', ') : [`Debit ${n2(r.debit)} L/detik`, r.rain != null && `hujan ${n2(r.rain, 1)} mm`].filter(Boolean).join(', ')}`;
// A crack meter's chart has switches: total, daily and trend, remembered on this device and the same on the map, Live and Data.
const PARTS = { total: 'Total', daily: 'Harian', trend: 'Tren' };
let parts = { total: true, daily: true, trend: true }; try { parts = { ...parts, ...JSON.parse(localStorage.getItem('gp_crack_chart')) }; } catch { /* the usual ones */ }
export function drawReadings(el, i, { line, bars }, onRead) {
  if (i.kind !== 'crack') return readingChart(el, line, bars, onRead);
  el.innerHTML = `<div class="geo-show" role="group" aria-label="Yang tampil di grafik">${Object.entries(PARTS).map(([k, t]) => `<label class="lname"><input type="checkbox" data-part="${k}"><span>${t}</span></label>`).join('')}</div><div></div><p class="hint"></p>`;
  const [box, chart, said] = el.children, draw = () => {
    for (const c of box.querySelectorAll('input')) c.checked = parts[c.dataset.part];
    readingChart(chart, line, bars, onRead, { line: parts.total, bars: parts.daily, trend: parts.trend });
    const a = fit(line.data), b = fit(bars.data), v = (x) => n2(Math.max(0, x));
    said.textContent = !parts.trend ? '' : !a ? 'Tren muncul setelah ada tiga bacaan.' : `Tren ${fullDay(line.data[0].date)} sampai ${fullDay(line.data[line.data.length - 1].date)}: ${[parts.total && `total ${signed(a.perDay)} cm/hari`, parts.daily && `harian dari ${v(b.from)} ke ${v(b.to)} cm/hari`].filter(Boolean).join(', ')}.`;
  };
  box.addEventListener('change', (e) => {
    const k = e.target.dataset.part; parts[k] = e.target.checked; if (!parts.total && !parts.daily) parts[k === 'total' ? 'daily' : 'total'] = true; // never an empty chart
    try { localStorage.setItem('gp_crack_chart', JSON.stringify(parts)); } catch { /* this session only */ } draw();
  });
  draw();
}

// ---------- Data page: as in his workbooks, first a resume with one row per instrument, then everything of the one that is picked ----------
const change = (v, water) => (v == null ? '–' : `<span class="${!water || Math.abs(v) < 0.005 ? '' : v > 0 ? 'fell' : 'rose'}">${Math.abs(v) < 0.005 ? '' : v > 0 ? '↓ ' : '↑ '}${n2(Math.abs(v))}</span>`); // his RESUME: ↓ the water went down, ↑ it rose
const th = (l, cls = '', more = '') => `<th scope="col"${cls ? ` class="${cls}"` : ''}${more}>${l}</th>`, group = (l, n, cls = '') => `<th scope="colgroup" class="grp${cls}" colspan="${n}">${l}</th>`, over = (l, cls = '') => th(l, cls, ' rowspan="2"');
const tag = (r, i) => { const x = levelInfo(r, i); return `<span class="lv" style="--c:${x.color}">${x.label}</span>`; }, num0 = (v, d) => `<td class="num">${n2(v, d) || '–'}</td>`, place = (i) => [i.e, i.n, i.z].map((v) => `<td class="num far">${n2(v) || '–'}</td>`).join(''); // far: not on a phone, it stands with the one that is opened
const RESUME = {
  gwl: { head: `${over('Hole ID')}${over('Pit', 'far')}${group('Pengukuran', 2, ' far')}${group('Koordinat', 3, ' far')}${group('Water depth, m', 3)}`, sub: `${th('Awal', 'far')}${th('Update', 'far')}${th('Easting', 'num far')}${th('Northing', 'num far')}${th('Elevasi', 'num far')}${th('Awal', 'num')}${th('Update', 'num')}${th('Deviasi', 'num')}`, cells: (i, a, b) => `${place(i)}${num0(a?.depth)}${num0(b?.depth)}<td class="num">${change(b && b.depth - a.depth, true)}</td>` },
  drainhole: { head: `${over('ID Hole')}${over('Pit', 'far')}${group('Pengukuran', 2, ' far')}${group('Koordinat', 3, ' far')}${group('Debit, liter/detik', 3)}`, sub: `${th('Awal', 'far')}${th('Update', 'far')}${th('Easting', 'num far')}${th('Northing', 'num far')}${th('Elevasi', 'num far')}${th('Awal', 'num')}${th('Update', 'num')}${th('Perubahan', 'num')}`, cells: (i, a, b) => `${place(i)}${num0(a?.debit)}${num0(b?.debit)}<td class="num">${b ? signed(b.debit - a.debit) : '–'}</td>` },
  crack: { head: `${over('ID')}${over('Pit', 'far')}${over('Lokasi', 'far')}${group('Pengukuran', 2, ' far')}${group('Field measurement, cm', 2, ' far')}${group('Total displacement', 2)}${over('Status')}`, sub: `${th('Awal', 'far')}${th('Update', 'far')}${th('Horizontal', 'num far')}${th('Vertikal', 'num far')}${th('Laju, cm/hari', 'num')}${th('Total, cm', 'num')}`, cells: (i, a, b) => `<td class="num far">${n2(b?.h) || '–'}</td><td class="num far">${n2(b?.v) || '–'}</td>${num0(b?.rate)}${num0(b?.total)}<td>${b ? tag(b, i) : '–'}</td>` },
};
const DETAIL = {
  gwl: { head: `${th('No', 'no num')}${th('Tanggal')}${th('Water depth, m', 'num')}${th('Elevasi muka air', 'num')}${th('Deviasi', 'num')}${th('Curah hujan, mm', 'num')}`, cells: (r) => `${num0(r.depth)}${num0(r.elev)}<td class="num">${signed(r.dev) || '–'}</td>${num0(r.rain, 1)}` },
  drainhole: { head: `${th('No', 'no num')}${th('Tanggal')}${th('Debit, liter/detik', 'num')}${th('Jam hujan', 'num')}${th('Curah hujan, mm', 'num')}`, cells: (r) => `${num0(r.debit)}${num0(r.hours, 1)}${num0(r.rain, 1)}` },
  crack: { head: `${over('No', 'no num')}${over('Tanggal')}${group('Field measurement, cm', 2)}${group('Pergerakan harian, cm', 2)}${group('Total displacement', 2)}${over('Status')}</tr><tr>${th('Horizontal', 'num')}${th('Vertikal', 'num')}${th('Δ H', 'num')}${th('Δ V', 'num')}${th('Laju, cm/hari', 'num')}${th('Total, cm', 'num')}`, cells: (r, i) => `${num0(r.h)}${num0(r.v)}${num0(r.dh)}${num0(r.dv)}${num0(r.rate)}${num0(r.total)}<td>${tag(r, i)}</td>` },
};
let shown = null; // the instrument on the Data page, for its chart
const hasStatus = (i, s) => !s || (i.active !== false) === (s === 'aktif'), idleTag = (i) => (i.active === false ? '<span class="tag">Tidak aktif</span>' : '');
const editBtn = (i, cls, text = '') => `<button type="button" class="${cls}" data-act="inst-edit" data-id="${esc(i.id)}"${text ? '' : ` aria-label="Ubah ${esc(i.id)}"`}>${icon('edit', 18)}${text}</button>`;
export async function instrumentTabHtml(ctx, kind, f) {
  const d = await instData(ctx), list = d.instruments.filter((i) => i.kind === kind && (!f.pit || i.pit === f.pit) && hasStatus(i, f.status)).sort((a, b) => (b.active !== false) - (a.active !== false) || byId(a, b)), ids = list.map((i) => i.id), pick = ids.includes(f.id) ? f.id : ids.length === 1 ? ids[0] : '';
  const rows = (i) => rowsFor(d, i).filter((r) => (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to)); shown = null; const can = (await ctx.types()).some((t) => t.code === kind && t.can_write), mine = (i) => can && (canFix(ctx, i) || i.e == null || i.n == null);
  if (!list.length) return { ids, pick, count: '', html: `<p class="empty">${f.status ? 'Tidak ada' : 'Belum ada'} ${KINDS[kind]}${f.status ? ` yang ${f.status}` : ''}${f.pit ? ` di Pit ${esc(f.pit)}` : ''}.</p>${ctx.me.role === 'admin' ? '<a class="btn" href="#/admin/instrumen">Ambil dari Excel</a>' : ''}` };
  if (!pick) {
    const t = RESUME[kind];
    return { ids, pick, count: `${list.length} alat`, html: `<div class="tbl"><table class="t pin"><thead><tr>${t.head}${can ? over('<span class="vh">Ubah</span>', 'far') : ''}</tr><tr>${t.sub}</tr></thead><tbody>${list.map((i) => { const rs = rows(i), a = rs[0], b = rs[rs.length - 1];
      return `<tr data-act="inst-pick" data-id="${esc(i.id)}"><th scope="row"><button type="button" class="idc" aria-label="Semua bacaan ${esc(i.id)}">${badge(i.kind, colorNow(d, i), true)}<span><b>${esc(i.id)}</b>${idleTag(i)}<small class="near">${b ? fullDay(b.date) : ''}</small></span></button></th><td class="far">${esc(i.pit || '–')}</td>${kind === 'crack' ? `<td class="place far">${esc(i.location || '–')}</td>` : ''}<td class="day far">${a ? fullDay(a.date) : '–'}</td><td class="day far">${b ? fullDay(b.date) : '–'}</td>${t.cells(i, a, b)}${can ? `<td class="act far">${mine(i) ? editBtn(i, 'ib') : ''}</td>` : ''}</tr>`; }).join('')}</tbody></table></div><p class="hint">Ketuk satu baris untuk grafik dan semua bacaannya.</p>` };
  }
  const i = list.find((x) => x.id === pick), rs = rows(i), t = DETAIL[kind], b = rs[rs.length - 1]; shown = { i, rs, rain: d.rainfall, from: f.from || rs[0]?.date };
  return { ids, pick, count: `${rs.length} bacaan`, html: `<div class="onehead">${badge(i.kind, colorNow(d, i), true)}<div><h2>${esc(i.id)} ${idleTag(i)}</h2><p class="hint">${[...new Set([KINDS[kind], i.pit && `Pit ${esc(i.pit)}`, esc(i.location || '')])].filter(Boolean).join(', ')}</p></div>${ids.length > 1 ? `<button type="button" class="link" data-act="inst-pick" data-id="">Semua ${KINDS[kind]}</button>` : ''}${mine(i) ? editBtn(i, 'btn small', 'Ubah') : ''}</div>
    <dl class="cells">${[['Easting', n2(i.e)], ['Northing', n2(i.n)], ['Elevasi', n2(i.z)], ['Awal', rs.length ? fullDay(rs[0].date) : ''], ['Update', b ? fullDay(b.date) : ''], ...(kind === 'crack' && b ? [['Status', tag(b, i)]] : [])].map(([l, v]) => `<div${l === 'Status' ? ' class="long"' : ''}><dt>${l}</dt><dd>${v || '–'}</dd></div>`).join('')}</dl>
    ${rs.length > 1 ? '<p class="read" id="inst-read" role="status"></p><div class="rchart" id="inst-chart"></div>' : ''}
    <div class="tbl"><table class="t pin"><thead><tr>${t.head}</tr></thead><tbody>${rs.map((r, k) => `<tr><td class="no num">${k + 1}</td><th scope="row" class="day">${fullDay(r.date)}</th>${t.cells(r, i)}</tr>`).reverse().join('')}</tbody></table></div>${rs.length ? '' : '<p class="empty">Belum ada bacaan untuk tanggal ini.</p>'}` };
}
export async function instrumentTabMounted() { // the numbers above the chart follow the date under the finger
  const el = $('inst-chart'); if (!el || !shown) return;
  const { i, rs, rain, from } = shown, { line, bars } = chartParts(i, rs, rain, from); if (line.data.length < 2) return el.remove();
  drawReadings(el, i, { line, bars }, (r) => { $('inst-read').innerHTML = readText(i, r); });
}
export async function exportInstruments(ctx, kind, f, ext) {
  const d = await instData(ctx), list = d.instruments.filter((i) => i.kind === kind && (!f.pit || i.pit === f.pit) && hasStatus(i, f.status) && (!f.id || i.id === f.id));
  const ids = new Set(list.map((i) => i.id)), readings = d.readings.filter((r) => ids.has(r.instrument_id) && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to));
  const name = `${{ gwl: 'Monitoring_GWL', drainhole: 'Monitoring_Debit_Drainhole', crack: 'Crack_Meter' }[kind]}${f.pit ? `_${f.pit}` : ''}_${today()}`;
  if (!list.length) return toast(`Belum ada ${KINDS[kind]} untuk diunduh`);
  if (ext === 'xlsx') return download(`${name}.xlsx`, new Blob([await writeInstrumentBook(kind, list, readings, d.rainfall)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  return download(`${name}.csv`, XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(longTable(kind, list, readings, d.rainfall))), 'text/csv');
}
