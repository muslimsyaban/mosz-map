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
  const surf = { rows: [], files: new Map() }; // demo only: EOM/design files live in memory, gone on reload
  const api = {
    offline: false,
    async surfaces(withInactive = false) {
      if (api.offline) throw err('offline');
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
      if (r.kind === 'pdf') r.active = true; // monthly maps stay side by side
      else for (const x of surf.rows) if (x.kind === r.kind) x.active = x.id === id;
    },
    async removeSurface(row) { admin(db()); surf.rows = surf.rows.filter((x) => x.id !== row.id); surf.files.delete(row.id); },
    async downloadSurface(row) {
      if (api.offline) throw err('offline');
      if (!meOf(db())) throw err('revoked', 'NOT_MEMBER');
      return surf.files.get(row.id).slice();
    },
    async redeem(code, deviceName) {
      const d = db(); const c = d.codes.find((x) => x.code_norm === norm(code) && x.active);
      if (!c) throw err('denied', 'Kode tidak dikenal atau sudah dinonaktifkan');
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
      if (api.offline) throw err('offline');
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
          if (!locked) { const k = `${r.type_code}|${r.pit || ''}`; d.seq[k] = (d.seq[k] || 0) + 1; name = `${TYPES.find((t) => t.code === r.type_code).prefix}-${String(d.seq[k]).padStart(2, '0')}`; }
          const f = { id: r.id, workspace_id: me.workspace_id, type_code: r.type_code, name, name_locked: locked, pit: r.pit ?? null, geom: r.geom, z: r.z ?? null,
            attrs: r.attrs || {}, note: r.note || '', created_by: me.id, created_at: new Date().toISOString(), updated_by: me.id, updated_at: r.updated_at, deleted: !!r.deleted, synced_at: new Date().toISOString() };
          d.features.push(f); log('insert', null, f); out.push({ id: f.id, status: 'applied', row: f });
        } else if (!((cur.created_by === me.id && perm(d, me, cur.type_code, true)) || ['admin', 'supervisor'].includes(me.role)) || !pitOk(cur.pit)) {
          out.push({ id: cur.id, status: 'denied', row: null });
        } else if (new Date(r.updated_at) < new Date(cur.updated_at)) {
          out.push({ id: cur.id, status: 'stale', row: cur });
        } else {
          const before = { ...cur };
          Object.assign(cur, { pit: r.pit ?? cur.pit, geom: r.geom ?? cur.geom, z: r.z ?? null, attrs: r.attrs ?? cur.attrs, note: r.note ?? cur.note,
            deleted: r.deleted ?? cur.deleted, updated_by: me.id, updated_at: r.updated_at, synced_at: new Date().toISOString() });
          if (locked) Object.assign(cur, { name: r.name, name_locked: true });
          log(!before.deleted && cur.deleted ? 'delete' : before.deleted && !cur.deleted ? 'restore' : 'update', before, cur);
          out.push({ id: cur.id, status: 'applied', row: cur });
        }
      }
      save(d); return out;
    },
    async deletedSince(since) {
      if (api.offline) throw err('offline');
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
        if (n.length < 8) throw err('denied', 'Kode minimal 8 huruf atau angka');
        if (d.codes.some((c) => c.code_norm === n)) throw err('denied', 'Kode sudah dipakai');
      } else do { n = d.workspace.prefix; for (let i = 0; i < 8; i++) n += ALPH[crypto.getRandomValues(new Uint8Array(1))[0] % 32]; } while (d.codes.some((c) => c.code_norm === n));
      d.codes.push({ code_norm: n, workspace_id: me.workspace_id, member_id: memberId, active: true }); save(d); return fmt(n);
    },
    async revokeCode(code) { const d = db(); admin(d); const c = d.codes.find((x) => x.code_norm === norm(code)); if (c) c.active = false; save(d); },
    async codes() {
      const d = db(); admin(d);
      return d.codes.map((c) => ({ code: fmt(c.code_norm), member_id: c.member_id, active: c.active,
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
  return api;
}
