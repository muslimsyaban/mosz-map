// Photos on their way to the server (urgent cases, or sent by hand): one at a time, each after the point it belongs to. The picture itself stays in photos.js.
// What the server refuses stays here with the reason.
const KEY = 'photoq';

export function createPhotoQueue(storage, { ready, send }) { // ready(entry): its point is on the server. send(entry): throws with a code
  const load = () => { try { return JSON.parse(storage.get(KEY) || '[]'); } catch { return []; } }, save = (q) => storage.set(KEY, JSON.stringify(q));
  const remove = (id) => save(load().filter((e) => e.id !== id)), pending = () => load().filter((e) => !e.refused);
  return {
    all: load, pending, remove,
    refused: () => load().filter((e) => e.refused),
    forget: (fid) => save(load().filter((e) => e.fid !== fid)), // its point was thrown away on this phone
    add(fid, ids) { const q = load().filter((e) => !ids.includes(e.id)); save([...q, ...ids.map((id) => ({ id, fid, t: Date.now() }))]); },
    retry: (id) => save(load().map(({ refused, ...e }) => (e.id === id || !refused ? e : { ...e, refused }))),
    async flush() {
      const out = { sent: 0, refused: 0 }, tried = new Set();
      for (let e; (e = pending().find((x) => !tried.has(x.id) && ready(x)));) { // looked up each time: one may be taken back, or added, while another is on its way
        const { id } = e; tried.add(id);
        try { await send(e); out.sent++; remove(id); } catch (err) {
          if (['offline', 'revoked', 'oldserver'].includes(err.code)) return { ...out, error: err.code, message: err.message };
          out.refused++; save(load().map((x) => (x.id === id ? { ...x, refused: err.message } : x)));
        }
      }
      return out;
    },
  };
}
