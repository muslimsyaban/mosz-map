// The map screen: what a tap opens, the + menu, readings, and going somewhere.
import { $, esc, setBar, fmtTime, toast, numEN, copyText, wordy, READONLY } from '../ui.js';
import { toUtm50, toUtm, fromUtm, fromUtm50, zoneOf, zoneName, parseZone } from '../utm.js';
import { FORMATS, coordFmt, setCoordFmt, fmtLatLon, parseLatLon } from '../coordfmt.js';
import { styleOf, navInfo, TYPE_COLORS } from '../maplayers.js';
import { checkUpdate } from '../update.js';
import { VERSION } from '../version.js';
import { appState, isWeb } from '../offline.js';
import { listMaps, listDesigns, listSurfaces } from '../tilestore.js';
import { addDesignLayer, showDesign, removeDesignLayer } from '../designmap.js';
import { forgetSurface, addReliefLayer, removeReliefLayer } from '../surfacemap.js';
import { badge, icon } from '../icons.js';
import { lineStats } from '../export.js';
import { recorder } from '../gps.js';
import { live, layerState, designOn, reliefOn, showDesignInfo, setFollow, lastFix, freshFix, ll, utmText, copyable, coordHtml, mapCentreEN, mark, mountMap, mapHtml, kopHtml, openKop, bindKop, navigateTo, sheet, closeSheet, stopNow, sheetHead, bindSheetDrag, drawFeatures, showInstruments, showInst } from './mapview.js';
import { lapisanActions, canEdit } from './lapisan.js';
import { fotoActions, photosHtml, fillPhotos } from './foto.js';
import { formSheet, catatActions } from './catat.js';

export { unmountMap, loadFeatures, showInstruments, closeSheet } from './mapview.js';

export async function petaView(ctx) {
  const ro = READONLY.includes(ctx.me.role), rec = (await recorder.status().catch(() => ({}))).running;
  setBar('Peta', '', true);
  document.body.classList.add('fullmap');
  return `<div class="mapwrap">${mapHtml(`
    <div class="mapbtns">
      <button type="button" id="btn-follow" class="fab" data-act="follow" aria-pressed="false" aria-label="Ikuti posisi GPS">${icon('follow', 24)}</button>
      <button type="button" class="fab" data-act="layers" aria-label="Lapisan dan peta PDF">${icon('layers', 24)}</button>
    </div>
    ${rec ? '<a id="rec-pill" class="update-pill rec" href="#/track">Track sedang direkam</a>' : '<a id="update" class="update-pill" hidden></a>'}
    ${ro ? '' : `<button type="button" class="fab plus" data-act="plus" aria-label="Tambah titik, garis, track, atau instrumen">${icon('plus', 30)}</button>`}`, '',
    `<div id="nav-chip" class="navchip" hidden><span id="nav-turn">${icon('go', 26)}</span><span id="nav-text" role="status"></span><button type="button" class="ib" data-act="nav-stop" aria-label="Selesai navigasi">${icon('close')}</button></div>`)}
    ${kopHtml()}
    <div id="sheet" class="sheet" hidden></div>
  </div>`;
}

// the admin's active EOM and design: fetched when the map opens (at most every 10 minutes), kept offline
let lastPull = 0;
async function pullSurfaces(ctx) {
  if (Date.now() - lastPull < 600000) return;
  lastPull = Date.now();
  let changed = false;
  try { changed = await (await import('../surfacesync.js')).syncSurfaces(ctx.api); } catch { lastPull = 0; return; } // offline: keep what this phone has
  if (!changed || !live?.map) return;
  const [designs, surfaces, maps] = await Promise.all([listDesigns(), listSurfaces(), listMaps()]);
  if (!live?.map) return;
  const st = layerState(), map = live.map;
  for (const d of live.designs || []) if (!designs.some((x) => x.id === d.id)) removeDesignLayer(map, d.id);
  for (const d of designs) { addDesignLayer(map, d, designOn(st, d, designs)); showDesign(map, d.id, designOn(st, d, designs)); } // last month's steps back when a new one arrives
  for (const x of live.surfaces || []) if (!surfaces.some((y) => y.id === x.id)) { forgetSurface(x.id); removeReliefLayer(map, x.id); }
  const kept = new Set(maps.map((m) => `pdf-${m.id}`)); // the admin retired a monthly map: its layer goes too
  for (const l of map.getStyle().layers.filter((x) => x.id.startsWith('pdf-') && !kept.has(x.id))) { map.removeLayer(l.id); map.removeSource(l.id); }
  for (const x of surfaces) addReliefLayer(map, x, reliefOn(st, x.id));
  live.designs = designs; live.surfaces = surfaces; showDesignInfo();
  toast('Desain dan EOM dari admin sudah diperbarui');
}

