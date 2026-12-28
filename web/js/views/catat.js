// One form for everything recorded in the field: a new point, a line just drawn, a new instrument with its first reading,
// and correcting any of them later.   #/catat?e=&n=&type=   ?garis&type=   ?id=<point, line, track>   ?iid=<instrument>
// Something tapped on the map is corrected in the window over that map (formSheet), everything else on a page of its own.
import { $, esc, setBar, toast, ask, num, numEN, today, PITS, READONLY } from '../ui.js';
import { toUtm50, toUtm, fromUtm, fromUtm50, zoneOf, zoneName } from '../utm.js';
import { watchPosition } from '../gps.js';
import { badge, icon } from '../icons.js';
import { TYPE_COLORS, STYLE, styleOf } from '../maplayers.js';
import { FIELDS, nextId, borrowedLimits, groupOff } from '../instruments.js';
import { instData, pullInst, KIND_COLOR, canFix } from './instrumen.js';
import { updateLocalTrack, deleteLocalTrack } from './track.js';
import { listSurfaces } from '../tilestore.js';
import { surfaceZ } from '../surfacemap.js';
import { pickPhoto, queuePhotos } from './foto.js';
import { liveMap, sheet, sheetHead, mark, layerState, saveLayers } from './mapview.js';

const LAST = 'gp_last', DRAFT = 'gp_draft_line';
const json = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
let F = null; // the form on screen: { f, inst, line, types, insts, title, busy, stopGps, after }. after(gone): it stands in the window; what comes there when it is done

