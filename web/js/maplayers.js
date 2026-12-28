// Turn UTM rows into MapLibre GeoJSON (lon/lat). Pure, tested in node.
import { fromUtm50, localPts } from './utm.js';

// Colours chosen to stay apart on a white grid and on a busy PDF map (2b); hazards warm, water blue.
export const TYPE_COLORS = {
  pengamatan: '#db2777', failure: '#dc2626', tension_crack: '#ea580c', rembesan: '#0891b2', culvert: '#7c3aed',
  foto: '#475569', lain: '#6b7280', rockmass: '#a16207', material: '#15803d',
  line_crack: '#dc2626', track: '#0f766e', batas: '#9333ea', garis_lain: '#6b7280',
};
const FALLBACK = '#6b7280';
// Per-feature look (attrs.style), set by the user in "Ubah"; anything else from the server falls back to the type's look.
export const STYLE = {
  colors: ['#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0f766e', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#111827', '#6b7280', '#ffffff'],
  widths: { 2: 'Tipis', 3.5: 'Sedang', 6: 'Tebal' }, dashes: { solid: 'Penuh', dash: 'Putus-putus', dot: 'Titik-titik' },
  symbols: { circle: 'Lingkaran', square: 'Kotak', triangle: 'Segitiga', diamond: 'Wajik', star: 'Bintang' },
};
export function styleOf(f) {
  const st = f.attrs?.style || {}, c = String(st.color || '').toLowerCase();
  return { color: /^#[0-9a-f]{6}$/.test(c) ? c : TYPE_COLORS[f.type_code] || FALLBACK, w: STYLE.widths[st.width] ? Number(st.width) : 3.5,
    dash: STYLE.dashes[st.dash] ? st.dash : 'solid', sym: STYLE.symbols[st.symbol] ? st.symbol : 'circle' };
}
const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const okXY = (c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]);

export function featuresGeojson(rows, types, pendingIds = new Set()) {
  const byCode = new Map(types.map((t) => [t.code, t]));
  const features = [];
  for (const f of rows) {
    const g = f.geom;
    let geometry = null;
    if (g?.type === 'Point' && okXY(g.coordinates)) geometry = { type: 'Point', coordinates: ll(g.coordinates) };
    else if (g?.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2 && g.coordinates.every(okXY)) geometry = { type: 'LineString', coordinates: (f.type_code === 'batas' && g.coordinates.length > 2 ? [...g.coordinates, g.coordinates[0]] : g.coordinates).map(ll) }; // an area outline is drawn closed
    if (!geometry) continue;
    const t = byCode.get(f.type_code);
    features.push({ type: 'Feature', id: features.length, geometry, properties: {
      id: f.id, name: f.name || '', type_code: f.type_code, label: t?.label || f.type_code,
      kind: t?.kind || (g.type === 'Point' ? 'titik' : 'garis'), ...styleOf(f),
      pending: pendingIds.has(f.id), prio: !!f.attrs?.prioritas, pit: f.pit || '', note: f.note || '', updated_at: f.updated_at || '',
      lbl: f.name ? `lbl:${f.name}` : '', // name drawn on the map as an image made on demand (no font files needed offline)
    } });
  }
  return { type: 'FeatureCollection', features };
}

// UTM grid lines (in lon/lat) for the given UTM bbox; labels are whole metres
export function utmGrid([e0, n0, e1, n1], step, toLL = ll) {
  const features = [];
  const first = (v) => Math.ceil(v / step) * step;
  for (let e = first(e0); e <= e1; e += step) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [toLL([e, n0]), toLL([e, n1])] }, properties: { axis: 'e', label: String(e) } });
  for (let n = first(n0); n <= n1; n += step) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [toLL([e0, n]), toLL([e1, n])] }, properties: { axis: 'n', label: String(n) } });
  return { type: 'FeatureCollection', features };
}

// [[west, south], [east, north]] of all features, or null when there are none
export function featuresBounds(fc) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const f of fc.features) {
    for (const [x, y] of f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.coordinates) {
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    }
  }
  return Number.isFinite(w) ? [[w, s], [e, n]] : null;
}

const COMPASS = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL']; // Utara, Timur Laut, ... Barat Laut
// straight-line distance (m) and grid bearing (°) from one UTM point to another
export function navInfo(from, to) {
  const [a, b] = localPts([[from.e, from.n], [to.e, to.n]]), de = b[0] - a[0], dn = b[1] - a[1];
  const bearing = Math.round(((Math.atan2(de, dn) * 180) / Math.PI + 360) % 360) % 360;
  return { dist: Math.round(Math.hypot(de, dn)), bearing, compass: COMPASS[Math.round(bearing / 45) % 8] };
}

// shoelace area (m²) of a closed outline in UTM metres
export function polygonArea(stored) {
  if (stored.length < 3) return 0;
  const pts = localPts(stored);
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
