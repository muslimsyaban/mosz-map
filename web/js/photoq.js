// Photos on their way to the server (urgent cases, or sent by hand): one at a time, each after the point it belongs to. The picture itself stays in photos.js.
// What the server refuses stays here with the reason.
const KEY = 'photoq';

export function createPhotoQueue(storage, { ready, send }) { // ready(entry): its point is on the server. send(entry): throws with a code
  const load = () => { try { return JSON.parse(storage.get(KEY) || '[]'); } catch { return []; } }, save = (q) => storage.set(KEY, JSON.stringify(q));
  const remove = (id) => save(load().filter((e) => e.id !== id)), pending = () => load().filter((e) => !e.refused);
  return {
    all: load, pending, remove,
    refused: () => load().filter((e) => e.refused),
    add(fid, ids) { const q = load().filter((e) => !ids.includes(e.id)); save([...q, ...ids.map((id) => ({ id, fid, t: Date.now() }))]); },
    retry: (id) => save(load().map(({ refused, ...e }) => (e.id === id || !refused ? e : { ...e, refused }))),
    async flush() {
      const out = { sent: 0, refused: 0 };
      for (const { id } of pending()) {
        const e = pending().find((x) => x.id === id); if (!e || !ready(e)) continue; // taken back meanwhile, or its point is still on this phone only
        try { await send(e); out.sent++; remove(id); } catch (err) {
          if (['offline', 'revoked', 'oldserver'].includes(err.code)) return { ...out, error: err.code, message: err.message };
          out.refused++; save(load().map((x) => (x.id === id ? { ...x, refused: err.message } : x)));
        }
      }
      return out;
    },
  };
}
