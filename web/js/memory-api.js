// In-memory api with the same rules as supabase/schema.sql, for tests and the demo mode.
import { TYPES } from './types.js';

const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const norm = (c) => String(c || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const fmt = (n) => (n.length === 11 ? `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7, 11)}` : n);
const err = (code, msg = code) => Object.assign(new Error(msg), { code });
const uuid = () => crypto.randomUUID();

export function demoSeed(store) {
  const ws = { id: uuid(), name: 'Demo Geotek', prefix: 'GAM' };
  const admin = { id: uuid(), workspace_id: ws.id, name: 'Admin', role: 'admin', pits: null, active: true };
  const m = (name, role, pits = null) => ({ id: uuid(), workspace_id: ws.id, name, role, pits, active: true });
  const a = m('Anggota A', 'anggota'), k = m('Kantor', 'kantor'), t = m('Tamu', 'tamu');
  const code = (c, mem) => ({ code_norm: norm(c), workspace_id: ws.id, member_id: mem.id, active: true });
  store.set('mem', JSON.stringify({
    workspace: ws, members: [admin, a, k, t], admins: [{ email: 'admin@demo', pw: 'demo', member_id: admin.id }],
    codes: [code('GAM-7K3P-Q9XD', a), code('GAM-KNTR-2222', k), code('GAM-TAMU-2345', t)],
    devices: [], perms: [], features: [], seq: {}, history: [],
  }));
}

export function makeMemoryApi({ store, session }) {
  const db = () => JSON.parse(store.get('mem'));
  const save = (d) => store.set('mem', JSON.stringify(d));
  const meOf = (d) => {
    const s = JSON.parse(session.get('mem_user') || 'null');
    if (!s) return null;
    if (s.member_id) return d.members.find((x) => x.id === s.member_id && x.active) || null;
    const dev = d.devices.find((x) => x.id === s.device_id);
    const c = dev && d.codes.find((x) => x.code_norm === dev.code_norm && x.active);
    return (c && d.members.find((x) => x.id === dev.member_id && x.active)) || null;
  };
  const toMe = (m) => m && { member_id: m.id, workspace_id: m.workspace_id, name: m.name, role: m.role, pits: m.pits };
  const perm = (d, me, type, write) => {
    const t = TYPES.find((x) => x.code === type); if (!me || !t) return false;
    if (write && ['tamu', 'kantor'].includes(me.role)) return false;
    const o = d.perms.find((p) => p.member_id === me.id && p.type_code === type);
    if (o) return write ? o.can_write : o.can_view;
    if (['admin', 'supervisor'].includes(me.role)) return true;
    if (me.role === 'anggota') return t.category === 'dasar';
    return t.category === 'dasar' && !write;
  };
  const admin = (d) => { const me = meOf(d); if (me?.role !== 'admin') throw err('denied', 'Hanya admin'); return me; };
  const nextName = (d, type, pit) => { const k = `${type}|${pit || ''}`; d.seq[k] = (d.seq[k] || 0) + 1; return `${TYPES.find((t) => t.code === type).prefix}-${String(d.seq[k]).padStart(2, '0')}`; };
  const surf = { rows: [], files: new Map() }, pics = new Map(); // demo only: EOM/design files and photos live in memory, gone on reload
  const inst = (d) => { d.instruments ||= []; d.readings ||= []; d.rainfall ||= []; return d; };
  const pitOk = (me, p) => !me.pits || me.pits.includes(p);
  const seesInst = (d, me, i) => me && perm(d, me, i.kind, false) && pitOk(me, i.pit);
  const newer = (old, row) => !old || old.updated_at <= row.updated_at;
  const api = {
    offline: false,
    async instruments() { const d = inst(db()); const me = meOf(d); return d.instruments.filter((i) => seesInst(d, me, i)).sort((a, b) => a.id.localeCompare(b.id)); },
    async readings(from = '') {
      const d = inst(db()); const me = meOf(d); const ok = new Set(d.instruments.filter((i) => seesInst(d, me, i)).map((i) => i.id));
      return d.readings.filter((r) => ok.has(r.instrument_id) && r.date >= from).sort((a, b) => a.date.localeCompare(b.date));
    },
    async rainfall(from = '') { const d = inst(db()); const me = meOf(d); if (!me || !(perm(d, me, 'gwl', false) || perm(d, me, 'drainhole', false))) return []; return d.rainfall.filter((r) => pitOk(me, r.pit) && r.date >= from); },
    async saveInstrument(p) {
      const d = inst(db()); admin(d);
      d.instruments = [...d.instruments.filter((i) => i.id !== p.id), { active: true, limits: {}, ...p, updated_at: new Date().toISOString() }]; save(d);
    },
    async addInstrument(p) {
      const d = inst(db()); const me = meOf(d); if (!me) throw err('revoked', 'NOT_MEMBER');
      if (!perm(d, me, p.kind, true) || !pitOk(me, p.pit)) throw err('denied', 'Anda tidak boleh menambah instrumen ini');
      const old = d.instruments.find((i) => i.id.toUpperCase() === p.id.toUpperCase());
      if (old && old.created_by === me.id && old.kind === p.kind && old.e === p.e && old.n === p.n) return;
      if (old) throw err('denied', `ID ${old.id} sudah dipakai`);
      d.instruments.push({ id: p.id, kind: p.kind, pit: p.pit, e: p.e, n: p.n, z: p.z ?? null, location: p.location || '', limits: p.limits || {}, active: true, created_by: me.id, updated_at: new Date().toISOString() }); save(d);
    },
    async fixInstrument(p) {
      const d = inst(db()); const me = meOf(d); const i = d.instruments.find((x) => x.id === p.id);
      if (!i || !perm(d, me, i.kind, true) || !pitOk(me, i.pit)) throw err('denied', `Anda tidak boleh mengubah instrumen ${p.id}`);
      const own = ['admin', 'supervisor'].includes(me.role) || i.created_by === me.id;
      for (const k of ['e', 'n', 'z', 'location']) i[k] = own ? p[k] ?? null : i[k] || p[k] || null; // others only fill what is empty
      if (p.active != null) { if (!own) throw err('denied', `Hanya pembuatnya, supervisor, atau admin yang boleh mengubah status ${p.id}`); i.active = p.active; }
      save(d);
    },
    async deleteInstrument(id) {
      const d = inst(db()); const me = meOf(d); const i = d.instruments.find((x) => x.id === id);
      if (me?.role !== 'admin') {
        if (!i || i.created_by !== me?.id) throw err('denied', 'Hanya admin atau pembuatnya yang boleh menghapus instrumen ini');
        if (d.readings.some((r) => r.instrument_id === id && r.member_id !== me.id)) throw err('denied', `Sudah ada bacaan orang lain di ${id}. Minta admin untuk menghapus.`);
      }
      d.instruments = d.instruments.filter((x) => x.id !== id); d.readings = d.readings.filter((r) => r.instrument_id !== id); save(d);
    },
    async saveReadings(rows) {
      const d = inst(db()); const me = meOf(d); if (!me) throw err('revoked', 'NOT_MEMBER');
      for (const r of rows) {
        const i = d.instruments.find((x) => x.id === r.instrument_id);
        if (!i || !perm(d, me, i.kind, true) || !pitOk(me, i.pit)) throw err('denied', `Anda tidak boleh mengisi instrumen ${r.instrument_id}`);
        const at = r.updated_at || new Date().toISOString(), k = d.readings.findIndex((x) => x.instrument_id === r.instrument_id && x.date === r.date);
        if (newer(d.readings[k], { updated_at: at })) d.readings.splice(k < 0 ? d.readings.length : k, k < 0 ? 0 : 1, { instrument_id: r.instrument_id, date: r.date, vals: r.vals, member_id: me.id, updated_at: at });
      }
      save(d); return rows.length;
    },
    async deleteReading(id, date) {
      const d = inst(db()); const me = meOf(d); const i = d.instruments.find((x) => x.id === id);
      if (!i || !perm(d, me, i.kind, true)) throw err('denied', `Anda tidak boleh mengubah instrumen ${id}`);
      d.readings = d.readings.filter((r) => !(r.instrument_id === id && r.date === date)); save(d);
    },
    async saveRainfall(rows) {
      const d = inst(db()); const me = meOf(d);
      for (const r of rows) {
        if (!me || !(perm(d, me, 'gwl', true) || perm(d, me, 'drainhole', true)) || !pitOk(me, r.pit)) throw err('denied', 'Anda tidak boleh mengisi curah hujan');
        const at = r.updated_at || new Date().toISOString(), k = d.rainfall.findIndex((x) => x.pit === r.pit && x.date === r.date);
        if (newer(d.rainfall[k], { updated_at: at })) d.rainfall.splice(k < 0 ? d.rainfall.length : k, k < 0 ? 0 : 1, { pit: r.pit, date: r.date, mm: r.mm, hours: r.hours, updated_at: at });
      }
      save(d); return rows.length;
    },
    async surfaces(withInactive = false) {
      const me = meOf(db()); if (!me) throw err('revoked', 'NOT_MEMBER');
      return surf.rows.filter((r) => withInactive || r.active).sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async addSurface(kind, name, meta, blob) {
      const me = admin(db());
      const row = { id: uuid(), workspace_id: me.workspace_id, kind, name, meta, active: false, created_at: new Date().toISOString() };
      surf.rows.push(row); surf.files.set(row.id, new Uint8Array(await blob.arrayBuffer()));
      await api.activateSurface(row.id);
      return row;
    },
    async activateSurface(id) {
      admin(db()); const r = surf.rows.find((x) => x.id === id); if (!r) throw err('denied', 'Tidak ditemukan');
      if (r.kind !== 'eom') r.active = true; // these stay side by side
      else for (const x of surf.rows) if (x.kind === r.kind) x.active = x.id === id;
    },
    async removeSurface(row) { admin(db()); surf.rows = surf.rows.filter((x) => x.id !== row.id); surf.files.delete(row.id); },
    async downloadSurface(row) {
      if (!meOf(db())) throw err('revoked', 'NOT_MEMBER');
      return surf.files.get(row.id).slice();
    },
    async addPhoto(path, blob) {
      const d = db(), me = meOf(d), [ws, fid] = path.split('/'), f = d.features.find((x) => x.id === fid && x.workspace_id === ws); if (!me) throw err('revoked', 'NOT_MEMBER');
      if (!f || f.deleted || ws !== me.workspace_id || !perm(d, me, f.type_code, true) || !pitOk(me, f.pit) || !/^[^/]+\/[^/]+\/\d{13}-[0-9a-f-]{36}\.jpg$/.test(path) || blob.size > 2097152) throw err('denied', 'Anda tidak boleh mengirim foto titik ini');
      if (!pics.has(path)) pics.set(path, { blob, by: me.id, at: new Date().toISOString() });
    },
    async photos(feature = null) {
      const seen = new Set((await api.features({ includeDeleted: true })).map((f) => f.id)); return [...pics].filter(([p]) => seen.has(p.split('/')[1]) && (!feature || p.split('/')[1] === feature)).map(([name, x]) => ({ name, size: x.blob.size, at: x.at })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async photo(path) { if (!(await api.photos(path.split('/')[1])).some((x) => x.name === path)) throw err('denied', 'Foto tidak ditemukan'); return pics.get(path).blob; },
    retryPhoto: () => false,
    async removePhotos(paths) { const me = meOf(db()); let n = 0; for (const p of paths) if (pics.has(p) && me && (pics.get(p).by === me.id || ['admin', 'supervisor'].includes(me.role))) { pics.delete(p); n++; } return n; },
    async redeem(code, deviceName, password) {
      const d = db(); const c = d.codes.find((x) => x.code_norm === norm(code) && x.active);
      if (!c) throw err('denied', 'Kode tidak dikenal atau sudah dinonaktifkan');
      if (c.pw && !password) throw err('denied', 'Username ini memakai password');
      if (c.pw && c.pw !== password) throw err('denied', 'Password salah.');
      const s = JSON.parse(session.get('mem_user') || 'null');
      const id = s?.device_id || uuid();
      d.devices = [...d.devices.filter((x) => x.id !== id), { id, member_id: c.member_id, code_norm: c.code_norm, name: deviceName || '', last_seen: new Date().toISOString() }];
      save(d); session.set('mem_user', JSON.stringify({ device_id: id }));
      return toMe(meOf(d));
    },
    async signInAdmin(email, pw) {
      const d = db(); const a = d.admins.find((x) => x.email === email && x.pw === pw);
      if (!a) throw err('denied', 'Email atau password salah');
      session.set('mem_user', JSON.stringify({ member_id: a.member_id }));
      return toMe(meOf(d));
    },
    async signOut() { session.set('mem_user', 'null'); },
    async me() { return toMe(meOf(db())); },
    async myTypes() { const d = db(); const me = meOf(d); return TYPES.filter((t) => perm(d, me, t.code, false)).map((t) => ({ ...t, can_write: perm(d, me, t.code, true) })); },
    async upsertFeatures(rows) {
      const d = db(); const me = meOf(d); if (!me) throw err('revoked', 'NOT_MEMBER');
      const dev = d.devices.find((x) => x.id === JSON.parse(session.get('mem_user')).device_id);
      if (dev) dev.last_seen = new Date().toISOString();
      const out = [];
      for (const r of rows) {
        const cur = d.features.find((x) => x.id === r.id);
        const pitOk = (p) => !me.pits || me.pits.includes(p);
        const log = (action, before, f) => d.history.push({ id: d.history.length + 1, feature_id: f.id, workspace_id: f.workspace_id, action, before, by_member: me.id, at: new Date().toISOString() });
        const locked = !!r.name_locked && !!r.name;
        if (!cur) {
          if (!perm(d, me, r.type_code, true) || !pitOk(r.pit)) { out.push({ id: r.id, status: 'denied', row: null }); continue; }
          let name = r.name;
          if (!locked) name = nextName(d, r.type_code, r.pit);
          const f = { id: r.id, workspace_id: me.workspace_id, type_code: r.type_code, name, name_locked: locked, pit: r.pit ?? null, geom: r.geom, z: r.z ?? null,
            attrs: r.attrs || {}, note: r.note || '', created_by: me.id, created_at: new Date().toISOString(), updated_by: me.id, updated_at: r.updated_at, deleted: !!r.deleted, synced_at: new Date().toISOString() };
          d.features.push(f); log('insert', null, f); out.push({ id: f.id, status: 'applied', row: f });
        } else if (!((cur.created_by === me.id && perm(d, me, cur.type_code, true)) || ['admin', 'supervisor'].includes(me.role)) || !pitOk(cur.pit) || !pitOk(r.pit ?? cur.pit)) {
          out.push({ id: cur.id, status: 'denied', row: null });
        } else if (new Date(r.updated_at) < new Date(cur.updated_at)) {
          out.push({ id: cur.id, status: 'stale', row: cur });
        } else {
          const before = { ...cur }, kind = (c) => TYPES.find((t) => t.code === c)?.kind;
          const type = perm(d, me, r.type_code, true) && kind(r.type_code) === kind(cur.type_code) ? r.type_code : cur.type_code;
          if (!cur.name_locked && !locked && (type !== cur.type_code || (r.pit ?? cur.pit) !== cur.pit)) cur.name = nextName(d, type, r.pit ?? cur.pit);
          Object.assign(cur, { type_code: type, pit: r.pit ?? cur.pit, geom: r.geom ?? cur.geom, z: r.z ?? null, attrs: r.attrs ?? cur.attrs, note: r.note ?? cur.note,
            deleted: r.deleted ?? cur.deleted, updated_by: me.id, updated_at: r.updated_at, synced_at: new Date().toISOString() });
          if (locked) Object.assign(cur, { name: r.name, name_locked: true });
          log(!before.deleted && cur.deleted ? 'delete' : before.deleted && !cur.deleted ? 'restore' : 'update', before, cur);
          out.push({ id: cur.id, status: 'applied', row: cur });
        }
      }
      save(d); return out;
    },
    async deletedSince(since) {
      const d = db(); const me = meOf(d); if (!me) throw err('revoked', 'NOT_MEMBER');
      return d.features.filter((f) => f.workspace_id === me.workspace_id && f.deleted && f.synced_at > since).map((f) => f.id);
    },
    async features({ pit, type, from, to, includeDeleted, since } = {}) {
      const d = db(); const me = meOf(d); if (!me) throw err('revoked', 'NOT_MEMBER');
      if (since) return (await api.features({ pit, type, from, to, includeDeleted })).filter((f) => f.synced_at > since);
      return d.features.filter((f) => f.workspace_id === me.workspace_id && perm(d, me, f.type_code, false)
        && (!me.pits || me.pits.includes(f.pit)) && (!f.deleted || (includeDeleted && me.role === 'admin'))
        && (!pit || f.pit === pit) && (!type || f.type_code === type)
        && (!from || f.created_at.slice(0, 10) >= from) && (!to || f.created_at.slice(0, 10) <= to));
    },
    async basemapKey() { const d = db(); return meOf(d) ? d.workspace.basemap_key || '' : ''; },
    async setBasemapKey(k) {
      const d = db(); if (meOf(d)?.role !== 'admin') throw err('NOT_ADMIN', 'Hanya admin');
      const v = String(k || '').trim(); if (v && !/^[A-Za-z0-9._-]{10,1000}$/.test(v)) throw err('BAD_KEY', 'Key tidak valid');
      d.workspace.basemap_key = v || null; save(d);
    },
    async members() { const d = db(); const me = meOf(d); return me ? d.members.filter((m) => m.workspace_id === me.workspace_id) : []; },
    async createMember(name, role, pits) {
      const d = db(); const me = admin(d);
      const m = { id: uuid(), workspace_id: me.workspace_id, name, role, pits: pits?.length ? pits : null, active: true };
      d.members.push(m); save(d); return m.id;
    },
    async updateMember(id, { name, role, pits, active }) {
      const d = db(); admin(d); const m = d.members.find((x) => x.id === id && x.role !== 'admin');
      if (m) Object.assign(m, { name, role, pits: pits?.length ? pits : null, active }); save(d);
    },
    async issueCode(memberId, chosen) {
      const d = db(); const me = admin(d); let n;
      if (chosen && chosen.trim()) {
        n = norm(chosen);
        if (n.length < 3) throw err('denied', 'Username minimal 3 huruf atau angka');
        d.devices = d.devices.filter((x) => !d.codes.some((c) => c.code_norm === n && !c.active) || x.code_norm !== n);
        d.codes = d.codes.filter((c) => c.code_norm !== n || c.active); // a switched-off username can be given out again
        if (d.codes.some((c) => c.code_norm === n)) throw err('denied', 'Kode sudah dipakai');
      } else do { n = d.workspace.prefix; for (let i = 0; i < 8; i++) n += ALPH[crypto.getRandomValues(new Uint8Array(1))[0] % 32]; } while (d.codes.some((c) => c.code_norm === n));
      d.codes.push({ code_norm: n, workspace_id: me.workspace_id, member_id: memberId, active: true }); save(d); return fmt(n);
    },
    async setCodePassword(code, pw) { const d = db(); admin(d); if (pw && pw.length < 4) throw err('denied', 'Password minimal 4 karakter'); const c = d.codes.find((x) => x.code_norm === norm(code)); if (c) c.pw = pw || null; save(d); },
    async deleteCode(code) { const d = db(); admin(d); const n = norm(code); d.codes = d.codes.filter((c) => c.code_norm !== n); d.devices = d.devices.filter((x) => x.code_norm !== n); save(d); },
    async deleteMember(id) {
      const d = db(); admin(d); const m = d.members.find((x) => x.id === id && x.role !== 'admin'); if (!m) throw err('denied', 'Anggota tidak ditemukan');
      d.codes = d.codes.filter((c) => c.member_id !== id); d.devices = d.devices.filter((x) => x.member_id !== id);
      if (d.features.some((f) => f.created_by === id || f.updated_by === id)) m.active = false; else d.members = d.members.filter((x) => x !== m);
      save(d);
    },
    async revokeCode(code) { const d = db(); admin(d); const c = d.codes.find((x) => x.code_norm === norm(code)); if (c) c.active = false; save(d); },
    async codes() {
      const d = db(); admin(d);
      return d.codes.map((c) => ({ code: fmt(c.code_norm), member_id: c.member_id, active: c.active, has_password: !!c.pw,
        devices: d.devices.filter((x) => x.code_norm === c.code_norm).map((x) => ({ name: x.name, last_seen: x.last_seen })) }));
    },
    async permissions() { const d = db(); admin(d); return d.perms; },
    async setPermission(memberId, type, view, write) {
      const d = db(); admin(d);
      d.perms = [...d.perms.filter((p) => !(p.member_id === memberId && p.type_code === type)), { member_id: memberId, type_code: type, can_view: view || write, can_write: write }];
      save(d);
    },
    async history(featureId) { const d = db(); admin(d); return d.history.filter((h) => !featureId || h.feature_id === featureId).reverse(); },
    async restore(id) {
      const d = db(); const me = admin(d); const f = d.features.find((x) => x.id === id);
      if (f && f.deleted) { const before = { ...f }; Object.assign(f, { deleted: false, updated_at: new Date().toISOString(), synced_at: new Date().toISOString(), updated_by: me.id });
        d.history.push({ id: d.history.length + 1, feature_id: f.id, workspace_id: f.workspace_id, action: 'restore', before, by_member: me.id, at: new Date().toISOString() }); }
      save(d);
    },
  };
  // no signal means nothing answers, not only the uploads
  for (const [k, f] of Object.entries(api)) if (typeof f === 'function' && k !== 'signOut') api[k] = async (...a) => { if (api.offline) throw err('offline'); return f(...a); };
  return api;
}
