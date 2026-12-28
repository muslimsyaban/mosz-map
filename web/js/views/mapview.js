// The map itself, shared by the map, drawing and track screens: layers, GPS dot, navigation, title block, and the sheet over it.
import { $, esc, toast } from '../ui.js';
import { toUtm50, fromUtm50, toUtm, fromUtm, zoneOf, zoneName } from '../utm.js';
import { basemapKey, cachedKey, setBasemap } from '../basemap.js';
import { coordFmt, fmtLatLon } from '../coordfmt.js';
import { featuresGeojson, utmGrid, featuresBounds, navInfo } from '../maplayers.js';
import { watchPosition } from '../gps.js';
import { getTile, listMaps, tileKeys, listDesigns, listSurfaces } from '../tilestore.js';
import { addDesignLayer, designReadout, showDesignPoints, zDiff, zText } from '../designmap.js';
import { surfaceZ, reliefTile, addReliefLayer } from '../surfacemap.js';
import { readTile, renderTile } from '../pdfrender.js';
import { orthoTile, orthoZoom } from '../ortho.js';
import { labelImage, symbolImage, urgentImage, drawCollar, drawScale, fontReady, PR } from '../mapdraw.js';
import { icon } from '../icons.js';
import { localTracks } from './track.js';
import { groupOff } from '../instruments.js';

const HOME_EN = [577000, 129500]; // north pit area, used until the first GPS fix

export let live = null; // { map, stopGps } of the map on screen
export const liveMap = () => live?.map;

// layer switches, per device: { maps: { id: { on, opacity } }, team, grid }
const LAYERS = 'gp_layers'; // + order: map ids, top first
export const layerState = () => { const plain = { maps: {}, designs: {}, surfaces: {}, team: true, grid: true, order: [] }; try { return { ...plain, ...JSON.parse(localStorage.getItem(LAYERS)) }; } catch { return plain; } };
export const saveLayers = (st) => localStorage.setItem(LAYERS, JSON.stringify(st));
// of the admin's monthly designs only the newest shows by itself; the older months are a tick away in Lapisan
export const designOn = (st, d, all) => st.designs?.[d.id]?.on ?? !(d.server && !d.final && all.some((x) => x.server && !x.final && x.created > d.created));
export const surfaceOn = (st, id) => st.surfaces?.[id]?.on !== false;
export const reliefOn = (st, id) => st.surfaces?.[id]?.relief === true;
// maps top first: the saved order, then any newer map on top
export const ordered = (maps, st) => [...maps.filter((m) => !st.order.includes(m.id)), ...st.order.map((id) => maps.find((m) => m.id === id)).filter(Boolean)];
export function applyOrder(map, maps, st) { // MapLibre draws later layers on top: move each just under the grid, bottom map first
  for (const m of ordered(maps, st).reverse()) if (map.getLayer(`pdf-${m.id}`)) map.moveLayer(`pdf-${m.id}`, 'grid');
}

