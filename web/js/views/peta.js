import { $, esc, setBar, fmtTime, toast } from '../ui.js';
import { toUtm50, fromUtm50, toUtm, fromUtm, zoneOf, zoneName, parseZone } from '../utm.js';
import { basemapKey, cachedKey, setBasemap } from '../basemap.js';
import { FORMATS, coordFmt, setCoordFmt, fmtLatLon, parseLatLon } from '../coordfmt.js';
import { featuresGeojson, utmGrid, featuresBounds, navInfo, TYPE_COLORS, STYLE, styleOf } from '../maplayers.js';
import { watchPosition } from '../gps.js';
import { checkUpdate } from '../update.js';
import { VERSION } from '../version.js';
import { getTile, listMaps, deleteMap, tileKeys, saveMap, deleteTilesFrom, listDesigns, saveDesign, deleteDesign, listSurfaces, deleteSurface } from '../tilestore.js';
import { addDesignLayer, showDesign, removeDesignLayer, designReadout, zLine, showDesignPoints } from '../designmap.js';
import { surfaceZ, forgetSurface, reliefTile, addReliefLayer, showRelief, removeReliefLayer } from '../surfacemap.js';
import { readTile, renderTile, nativePdf, DETAIL_Z } from '../pdfrender.js';
import { parseDxf, swatch } from '../dxf.js';
import { localTracks, deleteLocalTrack, updateLocalTrack } from './track.js';
import { ROLES, defaultRoles, buildDesign } from '../design.js';

const READONLY = ['tamu', 'kantor'];
const HOME_EN = [577000, 129500]; // north pit area, used until the first GPS fix
const ICON = {
  follow: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1" fill="currentColor"/><circle cx="3.5" cy="12" r="1" fill="currentColor"/><circle cx="3.5" cy="18" r="1" fill="currentColor"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  layers: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3 2 8l10 5 10-5-10-5z"/><path d="m2 13 10 5 10-5"/></svg>',
};

let live = null; // { map, stopGps } of the map on screen

// layer switches, per device: { maps: { id: { on, opacity } }, team, grid }
const LAYERS = 'gp_layers'; // + order: map ids, top first
const layerState = () => { try { return { maps: {}, designs: {}, surfaces: {}, team: true, grid: true, order: [], ...JSON.parse(localStorage.getItem(LAYERS)) }; } catch { return { maps: {}, designs: {}, surfaces: {}, team: true, grid: true, order: [] }; } };
// of the admin's monthly designs only the newest shows by itself; the older months are a tick away in Lapisan
const designOn = (st, d, all) => st.designs?.[d.id]?.on ?? !(d.server && !d.final && all.some((x) => x.server && !x.final && x.created > d.created));
const surfaceOn = (st, id) => st.surfaces?.[id]?.on !== false;
const reliefOn = (st, id) => st.surfaces?.[id]?.relief === true;
// maps top first: the saved order, then any newer map on top
const ordered = (maps, st) => [...maps.filter((m) => !st.order.includes(m.id)), ...st.order.map((id) => maps.find((m) => m.id === id)).filter(Boolean)];
function applyOrder(map, maps, st) { // MapLibre draws later layers on top: move each just under the grid, bottom map first
  for (const m of ordered(maps, st).reverse()) if (map.getLayer(`pdf-${m.id}`)) map.moveLayer(`pdf-${m.id}`, 'grid');
}
const saveLayers = (st) => localStorage.setItem(LAYERS, JSON.stringify(st));
const EMPTY_TILE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)).buffer;
let renderBusy = 0, detailFrac = null;
function showWork() {
  const c = $('render-chip'); if (!c) return;
  c.hidden = !renderBusy && detailFrac == null;
  c.textContent = renderBusy ? 'Menggambar peta...' : `Menyiapkan detail peta ${Math.round((detailFrac || 0) * 100)}%`;
}
let protocolReady = false;
const mapsById = new Map();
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
function addPdfLayer(map, m, st) {
  mapsById.set(m.id, m);
  const s = st.maps[m.id] || { on: true, opacity: 1 };
  if (map.getLayer(`pdf-${m.id}`)) return;
  map.addSource(`pdf-${m.id}`, { type: 'raster', tiles: [`mosz://${m.id}/{z}/{x}/{y}`], tileSize: 256, bounds: m.bounds, minzoom: m.minzoom, maxzoom: m.maxzoom });
  map.addLayer({ id: `pdf-${m.id}`, type: 'raster', source: `pdf-${m.id}`, layout: { visibility: s.on ? 'visible' : 'none' }, paint: { 'raster-opacity': s.opacity, 'raster-fade-duration': 100 } }, 'grid');
}
function applyToggles(map, st) {
  map.setLayoutProperty('grid', 'visibility', st.grid ? 'visible' : 'none');
  for (const l of ['pts', 'lines', 'labels', 'labels-line']) if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', st.team ? 'visible' : 'none');
  const off = Object.keys(st.instOff || {});
  for (const l of ['inst', 'inst-lbl']) if (map.getLayer(l)) map.setFilter(l, ['!', ['in', ['get', 'kind'], ['literal', off]]]);
}
// a point's name as a small rounded tag, drawn at 2x for sharp screens
function labelImage(text) {
  const pr = 2, font = `600 ${12 * pr}px system-ui, sans-serif`, c = document.createElement('canvas'), x = c.getContext('2d');
  x.font = font;
  const w = Math.ceil(x.measureText(text).width) + 10 * pr, h = 18 * pr;
  c.width = w; c.height = h; x.font = font;
  x.fillStyle = 'rgba(255,255,255,.92)'; x.strokeStyle = 'rgba(17,24,39,.22)'; x.lineWidth = pr;
  x.beginPath(); if (x.roundRect) x.roundRect(pr / 2, pr / 2, w - pr, h - pr, 5 * pr); else x.rect(pr / 2, pr / 2, w - pr, h - pr);
  x.fill(); x.stroke();
  x.fillStyle = '#111827'; x.textBaseline = 'middle'; x.fillText(text, 5 * pr, h / 2 + pr / 2);
  return x.getImageData(0, 0, w, h);
}
// a point's symbol in its colour (pending = hollow), drawn at 2x; id 'sym:<shape>:<#colour>:<0|1>'
function symbolImage(id) {
  const [, shape, color, pending] = id.split(':'), pr = 2, size = 22 * pr, r = 7.5 * pr, c = Object.assign(document.createElement('canvas'), { width: size, height: size }), x = c.getContext('2d');
  const m = size / 2, pts = (n, rot, rr = () => r) => { x.beginPath(); for (let i = 0; i < n; i++) { const a = rot + (i * 2 * Math.PI) / n; x.lineTo(m + rr(i) * Math.cos(a), m + rr(i) * Math.sin(a)); } x.closePath(); };
  if (shape === 'square') { x.beginPath(); x.rect(m - r * 0.85, m - r * 0.85, r * 1.7, r * 1.7); }
  else if (shape === 'triangle') pts(3, -Math.PI / 2, () => r * 1.15);
  else if (shape === 'diamond') pts(4, -Math.PI / 2, () => r * 1.1);
  else if (shape === 'star') pts(10, -Math.PI / 2, (i) => (i % 2 ? r * 0.5 : r * 1.25));
  else { x.beginPath(); x.arc(m, m, r, 0, 2 * Math.PI); }
  const edge = color === '#ffffff' ? '#111827' : '#ffffff';
  x.fillStyle = pending === '1' ? '#ffffff' : color; x.fill();
  x.lineJoin = 'round'; x.lineWidth = 2.5 * pr; x.strokeStyle = pending === '1' ? color : edge; x.stroke();
  return x.getImageData(0, 0, size, size);
}
export const lastFix = { value: null };
// a fix good enough to record at: accurate and recent (the first dot may be the phone's last known position, hours old)
export const freshFix = () => { const f = lastFix.value; return f && f.acc <= 30 && Date.now() - f.t < 60_000 ? f : null; };