// a browser that keeps the app has a newer version ready: one tap, instead of closing the app and opening it twice
export function offerVersion() {
  const a = $('update'); if (!a) return false;
  a.dataset.act = 'up-reload'; a.href = '#/pembaruan'; a.textContent = 'Versi baru sudah siap. Ketuk untuk memakainya.'; a.hidden = false; return true;
}
export async function petaMounted(ctx) {
  if (window.Capacitor?.isNativePlatform?.()) checkUpdate({ version: VERSION, fetch: window.fetch.bind(window), storage: localStorage }).then((u) => {
    const a = $('update'); if (!u || !a) return;
    a.href = '#/pembaruan'; a.textContent = `Versi baru ${u.tag}. Ketuk untuk memperbarui.`; a.hidden = false;
  });
  if (isWeb()) appState().then(({ kept, fresh }) => {
    if (fresh) return offerVersion(); const a = $('update'); if (kept || !a || !matchMedia('(pointer: coarse)').matches) return;
    a.href = '#/pembaruan'; a.textContent = 'Belum bisa dibuka tanpa sinyal. Ketuk untuk menyiapkan.'; a.hidden = false;
  });
  bindSheetDrag(); bindKop();
  await mountMap($('map'), ctx, { onTap(p, ev, hit) {
    const s = $('sheet');
    if (!s.hidden && (s.dataset.typed || s.querySelector('.form'))) return p && toast('Simpan atau tutup dulu isian yang terbuka'); // what is being filled in is not lost to a stray tap
    if (!p) return stopNow() ? null : sheet(''); // a lowered window is there to be read beside the map
    return p.iid ? openInstrument(ctx, p.iid) : featureSheet(ctx, p.id, hit?.geometry);
  } });
  pullSurfaces(ctx);
}

