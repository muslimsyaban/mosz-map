// Instruments: the reading sheet, the list in Lapisan, rainfall, the admin page and the Data page tabs.
import { $, esc, toast, ask, num, today, dayOf, fmtDay, PITS } from '../ui.js';
import { gwlRows, crackRows, drainRows, crackLevel, crackOther, LEVELS, FIELDS, hasLimits, parseLimits } from '../instruments.js';
import { readInstrumentBook, writeInstrumentBook } from '../instrumentxl.js';
import { badge, icon } from '../icons.js';
import { download } from '../export.js';

export const KINDS = { gwl: 'GWL piezometer', drainhole: 'Debit drainhole', crack: 'Crack meter' };
export const KIND_COLOR = { gwl: '#2563eb', drainhole: '#0d9488', crack: '#64748b' };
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
      else if (i && row.fix) { const own = canFix(ctx, i); d.instruments[k] = { ...i, ...mark, ...Object.fromEntries(['e', 'n', 'z', 'location'].map((f) => [f, own ? row[f] : i[f] || row[f]])) }; }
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
const colorNow = (d, i) => { const lv = levelOf(d, i); return lv == null ? KIND_COLOR[i.kind] : LEVELS[lv].color; };

// map points: GWL blue, drainhole teal, crack meter by its warning level (grey while it has none)
export function instGeojson(d, fromUtm) {
  return { type: 'FeatureCollection', features: d.instruments.filter((i) => i.active !== false && i.e != null && i.n != null).map((i) => {
    const p = fromUtm(i.e, i.n);
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { iid: i.id, kind: i.kind, lbl: `lbl:${i.id}`, color: colorNow(d, i), level: levelOf(d, i) ?? -1, pending: !!i.pending } };
  }) };
}

export const valueText = (i, r) => (i.kind === 'gwl' ? `${n2(r.depth)} m` : i.kind === 'drainhole' ? `${n2(r.debit)} L/detik` : `H ${n2(r.h, 1)}, V ${n2(r.v, 1)} cm`);
// Lapisan > Instrumen: only what this member may see, by kind; a kind can be switched off on this device
export async function instrumentListHtml(ctx, off) {
  const d = await instData(ctx), kinds = (await ctx.types()).filter((t) => t.kind === 'instrumen'), now = today();
  const row = (i) => {
    const rs = rowsFor(d, i), last = rs[rs.length - 1], at = i.e != null && i.n != null, read = last?.date === now;
    return `<li class="${read ? 'read' : ''}" ${at ? `data-act="inst-fly" data-e="${i.e}" data-n="${i.n}"` : `data-act="inst-open"`} data-id="${esc(i.id)}" data-text="${esc(`${i.id} ${KINDS[i.kind]} ${i.pit || ''} ${i.location || ''}`.toLowerCase())}">
      ${badge(i.kind, colorNow(d, i), true)}<div><b>${esc(i.id)}</b> ${esc(i.pit || '')}<small>${last ? `${read ? 'Hari ini' : fmtDay(last.date)}: ${valueText(i, last)}` : 'Belum ada bacaan'}${at ? '' : ', belum ada koordinat'}${i.pending ? ', belum terkirim' : ''}</small></div>
      ${i.kind === 'crack' && last ? `<span class="tag lv" style="--c:${levelInfo(last, i).color}">${levelInfo(last, i).label}</span>` : ''}<button class="btn small" data-act="inst-open" data-id="${esc(i.id)}">Bacaan</button></li>`;
  };
  const write = kinds.filter((k) => k.can_write), rain = write.some((k) => k.code !== 'crack');
  return `<div class="ftab-head"><input id="list-q" class="search" type="search" placeholder="Cari ID, pit, atau lokasi" aria-label="Cari instrumen"></div>
    <label class="lrow due"><input type="checkbox" id="due"><span>Hanya yang belum dibaca hari ini</span></label>
    ${kinds.map((k) => { const list = d.instruments.filter((i) => i.kind === k.code && i.active !== false).sort((a, b) => a.id.localeCompare(b.id, 'id', { numeric: true })), done = list.filter((i) => d.readings.some((r) => r.instrument_id === i.id && r.date === now)).length;
      return `<label class="lrow inst-kind"><input type="checkbox" data-act="inst-vis" data-kind="${k.code}" ${off[k.code] ? '' : 'checked'} aria-label="Tampilkan ${esc(k.label)} di peta"><b>${esc(k.label)}</b><small>${list.length ? `${done} dari ${list.length} dibaca hari ini` : ''}</small></label>
      <ul class="list rows plist">${list.map(row).join('') || '<li class="empty">Belum ada instrumen</li>'}</ul>`; }).join('')}
    ${write.length ? `<div class="btns">${write.map((k) => `<button class="btn small" data-act="add-titik" data-type="${k.code}">Tambah ${esc(k.label)}</button>`).join('')}${rain ? '<button class="btn small" data-act="rain">Curah hujan</button>' : ''}</div>` : ''}`;
}