const ll = (e, n) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const fmt = (v) => Math.round(v).toString();
const utmText = (lat, lon) => { const z = zoneOf(lat, lon), u = toUtm(lat, lon, z); return `${zoneName(z)} E ${fmt(u.e)}  N ${fmt(u.n)}`; };
const where = (lat, lon) => (coordFmt() === 'utm' ? utmText(lat, lon) : fmtLatLon(lat, lon, coordFmt()));

function accuracyRing(e, n, r) {
  const ring = [];
  for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; ring.push(ll(e + r * Math.cos(a), n + r * Math.sin(a))); }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

// lines under the coordinates, after each move: nearest crest/toe, then design Z, EOM Z and their difference
let infoSeq = 0;
async function showDesignInfo() {
  if (!$('cc-dsg') || !live) return;
  const seq = ++infoSeq, st = layerState(), { e, n } = mapCentreEN();
  const designs = (live.designs || []).filter((d) => !d.final && designOn(st, d, live.designs)), surfaces = (live.surfaces || []).filter((s) => surfaceOn(st, s.id));
  const d = designs.length ? designReadout(designs, e, n) : { near: '', z: null };
  let eom = null;
  try { eom = surfaces.length ? await surfaceZ(surfaces, e, n) : null; } catch { /* storage busy: shown on the next move */ }
  if (seq !== infoSeq) return; // a newer move already answered
  const a = $('cc-dsg'), b = $('cc-z'); if (!a || !b) return;
  const z = zLine(d.z, eom);
  a.textContent = d.near; a.hidden = !d.near;
  b.textContent = z; b.hidden = !z;
}

export function unmountMap() {
  if (!live) return;
  if (live.onRender) window.removeEventListener('mosz-render', live.onRender);
  if (live.onDetail) window.removeEventListener('mosz-detail', live.onDetail);
  live.stopGps?.(); live.map.remove(); live = null;
}

// Shared by the map, line and track screens.
export async function mountMap(el, ctx, { onTap, onFix, follow = false } = {}) {
  unmountMap();
  const saved = JSON.parse(localStorage.getItem('gp_view') || 'null');
  const map = new window.maplibregl.Map({
    container: el,
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef0ec' } }] },
    center: saved?.center || ll(...HOME_EN), zoom: saved?.zoom ?? 15, attributionControl: false, dragRotate: false, pitchWithRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  if (ctx.api.demo) Object.assign(window, { __map: map, __fromUtm: fromUtm50, __listMaps: listMaps, __tileKeys: tileKeys });
  live = { map, following: follow };
  const empty = { type: 'FeatureCollection', features: [] };

  const drawGrid = () => {
    const b = map.getBounds(), c = map.getCenter().wrap(), z = zoneOf(c.lat, c.lng), sw = toUtm(b.getSouth(), b.getWest(), z), ne = toUtm(b.getNorth(), b.getEast(), z);
    const span = Math.max(ne.e - sw.e, ne.n - sw.n);
    sw.e -= span; sw.n -= span; ne.e += span; ne.n += span; // one screen of margin each side
    const step = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => span / s <= 12) || 10000; // about 5-12 lines across the screen
    map.getSource('grid')?.setData(utmGrid([sw.e, sw.n, ne.e, ne.n], step, ([e, n]) => { const p = fromUtm(e, n, z); return [p.lon, p.lat]; }));
  };

  await new Promise((ok) => map.on('load', ok));
  if (live?.map !== map) return map;
  map.addSource('grid', { type: 'geojson', data: empty });
  map.addSource('features', { type: 'geojson', data: empty });
  map.addSource('acc', { type: 'geojson', data: empty });
  map.addSource('gps', { type: 'geojson', data: empty });
  map.addSource('draft', { type: 'geojson', data: empty });
  map.addLayer({ id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': '#c9cec6', 'line-width': 1 } });
  map.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#1f5ed8', 'fill-opacity': 0.12 } });
  map.addLayer({ id: 'lines', type: 'line', source: 'features', filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'w'], 'line-opacity': ['case', ['get', 'pending'], 0.55, 1],
      'line-dasharray': ['match', ['get', 'dash'], 'dash', ['literal', [3, 2]], 'dot', ['literal', [0.1, 2]], ['literal', [1, 0]]] } });
  map.addLayer({ id: 'draft', type: 'line', source: 'draft', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#111827', 'line-width': 3, 'line-dasharray': [2, 1.5] } });
  map.addLayer({ id: 'draft-pts', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#111827', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'pts', type: 'symbol', source: 'features', filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'icon-image': ['concat', 'sym:', ['get', 'sym'], ':', ['get', 'color'], ':', ['case', ['get', 'pending'], '1', '0']], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({ id: 'labels', type: 'symbol', source: 'features', minzoom: 13.5, filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'lbl'], '']],
    layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'left', 'icon-offset': [7, 0], 'icon-padding': 1 } });
  map.addLayer({ id: 'labels-line', type: 'symbol', source: 'features', minzoom: 13.5, filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'lbl'], '']],
    layout: { 'icon-image': ['get', 'lbl'], 'symbol-placement': 'line-center', 'icon-padding': 1 } });
  map.on('styleimagemissing', (e) => {
    if (map.hasImage(e.id)) return;
    if (e.id.startsWith('lbl:')) map.addImage(e.id, labelImage(e.id.slice(4)), { pixelRatio: 2 });
    else if (e.id.startsWith('sym:')) map.addImage(e.id, symbolImage(e.id), { pixelRatio: 2 });
  });
  map.addSource('nav', { type: 'geojson', data: empty });
  map.addLayer({ id: 'nav-line', type: 'line', source: 'nav', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#1f5ed8', 'line-width': 2.5, 'line-dasharray': [2, 2] } });
  map.addLayer({ id: 'nav-target', type: 'circle', source: 'nav', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#1f5ed8', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'gps', type: 'circle', source: 'gps', paint: { 'circle-radius': 7, 'circle-color': '#1f5ed8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  drawGrid();
  let frame = 0;
  map.on('move', () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; if (live?.map === map) { drawGrid(); showCentre(); } }); }); // the frame can land after the map was closed
  map.on('moveend', () => { drawGrid(); showCentre(); showDesignInfo(); localStorage.setItem('gp_view', JSON.stringify({ center: map.getCenter().toArray(), zoom: map.getZoom() })); });
  map.on('dragstart', () => { live && (live.following = false); $('btn-follow')?.classList.remove('on'); });

  const showCentre = () => { const c = $('cc-en'); if (!c) return; const m = map.getCenter().wrap(); c.textContent = where(m.lat, m.lng); };
  showCentre();
  if (onTap) map.on('click', (e) => {
    const box = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
    const hit = map.queryRenderedFeatures(box, { layers: ['inst', 'pts', 'lines'].filter((l) => map.getLayer(l)) })[0];
    onTap(hit?.properties || null, e, hit);
  });

  live.stopGps = watchPosition((f) => {
    if (live?.map !== map) return; // a last fix can still arrive after the map was closed
    const { e, n } = toUtm50(f.lat, f.lon);
    lastFix.value = { ...f, e, n };
    map.getSource('gps')?.setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: {} });
    map.getSource('acc')?.setData(accuracyRing(e, n, f.acc));
    const chip = $('gps-chip');
    if (chip) chip.innerHTML = `${where(f.lat, f.lon).replace('  ', '&nbsp; ')}&nbsp; <span>±${Math.round(f.acc)} m</span>${f.alt != null ? `<small>Z GPS ${Math.round(f.alt)} m</small>` : ''}`;
    if (live?.following) map.easeTo({ center: [f.lon, f.lat], duration: 400 });
    updateNav();
    onFix?.(lastFix.value);
  }, (err) => {
    const chip = $('gps-chip'); if (!chip || lastFix.value) return;
    chip.textContent = err?.code === 1 ? 'Izin lokasi ditolak' : err?.code === 3 ? 'Menunggu sinyal GPS...' : `GPS tidak tersedia${err?.message ? `: ${err.message}` : ''}`;
  });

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
  await loadFeatures(ctx);
  return map;
}

