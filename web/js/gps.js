// GPS for the live dot and for track recording. Inside the APK the native Gps plugin records in a
// foreground service (keeps going with the screen off); in a browser, watchPosition records while the page is open.
const toFix = (p) => ({ t: p.timestamp, lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude ?? null });
const GEO_OPTS = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };

const nativeGps = () => (globalThis.window?.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.Gps : null);

// Error codes follow the browser: 1 refused, 2 unavailable, 3 timeout (keep waiting)
export function watchPosition(onFix, onError = () => {}, geo = globalThis.navigator?.geolocation, plugin = nativeGps()) {
  if (plugin) { // APK: Android GPS + network directly; the WebView's own geolocation can hang on phones without Google services
    let handle = null, stopped = false, again = null;
    const begin = async () => {
      try { await plugin.watch(); } catch (e) {
        onError({ code: e?.code === 'DENIED' ? 1 : 2, message: e?.message });
        if (e?.code !== 'DENIED' && !stopped) again = setTimeout(begin, 4000); // Lokasi was off on the phone: goes on by itself once it is on
      }
    };
    // `age` says how old the fix is whatever the phone's clock says; Android's first one can be from hours ago
    Promise.resolve(plugin.addListener('fix', (f) => onFix(f.age == null ? f : { ...f, t: Date.now() - f.age }))).then((h) => { handle = h; if (stopped) h.remove(); else begin(); }); // the bridge in the APK returns no promise
    return () => { stopped = true; clearTimeout(again); plugin.unwatch().catch(() => {}).finally(() => handle?.remove()); };
  }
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
    discard: async () => {}, // shortcut: native track files stay in app storage (about 100 kB per hour); add a cleanup if phones fill up
    native: true,
  };
  let stopWatch = null;
  let mem = null; // { id, arr }: fixes of the running track, written to storage every 10th fix
  const key = (id) => `track_${id}`;
  const load = (id) => (mem?.id === id ? mem.arr : JSON.parse(storage.get(key(id)) || '[]'));
  const flush = () => { if (mem) storage.set(key(mem.id), JSON.stringify(mem.arr)); };
  const watch = (id) => {
    mem = { id, arr: load(id) };
    // shortcut: up to 9 fixes are lost if the browser tab is killed (a normal close or reload flushes); the APK records natively instead
    globalThis.addEventListener?.('pagehide', flush);
    stopWatch = watchPosition((f) => { mem.arr.push(f); if (mem.arr.length % 10 === 0) flush(); }, (e) => api.onError(e), geolocation);
  };
  const api = {
    onError,
    async start(id) { storage.set('track_active', id); if (!storage.get(key(id))) storage.set(key(id), '[]'); watch(id); },
    async stop() { stopWatch?.(); stopWatch = null; flush(); mem = null; storage.remove('track_active'); },
    async read(id, from = 0) { const arr = load(id); return { fixes: arr.slice(from), total: arr.length }; },
    async discard(id) { storage.remove(key(id)); },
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
