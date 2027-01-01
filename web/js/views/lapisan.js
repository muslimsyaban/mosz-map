// Lapisan: maps, designs and EOM on this phone, and the lists of lines, points and instruments.
import { $, esc, fmtTime, ask, mb, READONLY } from '../ui.js';
import { basemapKey, cachedKey, setBasemap } from '../basemap.js';
import { styleOf } from '../maplayers.js';
import { VERSION } from '../version.js';
import { listMaps, deleteMap, saveMap, deleteTilesFrom, listDesigns, saveDesign, deleteDesign, listSurfaces, deleteSurface } from '../tilestore.js';
import { addDesignLayer, showDesign, removeDesignLayer, showDesignPoints } from '../designmap.js';
import { forgetSurface, addReliefLayer, showRelief, removeReliefLayer } from '../surfacemap.js';
import { nativePdf, DETAIL_Z } from '../pdfrender.js';
import { parseDxf, swatch } from '../dxf.js';
import { ROLES, defaultRoles, buildDesign } from '../design.js';
import { limitRings, clipDesign, knownRows, OUTSIDE } from '../pitlimit.js';
import { badge, icon } from '../icons.js';
import { live, layerState, saveLayers, GRID, gridOf, designOn, surfaceOn, reliefOn, ordered, applyOrder, applyToggles, addPdfLayer, mapsById, showDesignInfo, setFollow, drawFeatures, flyToEN, fitEN, sheet, stopNow, sheetHead, showInst, showInstruments } from './mapview.js';

const mapById = async (id) => (await listMaps()).find((x) => x.id === id), designById = async (id) => (await listDesigns()).find((x) => x.id === id), surfaceById = async (id) => (await listSurfaces()).find((x) => x.id === id);
export const canEdit = (ctx, f) => !!f && (f.local || (!READONLY.includes(ctx.me.role) && (f.created_by === ctx.me.member_id || !f.created_by || ['admin', 'supervisor'].includes(ctx.me.role))));

