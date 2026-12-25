import { $, esc, setBar, toast, ask, PITS, READONLY, fmtTime } from '../ui.js';
import { fromUtm50 } from '../utm.js';
import { recorder } from '../gps.js';
import { createTrack, addFix, trackStats, trackLine } from '../track.js';
import { mountMap, mapHtml, liveMap, freshFix, sheetHead } from './mapview.js';

const META = 'gp_track_meta', LOCAL = 'gp_tracks_local', BATTERY_OK = 'gp_battery_ok';
const HOLD_MS = 1500;
let rec = null; // { id, state, read, timer }
let errMsg = ''; // shown on the start screen after a failed start, until the next try

const getJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const km = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace('.', ',')} km`);
const hms = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

function stopPolling() { clearInterval(rec?.timer); }

function poll() { // one read at a time: two at once would count the same metres twice
  const r = rec; return r && (r.reading ||= readOn(r).catch(() => {}).finally(() => { r.reading = null; }));
}
async function readOn(r) {
  const { fixes, total } = await recorder.read(r.id, r.read);
  r.read = total;
  for (const f of fixes) addFix(r.state, f);
  const s = trackStats(r.state);
  if (!$('t-dist')) return stopPolling(); // left the screen
  $('t-dist').textContent = km(s.distance);
  $('t-moving').textContent = hms(s.movingMs);
  $('t-climb').textContent = `${Math.round(s.ascent)} / ${Math.round(s.descent)} m`;
  $('t-alt').textContent = s.lastAlt == null ? '–' : `${Math.round(s.lastAlt)} m`;
  const line = trackLine(r.state);
  liveMap()?.getSource('draft')?.setData(line.length >= 2 ? { type: 'Feature', geometry: { type: 'LineString', coordinates: line.map(ll) }, properties: {} } : { type: 'FeatureCollection', features: [] });
}

// a track that was stopped but never saved (Back pressed, a call, a flat battery) is still on the phone: offered again
async function leftover() {
  const meta = getJson(META, null); if (!meta?.id) return null;
  const { fixes } = await recorder.read(meta.id, 0).catch(() => ({ fixes: [] })), state = createTrack(meta.startedAt);
  for (const f of fixes) addFix(state, f);
  if (trackLine(state).length < 2) { localStorage.removeItem(META); return null; }
  return { id: meta.id, state, read: fixes.length };
}

async function startView(ctx) {
  const local = getJson(LOCAL, []), old = await leftover();
  if (old) { rec = old; return `<div class="narrow"><h1>Track belum disimpan</h1><p class="lead">Rekaman ${fmtTime(new Date(old.state.startedAt).toISOString())} sudah berhenti, tapi belum disimpan.</p>${await saveForm(ctx)}<button type="button" class="btn danger" data-act="drop-track">Buang track ini</button></div>`; }
  return `<div class="narrow">
    <h1>Rekam track</h1>
    <p class="lead">Jarak, waktu bergerak, dan naik turun dicatat dari GPS. ${recorder.native ? 'Tetap merekam walau layar mati.' : 'Di browser, layar harus tetap menyala.'}</p>
    <button type="button" class="btn primary big-btn" data-act="start">Mulai rekam</button>
    <p class="msg bad" id="t-msg" role="alert">${esc(errMsg)}</p>
    ${local.length ? `<h2>Track di HP ini</h2><ul class="list rows">${local.slice().reverse().map((t) => `<li><div><b>${esc(t.name || 'Track')}</b><small>${km(t.distance)}, ${hms(t.movingMs)} bergerak, ${fmtTime(new Date(t.startedAt).toISOString())}</small></div><a class="btn small" href="#/catat?id=${encodeURIComponent(t.id)}">Buka</a></li>`).join('')}</ul>` : ''}
  </div>`;
}

function runView() {
  return `<div class="mapwrap">${mapHtml('', '#/peta')}
    <div class="deck">
      <dl class="cells two">
        <div><dt>Jarak</dt><dd id="t-dist">0 m</dd></div><div><dt>Bergerak</dt><dd id="t-moving">0:00:00</dd></div>
        <div><dt>Naik / turun</dt><dd id="t-climb">0 / 0 m</dd></div><div><dt>Elevasi GPS</dt><dd id="t-alt">–</dd></div>
      </dl>
      <div class="btns">
        <button type="button" class="btn" data-act="mark">Tandai titik</button>
        <button type="button" class="btn hold" data-act="finish" aria-label="Tahan untuk selesai"><span class="fill"></span><span class="lbl">Tahan untuk selesai</span></button>
      </div>
    </div>
    <div id="sheet" class="sheet" hidden></div>
  </div>`;
}

export async function trackView(ctx) {
  const st = await recorder.status();
  setBar('Rekam track', '#/peta', st.running);
  if (!st.running) return startView(ctx);
  document.body.classList.add('fullmap');
  return runView();
}

export async function trackMounted(ctx) {
  const st = await recorder.status();
  if (!st.running) return;
  const meta = getJson(META, { id: st.id, startedAt: Date.now() });
  stopPolling(); rec = { id: st.id, state: createTrack(meta.startedAt), read: 0, timer: setInterval(poll, 1000) };
  bindHold(ctx); poll(); // the figures and the button do not wait for the map
  if (recorder.native) recorder.start(st.id).catch(() => {}); // revive the service if Android stopped it; same id just carries on
  await mountMap($('map'), ctx, { follow: true });
}

function bindHold(ctx) {
  const btn = document.querySelector('[data-act=finish]');
  let t = null;
  const cancel = () => { clearTimeout(t); btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', () => { btn.classList.add('holding'); t = setTimeout(() => { cancel(); finish(ctx); }, HOLD_MS); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, cancel));
}

async function saveForm(ctx) {
  const s = trackStats(rec.state), types = await ctx.types(), canServer = !READONLY.includes(ctx.me.role) && types.some((t) => t.code === 'track' && t.can_write), pits = ctx.me.pits || PITS, last = getJson('gp_last', {}).pit;
  const d = new Date(rec.state.startedAt || Date.now()), p2 = (x) => String(x).padStart(2, '0');
  return `<dl class="cells"><div><dt>Jarak</dt><dd>${km(s.distance)}</dd></div><div><dt>Bergerak</dt><dd>${hms(s.movingMs)}</dd></div><div><dt>Naik</dt><dd>${Math.round(s.ascent)} m</dd></div></dl>
    <label class="field">Nama track<input id="tname" placeholder="Kosongkan untuk nama otomatis" data-auto="Track ${p2(d.getDate())}-${p2(d.getMonth() + 1)} ${p2(d.getHours())}.${p2(d.getMinutes())}" autocomplete="off"></label>
    ${canServer ? `<label class="field">Pit<select id="tpit">${pits.map((p) => `<option ${p === last ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
    <button type="button" class="btn primary" data-act="save-server">Simpan ke server</button>` : ''}
    <button type="button" class="btn" data-act="save-local">Simpan di HP saja</button>`;
}
async function finish(ctx) {
  await rec.reading; await poll();
  stopPolling();
  await recorder.stop(); // from here the track is on the phone and offered again until it is saved
  const sh = $('sheet'); if (!sh) return ctx.render();
  sh.hidden = false; sh.innerHTML = `<div class="sheet-head"><div><b>Track selesai</b><small>Simpan supaya tampil di peta</small></div></div>${await saveForm(ctx)}`;
}

// tracks kept on this phone only, as map rows (UTM line) for the map and "Titik saya"
export const localTracks = () => getJson(LOCAL, []).filter((t) => t.line?.length > 1).map((t) => ({
  id: t.id, local: true, type_code: 'track', name: t.name || 'Track', pit: '', geom: { type: 'LineString', coordinates: t.line },
  updated_at: new Date(t.startedAt || Date.now()).toISOString(), attrs: { jarak_m: Math.round(t.distance || 0), ...(t.style ? { style: t.style } : {}) } }));
export const updateLocalTrack = (id, { name, style }) => localStorage.setItem(LOCAL, JSON.stringify(getJson(LOCAL, []).map((t) => (t.id === id ? { ...t, name, style } : t))));
export const deleteLocalTrack = (id) => localStorage.setItem(LOCAL, JSON.stringify(getJson(LOCAL, []).filter((t) => t.id !== id)));

function done(ctx, text) { recorder.discard(rec.id); localStorage.removeItem(META); rec = null; toast(text); ctx.back('#/peta'); }

export const trackActions = {
  async start(ctx) {
    const id = crypto.randomUUID(); errMsg = '';
    const denied = (e) => {
      errMsg = e?.code === 1 || /izin|denied/i.test(e?.message || '') ? 'Izin lokasi ditolak. Izinkan lokasi untuk aplikasi ini di pengaturan HP.' : (e?.message || 'GPS tidak tersedia');
      if (location.hash === '#/track') ctx.render();
    };
    recorder.onError = async (e) => { if (e?.code !== 1) return; await recorder.stop(); localStorage.removeItem(META); denied(e); }; // only a refusal stops; a timeout just waits for the next fix
    if (recorder.native && !localStorage.getItem(BATTERY_OK)) {
      localStorage.setItem(BATTERY_OK, '1');
      await ask('Supaya track tidak terputus saat layar mati', { text: 'Huawei: Pengaturan, Aplikasi, Peluncuran aplikasi, mosz map, Kelola manual, lalu aktifkan semua.\n\nHP lain: izinkan mosz map berjalan tanpa batasan baterai di layar berikutnya.', ok: 'Lanjut', no: '' });
      try { await window.Capacitor.Plugins.Gps.batterySettings(); } catch { /* settings screen missing on some phones */ }
    }
    try {
      localStorage.setItem(META, JSON.stringify({ id, startedAt: Date.now() }));
      await recorder.start(id);
    } catch (e) { localStorage.removeItem(META); return denied(e); }
    ctx.render();
  },
  mark(ctx) {
    const f = freshFix();
    if (!f) return toast('Belum ada posisi GPS yang akurat');
    ctx.go(`#/catat?e=${f.e.toFixed(1)}&n=${f.n.toFixed(1)}`); // recording carries on in the background
  },
  async 'save-server'(ctx) {
    if (!rec) return; // tapped twice
    const s = trackStats(rec.state), line = trackLine(rec.state);
    if (line.length < 2) { toast('Track terlalu pendek untuk disimpan sebagai garis'); return; }
    const name = $('tname').value.trim();
    ctx.outbox.add({ type_code: 'track', name, name_locked: Boolean(name), pit: $('tpit').value, geom: { type: 'LineString', coordinates: line.map(([e, n]) => [Math.round(e * 10) / 10, Math.round(n * 10) / 10]) },
      attrs: { jarak_m: Math.round(s.distance), durasi_min: Math.round(s.movingMs / 60000), naik_m: Math.round(s.ascent), turun_m: Math.round(s.descent) }, note: '' });
    done(ctx, navigator.onLine === false ? 'Track tersimpan di HP, dikirim saat ada sinyal' : 'Track tersimpan'); ctx.sync();
  },
  'save-local'(ctx) {
    if (!rec) return;
    const s = trackStats(rec.state);
    const all = getJson(LOCAL, []);
    all.push({ id: rec.id, name: $('tname').value.trim() || $('tname').dataset.auto, startedAt: rec.state.startedAt, distance: s.distance, movingMs: s.movingMs, ascent: s.ascent, descent: s.descent, line: trackLine(rec.state) });
    localStorage.setItem(LOCAL, JSON.stringify(all));
    done(ctx, 'Track tersimpan di HP ini');
  },
  async 'drop-track'(ctx) {
    if (rec && await ask('Buang track ini?', { text: 'Rekamannya tidak bisa dikembalikan.', ok: 'Buang', danger: true })) { recorder.discard(rec.id); localStorage.removeItem(META); rec = null; ctx.render(); }
  },
};
