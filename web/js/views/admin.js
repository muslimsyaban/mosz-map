import { $, esc, setBar, toast, fmtTime, PITS } from '../ui.js';
import { buildBackup } from '../backup.js';
import { download } from '../export.js';

const ROLES = [['supervisor', 'Supervisor'], ['anggota', 'Anggota'], ['tamu', 'Tamu (hanya lihat)'], ['kantor', 'Kantor (lihat dan ekspor)']];
const roleLabel = (r) => (r === 'admin' ? 'Admin' : ROLES.find((x) => x[0] === r)?.[1] || r);
const pitLabel = (p) => (p?.length ? p.join(', ') : 'Semua');

function shell(active, body) {
  const nav = [['#/admin', 'Anggota dan kode'], ['#/admin/jenis', 'Jenis titik dan garis'], ['#/admin/riwayat', 'Riwayat hapus'], ['#/data', 'Data lapangan']];
  return `<div class="admin">
    <nav class="side">${nav.map(([h, t]) => `<a href="${h}" class="${h === active ? 'on' : ''}">${t}</a>`).join('')}<button class="side-out" data-act="logout">Keluar</button></nav>
    <section class="admin-main">${body}</section></div>`;
}

// ---------- sign in ----------
export function masukView() {
  setBar('Masuk admin', '#/kode', 'Kode tim');
  return `<div class="narrow"><h1>Masuk admin</h1>
    <label class="field">Email<input id="email" type="email" autocomplete="username"></label>
    <label class="field">Password<input id="pw" type="password" autocomplete="current-password"></label>
    <button class="btn primary" data-act="login">Masuk</button><p class="msg" id="msg"></p>
    <div id="ws" hidden><h2>Buat workspace</h2><p class="lead">Akun ini belum punya workspace. Prefix 3 huruf dipakai di awal kode akses, misalnya GAM.</p>
      <label class="field">Nama workspace<input id="ws-name" placeholder="contoh GAM Geotek"></label>
      <label class="field">Prefix kode<input id="ws-prefix" maxlength="3" class="mono" placeholder="GAM"></label>
      <button class="btn primary" data-act="createWs">Buat workspace</button></div></div>`;
}
export const masukActions = {
  async login(ctx) {
    try {
      const me = await ctx.api.signInAdmin($('email').value.trim(), $('pw').value);
      if (!me) { $('ws').hidden = false; $('msg').textContent = ''; return; }
      ctx.setMe(me); ctx.go('#/');
    } catch { $('msg').textContent = 'Email atau password salah.'; }
  },
  async createWs(ctx) {
    const prefix = $('ws-prefix').value.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(prefix)) return toast('Prefix harus 3 huruf');
    try { const me = await ctx.api.createWorkspace($('ws-name').value.trim() || 'Geotek', prefix); ctx.setMe(me); ctx.go('#/admin'); }
    catch (e) { $('msg').textContent = e.message; }
  },
};

