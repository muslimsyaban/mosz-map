// mosz map in a browser, ready for a place without a signal (an iPhone has no APK): web/sw.js keeps the app's own files.
// Only for someone who asked for it on the Pembaruan page; everybody else gets the newest version from the server, as before.
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
export const isWeb = () => !NATIVE;
export const isIphone = () => !NATIVE && 'standalone' in navigator && navigator.maxTouchPoints > 1; // iPhone and iPad; Safari on a Mac has it without a touch screen
export const onHomeScreen = () => navigator.standalone === true;
const canKeep = () => !NATIVE && 'serviceWorker' in navigator;

// one question to the worker; say(done, total) in bytes while it downloads. No word for a while: the signal is gone
function askWorker(w, what, say = () => {}, ms = 60000) {
  return new Promise((ok, no) => {
    const { port1, port2 } = new MessageChannel(); let t; const wait = () => { clearTimeout(t); t = setTimeout(() => no(Object.assign(new Error('offline'), { code: 'offline' })), ms); };
    port1.onmessage = ({ data }) => { wait(); if (data.total != null) return say(data.done, data.total); clearTimeout(t); if (data.ok) ok(data); else no(Object.assign(new Error(data.full ? 'Penyimpanan penuh. Hapus foto atau video yang tidak dipakai, lalu coba lagi.' : data.error), { code: data.full ? 'full' : 'offline' })); };
    wait(); w.postMessage(what, [port2]);
  });
}
const worker = async () => canKeep() && (await navigator.serviceWorker.getRegistration('./'))?.active;
// { kept: opens without a signal, fresh: a newer version is here and is used from the next page load }
export async function appState() { const w = await worker(); return w ? askWorker(w, 'state', undefined, 4000).catch(() => ({})) : {}; }
export async function keepApp(say) {
  if (!canKeep()) throw new Error('Browser ini tidak bisa menyimpan mosz map. Pakai Safari di iPhone, atau Chrome.');
  await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
  return askWorker(await worker(), 'update', say);
}
// for those who keep the app: asked when it opens and when it is looked at again (it can stay open for days). True: a newer version is here, used from the next page load
let asked = 0;
export async function freshen() { if (Date.now() - asked < 600000) return false; asked = Date.now(); const w = await worker(); return !!w && askWorker(w, 'update').then((r) => r.fresh, () => false); }