export const lapisanActions = {
  layers: (ctx) => layersSheet(ctx),
  ltab: (ctx, el) => layersSheet(ctx, '', el.dataset.tab),
  'inst-vis'(ctx, el) {
    const st = layerState(); st.instOff = { ...st.instOff };
    st.instOff[el.dataset.kind] = !el.checked;
    saveLayers(st); if (live?.map) applyToggles(live.map, st); if (live?.keep) showInstruments(ctx, true);
  },
  'inst-fly'(ctx, el) { flyToEN(Number(el.dataset.e), Number(el.dataset.n)); sheet(''); showInst(el.dataset.id); },
  'feat-vis'(ctx, el) {
    const st = layerState(); st.hidden = { ...st.hidden };
    if (el.checked) delete st.hidden[el.dataset.id]; else st.hidden[el.dataset.id] = true;
    saveLayers(st); drawFeatures(ctx);
  },
  'feat-edit'(ctx, el) { ctx.go(`#/catat?id=${encodeURIComponent(el.dataset.id)}`); },
  fly(ctx, el) {
    const f = live?.rows?.find((r) => r.id === el.dataset.id); if (!f) return;
    const c = f.geom.type === 'Point' ? f.geom.coordinates : f.geom.coordinates[Math.floor(f.geom.coordinates.length / 2)];
    flyToEN(c[0], c[1]); sheet('');
  },
  'pdf-pick'(ctx) { if (nativePdf()) return runImport(ctx, null); $('pdf-file').click(); },
  'import-cancel'() { importing?.abort(); },
  async 'pdf-get'(ctx, el) {
    const row = adminPdfs.find((r) => r.id === el.dataset.id); if (!row) return;
    $('sheet').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    $('layer-msg').textContent = `Mengunduh ${row.name}${row.meta?.bytes ? ` (${mb(row.meta.bytes)})` : ''}... sebaiknya pakai WiFi`;
    let bytes;
    try { bytes = await ctx.api.downloadSurface(row); } catch (e) { return layersSheet(ctx, e.code === 'offline' ? 'Tidak ada sinyal. Coba lagi saat ada internet.' : 'Gagal mengunduh peta.'); }
    await runImport(ctx, new File([bytes], `${row.name}.pdf`, { type: 'application/pdf' }), row);
  },
  'ortho-pick'() { $('ortho-file').click(); },
  'dxf-pick'() { $('dxf-file').click(); },
  'eom-pick'() { $('eom-file').click(); },
  async 'surface-zoom'(ctx, el) { const x = await surfaceById(el.dataset.surface); if (x && live) { fitEN(x.bbox); sheet(''); } },
  async 'surface-del'(ctx, el) {
    const x = await surfaceById(el.dataset.surface); if (!x || !(await ask(`Hapus EOM ${x.name} dari HP ini?`, { ok: 'Hapus', danger: true }))) return;
    await deleteSurface(x.id); forgetSurface(x.id); removeReliefLayer(live?.map, x.id);
    const st = layerState(); delete st.surfaces?.[x.id]; saveLayers(st);
    if (live) live.surfaces = await listSurfaces(); showDesignInfo();
    await layersSheet(ctx);
  },
  async 'dxf-save'(ctx) {
    if (!dxfPending) return;
    const roles = {}; $('sheet').querySelectorAll('[data-colour]').forEach((el) => { roles[el.dataset.colour] = el.value; });
    const whole = buildDesign(dxfPending.parsed, roles, $('dxf-name').value.trim() || dxfPending.name), design = clipDesign(whole, limitRings(knownRows(ctx)));
    if (!design.lines.length) { $('dxf-msg').textContent = whole.lines.length ? OUTSIDE : 'Semua warna diabaikan. Pilih minimal satu warna.'; return; }
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
    localStorage.setItem(DXF_ROLES, JSON.stringify({ ...saved, ...roles }));
    const rec = { id: crypto.randomUUID(), name: design.name, created: Date.now(), final: $('dxf-kind').value === 'final', roles, design };
    await saveDesign(rec); dxfPending = null;
    if (live?.map) { live.designs = await listDesigns(); addDesignLayer(live.map, rec, true); fitEN(design.bbox, 0); }
    await layersSheet(ctx, `${design.name} siap dipakai (${design.lines.length} garis).`);
  },
  async 'design-zoom'(ctx, el) { const d = await designById(el.dataset.design); if (d && live) { fitEN(d.design.bbox); sheet(''); } },
  async 'design-del'(ctx, el) {
    const d = await designById(el.dataset.design); if (!d || !(await ask(`Hapus desain ${d.name} dari HP ini?`, { ok: 'Hapus', danger: true }))) return;
    removeDesignLayer(live?.map, d.id); await deleteDesign(d.id);
    const st = layerState(); delete st.designs?.[d.id]; saveLayers(st);
    if (live) live.designs = await listDesigns(); showDesignInfo();
    await layersSheet(ctx);
  },
  async 'map-zoom'(ctx, el) { const m = await mapById(el.dataset.map); if (m && live) { setFollow(false); live.map.fitBounds(m.bounds, { padding: 30, duration: 500 }); } sheet(''); },
  async 'map-rename'(ctx, el) {
    const m = await mapById(el.dataset.map); if (!m) return;
    const name = (await ask('Ganti nama peta', { label: 'Nama', value: m.name, ok: 'Simpan' }))?.trim(); if (!name) return;
    m.name = name; await saveMap(m); if (mapsById.get(m.id)) mapsById.get(m.id).name = name;
    await layersSheet(ctx);
  },
  'map-up': (ctx, el) => moveMap(ctx, el.dataset.map, -1),
  'map-down': (ctx, el) => moveMap(ctx, el.dataset.map, 1),
  async 'map-clear'(ctx, el) {
    const m = await mapById(el.dataset.map);
    if (!m || !(await ask(`Hapus detail zoom dekat ${m.name}?`, { text: 'Peta tetap ada. Detailnya digambar ulang saat dilihat lagi.', ok: 'Hapus detail' }))) return;
    if (m.native) await nativePdf()?.remove({ id: m.id, fromZ: DETAIL_Z + 1 });
    await deleteTilesFrom(m.id, DETAIL_Z + 1);
    await layersSheet(ctx, `Detail zoom dekat dihapus dari ${m.name}.`);
  },
  async 'map-del'(ctx, el) {
    const m = await mapById(el.dataset.map); if (!m || !(await ask(`Hapus peta ${m.name} dari perangkat ini?`, { ok: 'Hapus', danger: true }))) return;
    const map = live?.map; if (map?.getLayer(`pdf-${m.id}`)) { map.removeLayer(`pdf-${m.id}`); map.removeSource(`pdf-${m.id}`); }
    if (m.native) await nativePdf()?.remove({ id: m.id });
    await deleteMap(m.id);
    const st = layerState(); delete st.maps[m.id]; st.order = st.order.filter((id) => id !== m.id); saveLayers(st);
    await layersSheet(ctx);
  },
};

