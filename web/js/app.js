import './compat.js';
import * as config from './config.js';
import { makeApi } from './api.js';
import { createOutbox } from './sync.js';
import { createReadingQueue } from './readq.js';
import { createFeatureCache } from './featcache.js';
import { $, toast, banner } from './ui.js';
import { kodeView, kodeActions } from './views/kode.js';
import { catatView, catatMounted, catatActions, titikView, titikActions } from './views/catat.js';
import { dataView, dataActions, dataChanges } from './views/data.js';
import { petaView, petaMounted, petaActions, unmountMap, closeSheet } from './views/peta.js';
import { garisView, garisMounted, garisActions } from './views/garis.js';
import { trackView, trackMounted, trackActions } from './views/track.js';
import { masukView, masukActions, anggotaView, anggotaActions, anggotaChanges, jenisView, jenisChanges, riwayatView, riwayatActions, petaAdminView, petaAdminActions, petaAdminChanges, instrumenView } from './views/admin.js';
import { instrumenAdminActions, instrumenAdminChanges } from './views/instrumen.js';
import { rockmassView, rockmassActions, rockmassMounted, rockmassBack } from './views/rockmass.js';
import { pembaruanView, pembaruanActions, pembaruanMounted } from './views/pembaruan.js';
import { penampangView, penampangActions, penampangMounted } from './views/penampang.js';

const api = makeApi(config);
const outbox = createOutbox({ get: (k) => localStorage.getItem(`gp_${k}`), set: (k, v) => localStorage.setItem(`gp_${k}`, v) }, api);
const readq = createReadingQueue({ get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v) }, api);
const store = { get: (k) => localStorage.getItem(`gp_${k}`), set: (k, v) => localStorage.setItem(`gp_${k}`, v), remove: (k) => localStorage.removeItem(`gp_${k}`) };
const featureCache = createFeatureCache({ api, storage: store });
let me = null, typesCache = null;
const routes = [];
export const addRoute = (re, view, actions = {}, mounted, changes = {}) => routes.push({ re, view, actions, mounted, changes });

const ctx = {
  api, outbox, readq, featureCache,
  get me() { return me; },
  setMe(m) { if (m?.member_id !== me?.member_id) featureCache.clear(); me = m; typesCache = null; },
  go(hash) { if (location.hash === hash) render(); else location.hash = hash; },
  // leave a form the way Back would, so Back never reopens it; fallback when the page was opened directly
  back(fallback) { stepBack(fallback); },
  render: () => render(),
  async types() { return (typesCache ||= await api.myTypes()); },
  async sync(loud = false) {
    const rq = await readq.flush(); // instrument readings and rain typed offline
    if (rq.denied.length) toast(`${rq.denied.length} bacaan instrumen ditolak server (tidak ada izin)`);
    const r = await outbox.flush();
    if (r.error === 'revoked') banner('Kode dinonaktifkan admin. Data yang belum terkirim tetap tersimpan di perangkat ini.', 'bad');
    else if (r.error === 'offline') { if (loud) toast('Tidak ada sinyal, dikirim nanti'); }
    else banner(api.demo ? 'Mode demo, belum terhubung ke server' : '');
    if (r.stale?.length) toast(`${r.stale.length} titik sudah diubah orang lain lebih baru, versi server dipakai`);
    if (r.denied?.length) toast(`${r.denied.length} titik ditolak server (tidak ada izin)`);
    return { ...r, error: r.error || rq.error }; // readings still waiting count as offline too
  },
};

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
  const r = routes.find((x) => x.re.test(hash)) || routes[0];
  current = r;
  unmountMap(); document.body.classList.remove('fullmap');
  $('view').innerHTML = await r.view(ctx, hash.match(r.re));
  await r.mounted?.(ctx);
}
let current = null;
// pages visited in this session, newest last. Back follows this, not browser history (empty in some WebViews after resume)
const trail = [];
function stepBack(fallback) {
  trail.pop();
  const to = trail.pop() || fallback;
  location.replace(to); // render() pushes it again
}

$('view').addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && current?.actions[el.dataset.act]) { if (el.type !== 'checkbox') e.preventDefault(); current.actions[el.dataset.act](ctx, el); } // a checkbox must keep its new tick
});
$('view').addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && current?.changes[el.dataset.change]) current.changes[el.dataset.change](ctx, el);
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
window.addEventListener('online', () => ctx.sync());
setInterval(() => { if (me) ctx.sync(); }, 60000);

(async () => {
  if (api.demo) banner('Mode demo, belum terhubung ke server');
  try { me = await api.me(); } catch { me = null; }
  if (me) ctx.sync();
  render();
})();