export async function loadFeatures(ctx) {
  if (!live) return;
  const pending = [...ctx.outbox.pending(), ...ctx.outbox.denied()];
  let sent = [];
  try { sent = await ctx.featureCache.all(); } catch { /* offline with no saved copy: draw the queue only */ }
  const ids = new Set(pending.map((f) => f.id));
  const rows = [...sent.filter((f) => !ids.has(f.id) && !f.deleted), ...pending, ...localTracks()];
  live.rows = rows; live.pendingIds = ids;
  const hid = layerState().hidden || {}, fc = featuresGeojson(rows.filter((f) => !hid[f.id]), await ctx.types(), ids);
  live.map.getSource('features')?.setData(fc);
  // no GPS yet and nothing of ours on screen: show where the team's points are
  const b = featuresBounds(fc), view = live.map.getBounds();
  if (b && !lastFix.value && !fc.features.some((f) => view.contains(f.geometry.type === 'Point' ? f.geometry.coordinates : f.geometry.coordinates[0]))) {
    live.map.fitBounds(b, { padding: 60, maxZoom: 17, duration: 0 });
  }
}

// navigation to a target (point, line or typed coordinate): distance and bearing from the GPS, dashed line on the map
function updateNav() {
  const chip = $('nav-chip'), t = live?.target, src = live?.map.getSource('nav');
  if (!chip || !t) { if (chip) chip.hidden = true; src?.setData({ type: 'FeatureCollection', features: [] }); return; }
  const f = lastFix.value, tp = ll(t.e, t.n);
  const features = [{ type: 'Feature', geometry: { type: 'Point', coordinates: tp }, properties: {} }];
  let text = `→ ${t.name}: menunggu GPS`;
  if (f) {
    const n = navInfo(f, t);
    text = `→ ${t.name}  ${n.dist < 1000 ? `${n.dist} m` : `${(n.dist / 1000).toFixed(2).replace('.', ',')} km`}  ${String(n.bearing).padStart(3, '0')}° ${n.compass}`;
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[f.lon, f.lat], tp] }, properties: {} });
  }
  $('nav-text').textContent = text; chip.hidden = false;
  src?.setData({ type: 'FeatureCollection', features });
}
function navigateTo(target) { if (!live) return; live.target = target; updateNav(); }

export const mapCentreEN = () => { const c = live.map.getCenter(); return toUtm50(c.lat, c.lng); };
// where a new point goes: the GPS fix while the map follows it, otherwise the centre crosshair (as in Avenza)
const pointHere = () => (live?.following && freshFix()) || mapCentreEN();
export const liveMap = () => live?.map;

let closing = null;
function sheet(html) {
  const s = $('sheet'); if (!s) return;
  if (html) { clearTimeout(closing); s.classList.remove('closing'); s.innerHTML = html; s.hidden = false; } else closeSheet(s);
}
export function closeSheet(s = $('sheet')) { // slide down, then hide (a sheet opened meanwhile cancels this)
  if (!s || s.hidden || s.classList.contains('closing')) return;
  s.classList.add('closing');
  closing = setTimeout(() => { s.hidden = true; s.classList.remove('closing'); }, 180);
}

