import { $, esc, setBar, toast, fmtTime, PITS } from '../ui.js';
import { buildBackup } from '../backup.js';
import { download } from '../export.js';

const ROLES = [['supervisor', 'Supervisor'], ['anggota', 'Anggota'], ['tamu', 'Tamu (hanya lihat)'], ['kantor', 'Kantor (lihat dan ekspor)']];
const roleLabel = (r) => (r === 'admin' ? 'Admin' : ROLES.find((x) => x[0] === r)?.[1] || r);
const pitLabel = (p) => (p?.length ? p.join(', ') : 'Semua');

function shell(active, body) {
  const nav = [['#/admin', 'Anggota dan kode'], ['#/admin/jenis', 'Jenis titik dan garis'], ['#/admin/peta', 'EOM dan desain'], ['#/admin/instrumen', 'Instrumen'], ['#/admin/riwayat', 'Riwayat hapus'], ['#/data', 'Data lapangan'], ['#/pembaruan', 'Pembaruan aplikasi']];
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
  const rows = members.filter((m) => m.role !== 'admin' && m.active).map((m) => {
    const mc = codes.filter((c) => c.member_id === m.id);
    const devs = mc.flatMap((c) => c.devices);
    const last = devs.map((d) => d.last_seen).sort().pop();
    return `<tr data-member="${m.id}">
      <th scope="row"><b>${esc(m.name)}</b>${m.active ? '' : ' <span class="tag bad">Tidak aktif</span>'}</th>
      <td><select data-change="role" data-id="${m.id}" aria-label="Peran ${esc(m.name)}">${ROLES.map(([v, t]) => `<option value="${v}"${v === m.role ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
      <td><select data-change="pit" data-id="${m.id}" aria-label="Akses pit ${esc(m.name)}">${['Semua', ...PITS].map((p) => `<option${pitLabel(m.pits) === p ? ' selected' : ''}>${p}</option>`).join('')}</select></td>
      <td>${mc.map((c) => `<div class="code-line"><span class="mono${c.active ? '' : ' off'}">${c.code}</span> ${c.active ? `<span class="tag ok">Aktif</span> <button class="btn small" data-act="revoke" data-code="${c.code}">Nonaktifkan</button> <button class="btn small" data-act="code-pw" data-code="${c.code}">${c.has_password ? 'Ganti password' : 'Beri password'}</button>` : '<span class="tag bad">Nonaktif</span>'} <button class="btn small danger" data-act="code-del" data-code="${c.code}" aria-label="Hapus ${c.code}">Hapus</button></div>`).join('') || '<span class="hint">Belum ada kode</span>'}</td>
      <td>${devs.length ? `${devs.length} perangkat<br><small>${fmtTime(last)}</small>` : '-'}</td>
      <td>${mc.some((c) => c.active) ? `<button class="btn small" data-act="replace" data-id="${m.id}">Ganti kode</button>` : `<button class="btn small" data-act="issue" data-id="${m.id}">Buat kode</button>`} <button class="btn small danger" data-act="member-del" data-id="${m.id}" data-name="${esc(m.name)}">Hapus anggota</button></td></tr>`;
  }).join('');
  return shell('#/admin', `<h1>Anggota dan kode</h1>
    <p class="lead">Username atau kode diberikan ke anggota untuk dimasukkan sekali di perangkatnya. Tamu hanya bisa melihat, Kantor bisa melihat dan mengekspor.</p>
    <div class="btns"><button class="btn" data-act="backup">Unduh cadangan</button></div>
    <div class="addrow"><input id="new-name" placeholder="Nama anggota" aria-label="Nama anggota baru">
      <select id="new-role" aria-label="Peran">${ROLES.map(([v, t]) => `<option value="${v}"${v === 'anggota' ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <select id="new-pit" aria-label="Akses pit">${['Semua', ...PITS].map((p) => `<option>${p}</option>`).join('')}</select>
      <button class="btn primary" data-act="add">Tambah anggota</button></div>
    <div class="tbl"><table class="t"><thead><tr><th scope="col" style="width:18%">Nama</th><th scope="col" style="width:16%">Peran</th><th scope="col" style="width:12%">Akses pit</th><th scope="col" style="width:28%">Kode</th><th scope="col" style="width:14%">Sinkron terakhir</th><th scope="col" style="width:12%"><br></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6" class="hint">Belum ada anggota</td></tr>'}</tbody></table></div>`);
}
const pitsOf = (v) => (v === 'Semua' ? null : [v]);
// '' = random code, null = cancelled
const askCode = () => prompt('Username bebas (minimal 3 huruf/angka). Yang pendek mudah ditebak: beri password kalau perlu.\nKosongkan untuk kode acak.', '');
export const anggotaActions = {
  async add(ctx) {
    const name = $('new-name').value.trim(); if (!name) return toast('Isi nama anggota');
    await ctx.api.createMember(name, $('new-role').value, pitsOf($('new-pit').value)); ctx.render();
  },
  async issue(ctx, el) {
    const chosen = askCode(); if (chosen === null) return;
    try { const c = await ctx.api.issueCode(el.dataset.id, chosen); toast(`Kode baru ${c}`); ctx.render(); } catch (e) { toast(e.message); }
  },
  async replace(ctx, el) {
    if (!confirm('Ganti kode? Kode lama dinonaktifkan dan perangkat yang memakainya harus masuk lagi dengan kode baru.')) return;
    const chosen = askCode(); if (chosen === null) return;
    const old = (await ctx.api.codes()).filter((x) => x.member_id === el.dataset.id && x.active);
    let c; try { c = await ctx.api.issueCode(el.dataset.id, chosen); } catch (e) { return toast(e.message); } // the old code stays if the new one is refused
    for (const o of old) await ctx.api.revokeCode(o.code);
    toast(`Kode baru ${c}`); ctx.render();
  },
  async 'code-pw'(ctx, el) {
    const pw = prompt(`Password untuk ${el.dataset.code} (minimal 4 karakter). Kosongkan untuk tanpa password.\nHP yang sudah masuk tidak terpengaruh.`, ''); if (pw === null) return;
    try { await ctx.api.setCodePassword(el.dataset.code, pw); toast(pw ? 'Password disimpan' : 'Tanpa password'); ctx.render(); } catch (e) { toast(e.message); }
  },
  async 'code-del'(ctx, el) {
    if (!confirm(`Hapus ${el.dataset.code}? HP yang memakainya keluar, dan nama ini bisa dipakai lagi. Anggotanya tetap ada.`)) return;
    try { await ctx.api.deleteCode(el.dataset.code); toast(`${el.dataset.code} dihapus`); ctx.render(); } catch (e) { toast(e.message); }
  },
  async 'member-del'(ctx, el) {
    if (!confirm(`Hapus anggota ${el.dataset.name} beserta semua username dan kodenya? Titik dan garis yang sudah dibuatnya tetap ada.`)) return;
    try { await ctx.api.deleteMember(el.dataset.id); toast(`${el.dataset.name} dihapus`); ctx.render(); } catch (e) { toast(e.message); }
  },
  async revoke(ctx, el) { if (!confirm(`Nonaktifkan kode ${el.dataset.code}? Perangkat yang memakai kode ini berhenti sinkron.`)) return; await ctx.api.revokeCode(el.dataset.code); ctx.render(); },
  async backup(ctx) {
    const [members, codes, permissions, features, history, instruments, readings, rainfall] = await Promise.all([ctx.api.members(), ctx.api.codes(), ctx.api.permissions(), ctx.api.features({ includeDeleted: true }), ctx.api.history(), ctx.api.instruments(), ctx.api.readings(), ctx.api.rainfall()]);
    const zip = await buildBackup({ workspace: { id: ctx.me.workspace_id }, members, codes, permissions, features, history, instruments, readings, rainfall });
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

// ---------- EOM and design for every phone ----------
const mbs = (n) => `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;
const DXF_ROLES = 'gp_dxf_roles';
let pendingDxf = null;
export async function petaAdminView(ctx) {
  setBar('Admin');
  const rows = await ctx.api.surfaces(true), bkey = await ctx.api.basemapKey().catch(() => '');
  return shell('#/admin/peta', `<h1>EOM dan desain</h1>
    <p class="lead">Unggah sekali di sini. HP tim mengunduh EOM dan desain yang aktif saat peta dibuka dan menyimpannya untuk dipakai tanpa sinyal; Server menyimpan 3 desain bulanan dan 1 EOM terbaru; yang lebih lama <b>terhapus otomatis</b> saat mengunggah yang baru, jadi simpan file aslinya. Desain final tetap ada sampai dihapus. Peta PDF diunduh anggota lewat tombol Unduh di Lapisan; server menyimpan 3 PDF terbaru.</p>
    <div class="row2" style="margin:12px 0">
      <label class="btn primary">Unggah desain (DXF)<input type="file" id="adm-dxf" data-change="adm-dxf" hidden></label>
      <label class="btn primary">Unggah EOM (XYZ dari MineScape)<input type="file" id="adm-eom" data-change="adm-eom" hidden></label>
      <label class="btn primary">Unggah peta PDF (GeoPDF)<input type="file" id="adm-pdf" data-change="adm-pdf" accept="application/pdf,.pdf" hidden></label>
    </div>
    <div id="adm-work"></div>
    <p class="msg" id="adm-msg" role="status"></p>
    <div class="tbl"><table class="t"><thead><tr><th scope="col">Jenis</th><th scope="col">Nama</th><th scope="col">Diunggah</th><th scope="col">Ukuran</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${{ eom: 'EOM', design: 'Desain bulanan', final: 'Desain final', pdf: 'Peta PDF' }[r.kind]}</td><td>${esc(r.name)}</td><td>${fmtTime(r.created_at)}</td><td>${r.meta?.bytes ? mbs(r.meta.bytes) : ''}</td>
      <td>${r.active ? '<span class="tag ok">Aktif</span>' : `<button class="btn small" data-act="surf-on" data-id="${r.id}">Aktifkan</button>`}</td>
      <td><button class="btn small danger" data-act="surf-del" data-id="${r.id}">Hapus</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Belum ada EOM atau desain</td></tr>'}
    </tbody></table></div>
    <h2 style="margin-top:28px">Basemap satelit (Esri)</h2>
    <p class="lead">${bkey ? `Key tersimpan, berakhiran <b class="mono">${esc(bkey.slice(-4))}</b>. Tempel key baru untuk mengganti.` : 'Tempel API key ArcGIS Location Platform dengan izin Basemaps saja. Setelah itu anggota bisa memilih Satelit di Lapisan.'}</p>
    <label class="field">API key<input id="bm-key" type="password" autocomplete="off" spellcheck="false"></label>
    <div class="btns"><button class="btn primary" data-act="bm-save">Simpan key</button>${bkey ? '<button class="btn danger" data-act="bm-del">Hapus key</button>' : ''}</div>
    <p class="msg" id="bm-msg" role="status"></p>`);
}
// newest kept on the server per kind; older ones go when a new one is up (final designs are never pruned)
const KEEP = { pdf: 3, design: 3, eom: 1 };
async function prune(ctx, kind) {
  const old = KEEP[kind] ? (await ctx.api.surfaces(true)).filter((r) => r.kind === kind).slice(KEEP[kind]) : []; // newest first
  for (const r of old) await ctx.api.removeSurface(r);
  return old.length ? `; ${old.length} yang lama dihapus` : '';
}
export const petaAdminChanges = {
  async 'adm-pdf'(ctx, el) {
    const file = el.files[0]; el.value = ''; if (!file) return;
    const out = $('adm-msg');
    try {
      const { parseGeoPdf } = await import('../pdfgeo.js');
      if (!parseGeoPdf(new Uint8Array(await file.arrayBuffer()))) throw new Error('PDF ini tidak punya georeferensi (bukan GeoPDF). Ekspor ulang dari QGIS sebagai GeoPDF.');
      if (file.size > 50 * 1048576) throw new Error(`PDF ${mbs(file.size)}, batas server 50 MB. Sederhanakan geometri saat ekspor dari QGIS.`);
      out.textContent = `Mengunggah ${mbs(file.size)}...`;
      await ctx.api.addSurface('pdf', file.name.replace(/\.pdf$/i, ''), { bytes: file.size }, file);
      toast(`Peta diunggah${await prune(ctx, 'pdf')}`); await ctx.render();
    } catch (e) { out.textContent = e.message || 'Gagal mengunggah peta'; }
  },
  async 'adm-dxf'(ctx, el) {
    const file = el.files[0]; el.value = ''; if (!file) return;
    const [{ parseDxf, swatch }, { ROLES, defaultRoles }] = await Promise.all([import('../dxf.js'), import('../design.js')]);
    let parsed;
    try { parsed = parseDxf(await file.text()); } catch (e) { $('adm-msg').textContent = e.message; return; }
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
    const roles = defaultRoles(parsed.colors, saved);
    pendingDxf = parsed;
    const colours = Object.keys(parsed.colors).sort((a, b) => parsed.colors[b] - parsed.colors[a]);
    $('adm-msg').textContent = '';
    $('adm-work').innerHTML = `<div class="card"><b>Arti tiap warna</b>
      <label class="field">Nama desain<input id="adm-dxf-name" value="${esc(file.name.replace(/\.dxf$/i, ''))}"></label>
      <label class="field">Jenis desain<select id="adm-dxf-kind"><option value="design">Bulanan</option><option value="final">Final / tahunan (batas akhir)</option></select></label>
      <table class="t"><tbody>${colours.map((c) => `<tr><td><span class="dot" style="background:${swatch(isNaN(c) ? c : Number(c))};width:16px;height:16px"></span> Warna ${esc(c)}</td><td>${parsed.colors[c]} garis/titik</td>
        <td><select data-colour="${esc(c)}" aria-label="Arti warna ${esc(c)}">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${roles[c] === k ? 'selected' : ''}>${r.label}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>
      <button class="btn primary" data-act="adm-dxf-up">Unggah desain ke semua HP</button></div>`;
  },
  async 'adm-eom'(ctx, el) {
    const file = el.files[0]; el.value = ''; if (!file) return;
    const out = $('adm-msg'); $('adm-work').innerHTML = '<div class="progress"><span></span></div>';
    try {
      const [{ buildEom }, { packEom }] = await Promise.all([import('../eomimport.js'), import('../surfacefile.js')]);
      out.textContent = `Memproses EOM (${mbs(file.size)})...`;
      const { meta, tiles } = await buildEom(file, { onProgress: (f) => { const b = document.querySelector('#adm-work .progress span'); if (b) b.style.width = `${Math.round(f * 100)}%`; out.textContent = `Memproses EOM: ${Math.round(f * 100)}%`; } });
      const blob = packEom(meta, tiles);
      out.textContent = `Mengunggah ${mbs(blob.size)}...`;
      await ctx.api.addSurface('eom', file.name.replace(/\.[^.]+$/, ''), { ...meta, tiles: tiles.length, bytes: blob.size }, blob);
      toast(`EOM diunggah${await prune(ctx, 'eom')}`); await ctx.render();
    } catch (e) { $('adm-work').innerHTML = ''; out.textContent = e.message || 'Gagal mengunggah EOM'; }
  },
};
export const petaAdminActions = {
  async 'adm-dxf-up'(ctx) {
    if (!pendingDxf) return;
    const [{ buildDesign }, { packDesign }] = await Promise.all([import('../design.js'), import('../surfacefile.js')]);
    const roles = {}; document.querySelectorAll('#adm-work [data-colour]').forEach((s) => { roles[s.dataset.colour] = s.value; });
    const name = $('adm-dxf-name').value.trim() || 'Desain';
    const design = buildDesign(pendingDxf, roles, name);
    if (!design.lines.length) { $('adm-msg').textContent = 'Semua warna diabaikan. Pilih minimal satu warna.'; return; }
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
    localStorage.setItem(DXF_ROLES, JSON.stringify({ ...saved, ...roles }));
    try {
      const blob = await packDesign({ roles, design });
      $('adm-msg').textContent = `Mengunggah ${mbs(blob.size)}...`;
      const kind = $('adm-dxf-kind').value; await ctx.api.addSurface(kind, name, { lines: design.lines.length, bytes: blob.size }, blob);
      pendingDxf = null; toast(`Desain diunggah${await prune(ctx, kind)}`); await ctx.render();
    } catch (e) { $('adm-msg').textContent = e.message || 'Gagal mengunggah desain'; }
  },
  async 'bm-save'(ctx) {
    const k = $('bm-key').value.trim(), out = $('bm-msg');
    if (!k) { out.textContent = 'Tempel key dulu.'; return; }
    out.textContent = 'Menghubungi Esri...';
    try {
      const { testKey } = await import('../basemap.js');
      if (!(await testKey(k))) { out.textContent = 'Key ditolak Esri. Pastikan key masih berlaku dan izin Basemaps dicentang.'; return; }
      await ctx.api.setBasemapKey(k); toast('Key basemap tersimpan'); await ctx.render();
    } catch (e) { out.textContent = e instanceof TypeError ? 'Esri tidak bisa dihubungi. Cek sinyal, lalu pastikan key tersalin utuh.' : `Gagal menyimpan: ${e.message}`; }
  },
  async 'bm-del'(ctx) {
    if (!confirm('Hapus key basemap? Satelit tidak tampil lagi di HP tim.')) return;
    await ctx.api.setBasemapKey(''); toast('Key dihapus'); await ctx.render();
  },
  async 'surf-on'(ctx, el) { await ctx.api.activateSurface(el.dataset.id); toast('Diaktifkan'); await ctx.render(); },
  async 'surf-del'(ctx, el) {
    const row = (await ctx.api.surfaces(true)).find((r) => r.id === el.dataset.id);
    if (!row || !confirm(`Hapus ${row.kind === 'eom' ? 'EOM' : 'desain'} "${row.name}"? HP tim akan membuangnya saat peta dibuka.`)) return;
    await ctx.api.removeSurface(row); toast('Dihapus'); await ctx.render();
  },
  logout: anggotaActions.logout,
};

// ---------- instruments ----------
export async function instrumenView(ctx) { setBar('Admin'); const { instrumenAdminHtml } = await import('./instrumen.js'); return shell('#/admin/instrumen', await instrumenAdminHtml(ctx)); }
