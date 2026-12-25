// What left this phone and when the server took it: newest first, the last 300. Without the geometry, a track would fill the phone.
const KEY = 'sentlog', KEEP = 300;

export function createSentLog(storage, now = () => new Date().toISOString()) {
  const all = () => { try { return JSON.parse(storage.get(KEY)) || []; } catch { return []; } };
  const put = (entries) => { try { storage.set(KEY, JSON.stringify([...entries.reverse(), ...all()].slice(0, KEEP))); } catch { /* phone full: the data itself is on the server */ } };
  return {
    all,
    add: ({ kind, row }) => put([{ at: now(), kind, row }]), // an instrument, a reading, rainfall, or a file the admin uploaded
    feature(rows) { // points, lines and tracks as the server answered them
      const at = now();
      put(rows.map((r) => ({ at, kind: 'feature', act: r.deleted ? 'Dihapus' : Math.abs(Date.parse(r.synced_at) - Date.parse(r.created_at)) < 50 ? 'Baru' : 'Diubah',
        row: { id: r.id, type_code: r.type_code, name: r.name, pit: r.pit, ...(r.attrs?.style ? { attrs: { style: r.attrs.style } } : {}) } })));
    },
  };
}
