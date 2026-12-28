import './compat.js';
import * as config from './config.js';
import { makeApi } from './api.js';
import { createOutbox } from './sync.js';
import { createReadingQueue } from './readq.js';
import { createPhotoQueue } from './photoq.js';
import { createFeatureCache } from './featcache.js';
import { createSentLog } from './sentlog.js';
import { $, esc, toast, banner, ask, READONLY } from './ui.js';
import { icon } from './icons.js';
import { VERSION } from './version.js';
import { kodeView, kodeActions, bukaView } from './views/kode.js';
import { catatView, catatMounted, catatActions } from './views/catat.js';
import { kirimView, kirimActions } from './views/kirim.js';
import { dataView, dataMounted, dataActions, dataChanges, dataTabs, openTab } from './views/data.js';
import { liveView, liveMounted, liveActions, liveChanges, liveBack } from './views/live.js';
import { petaView, petaMounted, petaActions, offerVersion, unmountMap, closeSheet, loadFeatures, showInstruments } from './views/peta.js';
import { garisView, garisMounted, garisActions } from './views/garis.js';
import { trackView, trackMounted, trackActions, localTracks } from './views/track.js';
import { masukView, masukActions, anggotaView, anggotaActions, anggotaChanges, jenisView, jenisChanges, riwayatView, riwayatActions, petaAdminView, petaAdminActions, petaAdminChanges, instrumenView, ADMIN_PAGES } from './views/admin.js';
import { instrumenAdminActions, instrumenAdminChanges, keepInst, pullInst } from './views/instrumen.js';
import { rockmassView, rockmassActions, rockmassMounted, rockmassBack } from './views/rockmass.js';
import { pembaruanView, pembaruanActions, pembaruanMounted } from './views/pembaruan.js';
import { penampangView, penampangActions, penampangMounted } from './views/penampang.js';
import { freshen, onHomeScreen } from './offline.js';

const api = makeApi(config);
const store = { get: (k) => localStorage.getItem(`gp_${k}`), set: (k, v) => localStorage.setItem(`gp_${k}`, v), remove: (k) => localStorage.removeItem(`gp_${k}`) };
// what a person typed must never be lost to a full phone: the copies that can be downloaded again make room for it
const queue = { get: store.get, set(k, v) { try { store.set(k, v); } catch { store.remove('feat_cache'); store.remove('inst'); store.set(k, v); } showStatus(); } };
const featureCache = createFeatureCache({ api, storage: store });
const outbox = createOutbox(queue, api, featureCache.put);
const sentLog = createSentLog(store);
const readq = createReadingQueue(queue, api, (e) => { keepInst(ctx, e); sentLog.add(e); });
const photoq = createPhotoQueue(queue, {
  ready: ({ fid }) => ![...outbox.pending(), ...outbox.denied()].some((f) => f.id === fid), // the point first
  async send({ id, fid }) {
    const { photo, savePhoto, shrink, SERVER_MAX } = await import('./photos.js'), p = await photo(id); if (!p) return; // thrown away meanwhile
    if (!ctx.feature(fid)) await featureCache.all(true).catch((e) => { throw Object.assign(e, { code: e.code === 'denied' ? 'offline' : e.code }); }); // signed in again just now: the points are not back yet
    const f = ctx.feature(fid); if (!f || f.deleted) throw Object.assign(new Error('titiknya sudah dihapus, atau tidak boleh dilihat akun ini'), { code: 'denied' });
    const blob = await shrink(p.blob, SERVER_MAX), path = `${me.workspace_id}/${fid}/${p.t}-${id}.jpg`; await api.addPhoto(path, blob);
    await savePhoto({ ...p, sent: path }); sentLog.add({ kind: 'photo', row: { id, name: f.name || '', type_code: f.type_code, bytes: blob.size } });
  },
});
// who uses this phone and what they may fill in stays on the phone, so the app opens with no signal
const kept = (k) => { try { return JSON.parse(store.get(k)); } catch { return null; } };
let me = kept('me'), typesCache = me && kept('types'), checkedAt = 0, notice = '';
const routes = [], LINK = /^#\/buka\/([^/?]+)$/;
export const addRoute = (re, view, actions = {}, mounted, changes = {}) => routes.push({ re, view, actions, mounted, changes });