// ---------- members and codes ----------
export async function anggotaView(ctx) {
  setBar('Admin');
  if (ctx.me.role !== 'admin') return '<div class="narrow"><p class="lead">Halaman ini hanya untuk admin.</p></div>';
  const [members, codes] = await Promise.all([ctx.api.members(), ctx.api.codes()]);
  const rows = members.filter((m) => m.role !== 'admin').map((m) => {
    const mc = codes.filter((c) => c.member_id === m.id);
    const devs = mc.flatMap((c) => c.devices);
    const last = devs.map((d) => d.last_seen).sort().pop();
    return `<tr data-member="${m.id}">
      <th scope="row"><b>${esc(m.name)}</b>${m.active ? '' : ' <span class="tag bad">Tidak aktif</span>'}</th>
      <td><select data-change="role" data-id="${m.id}" aria-label="Peran ${esc(m.name)}">${ROLES.map(([v, t]) => `<option value="${v}"${v === m.role ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
      <td><select data-change="pit" data-id="${m.id}" aria-label="Akses pit ${esc(m.name)}">${['Semua', ...PITS].map((p) => `<option${pitLabel(m.pits) === p ? ' selected' : ''}>${p}</option>`).join('')}</select></td>
      <td>${mc.map((c) => `<div class="code-line"><span class="mono${c.active ? '' : ' off'}">${c.code}</span> ${c.active ? `<span class="tag ok">Aktif</span> <button class="btn small" data-act="revoke" data-code="${c.code}">Nonaktifkan</button>` : '<span class="tag bad">Nonaktif</span>'}</div>`).join('') || '<span class="hint">Belum ada kode</span>'}</td>
      <td>${devs.length ? `${devs.length} perangkat<br><small>${fmtTime(last)}</small>` : '-'}</td>
      <td>${mc.some((c) => c.active) ? `<button class="btn small" data-act="replace" data-id="${m.id}">Ganti kode</button>` : `<button class="btn small" data-act="issue" data-id="${m.id}">Buat kode</button>`}</td></tr>`;
  }).join('');
  return shell('#/admin', `<h1>Anggota dan kode</h1>
    <p class="lead">Kode diberikan ke anggota untuk dimasukkan sekali di perangkatnya. Tamu hanya bisa melihat, Kantor bisa melihat dan mengekspor.</p>
    <div class="btns"><button class="btn" data-act="backup">Unduh cadangan</button></div>
    <div class="addrow"><input id="new-name" placeholder="Nama anggota" aria-label="Nama anggota baru">
      <select id="new-role" aria-label="Peran">${ROLES.map(([v, t]) => `<option value="${v}"${v === 'anggota' ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <select id="new-pit" aria-label="Akses pit">${['Semua', ...PITS].map((p) => `<option>${p}</option>`).join('')}</select>
      <button class="btn primary" data-act="add">Tambah anggota</button></div>
    <div class="tbl"><table class="t"><thead><tr><th scope="col" style="width:18%">Nama</th><th scope="col" style="width:16%">Peran</th><th scope="col" style="width:12%">Akses pit</th><th scope="col" style="width:28%">Kode</th><th scope="col" style="width:14%">Sinkron terakhir</th><th scope="col" style="width:12%"><br></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6" class="hint">Belum ada anggota</td></tr>'}</tbody></table></div>`);
}
const pitsOf = (v) => (v === 'Semua' ? null : [v]);
export const anggotaActions = {
  async add(ctx) {
    const name = $('new-name').value.trim(); if (!name) return toast('Isi nama anggota');
    await ctx.api.createMember(name, $('new-role').value, pitsOf($('new-pit').value)); ctx.render();
  },
  async issue(ctx, el) { const c = await ctx.api.issueCode(el.dataset.id); toast(`Kode baru ${c}`); ctx.render(); },
  async replace(ctx, el) {
    if (!confirm('Ganti kode? Kode lama dinonaktifkan dan perangkat yang memakainya harus masuk lagi dengan kode baru.')) return;
    for (const c of (await ctx.api.codes()).filter((x) => x.member_id === el.dataset.id && x.active)) await ctx.api.revokeCode(c.code);
    const c = await ctx.api.issueCode(el.dataset.id); toast(`Kode baru ${c}`); ctx.render();
  },
  async revoke(ctx, el) { if (!confirm(`Nonaktifkan kode ${el.dataset.code}? Perangkat yang memakai kode ini berhenti sinkron.`)) return; await ctx.api.revokeCode(el.dataset.code); ctx.render(); },
  async backup(ctx) {
    const [members, codes, permissions, features, history] = await Promise.all([ctx.api.members(), ctx.api.codes(), ctx.api.permissions(), ctx.api.features({ includeDeleted: true }), ctx.api.history()]);
    const zip = await buildBackup({ workspace: { id: ctx.me.workspace_id }, members, codes, permissions, features, history });
    download(`cadangan-${new Date().toISOString().slice(0, 10)}.zip`, new Blob([zip], { type: 'application/zip' }));
  },
  async logout(ctx) { await ctx.api.signOut(); ctx.setMe(null); ctx.go('#/kode'); },
};
export const anggotaChanges = {
  async role(ctx, el) { const m = (await ctx.api.members()).find((x) => x.id === el.dataset.id); await ctx.api.updateMember(m.id, { ...m, role: el.value }); toast('Peran disimpan'); },
  async pit(ctx, el) { const m = (await ctx.api.members()).find((x) => x.id === el.dataset.id); await ctx.api.updateMember(m.id, { ...m, pits: pitsOf(el.value) }); toast('Akses pit disimpan'); },
};

// ---------- type permissions ----------
const DEFAULT = (role, cat) => ['supervisor'].includes(role) || (cat === 'dasar');
export async function jenisView(ctx) {
  setBar('Admin');
  const [members, perms, types] = await Promise.all([ctx.api.members(), ctx.api.permissions(), ctx.types()]);
  const ms = members.filter((m) => m.role !== 'admin' && m.active);
  const eff = (m, t) => perms.find((p) => p.member_id === m.id && p.type_code === t.code)?.can_view ?? DEFAULT(m.role, t.category);
  const rows = types.map((t) => `<tr><th scope="row">${esc(t.label)}</th><td>${t.kind === 'garis' ? 'Garis' : 'Titik'}</td><td><span class="tag ${t.category === 'dasar' ? '' : 'ok'}">${t.category === 'dasar' ? 'Dasar' : 'Khusus'}</span></td>
    ${ms.map((m) => `<td class="c"><input type="checkbox" data-change="perm" data-id="${m.id}" data-role="${m.role}" data-type="${t.code}" data-name="${esc(m.name)}" aria-label="${esc(t.label)} untuk ${esc(m.name)}"${eff(m, t) ? ' checked' : ''}></td>`).join('')}</tr>`).join('');
  return shell('#/admin/jenis', `<h1>Jenis titik dan garis</h1>
    <p class="lead">Centang siapa yang melihat dan boleh mengisi. Untuk Tamu dan Kantor centang berarti hanya melihat.</p>
    <div class="tbl"><table class="t"><thead><tr><th scope="col" style="width:22%">Jenis</th><th scope="col" style="width:10%">Bentuk</th><th scope="col" style="width:10%">Kategori</th>${ms.map((m) => `<th scope="col" class="c">${esc(m.name)}<br><small>${roleLabel(m.role)}</small></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`);
}
export const jenisChanges = {
  async perm(ctx, el) {
    const write = el.checked && ['anggota', 'supervisor'].includes(el.dataset.role);
    await ctx.api.setPermission(el.dataset.id, el.dataset.type, el.checked, write); toast('Izin disimpan');
  },
};

// ---------- deleted points ----------
export async function riwayatView(ctx) {
  setBar('Admin');
  const [feats, members, types] = await Promise.all([ctx.api.features({ includeDeleted: true }), ctx.api.members(), ctx.types()]);
  const del = feats.filter((f) => f.deleted);
  const who = (id) => members.find((m) => m.id === id)?.name || '-';
  const label = (c) => types.find((t) => t.code === c)?.label || c;
  return shell('#/admin/riwayat', `<h1>Riwayat hapus</h1><p class="lead">Titik dan garis yang dihapus anggota. Setiap perubahan tercatat; yang dihapus bisa dipulihkan.</p>
    <ul class="list">${del.map((f) => `<li><div><b>${esc(f.name)}</b> ${esc(label(f.type_code))}, ${esc(f.pit || '')}<br><small>Dihapus ${esc(who(f.updated_by))}, ${fmtTime(f.updated_at)}</small></div><button class="btn small" data-act="restore" data-id="${f.id}">Pulihkan</button></li>`).join('') || '<li class="empty">Tidak ada yang dihapus</li>'}</ul>`);
}
export const riwayatActions = {
  async restore(ctx, el) { await ctx.api.restore(el.dataset.id); toast('Dipulihkan'); ctx.render(); },
};
