// New instruments, their readings and rainfall typed on the phone wait here until there is signal.
// One entry per instrument, per instrument per day, per pit per day: typing again replaces it, as the server does.
// What the server refuses stays here with the reason (`refused`), and readings of a refused new instrument are held back:
// its ID may belong to someone else's instrument.
const KEY = 'readq';

export function createReadingQueue(storage, api, keep = () => {}) { // keep(entry): into this phone's copy before it leaves the queue
  const load = () => { try { return JSON.parse(storage.get(KEY) || '[]'); } catch { return []; } };
  const save = (q) => storage.set(KEY, JSON.stringify(q));
  const put = (kind, key, row) => {
    const e = { kind, key, row: { ...row, updated_at: new Date().toISOString() } };
    save([...load().filter((x) => x.key !== key), e]);
    return e.row;
  };
  const isNew = (e) => e.kind === 'instrument' && !e.row.fix;
  const heldIds = (q) => new Set(q.filter((e) => isNew(e) && e.refused).map((e) => e.row.id));
  const waiting = (q) => { const h = heldIds(q); return q.filter((e) => !e.refused && !h.has(e.row.instrument_id)); };
  const send = (e) => (e.kind === 'instrument' ? (e.row.fix ? api.fixInstrument(e.row) : api.addInstrument(e.row))
    : e.kind === 'rain' ? api.saveRainfall([e.row]) : e.row.deleted ? api.deleteReading(e.row.instrument_id, e.row.date) : api.saveReadings([e.row]));
  return {
    // { fix: true } corrects one that exists; correcting one that is not sent yet just changes what will be sent
    instrument(row) { const old = load().find((x) => x.key === `i|${row.id}`); return put('instrument', `i|${row.id}`, old && row.fix ? { ...old.row, ...row, fix: old.row.fix } : row); },
    reading: (row) => put('reading', `r|${row.instrument_id}|${row.date}`, row),
    rain: (row) => put('rain', `h|${row.pit}|${row.date}`, row),
    all: load,
    pending: () => waiting(load()),
    refused: () => load().filter((e) => e.refused),
    held: (id) => { const q = load(); return heldIds(q).has(id) ? q.filter((e) => e.row.instrument_id === id) : []; },
    retry: (key) => save(load().map(({ refused, ...e }) => (e.key === key || !refused ? e : { ...e, refused }))),
    remove(key) { const e = load().find((x) => x.key === key); if (e) save(load().filter((x) => x.key !== key && !(isNew(e) && x.row.instrument_id === e.row.id))); },
    rename: (from, to) => save(load().map(({ refused, ...e }) => (e.key === `i|${from}` ? { ...e, key: `i|${to}`, row: { ...e.row, id: to } }
      : e.row.instrument_id === from ? { ...e, key: `r|${to}|${e.row.date}`, row: { ...e.row, instrument_id: to } } : refused ? { ...e, refused } : e))),
    // one call per entry, instruments first; offline stops and keeps everything left
    async flush() {
      const out = { sent: 0, denied: [] };
      for (const { key } of [...waiting(load())].sort((a, b) => (b.kind === 'instrument') - (a.kind === 'instrument'))) {
        const e = waiting(load()).find((x) => x.key === key); if (!e) continue; // held or dropped meanwhile
        let refused = null;
        try { await send(e); out.sent++; keep(e); } catch (err) {
          if (err.code === 'offline' || err.code === 'revoked') return { ...out, error: err.code };
          refused = err.message; out.denied.push({ ...e, reason: refused });
        }
        const same = (x) => x.key === e.key && x.row.updated_at === e.row.updated_at; // a newer copy typed meanwhile stays
        save(refused ? load().map((x) => (same(x) ? { ...x, refused } : x)) : load().filter((x) => !same(x)));
      }
      return out;
    },
  };
}