const EMPTY_TILE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)).buffer;
let renderBusy = 0, detailFrac = null;
function showWork() {
  const c = $('render-chip'); if (!c) return;
  c.hidden = !renderBusy && detailFrac == null;
  c.textContent = renderBusy ? 'Menggambar peta...' : `Menyiapkan detail peta ${Math.round((detailFrac || 0) * 100)}%`;
}
let protocolReady = false;
export const mapsById = new Map();
function tileProtocol() {
  if (protocolReady) return;
  protocolReady = true;
  window.maplibregl.addProtocol('mosz', async (params, abort) => {
    const key = params.url.slice('mosz://'.length);
    const [id, zs, xs, ys] = key.split('/'), [z, x, y] = [zs, xs, ys].map(Number), m = mapsById.get(id);
    if (m?.ortho) return { data: await orthoTile(id, z, x, y, abort?.signal) || EMPTY_TILE };
    let blob = m ? await readTile(m, z, x, y) : await getTile(key);
    if (!blob && m?.preMax && z > m.preMax) { // not drawn yet: draw it now, like Avenza
      await renderTile(m, z, x, y, abort?.signal);
      blob = await readTile(m, z, x, y);
    }
    return { data: blob ? await blob.arrayBuffer() : EMPTY_TILE };
  });
  window.maplibregl.addProtocol('relief', async (params) => {
    const [id, z, x, y] = params.url.slice('relief://'.length).split('/'), s = live?.surfaces?.find((r) => r.id === id);
    return { data: s ? await reliefTile(s, +z, +x, +y) : EMPTY_TILE };
  });
}
export function addPdfLayer(map, m, st) {
  mapsById.set(m.id, m);
  const s = st.maps[m.id] || { on: true, opacity: 1 };
  if (map.getLayer(`pdf-${m.id}`)) return;
  map.addSource(`pdf-${m.id}`, { type: 'raster', tiles: [`mosz://${m.id}/{z}/{x}/{y}`], tileSize: 256, bounds: m.bounds, minzoom: m.minzoom, maxzoom: m.ortho ? orthoZoom(m) : m.maxzoom });
  map.addLayer({ id: `pdf-${m.id}`, type: 'raster', source: `pdf-${m.id}`, layout: { visibility: s.on ? 'visible' : 'none' }, paint: { 'raster-opacity': s.opacity, 'raster-fade-duration': 100 } }, 'grid');
}
export const GRID = [['off', 'Mati'], ['grey', 'Abu-abu'], ['white', 'Putih'], ['clear', 'Transparan']];
export const gridOf = (st) => (st.grid === false ? 'off' : st.grid === true ? 'grey' : st.grid); // it was only on or off before v70
export function applyToggles(map, st) {
  const g = gridOf(st);
  map.setLayoutProperty('grid', 'visibility', g === 'off' ? 'none' : 'visible');
  map.setPaintProperty('grid', 'line-color', { white: '#ffffff', clear: '#9fb0b9' }[g] || '#b7c4cb'); map.setPaintProperty('grid', 'line-opacity', g === 'clear' ? 0.5 : 1);
  document.querySelector('.mapbox')?.setAttribute('data-grid', g); // the frame with the numbers follows the lines
  for (const l of ['pts', 'lines', 'labels', 'labels-line', 'urgent', 'urgent-line']) if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', st.team ? 'visible' : 'none');
  const off = ['gwl', 'drainhole', 'crack'].flatMap((k) => [k, `x${k}`]).filter((g) => groupOff(st.instOff, g) && !(live?.keep && g[0] !== 'x')); // in Live the list decides, see keep
  for (const l of ['inst', 'inst-lbl']) if (map.getLayer(l)) map.setFilter(l, ['any', ['!', ['in', ['get', 'group'], ['literal', off]]], ['==', ['get', 'iid'], live?.inst || '']]);
}
export function showInst(id) { if (live) { live.inst = id; applyToggles(live.map, layerState()); } } // the one that is looked at shows, also when its kind is hidden

export const lastFix = { value: null };
// a fix good enough to record at: accurate and recent (the first dot may be the phone's last known position, hours old)
export const freshFix = () => { const f = lastFix.value; return f && f.acc <= 30 && Date.now() - f.t < 60_000 ? f : null; };

export const ll = (e, n) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const m3 = (v) => { const s = Math.round(v).toString(); return s.length > 3 ? `${s.slice(0, -3)}<i>${s.slice(-3)}</i>` : s; }; // thousands set apart by a gap, not a character: the text stays 577012
export const utmText = (lat, lon, h = null) => { const z = zoneOf(lat, lon), u = toUtm(lat, lon, z); return `E ${Math.round(u.e)} N ${Math.round(u.n)}${h == null ? '' : ` Z ${zText(h)}`} ${zoneName(z)}`; };
// what the copy buttons put on the clipboard: E N Z for a message or a table, or plain lat, lon that Google Maps takes
export const copyable = (lat, lon, h) => (coordFmt() === 'utm' ? utmText(lat, lon, h) : fmtLatLon(lat, lon, coordFmt()));
export function coordHtml(lat, lon) {
  if (coordFmt() !== 'utm') return `<span class="ll">${esc(fmtLatLon(lat, lon, coordFmt()))}</span>`;
  const z = zoneOf(lat, lon), u = toUtm(lat, lon, z);
  return `<span><em>E</em> ${m3(u.e)}</span> <span><em>N</em> ${m3(u.n)}</span> <small>${zoneName(z)}</small>`;
}

function accuracyRing(e, n, r) {
  const ring = [];
  for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; ring.push(ll(e + r * Math.cos(a), n + r * Math.sin(a))); }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

// the block under the map: E, N and Z at the crosshair and a button that copies them. Swiped up or tapped it opens: crest, toe, design, difference.
let open = false; // as left, until the app is closed
export const kopHtml = () => `<div id="kop" class="kop${open ? ' open' : ''}"><div class="k1">
    <button type="button" id="center-chip" data-act="coord-more" aria-expanded="${open}" aria-controls="cc-more"><span id="cc-xyz"><span id="cc-en"></span><span id="cc-z" hidden></span></span>${icon('up', 20)}</button>
    <button type="button" class="kp" data-act="coord-copy" aria-label="Salin koordinat">${icon('copy', 24)}</button></div>
  <div id="cc-more"><dl class="cells" id="cc-cells" hidden>${[['crest', 'Crest'], ['toe', 'Toe'], ['dz', 'Desain'], ['diff', 'Selisih']].map(([id, label]) => `<div id="cc-${id}"><dt>${label}</dt><dd>–</dd></div>`).join('')}</dl>
    <div class="kf"><span id="cc-src"></span><button type="button" class="link" data-act="coord-fmt">Format koordinat</button></div></div></div>`;
