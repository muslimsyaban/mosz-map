// Instrument readings and rainfall typed on the phone wait here (localStorage) until there is signal.
// One entry per instrument per day (per pit per day for rain): typing again replaces it, as the server does.
const KEY = 'gp_readq';

export function createReadingQueue(storage, api) {
  const load = () => { try { return JSON.parse(storage.get(KEY) || '[]'); } catch { return []; } };
  const save = (q) => storage.set(KEY, JSON.stringify(q));
  const put = (kind, key, row) => {
    const e = { kind, key, row: { ...row, updated_at: new Date().toISOString() } };
    save([...load().filter((x) => x.key !== key), e]);
    return e.row;
  };
  return {
    reading: (row) => put('reading', `r|${row.instrument_id}|${row.date}`, row),
    rain: (row) => put('rain', `h|${row.pit}|${row.date}`, row),
    pending: load,
    // one call per entry: a refused one is set aside, the rest still go; offline stops and keeps everything left
    async flush() {
      const out = { sent: 0, denied: [] };
      for (const e of load()) {
        try { await (e.kind === 'rain' ? api.saveRainfall([e.row]) : api.saveReadings([e.row])); out.sent++; }
        catch (err) {
          if (err.code === 'offline' || err.code === 'revoked') return { ...out, error: err.code };
          out.denied.push({ ...e, reason: err.message });
        }
        save(load().filter((x) => !(x.key === e.key && x.row.updated_at === e.row.updated_at))); // a newer copy typed meanwhile stays
      }
      return out;
    },
  };
}