const fmtV = (v) => (typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : String(v));
// a tapped point or line: everything that was written down, where it is, and what can be done with it
async function featureSheet(ctx, id, geom, stop = stopNow()) {
  const f = live?.rows?.find((r) => r.id === id); if (!f) return;
  const t = (await ctx.types()).find((x) => x.code === f.type_code), pt = f.geom.type === 'Point', by = ctx.names()[f.created_by], here = lastFix.value;
  live.tapped = { name: f.name || t?.label || 'titik ini', geom: geom || f.geom };
  const cells = (t?.fields || []).filter((x) => f.attrs?.[x.key] != null && f.attrs[x.key] !== '').map((x) => [x.label, `${fmtV(f.attrs[x.key])}${x.unit ? ` ${x.unit}` : ''}`]);
  if (!pt) { const s = lineStats(f.geom.coordinates); cells.unshift(['Panjang', s.length < 1000 ? `${Math.round(s.length)} m` : `${fmtV(s.length / 1000)} km`], ['Arah', `${s.bearing}°`]); }
  if (f.z != null) cells.unshift(['Elevasi', `${fmtV(f.z)} mdpl`]);
  const g = pt && fromUtm50(...f.geom.coordinates), n = pt && here && navInfo(here, { e: f.geom.coordinates[0], n: f.geom.coordinates[1] });
  const state = f.local ? 'hanya di HP ini' : ctx.outbox.denied().some((x) => x.id === id) ? 'ditolak server' : live.pendingIds?.has(id) ? 'belum terkirim' : '';
  sheet(`${sheetHead(esc(f.name || 'Belum bernama'), `${esc(t?.label || f.type_code)}${f.pit ? `, Pit ${esc(f.pit)}` : ''}`, badge(f.type_code, styleOf(f).color))}
    ${f.attrs?.prioritas ? `<p class="urgent"><span class="lvl lvl3">Prioritas</span>${canEdit(ctx, f) ? `<button type="button" class="link" data-act="urgent-off" data-id="${esc(f.id)}">Sudah ditangani</button>` : ''}</p>` : ''}${pt ? `<p class="at">${coordHtml(g.lat, g.lon)}<button type="button" class="ib" data-act="copy" data-text="${esc(copyable(g.lat, g.lon, f.z))}" aria-label="Salin koordinat">${icon('copy', 20)}</button></p>${n ? `<p class="hint">${n.dist < 1000 ? `${n.dist} m` : `${fmtV(n.dist / 1000)} km`} ${n.compass} dari Anda</p>` : ''}` : ''}
    ${cells.length ? `<dl class="cells">${cells.map(([l, v]) => `<div${wordy(v)}><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
    ${f.note ? `<p>${esc(f.note)}</p>` : ''}
    ${photosHtml(f.id)}
    <p class="hint">${fmtTime(f.created_at || f.updated_at)}${by ? `, ${esc(by)}` : ''}${state ? `, ${state}` : ''}</p>
    <div class="btns">${f.type_code === 'rockmass' ? `<button type="button" class="btn primary" data-act="rm-open" data-id="${esc(f.id)}">Buka rock mass</button>` : ''}<button type="button" class="btn" data-act="nav">${icon('go', 18)}Navigasi ke sini</button>${canEdit(ctx, f) ? `<button type="button" class="btn" data-act="edit" data-id="${esc(f.id)}">${icon('edit', 18)}Ubah</button>` : ''}</div>`, false, stop);
  mark(pt ? f.geom.coordinates : null);
  await fillPhotos(ctx, f.id, !READONLY.includes(ctx.me.role));
}

// ---------- an instrument's sheet ----------
async function openInstrument(ctx, id, stop = stopNow()) {
  const m = await import('./instrumen.js');
  const show = async (again) => { sheet(await m.instrumentSheetHtml(ctx, id), again, stop); const form = document.querySelector('#sheet form.reading'); if (form) await m.bindReading(ctx, form); await m.sheetChart(ctx, id); };
  await show(); showInst(id);
  const i = (await m.instData(ctx)).instruments.find((x) => x.id === id); if (i?.e != null && i.n != null) mark([i.e, i.n]);
  // someone else may have read it this morning: refreshed underneath, unless a number is being typed already
  if (m.staleInst(60000) && await m.pullInst(ctx) && document.querySelector(`#sheet form.reading[data-iid="${CSS.escape(id)}"]`) && !$('sheet').dataset.typed && !$('sheet').contains(document.activeElement)) await show(true);
}

const tile = (act, mark, label, extra = '') => `<button type="button" class="tile" data-act="${act}" ${extra}>${mark}<span>${esc(label)}</span></button>`;
export const petaActions = {
  ...lapisanActions, ...fotoActions, ...catatActions,
  close() { sheet(''); },
  async 'urgent-off'(ctx, el) { // dealt with: the mark goes, the point and its photos stay
    const f = ctx.feature(el.dataset.id); if (!f) return; const { prioritas, ...attrs } = f.attrs; ctx.outbox.add({ ...f, attrs }); toast('Tanda prioritas dihapus');
    await drawFeatures(ctx); await featureSheet(ctx, f.id); ctx.sync();
  },
  follow() {
    if (!live) return;
    if (live.gpsBad) live.startGps(); // refused before: asked again
    setFollow(!live.following);
    const f = lastFix.value; if (!live.following) return;
    if (f) live.map.easeTo({ center: [f.lon, f.lat], duration: 400 }); else toast('Mencari GPS, peta pindah sendiri setelah ketemu');
  },
  // everything that can be recorded, one tap from its form; only the kinds this member may fill in
  async plus(ctx) {
    const { KIND_COLOR } = await import('./instrumen.js'), can = (await ctx.types()).filter((t) => t.can_write), of = (k) => can.filter((t) => t.kind === k);
    const part = (title, tiles) => (tiles ? `<h3>${title}</h3><div class="tiles">${tiles}</div>` : '');
    const f = live?.following && freshFix(), at = f ? `Dicatat di posisi GPS Anda, ±${Math.round(f.acc)} m` : 'Dicatat di tanda + di peta';
    sheet(`${sheetHead('Tambah', at)}
      ${part('Titik', of('titik').map((t) => tile('add-titik', badge(t.code, TYPE_COLORS[t.code] || '#4b5f6b'), t.label, `data-type="${t.code}"`)).join(''))}
      ${part('Garis', of('garis').map((t) => (t.code === 'track' ? tile('add-track', badge('track', TYPE_COLORS.track), 'Rekam track') : tile('add-garis', badge(t.code, TYPE_COLORS[t.code] || '#4b5f6b'), t.label, `data-type="${t.code}"`))).join(''))}
      ${part('Instrumen baru', of('instrumen').map((t) => tile('add-titik', badge(t.code, KIND_COLOR[t.code], true), t.label, `data-type="${t.code}"`)).join('') + (of('instrumen').some((t) => t.code !== 'crack') ? tile('rain', badge('rain', '#0b62d6', true), 'Curah hujan') : ''))}
      ${part('Alat', tile('ukur', icon('ruler', 26), 'Ukur') + tile('penampang', icon('section', 26), 'Penampang') + tile('goto', icon('goto', 26), 'Ke koordinat'))}`);
  },
  // a new point goes to the GPS fix while the map follows it, otherwise to the centre crosshair (as in Avenza)
  'add-titik'(ctx, el) {
    const { e, n } = (live?.following && freshFix()) || mapCentreEN();
    ctx.go(`#/catat?e=${e.toFixed(1)}&n=${n.toFixed(1)}${el?.dataset.type ? `&type=${el.dataset.type}` : ''}`);
  },
  'add-garis'(ctx, el) { ctx.go(`#/garis${el.dataset.type ? `?type=${el.dataset.type}` : ''}`); },
  'add-track'(ctx) { ctx.go('#/track'); },
  ukur(ctx) { ctx.go('#/garis?ukur'); },
  penampang(ctx) { ctx.go('#/garis?ukur&penampang'); },
  'rm-open'(ctx, el) { closeSheet(); ctx.go(`#/rm?id=${el.dataset.id}`); },

  // correcting what the window is about, in that same window: afterwards it is as high as it was
  edit(ctx, el) { const { id } = el.dataset, stop = stopNow(); return formSheet(ctx, { id }, async (gone) => { await drawFeatures(ctx); return gone ? sheet('') : featureSheet(ctx, id, null, stop); }); },
  'inst-edit'(ctx, el) { const { id } = el.dataset, stop = stopNow(); return formSheet(ctx, { iid: id }, (gone) => { showInstruments(ctx, true); return gone ? sheet('') : openInstrument(ctx, id, stop); }); },

  // instruments
  'inst-open'(ctx, el) { return openInstrument(ctx, el.dataset.id); },
  async 'inst-nav'(ctx, el) {
    const i = (await (await import('./instrumen.js')).instData(ctx)).instruments.find((x) => x.id === el.dataset.id); if (!i) return;
    navigateTo({ e: i.e, n: i.n, name: i.id }); sheet('');
  },
  async 'rd-save'(ctx) {
    const form = document.querySelector('#sheet form.reading'), m = await import('./instrumen.js');
    if (form && await m.saveReading(ctx, form)) { document.activeElement?.blur(); await openInstrument(ctx, form.dataset.iid); showInstruments(ctx, true); }
  },
  'rd-pick'(ctx, el) { const d = $('rd-date'); if (!d) return; d.value = el.dataset.date; d.dispatchEvent(new Event('change')); d.scrollIntoView({ block: 'center' }); },
  async 'rd-del'(ctx, el) { const id = document.querySelector('#sheet form.reading')?.dataset.iid, m = await import('./instrumen.js'); if (id && await m.deleteReading(ctx, id, el.dataset.date)) { await openInstrument(ctx, id); showInstruments(ctx, true); } },
  async rain(ctx) { const m = await import('./instrumen.js'); sheet(await m.rainSheetHtml(ctx)); await m.bindRain(ctx); },
  async 'rn-save'(ctx) { const m = await import('./instrumen.js'); if (await m.saveRain(ctx)) sheet(''); },

  menu() { $('menu').click(); },
  'up-reload'() { location.reload(); },
  // coordinates and going there. On a tablet the block is always open, so a tap goes to the format at once
  'coord-more'() { if (matchMedia('(min-width: 900px)').matches) petaActions['coord-fmt'](); else openKop(); },
  'coord-copy'() { const m = live.map.getCenter().wrap(); return copyText(copyable(m.lat, m.lng, live.z)); },
  copy: (ctx, el) => copyText(el.dataset.text),
  'coord-fmt'() {
    const m = live.map.getCenter().wrap(), cur = coordFmt();
    sheet(`${sheetHead('Format koordinat')}<ul class="list rows">${FORMATS.map(([k, name]) => `<li data-act="coord-set" data-f="${k}" role="button" tabindex="0" aria-pressed="${k === cur}"><span class="radio${k === cur ? ' on' : ''}"></span><div><b>${name}</b><small>${esc(k === 'utm' ? utmText(m.lat, m.lng) : fmtLatLon(m.lat, m.lng, k))}</small></div></li>`).join('')}</ul>`);
  },
  'coord-set'(ctx, el) { setCoordFmt(el.dataset.f); sheet(''); live.map.fire('moveend'); },
  goto() {
    const m = live.map.getCenter().wrap(), z = zoneOf(m.lat, m.lng), { e, n } = toUtm(m.lat, m.lng, z), utm = coordFmt() === 'utm';
    sheet(`${sheetHead('Ke koordinat', utm ? 'UTM, meter' : 'Lintang dan bujur')}
      ${utm ? `<div class="row2"><label class="field">Easting<input id="goto-e" inputmode="decimal" value="${Math.round(e)}"></label>
      <label class="field">Northing<input id="goto-n" inputmode="decimal" value="${Math.round(n)}"></label></div>
      <label class="field">Zona<input id="goto-z" maxlength="4" value="${zoneName(z)}"></label>`
      : `<label class="field">Lintang, bujur<input id="goto-ll" value="${esc(fmtLatLon(m.lat, m.lng, coordFmt()))}"></label>
      <p class="hint">Desimal, derajat menit detik, atau derajat menit. Boleh pakai N/S/E/W.</p>`}
      <p class="msg bad" id="goto-msg" role="alert"></p>
      <button type="button" class="btn primary" data-act="goto-go">Pergi dan navigasi</button>`);
    $('goto-e')?.addEventListener('input', (ev) => { // a coordinate copied from this app, or any "577476, 109111", pasted in one go
      const p = ev.target.value.match(/(\d{6})(?:[.,]\d+)?\D+(\d{5,7})(?!\d)(?:.*?(\d{1,2}\s?[NS])\b)?/i); if (!p) return;
      ev.target.value = p[1]; $('goto-n').value = p[2]; if (p[3]) $('goto-z').value = p[3].toUpperCase();
    });
  },
  'goto-go'() {
    let p;
    if ($('goto-ll')) {
      p = parseLatLon($('goto-ll').value);
      if (!p) { $('goto-msg').textContent = 'Lintang dan bujur tidak terbaca. Contoh: 1.185056, 117.693194'; return; }
    } else {
      const u = numEN($('goto-e').value, $('goto-n').value), z = parseZone($('goto-z').value);
      if (!z) { $('goto-msg').textContent = 'Zona ditulis seperti 50N atau 51S.'; return; }
      if (!u) { $('goto-msg').textContent = 'Isi Easting dan Northing yang benar (meter).'; return; }
      p = fromUtm(u.e, u.n, z);
    }
    // shortcut: positions are stored as 50N metres, exact within 30 degrees of 117 E (all Indonesia); store lat/lon before going further
    if (Math.abs(p.lon - 117) > 30 || Math.abs(p.lat) > 60) { $('goto-msg').textContent = 'Titik itu terlalu jauh dari Indonesia.'; return; }
    const { e, n } = toUtm50(p.lat, p.lon);
    setFollow(false); live.map.jumpTo({ center: ll(e, n) });
    navigateTo({ e, n, name: utmText(p.lat, p.lon) });
    sheet('');
  },
  nav() {
    const t = live?.tapped; if (!t?.geom) return;
    // a point is its own target; for a line, the vertex nearest to where we stand
    const here = lastFix.value || mapCentreEN(), f = t.geom, utm = f.type === 'Point' && Math.abs(f.coordinates[0]) > 360 ? [{ e: f.coordinates[0], n: f.coordinates[1] }]
      : (f.type === 'Point' ? [f.coordinates] : f.type === 'LineString' ? f.coordinates : f.coordinates.flat()).map(([lon, lat]) => toUtm50(lat, lon));
    const best = utm.reduce((a, b) => (Math.hypot(b.e - here.e, b.n - here.n) < Math.hypot(a.e - here.e, a.n - here.n) ? b : a));
    navigateTo({ e: best.e, n: best.n, name: t.name });
    sheet('');
  },
  'nav-stop'() { navigateTo(null); },
};
