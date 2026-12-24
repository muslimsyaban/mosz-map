// Status kirim: what this phone typed and where it is. Refused (with the reason and a way out), waiting for signal, and sent.
import { esc, setBar, toast, ask, fmtTime, fmtDay } from '../ui.js';
import { badge } from '../icons.js';
import { styleOf } from '../maplayers.js';
import { KIND_COLOR, KINDS } from './instrumen.js';
import { FIELDS } from '../instruments.js';

const n1 = (v) => String(v).replace('.', ',');
// one line per queued instrument, reading or rainfall
function instRow(e, kindOf) {
  const { kind, row } = e;
  if (kind === 'rain') return { mark: badge('rain', '#0b62d6', true), title: `Curah hujan Pit ${row.pit}`, sub: `${fmtDay(row.date)}: ${n1(row.mm)} mm` };
  const type = kind === 'instrument' ? row.kind || kindOf(row.id) : kindOf(row.instrument_id), mark = badge(type, KIND_COLOR[type] || '#4b5f6b', true);
  if (kind === 'instrument') return { mark, title: row.id, sub: row.fix ? 'Posisi dibetulkan' : `Instrumen baru, ${KINDS[row.kind]}` };
  return { mark, title: row.instrument_id, sub: `${row.deleted ? 'Hapus bacaan' : 'Bacaan'} ${fmtDay(row.date)}${row.deleted ? '' : `: ${(FIELDS[type] || []).map(([k, l, u]) => `${l} ${n1(row.vals[k])} ${u}`).join(', ')}`}` };
}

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
  const wait = [...pending.map((f) => feat(f)), ...q.filter((e) => waiting.has(e.key)).map((e) => inst(e))];
  const queued = new Set([...pending, ...denied].map((f) => f.id)), sent = saved.filter((f) => f.created_by === ctx.me.member_id && !queued.has(f.id) && !f.deleted).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 30);
  const part = (title, rows, empty = '') => (rows.length || empty ? `<section><h2>${title}</h2><ul class="list rows">${rows.join('') || `<li class="empty">${empty}</li>`}</ul></section>` : '');
  return `<div class="narrow" id="list">
    <h1>Status kirim</h1>
    <p class="lead">${bad.length || wait.length ? 'Semua yang belum sampai ke server tetap tersimpan di HP ini.' : 'Semua data dari HP ini sudah sampai ke server.'}</p>
    ${wait.length ? '<button class="btn primary" data-act="flush">Kirim sekarang</button>' : ''}
    ${part('Ditolak', bad)}${part('Belum terkirim', wait)}${part('Terkirim terakhir', sent.map((f) => feat(f)), 'Belum ada titik atau garis dari akun ini')}</div>`;
}

export const kirimActions = {
  async flush(ctx) {
    if (navigator.onLine === false) return toast('Tidak ada sinyal, dikirim nanti');
    const b = document.querySelector('[data-act=flush]'); if (b) { b.disabled = true; b.textContent = 'Mengirim...'; }
    const r = await ctx.sync(); if (b?.isConnected) { b.disabled = false; b.textContent = 'Kirim sekarang'; }
    if (r.error) toast(r.error === 'offline' ? 'Tidak ada sinyal, dikirim nanti' : 'Belum bisa dikirim'); else if (location.hash === '#/kirim') { toast('Semua terkirim'); ctx.render(); }
  },
  again(ctx, el) { ctx.outbox.retry(el.dataset.id); return kirimActions.flush(ctx); },
  edit(ctx, el) { ctx.go(`#/catat?id=${el.dataset.id}`); },
  async drop(ctx, el) { if (await ask('Hapus data ini dari HP?', { text: 'Data ini belum pernah sampai ke server, jadi tidak bisa dipulihkan.', ok: 'Hapus', danger: true })) { ctx.outbox.remove(el.dataset.id); ctx.render(); } },
  'q-again'(ctx, el) { ctx.readq.retry(el.dataset.id); return kirimActions.flush(ctx); },
  async 'q-drop'(ctx, el) { if (await ask('Hapus data ini dari HP?', { text: 'Belum pernah sampai ke server, jadi tidak bisa dipulihkan. Kalau ini instrumen baru, bacaannya ikut terhapus.', ok: 'Hapus', danger: true })) { ctx.readq.remove(el.dataset.id); ctx.render(); } },
  async 'q-id'(ctx, el) {
    const id = (await ask(`${el.dataset.id} sudah dipakai instrumen lain`, { label: 'ID baru', value: el.dataset.id, ok: 'Ganti dan kirim' }))?.trim().toUpperCase(); if (!id || id === el.dataset.id.toUpperCase()) return;
    if (!/^[A-Z0-9][A-Z0-9 _./-]{0,39}$/.test(id)) return toast('ID hanya huruf, angka, spasi, dan tanda _ . / -');
    ctx.readq.rename(el.dataset.id, id); return kirimActions.flush(ctx);
  },
};
