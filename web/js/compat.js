// Small fallbacks for older Android WebViews (the owner's Huawei is about Chrome 110).
if (globalThis.crypto && !crypto.randomUUID) { // Chrome 92+
  crypto.randomUUID = () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
}
if (!Object.hasOwn) { // Chrome 93+; MapLibre's tile fetch needs it, in the page and in its workers
  Object.hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  window.maplibregl?.importScriptInWorkers?.(new URL('./worker-compat.js', import.meta.url).href);
}
