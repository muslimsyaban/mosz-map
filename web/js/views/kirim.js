// Status kirim: what this phone typed and where it is. Refused (with the reason and a way out), waiting for signal, and what the server took, with the time.
import { esc, setBar, toast, ask, fmtTime, fmtDay, dayOf, today, mb } from '../ui.js';
import { badge, icon } from '../icons.js';
import { styleOf } from '../maplayers.js';
import { KIND_COLOR, KINDS } from './instrumen.js';
import { FIELDS } from '../instruments.js';
import { FILE } from '../surfacesync.js';

const n1 = (v) => String(v).replace('.', ',');
// one line per instrument, reading, rainfall or uploaded file
function instRow(e, kindOf) {
  const { kind, row } = e;
  if (kind === 'file') return { mark: `<span class="mk sq" style="--c:#4b5f6b">${icon('layers', 16)}</span>`, title: row.name, sub: `${FILE[row.kind]}, ${n1((row.bytes / 1048576).toFixed(1))} MB, ke semua HP` };
  if (kind === 'photo') return { mark: badge('foto', '#4b5f6b'), title: `Foto ${row.name}`, sub: row.bytes ? `${mb(row.bytes)}, ke server` : `Diambil ${fmtTime(new Date(row.t).toISOString())}` };
  if (kind === 'rain') return { mark: badge('rain', '#0b62d6', true), title: `Curah hujan Pit ${row.pit}`, sub: `${fmtDay(row.date)}: ${n1(row.mm)} mm` };
  const type = kind === 'instrument' ? row.kind || kindOf(row.id) : kindOf(row.instrument_id), mark = badge(type, KIND_COLOR[type] || '#4b5f6b', true);
  if (kind === 'instrument') return { mark, title: row.id, sub: row.fix ? 'Posisi dibetulkan' : `Instrumen baru, ${KINDS[row.kind]}` };
  return { mark, title: row.instrument_id, sub: `${row.deleted ? 'Hapus bacaan' : 'Bacaan'} ${fmtDay(row.date)}${row.deleted ? '' : `: ${(FIELDS[type] || []).map(([k, l, u]) => `${l} ${n1(row.vals[k])} ${u}`).join(', ')}`}` };
}
const hm = (iso) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const dayName = (day) => { const y = new Date(); y.setDate(y.getDate() - 1); return day === today() ? 'Hari ini' : day === dayOf(y) ? 'Kemarin' : fmtDay(day); };

export const lastTime = (ms) => `${dayName(dayOf(new Date(ms))).replace(/^[HK]/, (c) => c.toLowerCase())} pukul ${hm(ms)}`; // hari ini pukul 10.40

let busy = ''; // what the sync by hand is doing now
export async function kirimView(ctx) {
  setBar('Status kirim', '#/peta');
  const types = await ctx.types(), label = (c) => types.find((t) => t.code === c)?.label || c;
  const saved = ctx.featureCache.saved(), pending = ctx.outbox.pending(), denied = ctx.outbox.denied(), q = ctx.readq.all(), waiting = new Set(ctx.readq.pending().map((e) => e.key));
  const insts = JSON.parse(localStorage.getItem('gp_inst') || '{}').instruments || [], kindOf = (id) => insts.find((i) => i.id === id)?.kind || q.find((e) => e.kind === 'instrument' && e.row.id === id)?.row.kind;
  const feat = (f, btns = '', why = '') => `<li>${badge(f.type_code, styleOf(f).color)}<div><b>${esc(f.name || label(f.type_code))}</b> ${f.name ? esc(label(f.type_code)) : ''}<small>${f.deleted ? 'Dihapus, ' : ''}${esc(f.pit || '')}${f.pit ? ', ' : ''}${fmtTime(f.updated_at)}${f.note ? `, ${esc(f.note)}` : ''}</small>${why}</div>${btns}</li>`;
  const inst = (e, btns = '', why = '') => { const r = instRow(e, kindOf); return `<li>${r.mark}<div><b>${esc(r.title)}</b><small>${esc(r.sub)}</small>${why}</div>${btns}</li>`; };
  const btn = (act, id, text, cls = '') => `<button class="btn small ${cls}" data-act="${act}" data-id="${esc(id)}">${text}</button>`;
  const bad = [...denied.map((f) => feat(f, `<div class="btns">${btn('again', f.id, 'Kirim lagi')}${btn('edit', f.id, 'Ubah')}${btn('drop', f.id, 'Hapus', 'danger')}</div>`, '<small class="why">Ditolak: akun ini tidak punya izin untuk jenis atau pit ini.</small>')),
    ...q.filter((e) => e.refused).map((e) => { const held = e.kind === 'instrument' ? ctx.readq.held(e.row.id).length : 0;
      return inst(e, `<div class="btns">${btn('q-again', e.key, 'Kirim lagi')}${/sudah dipakai/.test(e.refused) ? btn('q-id', e.row.id, 'Ganti ID') : ''}${btn('q-drop', e.key, 'Hapus', 'danger')}</div>`, `<small class="why">Ditolak: ${esc(e.refused)}.${held ? ` ${held} bacaannya ditahan supaya tidak masuk ke instrumen lain.` : ''}</small>`); })];
  const pic = (e, btns, why) => inst({ kind: 'photo', row: { name: ctx.feature(e.fid)?.name || '', t: e.t } }, btns, why);
  bad.push(...ctx.photoq.refused().map((e) => pic(e, `<div class="btns">${btn('ph-again', e.id, 'Kirim lagi')}${btn('ph-drop', e.id, 'Batal kirim')}</div>`, `<small class="why">Ditolak: ${esc(e.refused)}. Fotonya tetap ada di HP ini.</small>`)));
  const wait = [...pending.map((f) => feat(f)), ...q.filter((e) => waiting.has(e.key)).map((e) => inst(e)), ...ctx.photoq.pending().map((e) => pic(e))];
  // what the server took from this phone, newest first; points and lines sent before the history existed, or from this person's other phone, come from the server's list
  const log = ctx.sentLog.all(), known = new Set(log.map((x) => x.row.id)), sent = [...log, ...saved.filter((f) => f.created_by === ctx.me.member_id && f.synced_at && !known.has(f.id)).map((f) => ({ at: f.synced_at, kind: 'feature', act: 'Terkirim', row: f }))]
    .sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 100), days = [...new Set(sent.map((x) => dayOf(new Date(x.at))))];
  const line = (x) => { const r = x.kind === 'feature' ? { mark: badge(x.row.type_code, styleOf(x.row).color), title: x.row.name || label(x.row.type_code), sub: [label(x.row.type_code), x.row.pit, x.act].filter(Boolean).join(', ') } : instRow(x, kindOf);
    return `<li><time datetime="${esc(x.at)}">${hm(x.at)}</time>${r.mark}<div><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></div></li>`; };
  const part = (title, rows) => (rows.length ? `<section><h2>${title}</h2><ul class="list rows">${rows.join('')}</ul></section>` : '');
  const at = Math.max(ctx.featureCache.at(), log[0] ? Date.parse(log[0].at) : 0);
  return `<div class="narrow" id="list">
    <h1>Status kirim</h1>
    <p class="lead">${bad.length || wait.length ? 'Yang belum sampai ke server tetap aman di HP ini, dan dikirim sendiri begitu ada sinyal.' : 'Semua data dari HP ini sudah sampai ke server.'}${at ? ` Sinkron terakhir ${lastTime(at)}.` : ''}</p>
    <button class="btn primary big-btn" data-act="sync-now" ${busy ? 'disabled' : ''}>${busy || 'Sinkronkan sekarang'}</button>
    ${part('Ditolak', bad)}${part('Belum terkirim', wait)}
    <section><h2>Riwayat kirim</h2>${days.map((d) => `<h3>${dayName(d)}</h3><ul class="list rows log">${sent.filter((x) => dayOf(new Date(x.at)) === d).map(line).join('')}</ul>`).join('') || '<p class="empty">Belum ada yang dikirim dari HP ini</p>'}</section></div>`;
}

