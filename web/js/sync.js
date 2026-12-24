// Outbox: every point, line and track lands here first, then goes to the server when it can.
const KEY = 'outbox';
const BATCH = 60000; // characters per request: on weak signal a small part that arrives beats a big one that never does

export function createOutbox(storage, api, keep = () => {}) { // keep(rows): the server's version goes into this phone's copy before the row leaves here
  const read = (k) => { try { return JSON.parse(storage.get(k) || '[]'); } catch { return []; } };
  const load = () => read(KEY), denied = () => read('denied');
  const save = (rows) => storage.set(KEY, JSON.stringify(rows)), saveDenied = (rows) => storage.set('denied', JSON.stringify(rows));
  const drop = (id) => { if (denied().some((x) => x.id === id)) saveDenied(denied().filter((x) => x.id !== id)); };
  return {
    add(row) {
      const r = { ...row, id: row.id || crypto.randomUUID(), updated_at: new Date().toISOString() };
      save([...load().filter((x) => x.id !== r.id), r]); drop(r.id);
      return r;
    },
    pending: load,
    denied,
    retry(id) { const r = denied().find((x) => x.id === id); if (r) { save([...load().filter((x) => x.id !== id), r]); drop(id); } },
    remove(id) { save(load().filter((x) => x.id !== id)); drop(id); }, // only for a row the server does not have
    async flush() {
      const out = { applied: 0, stale: [], denied: [], rows: [] }, seen = new Set();
      for (;;) {
        const left = load().filter((r) => !seen.has(`${r.id} ${r.updated_at}`)), rows = [];
        for (let size = 0; left.length && (!rows.length || size + JSON.stringify(left[0]).length <= BATCH);) { size += JSON.stringify(left[0]).length; rows.push(left.shift()); }
        if (!rows.length) return out;
        let res;
        try { res = await api.upsertFeatures(rows); } catch (e) { return { ...out, error: e.code === 'revoked' ? 'revoked' : 'offline' }; }
        rows.forEach((r) => seen.add(`${r.id} ${r.updated_at}`));
        const done = new Set(), bad = [];
        for (const r of res) {
          done.add(r.id);
          if (r.status === 'applied') { out.applied++; out.rows.push(r.row); }
          else if (r.status === 'stale') out.stale.push(r.row);
          else bad.push(rows.find((x) => x.id === r.id));
        }
        keep(res.map((r) => r.row));
        if (bad.length) { out.denied.push(...bad); saveDenied([...denied().filter((x) => !done.has(x.id)), ...bad]); }
        save(load().filter((x) => !done.has(x.id) || x.updated_at !== rows.find((y) => y.id === x.id)?.updated_at)); // changed while the upload was running: stays queued
      }
    },
  };
}
