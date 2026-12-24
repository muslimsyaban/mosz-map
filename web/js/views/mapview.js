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
import { labelImage, symbolImage, drawCollar, drawScale, fontReady, PR } from '../mapdraw.js';
import { icon } from '../icons.js';
import { localTracks } from './track.js';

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
  map.addSource(`pdf-${m.id}`, { type: 'raster', tiles: [`mosz://${m.id}/{z}/{x}/{y}`], tileSize: 256, bounds: m.bounds, minzoom: m.minzoom, maxzoom: m.maxzoom });
  map.addLayer({ id: `pdf-${m.id}`, type: 'raster', source: `pdf-${m.id}`, layout: { visibility: s.on ? 'visible' : 'none' }, paint: { 'raster-opacity': s.opacity, 'raster-fade-duration': 100 } }, 'grid');
}
export function applyToggles(map, st) {
  map.setLayoutProperty('grid', 'visibility', st.grid ? 'visible' : 'none');
  for (const l of ['pts', 'lines', 'labels', 'labels-line']) if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', st.team ? 'visible' : 'none');
  const off = Object.keys(st.instOff || {});
  for (const l of ['inst', 'inst-lbl']) if (map.getLayer(l)) map.setFilter(l, ['!', ['in', ['get', 'kind'], ['literal', off]]]);
}

export const lastFix = { value: null };
// a fix good enough to record at: accurate and recent (the first dot may be the phone's last known position, hours old)
export const freshFix = () => { const f = lastFix.value; return f && f.acc <= 30 && Date.now() - f.t < 60_000 ? f : null; };

export const ll = (e, n) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const m3 = (v) => { const s = Math.round(v).toString(); return s.length > 3 ? `${s.slice(0, -3)}<i>${s.slice(-3)}</i>` : s; }; // thousands set apart by a gap, not a character: the text stays 577012
export const utmText = (lat, lon) => { const z = zoneOf(lat, lon), u = toUtm(lat, lon, z); return `E ${Math.round(u.e)} N ${Math.round(u.n)} ${zoneName(z)}`; };
export function coordHtml(lat, lon, withZone = true) {
  if (coordFmt() !== 'utm') return `<span class="ll">${esc(fmtLatLon(lat, lon, coordFmt()))}</span>`;
  const z = zoneOf(lat, lon), u = toUtm(lat, lon, z);
  return `<span><em>E</em> ${m3(u.e)}</span> <span><em>N</em> ${m3(u.n)}</span>${withZone ? ` <small>${zoneName(z)}</small>` : ''}`;
}

function accuracyRing(e, n, r) {
  const ring = [];
  for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; ring.push(ll(e + r * Math.cos(a), n + r * Math.sin(a))); }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

// the title block's cells, after each move: nearest crest/toe, design Z, EOM Z and their difference
export const kopHtml = (pin) => `<div class="kop"><div class="k1"><button type="button" id="center-chip" data-act="coord-fmt" aria-label="Koordinat tanda +, sentuh untuk ganti format"><span id="cc-en"></span></button>${pin ? `<button type="button" class="kp" data-act="pin" aria-label="Catat titik di tanda +">${icon('pin', 26)}</button>` : ''}</div>
  <dl class="cells" id="cc-cells" hidden>${[['crest', 'Crest', 'd'], ['toe', 'Toe', 'd'], ['dz', 'Desain', 'd'], ['eom', 'EOM', 's'], ['diff', 'Selisih', 'd s']].map(([id, label, cls]) => `<div id="cc-${id}" class="${cls}"><dt>${label}</dt><dd>–</dd></div>`).join('')}</dl></div>`;
let infoSeq = 0;
export async function showDesignInfo() {
  const box = $('cc-cells'); if (!box || !live) return;
  const seq = ++infoSeq, st = layerState(), { e, n } = mapCentreEN();
  const designs = (live.designs || []).filter((d) => !d.final && designOn(st, d, live.designs)), surfaces = (live.surfaces || []).filter((s) => surfaceOn(st, s.id));
  box.hidden = !designs.length && !surfaces.length; box.className = `cells${designs.length ? '' : ' nod'}${surfaces.length ? '' : ' nos'}`; // the block keeps its height while the map moves
  const d = designs.length ? designReadout(designs, e, n) : { crest: '', toe: '', z: null };
  let eom = null;
  try { eom = surfaces.length ? await surfaceZ(surfaces, e, n) : null; } catch { /* storage busy: shown on the next move */ }
  if (seq !== infoSeq || !$('cc-cells')) return; // a newer move already answered
  const diff = zDiff(d.z, eom), set = (id, v) => { $(id).lastElementChild.textContent = v || '–'; };
  set('cc-crest', d.crest); set('cc-toe', d.toe); set('cc-dz', zText(d.z)); set('cc-eom', zText(eom)); set('cc-diff', diff?.text);
  $('cc-diff').className = `d s${diff?.sign > 0 ? ' cut' : diff?.sign < 0 ? ' over' : ''}`;
}