export async function petaView(ctx) {
  const ro = READONLY.includes(ctx.me.role);
  setBar('Peta');
  document.body.classList.add('fullmap');
  return `<div class="mapwrap">
    <div id="map"></div>
    <div class="crosshair" aria-hidden="true"></div>
    <div id="gps-chip" class="chip mono" role="status">Mencari GPS...</div>
    <div id="nav-chip" class="navchip" hidden><span id="nav-text" class="mono" role="status"></span><button class="btn small" data-act="nav-stop">Selesai</button></div>
    <div class="mapbtns">
      <button id="btn-follow" class="fab" data-act="follow" aria-label="Ikuti posisi GPS">${ICON.follow}</button>
      <button class="fab" data-act="layers" aria-label="Lapisan dan peta PDF">${ICON.layers}</button>
    </div>
    <div id="center-chip" class="coordbar mono" data-act="coord-fmt" role="button" aria-label="Koordinat tanda +, sentuh untuk ganti format"><span id="cc-en"></span><small id="cc-dsg" hidden></small><small id="cc-z" hidden></small></div>
    <div id="render-chip" class="renderchip" hidden role="status">Menggambar peta...</div>
    ${ro ? '' : `<button class="fab pin" data-act="pin" aria-label="Titik di tanda +">${ICON.pin}</button>
    <button class="fab plus" data-act="plus" aria-label="Tambah titik, garis, atau track">+</button>`}
    <a id="update" class="update-pill" hidden rel="noopener"></a>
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
  const [designs, surfaces] = await Promise.all([listDesigns(), listSurfaces()]);
  if (!live?.map) return;
  const st = layerState();
  for (const d of live.designs || []) if (!designs.some((x) => x.id === d.id)) removeDesignLayer(live.map, d.id);
  for (const d of designs) { addDesignLayer(live.map, d, designOn(st, d, designs)); showDesign(live.map, d.id, designOn(st, d, designs)); } // last month's steps back when a new one arrives
  for (const x of live.surfaces || []) if (!surfaces.some((y) => y.id === x.id)) { forgetSurface(x.id); removeReliefLayer(live.map, x.id); }
  const kept = new Set((await listMaps()).map((m) => `pdf-${m.id}`)); // the admin retired a monthly map: its layer goes too
  for (const l of live.map.getStyle().layers.filter((x) => x.id.startsWith('pdf-') && !kept.has(x.id))) { live.map.removeLayer(l.id); live.map.removeSource(l.id); }
  for (const x of surfaces) addReliefLayer(live.map, x, reliefOn(st, x.id));
  live.designs = designs; live.surfaces = surfaces; showDesignInfo();
  toast('Desain dan EOM dari admin sudah diperbarui');
}

export async function petaMounted(ctx) {
  if (window.Capacitor?.isNativePlatform?.()) checkUpdate({ version: VERSION, fetch: window.fetch.bind(window), storage: localStorage }).then((u) => {
    const a = $('update'); if (!u || !a) return;
    a.href = '#/pembaruan'; a.textContent = `Versi baru tersedia (${u.tag}). Ketuk untuk memperbarui.`; a.hidden = false;
  });
  await mountMap($('map'), ctx, {
    onTap: (p, ev, hit) => {
      if (!p) return sheet('');
      if (p.iid) return openInstrument(ctx, p.iid);
      live.tapped = { name: p.name || p.label, geom: hit?.geometry };
      sheet(`<div class="sheet-head"><div><b>${esc(p.name || 'Belum bernama')}</b> <span class="dot" style="background:${esc(p.color)}"></span> ${esc(p.label)}</div><button class="btn small" data-act="close" aria-label="Tutup">Tutup</button></div>
        <p class="hint">${esc(p.pit)}${p.updated_at ? `, ${fmtTime(p.updated_at)}` : ''}${p.pending === true || p.pending === 'true' ? ', belum terkirim' : ''}</p>${p.note ? `<p>${esc(p.note)}</p>` : ''}
        ${p.type_code === 'rockmass' ? `<button class="btn primary" data-act="rm-open" data-id="${esc(p.id)}" style="margin-top:10px">Buka rock mass</button>` : ''}
        <div class="btns" style="margin-top:10px"><button class="btn" data-act="nav">Navigasi ke sini</button>${canEdit(ctx, live.rows?.find((r) => r.id === p.id)) ? `<button class="btn" data-act="feat-edit" data-id="${esc(p.id)}">Ubah</button>` : ''}</div>`);
    },
  });
  pullSurfaces(ctx);
  showInstruments(ctx);
}

// instruments the member may see: GWL blue, drainhole teal, crack meter coloured by its warning level
async function showInstruments(ctx) {
  if (!(await ctx.types()).some((t) => t.kind === 'instrumen')) return;
  const { instData, instGeojson } = await import('./instrumen.js');
  const data = instGeojson(await instData(ctx), fromUtm50), map = live?.map;
  if (!map) return;
  if (map.getSource('inst')) return map.getSource('inst').setData(data);
  map.addSource('inst', { type: 'geojson', data });
  map.addLayer({ id: 'inst', type: 'circle', source: 'inst', paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } }, 'labels');
  map.addLayer({ id: 'inst-lbl', type: 'symbol', source: 'inst', minzoom: 13.5, layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'left', 'icon-offset': [9, 0], 'icon-padding': 1 } });
  applyToggles(map, layerState());
}
async function openInstrument(ctx, id) {
  const m = await import('./instrumen.js');
  sheet(await m.instrumentSheetHtml(ctx, id));
  const form = document.querySelector('#sheet form.reading'); if (!form) return;
  const inst = (await m.instData(ctx)).instruments.find((x) => x.id === id);
  const calc = () => { $('rd-calc').innerHTML = m.readingPreview(form, inst); };
  form.addEventListener('input', calc); form.addEventListener('submit', (e) => e.preventDefault()); calc();
}

export const petaActions = {
  async 'rd-save'(ctx) {
    const form = document.querySelector('#sheet form.reading'), m = await import('./instrumen.js');
    if (form && await m.saveReading(ctx, form)) { await showInstruments(ctx); openInstrument(ctx, form.dataset.iid); }
  },
  async 'rn-save'(ctx, el) { const m = await import('./instrumen.js'); if (await m.saveRain(ctx, el.dataset.pit)) sheet(''); },
  follow(ctx, el) {
    if (!live) return;
    live.following = !live.following; el.classList.toggle('on', live.following);
    const f = lastFix.value; if (live.following && f) live.map.easeTo({ center: [f.lon, f.lat], duration: 400 });
  },
  plus() {
    sheet(`<div class="sheet-head"><b>Tambah</b><button class="btn small" data-act="close">Tutup</button></div>
      <div class="choices">
        <button class="choice" data-act="add-titik"><b>Titik</b><span>Di tanda + (atau posisi GPS saat mengikuti GPS)</span></button>
        <button class="choice" data-act="add-garis"><b>Garis</b><span>Line crack, batas, jalan: tap di peta atau jalan kaki</span></button>
        <button class="choice" data-act="add-track"><b>Rekam track</b><span>Tetap merekam saat layar mati</span></button>
        <button class="choice" data-act="ukur"><b>Ukur jarak dan luas</b><span>Tidak disimpan</span></button>
        <button class="choice" data-act="penampang"><b>Penampang</b><span>EOM dan desain di sepanjang garis A–A′</span></button>
        <button class="choice" data-act="goto"><b>Ke koordinat</b><span>Ketik E dan N, lalu navigasi ke sana</span></button>
      </div>`);
  },
  close() { sheet(''); },
  ukur(ctx) { ctx.go('#/garis?ukur'); },
  penampang(ctx) { ctx.go('#/garis?ukur&penampang'); },
  'coord-fmt'() {
    const m = live.map.getCenter().wrap(), cur = coordFmt();
    sheet(`<div class="sheet-head"><b>Format koordinat</b><button class="btn small" data-act="close">Tutup</button></div>
      <div class="choices">${FORMATS.map(([k, name]) => `<button class="choice" data-act="coord-set" data-f="${k}" aria-pressed="${k === cur}"><b>${k === cur ? '● ' : ''}${name}</b><span class="mono">${esc(k === 'utm' ? utmText(m.lat, m.lng) : fmtLatLon(m.lat, m.lng, k))}</span></button>`).join('')}</div>`);
  },
  'coord-set'(ctx, el) { setCoordFmt(el.dataset.f); sheet(''); live.map.fire('moveend'); },
  goto() {
    const m = live.map.getCenter().wrap(), z = zoneOf(m.lat, m.lng), { e, n } = toUtm(m.lat, m.lng, z), utm = coordFmt() === 'utm';
    sheet(`<div class="sheet-head"><b>Ke koordinat${utm ? ' (UTM)' : ''}</b><button class="btn small" data-act="close">Tutup</button></div>
      ${utm ? `<div class="row2" style="margin-top:12px"><label class="field">Easting<input id="goto-e" inputmode="decimal" class="mono" value="${Math.round(e)}"></label>
      <label class="field">Northing<input id="goto-n" inputmode="decimal" class="mono" value="${Math.round(n)}"></label></div>
      <label class="field">Zona<input id="goto-z" class="mono" maxlength="4" value="${zoneName(z)}"></label>`
      : `<label class="field" style="margin-top:12px">Lintang, bujur<input id="goto-ll" class="mono" value="${esc(fmtLatLon(m.lat, m.lng, coordFmt()))}"></label>
      <p class="hint">Desimal, derajat menit detik, atau derajat menit; boleh pakai N/S/E/W.</p>`}
      <p class="msg bad" id="goto-msg" role="alert"></p>
      <button class="btn primary" data-act="goto-go" style="width:100%">Pergi dan navigasi</button>`);
  },
  'goto-go'() {
    let p;
    if ($('goto-ll')) {
      p = parseLatLon($('goto-ll').value);
      if (!p) { $('goto-msg').textContent = 'Lintang dan bujur tidak terbaca. Contoh: 1.185056, 117.693194'; return; }
    } else {
      const E = Number($('goto-e').value.replace(',', '.')), N = Number($('goto-n').value.replace(',', '.')), z = parseZone($('goto-z').value);
      if (!z) { $('goto-msg').textContent = 'Zona ditulis seperti 50N atau 51S.'; return; }
      if (!(E > 100000 && E < 900000 && N > 0 && N < 10000000)) { $('goto-msg').textContent = 'Isi Easting dan Northing yang benar (meter).'; return; }
      p = fromUtm(E, N, z);
    }
    // shortcut: positions are stored as 50N metres, exact within 30 degrees of 117 E (all Indonesia); store lat/lon before going further
    if (Math.abs(p.lon - 117) > 30 || Math.abs(p.lat) > 60) { $('goto-msg').textContent = 'Titik itu terlalu jauh dari Indonesia.'; return; }
    const { e, n } = toUtm50(p.lat, p.lon);
    live.following = false; $('btn-follow')?.classList.remove('on');
    live.map.jumpTo({ center: ll(e, n) });
    navigateTo({ e, n, name: utmText(p.lat, p.lon).replace('  ', ' ') });
    sheet('');
  },
  nav() {
    const t = live?.tapped; if (!t?.geom) return;
    // a point is its own target; for a line, the vertex nearest to where we stand
    const verts = t.geom.type === 'Point' ? [t.geom.coordinates] : t.geom.type === 'LineString' ? t.geom.coordinates : t.geom.coordinates.flat();
    const here = lastFix.value || mapCentreEN();
    const utm = verts.map(([lon, lat]) => toUtm50(lat, lon));
    const best = utm.reduce((a, b) => (Math.hypot(b.e - here.e, b.n - here.n) < Math.hypot(a.e - here.e, a.n - here.n) ? b : a));
    navigateTo({ e: best.e, n: best.n, name: t.name });
    sheet('');
  },
  'nav-stop'() { if (live) live.target = null; updateNav(); },
  async layers(ctx) { await layersSheet(ctx); },
  async list(ctx) { await layersSheet(ctx, '', 'titik'); },
  ltab(ctx, el) { layersSheet(ctx, '', el.dataset.tab); },
  'inst-vis'(ctx, el) {
    const st = layerState(); st.instOff = { ...st.instOff };
    if (el.checked) delete st.instOff[el.dataset.kind]; else st.instOff[el.dataset.kind] = true;
    saveLayers(st); if (live?.map) applyToggles(live.map, st);
  },
  'inst-open'(ctx, el) { openInstrument(ctx, el.dataset.id); },
  'inst-fly'(ctx, el) {
    live.following = false; $('btn-follow')?.classList.remove('on');
    live.map.flyTo({ center: ll(Number(el.dataset.e), Number(el.dataset.n)), zoom: Math.max(live.map.getZoom(), 17), duration: 600 });
    sheet('');
  },
  'feat-vis'(ctx, el) {
    const st = layerState(); st.hidden = { ...st.hidden };
    if (el.checked) delete st.hidden[el.dataset.id]; else st.hidden[el.dataset.id] = true;
    saveLayers(st); loadFeatures(ctx);
  },
  'feat-edit'(ctx, el) { editSheet(ctx, live?.rows?.find((r) => r.id === el.dataset.id)); },
  async 'feat-save'(ctx, el) {
    const f = live?.rows?.find((r) => r.id === el.dataset.id); if (!f || !canEdit(ctx, f)) return;
    const pt = f.geom.type === 'Point', name = $('fe-name').value.trim(), color = document.querySelector('#sheet [name=fe-color]:checked')?.value || '';
    const style = { ...(color ? { color } : {}), ...(pt ? { symbol: $('fe-sym').value } : { width: Number($('fe-w').value), dash: $('fe-dash').value }) };
    if (f.local) updateLocalTrack(f.id, { name: name || f.name, style });
    else ctx.outbox.add({ ...f, name: name || f.name, name_locked: Boolean(name) || Boolean(f.name_locked), attrs: { ...f.attrs, style } });
    await loadFeatures(ctx); toast(f.local ? 'Tersimpan di HP' : 'Tersimpan'); await layersSheet(ctx, '', pt ? 'titik' : 'garis');
    if (!f.local) { await ctx.sync(true); await loadFeatures(ctx); }
  },
  fly(ctx, el) {
    const f = live?.rows?.find((r) => r.id === el.dataset.id); if (!f) return;
    const c = f.geom.type === 'Point' ? f.geom.coordinates : f.geom.coordinates[Math.floor(f.geom.coordinates.length / 2)];
    live.following = false; $('btn-follow')?.classList.remove('on');
    live.map.flyTo({ center: ll(c[0], c[1]), zoom: Math.max(live.map.getZoom(), 17), duration: 600 });
    sheet('');
  },
  async 'del-pt'(ctx, el) {
    const f = live?.rows?.find((r) => r.id === el.dataset.id); if (!f || !confirm(`Hapus ${f.name}? Admin masih bisa memulihkannya.`)) return;
    ctx.outbox.add({ ...f, deleted: true }); await ctx.sync(true); await loadFeatures(ctx); await layersSheet(ctx, '', ltab);
  },
  async 'del-local'(ctx, el) {
    const t = localTracks().find((x) => x.id === el.dataset.id); if (!t || !confirm(`Hapus ${t.name} dari HP ini? Track ini tidak ada di server.`)) return;
    deleteLocalTrack(t.id); await loadFeatures(ctx); await layersSheet(ctx, '', ltab);
  },
  async 'list-flush'(ctx) { await ctx.sync(true); await loadFeatures(ctx); await layersSheet(ctx, '', ltab); },
  'pdf-pick'(ctx) { if (nativePdf()) runImport(ctx, null); else $('pdf-file').click(); },
  'import-cancel'() { importing?.abort(); },
  async 'pdf-get'(ctx, el) {
    const row = adminPdfs.find((r) => r.id === el.dataset.id); if (!row) return;
    $('sheet').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    $('layer-msg').textContent = `Mengunduh ${row.name}${row.meta?.bytes ? ` (${mb(row.meta.bytes)})` : ''}... sebaiknya pakai WiFi`;
    let bytes;
    try { bytes = await ctx.api.downloadSurface(row); } catch (e) { return layersSheet(ctx, e.code === 'offline' ? 'Tidak ada sinyal. Coba lagi saat ada internet.' : 'Gagal mengunduh peta.'); }
    await runImport(ctx, new File([bytes], `${row.name}.pdf`, { type: 'application/pdf' }), row);
  },
  'dxf-pick'() { $('dxf-file').click(); },
  'eom-pick'() { $('eom-file').click(); },
  'rm-open'(ctx, el) { closeSheet(); ctx.go(`#/rm?id=${el.dataset.id}`); },
  async 'surface-zoom'(ctx, el) {
    const x = (await listSurfaces()).find((s) => s.id === el.dataset.surface); if (!x || !live) return;
    const [e0, n0, e1, n1] = x.bbox; live.map.fitBounds([ll(e0, n0), ll(e1, n1)], { padding: 30, duration: 500 }); sheet('');
  },
  async 'surface-del'(ctx, el) {
    const x = (await listSurfaces()).find((s) => s.id === el.dataset.surface); if (!x || !confirm(`Hapus EOM "${x.name}" dari HP ini?`)) return;
    await deleteSurface(x.id); forgetSurface(x.id); removeReliefLayer(live?.map, x.id);
    const st = layerState(); delete st.surfaces?.[x.id]; saveLayers(st);
    if (live) live.surfaces = await listSurfaces(); showDesignInfo();
    await layersSheet(ctx);
  },
  async 'dxf-save'(ctx) {
    if (!dxfPending) return;
    const roles = {}; $('sheet').querySelectorAll('[data-colour]').forEach((el) => { roles[el.dataset.colour] = el.value; });
    const design = buildDesign(dxfPending.parsed, roles, $('dxf-name').value.trim() || dxfPending.name);
    if (!design.lines.length) { $('dxf-msg').textContent = 'Semua warna diabaikan. Pilih minimal satu warna.'; return; }
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
    localStorage.setItem(DXF_ROLES, JSON.stringify({ ...saved, ...roles }));
    const rec = { id: crypto.randomUUID(), name: design.name, created: Date.now(), final: $('dxf-kind').value === 'final', roles, design };
    await saveDesign(rec); dxfPending = null;
    if (live?.map) {
      live.designs = await listDesigns(); addDesignLayer(live.map, rec, true);
      live.following = false; $('btn-follow')?.classList.remove('on');
      const [e0, n0, e1, n1] = design.bbox; live.map.fitBounds([ll(e0, n0), ll(e1, n1)], { padding: 30, duration: 0 });
    }
    await layersSheet(ctx, `${design.name} siap dipakai (${design.lines.length} garis).`);
  },
  async 'design-zoom'(ctx, el) {
    const d = (await listDesigns()).find((x) => x.id === el.dataset.design); if (!d || !live) return;
    const [e0, n0, e1, n1] = d.design.bbox; live.map.fitBounds([ll(e0, n0), ll(e1, n1)], { padding: 30, duration: 500 }); sheet('');
  },
  async 'design-del'(ctx, el) {
    const d = (await listDesigns()).find((x) => x.id === el.dataset.design); if (!d || !confirm(`Hapus desain "${d.name}" dari HP ini?`)) return;
    removeDesignLayer(live?.map, d.id); await deleteDesign(d.id);
    const st = layerState(); delete st.designs?.[d.id]; saveLayers(st);
    if (live) live.designs = await listDesigns(); showDesignInfo();
    await layersSheet(ctx);
  },
  async 'map-zoom'(ctx, el) { const m = (await listMaps()).find((x) => x.id === el.dataset.map); if (m) live?.map.fitBounds(m.bounds, { padding: 30, duration: 500 }); sheet(''); },
  async 'map-rename'(ctx, el) {
    const m = (await listMaps()).find((x) => x.id === el.dataset.map); if (!m) return;
    const name = prompt('Nama peta', m.name)?.trim(); if (!name) return;
    m.name = name; await saveMap(m); mapsById.get(m.id) && (mapsById.get(m.id).name = name);
    await layersSheet(ctx);
  },
  async 'map-up'(ctx, el) { await moveMap(ctx, el.dataset.map, -1); },
  async 'map-down'(ctx, el) { await moveMap(ctx, el.dataset.map, 1); },
  async 'map-clear'(ctx, el) {
    const m = (await listMaps()).find((x) => x.id === el.dataset.map);
    if (!m || !confirm(`Hapus detail zoom dekat "${m.name}"? Peta tetap ada; detail digambar ulang saat dilihat lagi.`)) return;
    if (m.native) await nativePdf()?.remove({ id: m.id, fromZ: DETAIL_Z + 1 });
    await deleteTilesFrom(m.id, DETAIL_Z + 1);
    await layersSheet(ctx, `Detail zoom dekat dihapus dari ${m.name}.`);
  },
  async 'map-del'(ctx, el) {
    const m = (await listMaps()).find((x) => x.id === el.dataset.map); if (!m || !confirm(`Hapus peta "${m.name}" dari HP ini?`)) return;
    const map = live?.map; if (map?.getLayer(`pdf-${m.id}`)) { map.removeLayer(`pdf-${m.id}`); map.removeSource(`pdf-${m.id}`); }
    if (m.native) await nativePdf()?.remove({ id: m.id });
    await deleteMap(m.id);
    const st = layerState(); delete st.maps[m.id]; st.order = st.order.filter((id) => id !== m.id); saveLayers(st);
    await layersSheet(ctx);
  },
  'add-titik'(ctx) {
    const { e, n } = pointHere();
    ctx.go(`#/catat?e=${e.toFixed(1)}&n=${n.toFixed(1)}`);
  },
  pin(ctx) { petaActions['add-titik'](ctx); },
  'add-garis'(ctx) { ctx.go('#/garis'); },
  'add-track'(ctx) { ctx.go('#/track'); },
};

