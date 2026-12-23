// Designs on the map: one GeoJSON layer each, and the readout under the crosshair (nearest crest/toe, design Z).
import { designGeojson, makeDesignIndex } from './design.js';

const indexes = new Map(); // design id -> index, built once per session

// the design's own points clutter the map: off unless switched on in Lapisan
let pointsOn = false;
export function showDesignPoints(map, on) {
  pointsOn = on;
  for (const l of map?.getStyle().layers || []) if (/^dsg-.*-pt$/.test(l.id)) map.setLayoutProperty(l.id, 'visibility', on && map.getLayoutProperty(l.id.slice(0, -3), 'visibility') !== 'none' ? 'visible' : 'none');
}

export function addDesignLayer(map, rec, on = true) {
  const id = `dsg-${rec.id}`;
  if (map.getSource(id)) return;
  map.addSource(id, { type: 'geojson', data: designGeojson(rec.design) });
  if (rec.final) { // final or yearly limit: one colour, dashed, apart from the monthly crest and toe
    map.addLayer({ id, type: 'line', source: id, filter: ['==', ['geometry-type'], 'LineString'], layout: { visibility: on ? 'visible' : 'none', 'line-join': 'round' },
      paint: { 'line-color': '#c026d3', 'line-width': ['match', ['get', 'role'], ['crest', 'toe'], 2.5, 1.3], 'line-dasharray': [3, 1.5] } }, 'acc');
    return;
  }
  const vis = { visibility: on ? 'visible' : 'none' };
  // above the PDF maps and the grid, under the team's points and lines
  map.addLayer({ id, type: 'line', source: id, filter: ['==', ['geometry-type'], 'LineString'], layout: { ...vis, 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['match', ['get', 'role'], ['crest', 'toe'], 2, 1.3] } }, 'acc');
  map.addLayer({ id: `${id}-pt`, type: 'circle', source: id, minzoom: 15, filter: ['==', ['geometry-type'], 'Point'], layout: { visibility: on && pointsOn ? 'visible' : 'none' },
    paint: { 'circle-radius': 2, 'circle-color': ['get', 'color'] } }, 'acc');
}
export function showDesign(map, id, on) {
  for (const [l, v] of [[`dsg-${id}`, on], [`dsg-${id}-pt`, on && pointsOn]]) if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', v ? 'visible' : 'none');
}
export function removeDesignLayer(map, id) {
  for (const l of [`dsg-${id}-pt`, `dsg-${id}`]) if (map?.getLayer(l)) map.removeLayer(l);
  if (map?.getSource(`dsg-${id}`)) map.removeSource(`dsg-${id}`);
  indexes.delete(id);
}

const index = (rec) => { if (!indexes.has(rec.id)) indexes.set(rec.id, makeDesignIndex(rec.design)); return indexes.get(rec.id); };
const m = (v) => `${Math.round(v)} m`;
const z1 = (v) => v.toFixed(1).replace('.', ',');
// for the coordinate bar, from the designs switched on: { near: 'Crest .. · Toe ..' or '', z: design Z or null }
export function designReadout(recs, e, n, far = 500) {
  let crest = null, toe = null, z = null;
  for (const rec of recs) {
    const ix = index(rec), c = ix.nearest(e, n, 'crest'), t = ix.nearest(e, n, 'toe');
    if (c && (!crest || c.dist < crest.dist)) crest = c;
    if (t && (!toe || t.dist < toe.dist)) toe = t;
    z ??= ix.zAt(e, n);
  }
  const parts = [];
  if (crest && crest.dist <= far) parts.push(`Crest ${m(crest.dist)} ${crest.compass}`);
  if (toe && toe.dist <= far) parts.push(`Toe ${m(toe.dist)} ${toe.compass}`);
  return { near: parts.join(' · '), z };
}
// 'Z desain 115,0 · EOM 117,0 · EOM−desain +2,0' with whatever is known here; '' when nothing
export function zLine(designZ, eomZ) {
  const parts = [];
  if (designZ != null) parts.push(`Z desain ${z1(designZ)}`);
  if (eomZ != null) parts.push(`EOM ${z1(eomZ)}`);
  if (designZ != null && eomZ != null) { const d = (Math.round(eomZ * 10) - Math.round(designZ * 10)) / 10; parts.push(`EOM−desain ${d >= 0.05 ? '+' : d <= -0.05 ? '−' : ''}${z1(Math.abs(d))}`); }
  return parts.join(' · ');
}

// design Z of the first design (of those given) that has a surface here, or null
export function designZAt(recs, e, n) {
  for (const rec of recs) { const z = index(rec).zAt(e, n); if (z != null) return z; }
  return null;
}