async function moveMap(ctx, id, step) {
  const maps = await listMaps(), st = layerState(), ids = ordered(maps, st).map((m) => m.id);
  const i = ids.indexOf(id), j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  st.order = ids; saveLayers(st);
  if (live?.map) applyOrder(live.map, maps, st);
  await layersSheet(ctx, '', 'peta', id);
}

async function sizeOf(m) {
  if (!m.native) return m.size;
  try { const u = await nativePdf().usage({ id: m.id }); return u.pdf + u.tiles; } catch { return m.size; }
}

let importing = null; // AbortController of the import running now
let adminPdfs = []; // the admin's monthly maps this phone has not downloaded yet (filled by layersSheet)
// one import at a time: progress, a cancel button, the screen kept on
async function withProgress(ctx, start, busyText, work) {
  const bar = $('import-progress'), out = $('layer-msg'), s = $('sheet');
  importing = new AbortController();
  s.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const cancel = $('import-cancel'); cancel.hidden = false; cancel.disabled = false;
  bar.hidden = false; out.textContent = start; bar.scrollIntoView({ block: 'nearest' });
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not offered by this WebView: the user keeps the screen on */ }
  try {
    const done = await work({ signal: importing.signal, onProgress: (f) => { bar.firstElementChild.style.width = `${Math.round(f * 100)}%`; out.textContent = `${busyText}: ${Math.round(f * 100)}%`; } });
    await layersSheet(ctx, done);
  } catch (e) {
    await layersSheet(ctx, e.name === 'AbortError' || e.code === 'CANCEL' ? 'Impor dibatalkan.' : (e.message || 'Gagal memproses file'));
  } finally { importing = null; lock?.release().catch(() => {}); }
}
const runImport = (ctx, file, row = null) => withProgress(ctx, 'Memproses peta... layar jangan ditutup', 'Memproses peta', async (opts) => {
  const mod = await import('../pdfimport.js'), serverId = row?.id;
  const m = file && !(row && nativePdf()) ? await mod.importPdf(file, { ...opts, serverId }) : await mod.importPdfNative({ ...opts, file, serverId });
  if (live?.map) { addPdfLayer(live.map, m, layerState()); applyOrder(live.map, await listMaps(), layerState()); setFollow(false); live.map.fitBounds(m.bounds, { padding: 30, duration: 0 }); }
  import('../pdfrender.js').then(({ prepareDetail }) => prepareDetail(m)); // field zoom keeps coming in the background
  return `${m.name} siap dipakai (${mb(await sizeOf(m))}).`;
});
// Orthophotos: one or more files at once; a .tfw, .eww or .prj picked along goes with the picture of the same name
const BESIDE = /\.(tfw|tifw|eww|wld|prj)$/i, IGNORED = /\.(ovr|xml|ers|ini|txt|kml|jpg|png)$/i, stem = (f) => f.name.replace(/\.[^.]+$/, '').toLowerCase();
const runOrthoImport = (ctx, files) => withProgress(ctx, 'Membaca ortho... jangan ditutup dulu', 'Membaca ortho', async ({ signal, onProgress }) => {
  const { importOrtho } = await import('../ortho.js'), side = files.filter((f) => BESIDE.test(f.name)), pictures = files.filter((f) => !BESIDE.test(f.name) && !IGNORED.test(f.name)), done = []; if (!pictures.length) throw new Error('Pilih file .ecw atau .tif-nya.');
  for (const [i, f] of pictures.entries()) {
    const m = await importOrtho([f, ...side.filter((s) => pictures.length === 1 || stem(s) === stem(f))], { signal, onProgress: (p) => onProgress((i + p) / pictures.length) }).catch((e) => { throw pictures.length > 1 && e.name !== 'AbortError' ? new Error(`${f.name}: ${e.message}`) : e; });
    done.push(m); if (live?.map) { addPdfLayer(live.map, m, layerState()); applyOrder(live.map, await listMaps(), layerState()); } // at once, because the next file may fail
  }
  if (live?.map) { setFollow(false); live.map.fitBounds(done[0].bounds, { padding: 30, duration: 0 }); }
  return `${done.map((m) => m.name).join(' dan ')} siap dipakai.${done.some((m) => m.geo.crs.guessed) ? ' Zonanya tidak tertulis di file, jadi dianggap UTM 50N. Cek letaknya.' : ''}`;
});
// EOM: built in a worker (big files take a while and need memory), then read under the crosshair
const runEomImport = (ctx, file) => withProgress(ctx, `Memproses EOM (${mb(file.size)})... layar jangan ditutup`, 'Memproses EOM', async (opts) => {
  const { importEom } = await import('../eomimport.js'), m = await importEom(file, { ...opts, rings: limitRings(knownRows(ctx)) });
  if (live) { live.surfaces = await listSurfaces(); if (live.map) addReliefLayer(live.map, m, false); showDesignInfo(); }
  return `${m.name} siap dipakai (${mb(m.bytes)}).`;
});

