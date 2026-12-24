import './compat.js';
import * as config from './config.js';
import { makeApi } from './api.js';
import { createOutbox } from './sync.js';
import { createReadingQueue } from './readq.js';
import { createFeatureCache } from './featcache.js';
import { $, esc, toast, banner } from './ui.js';
import { kodeView, kodeActions } from './views/kode.js';
import { catatView, catatMounted, catatActions, titikView, titikActions } from './views/catat.js';
import { dataView, dataActions, dataChanges } from './views/data.js';
import { petaView, petaMounted, petaActions, unmountMap, closeSheet, loadFeatures } from './views/peta.js';
import { garisView, garisMounted, garisActions } from './views/garis.js';
import { trackView, trackMounted, trackActions } from './views/track.js';
import { masukView, masukActions, anggotaView, anggotaActions, anggotaChanges, jenisView, jenisChanges, riwayatView, riwayatActions, petaAdminView, petaAdminActions, petaAdminChanges, instrumenView } from './views/admin.js';
import { instrumenAdminActions, instrumenAdminChanges } from './views/instrumen.js';
import { rockmassView, rockmassActions, rockmassMounted, rockmassBack } from './views/rockmass.js';
import { pembaruanView, pembaruanActions, pembaruanMounted } from './views/pembaruan.js';
import { penampangView, penampangActions, penampangMounted } from './views/penampang.js';

const api = makeApi(config);
const store = { get: (k) => localStorage.getItem(`gp_${k}`), set: (k, v) => localStorage.setItem(`gp_${k}`, v), remove: (k) => localStorage.removeItem(`gp_${k}`) };
// what a person typed must never be lost to a full phone: the copies that can be downloaded again make room for it
const queue = { get: store.get, set(k, v) { try { store.set(k, v); } catch { store.remove('feat_cache'); store.remove('inst'); store.set(k, v); } showStatus(); } };
const outbox = createOutbox(queue, api);
const readq = createReadingQueue(queue, api);
const featureCache = createFeatureCache({ api, storage: store });
// who uses this phone and what they may fill in stays on the phone, so the app opens with no signal
const kept = (k) => { try { return JSON.parse(store.get(k)); } catch { return null; } };
let me = kept('me'), typesCache = me && kept('types'), checkedAt = 0, notice = '';
const routes = [];
export const addRoute = (re, view, actions = {}, mounted, changes = {}) => routes.push({ re, view, actions, mounted, changes });

const ctx = {
  api, outbox, readq, featureCache,
  get me() { return me; },
  get notice() { return notice; }, // why the sign-in page is showing, when it was not the person's own choice
  setMe(m) {
    if (m?.member_id !== me?.member_id) { featureCache.clear(); ['types', 'inst', 'names'].forEach(store.remove); typesCache = null; }
    me = m; notice = ''; if (m) store.set('me', JSON.stringify(m)); else store.remove('me');
  },
  go(hash) { if (location.hash === hash) render(); else location.hash = hash; },
  // leave a form the way Back would, so Back never reopens it; fallback when the page was opened directly
  back(fallback) { stepBack(fallback); },
  render: () => render(),
  async types() { if (!typesCache) { typesCache = await api.myTypes(); store.set('types', JSON.stringify(typesCache)); } return typesCache; },
  // Sends what waits on this phone. Never wait for it before moving on: with weak signal an answer can take a minute.
  sync() { return (syncing ||= sendAll().finally(() => { syncing = null; showStatus(); })); },
};
let syncing = null;
async function sendAll() {
  let r, rounds = 0;
  do { // again when something was saved while the last batch was on its way
    const rq = await readq.flush(); // instruments, readings and rain first
    r = await outbox.flush();
    if (rq.denied.length) toast(`${rq.denied.length} data instrumen ditolak server. Lihat Status kirim.`);
    if (r.stale?.length) toast(`${r.stale.length} data sudah diubah orang lain lebih baru, versi server dipakai`);
    if (r.denied?.length) toast(`${r.denied.length} data ditolak server. Lihat Status kirim.`);
    r = { ...r, error: r.error || rq.error, sent: (r.sent || 0) + r.applied + rq.sent };
    if (r.applied || r.stale?.length || r.denied?.length) loadFeatures(ctx);
  } while (!r.error && ++rounds < 5 && (readq.pending().length || outbox.pending().length));
  if (r.error === 'revoked') checkAccess();
  return r;
}
function showStatus() {}
// Permissions change while the app stays open for days: asked again at the start, on return to the app, and when signal is back.
async function checkAccess() {
  if (!me || Date.now() - checkedAt < 5000) return;
  checkedAt = Date.now();
  let m, t;
  try { m = await api.me(); t = m && await api.myTypes(); } catch { return; } // no signal: carry on with what this phone knows
  if (!m) {
    const n = outbox.pending().length + readq.pending().length;
    ctx.setMe(null);
    notice = `Akun di HP ini sudah tidak aktif. Minta username ke admin, lalu masuk lagi.${n ? ` ${n} data yang belum terkirim tetap aman di HP dan dikirim setelah masuk.` : ''}`;
    return location.replace('#/kode');
  }
  const before = JSON.stringify([me, typesCache]);
  ctx.setMe(m); typesCache = t; store.set('types', JSON.stringify(t));
  if (JSON.stringify([m, t]) !== before && before !== JSON.stringify([m, null]) && ($('sheet')?.hidden ?? location.hash === home())) { toast('Izin akun ini diperbarui'); render(); }
}

