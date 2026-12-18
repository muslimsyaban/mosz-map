// Outbox: every write lands here first, then goes to the server when it can.
const KEY = 'outbox';

export function createOutbox(storage, api) {
  const load = () => { try { return JSON.parse(storage.get(KEY) || '[]'); } catch { return []; } };
  const save = (rows) => storage.set(KEY, JSON.stringify(rows));
  return {
    add(row) {
      const r = { ...row, id: row.id || crypto.randomUUID(), updated_at: new Date().toISOString() };
      save([...load().filter((x) => x.id !== r.id), r]);
      return r;
    },
    pending: load,
    denied: () => { try { return JSON.parse(storage.get('denied') || '[]'); } catch { return []; } },
    async flush() {
      const rows = load();
      const out = { applied: 0, stale: [], denied: [], rows: [] };
      if (!rows.length) return out;
      let res;
      try { res = await api.upsertFeatures(rows); } catch (e) { return { ...out, error: e.code === 'revoked' ? 'revoked' : 'offline' }; }
      const done = new Set();
      for (const r of res) {
        done.add(r.id);
        if (r.status === 'applied') { out.applied++; out.rows.push(r.row); }
        else if (r.status === 'stale') out.stale.push(r.row);
        else out.denied.push(rows.find((x) => x.id === r.id));
      }
      // rows added while the upload was running stay queued
      if (out.denied.length) storage.set('denied', JSON.stringify([...JSON.parse(storage.get('denied') || '[]'), ...out.denied]));
      save(load().filter((x) => !done.has(x.id) || x.updated_at !== rows.find((y) => y.id === x.id)?.updated_at));
      return out;
    },
  };
}
