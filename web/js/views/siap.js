// "Pakai tanpa sinyal" on the Pembaruan page: what this device holds, and one button that fetches all of it while there is a signal.
import { $, esc, mb, toast } from '../ui.js';
import { icon, badge } from '../icons.js';
import { listMaps, listDesigns, listSurfaces } from '../tilestore.js';
import { FILE } from '../surfacesync.js';
import { nativePdf } from '../pdfrender.js';
import { keptInst } from './instrumen.js';
import { lastTime } from './kirim.js';
import { appState, keepApp, isWeb, isIphone, onHomeScreen } from '../offline.js';

let busy = '', server; // busy: what is being fetched now; server: the admin's files as last heard, null when it did not answer

export const siapHtml = () => '<section id="siap" class="siap"></section>';
// an iPhone keeps the app on the Home Screen apart from Safari, and Safari throws away what was not opened for a week
export const iphoneHtml = (ctx) => (isIphone() && !onHomeScreen() ? `<section><h2>Pasang di iPhone dulu</h2>
    <p>Dari Layar Utama, mosz map terbuka seperti aplikasi dan datanya tidak ikut terhapus oleh Safari.</p>
    <ol class="steps"><li>Di Safari, ketuk Bagikan (${icon('share', 18)} kotak dengan panah ke atas). Tidak terlihat? Ketuk ⋯ dulu.</li><li>Gulir ke bawah, pilih Tambah ke Layar Utama, lalu ketuk Tambah. Kalau ada pilihan Buka sebagai App Web, biarkan menyala.</li><li>Buka mosz map dari ikonnya, masuk, lalu unduh datanya di menu Pembaruan.</li></ol>
    ${ctx.me ? '<p class="note">Foto dan data yang belum terkirim di Safari tidak ikut pindah. Kirim dulu sebelum memakai yang di Layar Utama.</p>' : ''}</section>` : '');

const sheetMark = `<span class="mk sq" style="--c:#4b5f6b">${icon('layers', 16)}</span>`;
async function held(ctx) { // one row per thing; ok: it is here, null: a big map that is fetched one by one
  const rows = [];
  if (isWeb()) {
    const a = await appState();
    rows.push({ mark: '<img src="img/icon.svg" width="30" height="30" alt="">', name: 'Aplikasi', ok: !!a.kept, sub: a.fresh ? 'Versi baru sudah diunduh, dipakai setelah dimuat ulang' : a.kept ? 'Bisa dibuka tanpa sinyal' : 'Supaya bisa dibuka tanpa sinyal', btn: a.fresh ? '<button type="button" class="btn small" data-act="up-reload">Muat ulang</button>' : '' });
  }
  if (!ctx.me) return rows;
  const [designs, surfaces, maps, types] = await Promise.all([listDesigns(), listSurfaces(), listMaps(), ctx.types().catch(() => [])]), at = ctx.featureCache.at(), inst = keptInst();
  rows.push({ mark: badge('pin', '#10263a'), name: 'Titik dan garis tim', ok: !!at, sub: at ? `${ctx.featureCache.saved().length} titik dan garis` : 'Dari semua anggota' });
  if (types.some((t) => t.kind === 'instrumen')) rows.push({ mark: badge('crack', '#64748b', true), name: 'Alat dan bacaannya', ok: !!inst, sub: inst ? `${inst.instruments.length} alat` : 'Crack meter, piezometer, drainhole' });
  const here = [...surfaces.filter((x) => x.server).map((x) => ({ id: x.id, kind: 'eom', name: x.name, meta: x })), ...designs.filter((x) => x.server).map((x) => ({ id: x.id, kind: x.final ? 'final' : 'design', name: x.name })), ...maps.filter((x) => x.serverId).map((x) => ({ id: x.serverId, kind: 'pdf', name: x.name, meta: { bytes: x.size } }))];
  for (const r of server || here) {
    const ok = here.some((x) => x.id === r.id), pdf = r.kind === 'pdf';
    rows.push({ mark: sheetMark, name: r.name, ok: ok || (pdf ? null : false), sub: `${FILE[r.kind]}${r.meta?.bytes ? `, ${mb(r.meta.bytes)}` : ''}`, btn: pdf && !ok ? `<button type="button" class="btn small" data-act="siap-pdf" data-id="${r.id}" ${busy ? 'disabled' : ''}>Unduh</button>` : '' });
  }
  return rows;
}
let ready = false, turn = 0;
async function draw(ctx) {
  const mine = ++turn, rows = await held(ctx), box = $('siap'); if (!box || mine !== turn) return;
  ready = rows.every((r) => r.ok !== false); const typing = document.activeElement?.id === 'siap-go', at = ctx.me && ctx.featureCache.at();
  box.innerHTML = `<h2>Pakai tanpa sinyal</h2>
    <p>${!ctx.me ? 'Masuk dulu, lalu unduh aplikasi dan datanya di sini selagi ada sinyal.' : ready ? 'Siap dipakai tanpa sinyal.' : 'Unduh selagi ada sinyal, supaya tetap bisa dipakai di lapangan.'}${at ? ` Data tim terakhir diambil ${lastTime(at)}.` : ''}${server === null ? ' Server belum bisa dihubungi, jadi yang terlihat hanya yang sudah tersimpan.' : ''}</p>
    <ul class="list rows">${rows.map((r) => `<li>${r.mark}<div><b>${esc(r.name)}</b><small>${r.sub}</small></div>${r.btn || `<span class="tag ${r.ok ? 'ok' : 'wait'}">${r.ok ? 'Tersimpan' : 'Belum'}</span>`}</li>`).join('')}</ul>
    ${ctx.me ? `<button type="button" id="siap-go" class="btn ${isWeb() ? 'primary ' : ''}big-btn" data-act="siap-all" ${busy ? 'disabled' : ''}>${ready ? 'Perbarui semua data' : 'Unduh semua data'}</button>` : ''}
    <p class="msg" id="siap-msg" role="status">${esc(busy)}</p>
    ${ctx.me ? '<p class="hint">Peta PDF diunduh satu per satu karena besar. Latar satelit tetap butuh sinyal.</p>' : ''}${window.DecompressionStream ? '' : '<p class="note bad">EOM dan desain butuh iOS 16.4 atau lebih baru. Perbarui iPhone ini dulu.</p>'}`;
  if (typing) $('siap-go')?.focus();
}
export async function siapMounted(ctx) {
  await draw(ctx); if (!ctx.me) return;
  server = await Promise.race([ctx.api.surfaces().catch(() => null), new Promise((r) => setTimeout(() => r(null), 15000))]);
  await draw(ctx);
}

