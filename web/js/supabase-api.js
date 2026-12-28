// Api over supabase-js (vendored UMD, global `supabase`). Same method names as memory-api.js.
import { surfacePath } from './surfacefile.js';
const err = (code, msg = code) => Object.assign(new Error(msg), { code });
const LOST = /^TypeError|load failed|fetch|network|time[d ]*out|abort|cancel|connect/i; // a request that did not get through, in the words of Chrome and of Safari
const OLD = 'Server belum diperbarui. Admin perlu menjalankan file SQL terbaru.';
const fmt = (n) => (n.length === 11 ? `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7, 11)}` : n);

// Weak signal: no answer after 15 s (plus the time to send a long track, 4 kB/s) counts as no signal; a stalled answer ends after 2 minutes.
// Files keep their own pace.
let upload = null; // the photo that went last
const patient = (u, o = {}) => {
  const url = String(u.url || u), photo = url.includes('/object/photos/'); if (url.includes('/storage/') && !photo) return fetch(u, o);
  const c = new AbortController(), stop = () => c.abort(); if (photo && o.method === 'POST') upload = { stop, t: Date.now() };
  const most = photo ? 180000 : 120000, first = setTimeout(stop, photo ? most : 15000 + (typeof o.body === 'string' ? o.body.length / 4 : 0)); setTimeout(stop, most); // a photo of 400 kB: 3 minutes, then it is tried again later
  return fetch(u, { ...o, signal: c.signal }).catch((e) => { throw c.signal.aborted ? new Error('network timeout') : e; }).finally(() => { clearTimeout(first); if (upload?.stop === stop) upload = null; });
};