export function openKop(on = !open) { open = on; $('kop')?.classList.toggle('open', on); $('center-chip')?.setAttribute('aria-expanded', String(on)); }
export function bindKop(k = $('kop')) {
  let y0 = null, swiped = false;
  k.addEventListener('pointerdown', (e) => { y0 = e.clientY; swiped = false; });
  k.addEventListener('pointermove', (e) => { const dy = y0 == null ? 0 : e.clientY - y0; if (Math.abs(dy) > 16) { y0 = null; swiped = true; openKop(dy < 0); } });
  k.addEventListener('pointerup', () => { y0 = null; });
  k.addEventListener('click', (e) => { if (swiped) { swiped = false; e.stopPropagation(); } }, true); // the end of a swipe is not a tap
}
// height of the EOM at the crosshair, while the map moves too: its tiles are in memory
let zSeq = 0;
async function showZ() {
  const el = $('cc-z'), from = live?.zFrom || []; if (!el || !live) return null;
  const seq = ++zSeq, here = live, { e, n } = mapCentreEN(); let z = null;
  try { z = from.length ? await surfaceZ(from, e, n) : null; } catch { /* storage busy: shown on the next move */ }
  if (seq === zSeq && live === here) { here.z = z; el.hidden = !from.length; el.innerHTML = `<em>Z</em> ${zText(z) || '–'}`; }
  return z;
}
let infoSeq = 0;
export async function showDesignInfo() {
  const box = $('cc-cells'); if (!box || !live) return;
  const seq = ++infoSeq, st = layerState(), { e, n } = mapCentreEN();
  const designs = (live.designs || []).filter((d) => !d.final && designOn(st, d, live.designs)); live.zFrom = (live.surfaces || []).filter((s) => surfaceOn(st, s.id));
  $('cc-src').textContent = live.zFrom.length ? `Z dari EOM ${live.zFrom.map((x) => x.name).join(', lalu ')}` : designs.length ? 'Belum ada EOM untuk Z' : 'Crest, toe, dan Z muncul kalau ada desain dan EOM di Lapisan';
  box.hidden = !designs.length; $('cc-diff').hidden = !live.zFrom.length; // the block keeps its height while the map moves
  const eom = await showZ(), d = designs.length ? designReadout(designs, e, n) : { crest: '', toe: '', z: null };
  if (seq !== infoSeq || !$('cc-cells')) return; // a newer move already answered
  const diff = zDiff(d.z, eom), set = (id, v) => { $(id).lastElementChild.textContent = v || '–'; };
  set('cc-crest', d.crest); set('cc-toe', d.toe); set('cc-dz', zText(d.z)); set('cc-diff', diff?.text);
  $('cc-diff').className = diff?.sign > 0 ? 'cut' : diff?.sign < 0 ? 'over' : '';
}

export function unmountMap() {
  if (!live) return;
  if (live.onRender) window.removeEventListener('mosz-render', live.onRender);
  if (live.onDetail) window.removeEventListener('mosz-detail', live.onDetail);
  live.stopGps?.(); live.map.remove(); live = null;
}
export function setFollow(on) { if (live) live.following = on; $('btn-follow')?.classList.toggle('on', on); $('btn-follow')?.setAttribute('aria-pressed', String(on)); }

// what is under and around every map screen. On a phone there is no header: the corner button opens the menu, or goes back.
export const mapHtml = (inner = '', back = '', chips = '') => `<div class="mapbox" data-grid="${gridOf(layerState())}"><div id="map"></div><div id="collar" aria-hidden="true"></div>
  <svg class="crosshair" viewBox="0 0 36 36" aria-hidden="true"><path class="h" d="M18 0v13M18 23v13M0 18h13M23 18h13"/><path d="M18 0v13M18 23v13M0 18h13M23 18h13"/><circle cx="18" cy="18" r="2"/></svg>
  <div id="scalebar" aria-hidden="true"></div>
  ${back ? `<a class="fab corner" href="${back}" aria-label="Kembali">${icon('back', 24)}</a>` : `<button type="button" class="fab corner" data-act="menu" aria-label="Menu">${icon('menu', 24)}</button>`}
  <div class="chips">${chips}<button type="button" id="gps-chip" class="mapchip" aria-live="polite" hidden></button><div id="render-chip" class="mapchip" hidden role="status"></div></div>${inner}</div>`;

const STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
// gps: false = a screen to look at, no location asked. view: where the last position on the map is kept. keep: { feature, inst } = which of them to draw
export async function mountMap(el, ctx, { onTap, onFix, follow = false, gps = true, view = 'gp_view', keep = null } = {}) {
  unmountMap();
  let saved = null; try { saved = JSON.parse(localStorage.getItem(view)); } catch { /* first time */ }
  const map = new window.maplibregl.Map({
    container: el,
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef2f3' } }] },
    center: saved?.center || ll(...HOME_EN), zoom: saved?.zoom ?? 15, attributionControl: false, dragRotate: false, pitchWithRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  if (ctx.api.demo) Object.assign(window, { __map: map, __fromUtm: fromUtm50, __listMaps: listMaps, __tileKeys: tileKeys });
  live = { map, following: follow, keep, fitted: !gps };
  const empty = { type: 'FeatureCollection', features: [] };

  let grid = null, scaleZoom = null;
  const drawGrid = () => {
    const b = map.getBounds(), c = map.getCenter().wrap(), z = zoneOf(c.lat, c.lng), sw = toUtm(b.getSouth(), b.getWest(), z), ne = toUtm(b.getNorth(), b.getEast(), z);
    const span = Math.max(ne.e - sw.e, ne.n - sw.n), mpp = (ne.e - sw.e) / (map.getContainer().clientWidth || 360), step = STEPS.find((s) => s / mpp >= 72) || 10000, collar = $('collar'), bar = $('scalebar'); // lines far enough apart for their numbers
    if (collar) drawCollar(map, collar, step, z);
    if (bar && scaleZoom !== map.getZoom()) { scaleZoom = map.getZoom(); drawScale(map, bar); }
    if (grid && grid.step === step && grid.zone === zoneName(z) && sw.e >= grid.box[0] && sw.n >= grid.box[1] && ne.e <= grid.box[2] && ne.n <= grid.box[3]) return;
    grid = { step, zone: zoneName(z), box: [sw.e - span, sw.n - span, ne.e + span, ne.n + span] }; // one screen of margin each side: moving the map does not draw the lines again
    map.getSource('grid')?.setData(utmGrid(grid.box, step, ([e, n]) => { const p = fromUtm(e, n, z); return [p.lon, p.lat]; }));
  };

  await Promise.all([new Promise((ok) => map.on('load', ok)), fontReady()]);
  if (live?.map !== map) return map;
  for (const s of ['grid', 'features', 'acc', 'gps', 'draft', 'nav', 'sel']) map.addSource(s, { type: 'geojson', data: empty });
  map.addLayer({ id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': '#b7c4cb', 'line-width': 1 } });
  map.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#0b62d6', 'fill-opacity': 0.13 } });
  map.addLayer({ id: 'lines', type: 'line', source: 'features', filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'w'], 'line-opacity': ['case', ['get', 'pending'], 0.55, 1],
      'line-dasharray': ['match', ['get', 'dash'], 'dash', ['literal', [3, 2]], 'dot', ['literal', [0.1, 2]], ['literal', [1, 0]]] } });
  map.addLayer({ id: 'draft', type: 'line', source: 'draft', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#10263a', 'line-width': ['case', ['==', ['get', 'close'], true], 1.2, 3], 'line-dasharray': [2, 1.5] } });
  map.addLayer({ id: 'draft-pts', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#ffcb05', 'circle-stroke-color': '#10263a', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'draft-lbl', type: 'symbol', source: 'draft', filter: ['has', 'lbl'], layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'bottom', 'icon-offset': [0, -10], 'icon-ignore-placement': true } });
  map.addLayer({ id: 'labels-line', type: 'symbol', source: 'features', minzoom: 14.5, filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'lbl'], '']],
    layout: { 'icon-image': ['get', 'lbl'], 'symbol-placement': 'line-center', 'icon-keep-upright': true, 'icon-padding': 1 } });
  map.addLayer({ id: 'pts', type: 'symbol', source: 'features', filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'icon-image': ['concat', 'sym:', ['get', 'sym'], ':', ['get', 'color'], ':', ['case', ['get', 'pending'], '1', '0'], ':', ['get', 'type_code']], 'icon-size': SIZE, 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({ id: 'labels', type: 'symbol', source: 'features', minzoom: 14.5, filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'lbl'], '']],
    layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'left', 'icon-offset': [15, 0], 'icon-padding': 1 } });
  map.addLayer({ id: 'urgent', type: 'symbol', source: 'features', filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'prio'], true]], layout: { 'icon-image': 'urgent', 'icon-size': SIZE, 'icon-offset': [11, -11], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({ id: 'urgent-line', type: 'symbol', source: 'features', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'prio'], true]], layout: { 'icon-image': 'urgent', 'icon-size': SIZE, 'symbol-placement': 'line-center', 'icon-rotation-alignment': 'viewport', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.on('styleimagemissing', (e) => {
    if (map.hasImage(e.id)) return;
    if (e.id === 'urgent') return map.addImage(e.id, urgentImage(), { pixelRatio: PR });
    if (e.id.startsWith('lbl:')) map.addImage(e.id, labelImage(e.id.slice(4)), { pixelRatio: PR });
    else if (e.id.startsWith('sym:')) map.addImage(e.id, symbolImage(e.id), { pixelRatio: PR });
  });
  map.addLayer({ id: 'nav-line', type: 'line', source: 'nav', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#0b62d6', 'line-width': 2.5, 'line-dasharray': [2, 2] } });
  map.addLayer({ id: 'nav-target', type: 'circle', source: 'nav', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 17, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#0b62d6', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 19, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#10263a', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'gps', type: 'circle', source: 'gps', paint: { 'circle-radius': 7.5, 'circle-color': '#0b62d6', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  const showCentre = () => { const c = $('cc-en'); if (!c) return; const m = map.getCenter().wrap(); c.innerHTML = coordHtml(m.lat, m.lng); if (live?.zFrom?.length) showZ(); };
  drawGrid(); showCentre();
  let frame = 0;
  map.on('move', () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; if (live?.map === map) { drawGrid(); showCentre(); } }); }); // the frame can land after the map was closed
  map.on('moveend', () => { drawGrid(); showCentre(); showDesignInfo(); try { localStorage.setItem(view, JSON.stringify({ center: map.getCenter().toArray(), zoom: map.getZoom() })); } catch { /* phone storage full: only the last view */ } });
  map.on('resize', drawGrid);
  map.on('dragstart', () => setFollow(false));
  if (onTap) map.on('click', (e) => {
    const box = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
    const hit = map.queryRenderedFeatures(box, { layers: ['inst', 'pts', 'lines'].filter((l) => map.getLayer(l)) })[0];
    onTap(hit?.properties || null, e, hit);
  });

  live.startGps = () => {
    live.stopGps?.(); live.gpsBad = false;
    const chip = (text) => { const c = $('gps-chip'); if (c) { c.textContent = text; c.hidden = !text; } }; // only while there is no position; after that the blue dot says it
    chip(lastFix.value ? '' : 'Mencari GPS...');
    live.stopGps = watchPosition((f) => {
      if (live?.map !== map) return; // a last fix can still arrive after the map was closed
      const { e, n } = toUtm50(f.lat, f.lon);
      lastFix.value = { ...f, e, n }; live.gpsBad = false;
      map.getSource('gps')?.setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: {} });
      map.getSource('acc')?.setData(accuracyRing(e, n, f.acc));
      chip('');
      if (live.following) map.easeTo({ center: [f.lon, f.lat], duration: 400 });
      updateNav();
      onFix?.(lastFix.value);
    }, (err) => {
      if (live?.map !== map || (err?.code === 3 && lastFix.value)) return;
      live.gpsBad = err?.code !== 3;
      chip(err?.code === 1 ? 'Izin lokasi ditolak. Ketuk untuk coba lagi' : err?.code === 3 ? 'Menunggu sinyal GPS...' : `GPS tidak tersedia. ${err?.message || 'Ketuk untuk coba lagi'}`);
    });
  };
  if (gps) { live.startGps(); $('gps-chip')?.addEventListener('click', () => live?.startGps()); }
  updateNav();

  tileProtocol();
  const st = layerState(), maps = await listMaps();
  if (live?.map !== map) return map; // the user left this screen while the list was read
  live.onRender = (e) => { renderBusy = e.detail; showWork(); };
  live.onDetail = (e) => { detailFrac = e.detail ?? null; showWork(); };
  window.addEventListener('mosz-render', live.onRender);
  window.addEventListener('mosz-detail', live.onDetail);
  showWork();
  if (maps.some((m) => m.preMax && m.detail !== 'done')) import('../pdfrender.js').then(({ prepareDetail }) => maps.forEach((m) => prepareDetail(m))); // resume
  map.on('error', (e) => { // satellite tiles refused (offline is normal: just no picture)
    if (e.sourceId !== 'basemap' || !navigator.onLine || live?.map !== map || live.bmTold) return;
    live.bmTold = true; toast('Satelit gagal dimuat. Cek sinyal, atau key basemap di admin.');
  });
  if (st.basemap === 'sat') {
    const first = cachedKey(); setBasemap(map, first); // at once, then checked against the server
    basemapKey(ctx.api).then((k) => { if (live?.map === map && layerState().basemap === 'sat' && k !== first) setBasemap(map, k); });
  }
  for (const m of maps) addPdfLayer(map, m, st);
  applyOrder(map, maps, st);
  applyToggles(map, st);
  const [designs, surfaces] = await Promise.all([listDesigns(), listSurfaces()]);
  if (live?.map !== map) return map; // the user left this screen meanwhile
  live.designs = designs; live.surfaces = surfaces;
  showDesignPoints(map, !!st.vertex);
  for (const x of surfaces) addReliefLayer(map, x, reliefOn(st, x.id));
  for (const d of designs) addDesignLayer(map, d, designOn(st, d, designs));
  showDesignInfo();
  loadFeatures(ctx); showInstruments(ctx, true);
  return map;
}
const SIZE = ['interpolate', ['linear'], ['zoom'], 11, 0.45, 14, 0.75, 16, 1]; // badges shrink when the whole pit is in view