let lseq = 0;
export async function layersSheet(ctx, msg = '', tab = 'peta', openMap = '') { // the Lapisan button and import messages always land on Peta
  const box = $('sheet'); if (!box) return;
  const seq = ++lseq, still = () => seq === lseq && box.isConnected && !box.hidden && !box.classList.contains('closing') && !!box.querySelector('.ltabs');
  const TABS = [['peta', 'Peta'], ['garis', 'Garis'], ['titik', 'Titik']], types = await ctx.types(); if (types.some((t) => t.kind === 'instrumen')) TABS.push(['inst', 'Instrumen']);
  const head = `${sheetHead('Lapisan')}<div class="tabs ltabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" class="tab${k === tab ? ' on' : ''}" role="tab" aria-selected="${k === tab}" data-act="ltab" data-tab="${k}">${l}</button>`).join('')}</div>`;
  const same = !box.hidden && !box.classList.contains('closing') && box.querySelector('.tab.on')?.dataset.tab === tab, stop = box.querySelector('.ltabs') ? stopNow() : ''; // another tab at the same height
  if (!same) sheet(`${head}<p class="loading" role="status">Memuat lapisan...</p>`, false, stop);
  if (tab === 'inst') {
    const html = await (await import('./instrumen.js')).instrumentListHtml(ctx, layerState().instOff || {});
    if (!still()) return;
    sheet(head + html, same, stop); filterList(); return;
  }
  if (tab !== 'peta') return featureTab(ctx, tab, head, types, stop);
  const st = layerState(), maps = ordered(await listMaps(), st);
  const [designs, surfaces] = await Promise.all([listDesigns(), listSurfaces()]);
  let bkey = cachedKey();
  if (!still()) return;
  // one row per layer: the tick shows it, the three dots open what can be done with it
  const row = (tick, name, sub, more = '', open = false) => `<li><div class="lrow"><label class="lname">${tick}<span><b>${esc(name)}</b><small>${sub}</small></span></label></div>${more ? `<details class="lmore"${open ? ' open' : ''}><summary aria-label="Pengaturan ${esc(name)}">${icon('more', 20)}</summary><div>${more}</div></details>` : ''}</li>`;
  const group = (title, rows) => (rows.length ? `<h3>${title}</h3><ul class="layers">${rows.join('')}</ul>` : '');
  const tick = (attr, id, on) => `<input type="checkbox" data-${attr}="${id}" ${on ? 'checked' : ''}>`, btn = (act, attr, id, text, cls = '') => `<button type="button" class="btn small ${cls}" data-act="${act}" data-${attr}="${id}">${text}</button>`;
  sheet(`${head}
    <label class="lrow bm-row"><b>Latar satelit</b><select id="bm-sel" aria-label="Latar peta"><option value="">Kosong</option><option value="sat" ${st.basemap === 'sat' && bkey ? 'selected' : ''} ${bkey ? '' : 'disabled'}>Satelit${bkey ? '' : ' (belum diatur admin)'}</option></select></label>
    <label class="lrow bm-row"><b>Grid UTM</b><select id="grid-sel" aria-label="Grid UTM">${GRID.map(([k, l]) => `<option value="${k}" ${k === gridOf(st) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${group(maps.some((m) => m.ortho) ? 'Peta PDF dan ortho' : 'Peta PDF', maps.map((m, i) => { const s = st.maps[m.id] || { on: true, opacity: 1 }; return row(tick('map', m.id, s.on), m.name, `${m.ortho ? `Ortho ${m.ortho === 'ecw' ? 'ECW' : 'TIFF'}, ` : m.serverId ? 'Dari admin, ' : ''}<span data-size="${m.id}">${mb(m.size)}</span>`,
      `<label class="op">Transparansi<input type="range" min="0" max="1" step="0.05" value="${s.opacity}" data-op="${m.id}" aria-label="Transparansi ${esc(m.name)}"></label>
      <div class="btns">${btn('map-zoom', 'map', m.id, 'Lihat')}<button type="button" class="btn small" data-act="map-up" data-map="${m.id}" ${i === 0 ? 'disabled' : ''}>Naikkan</button><button type="button" class="btn small" data-act="map-down" data-map="${m.id}" ${i === maps.length - 1 ? 'disabled' : ''}>Turunkan</button>${btn('map-rename', 'map', m.id, 'Ganti nama')}${m.ortho ? '' : btn('map-clear', 'map', m.id, 'Hapus detail')}${btn('map-del', 'map', m.id, 'Hapus', 'danger')}</div>`, m.id === openMap); }))}
    <ul class="layers" id="adm-pdfs"><li class="loading">Mengecek peta dari admin...</li></ul>
    ${group('Desain', designs.map((d) => row(tick('design', d.id, designOn(st, d, designs)), d.name, `${d.final ? 'Desain final' : 'Desain'}${d.server ? ' dari admin' : ''}, ${d.design.lines.length} garis`,
      `<div class="btns">${btn('design-zoom', 'design', d.id, 'Lihat')}${d.server ? '' : btn('design-del', 'design', d.id, 'Hapus', 'danger')}</div>`)))}
    ${group('EOM', surfaces.map((x) => row(tick('surface', x.id, surfaceOn(st, x.id)), x.name, `EOM${x.pit ? ` ${x.pit}` : ''}${x.server ? ' dari admin' : ''}, ${mb(x.bytes)}`,
      `<label class="lname"><input type="checkbox" data-relief="${x.id}" ${reliefOn(st, x.id) ? 'checked' : ''}><span>Relief</span></label><div class="btns">${btn('surface-zoom', 'surface', x.id, 'Lihat')}${x.server ? '' : btn('surface-del', 'surface', x.id, 'Hapus', 'danger')}</div>`)))}
    ${group('Yang tampil di peta', [['team', 'Titik dan garis tim', st.team], ...(designs.length ? [['vertex', 'Vertex desain', st.vertex]] : [])].map(([k, l, on]) => `<li><label class="lname"><input type="checkbox" data-toggle="${k}" ${on ? 'checked' : ''}><span><b>${l}</b></span></label></li>`))}
    <h3>Tambah ke perangkat ini</h3>
    <input type="file" id="pdf-file" accept="application/pdf,.pdf" hidden><input type="file" id="ortho-file" multiple hidden><input type="file" id="dxf-file" hidden><input type="file" id="eom-file" hidden>
    <div class="btns two"><button type="button" class="btn" data-act="pdf-pick">Peta PDF</button><button type="button" class="btn" data-act="ortho-pick">Ortho ECW/TIFF</button><button type="button" class="btn" data-act="dxf-pick">Desain DXF</button><button type="button" class="btn" data-act="eom-pick">EOM XYZ/DXF</button></div>
    <div id="import-progress" class="progress" hidden><span></span></div>
    <button type="button" class="btn" id="import-cancel" data-act="import-cancel" hidden>Batalkan impor</button>
    <p class="msg" id="layer-msg" role="status">${esc(msg)}</p>
    <p class="hint">PDF harus GeoPDF. File yang ditambah di sini hanya ada di perangkat ini, tidak diunggah. mosz map ${esc(VERSION)}, <a class="link" href="#/pembaruan">cek pembaruan</a>.</p>`, same, stop);
  if (msg) $('layer-msg').scrollIntoView({ block: 'nearest' });
  const s = $('sheet'), map = live?.map;
  // the slow parts come after the panel is on screen: the server, and counting each PDF's tiles
  for (const m of maps) sizeOf(m).then((b) => { const x = s.querySelector(`[data-size="${m.id}"]`); if (x) x.textContent = mb(b); });
  Promise.race([ctx.api.surfaces().catch(() => []), new Promise((r) => setTimeout(() => r([]), 8000))]).then((rows) => {
    if (!still() || !$('adm-pdfs')) return;
    adminPdfs = rows.filter((r) => r.kind === 'pdf' && !maps.some((m) => m.serverId === r.id)); // offline: just none offered
    $('adm-pdfs').innerHTML = adminPdfs.map((r) => `<li><div class="lrow"><span class="lname"><span><b>${esc(r.name)}</b><small>Dari admin${r.meta?.bytes ? `, ${mb(r.meta.bytes)}` : ''}, belum diunduh</small></span></span><button type="button" class="btn small" data-act="pdf-get" data-id="${r.id}">Unduh</button></div></li>`).join('');
  });
  basemapKey(ctx.api).then((k) => {
    const o = still() && $('bm-sel')?.options[1]; if (!o) return;
    bkey = k; o.disabled = !k; o.textContent = k ? 'Satelit' : 'Satelit (belum diatur admin)';
    if (k && layerState().basemap === 'sat') $('bm-sel').value = 'sat';
  });
  $('bm-sel').addEventListener('change', (ev) => { const st2 = layerState(); st2.basemap = ev.target.value; saveLayers(st2); if (live) live.bmTold = false; if (map) setBasemap(map, st2.basemap ? bkey : ''); });
  $('grid-sel').addEventListener('change', (ev) => { const st2 = layerState(); st2.grid = ev.target.value; saveLayers(st2); if (map) applyToggles(map, st2); });
  const on = (sel, ev, fn) => s.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, () => { const st2 = layerState(); fn(el, st2); saveLayers(st2); }));
  on('[data-map][type=checkbox]', 'change', (el, st2) => { st2.maps[el.dataset.map] = { opacity: 1, ...st2.maps[el.dataset.map], on: el.checked }; map?.setLayoutProperty(`pdf-${el.dataset.map}`, 'visibility', el.checked ? 'visible' : 'none'); });
  on('[data-op]', 'input', (el, st2) => { st2.maps[el.dataset.op] = { on: true, ...st2.maps[el.dataset.op], opacity: Number(el.value) }; map?.setPaintProperty(`pdf-${el.dataset.op}`, 'raster-opacity', Number(el.value)); });
  on('[data-toggle]', 'change', (el, st2) => { st2[el.dataset.toggle] = el.checked; if (map) { applyToggles(map, st2); showDesignPoints(map, !!st2.vertex); } });
  on('[data-surface][type=checkbox]', 'change', (el, st2) => { st2.surfaces = { ...st2.surfaces, [el.dataset.surface]: { ...st2.surfaces?.[el.dataset.surface], on: el.checked } }; setTimeout(showDesignInfo); });
  on('[data-relief]', 'change', (el, st2) => { st2.surfaces = { ...st2.surfaces, [el.dataset.relief]: { ...st2.surfaces?.[el.dataset.relief], relief: el.checked } }; if (map) showRelief(map, el.dataset.relief, el.checked); });
  on('[data-design][type=checkbox]', 'change', (el, st2) => { st2.designs = { ...st2.designs, [el.dataset.design]: { on: el.checked } }; if (map) showDesign(map, el.dataset.design, el.checked); setTimeout(showDesignInfo); });
  const pick = (id, fn) => $(id).addEventListener('change', (ev) => { const file = ev.target.files[0]; if (file) fn(ctx, file); });
  $('ortho-file').addEventListener('change', (ev) => { if (ev.target.files.length) runOrthoImport(ctx, [...ev.target.files]); });
  pick('pdf-file', runImport); pick('dxf-file', dxfSheet); pick('eom-file', runEomImport);
}