// ---------- the reading sheet ----------
// last readings over real time, with the crack meter's total limits as thin lines
function trend(i, rows) {
  const y = (r) => (i.kind === 'gwl' ? r.elev ?? -r.depth : i.kind === 'crack' ? r.total : r.debit), pts = rows.filter((r) => y(r) != null).slice(-30); if (pts.length < 2) return '';
  const W = 340, H = 92, L = 4, R = 46, T = 10, B = 18, t = (r) => Date.parse(r.date), t0 = t(pts[0]), t1 = t(pts[pts.length - 1]);
  const vs = pts.map(y), lims = i.kind === 'crack' && hasLimits(i.limits) ? (i.limits.total || []).map((v, k) => ({ v, c: LEVELS[k + 1].color })).filter((l) => l.v != null && l.v <= Math.max(...vs) * 1.6) : [];
  const lo = Math.min(...vs, ...(i.kind === 'gwl' ? [] : [0])), hi = Math.max(...vs, ...lims.map((l) => l.v)), k = hi - lo || 1;
  const X = (r) => L + ((t(r) - t0) / (t1 - t0 || 1)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / k) * (H - T - B), last = pts[pts.length - 1];
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tren ${pts.length} bacaan, ${fmtDay(pts[0].date)} sampai ${fmtDay(last.date)}">
    <path class="ax" d="M${L} ${H - B}H${W - R}"/>${lims.map((l) => `<path class="lim" d="M${L} ${Y(l.v).toFixed(1)}H${W - R}" stroke="${l.c}"/>`).join('')}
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
  const missing = [at ? '' : 'koordinat', i.z == null && i.kind === 'gwl' ? 'elevasi' : ''].filter(Boolean);
  return `<div class="sheet-head">${badge(i.kind, colorNow(d, i), true)}<div><b>${esc(i.id)}</b><small>${KINDS[i.kind]}, Pit ${esc(i.pit || '-')}${i.location ? `, ${esc(i.location)}` : ''}${i.pending ? ', belum terkirim' : ''}</small></div>${close}</div>
    ${missing.length ? `<p class="note">${missing.join(' dan ').replace(/^./, (c) => c.toUpperCase())} belum diisi${missing.includes('elevasi') ? ', jadi muka air belum bisa dihitung' : ''}. ${can ? `<a class="link" href="#/catat?iid=${encodeURIComponent(i.id)}">Isi sekarang</a>` : ''}</p>` : ''}
    ${last ? `<p class="hint">Bacaan terakhir ${last.date === today() ? 'hari ini' : fmtDay(last.date)}</p><dl class="cells">${lastCells(i, last)}</dl>${trend(i, rs)}` : '<p class="hint">Belum ada bacaan.</p>'}
    ${can ? `<form class="reading" data-iid="${esc(i.id)}" data-kind="${i.kind}"><div class="row2">
      <label class="field w2">Tanggal<input type="date" id="rd-date" value="${today()}" max="${today()}"></label>
      ${i.kind === 'crack' ? `<fieldset class="pair w2"><legend>Total sejak dipasang</legend><div class="row2">${inputs('crack', 'rd-')}</div></fieldset>
      <fieldset class="pair w2" id="rd-day"><legend id="rd-since"></legend><div class="row2">${inputs('crack', 'rd-d')}</div></fieldset>
      <p class="hint w2">Isi salah satu, yang lain terhitung sendiri.</p>` : inputs(i.kind, 'rd-')}</div>
      <p class="msg" id="rd-calc" role="status"></p>
      <button type="button" class="btn primary" data-act="rd-save">Simpan bacaan</button></form>` : '<p class="hint">Akun ini hanya bisa melihat instrumen ini.</p>'}
    <div class="btns">${at ? `<button class="btn" data-act="inst-nav" data-id="${esc(i.id)}">${icon('go', 18)}Navigasi ke sini</button>` : ''}${can && (canFix(ctx, i) || !at || i.z == null || !i.location) ? `<a class="btn" href="#/catat?iid=${encodeURIComponent(i.id)}">${canFix(ctx, i) ? 'Betulkan posisi' : 'Isi posisi'}</a>` : ''}</div>
    ${rs.length ? `<details class="fold"${can ? '' : ' open'}><summary>Riwayat bacaan (${rs.length})</summary><ul class="list hist">${rs.slice(-15).reverse().map((r) => histRow(i, r, by(r), can)).join('')}</ul>${rs.length > 15 ? '<p class="hint">15 terakhir. Semuanya ada di halaman Data.</p>' : ''}</details>` : ''}`;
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

// ---------- admin: instruments, import from the owner's Excel, crack limits ----------
let pendingBook = null;
export async function instrumenAdminHtml(ctx) {
  const [list, readings] = await Promise.all([ctx.api.instruments(), ctx.api.readings()]), names = ctx.names();
  const lastOf = (id) => readings.filter((r) => r.instrument_id === id).map((r) => r.date).sort().pop();
  const lim = (i, k) => (i.limits?.[k] || []).map((x) => String(x).replace('.', ',')).join('; ');
  return `<h1>Instrumen</h1>
    <p class="lead">GWL piezometer, debit drainhole, dan crack meter. Anggota yang dicentang di Jenis dan izin bisa mengisi bacaan dan menambah instrumen sendiri dari lapangan.</p>
    <div class="btns">${Object.entries(KINDS).map(([k, l]) => `<a class="btn" href="#/catat?type=${k}">Tambah ${l}</a>`).join('')}</div>
    <details class="fold"><summary>Impor dari Excel lama, sekali saja, beserta riwayat bacaan</summary>
      <div class="filters"><label>Pit<select id="imp-pit">${PITS.map((p) => `<option>${p}</option>`).join('')}</select></label>
      <label class="btn">Pilih file Excel<input type="file" id="imp-file" accept=".xlsx,.xlsm,.xls" data-change="inst-file" hidden></label></div>
      <div id="imp-sum"></div></details>
    <p class="msg" id="inst-msg" role="status"></p>
    <div class="tbl"><table class="t" style="min-width:940px"><thead><tr><th scope="col">ID</th><th scope="col">Pit</th><th scope="col" class="num">Easting</th><th scope="col" class="num">Northing</th><th scope="col" class="num">Z</th><th scope="col">Bacaan terakhir</th><th scope="col">Batas laju, cm/hari</th><th scope="col">Batas total, cm</th><th scope="col"><span class="vh">Tindakan</span></th></tr></thead><tbody>
    ${list.map((i) => `<tr><th scope="row"><span class="idc">${badge(i.kind, KIND_COLOR[i.kind], true)}<span>${esc(i.id)}<small>${KINDS[i.kind]}${i.created_by ? `, oleh ${esc(names[i.created_by] || 'anggota')}` : ''}</small></span></span></th><td>${esc(i.pit || '')}</td><td class="num">${n2(i.e, 1)}</td><td class="num">${n2(i.n, 1)}</td><td class="num">${n2(i.z)}</td><td>${lastOf(i.id) ? fmtDay(lastOf(i.id)) : '–'}</td>
      ${i.kind === 'crack' ? `<td><input data-lim="rate" data-id="${esc(i.id)}" value="${lim(i, 'rate')}" placeholder="1; 2; 5" aria-label="Batas laju ${esc(i.id)}: waspada, siaga, awas"></td><td><input data-lim="total" data-id="${esc(i.id)}" value="${lim(i, 'total')}" placeholder="10; 20; 30" aria-label="Batas total ${esc(i.id)}: waspada, siaga, awas"></td>` : '<td></td><td></td>'}
      <td class="act">${i.kind === 'crack' ? `<button class="btn small" data-act="inst-lim" data-id="${esc(i.id)}">Simpan batas</button>` : ''}<a class="ib" href="#/catat?iid=${encodeURIComponent(i.id)}" aria-label="Betulkan posisi ${esc(i.id)}">${icon('edit', 18)}</a><button class="ib" data-act="inst-del" data-id="${esc(i.id)}" aria-label="Hapus ${esc(i.id)}">${icon('trash', 18)}</button></td></tr>`).join('') || '<tr><td colspan="9" class="empty">Belum ada instrumen. Impor dari Excel, atau tambah satu.</td></tr>'}
    </tbody></table></div><p class="hint">Batas crack meter: tiga angka naik untuk waspada, siaga, awas. Kosong berarti tidak ada peringatan.</p>`;
}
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
  async 'inst-lim'(ctx, el) {
    const i = (await ctx.api.instruments()).find((x) => x.id === el.dataset.id); if (!i) return;
    const get = (k) => parseLimits(document.querySelector(`[data-lim="${k}"][data-id="${CSS.escape(i.id)}"]`).value), rate = get('rate'), total = get('total');
    if (!rate || !total) return toast('Batas harus angka yang naik: waspada; siaga; awas. Contoh 1; 2; 5');
    await ctx.api.saveInstrument({ ...i, limits: { rate, total } }); toast(rate.length || total.length ? `Batas ${i.id} disimpan` : `Batas ${i.id} dikosongkan, tidak ada peringatan`); await ctx.render();
  },
  async 'inst-del'(ctx, el) {
    if (!(await ask(`Hapus instrumen ${el.dataset.id}?`, { text: 'Semua bacaannya ikut terhapus dan tidak bisa dipulihkan.', ok: 'Hapus', danger: true }))) return;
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
    : [r.date, i.id, n2(r.h, 1), n2(r.v, 1), n2(r.dh), n2(r.dv), n2(r.rate), n2(r.total), levelInfo(r, i).label]);
  return { ids, pick, count: rows.length, html: `${pick && rows.length > 1 ? `<figure class="chart">${trend(rows[0].i, rows.map((x) => x.r))}</figure>` : ''}
    <div class="tbl"><table class="t" style="min-width:760px"><thead><tr>${H.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.slice().sort((a, b) => b.r.date.localeCompare(a.r.date) || a.i.id.localeCompare(b.i.id, 'id', { numeric: true })).map((x) => `<tr>${cells(x).map((c, k) => (k === 1 ? `<th scope="row">${esc(c)}</th>` : `<td${k > 1 ? ' class="num"' : ''}>${esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>
    ${rows.length ? '' : '<p class="hint" style="padding:12px">Belum ada bacaan untuk filter ini.</p>'}</div>` };
}
export async function exportInstruments(ctx, kind, f, ext) {
  const d = await instData(ctx), list = d.instruments.filter((i) => i.kind === kind && (!f.pit || i.pit === f.pit) && (!f.id || i.id === f.id));
  const ids = new Set(list.map((i) => i.id)), readings = d.readings.filter((r) => ids.has(r.instrument_id) && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to));
  const name = `${{ gwl: 'Monitoring_GWL', drainhole: 'Monitoring_Debit_Drainhole', crack: 'Crack_Meter' }[kind]}_${today()}`;
  if (ext === 'xlsx') return download(`${name}.xlsx`, new Blob([writeInstrumentBook(kind, list, readings, d.rainfall)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const wb = XLSX.read(writeInstrumentBook(kind, list, readings, d.rainfall), { type: 'array' }); // CSV = the long table (Query1 / RAW / every crack sheet's rows)
  const first = wb.Sheets[wb.SheetNames[0]];
  return download(`${name}.csv`, XLSX.utils.sheet_to_csv(kind === 'crack' ? XLSX.utils.aoa_to_sheet(wb.SheetNames.flatMap((s) => XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1 }).slice(7).map((r) => [s, ...r]))) : first), 'text/csv');
}