// the points and lines on the map: this phone's copy and queue, without asking the server
export async function drawFeatures(ctx, sent = live?.sent || ctx.featureCache.saved()) {
  const here = live; if (!here) return;
  here.sent = sent;
  const types = await ctx.types(), waiting = [...ctx.outbox.pending(), ...ctx.outbox.denied()], ids = new Set(waiting.map((f) => f.id));
  if (live !== here) return;
  live.rows = [...sent.filter((f) => !ids.has(f.id) && !f.deleted), ...waiting.filter((f) => !f.deleted), ...localTracks()]; live.pendingIds = ids;
  const hid = layerState().hidden || {}, fc = featuresGeojson(live.rows.filter((f) => !hid[f.id] && (!here.keep || here.keep.feature(f))), types, ids);
  live.map.getSource('features')?.setData(fc);
  // no GPS yet and nothing of ours on screen: show where the team's points are, once
  const b = featuresBounds(fc), view = live.map.getBounds();
  if (b && !live.fitted && !lastFix.value && !fc.features.some((f) => view.contains(f.geometry.type === 'Point' ? f.geometry.coordinates : f.geometry.coordinates[0]))) live.map.fitBounds(b, { padding: 60, maxZoom: 17, duration: 0 });
  live.fitted = true;
}
// drawn at once from this phone, then again when the server answers
export async function loadFeatures(ctx) {
  if (!live) return;
  await drawFeatures(ctx, ctx.featureCache.saved());
  let rows; try { rows = await ctx.featureCache.all(); } catch { return; } // no signal: the copy is already on screen
  await drawFeatures(ctx, rows);
}