async function work(ctx, job) {
  if (busy) return;
  if (navigator.onLine === false) return toast('Tidak ada sinyal. Yang sudah tersimpan tetap bisa dipakai.');
  const say = (t) => { busy = t; const m = $('siap-msg'); if (m) m.textContent = t; };
  say('Menghubungi server...'); document.querySelectorAll('#siap button').forEach((b) => { b.disabled = true; });
  const lock = await navigator.wakeLock?.request('screen').catch(() => null); // a phone that goes to sleep stops the download
  let end;
  try { end = await job(say); toast(end); } catch (e) { console.error(e); end = e.code === 'offline' ? 'Sinyal terputus. Yang sudah masuk tetap tersimpan, ketuk lagi untuk melanjutkan.' : e.message || 'Belum bisa diunduh. Coba lagi.'; toast(end); }
  finally { lock?.release().catch(() => {}); busy = ''; await draw(ctx); server = (await ctx.api.surfaces().catch(() => null)) || server; await draw(ctx); }
}
export const siapActions = {
  'siap-all': (ctx) => work(ctx, async (say) => {
    navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear this when the phone is full
    if (isWeb()) { say('Mengunduh aplikasi...'); await keepApp((done, total) => { if (total) say(`Mengunduh aplikasi, ${mb(done)} dari ${mb(total)}`); }); }
    await ctx.syncNow(say);
    return 'Siap dipakai tanpa sinyal';
  }),
  'siap-pdf': (ctx, el) => work(ctx, async (say) => {
    const row = server.find((r) => r.id === el.dataset.id); say(`Mengunduh ${row.name}...`);
    const file = new File([await ctx.api.downloadSurface(row)], `${row.name}.pdf`, { type: 'application/pdf' }), mod = await import('../pdfimport.js');
    await (nativePdf() ? mod.importPdfNative : (o) => mod.importPdf(file, o))({ file, serverId: row.id, onProgress: (f) => say(`Memproses ${row.name}, ${Math.round(f * 100)}%. Layar jangan ditutup.`) });
    return `${row.name} siap dipakai`;
  }),
};