export const kirimActions = {
  async 'sync-now'(ctx) {
    if (navigator.onLine === false) return toast('Tidak ada sinyal. Data tetap aman di HP, dikirim sendiri nanti.');
    if (busy) return;
    const say = (text) => { busy = text; const b = document.querySelector('[data-act=sync-now]'); if (b) { b.disabled = !!text; b.textContent = text || 'Sinkronkan sekarang'; } };
    try { const had = ctx.photoq.all().length; let n = await ctx.syncNow(say); if (ctx.photoq.pending().length) { say('Mengirim foto...'); await ctx.photosNow(); } n += Math.max(0, had - ctx.photoq.all().length); toast(n ? `${n} data terkirim, data tim juga sudah terbaru` : 'Sudah sinkron, data tim juga sudah terbaru'); }
    catch (e) { toast(e.code === 'offline' ? 'Sinyal belum cukup. Data tetap aman di HP, coba lagi nanti.' : e.message || 'Belum bisa sinkron'); }
    finally { say(''); if (location.hash === '#/kirim') await ctx.render(); }
  },
  again(ctx, el) { ctx.outbox.retry(el.dataset.id); return kirimActions['sync-now'](ctx); },
  edit(ctx, el) { ctx.go(`#/catat?id=${el.dataset.id}`); },
  async drop(ctx, el) { if (await ask('Hapus data ini dari HP?', { text: 'Data ini belum pernah sampai ke server, jadi tidak bisa dipulihkan.', ok: 'Hapus', danger: true })) { ctx.outbox.remove(el.dataset.id); ctx.photoq.forget(el.dataset.id); ctx.render(); } },
  'ph-again'(ctx, el) { ctx.photoq.retry(el.dataset.id); return kirimActions['sync-now'](ctx); },
  'ph-drop'(ctx, el) { ctx.photoq.remove(el.dataset.id); ctx.render(); },
  'q-again'(ctx, el) { ctx.readq.retry(el.dataset.id); return kirimActions['sync-now'](ctx); },
  async 'q-drop'(ctx, el) { if (await ask('Hapus data ini dari HP?', { text: 'Belum pernah sampai ke server, jadi tidak bisa dipulihkan. Kalau ini instrumen baru, bacaannya ikut terhapus.', ok: 'Hapus', danger: true })) { ctx.readq.remove(el.dataset.id); ctx.render(); } },
  async 'q-id'(ctx, el) {
    const id = (await ask(`${el.dataset.id} sudah dipakai instrumen lain`, { label: 'ID baru', value: el.dataset.id, ok: 'Ganti dan kirim' }))?.trim().toUpperCase(); if (!id || id === el.dataset.id.toUpperCase()) return;
    if (!/^[A-Z0-9][A-Z0-9 _./-]{0,39}$/.test(id)) return toast('ID hanya huruf, angka, spasi, dan tanda _ . / -');
    ctx.readq.rename(el.dataset.id, id); return kirimActions['sync-now'](ctx);
  },
};