// After a DXF is picked: which colour is crest, toe, ...; the last choice is offered again next month
const DXF_ROLES = 'gp_dxf_roles';
let dxfPending = null;
async function dxfSheet(ctx, file) {
  let parsed;
  try { parsed = parseDxf(await file.text()); } catch (e) { return layersSheet(ctx, e.message || 'File DXF tidak terbaca.'); }
  if (!parsed.lines.length) return layersSheet(ctx, 'Tidak ada garis di file DXF ini.');
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
  const roles = defaultRoles(parsed.colors, saved);
  dxfPending = { parsed, name: file.name.replace(/\.dxf$/i, '') };
  const colours = Object.keys(parsed.colors).sort((a, b) => parsed.colors[b] - parsed.colors[a]);
  sheet(`${sheetHead('Desain: arti tiap warna', 'Pilihan ini diingat untuk bulan berikutnya')}
    <label class="field">Nama desain<input id="dxf-name" value="${esc(dxfPending.name)}"></label>
    <label class="field">Jenis desain<select id="dxf-kind"><option value="design">Bulanan</option><option value="final">Final / tahunan (batas akhir)</option></select></label>
    <ul class="layers colours">${colours.map((c) => `<li class="lrow"><span class="dot big" style="background:${swatch(isNaN(c) ? c : Number(c))}"></span><span class="lname"><span><b>Warna ${esc(c)}</b><small>${parsed.colors[c]} garis/titik</small></span></span>
      <select data-colour="${esc(c)}" aria-label="Arti warna ${esc(c)}">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${roles[c] === k ? 'selected' : ''}>${r.label}</option>`).join('')}</select></li>`).join('')}</ul>
    <p class="msg" id="dxf-msg" role="status"></p>
    <div class="save"><button type="button" class="btn primary" data-act="dxf-save">Simpan desain</button><button type="button" class="btn" data-act="layers">Batal</button></div>`);
}

// Lapisan > Garis / Titik: every line or point on the map (the team's too); hide one, fly to it, open its form
function featureTab(ctx, tab, head, types, stop) {
  const pt = tab === 'titik', hidden = layerState().hidden || {}, label = (c) => types.find((t) => t.code === c)?.label || c;
  const denied = new Set(ctx.outbox.denied().map((f) => f.id)), pending = live?.pendingIds || new Set();
  const rows = (live?.rows || []).filter((f) => (f.geom?.type === 'Point') === pt).sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const state = (f) => (f.local ? '<span class="tag">Di HP</span>' : denied.has(f.id) ? '<span class="tag bad">Ditolak</span>' : pending.has(f.id) ? '<span class="tag wait">Belum terkirim</span>' : '');
  const mark = (f) => { const s = styleOf(f); return pt ? badge(f.type_code, s.color) : `<span class="lsw" style="border-top:${Math.max(2, s.w)}px ${s.dash === 'dash' ? 'dashed' : s.dash === 'dot' ? 'dotted' : 'solid'} ${s.color}"></span>`; };
  sheet(`${head}
    <div class="ftab-head"><input id="list-q" class="search" type="search" placeholder="Cari nama, jenis, atau pit" aria-label="Cari ${pt ? 'titik' : 'garis'}"></div>
    <ul id="list" class="list rows plist">${rows.map((f) => `<li data-act="fly" data-id="${esc(f.id)}" data-text="${esc(`${f.name || ''} ${label(f.type_code)} ${f.pit || ''}`.toLowerCase())}">
      <input type="checkbox" data-act="feat-vis" data-id="${esc(f.id)}" ${hidden[f.id] ? '' : 'checked'} aria-label="Tampilkan ${esc(f.name || 'titik baru')}">${mark(f)}
      <div><b>${esc(f.name || 'Baru')}</b> ${esc(label(f.type_code))}<small>${f.pit ? `${esc(f.pit)}, ` : ''}${fmtTime(f.updated_at)}</small></div>
      ${state(f)}${canEdit(ctx, f) ? `<button type="button" class="ib" data-act="feat-edit" data-id="${esc(f.id)}" aria-label="Ubah ${esc(f.name || 'titik baru')}">${icon('edit', 20)}</button>` : ''}</li>`).join('') || `<li class="empty">Belum ada ${pt ? 'titik' : 'garis'}</li>`}</ul>`, false, stop);
  filterList();
}
function filterList() {
  const q = $('list-q'), due = $('due');
  const run = () => { const t = q.value.trim().toLowerCase(); document.querySelectorAll('#sheet .plist li[data-id]').forEach((li) => { li.hidden = (!!t && !li.dataset.text.includes(t)) || (!!due?.checked && li.classList.contains('read')); }); };
  q?.addEventListener('input', run); due?.addEventListener('change', run);
}