const colorOf = (t) => KIND_COLOR[t] || TYPE_COLORS[t] || '#4b5f6b';
const opt = (o, cur) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${String(k) === String(cur) ? 'selected' : ''}>${l}</option>`).join('');
const typeNow = () => F.types.find((t) => t.code === ($('type')?.value || F.f?.type_code || F.inst?.kind));

function fieldInput(f, v = '') {
  const label = `${esc(f.label)}${f.unit ? ` <small>${esc(f.unit)}</small>` : ''}`;
  if (f.type === 'choice') return `<label class="field"><span>${label}</span><select data-attr="${f.key}">${['', ...f.options].map((o) => `<option ${o === String(v) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
  return `<label class="field${f.type === 'number' ? '' : ' w2'}"><span>${label}</span><input data-attr="${f.key}" ${f.type === 'number' ? 'inputmode="decimal" data-num' : ''} value="${esc(String(v).replace('.', f.type === 'number' ? ',' : '.'))}"></label>`;
}
// colour and symbol (or thickness and dash), the same choices for every kind of point, line and track
function lookHtml(f, code, line) {
  const s = styleOf(f || { type_code: code }), own = f?.attrs?.style?.color ? s.color : '';
  return `<details class="fold"><summary>Warna dan ${line ? 'garis' : 'simbol'} di peta</summary>
    <fieldset class="swatches"><legend>Warna</legend>
      <label class="sw"><input type="radio" name="fe-color" value="" ${own ? '' : 'checked'} aria-label="Warna bawaan jenis"><span style="background:${colorOf(code)}">B</span></label>
      ${STYLE.colors.map((c) => `<label class="sw"><input type="radio" name="fe-color" value="${c}" ${c === own ? 'checked' : ''} aria-label="Warna ${c}"><span style="background:${c}"></span></label>`).join('')}</fieldset>
    ${line ? `<div class="row2"><label class="field">Tebal<select id="fe-w">${opt(STYLE.widths, s.w)}</select></label><label class="field">Garis<select id="fe-dash">${opt(STYLE.dashes, s.dash)}</select></label></div>`
    : `<label class="field">Simbol<select id="fe-sym">${opt(STYLE.symbols, s.sym)}</select></label>`}
    <p class="hint">B = warna bawaan jenis. Tim melihat warna dan simbol yang sama.</p></details>`;
}

const asked = () => new URLSearchParams(location.hash.split('?')[1] || '');
export const catatView = (ctx) => formHtml(ctx, asked(), setBar);
export async function formSheet(ctx, q, after) {
  const html = await formHtml(ctx, new URLSearchParams(q)); if (!F) return toast('Data ini sudah tidak ada di HP ini');
  F.after = after; sheet(`${sheetHead(esc(F.title), '', '', 'edit-back')}${html}`, false, liveMap() ? 'mid' : ''); // half the screen where there is a map to look at
  await catatMounted(ctx);
}
async function formHtml(ctx, q, bar) { // bar: the page's own title and way back; in the window there is none
  F?.stopGps?.(); F = null;
  if (READONLY.includes(ctx.me.role)) { bar?.('Catat titik', '#/peta'); return '<div class="narrow"><p class="lead">Akun ini hanya untuk melihat data.</p><a class="btn" href="#/data">Buka data</a></div>'; }
  const all = await ctx.types(), insts = all.some((t) => t.kind === 'instrumen') ? (await instData(ctx)).instruments : [];
  const f = q.get('id') ? ctx.feature(q.get('id')) : null, inst = q.get('iid') ? insts.find((i) => i.id === q.get('iid')) : null;
  if ((q.get('id') && !f) || (q.get('iid') && !inst)) { bar?.('Ubah', '#/peta'); return '<div class="narrow"><h1>Data tidak ada di HP ini</h1><p class="lead">Mungkin sudah dihapus, atau belum terunduh. Buka peta saat ada sinyal, lalu coba lagi.</p><a class="btn" href="#/peta">Kembali ke peta</a></div>'; }
  const line = q.has('garis') || f?.geom.type === 'LineString', kind = line ? 'garis' : 'titik', last = json(LAST) || {};
  const types = all.filter((t) => (t.can_write && (t.kind === kind || (!f && !line && t.kind === 'instrumen'))) || t.code === (f?.type_code || inst?.kind));
  F = { f, inst, line, types, insts, draft: q.has('garis') ? json(DRAFT) : null };
  if (q.has('garis') && !(F.draft?.length > 1)) { bar?.('Simpan garis', '#/peta'); return '<div class="narrow"><h1>Belum ada garis</h1><p class="lead">Gambar garisnya dulu di peta.</p><a class="btn primary" href="#/garis">Gambar garis</a></div>'; }
  const code = f?.type_code || inst?.kind || [q.get('type'), last[kind]].find((c) => types.some((t) => t.code === c)) || types[0]?.code;
  const title = f ? `Ubah ${f.name || 'titik'}` : inst ? `Ubah ${inst.id}` : line ? 'Simpan garis' : 'Catat titik';
  F.title = title; bar?.(title, q.has('garis') ? `#/garis${q.get('type') ? `?type=${q.get('type')}` : ''}` : '#/peta');
  if (!types.length) return '<div class="narrow"><h1>Belum ada izin mengisi</h1><p class="lead">Minta admin mencentang jenis titik untuk akun Anda.</p></div>';
  const pits = ctx.me.pits || PITS, pit = f?.pit || inst?.pit || (pits.includes(last.pit) ? last.pit : pits[0]), own = !inst || canFix(ctx, inst);
  const group = (k, l) => { const ts = types.filter((t) => t.kind === k); return ts.length ? `<optgroup label="${l}">${ts.map((t) => `<option value="${t.code}" ${t.code === code ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</optgroup>` : ''; };
  const lock = (v) => (own || v == null || v === '' ? '' : 'readonly');
  return `<div class="${bar ? 'narrow ' : ''}form">
    ${bar ? `<h1 class="vh">${esc(title)}</h1>` : ''}
    ${f?.local || inst ? '' : `<div class="typ"><span id="type-mk"></span><label class="field">Jenis<select id="type">${line ? group('garis', 'Garis') : `${group('titik', 'Titik')}${group('instrumen', 'Instrumen baru')}`}</select></label></div>`}
    ${inst ? `<p class="hint">${own ? 'Bacaan yang sudah ada tidak berubah.' : 'Posisi yang sudah terisi hanya bisa diubah pembuatnya, supervisor, atau admin. Yang masih kosong boleh Anda isi.'}</p>` : `<label class="field"><span id="name-l">Nama</span><input id="name" maxlength="60" value="${esc(f?.name || '')}" autocomplete="off"></label>
    <p class="msg" id="name-msg"></p>`}
    ${f?.local || inst ? '' : `<label class="field">Pit<select id="pit">${pits.map((p) => `<option ${p === pit ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>`}
    ${line ? '' : `<fieldset class="pos"><legend>Posisi <small class="zone">50N</small></legend>
      <div class="row2"><label class="field">Easting<input id="e" inputmode="decimal" autocomplete="off" ${lock(inst?.e)}></label><label class="field">Northing<input id="n" inputmode="decimal" autocomplete="off" ${lock(inst?.n)}></label></div>
      <label class="field"><span>Elevasi <small>mdpl, boleh kosong</small></span><input id="z" inputmode="decimal" autocomplete="off" value="${esc(String((f || inst)?.z ?? '').replace('.', ','))}" ${lock(inst?.z)}></label>
      <p class="hint" id="z-eom"></p>
      <div class="btns"><button type="button" class="btn small" data-act="gps">${icon('follow', 19)}Ambil lokasi</button>${f || inst ? '<button type="button" class="btn small" data-act="centre">Dari tanda + di peta</button>' : ''}</div>
      <p class="msg" id="gps-msg" role="status"></p></fieldset>`}
    <div id="fields"></div>
    ${f?.local ? '' : `<label class="field"><span id="note-l">Catatan</span><textarea id="note" rows="2" ${lock(inst?.location)}>${esc(f?.note || inst?.location || '')}</textarea></label>`}
    ${inst && own && !ctx.readq.all().some((x) => x.key === `i|${inst.id}` && !x.row.fix) ? `<label class="field">Status<select id="active">${opt({ 1: 'Aktif', 0: 'Tidak aktif' }, inst.active === false ? 0 : 1)}</select><small>Yang tidak aktif disembunyikan dari peta dan Live, bacaannya tetap ada.</small></label>` : ''}
    ${inst || f?.local ? '' : `<label class="lname prio" id="prio-row"><input type="checkbox" id="prio" ${f?.attrs?.prioritas ? 'checked' : ''}><span><b>Prioritas</b><small>Ditandai merah di peta dan Live, fotonya langsung dikirim ke server</small></span></label>`}
    ${inst ? '' : `<div id="look">${lookHtml(f, code, line)}</div>`}
    <div class="save"><button type="button" class="btn primary big-btn" data-act="save">Simpan</button>${f?.local || inst ? '' : `<button type="button" class="btn big-btn" id="save-photo" data-act="save-photo" aria-label="Simpan lalu ambil foto">${icon('foto', 22)}Foto</button>`}${f?.local && all.some((t) => t.code === 'track' && t.can_write) ? '<button type="button" class="btn" data-act="to-server">Kirim ke server</button>' : ''}${f || (inst && inst.created_by === ctx.me.member_id) ? '<button type="button" class="btn danger" data-act="remove">Hapus</button>' : ''}</div>
  </div>`;
}

// the form shows and takes the zone the position lies in; the server always gets 50N metres
let zone = { zone: 50, south: false };
function fillEN(e, n, still) {
  const p = fromUtm50(e, n); zone = zoneOf(p.lat, p.lon);
  const u = zoneName(zone) === '50N' ? { e, n } : toUtm(p.lat, p.lon, zone);
  if (!$('e').readOnly) $('e').value = u.e.toFixed(1).replace('.', ','); if (!$('n').readOnly) $('n').value = u.n.toFixed(1).replace('.', ',');
  document.querySelectorAll('.zone').forEach((el) => { el.textContent = zoneName(zone); });
  if (F.after) mark([e, n], still); // over the map the ring shows where that is
  showEom();
}
function readEN() {
  const p = numEN($('e').value, $('n').value); if (!p || zoneName(zone) === '50N') return p;
  const g = fromUtm(p.e, p.n, zone), u = toUtm50(g.lat, g.lon); return { e: Math.round(u.e * 100) / 100, n: Math.round(u.n * 100) / 100 };
}
// the surveyed surface under the point is closer to the truth than the phone's own altitude: offered, never filled in by itself
let eomTurn = 0;
async function showEom() {
  const out = $('z-eom'), p = out && readEN(), turn = ++eomTurn; if (!out) return;
  let z = null; try { z = p && !$('z').readOnly ? await surfaceZ(await listSurfaces(), p.e, p.n) : null; } catch { /* storage busy */ }
  if (turn !== eomTurn || !$('z-eom')) return;
  out.innerHTML = z == null ? '' : `EOM di titik ini ${z.toFixed(1).replace('.', ',')}. <button type="button" class="link" data-act="z-eom" data-z="${z.toFixed(1)}">Pakai</button>`;
}

export async function catatMounted(ctx) {
  zone = { zone: 50, south: false };
  if (!F || !$('fields')) return;
  const { f, inst } = F, q = asked(); // from the map: GPS or map centre
  const at = f?.geom.type === 'Point' ? f.geom.coordinates : inst?.e != null ? [inst.e, inst.n] : q.get('e') && q.get('n') ? [Number(q.get('e')), Number(q.get('n'))] : null;
  if (at && $('e')) fillEN(at[0], at[1]);
  for (const id of ['e', 'n']) $(id)?.addEventListener('input', () => { F.stopGps?.(); showEom(); }); // a typed number is not overwritten by the next GPS fix
  $('type')?.addEventListener('change', drawFields); $('pit')?.addEventListener('change', drawPit);
  drawFields();
}
// what changes with the type: symbol, name or ID, its own fields, and for an instrument the first reading
function drawFields() {
  const t = typeNow(); if (!t || !F) return;
  const isInst = t.kind === 'instrumen', f = F.f;
  if ($('type-mk')) $('type-mk').innerHTML = badge(t.code, f && !isInst ? styleOf({ ...f, type_code: t.code }).color : colorOf(t.code), isInst);
  if (F.inst || f?.local) return;
  $('name-l').innerHTML = isInst ? 'ID instrumen' : 'Nama <small>kosongkan untuk nomor otomatis</small>';
  $('name').placeholder = `contoh ${t.prefix}-04`; $('name').autocapitalize = isInst ? 'characters' : 'sentences'; $('name-msg').textContent = '';
  $('note-l').textContent = isInst ? 'Lokasi atau keterangan' : 'Catatan';
  for (const id of ['look', 'prio-row']) if ($(id)) $(id).hidden = isInst;
  const cam = $('save-photo'), first = t.code === 'foto' && !f; // for "Foto saja" the camera is the main thing
  if (cam) { cam.hidden = isInst; cam.classList.toggle('primary', first); document.querySelector('.save [data-act=save]').classList.toggle('primary', !first); }
  if (!isInst) { $('fields').innerHTML = (t.fields || []).map((x) => fieldInput(x, f?.attrs?.[x.key] ?? '')).join(''); return; }
  $('fields').innerHTML = `<fieldset class="pos w2"><legend>Bacaan pertama <small>boleh dikosongkan</small></legend><div class="row2">
    <label class="field w2">Tanggal<input type="date" id="fr-date" value="${today()}" max="${today()}"></label>
    ${FIELDS[t.code].map(([k, label, unit], _, all) => `<label class="field${all.length === 1 ? ' w2' : ''}"><span>${label} <small>${unit}</small></span><input id="fr-${k}" inputmode="decimal" autocomplete="off"></label>`).join('')}</div></fieldset>
    ${t.code === 'crack' ? '<p class="hint w2" id="lim-hint"></p>' : t.code === 'gwl' ? '<p class="hint w2">Elevasi pipa dipakai untuk menghitung muka air. Kalau belum diukur, bisa diisi belakangan.</p>' : ''}`;
  drawPit();
}
// what a new instrument takes from its pit: the next ID, and a crack meter's limits (what was typed already stays)
function drawPit() {
  const t = typeNow(), pit = $('pit')?.value; if (!F || t?.kind !== 'instrumen' || F.inst) return;
  const next = nextId(F.insts, t.code, pit);
  $('name').placeholder = `contoh ${next || `${t.prefix}_${new Date().getFullYear() % 100}_01`}`;
  $('name-msg').innerHTML = next ? `<button type="button" class="link" data-act="id-next" data-id="${esc(next)}">Pakai ${esc(next)}</button>` : '';
  if (!$('lim-hint')) return;
  const lim = borrowedLimits(F.insts, pit), l = (k) => (lim.limits[k] || []).map((x) => String(x).replace('.', ',')).join(', ') || '-';
  $('lim-hint').textContent = lim ? `Batas waspada, siaga, awas mengikuti ${lim.from}: laju ${l('rate')} cm/hari, total ${l('total')} cm. Admin bisa mengubahnya.` : 'Belum ada batas waspada, siaga, awas. Tanpa itu tidak ada peringatan; minta admin mengisinya di halaman Instrumen.';
}

const leave = (ctx, text, gone) => { F.stopGps?.(); toast(text); if (F.after) return F.after(gone); ctx.back('#/peta', /^#\/(garis|catat)/); }; // back to where it started, not to the drawing screen or an older form
const savedText = (ctx) => (navigator.onLine === false ? 'Tersimpan di HP, dikirim saat ada sinyal' : 'Tersimpan');
export const catatActions = {
  gps() {
    const msg = $('gps-msg'); F.stopGps?.(); msg.textContent = 'Mencari GPS...';
    let best = null, stop = () => {}, timer = null; // declared first: the error callback can fire before watchPosition returns
    const end = (text) => { F.stopGps = null; stop(); clearTimeout(timer); const m = $('gps-msg'); if (m && text) m.textContent = text; };
    F.stopGps = () => end('');
    const acc = () => `Akurasi GPS ±${Math.round(best.acc)} m`;
    stop = watchPosition((f) => {
      if (!$('gps-msg')) return end('');
      if (Date.now() - f.t > 20000 || (best && f.acc >= best.acc)) return; // Android first hands over its last known position, maybe hours old
      best = f; const u = toUtm50(f.lat, f.lon); fillEN(u.e, u.n);
      if (f.acc <= 5) end(acc()); else msg.textContent = `${acc()}, menunggu yang lebih teliti...`;
    }, (err) => { if (err?.code !== 3) end(err?.code === 1 ? 'Izin lokasi ditolak. Isi E dan N manual, atau izinkan lokasi di pengaturan HP.' : 'GPS tidak tersedia, isi E dan N manual'); });
    if (!F.stopGps) stop(); // failed at once: stop was not assigned yet inside end()
    else timer = setTimeout(() => end(best ? `${acc()}, terbaik dalam 30 detik` : 'GPS tidak tersedia, isi E dan N manual'), 30000);
  },
  centre() { F.stopGps?.(); const v = liveMap()?.getCenter().wrap().toArray() || json('gp_view')?.center; if (!v) return toast('Buka peta dulu'); const u = toUtm50(v[1], v[0]); fillEN(u.e, u.n, true); },
  'edit-back'() { F.stopGps?.(); return F.after(); },
  'z-eom'(ctx, el) { $('z').value = el.dataset.z.replace('.', ','); },
  'id-next'(ctx, el) { $('name').value = el.dataset.id; },
  'save-photo': (ctx, el) => catatActions.save(ctx, el, true),
  async save(ctx, el, photo) {
    if (!F || F.busy) return; // a second tap must not save it twice
    const { f, inst, line } = F, t = typeNow(), name = $('name')?.value.trim() || '';
    let geom = f?.geom || null, z = f?.z ?? null;
    if ($('e')) {
      const p = readEN();
      if (!p) { toast(!$('e').value && !$('n').value ? 'Isi posisi, atau tekan Ambil lokasi' : 'Easting harus 6 angka, dan Northing diisi'); return $('e').focus(); }
      z = num($('z').value); if (Number.isNaN(z)) { toast('Elevasi harus angka'); return $('z').focus(); }
      geom = { type: 'Point', coordinates: [p.e, p.n] };
    } else if (F.draft) geom = { type: 'LineString', coordinates: F.draft };
    if (inst || t.kind === 'instrumen') return saveInstrument(ctx, t, name, geom.coordinates, z);

    const color = document.querySelector('[name=fe-color]:checked')?.value || '', pick = (id, plain) => ($(id) && $(id).value !== plain ? $(id).value : null);
    const style = { ...(color ? { color } : {}), ...(line ? { width: Number($('fe-w').value), dash: $('fe-dash').value } : pick('fe-sym', 'circle') ? { symbol: $('fe-sym').value } : {}) };
    if (f?.local) { F.busy = true; updateLocalTrack(f.id, { name: name || f.name, style }); return leave(ctx, 'Tersimpan di HP'); }
    const attrs = { ...f?.attrs, style }; let bad = null; if (!Object.keys(style).length) delete attrs.style;
    for (const x of f && f.type_code !== t.code ? F.types.find((y) => y.code === f.type_code)?.fields || [] : []) delete attrs[x.key]; // answers of the old type
    document.querySelectorAll('[data-attr]').forEach((el) => {
      const v = 'num' in el.dataset ? num(el.value) : el.value.trim();
      if (Number.isNaN(v)) bad ||= el; else if (v === '' || v === null) delete attrs[el.dataset.attr]; else attrs[el.dataset.attr] = v;
    });
    if (bad) { toast('Isian ini harus angka'); return bad.focus(); }
    if ($('prio').checked) attrs.prioritas = true; else delete attrs.prioritas;
    F.busy = true;
    const typed = name && name !== f?.name; // an automatic name that was left alone stays automatic
    const row = ctx.outbox.add({ ...f, type_code: t.code, pit: $('pit').value, name: name || f?.name || '', name_locked: Boolean(typed || (name && f?.name_locked)), geom, z, attrs, note: $('note').value.trim() });
    localStorage.setItem(LAST, JSON.stringify({ ...json(LAST), [t.kind]: t.code, pit: $('pit').value }));
    localStorage.removeItem(DRAFT);
    if (photo) pickPhoto(ctx, row.id, row.name || t.label, true); // the point is safe first
    leave(ctx, savedText(ctx)); if (f && attrs.prioritas) await queuePhotos(ctx, row.id); ctx.sync(); // marked later: the photos taken before go along
  },
  async 'to-server'(ctx) {
    const { f } = F; if (F.busy) return; F.busy = true;
    const pits = ctx.me.pits || PITS, last = json(LAST)?.pit, name = $('name').value.trim() || f.name;
    ctx.outbox.add({ id: f.id, type_code: 'track', name, name_locked: true, pit: pits.includes(last) ? last : pits[0], geom: f.geom, attrs: f.attrs, note: '' });
    deleteLocalTrack(f.id); leave(ctx, savedText(ctx)); ctx.sync();
  },
  async remove(ctx) {
    const { f, inst } = F, name = f?.name || inst?.id || 'data ini';
    if (!(await ask(`Hapus ${name}?`, { text: inst ? 'Bacaannya ikut terhapus.' : f.local ? 'Track ini hanya ada di HP ini.' : 'Admin masih bisa memulihkannya.', ok: 'Hapus', danger: true }))) return;
    if (inst) {
      if (inst.pending) ctx.readq.remove(`i|${inst.id}`); else await ctx.api.deleteInstrument(inst.id);
      await pullInst(ctx);
    } else removeFeature(ctx, f);
    leave(ctx, `${name} dihapus`, true); ctx.sync();
  },
};

export function removeFeature(ctx, f) {
  ctx.photoq.forget(f.id);
  if (f.local) deleteLocalTrack(f.id);
  else if (ctx.outbox.denied().some((x) => x.id === f.id) && !ctx.featureCache.saved().some((x) => x.id === f.id)) ctx.outbox.remove(f.id); // never reached the server
  else ctx.outbox.add({ ...f, deleted: true });
}

async function saveInstrument(ctx, t, name, [e, n], z) {
  const place = $('note').value.trim();
  if (F.inst) {
    const on = $('active') ? $('active').value === '1' : null, turned = on != null && on !== (F.inst.active !== false);
    F.busy = true; ctx.readq.instrument({ id: F.inst.id, fix: true, e, n, z, location: place, ...(turned ? { active: on } : {}) }); leave(ctx, savedText(ctx)); return ctx.sync();
  }
  const id = name.toUpperCase().replace(/\s+/g, ' '), say = (text) => { $('name-msg').textContent = text; $('name').focus(); };
  if (!/^[A-Z0-9][A-Z0-9 _./-]{0,39}$/.test(id)) return say(id ? 'ID hanya huruf, angka, spasi, dan tanda _ . / -' : 'Isi ID instrumennya, misalnya sesuai papan nama di lapangan.');
  const same = F.insts.find((i) => i.id.toUpperCase() === id);
  if (same) return say(`${same.id} sudah ada di Pit ${same.pit || '-'}. Pakai ID lain, atau buka instrumennya di peta untuk mengisi bacaan.`);
  const vals = {}; let some = false;
  for (const [k, label] of FIELDS[t.code]) { const v = num($(`fr-${k}`).value); if (Number.isNaN(v)) { toast(`${label} harus angka`); return $(`fr-${k}`).focus(); } vals[k] = v; if (v != null) some = true; }
  const empty = some && FIELDS[t.code].find(([k]) => vals[k] == null);
  if (empty) { toast(`Isi juga ${empty[1]}`); return $(`fr-${empty[0]}`).focus(); }
  F.busy = true;
  const pit = $('pit').value;
  ctx.readq.instrument({ id, kind: t.code, pit, e, n, z, location: place, limits: (t.code === 'crack' && borrowedLimits(F.insts, pit)?.limits) || {}, created_by: ctx.me.member_id });
  if (some) ctx.readq.reading({ instrument_id: id, date: $('fr-date').value || today(), vals });
  localStorage.setItem(LAST, JSON.stringify({ ...json(LAST), pit }));
  const st = layerState(); if (groupOff(st.instOff, t.code)) saveLayers({ ...st, instOff: { ...st.instOff, [t.code]: false } }); // what was just put on the map is seen on it
  leave(ctx, `${id}: ${savedText(ctx).toLowerCase()}`); ctx.sync();
}