// ---------- instruments the member may see: GWL blue, drainhole teal, crack meter by its warning level ----------
export async function showInstruments(ctx, open = false) {
  if (!live || !(await ctx.types()).some((t) => t.kind === 'instrumen')) return;
  const { instData, instGeojson, pullInst, staleInst } = await import('./instrumen.js'), map = live?.map;
  const draw = async () => {
    const d = await instData(ctx), keep = live?.keep, data = instGeojson(keep ? { ...d, instruments: d.instruments.filter(keep.inst) } : d, fromUtm50); if (!map || live?.map !== map || !map.getSource('features')) return;
    if (map.getSource('inst')) return map.getSource('inst').setData(data);
    map.addSource('inst', { type: 'geojson', data });
    map.addLayer({ id: 'inst', type: 'symbol', source: 'inst', layout: { 'icon-image': ['concat', 'sym:square:', ['get', 'color'], ':', ['case', ['get', 'pending'], '1', '0'], ':', ['get', 'kind']], 'icon-size': SIZE, 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, 'labels');
    map.addLayer({ id: 'inst-lbl', type: 'symbol', source: 'inst', minzoom: 14.5, layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'left', 'icon-offset': [15, 0], 'icon-padding': 1 } });
    applyToggles(map, layerState());
  };
  await draw();
  if ((open ? staleInst() : true) && await pullInst(ctx)) await draw(); // this phone's copy first, the server's when it answers
}

// navigation to a target (point, line, instrument or typed coordinate): distance and bearing from the GPS, dashed line on the map
let target = null; // kept while other pages are open: someone walking to a point records things on the way
export function updateNav() {
  const chip = $('nav-chip'), t = target, src = live?.map.getSource('nav');
  if (!chip || !t) { if (chip) chip.hidden = true; src?.setData({ type: 'FeatureCollection', features: [] }); return; }
  const f = lastFix.value, tp = ll(t.e, t.n), features = [{ type: 'Feature', geometry: { type: 'Point', coordinates: tp }, properties: {} }];
  let far = 'menunggu GPS', turn = 0;
  if (f) {
    const n = navInfo(f, t); turn = n.bearing;
    far = `${n.dist < 1000 ? `${n.dist} m` : `${(n.dist / 1000).toFixed(2).replace('.', ',')} km`} ${String(n.bearing).padStart(3, '0')}° ${n.compass}`;
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[f.lon, f.lat], tp] }, properties: {} });
  }
  $('nav-text').innerHTML = `<b>${esc(far)}</b><small>ke ${esc(t.name)}</small>`; $('nav-turn').style.transform = `rotate(${turn}deg)`; chip.hidden = false;
  src?.setData({ type: 'FeatureCollection', features });
}
export function navigateTo(to) { target = to; updateNav(); }

