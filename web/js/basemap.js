// Satellite basemap (Esri World Imagery). The key comes from the server for signed-in members only: never in this public repo.
const KEY = 'gp_basemap_key';
export const cachedKey = () => localStorage.getItem(KEY) || '';
export async function basemapKey(api) { // last known key when offline
  try { const k = (await api.basemapKey()) || ''; if (k) localStorage.setItem(KEY, k); else localStorage.removeItem(KEY); return k; } catch { return cachedKey(); }
}
export const tileUrl = (key) => `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(key)}`;

// Passing proves little: in Dec 2026 this service also served tiles for a made-up key. Failing does mean something is wrong.
export async function testKey(key) { // one tile: Esri answers a refused key with an error, sometimes as JSON with status 200
  const r = await fetch(tileUrl(key).replace('{z}/{y}/{x}', '0/0/0'));
  return r.ok && (r.headers.get('content-type') || '').startsWith('image/');
}

let credit = null;
export function setBasemap(map, key) {
  if (map.getLayer('basemap')) { map.removeLayer('basemap'); map.removeSource('basemap'); }
  if (credit) { try { map.removeControl(credit); } catch { /* belonged to a closed map */ } credit = null; }
  map.getContainer().parentElement.toggleAttribute('data-sat', !!key); // the scale bar makes room for the credit
  if (!key) return;
  map.addSource('basemap', { type: 'raster', tiles: [tileUrl(key)], tileSize: 256, maxzoom: 18 }); // closer zooms enlarge z18
  map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 100 } }, map.getStyle().layers[1]?.id); // right above the background
  credit = new window.maplibregl.AttributionControl({ compact: false, customAttribution: 'Powered by Esri | Esri, Maxar, Earthstar Geographics, and the GIS User Community' });
  map.addControl(credit, 'bottom-left');
}
