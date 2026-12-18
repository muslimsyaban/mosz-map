import * as config from './config.js';
import { makeApi } from './api.js';
import { createOutbox } from './sync.js';
import { $, toast, banner } from './ui.js';
import { kodeView, kodeActions } from './views/kode.js';
import { catatView, catatMounted, catatActions, titikView, titikActions } from './views/catat.js';

const api = makeApi(config);
const outbox = createOutbox({ get: (k) => localStorage.getItem(`gp_${k}`), set: (k, v) => localStorage.setItem(`gp_${k}`, v) }, api);
let me = null, typesCache = null;
const routes = [];
export const addRoute = (re, view, actions = {}, mounted) => routes.push({ re, view, actions, mounted });

const ctx = {
  api, outbox,
  get me() { return me; },
  setMe(m) { me = m; typesCache = null; },
  go(hash) { if (location.hash === hash) render(); else location.hash = hash; },
  render: () => render(),
  async types() { return (typesCache ||= await api.myTypes()); },
  async sync(loud = false) {
    const r = await outbox.flush();
    if (r.error === 'revoked') banner('Kode dinonaktifkan admin. Data yang belum terkirim tetap tersimpan di perangkat ini.', 'bad');
    else if (r.error === 'offline') { if (loud) toast('Tidak ada sinyal, dikirim nanti'); }
    else banner(api.demo ? 'Mode demo, belum terhubung ke server' : '');
    if (r.stale?.length) toast(`${r.stale.length} titik sudah diubah orang lain lebih baru, versi server dipakai`);
    if (r.denied?.length) toast(`${r.denied.length} titik ditolak server (tidak ada izin)`);
    return r;
  },
};

addRoute(/^#\/kode$/, kodeView, kodeActions);
addRoute(/^#\/catat$/, catatView, catatActions, catatMounted);
addRoute(/^#\/titik$/, titikView, titikActions);

const home = () => (!me ? '#/kode' : me.role === 'admin' ? '#/admin' : ['kantor', 'tamu'].includes(me.role) ? '#/data' : '#/catat');
const OPEN = ['#/kode', '#/masuk-admin'];

async function render() {
  const hash = location.hash || '#/';
  if (hash === '#/') return location.replace(home());
  if (!me && !OPEN.includes(hash)) return location.replace('#/kode');
  const r = routes.find((x) => x.re.test(hash)) || routes[0];
  current = r;
  $('view').innerHTML = await r.view(ctx, hash.match(r.re));
  await r.mounted?.(ctx);
}
let current = null;

$('view').addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && current?.actions[el.dataset.act]) { e.preventDefault(); current.actions[el.dataset.act](ctx, el); }
});
window.addEventListener('hashchange', render);
window.addEventListener('online', () => ctx.sync());
setInterval(() => { if (me) ctx.sync(); }, 60000);

(async () => {
  if (api.demo) banner('Mode demo, belum terhubung ke server');
  try { me = await api.me(); } catch { me = null; }
  if (me) ctx.sync();
  render();
})();