const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',')} MB`;

async function moveMap(ctx, id, step) {
  const maps = await listMaps(), st = layerState(), ids = ordered(maps, st).map((m) => m.id);
  const i = ids.indexOf(id), j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  st.order = ids; saveLayers(st);
  if (live?.map) applyOrder(live.map, maps, st);
  await layersSheet(ctx);
}

async function sizeOf(m) {
  if (!m.native) return m.size;
  try { const u = await nativePdf().usage({ id: m.id }); return u.pdf + u.tiles; } catch { return m.size; }
}

let importing = null; // AbortController of the import running now

let adminPdfs = []; // the admin's monthly maps this phone has not downloaded yet (filled by layersSheet)
async function runImport(ctx, file, row = null) {
  const bar = $('import-progress'), out = $('layer-msg'), s = $('sheet');
  importing = new AbortController();
  s.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const cancel = $('import-cancel'); cancel.hidden = false; cancel.disabled = false;
  bar.hidden = false; out.textContent = 'Memproses peta... layar jangan ditutup';
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not offered by this WebView: the user keeps the screen on */ }
  try {
    const mod = await import('../pdfimport.js');
    const opts = { signal: importing.signal, onProgress: (f) => { bar.firstElementChild.style.width = `${Math.round(f * 100)}%`; out.textContent = `Memproses peta: ${Math.round(f * 100)}%`; } };
    const serverId = row?.id;
    const m = file && !(row && nativePdf()) ? await mod.importPdf(file, { ...opts, serverId }) : await mod.importPdfNative({ ...opts, file, serverId });
    if (live?.map) { addPdfLayer(live.map, m, layerState()); applyOrder(live.map, await listMaps(), layerState()); live.following = false; $('btn-follow')?.classList.remove('on'); live.map.fitBounds(m.bounds, { padding: 30, duration: 0 }); }
    import('../pdfrender.js').then(({ prepareDetail }) => prepareDetail(m)); // field zoom keeps coming in the background
    await layersSheet(ctx, `${m.name} siap dipakai (${mb(await sizeOf(m))}).`);
  } catch (e) {
    await layersSheet(ctx, e.name === 'AbortError' || e.code === 'CANCEL' ? 'Impor dibatalkan.' : (e.message || 'Gagal memproses PDF'));
  } finally { importing = null; lock?.release().catch(() => {}); }
}

// EOM: built in a worker (big files take a while and need memory), then read under the crosshair
async function runEomImport(ctx, file) {
  const bar = $('import-progress'), out = $('layer-msg'), s = $('sheet');
  importing = new AbortController();
  s.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const cancel = $('import-cancel'); cancel.hidden = false; cancel.disabled = false;
  bar.hidden = false; out.textContent = `Memproses EOM (${mb(file.size)})... layar jangan ditutup`;
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not offered by this WebView */ }
  try {
    const { importEom } = await import('../eomimport.js');
    const m = await importEom(file, { signal: importing.signal, onProgress: (f) => { bar.firstElementChild.style.width = `${Math.round(f * 100)}%`; out.textContent = `Memproses EOM: ${Math.round(f * 100)}%`; } });
    if (live) { live.surfaces = await listSurfaces(); if (live.map) addReliefLayer(live.map, m, false); showDesignInfo(); }
    await layersSheet(ctx, `${m.name} siap dipakai (${mb(m.bytes)}).`);
  } catch (e) {
    await layersSheet(ctx, e.name === 'AbortError' ? 'Impor dibatalkan.' : (e.message || 'Gagal memproses EOM'));
  } finally { importing = null; lock?.release().catch(() => {}); }
}

let ltab = 'peta';
let lseq = 0;
async function layersSheet(ctx, msg = '', tab = 'peta') { // the Lapisan button and import messages always land on Peta
  ltab = tab;
  const box = $('sheet'); if (!box) return;
  const seq = ++lseq, still = () => seq === lseq && box.isConnected && !box.hidden && !box.classList.contains('closing') && !!box.querySelector('.ltabs');
  if (box.hidden || box.classList.contains('closing') || box.querySelector('.tab.on')?.dataset.tab !== tab) {
    sheet(`<div class="sheet-head"><b>Lapisan</b><button class="btn small" data-act="close">Tutup</button></div>
      <div class="tabs ltabs"><button class="tab on" data-tab="${tab}">${{ peta: 'Peta', garis: 'Garis', titik: 'Titik', inst: 'Instrumen' }[tab]}</button></div><p class="loading" role="status">Memuat lapisan...</p>`);
  }
  const head = `<div class="sheet-head"><b>Lapisan</b><button class="btn small" data-act="close">Tutup</button></div>
    <div class="tabs ltabs" role="tablist">${[['peta', 'Peta'], ['garis', 'Garis'], ['titik', 'Titik'], ...((await ctx.types()).some((t) => t.kind === 'instrumen') ? [['inst', 'Instrumen']] : [])].map(([k, l]) => `<button class="tab${k === tab ? ' on' : ''}" role="tab" aria-selected="${k === tab}" data-act="ltab" data-tab="${k}">${l}</button>`).join('')}</div>`;
  if (tab === 'inst') {
    const html = await (await import('./instrumen.js')).instrumentListHtml(ctx, layerState().instOff || {});
    if (!still()) return;
    sheet(head + html); filterList(); return;
  }
  if (tab !== 'peta') return still() ? featureTab(ctx, tab, head) : null;
  const st = layerState(), maps = ordered(await listMaps(), st);
  const [designs, surfaces] = await Promise.all([listDesigns(), listSurfaces()]);
  let bkey = cachedKey();
  if (!still()) return;
  sheet(`${head}
    <label class="lrow bm-row"><b>Basemap</b><select id="bm-sel" aria-label="Basemap"><option value="">Kosong</option><option value="sat" ${st.basemap === 'sat' && bkey ? 'selected' : ''} ${bkey ? '' : 'disabled'}>Satelit${bkey ? '' : ' (belum diatur admin)'}</option></select></label>
    <ul class="layers">
      ${maps.map((m, i) => { const s = st.maps[m.id] || { on: true, opacity: 1 }; return `<li>
        <label class="lrow"><input type="checkbox" data-map="${m.id}" ${s.on ? 'checked' : ''}><b>${esc(m.name)}</b><small>${m.serverId ? 'Dari admin, ' : ''}<span data-size="${m.id}">${mb(m.size)}</span></small></label>
        <div class="lctl"><input type="range" min="0" max="1" step="0.05" value="${s.opacity}" data-op="${m.id}" aria-label="Transparansi ${esc(m.name)}">
          <button class="btn small icon" data-act="map-up" data-map="${m.id}" ${i === 0 ? 'disabled' : ''} aria-label="Naikkan">▲</button><button class="btn small icon" data-act="map-down" data-map="${m.id}" ${i === maps.length - 1 ? 'disabled' : ''} aria-label="Turunkan">▼</button></div>
        <div class="lctl"><button class="btn small" data-act="map-zoom" data-map="${m.id}">Lihat</button><button class="btn small" data-act="map-rename" data-map="${m.id}">Ganti nama</button><button class="btn small" data-act="map-clear" data-map="${m.id}">Hapus detail</button><button class="btn small danger" data-act="map-del" data-map="${m.id}">Hapus</button></div></li>`; }).join('')}
      ${designs.map((d) => `<li><label class="lrow"><input type="checkbox" data-design="${d.id}" ${designOn(st, d, designs) ? 'checked' : ''}><b>${esc(d.name)}</b><small>${d.final ? 'Desain final' : 'Desain'}${d.server ? ' dari admin' : ''}, ${d.design.lines.length} garis</small></label>
        <div class="lctl"><button class="btn small" data-act="design-zoom" data-design="${d.id}">Lihat</button>${d.server ? '' : `<button class="btn small danger" data-act="design-del" data-design="${d.id}">Hapus</button>`}</div></li>`).join('')}
      ${surfaces.map((x) => `<li><label class="lrow"><input type="checkbox" data-surface="${x.id}" ${surfaceOn(st, x.id) ? 'checked' : ''}><b>${esc(x.name)}</b><small>EOM${x.server ? ' dari admin' : ''}, ${mb(x.bytes)}</small></label>
        <div class="lctl"><label class="lrow"><input type="checkbox" data-relief="${x.id}" ${reliefOn(st, x.id) ? 'checked' : ''}>Relief</label><button class="btn small" data-act="surface-zoom" data-surface="${x.id}">Lihat</button>${x.server ? '' : `<button class="btn small danger" data-act="surface-del" data-surface="${x.id}">Hapus</button>`}</div></li>`).join('')}
      <li id="adm-pdfs" class="loading">Mengecek peta dari admin...</li>
      <li><label class="lrow"><input type="checkbox" data-toggle="team" ${st.team ? 'checked' : ''}><b>Titik dan garis tim</b></label></li>
      <li><label class="lrow"><input type="checkbox" data-toggle="grid" ${st.grid ? 'checked' : ''}><b>Grid UTM</b></label></li>
      ${designs.length ? `<li><label class="lrow"><input type="checkbox" data-toggle="vertex" ${st.vertex ? 'checked' : ''}><b>Vertex desain</b></label></li>` : ''}
    </ul>
    <input type="file" id="pdf-file" accept="application/pdf,.pdf" hidden>
    <button class="btn primary" data-act="pdf-pick" style="width:100%;margin-top:12px">Impor PDF peta (GeoPDF)</button>
    <input type="file" id="dxf-file" hidden>
    <button class="btn" data-act="dxf-pick" style="width:100%;margin-top:8px">Impor desain (DXF)</button>
    <input type="file" id="eom-file" hidden>
    <button class="btn" data-act="eom-pick" style="width:100%;margin-top:8px">Impor EOM (XYZ)</button>
    <div id="import-progress" class="progress" hidden><span></span></div>
    <button class="btn" id="import-cancel" data-act="import-cancel" hidden style="width:100%;margin-top:8px">Batalkan impor</button>
    <p class="msg" id="layer-msg" role="status">${esc(msg)}</p>
    <p class="hint">Peta disimpan di HP ini saja, tidak dikirim ke server. Peta paling atas di daftar tampil paling atas.</p>
    <p class="hint">mosz map versi ${esc(VERSION)}. <a class="link" href="#/pembaruan">Cek pembaruan</a></p>`);
  const s = $('sheet'), map = live?.map;
  // the slow parts come after the panel is on screen: the server, and counting each PDF's tiles
  for (const m of maps) sizeOf(m).then((b) => { const x = s.querySelector(`[data-size="${m.id}"]`); if (x) x.textContent = mb(b); });
  Promise.race([ctx.api.surfaces().catch(() => []), new Promise((r) => setTimeout(() => r([]), 8000))]).then((rows) => {
    if (!still() || !$('adm-pdfs')) return;
    adminPdfs = rows.filter((r) => r.kind === 'pdf' && !maps.some((m) => m.serverId === r.id)); // offline: just none offered
    $('adm-pdfs').outerHTML = adminPdfs.map((r) => `<li class="lrow"><span><b>${esc(r.name)}</b><br><small>Peta dari admin${r.meta?.bytes ? `, ${mb(r.meta.bytes)}` : ''}, belum diunduh</small></span>
      <button class="btn small primary" data-act="pdf-get" data-id="${r.id}" style="margin-left:auto">Unduh</button></li>`).join('');
  });
  basemapKey(ctx.api).then((k) => {
    const o = still() && $('bm-sel')?.options[1]; if (!o) return;
    bkey = k; o.disabled = !k; o.textContent = k ? 'Satelit' : 'Satelit (belum diatur admin)';
    if (k && layerState().basemap === 'sat') $('bm-sel').value = 'sat';
  });
  $('bm-sel').addEventListener('change', (ev) => { const st2 = layerState(); st2.basemap = ev.target.value; saveLayers(st2); if (live) live.bmTold = false; if (map) setBasemap(map, st2.basemap ? bkey : ''); });
  s.querySelectorAll('[data-map][type=checkbox]').forEach((el) => el.addEventListener('change', () => {
    const st2 = layerState(); st2.maps[el.dataset.map] = { opacity: 1, ...st2.maps[el.dataset.map], on: el.checked }; saveLayers(st2);
    map?.setLayoutProperty(`pdf-${el.dataset.map}`, 'visibility', el.checked ? 'visible' : 'none');
  }));
  s.querySelectorAll('[data-op]').forEach((el) => el.addEventListener('input', () => {
    const st2 = layerState(); st2.maps[el.dataset.op] = { on: true, ...st2.maps[el.dataset.op], opacity: Number(el.value) }; saveLayers(st2);
    map?.setPaintProperty(`pdf-${el.dataset.op}`, 'raster-opacity', Number(el.value));
  }));
  s.querySelectorAll('[data-toggle]').forEach((el) => el.addEventListener('change', () => {
    const st2 = layerState(); st2[el.dataset.toggle] = el.checked; saveLayers(st2); if (map) { applyToggles(map, st2); showDesignPoints(map, !!st2.vertex); }
  }));
  $('pdf-file').addEventListener('change', (ev) => { const file = ev.target.files[0]; if (file) runImport(ctx, file); });
  $('dxf-file').addEventListener('change', (ev) => { const file = ev.target.files[0]; if (file) dxfSheet(ctx, file); });
  $('eom-file').addEventListener('change', (ev) => { const file = ev.target.files[0]; if (file) runEomImport(ctx, file); });
  s.querySelectorAll('[data-surface][type=checkbox]').forEach((el) => el.addEventListener('change', () => {
    const st2 = layerState(); st2.surfaces = { ...st2.surfaces, [el.dataset.surface]: { ...st2.surfaces?.[el.dataset.surface], on: el.checked } }; saveLayers(st2); showDesignInfo();
  }));
  s.querySelectorAll('[data-relief]').forEach((el) => el.addEventListener('change', () => {
    const st2 = layerState(); st2.surfaces = { ...st2.surfaces, [el.dataset.relief]: { ...st2.surfaces?.[el.dataset.relief], relief: el.checked } }; saveLayers(st2);
    if (map) showRelief(map, el.dataset.relief, el.checked);
  }));
  s.querySelectorAll('[data-design][type=checkbox]').forEach((el) => el.addEventListener('change', () => {
    const st2 = layerState(); st2.designs = { ...st2.designs, [el.dataset.design]: { on: el.checked } }; saveLayers(st2);
    if (map) showDesign(map, el.dataset.design, el.checked); showDesignInfo();
  }));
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
  sheet(`<div class="sheet-head"><b>Desain: arti tiap warna</b><button class="btn small" data-act="layers">Batal</button></div>
    <label class="field" style="margin-top:10px">Nama desain<input id="dxf-name" value="${esc(dxfPending.name)}"></label>
    <label class="field">Jenis desain<select id="dxf-kind"><option value="design">Bulanan</option><option value="final">Final / tahunan (batas akhir)</option></select></label>
    <ul class="layers">${colours.map((c) => `<li class="lrow"><span class="dot big" style="background:${swatch(isNaN(c) ? c : Number(c))}"></span><span>Warna ${esc(c)}<br><small>${parsed.colors[c]} garis/titik</small></span>
      <select data-colour="${esc(c)}" aria-label="Arti warna ${esc(c)}" style="margin-left:auto">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${roles[c] === k ? 'selected' : ''}>${r.label}</option>`).join('')}</select></li>`).join('')}</ul>
    <p class="msg" id="dxf-msg" role="status"></p>
    <button class="btn primary" data-act="dxf-save" style="width:100%;margin-top:12px">Simpan desain</button>
    <p class="hint">Desain disimpan di HP ini saja. Pilihan warna diingat untuk desain bulan berikutnya.</p>`);
}


