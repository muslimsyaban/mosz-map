// Local copy of the team's features: after the first download only changes are fetched (Supabase free egress is 5 GB/month).
const KEY = 'feat_cache';
const DAY = 86_400_000;
const OVERLAP = 120_000; // rows committed slowly can carry a slightly older synced_at; re-asking 2 min back is cheap and idempotent

export function createFeatureCache({ api, storage, now = Date.now }) {
  const load = () => { try { return JSON.parse(storage.get(KEY)); } catch { return null; } };
  // shortcut: localStorage holds about 5 MB (roughly 8 000 features); move the copy to IndexedDB if the team gets there
  const save = (v) => { try { storage.set(KEY, JSON.stringify(v)); } catch { /* storage full: work without a copy */ } };
  let puts = []; // what the server accepted from this phone lately: a list asked for before that does not have it yet
  const lay = (rows, mine) => { const byId = new Map(rows.map((r) => [r.id, r])); for (const { row } of mine) if (row.deleted) byId.delete(row.id); else byId.set(row.id, row); return [...byId.values()]; };
  const maxSynced = (rows, prev) => rows.reduce((m, r) => (r.synced_at && r.synced_at > m ? r.synced_at : m), prev || '');
  return {
    saved: () => load()?.rows || [], // what this phone has, without asking the server
    // accepted just now: in the copy at once, because on weak signal the next download may not come
    put(rows) {
      const mine = rows.filter(Boolean).map((row) => ({ at: now(), row })), c = load() || {};
      puts = [...puts.filter((p) => now() - p.at < 600_000), ...mine];
      save({ ...c, rows: lay(c.rows || [], mine) });
    },
    at: () => load()?.at || 0, // when the server last answered with the team's list
    async all(strict) { // strict: fail without signal instead of showing the last copy
      const c = load(), asked = now();
      try {
        if (!c?.since || now() - c.fullAt >= DAY) {
          const got = await api.features(), rows = lay(got, puts.filter((p) => p.at >= asked));
          save({ since: maxSynced(got), fullAt: now(), at: now(), rows });
          return rows;
        }
        const since = new Date(Date.parse(c.since) - OVERLAP).toISOString();
        const [changed, gone] = await Promise.all([api.features({ since }), api.deletedSince(since)]);
        const byId = new Map(c.rows.map((r) => [r.id, r]));
        for (const r of changed) byId.set(r.id, r);
        for (const id of gone) byId.delete(id);
        const rows = lay([...byId.values()], puts.filter((p) => p.at >= asked));
        save({ since: maxSynced(changed, c.since), fullAt: c.fullAt, at: now(), rows });
        return rows;
      } catch (e) {
        if (c?.rows && !strict) return c.rows; // offline: show the last copy
        throw e;
      }
    },
    clear() { storage.remove(KEY); },
  };
}