const ctx = {
  api, outbox, readq, photoq, featureCache, sentLog,
  get me() { return me; },
  get notice() { return notice; }, // why the sign-in page is showing, when it was not the person's own choice
  setMe(m) {
    if (m?.member_id !== me?.member_id) { featureCache.clear(); ['types', 'inst', 'names', 'sentlog', 'link'].forEach(store.remove); typesCache = null; }
    me = m; notice = ''; if (m) store.set('me', JSON.stringify(m)); else store.remove('me');
    showStatus();
  },
  go(hash) { if (location.hash === hash) render(); else location.hash = hash; },
  // leave a form the way Back would, so Back never reopens it; fallback when the page was opened directly
  back(fallback, skip) { stepBack(fallback, skip); },
  get cameBack() { return cameBack; }, // this page is on screen because the person went back to it
  render: () => render(),
  async types() { if (!typesCache) { typesCache = await api.myTypes(); store.set('types', JSON.stringify(typesCache)); } return typesCache; },
  names: () => kept('names') || {}, // member id -> name, as last heard from the server
  async learnNames() { store.set('names', JSON.stringify(Object.fromEntries((await api.members()).map((x) => [x.id, x.name])))); },
  recheck: () => checkAccess(), // the server no longer knows this login: say so and leave
  // one point, line or phone-only track by id: what waits here first, then the copy of the server
  feature: (id) => outbox.pending().find((f) => f.id === id) || outbox.denied().find((f) => f.id === id) || featureCache.saved().find((f) => f.id === id) || localTracks().find((f) => f.id === id),
  // Sends what waits on this phone. Never wait for it before moving on: with weak signal an answer can take a minute.
  sync() { return (syncing ||= sendAll().finally(() => { syncing = null; showStatus(); sendPhotos(); })); },
  // The photos that wait, asked for by hand: one that has been hanging since the signal was gone starts again now. Throws when they do not arrive.
  async photosNow() {
    const cut = api.retryPhoto(); let r = await sendPhotos(); if (cut && r?.error) r = await sendPhotos();
    if (r?.error) throw Object.assign(new Error(r.message), { code: r.error });
  },
  // Asked for by hand, both ways: send what waits here, then fetch what the team and the admin changed. Throws when the server does not answer.
  async syncNow(say) {
    say('Mengirim...'); const r = await ctx.sync();
    if (r.error) throw Object.assign(new Error('Belum bisa dikirim'), { code: r.error });
    say('Mengambil data tim...'); await featureCache.all(true); if ((await ctx.types()).some((t) => t.kind === 'instrumen') && !(await pullInst(ctx))) throw Object.assign(new Error('offline'), { code: 'offline' });
    say('Mengecek EOM dan desain...'); const { syncSurfaces, FILE } = await import('./surfacesync.js'); await syncSurfaces(api, (r) => say(`Mengunduh ${FILE[r.kind]} ${r.name}...`));
    checkedAt = 0; await checkAccess();
    return r.sent;
  },
};
let syncing = null, posting = null;
// Photos go after everything else and on their own: a slow one must not hold up a point or a reading.
function sendPhotos() {
  if (!me || READONLY.includes(me.role) || !photoq.pending().length) return posting;
  return (posting ||= photoq.flush().then((r) => {
    if (r.refused) toast(`${r.refused} foto ditolak server. Lihat Status kirim.`); if (r.error === 'revoked') checkAccess();
    if (r.sent || r.refused) { window.dispatchEvent(new Event('mosz-photos')); if (location.hash === '#/kirim') render(); } return r;
  }).finally(() => { posting = null; showStatus(); }));
}
async function sendAll() {
  let r, rounds = 0, sent = 0;
  do { // again when something was saved while the last batch was on its way
    const rq = await readq.flush(); // instruments, readings and rain first
    r = await outbox.flush();
    if (rq.denied.length) toast(`${rq.denied.length} data instrumen ditolak server. Lihat Status kirim.`);
    if (r.stale?.length) toast(`${r.stale.length} data sudah diubah orang lain lebih baru, versi server dipakai`);
    if (r.denied?.length) toast(`${r.denied.length} data ditolak server. Lihat Status kirim.`);
    if (r.rows?.length) sentLog.feature(r.rows);
    sent += r.applied + rq.sent; r = { ...r, error: r.error || rq.error, sent };
    if (r.applied || r.stale?.length || r.denied?.length) loadFeatures(ctx);
    if (rq.sent || rq.denied.length) showInstruments(ctx);
  } while (!r.error && ++rounds < 5 && (readq.pending().length || outbox.pending().length));
  if (r.error === 'revoked') checkAccess();
  if (location.hash === '#/kirim' && sent) render();
  return r;
}
// Permissions change while the app stays open for days: asked again at the start, on return to the app, and when signal is back.
async function checkAccess() {
  if (!me || Date.now() - checkedAt < 3000) return;
  checkedAt = Date.now();
  let m, t;
  try { m = await api.me(); t = m && await api.myTypes(); } catch { return; } // no signal: carry on with what this phone knows
  if (!m) {
    const n = outbox.pending().length + readq.pending().length + photoq.pending().length;
    ctx.setMe(null);
    notice = `Akun di HP ini sudah tidak aktif. Minta username ke admin, lalu masuk lagi.${n ? ` ${n} data yang belum terkirim tetap aman di HP dan dikirim setelah masuk.` : ''}`;
    return location.replace('#/kode');
  }
  const before = JSON.stringify([me, typesCache]), first = !typesCache;
  ctx.setMe(m); typesCache = t; store.set('types', JSON.stringify(t));
  if (!first && JSON.stringify([m, t]) !== before && ($('sheet')?.hidden ?? location.hash === home())) { toast('Izin akun ini diperbarui'); render(); }
  const had = store.get('names'); ctx.learnNames().then(() => { if (!had && location.hash === '#/data' && $('sheet')?.hidden) render(); }).catch(() => {});
}
// what I typed that is not on the server yet: a dot on the menu button, the number beside Status kirim in the menu
function showStatus() {
  const q = $('q'), mine = me && !READONLY.includes(me.role), wait = mine ? outbox.pending().length + readq.all().filter((e) => !e.refused).length + photoq.pending().length : 0, bad = mine ? outbox.denied().length + readq.refused().length + photoq.refused().length : 0;
  document.body.classList.toggle('q-bad', bad > 0); document.body.classList.toggle('q-wait', !bad && wait > 0);
  if (q) { q.hidden = !(bad || wait); q.className = `tag ${bad ? 'bad' : 'wait'}`; q.innerHTML = `<b>${bad || wait}</b> <span>${bad ? 'ditolak' : 'belum terkirim'}</span>`; }
}