// Lapisan > Garis / Titik: every line or point on the map (the team's too); hide one, fly to it, change ours
const canEdit = (ctx, f) => !!f && (f.local || (!READONLY.includes(ctx.me.role) && (f.created_by === ctx.me.member_id || !f.created_by || ['admin', 'supervisor'].includes(ctx.me.role))));
async function featureTab(ctx, tab, head) {
  const ro = READONLY.includes(ctx.me.role), types = await ctx.types(), pt = tab === 'titik', hidden = layerState().hidden || {};
  const label = (c) => types.find((t) => t.code === c)?.label || c;
  const denied = new Set(ctx.outbox.denied().map((f) => f.id)), pending = live?.pendingIds || new Set();
  const rows = (live?.rows || []).filter((f) => (f.geom?.type === 'Point') === pt).sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const mine = (f) => f.local || f.created_by === ctx.me.member_id || pending.has(f.id) || denied.has(f.id);
  const status = (f) => (f.local ? 'Di HP' : denied.has(f.id) ? 'Ditolak' : pending.has(f.id) ? 'Belum terkirim' : 'Terkirim');
  const tag = { Terkirim: 'ok', Ditolak: 'bad', 'Belum terkirim': 'warn', 'Di HP': '' };
  const swatch = (f) => { const s = styleOf(f); return pt ? `<span class="dot" style="background:${s.color}"></span>` : `<span class="lsw" style="border-top:${Math.max(2, s.w)}px ${s.dash === 'dash' ? 'dashed' : s.dash === 'dot' ? 'dotted' : 'solid'} ${s.color}"></span>`; };
  sheet(`${head}
    <div class="ftab-head"><input id="list-q" class="search" type="search" placeholder="Cari nama, jenis, atau pit" aria-label="Cari ${pt ? 'titik' : 'garis'}">${ro ? '' : '<button class="btn small" data-act="list-flush">Kirim sekarang</button>'}</div>
    <ul id="list" class="list plist">${rows.map((f) => { const st = mine(f) ? status(f) : ''; return `<li data-act="fly" data-id="${f.id}" data-text="${esc(`${f.name || ''} ${label(f.type_code)} ${f.pit || ''}`.toLowerCase())}">
      <input type="checkbox" data-act="feat-vis" data-id="${f.id}" ${hidden[f.id] ? '' : 'checked'} aria-label="Tampilkan ${esc(f.name || '')}">${swatch(f)}
      <div><b>${esc(f.name || 'Baru')}</b> ${esc(label(f.type_code))}${f.pit ? `, ${esc(f.pit)}` : ''}<br><small>${fmtTime(f.updated_at)}</small></div>
      ${st ? `<span class="tag ${tag[st]}">${st}</span>` : ''}${canEdit(ctx, f) ? `<button class="btn small" data-act="feat-edit" data-id="${f.id}">Ubah</button>` : ''}${!ro && mine(f) && st === 'Terkirim' ? `<button class="btn small danger" data-act="del-pt" data-id="${f.id}" aria-label="Hapus ${esc(f.name)}">Hapus</button>` : ''}${f.local ? `<button class="btn small danger" data-act="del-local" data-id="${f.id}" aria-label="Hapus ${esc(f.name)}">Hapus</button>` : ''}</li>`; }).join('') || `<li class="empty">Belum ada ${pt ? 'titik' : 'garis'}</li>`}</ul>`);
  filterList();
}
function filterList() {
  $('list-q')?.addEventListener('input', (ev) => {
    const q = ev.target.value.trim().toLowerCase();
    document.querySelectorAll('#sheet .plist li[data-id]').forEach((li) => { li.hidden = !!q && !li.dataset.text.includes(q); });
  });
}
function editSheet(ctx, f) {
  if (!f || !canEdit(ctx, f)) return;
  const pt = f.geom.type === 'Point', s = styleOf(f), own = f.attrs?.style?.color ? s.color : '';
  const opt = (o, cur) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${String(k) === String(cur) ? 'selected' : ''}>${l}</option>`).join('');
  sheet(`<div class="sheet-head"><b>Ubah ${esc(f.name || '')}</b><button class="btn small" data-act="ltab" data-tab="${pt ? 'titik' : 'garis'}">Batal</button></div>
    <label class="field" style="margin-top:10px">Nama<input id="fe-name" maxlength="60" value="${esc(f.name || '')}"></label>
    <fieldset class="swatches"><legend>Warna</legend>
      <label class="sw" title="Warna bawaan jenis"><input type="radio" name="fe-color" value="" ${own ? '' : 'checked'} aria-label="Warna bawaan jenis"><span style="background:${TYPE_COLORS[f.type_code] || '#6b7280'}">B</span></label>
      ${STYLE.colors.map((c) => `<label class="sw"><input type="radio" name="fe-color" value="${c}" ${c === own ? 'checked' : ''} aria-label="Warna ${c}"><span style="background:${c}"></span></label>`).join('')}</fieldset>
    ${pt ? `<label class="field">Simbol<select id="fe-sym">${opt(STYLE.symbols, s.sym)}</select></label>`
    : `<div class="row2"><label class="field">Tebal<select id="fe-w">${opt(STYLE.widths, s.w)}</select></label><label class="field">Garis<select id="fe-dash">${opt(STYLE.dashes, s.dash)}</select></label></div>`}
    <button class="btn primary" data-act="feat-save" data-id="${f.id}" style="width:100%;margin-top:12px">Simpan</button>
    <p class="hint">${f.local ? 'Track ini hanya di HP ini.' : 'Dikirim ke server: tim melihat nama, warna, dan simbol yang sama.'} B = warna bawaan jenis.</p>`);
}