export function makeSupabaseApi(url, key) {
  const sb = window.supabase.createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: patient } });
  const check = ({ data, error }) => {
    if (!error) return data;
    const msg = error.message || '';
    if (msg.includes('NOT_MEMBER')) throw err('revoked', msg);
    if (!navigator.onLine || LOST.test(msg)) throw err('offline', msg);
    if (error.code === 'PGRST202') throw err('oldserver', OLD);
    throw err('denied', msg);
  };
  const call = async (fn, args) => { try { return check(await sb.rpc(fn, args)); } catch (e) { throw e.code ? e : err('offline', e.message); } };
  const all = async (q) => { // reads past the 1000-row page limit
    const out = []; for (let i = 0; ; i += 1000) { const page = check(await q().range(i, i + 999)); out.push(...page); if (page.length < 1000) return out; }
  };
  return {
    async redeem(code, deviceName, password) {
      const s = (await sb.auth.getSession()).data.session;
      if (s && !s.user.is_anonymous) await sb.auth.signOut(); // an admin login in this browser must not become the device
      if (!s || !s.user.is_anonymous) check(await sb.auth.signInAnonymously());
      const r = await call('redeem_code', { p_code: code, p_device_name: deviceName || '', ...(password ? { p_password: password } : {}) });
      if (r?.error) throw Object.assign(new Error(r.error), { code: 'denied' });
      return r;
    },
    async signInAdmin(email, password) { check(await sb.auth.signInWithPassword({ email, password })); return call('me'); },
    async createWorkspace(name, prefix) { await call('create_workspace', { p_name: name, p_prefix: prefix }); return call('me'); },
    async signOut() { await sb.auth.signOut(); },
    async me() {
      const { data, error } = await sb.auth.getSession();
      if (error && error.name !== 'AuthApiError') throw err('offline', error.message); // the login could not be renewed for lack of signal: not signed out
      return data.session ? call('me') : null;
    },
    myTypes: () => call('my_types'),
    upsertFeatures: (rows) => call('upsert_features', { p_rows: rows }),
    deletedSince: async (since) => ((await call('deleted_since', { p_since: since })) || []).map((r) => (typeof r === 'string' ? r : r.deleted_since)),
    features({ pit, type, from, to, includeDeleted, since } = {}) {
      return all(() => {
        let q = sb.from('feature').select('*').order('created_at');
        if (since) q = q.gt('synced_at', since);
        if (!includeDeleted) q = q.eq('deleted', false);
        if (pit) q = q.eq('pit', pit);
        if (type) q = q.eq('type_code', type);
        if (from) q = q.gte('created_at', from);
        if (to) q = q.lte('created_at', `${to}T23:59:59`);
        return q;
      });
    },
    members: () => all(() => sb.from('member').select('*').order('created_at')),
    createMember: (name, role, pits) => call('create_member', { p_name: name, p_role: role, p_pits: pits?.length ? pits : null }),
    updateMember: (id, { name, role, pits, active }) => call('update_member', { p_member: id, p_name: name, p_role: role, p_pits: pits?.length ? pits : null, p_active: active }),
    issueCode: (memberId, chosen) => call('issue_code', { p_member: memberId, p_code: chosen || null }),
    setCodePassword: (code, pw) => call('set_code_password', { p_code: code, p_password: pw }),
    deleteCode: (code) => call('delete_code', { p_code: code }),
    deleteMember: (id) => call('delete_member', { p_member: id }),
    revokeCode: (code) => call('revoke_code', { p_code: code }),
    async codes() {
      const [codes, devices] = await Promise.all([all(() => sb.from('access_code').select('*')), all(() => sb.from('device').select('*'))]);
      return codes.map((c) => ({ code: fmt(c.code_norm), member_id: c.member_id, active: c.active, has_password: !!c.has_password,
        devices: devices.filter((d) => d.code_norm === c.code_norm).map((d) => ({ name: d.name, last_seen: d.last_seen })) }));
    },
    permissions: () => all(() => sb.from('member_permission').select('*')),
    setPermission: (memberId, type, view, write) => call('set_permission', { p_member: memberId, p_type: type, p_view: view, p_write: write }),
    history(featureId) {
      return all(() => { let q = sb.from('history').select('*').order('at', { ascending: false }); return featureId ? q.eq('feature_id', featureId) : q; });
    },
    restore: (id) => call('restore_feature', { p_id: id }),
    basemapKey: async () => check(await sb.from('workspace').select('basemap_key').limit(1))?.[0]?.basemap_key || '',
    setBasemapKey: (k) => call('set_basemap_key', { p_key: k }),
    // instruments (Tahap 3a): the server checks the type permission and pit access
    instruments: () => all(() => sb.from('instrument').select('*').order('id')),
    readings: (from) => all(() => { const q = sb.from('reading').select('instrument_id,date,vals,member_id,updated_at').order('date'); return from ? q.gte('date', from) : q; }),
    rainfall: (from) => all(() => { const q = sb.from('rainfall').select('pit,date,mm,hours,updated_at').order('date'); return from ? q.gte('date', from) : q; }),
    saveInstrument: (p) => call('save_instrument', { p }),
    addInstrument: ({ id, kind, pit, e, n, z, location, limits }) => call('add_instrument', { p: { id, kind, pit, e, n, z, location, limits } }),
    async fixInstrument({ id, e, n, z, location, active }) { // active only when it was changed: a server without the newest SQL still takes the rest
      await call('fix_instrument', { p: { id, e, n, z, location } }); if (active != null) await call('set_instrument_active', { p_id: id, p_active: active });
    },
    deleteInstrument: (id) => call('delete_instrument', { p_id: id }),
    saveReadings: (rows) => call('save_readings', { p_rows: rows }),
    deleteReading: (id, date) => call('delete_reading', { p_instrument: id, p_date: date }),
    saveRainfall: (rows) => call('save_rainfall', { p_rows: rows }),
    // EOM and design files: row first (inactive), then the file, then it replaces the older one of its kind
    surfaces: (withInactive = false) => all(() => { const q = sb.from('surface').select('*').order('created_at', { ascending: false }); return withInactive ? q : q.eq('active', true); }),
    async addSurface(kind, name, meta, blob) {
      const row = await call('add_surface', { p_kind: kind, p_name: name, p_meta: meta });
      const up = await sb.storage.from('surfaces').upload(surfacePath(row), blob, { upsert: false, contentType: 'application/octet-stream' });
      if (up.error) { await sb.from('surface').delete().eq('id', row.id); check(up); }
      await call('activate_surface', { p_id: row.id });
      return row;
    },
    activateSurface: (id) => call('activate_surface', { p_id: id }),
    async removeSurface(row) {
      check(await sb.storage.from('surfaces').remove([surfacePath(row)]));
      check(await sb.from('surface').delete().eq('id', row.id));
    },
    // photos of urgent points, in a bucket of their own: workspace/point/<taken, ms>-<photo>.jpg
    async addPhoto(path, blob) {
      const { error: e } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '604800' }); if (!e || /already exists/i.test(e.message)) return; // it had arrived, only the answer was lost
      if (/bucket not found/i.test(e.message)) throw err('oldserver', OLD); if (e.status >= 500 || e.status === 429 || /jwt|token/i.test(e.message)) throw err('offline', e.message); // the server is busy or the login just ran out: later
      if (/row-level security|unauthorized/i.test(e.message)) throw err('denied', 'akun ini tidak boleh mengirim foto titik ini'); check({ error: e });
    },
    retryPhoto() { const old = upload && Date.now() - upload.t > 20000; if (old) upload.stop(); return !!old; }, // a photo that hangs for longer than this will not arrive any more: true = it was cut off
    photos: async (feature = null) => (await call('server_photos', { p_feature: feature })) || [],
    photo: async (path) => check(await sb.storage.from('photos').download(path)),
    removePhotos: async (paths) => check(await sb.storage.from('photos').remove(paths)).length, // how many were really taken away
    async downloadSurface(row) { const data = check(await sb.storage.from('surfaces').download(surfacePath(row))); return new Uint8Array(await data.arrayBuffer()); },
  };
}