addRoute(/^#\/kode$/, kodeView, kodeActions);
addRoute(LINK, bukaView);
addRoute(/^#\/catat(\?.*)?$/, catatView, catatActions, catatMounted);
addRoute(/^#\/peta$/, petaView, petaActions, petaMounted);
addRoute(/^#\/live$/, liveView, liveActions, liveMounted, liveChanges);
addRoute(/^#\/garis(\?.*)?$/, garisView, garisActions, garisMounted);
addRoute(/^#\/track$/, trackView, trackActions, trackMounted);
addRoute(/^#\/kirim$/, kirimView, kirimActions);
addRoute(/^#\/rm\?id=[^&]+$/, rockmassView, rockmassActions, rockmassMounted);
addRoute(/^#\/penampang\?.*$/, penampangView, penampangActions, penampangMounted);
addRoute(/^#\/pembaruan$/, pembaruanView, pembaruanActions, pembaruanMounted);
addRoute(/^#\/masuk-admin$/, masukView, masukActions);
addRoute(/^#\/data$/, dataView, dataActions, dataMounted, dataChanges);
addRoute(/^#\/admin$/, anggotaView, anggotaActions, null, anggotaChanges);
addRoute(/^#\/admin\/jenis$/, jenisView, anggotaActions, null, jenisChanges);
addRoute(/^#\/admin\/riwayat$/, riwayatView, { ...anggotaActions, ...riwayatActions });
addRoute(/^#\/admin\/peta$/, petaAdminView, petaAdminActions, null, petaAdminChanges);
addRoute(/^#\/admin\/instrumen$/, instrumenView, { ...anggotaActions, ...instrumenAdminActions }, null, instrumenAdminChanges);

const wide = () => matchMedia('(min-width: 900px)').matches;
const home = () => (!me ? '#/kode' : me.role === 'admin' && wide() ? '#/admin' : READONLY.includes(me.role) ? '#/data' : '#/peta'); // an admin with a phone is in the field too
const OPEN = ['#/kode', '#/masuk-admin'];

async function render() {
  const hash = location.hash || '#/';
  if (hash === '#/') { const to = (me && wanted) || home(); if (me) wanted = ''; return location.replace(to); }
  if (!me && !OPEN.includes(hash) && hash !== '#/pembaruan' && !LINK.test(hash)) { wanted = hash === '#/live' ? hash : ''; return location.replace('#/kode'); } // a link to Live sent to someone still opens Live once they have signed in
  if (me && OPEN.includes(hash)) return location.replace(home()); // Back past the login page lands home
  cameBack = stepped || hash === trail[trail.length - 2]; stepped = false;
  if (hash === trail[trail.length - 2]) trail.pop(); else if (hash !== trail[trail.length - 1] && !LINK.test(hash)) trail.push(hash); // a link to the page we came from is a step back
  const r = routes.find((x) => x.re.test(hash)) || routes[0], turn = ++drawing;
  current = r;
  unmountMap(); document.body.classList.remove('fullmap', 'bare', 'sheet-open'); drawNav(hash);
  const wait = setTimeout(() => { if (turn === drawing) $('view').innerHTML = '<p class="loading" role="status">Memuat...</p>'; }, 250);
  let html;
  try { html = await r.view(ctx, hash.match(r.re)); } catch (e) { html = failedHtml(e); }
  clearTimeout(wait);
  if (turn !== drawing) return; // left for another page while this one was loading
  $('view').innerHTML = html; scrollTo(0, 0); drawSub(hash); // a tab may have been chosen, or the permissions only just heard
  $('view').querySelector('.side [aria-current], .tabs .on')?.scrollIntoView({ block: 'nearest', inline: 'center' }); // a row of tabs can be wider than the phone
  await r.mounted?.(ctx);
}
let current = null, drawing = 0, wanted = '';
const failedHtml = (e) => `<div class="narrow"><h1>${e.code === 'offline' ? 'Halaman ini butuh internet' : 'Halaman gagal dimuat'}</h1>
  <p class="lead">${e.code === 'offline' ? 'Peta, catatan, dan bacaan instrumen tetap bisa dipakai tanpa sinyal.' : esc(e.message || '')}</p>
  <div class="btns"><button class="btn primary" data-act="retry">Coba lagi</button><a class="btn" href="${home()}">Kembali</a></div></div>`;
// an action that fails says so; before, a tap without signal did nothing at all
const failed = (e) => { if (e?.name !== 'AbortError') { console.error(e); toast(e?.code === 'offline' ? 'Tidak ada sinyal. Coba lagi saat ada internet.' : e?.message || 'Gagal. Coba lagi.'); } };
const run = async (fn, el) => { try { await fn(ctx, el); } catch (e) { failed(e); } };
// pages visited in this session, newest last. Back follows this, not browser history (empty in some WebViews after resume)
const trail = []; let stepped = false, cameBack = false;
function stepBack(fallback, skip) { // skip: pages that are done with, e.g. the drawing screen after its line is saved
  trail.pop(); while (skip && trail.length && skip.test(trail[trail.length - 1])) trail.pop();
  const to = trail.pop() || fallback; stepped = true;
  if (location.hash === to) render(); else location.replace(to); // render() pushes it again
}

// ---------- menu: a panel on phones, a row in the header on tablets and desktops ----------
const ROLE = { admin: 'Admin', supervisor: 'Supervisor', anggota: 'Anggota', tamu: 'Tamu', kantor: 'Kantor' };
$('menu').innerHTML = icon('menu'); $('back').innerHTML = icon('back');
function drawNav(hash = location.hash) {
  $('menu').hidden = !me; openNav(false); document.body.classList.toggle('has-nav', !!me);
  const links = [['#/peta', 'Peta', 'layers'], ['#/live', 'Live', 'live'], ['#/data', 'Data', 'table'], ...(READONLY.includes(me?.role) ? [] : [['#/kirim', 'Status kirim', 'send']]), ...(me?.role === 'admin' ? [['#/admin', 'Admin', 'person']] : []), ['#/pembaruan', 'Pembaruan', 'down']];
  $('nav').innerHTML = me ? `<div class="nav-in"><p class="brand">mosz map</p><p class="who"><b>${esc(me.name)}</b><span>${ROLE[me.role] || ''}, ${me.pits?.length ? `Pit ${esc(me.pits.join(', '))}` : 'semua pit'}</span></p>
    ${links.map(([h, t, i]) => `<a href="${h}"${hash === h || (h === '#/admin' && hash.startsWith(h)) ? ' aria-current="page"' : ''}>${icon(i)}<span>${t}</span>${h === '#/kirim' ? '<small id="q" hidden></small>' : ''}</a>${h === '#/data' || h === '#/admin' ? `<div class="subnav" data-of="${h}"></div>` : ''}`).join('')}
    <button type="button" id="logout">${icon('out')}<span>Keluar</span></button><small class="ver">mosz map ${esc(VERSION)}</small></div>` : '';
  drawSub(hash); showStatus();
}
// the pages inside Data and Admin, under their own name; only on a wide screen (app.css)
function drawSub(hash) {
  const box = document.querySelector(`.subnav[data-of="${hash.startsWith('#/admin') ? '#/admin' : hash}"]`); if (!box) return;
  box.innerHTML = (hash === '#/data' ? dataTabs(typesCache || []).map(([k, t, on]) => ['#/data', t, on, ` data-tab="${k}"`]) : ADMIN_PAGES.map(([h, t]) => [h, t, h === hash, '']))
    .map(([h, t, on, more]) => `<a href="${h}"${more}${on ? ' class="on" aria-current="true"' : ''}>${t}</a>`).join('');
}
function openNav(on) { document.body.classList.toggle('nav-open', on); $('menu').setAttribute('aria-expanded', String(on)); if (on) $('nav').querySelector('a')?.focus(); }
$('menu').addEventListener('click', () => openNav(!document.body.classList.contains('nav-open')));
$('nav').addEventListener('click', async (e) => {
  if (e.target.closest('#logout')) {
    const n = outbox.pending().length + readq.pending().length + photoq.pending().length; openNav(false);
    if (!(await ask(`Keluar dari akun ${me.name}?`, { text: `${n ? `${n} data belum terkirim. Datanya tetap aman di HP ini, tapi baru terkirim setelah ada yang masuk lagi di sini.\n` : ''}Untuk masuk lagi perlu username atau kode.`, ok: 'Keluar', danger: true }))) return;
    return run(async () => { await api.signOut(); ctx.setMe(null); ctx.go('#/kode'); });
  }
  const tab = e.target.closest('[data-tab]')?.dataset.tab; if (tab) { e.preventDefault(); openTab(tab); return ctx.go('#/data'); }
  if (e.target.closest('a') || !e.target.closest('.nav-in')) openNav(false);
});

$('view').addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el?.dataset.act === 'retry') return render();
  if (el && current?.actions[el.dataset.act]) { if (el.type !== 'checkbox') e.preventDefault(); run(current.actions[el.dataset.act], el); } // a checkbox must keep its new tick
});
$('view').addEventListener('keydown', (e) => { // signing in: the keyboard of a phone lies over the button, so its own Enter does the same
  const act = e.key === 'Enter' && current?.actions[e.target.dataset?.enter]; if (act) { e.preventDefault(); e.target.blur(); run(act, e.target); }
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
  if ($('ask')) { $('ask').cancel(); return true; }
  if (document.body.classList.contains('nav-open')) { openNav(false); return true; }
  const sheet = document.getElementById('sheet');
  if (sheet && !sheet.hidden) { const cross = sheet.querySelector('.sheet-head .ib'); if (cross) cross.click(); else closeSheet(sheet); return true; } // a form goes back to what it was about
  const h = location.hash;
  if (h === '#/live' && liveBack()) return true;
  if (h.startsWith('#/rm?')) return rockmassBack() || (stepBack(home()), true);
  if (h === home() || h === '#/' || h === '' || (!me && OPEN.includes(h))) return false;
  stepBack(home());
  return true;
};
document.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari enlarges the page in spite of maximum-scale (see html in app.css)
const awake = () => { if (document.visibilityState === 'visible') freshen().then((fresh) => { if (fresh && !offerVersion()) toast('Versi baru sudah siap. Muat ulang di menu Pembaruan.'); }); if (me && document.visibilityState === 'visible') { ctx.sync(); checkAccess(); } };
window.addEventListener('online', awake);
document.addEventListener('visibilitychange', awake);
setInterval(() => { if (me && (outbox.pending().length || readq.pending().length || photoq.pending().length)) ctx.sync(); }, 60000);

(async () => {
  if (api.demo) banner('Mode demo, belum terhubung ke server');
  if (onHomeScreen() && location.hash === '#/pembaruan') history.replaceState(null, '', '#/'); // an iPhone opens the page its icon was made on, every time
  showStatus();
  if (!me) { try { ctx.setMe(await api.me()); } catch { /* no signal: the sign-in page says so when they try */ } }
  render();
  awake();
})();