addRoute(/^#\/kode$/, kodeView, kodeActions);
addRoute(/^#\/catat(\?.*)?$/, catatView, catatActions, catatMounted);
addRoute(/^#\/peta$/, petaView, petaActions, petaMounted);
addRoute(/^#\/garis(\?.*)?$/, garisView, garisActions, garisMounted);
addRoute(/^#\/track$/, trackView, trackActions, trackMounted);
addRoute(/^#\/titik$/, titikView, titikActions);
addRoute(/^#\/rm\?id=[^&]+$/, rockmassView, rockmassActions, rockmassMounted);
addRoute(/^#\/penampang\?.*$/, penampangView, penampangActions, penampangMounted);
addRoute(/^#\/pembaruan$/, pembaruanView, pembaruanActions, pembaruanMounted);
addRoute(/^#\/masuk-admin$/, masukView, masukActions);
addRoute(/^#\/data$/, dataView, dataActions, null, dataChanges);
addRoute(/^#\/admin$/, anggotaView, anggotaActions, null, anggotaChanges);
addRoute(/^#\/admin\/jenis$/, jenisView, anggotaActions, null, jenisChanges);
addRoute(/^#\/admin\/riwayat$/, riwayatView, { ...anggotaActions, ...riwayatActions });
addRoute(/^#\/admin\/peta$/, petaAdminView, petaAdminActions, null, petaAdminChanges);
addRoute(/^#\/admin\/instrumen$/, instrumenView, { ...anggotaActions, ...instrumenAdminActions }, null, instrumenAdminChanges);

const home = () => (!me ? '#/kode' : me.role === 'admin' ? '#/admin' : ['kantor', 'tamu'].includes(me.role) ? '#/data' : '#/peta');
const OPEN = ['#/kode', '#/masuk-admin'];

async function render() {
  const hash = location.hash || '#/';
  if (hash === '#/') return location.replace(home());
  if (!me && !OPEN.includes(hash) && hash !== '#/pembaruan') return location.replace('#/kode');
  if (me && OPEN.includes(hash)) return location.replace(home()); // Back past the login page lands home
  if (hash !== trail[trail.length - 1]) trail.push(hash);
  const r = routes.find((x) => x.re.test(hash)) || routes[0], turn = ++drawing;
  current = r;
  unmountMap(); document.body.classList.remove('fullmap');
  const wait = setTimeout(() => { if (turn === drawing) $('view').innerHTML = '<p class="loading" role="status">Memuat...</p>'; }, 250);
  let html;
  try { html = await r.view(ctx, hash.match(r.re)); } catch (e) { html = failedHtml(e); }
  clearTimeout(wait);
  if (turn !== drawing) return; // left for another page while this one was loading
  $('view').innerHTML = html;
  await r.mounted?.(ctx);
}
let current = null, drawing = 0;
const failedHtml = (e) => `<div class="narrow"><h1>${e.code === 'offline' ? 'Halaman ini butuh internet' : 'Halaman gagal dimuat'}</h1>
  <p class="lead">${e.code === 'offline' ? 'Peta, catatan, dan bacaan instrumen tetap bisa dipakai tanpa sinyal.' : esc(e.message || '')}</p>
  <div class="btns"><button class="btn primary" data-act="retry">Coba lagi</button><a class="btn" href="${home()}">Kembali</a></div></div>`;
// an action that fails says so; before, a tap without signal did nothing at all
const failed = (e) => { if (e?.name !== 'AbortError') { console.error(e); toast(e?.code === 'offline' ? 'Tidak ada sinyal. Coba lagi saat ada internet.' : e?.message || 'Gagal. Coba lagi.'); } };
const run = async (fn, el) => { try { await fn(ctx, el); } catch (e) { failed(e); } };
// pages visited in this session, newest last. Back follows this, not browser history (empty in some WebViews after resume)
const trail = [];
function stepBack(fallback) {
  trail.pop();
  const to = trail.pop() || fallback;
  location.replace(to); // render() pushes it again
}

$('view').addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el?.dataset.act === 'retry') return render();
  if (el && current?.actions[el.dataset.act]) { if (el.type !== 'checkbox') e.preventDefault(); run(current.actions[el.dataset.act], el); } // a checkbox must keep its new tick
});
$('view').addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && current?.changes[el.dataset.change]) run(current.changes[el.dataset.change], el);
});
window.addEventListener('hashchange', render);
// Android Back: MainActivity always holds the key and fires 'backbutton'; the page decides, and asks Android to leave
document.addEventListener('backbutton', () => { if (!window.__onBack()) window.Capacitor?.Plugins?.Gps?.leave?.(); });
// true = handled here, false = nothing left to go back to
window.__onBack = () => {
  const sheet = document.getElementById('sheet');
  if (sheet && !sheet.hidden) { closeSheet(sheet); return true; }
  const h = location.hash;
  if (h.startsWith('#/rm?')) return rockmassBack() || (stepBack(home()), true);
  if (h === home() || h === '#/' || h === '' || (!me && OPEN.includes(h))) return false;
  stepBack(home());
  return true;
};
const awake = () => { if (me && document.visibilityState === 'visible') { ctx.sync(); checkAccess(); } };
window.addEventListener('online', awake);
document.addEventListener('visibilitychange', awake);
setInterval(() => { if (me && (outbox.pending().length || readq.pending().length)) ctx.sync(); }, 60000);

(async () => {
  if (api.demo) banner('Mode demo, belum terhubung ke server');
  if (!me) { try { ctx.setMe(await api.me()); } catch { /* no signal: the sign-in page says so when they try */ } }
  render();
  awake();
})();
