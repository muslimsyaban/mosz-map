import { $, esc, setBar, toast, PITS, fmtTime } from '../ui.js';
import { fromUtm50 } from '../utm.js';
import { recorder } from '../gps.js';
import { createTrack, addFix, trackStats, trackLine } from '../track.js';
import { mountMap, liveMap, freshFix } from './peta.js';

const META = 'gp_track_meta', LOCAL = 'gp_tracks_local', BATTERY_OK = 'gp_battery_ok';
const HOLD_MS = 1500;
let rec = null; // { id, state, read, timer }
let errMsg = ''; // shown on the start screen after a failed start

const getJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const km = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace('.', ',')} km`);
const hms = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

function stopPolling() { clearInterval(rec?.timer); }

async function poll() {
  if (!rec) return;
  const { fixes, total } = await recorder.read(rec.id, rec.read);
  rec.read = total;
  for (const f of fixes) addFix(rec.state, f);
  const s = trackStats(rec.state);
  if (!$('t-dist')) return stopPolling(); // left the screen
  $('t-dist').textContent = km(s.distance);
  $('t-moving').textContent = hms(s.movingMs);
  $('t-climb').textContent = `${Math.round(s.ascent)} / ${Math.round(s.descent)} m`;
  $('t-alt').textContent = s.lastAlt == null ? '-' : `${Math.round(s.lastAlt)} m`;
  const line = trackLine(rec.state);
  liveMap()?.getSource('draft')?.setData(line.length >= 2 ? { type: 'Feature', geometry: { type: 'LineString', coordinates: line.map(ll) }, properties: {} } : { type: 'FeatureCollection', features: [] });
}

function startView(ctx) {
  queueMicrotask(() => { errMsg = ''; });
  const local = getJson(LOCAL, []);
  return `<div class="narrow">
    <h1>Rekam track</h1>
    <p class="lead">Jarak, waktu bergerak, dan naik/turun dicatat dari GPS. ${recorder.native ? 'Tetap merekam walau layar mati.' : 'Di browser, layar harus tetap menyala.'}</p>
    <button class="btn primary big-btn" data-act="start">Mulai rekam</button>
    <p class="msg bad" id="t-msg" role="alert">${esc(errMsg)}</p>
    ${local.length ? `<h2>Track di HP ini</h2><ul class="list">${local.slice().reverse().map((t) => `<li><div><b>${km(t.distance)}</b>, ${hms(t.movingMs)} bergerak<br><small>${fmtTime(new Date(t.startedAt).toISOString())}</small></div></li>`).join('')}</ul>` : ''}
  </div>`;
}

function runView() {
  return `<div class="mapwrap">
    <div id="map"></div>
    <div id="gps-chip" class="chip mono" role="status">Mencari GPS...</div>
    <div class="trackpanel">
      <div class="tstats">
        <div><small>Jarak</small><b id="t-dist" class="mono">0 m</b></div>
        <div><small>Waktu bergerak</small><b id="t-moving" class="mono">0:00:00</b></div>
        <div><small>Naik / turun</small><b id="t-climb" class="mono">0 / 0 m</b></div>
        <div><small>Elevasi GPS</small><b id="t-alt" class="mono">-</b></div>
      </div>
      <div class="btns">
        <button class="btn" data-act="mark">Tandai titik</button>
        <button class="btn hold" data-act="finish" aria-label="Tahan untuk selesai"><span class="fill"></span><span class="lbl">Tahan untuk selesai</span></button>
      </div>
    </div>
    <div id="sheet" class="sheet" hidden></div>
  </div>`;
}

export async function trackView(ctx) {
  setBar('Rekam track', '#/peta', '‹ Peta');
  const st = await recorder.status();
  if (!st.running) { document.body.classList.remove('fullmap'); return startView(ctx); }
  document.body.classList.add('fullmap');
  return runView();
}

export async function trackMounted(ctx) {
  const st = await recorder.status();
  if (!st.running) return;
  const meta = getJson(META, { id: st.id, startedAt: Date.now() });
  rec = { id: st.id, state: createTrack(meta.startedAt), read: 0 };
  if (recorder.native) recorder.start(st.id).catch(() => {}); // revive the service if Android stopped it; same id just carries on
  await mountMap($('map'), ctx, { follow: true });
  await poll();
  if (!document.querySelector('[data-act=finish]')) return; // left, or location refused, while the map was loading
  rec.timer = setInterval(poll, 1000);
  bindHold(ctx);
}

function bindHold(ctx) {
  const btn = document.querySelector('[data-act=finish]');
  let t = null;
  const cancel = () => { clearTimeout(t); btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', () => { btn.classList.add('holding'); t = setTimeout(() => { cancel(); finish(ctx); }, HOLD_MS); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, cancel));
}

async function finish(ctx) {
  await poll();
  stopPolling();
  await recorder.stop();
  const s = trackStats(rec.state);
  const canServer = (await ctx.types()).some((t) => t.code === 'track' && t.can_write);
  const pits = ctx.me.pits || PITS;
  const sh = $('sheet'); sh.hidden = false;
  const d = new Date(rec.state.startedAt || Date.now()), p2 = (x) => String(x).padStart(2, '0');
  sh.innerHTML = `<div class="sheet-head"><b>Track selesai</b></div>
    <p class="mono">${km(s.distance)} · ${hms(s.movingMs)} bergerak · naik ${Math.round(s.ascent)} m</p>
    <div class="narrow" style="margin-top:12px">
      <label class="field">Nama track<input id="tname" placeholder="Kosongkan untuk nama otomatis" data-auto="Track ${p2(d.getDate())}-${p2(d.getMonth() + 1)} ${p2(d.getHours())}.${p2(d.getMinutes())}" autocomplete="off"></label>
      ${canServer ? `<label class="field">Pit<select id="tpit">${pits.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
      <button class="btn primary" data-act="save-server">Simpan ke server sebagai Track jalan</button>` : ''}
      <button class="btn" data-act="save-local">Simpan di HP saja</button>
    </div>`;
}

// tracks kept on this phone only, as map rows (UTM line) for the map and "Titik saya"
export const localTracks = () => getJson(LOCAL, []).filter((t) => t.line?.length > 1).map((t) => ({
  id: t.id, local: true, type_code: 'track', name: t.name || 'Track', pit: '', geom: { type: 'LineString', coordinates: t.line },
  updated_at: new Date(t.startedAt || Date.now()).toISOString(), attrs: { jarak_m: Math.round(t.distance || 0), ...(t.style ? { style: t.style } : {}) } }));
export const updateLocalTrack = (id, { name, style }) => localStorage.setItem(LOCAL, JSON.stringify(getJson(LOCAL, []).map((t) => (t.id === id ? { ...t, name, style } : t))));
export const deleteLocalTrack = (id) => localStorage.setItem(LOCAL, JSON.stringify(getJson(LOCAL, []).filter((t) => t.id !== id)));

function done(ctx) { recorder.discard(rec.id); localStorage.removeItem(META); rec = null; ctx.back('#/peta'); }

export const trackActions = {
  async start(ctx) {
    const id = crypto.randomUUID();
    const denied = (e) => {
      errMsg = e?.code === 1 || /izin|denied/i.test(e?.message || '') ? 'Izin lokasi ditolak. Izinkan lokasi untuk aplikasi ini di pengaturan HP.' : (e?.message || 'GPS tidak tersedia');
      if (location.hash === '#/track') ctx.render();
    };
    recorder.onError = async (e) => { if (e?.code !== 1) return; await recorder.stop(); localStorage.removeItem(META); denied(e); }; // only a refusal stops; a timeout just waits for the next fix
    if (recorder.native && !localStorage.getItem(BATTERY_OK)) {
      localStorage.setItem(BATTERY_OK, '1');
      alert('Supaya track tidak terputus saat layar mati:\n\nHuawei: Pengaturan > Aplikasi > Peluncuran aplikasi > mosz map > Kelola manual, lalu aktifkan semua.\n\nHP lain: izinkan mosz map berjalan tanpa batasan baterai (layar berikutnya).');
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
    const s = trackStats(rec.state), line = trackLine(rec.state);
    if (line.length < 2) { toast('Track terlalu pendek untuk disimpan sebagai garis'); return; }
    const name = $('tname').value.trim();
    ctx.outbox.add({ type_code: 'track', name, name_locked: Boolean(name), pit: $('tpit').value, geom: { type: 'LineString', coordinates: line.map(([e, n]) => [Math.round(e * 10) / 10, Math.round(n * 10) / 10]) },
      attrs: { jarak_m: Math.round(s.distance), durasi_min: Math.round(s.movingMs / 60000), naik_m: Math.round(s.ascent), turun_m: Math.round(s.descent) }, note: '' });
    await ctx.sync();
    done(ctx);
  },
  'save-local'(ctx) {
    const s = trackStats(rec.state);
    const all = getJson(LOCAL, []);
    all.push({ id: rec.id, name: $('tname').value.trim() || $('tname').dataset.auto, startedAt: rec.state.startedAt, distance: s.distance, movingMs: s.movingMs, ascent: s.ascent, descent: s.descent, line: trackLine(rec.state) });
    localStorage.setItem(LOCAL, JSON.stringify(all));
    done(ctx);
  },
};