export function unmountMap() {
  if (!live) return;
  if (live.onRender) window.removeEventListener('mosz-render', live.onRender);
  if (live.onDetail) window.removeEventListener('mosz-detail', live.onDetail);
  live.stopGps?.(); live.map.remove(); live = null;
}
export function setFollow(on) { if (live) live.following = on; $('btn-follow')?.classList.toggle('on', on); $('btn-follow')?.setAttribute('aria-pressed', String(on)); }
// the GPS readout in the header: go to where I stand, or try again after a refusal
export function gpsTap() {
  if (!live) return;
  const f = lastFix.value; if (f && !live.gpsBad) return live.map.easeTo({ center: [f.lon, f.lat], zoom: Math.max(live.map.getZoom(), 16), duration: 400 });
  live.startGps?.();
}

// what is under and around every map screen
export const mapHtml = (inner = '') => `<div class="mapbox"><div id="map"></div><div id="collar" aria-hidden="true"></div>
  <svg class="crosshair" viewBox="0 0 36 36" aria-hidden="true"><path class="h" d="M18 0v13M18 23v13M0 18h13M23 18h13"/><path d="M18 0v13M18 23v13M0 18h13M23 18h13"/><circle cx="18" cy="18" r="2"/></svg>
  <div id="scalebar" aria-hidden="true"></div>${inner}</div>`;

const STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
export async function mountMap(el, ctx, { onTap, onFix, follow = false } = {}) {
  unmountMap();
  let saved = null; try { saved = JSON.parse(localStorage.getItem('gp_view')); } catch { /* first time */ }
  const map = new window.maplibregl.Map({
    container: el,
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef2f3' } }] },
    center: saved?.center || ll(...HOME_EN), zoom: saved?.zoom ?? 15, attributionControl: false, dragRotate: false, pitchWithRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  if (ctx.api.demo) Object.assign(window, { __map: map, __fromUtm: fromUtm50, __listMaps: listMaps, __tileKeys: tileKeys });
  live = { map, following: follow };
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
    layout: { 'icon-image': ['get', 'lbl'], 'symbol-placement': 'line-center', 'icon-padding': 1 } });
  map.addLayer({ id: 'pts', type: 'symbol', source: 'features', filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'icon-image': ['concat', 'sym:', ['get', 'sym'], ':', ['get', 'color'], ':', ['case', ['get', 'pending'], '1', '0'], ':', ['get', 'type_code']], 'icon-size': SIZE, 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({ id: 'labels', type: 'symbol', source: 'features', minzoom: 14.5, filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'lbl'], '']],
    layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'left', 'icon-offset': [15, 0], 'icon-padding': 1 } });
  map.on('styleimagemissing', (e) => {
    if (map.hasImage(e.id)) return;
    if (e.id.startsWith('lbl:')) map.addImage(e.id, labelImage(e.id.slice(4)), { pixelRatio: PR });
    else if (e.id.startsWith('sym:')) map.addImage(e.id, symbolImage(e.id), { pixelRatio: PR });
  });
  map.addLayer({ id: 'nav-line', type: 'line', source: 'nav', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#0b62d6', 'line-width': 2.5, 'line-dasharray': [2, 2] } });
  map.addLayer({ id: 'nav-target', type: 'circle', source: 'nav', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 17, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#0b62d6', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 19, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#10263a', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'gps', type: 'circle', source: 'gps', paint: { 'circle-radius': 7.5, 'circle-color': '#0b62d6', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  const showCentre = () => { const c = $('cc-en'); if (!c) return; const m = map.getCenter().wrap(); c.innerHTML = coordHtml(m.lat, m.lng); };
  drawGrid(); showCentre();
  let frame = 0;
  map.on('move', () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; if (live?.map === map) { drawGrid(); showCentre(); } }); }); // the frame can land after the map was closed
  map.on('moveend', () => { drawGrid(); showCentre(); showDesignInfo(); try { localStorage.setItem('gp_view', JSON.stringify({ center: map.getCenter().toArray(), zoom: map.getZoom() })); } catch { /* phone storage full: only the last view */ } });
  map.on('resize', drawGrid);
  map.on('dragstart', () => setFollow(false));
  if (onTap) map.on('click', (e) => {
    const box = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
    const hit = map.queryRenderedFeatures(box, { layers: ['inst', 'pts', 'lines'].filter((l) => map.getLayer(l)) })[0];
    onTap(hit?.properties || null, e, hit);
  });

  live.startGps = () => {
    live.stopGps?.(); live.gpsBad = false;
    const chip = (html, cls = '') => { const c = $('gps-chip'); if (c) { c.innerHTML = html; c.className = cls; } };
    if (!lastFix.value) chip('Mencari GPS...');
    live.stopGps = watchPosition((f) => {
      if (live?.map !== map) return; // a last fix can still arrive after the map was closed
      const { e, n } = toUtm50(f.lat, f.lon);
      lastFix.value = { ...f, e, n }; live.gpsBad = false;
      map.getSource('gps')?.setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: {} });
      map.getSource('acc')?.setData(accuracyRing(e, n, f.acc));
      chip(`<b>${coordHtml(f.lat, f.lon, false)}</b><small>±${Math.round(f.acc)} m${f.alt != null ? `, Z GPS ${Math.round(f.alt)} m` : ''}</small>`, 'on');
      if (live.following) map.easeTo({ center: [f.lon, f.lat], duration: 400 });
      updateNav();
      onFix?.(lastFix.value);
    }, (err) => {
      if (live?.map !== map || (err?.code === 3 && lastFix.value)) return;
      live.gpsBad = err?.code !== 3;
      chip(err?.code === 1 ? '<b>Izin lokasi ditolak</b><small>Ketuk untuk coba lagi</small>' : err?.code === 3 ? 'Menunggu sinyal GPS...' : `<b>GPS tidak tersedia</b><small>${esc(err?.message || 'Ketuk untuk coba lagi')}</small>`);
    });
  };
  live.startGps(); updateNav();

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
  const hid = layerState().hidden || {}, fc = featuresGeojson(live.rows.filter((f) => !hid[f.id]), types, ids);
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
    const data = instGeojson(await instData(ctx), fromUtm50); if (!map || live?.map !== map || !map.getSource('features')) return;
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
let closing = null;
export function sheet(html, keep = false) { // keep: the same panel drawn again stays where it was scrolled
  const s = $('sheet'); if (!s) return;
  if (!html) return closeSheet(s);
  const was = !s.hidden && !s.classList.contains('closing');
  clearTimeout(closing); s.classList.remove('closing'); s.style.transform = ''; const top = s.scrollTop; s.innerHTML = html; s.hidden = false; s.scrollTop = was && keep ? top : 0;
  document.body.classList.add('sheet-open');
}
export function closeSheet(s = $('sheet')) { // slide away, then hide (a sheet opened meanwhile cancels this)
  mark(null);
  document.body.classList.remove('sheet-open');
  if (!s || s.hidden || s.classList.contains('closing')) return;
  s.classList.add('closing');
  closing = setTimeout(() => { s.hidden = true; s.classList.remove('closing'); s.style.transform = ''; }, 180);
}
// a ring around what the open sheet is about, moved out from under that sheet when it would hide it
export function mark(at) {
  const map = live?.map, src = map?.getSource('sel'); if (!src) return;
  src.setData({ type: 'FeatureCollection', features: at ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: ll(...at) }, properties: {} }] : [] });
  const s = $('sheet'); if (!at || !s || s.hidden) return;
  const m = map.getContainer().getBoundingClientRect(), p = map.project(ll(...at)), docked = s.offsetWidth < m.width * 0.8;
  const w = docked ? m.width - s.offsetWidth : m.width, h = docked ? m.height : Math.max(60, m.height - (s.offsetHeight - (s.parentElement.getBoundingClientRect().bottom - m.bottom))); // what stays visible of the map
  if (p.x > w - 30 || p.y > h - 30 || p.y < 40) { setFollow(false); map.panBy([docked && p.x > w - 30 ? p.x - w / 2 : 0, p.y > h - 30 || p.y < 40 ? p.y - h / 2 : 0], { duration: 250 }); }
}
export const sheetHead = (title, sub = '', mark = '') => `<div class="sheet-head">${mark}<div><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div><button type="button" class="ib" data-act="close" aria-label="Tutup">${icon('close')}</button></div>`;
// pulling the sheet's head down closes it: no need to reach for the cross with one hand
export function bindSheetDrag(s = $('sheet')) {
  let y0 = null, dy = 0;
  s.addEventListener('pointerdown', (e) => { if (!e.target.closest('.sheet-head') || e.target.closest('button, a') || matchMedia('(min-width: 900px)').matches) return; y0 = e.clientY; dy = 0; s.setPointerCapture(e.pointerId); });
  s.addEventListener('pointermove', (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); s.style.transform = dy ? `translateY(${dy}px)` : ''; });
  const end = () => { if (y0 == null) return; y0 = null; if (dy > 70) closeSheet(s); else s.style.transform = ''; };
  s.addEventListener('pointerup', end); s.addEventListener('pointercancel', end);
}