export const mapCentreEN = () => { const c = live.map.getCenter(); return toUtm50(c.lat, c.lng); };
export function flyToEN(e, n) { setFollow(false); live.map.flyTo({ center: ll(e, n), zoom: Math.max(live.map.getZoom(), 17), duration: 600 }); }
export function fitEN([e0, n0, e1, n1], duration = 500) { setFollow(false); live.map.fitBounds([ll(e0, n0), ll(e1, n1)], { padding: 30, duration }); }

// ---------- the sheet: from the bottom on a phone, docked at the side on a tablet ----------
// On a phone one that is about the map rests at three heights: as tall as what is in it (''), half the screen ('mid'), a quarter ('low'). Lowered, the
// map above it is in use. A menu has no such heights: a pull closes it.
let closing = null;
const shown = (s) => !!s && !s.hidden && !s.classList.contains('closing');
export const stopNow = () => (shown($('sheet')) ? $('sheet').dataset.stop || '' : '');
// keep: the same panel drawn again stays as high as it was and scrolled where it was. stop: the height it opens at; none for a menu
export function sheet(html, keep = false, stop = null) {
  const s = $('sheet'); if (!s) return;
  if (!html) return closeSheet(s);
  const same = shown(s) && keep, top = s.scrollTop;
  clearTimeout(closing); s.classList.remove('closing'); s.style.transform = s.style.maxHeight = ''; if (!same) setStop(s, stop); delete s.dataset.typed;
  s.innerHTML = html; s.hidden = false; s.scrollTop = same ? top : 0;
  document.body.classList.add('sheet-open');
}
const setStop = (s, stop) => { if (stop == null) delete s.dataset.stop; else s.dataset.stop = stop; };
export function closeSheet(s = $('sheet')) { // slide away, then hide (a sheet opened meanwhile cancels this)
  mark(null); if (live?.inst) showInst(''); // with its window the instrument that was looked at goes back to being hidden
  document.body.classList.remove('sheet-open');
  if (!shown(s)) return;
  s.classList.add('closing');
  closing = setTimeout(() => { s.hidden = true; s.classList.remove('closing'); s.style.transform = s.style.maxHeight = ''; }, 180);
}
// a ring around what the open sheet is about, moved out from under that sheet when it would hide it
export function mark(at, still = false) { // still: the map stays where the finger put it
  const src = live?.map?.getSource('sel'); if (!src) return;
  live.marked = at;
  src.setData({ type: 'FeatureCollection', features: at ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: ll(...at) }, properties: {} }] : [] });
  if (!still) { showMarked(); setTimeout(showMarked, 220); } // once more when the sheet has its height
}
const inSight = () => { const s = $('sheet'), b = shown(s) && live?.marked && live.map.getContainer().getBoundingClientRect(); return !!b && b.top + live.map.project(ll(...live.marked)).y < s.getBoundingClientRect().top; };
function showMarked() {
  const s = $('sheet'), at = live?.marked, map = live?.map; if (!at || !shown(s)) return;
  const m = map.getContainer().getBoundingClientRect(), p = map.project(ll(...at)), beside = s.offsetWidth < m.width * 0.8;
  const w = beside ? m.width - s.offsetWidth : m.width, h = beside ? m.height : Math.max(60, m.height - (s.offsetHeight - (s.parentElement.getBoundingClientRect().bottom - m.bottom))); // what stays visible of the map
  const dx = p.x < 0 || p.x > w - 30 ? p.x - w / 2 : 0, dy = p.y < 40 || p.y > h - 30 ? p.y - h / 2 : 0;
  if (dx || dy) { setFollow(false); map.panBy([dx, dy], { duration: 250 }); }
}
export const sheetHead = (title, sub = '', mark = '', act = 'close') => `<div class="sheet-head">${mark}<div><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div><button type="button" class="ib" data-act="${act}" aria-label="${act === 'close' ? 'Tutup' : 'Batal'}">${icon('close')}</button></div>`;
// The head is pulled up or down, and a tap on it goes between full and a quarter. At a quarter the whole panel can be pulled or tapped.
// It closes only when pulled below its lowest height, and never while a form in it is being filled in.
function stopsOf(s) { // tallest first; only those clearly lower than the panel itself
  const H = s.parentElement.clientHeight, full = Math.min(s.scrollHeight, H * 0.78), menu = s.dataset.stop == null, all = [[menu ? null : '', full]];
  if (!menu && !matchMedia('(max-height: 520px)').matches) all.push(...[['mid', H * 0.5], ['low', Math.max(150, H * 0.25)]].filter(([, h]) => h < full - 40)); // as in app.css: no room for less with the keyboard up
  return all;
}
function rest(s, stop, seen) { // seen: the ring was in sight before, so it stays in sight. A map that was slid elsewhere is left alone, and so is one under a form: its crosshair may already be on the new place
  setStop(s, stop); s.style.transition = s.style.transform = s.style.maxHeight = '';
  if (stop === 'low' && !s.querySelector('form, .form')) s.scrollTop = 0; // the name and the numbers, not the middle of a list
  if (seen && !s.querySelector('.form')) setTimeout(showMarked, 220);
}
export function bindSheetDrag(s = $('sheet')) {
  let d = null, swiped = false; // d: the finger on it
  const beside = () => matchMedia('(min-width: 900px)').matches;
  s.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return; swiped = false;
    if (beside() || !(e.target.closest('.sheet-head') || s.dataset.stop === 'low') || e.target.closest('input, select, textarea')) return;
    d = { y: e.clientY, h: s.offsetHeight, now: s.offsetHeight, seen: inSight(), stops: stopsOf(s), way: [[e.timeStamp, e.clientY]] };
  });
  s.addEventListener('pointermove', (e) => {
    if (!d || !e.isPrimary) return;
    if (!swiped) { if (Math.abs(e.clientY - d.y) < 8) return; swiped = true; s.setPointerCapture(e.pointerId); s.style.transition = 'none'; }
    const least = d.stops[d.stops.length - 1][1]; d.now = Math.min(d.h + d.y - e.clientY, d.stops[0][1]);
    s.style.maxHeight = `${Math.max(d.now, least)}px`; s.style.transform = d.now < least ? `translateY(${least - d.now}px)` : '';
    d.way = [...d.way.filter(([t]) => e.timeStamp - t < 100), [e.timeStamp, e.clientY]];
  });
  const end = (e) => {
    if (!d || !e.isPrimary) return; const { stops, now, seen, way: [[t, y]] } = d, last = stops[stops.length - 1]; d = null;
    if (!swiped) { if (e.type === 'pointerup' && s.dataset.stop != null && !e.target.closest('button, a, label, summary')) rest(s, s.dataset.stop ? '' : last[0], seen); return; } // a tap; not left to click, which the browser may hold back after a flick
    setTimeout(() => { swiped = false; }, 50); // the click that may follow a pull is over by then
    const speed = e.type === 'pointerup' ? (e.clientY - y) / Math.max(1, e.timeStamp - t) : 0; // px per ms, downwards
    const near = stops.reduce((a, b) => (Math.abs(b[1] - now) < Math.abs(a[1] - now) ? b : a));
    const to = speed > 0.35 ? stops.find(([, h]) => h < now - 1) : speed < -0.35 ? stops.filter(([, h]) => h > now + 1).pop() || stops[0] : now < last[1] - 70 ? null : near; // a flick goes one step on
    if (to || s.dataset.typed || s.querySelector('.form')) return rest(s, (to || last)[0], seen);
    s.style.transition = s.style.transform = ''; closeSheet(s);
  };
  s.addEventListener('pointerup', end); s.addEventListener('pointercancel', end);
  s.addEventListener('click', (e) => { if (swiped) { swiped = false; e.stopPropagation(); e.preventDefault(); } }, true); // the end of a pull is not a tap
  s.addEventListener('input', (e) => { if (e.target.closest('form')) s.dataset.typed = '1'; }); // a stray tap on the map must not throw this away
  s.addEventListener('focusin', (e) => { if (s.dataset.stop === 'low' && e.target.matches('textarea, select, input:not([type=checkbox], [type=radio], [type=range])')) rest(s, 'mid', true); }); // room to type
}
