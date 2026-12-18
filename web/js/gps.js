// GPS for the live dot and for track recording. Inside the APK the native Gps plugin records in a
// foreground service (keeps going with the screen off); in a browser, watchPosition records while the page is open.
const toFix = (p) => ({ t: p.timestamp, lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude ?? null });
const GEO_OPTS = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };

export function watchPosition(onFix, onError = () => {}, geo = globalThis.navigator?.geolocation) {
  if (!geo) { onError({ code: 2 }); return () => {}; }
  const id = geo.watchPosition((p) => onFix(toFix(p)), onError, GEO_OPTS);
  return () => geo.clearWatch(id);
}

export function makeRecorder({ plugin, geolocation, storage, onError = () => {} }) {
  if (plugin) return {
    start: (id) => plugin.start({ id }),
    stop: () => plugin.stop(),
    read: (id, from) => plugin.read({ id, from }),
    status: () => plugin.status(),
    native: true,
  };
  let stopWatch = null;
  const key = (id) => `track_${id}`;
  const watch = (id) => {
    stopWatch = watchPosition((f) => {
      const arr = JSON.parse(storage.get(key(id)) || '[]'); arr.push(f); storage.set(key(id), JSON.stringify(arr));
    }, (e) => api.onError(e), geolocation);
  };
  const api = {
    onError,
    async start(id) { storage.set('track_active', id); if (!storage.get(key(id))) storage.set(key(id), '[]'); watch(id); },
    async stop() { stopWatch?.(); stopWatch = null; storage.remove('track_active'); },
    async read(id, from = 0) { const arr = JSON.parse(storage.get(key(id)) || '[]'); return { fixes: arr.slice(from), total: arr.length }; },
    async status() {
      const id = storage.get('track_active');
      if (id && !stopWatch) watch(id); // page was reloaded mid-track: carry on
      return { running: !!id, id: id || null };
    },
    native: false,
  };
  return api;
}

const ls = globalThis.localStorage;
export const recorder = globalThis.window ? makeRecorder({
  plugin: window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.Gps : null,
  geolocation: navigator.geolocation,
  storage: { get: (k) => ls.getItem(`gp_${k}`), set: (k, v) => ls.setItem(`gp_${k}`, v), remove: (k) => ls.removeItem(`gp_${k}`) },
}) : null;
