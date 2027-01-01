import { $, esc, setBar, toast, ask, today, fmtTime, copyText, PITS, READONLY } from '../ui.js';
import { badge, icon } from '../icons.js';
import { TYPE_COLORS, polygonArea } from '../maplayers.js';
import { isOutline, limitRings, clipSurface, clipDesign, knownRows, boxOf, OUTSIDE } from '../pitlimit.js';
import { KIND_COLOR } from './instrumen.js';
import { buildBackup } from '../backup.js';
import { download } from '../export.js';
import { isWeb } from '../offline.js';

const ROLES = [['supervisor', 'Supervisor'], ['anggota', 'Anggota'], ['tamu', 'Tamu (hanya lihat)'], ['kantor', 'Kantor (lihat dan ekspor)']];
const roleLabel = (r) => (r === 'admin' ? 'Admin' : ROLES.find((x) => x[0] === r)?.[1] || r);
const pitLabel = (p) => (p?.length ? p.join(', ') : 'Semua');

export const ADMIN_PAGES = [['#/admin', 'Anggota'], ['#/admin/jenis', 'Jenis dan izin'], ['#/admin/peta', 'EOM, desain, peta'], ['#/admin/instrumen', 'Instrumen'], ['#/admin/riwayat', 'Riwayat hapus']];
function shell(active, body) {
  return `<div class="admin">
    <nav class="side" aria-label="Halaman admin">${ADMIN_PAGES.map(([h, t]) => `<a href="${h}"${h === active ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <section class="admin-main">${body}</section></div>`;
}

// ---------- sign in ----------
export function masukView() {
  setBar('Masuk admin', '#/kode');
  return `<div class="narrow"><h1>Masuk admin</h1>
    <label class="field">Email<input id="email" type="email" autocomplete="username"></label>
    <label class="field">Password<input id="pw" type="password" autocomplete="current-password" enterkeyhint="go" data-enter="login"></label>
    <button type="button" class="btn primary big-btn" data-act="login">Masuk</button><p class="msg bad" id="msg" role="alert"></p>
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
      ctx.setMe(me); await ctx.types(); ctx.go('#/');
    } catch (e) { $('msg').textContent = e.code === 'offline' ? 'Tidak ada sinyal. Coba lagi saat ada internet.' : 'Email atau password salah.'; }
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
    const mc = codes.filter((c) => c.member_id === m.id), devs = mc.flatMap((c) => c.devices), last = devs.map((d) => d.last_seen).sort().pop(), name = esc(m.name);
    return `<li class="mem" data-member="${m.id}">
      <div class="m-name"><b>${name}</b><small>${devs.length ? `${devs.length} perangkat, sinkron ${fmtTime(last)}` : 'Belum pernah masuk'}</small></div>
      <label><span class="cap">Peran</span><select data-change="role" data-id="${m.id}" aria-label="Peran ${name}">${ROLES.map(([v, t]) => `<option value="${v}"${v === m.role ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label><span class="cap">Akses pit</span><select data-change="pit" data-id="${m.id}" aria-label="Akses pit ${name}">${['Semua', ...PITS].map((p) => `<option${pitLabel(m.pits) === p ? ' selected' : ''}>${p}</option>`).join('')}</select></label>
      <div class="m-code"><span class="cap">Username atau kode</span>${mc.map((c) => `<span class="code${c.active ? '' : ' off'}">${esc(c.code)}${c.has_password ? '<small>pakai password</small>' : ''}${c.active ? '' : '<small>nonaktif</small>'}</span>${c.active && !c.has_password && READONLY.includes(m.role) ? `<button type="button" class="btn small" data-act="link" data-code="${esc(c.code)}">Salin link</button>` : ''}`).join('') || `<button type="button" class="btn small primary" data-act="issue" data-id="${m.id}">Buat kode</button>`}</div>
      <button type="button" class="ib" data-act="row-open" aria-expanded="false" aria-label="Atur ${name}">${icon('more')}</button>
      <div class="m-panel">${mc.map((c) => `<div><span class="code${c.active ? '' : ' off'}">${esc(c.code)}</span><span class="btns">${c.active ? `<button type="button" class="btn small" data-act="code-pw" data-code="${esc(c.code)}">${c.has_password ? 'Ganti password' : 'Beri password'}</button><button type="button" class="btn small" data-act="revoke" data-code="${esc(c.code)}">Nonaktifkan</button>` : ''}<button type="button" class="btn small danger" data-act="code-del" data-code="${esc(c.code)}">Hapus</button></span></div>`).join('')}
        <div class="btns">${mc.some((c) => c.active) ? `<button type="button" class="btn small" data-act="replace" data-id="${m.id}">Ganti kode</button>` : mc.length ? `<button type="button" class="btn small" data-act="issue" data-id="${m.id}">Buat kode</button>` : ''}<button type="button" class="btn small danger" data-act="member-del" data-id="${m.id}" data-name="${name}">Hapus anggota</button></div></div></li>`;
  }).join('');
  return shell('#/admin', `<div class="head"><div><h1>Anggota</h1><p class="lead">Username atau kode cukup dimasukkan sekali di HP anggota. Tamu hanya melihat, Kantor melihat dan mengekspor. <b>Salin link</b> membuka Live tanpa login, jadi siapa pun yang mendapat link itu bisa melihat datanya.</p></div><button type="button" class="btn" data-act="backup">${icon('down', 18)}Unduh cadangan</button></div>
    <div class="addrow"><input id="new-name" placeholder="Nama anggota baru" aria-label="Nama anggota baru" autocomplete="off">
      <select id="new-role" aria-label="Peran">${ROLES.map(([v, t]) => `<option value="${v}"${v === 'anggota' ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <select id="new-pit" aria-label="Akses pit">${['Semua', ...PITS].map((p) => `<option value="${p}">${p === 'Semua' ? 'Semua pit' : `Pit ${p}`}</option>`).join('')}</select>
      <button type="button" class="btn primary" data-act="add">Tambah anggota</button></div>
    <ul class="list members">${rows || '<li class="empty">Belum ada anggota. Tambah nama di atas, lalu buatkan kodenya.</li>'}</ul>`);
}
const pitsOf = (v) => (v === 'Semua' ? null : [v]);
// '' = random code, null = cancelled
const askCode = () => ask('Username atau kode baru', { text: 'Minimal 3 huruf atau angka. Yang pendek mudah ditebak, jadi beri password kalau perlu.', label: 'Kosongkan untuk kode acak', value: '', ok: 'Buat' });
export const anggotaActions = {
  'row-open'(ctx, el) { const on = el.closest('li').classList.toggle('open'); el.setAttribute('aria-expanded', String(on)); },
  async add(ctx) {
    const name = $('new-name').value.trim(); if (!name) return toast('Isi nama anggota');
    await ctx.api.createMember(name, $('new-role').value, pitsOf($('new-pit').value)); ctx.render();
  },
  async issue(ctx, el) {
    const chosen = await askCode(); if (chosen === null) return;
    try { const c = await ctx.api.issueCode(el.dataset.id, chosen); toast(`Kode baru ${c}`); ctx.render(); } catch (e) { toast(e.message); }
  },
  // from the APK too the link must lead to the web
  link(ctx, el) { return copyText(`${isWeb() ? location.href.split('#')[0] : 'https://muslimsyaban.github.io/mosz-map/'}#/buka/${el.dataset.code}`); },
  async replace(ctx, el) {
    if (!(await ask('Ganti kode?', { text: 'Kode lama dinonaktifkan, dan perangkat yang memakainya harus masuk lagi dengan kode baru.', ok: 'Lanjut' }))) return;
    const chosen = await askCode(); if (chosen === null) return;
    const old = (await ctx.api.codes()).filter((x) => x.member_id === el.dataset.id && x.active);
    let c; try { c = await ctx.api.issueCode(el.dataset.id, chosen); } catch (e) { return toast(e.message); } // the old code stays if the new one is refused
    for (const o of old) await ctx.api.revokeCode(o.code);
    toast(`Kode baru ${c}`); ctx.render();
  },
  async 'code-pw'(ctx, el) {
    const pw = await ask(`Password untuk ${el.dataset.code}`, { text: 'HP yang sudah masuk tidak terpengaruh.', label: 'Minimal 4 karakter, kosongkan untuk tanpa password', value: '', ok: 'Simpan' }); if (pw === null) return;
    try { await ctx.api.setCodePassword(el.dataset.code, pw); toast(pw ? 'Password disimpan' : 'Tanpa password'); ctx.render(); } catch (e) { toast(e.message); }
  },
  async 'code-del'(ctx, el) {
    if (!(await ask(`Hapus ${el.dataset.code}?`, { text: 'HP yang memakainya keluar, dan nama ini bisa dipakai lagi. Anggotanya tetap ada.', ok: 'Hapus', danger: true }))) return;
    try { await ctx.api.deleteCode(el.dataset.code); toast(`${el.dataset.code} dihapus`); ctx.render(); } catch (e) { toast(e.message); }
  },
  async 'member-del'(ctx, el) {
    if (!(await ask(`Hapus anggota ${el.dataset.name}?`, { text: 'Semua username dan kodenya ikut terhapus. Titik dan garis yang sudah dibuatnya tetap ada.', ok: 'Hapus', danger: true }))) return;
    try { await ctx.api.deleteMember(el.dataset.id); toast(`${el.dataset.name} dihapus`); ctx.render(); } catch (e) { toast(e.message); }
  },
  async revoke(ctx, el) { if (!(await ask(`Nonaktifkan ${el.dataset.code}?`, { text: 'Perangkat yang memakainya berhenti sinkron.', ok: 'Nonaktifkan', danger: true }))) return; await ctx.api.revokeCode(el.dataset.code); ctx.render(); },
  async backup(ctx, el) {
    const label = el.innerHTML; let zip, old = []; el.disabled = true; el.textContent = 'Menyiapkan cadangan...';
    try {
      await ctx.sync(); await ctx.photosNow().catch(() => {}); // read from the server below, so what was typed on this phone goes there first
      const [members, codes, permissions, features, history, instruments, readings, rainfall] = await Promise.all([ctx.api.members(), ctx.api.codes(), ctx.api.permissions(), ctx.api.features({ includeDeleted: true }), ctx.api.history(), ctx.api.instruments(), ctx.api.readings(), ctx.api.rainfall()]);
      const left = ctx.outbox.pending().length + ctx.outbox.denied().length + ctx.readq.all().length + ctx.photoq.all().length;
      if (left && !(await ask(`${left} data di HP ini belum terkirim`, { text: 'Cadangan diambil dari server, jadi data itu belum ikut. Lihat di Status kirim.', ok: 'Unduh tanpa itu' }))) return;
      const there = await ctx.api.photos().catch((e) => { if (e.code === 'oldserver') return []; throw e; }), photos = [], of = (p) => features.find((f) => f.id === p.name.split('/')[1]); // photos of urgent points, sent by the phones
      for (const p of there) { el.textContent = `Mengambil foto ${photos.length + 1} dari ${there.length}...`; photos.push({ path: p.name, point: of(p), data: await (await ctx.api.photo(p.name)).arrayBuffer() }); }
      zip = await buildBackup({ workspace: { id: ctx.me.workspace_id }, members, codes, permissions, features, history, instruments, readings, rainfall, photos });
      old = there.filter((p) => Date.now() - Date.parse(p.at) > 7 * 86400000 && !of(p)?.attrs?.prioritas).slice(0, 1000);
    } finally { el.disabled = false; el.innerHTML = label; }
    await download(`cadangan-${today()}.zip`, new Blob([zip], { type: 'application/zip' }));
    // agreed on 25 Dec 2026: about a week on the server, then into the archive. Never by itself: first the file must be safe
    if (old.length && await ask(`Hapus ${old.length} foto lama dari server?`, { text: 'Umurnya lebih dari 7 hari dan titiknya bukan prioritas lagi. Semuanya sudah ada di cadangan yang baru diunduh, di folder foto. Pastikan filenya sudah tersimpan.', ok: 'Hapus', no: 'Biarkan', danger: true })) toast(`${await ctx.api.removePhotos(old.map((p) => p.name))} foto dihapus dari server`);
  },
};
export const anggotaChanges = {
  async role(ctx, el) { const m = (await ctx.api.members()).find((x) => x.id === el.dataset.id); await ctx.api.updateMember(m.id, { ...m, role: el.value }); toast('Peran disimpan'); ctx.render(); },
  async pit(ctx, el) { const m = (await ctx.api.members()).find((x) => x.id === el.dataset.id); await ctx.api.updateMember(m.id, { ...m, pits: pitsOf(el.value) }); toast('Akses pit disimpan'); },
};

// ---------- type permissions ----------
const DEFAULT = (role, cat) => ['supervisor'].includes(role) || (cat === 'dasar');
export async function jenisView(ctx) {
  setBar('Admin');
  const [members, perms, types] = await Promise.all([ctx.api.members(), ctx.api.permissions(), ctx.types()]);
  const ms = members.filter((m) => m.role !== 'admin' && m.active);
  const eff = (m, t) => perms.find((p) => p.member_id === m.id && p.type_code === t.code)?.can_view ?? DEFAULT(m.role, t.category);
  const row = (t) => `<tr><th scope="row"><span class="idc">${badge(t.code, KIND_COLOR[t.code] || TYPE_COLORS[t.code] || '#4b5f6b', t.kind === 'instrumen')}<span>${esc(t.label)}</span></span></th>
    ${ms.map((m) => `<td class="c"><input type="checkbox" data-change="perm" data-id="${m.id}" data-role="${m.role}" data-type="${t.code}" data-name="${esc(m.name)}" aria-label="${esc(t.label)} untuk ${esc(m.name)}"${eff(m, t) ? ' checked' : ''}></td>`).join('')}</tr>`;
  const part = (title, list) => `<tr class="part"><th scope="colgroup" colspan="${ms.length + 1}">${title}</th></tr>${list.map(row).join('')}`;
  return shell('#/admin/jenis', `<h1>Jenis dan izin</h1>
    <p class="lead">Centang siapa yang melihat dan boleh mengisi. Yang dicentang untuk instrumen juga bisa menambah instrumen baru dari lapangan. Untuk Tamu dan Kantor, centang berarti hanya melihat.</p>
    <div class="tbl"><table class="t perms"><thead><tr><th scope="col">Jenis</th>${ms.map((m) => `<th scope="col" class="c">${esc(m.name)}<small>${roleLabel(m.role)}</small></th>`).join('')}</tr></thead><tbody>${part('Dasar: semua anggota, kecuali dimatikan', types.filter((t) => t.category === 'dasar'))}${part('Khusus: hanya yang dicentang', types.filter((t) => t.category !== 'dasar'))}</tbody></table></div>`);
}
export const jenisChanges = {
  async perm(ctx, el) {
    const write = el.checked && ['anggota', 'supervisor'].includes(el.dataset.role);
    await ctx.api.setPermission(el.dataset.id, el.dataset.type, el.checked, write); toast(`${el.dataset.name}: izin ${el.checked ? 'dinyalakan' : 'dimatikan'}`);
  },
};

// ---------- deleted points ----------
export async function riwayatView(ctx) {
  setBar('Admin');
  const [feats, members, types] = await Promise.all([ctx.api.features({ includeDeleted: true }), ctx.api.members(), ctx.types()]);
  const del = feats.filter((f) => f.deleted);
  const who = (id) => members.find((m) => m.id === id)?.name || '-';
  const label = (c) => types.find((t) => t.code === c)?.label || c;
  return shell('#/admin/riwayat', `<h1>Riwayat hapus</h1><p class="lead">Titik dan garis yang dihapus anggota. Semuanya bisa dipulihkan.</p>
    <ul class="list rows">${del.map((f) => `<li>${badge(f.type_code, TYPE_COLORS[f.type_code] || '#4b5f6b')}<div><b>${esc(f.name)}</b> ${esc(label(f.type_code))}, ${esc(f.pit || '')}<small>Dihapus ${esc(who(f.updated_by))}, ${fmtTime(f.updated_at)}</small></div><button class="btn small" data-act="restore" data-id="${f.id}">Pulihkan</button></li>`).join('') || '<li class="empty">Tidak ada yang dihapus</li>'}</ul>`);
}
export const riwayatActions = {
  async restore(ctx, el) { await ctx.api.restore(el.dataset.id); toast('Dipulihkan'); ctx.render(); },
};

// ---------- EOM and design for every phone ----------
const mbs = (n) => `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;
const DXF_ROLES = 'gp_dxf_roles';
const say = (text) => { const m = $('adm-msg'); if (m) m.textContent = text; }; // looked up each time: another upload may have drawn the page again meanwhile
let pendingDxf = null; // [{ name, parsed }]
// the pits without a limit of their own: what lies there is cut away as soon as another pit has one
const barePits = (used) => PITS.filter((p) => !used.some((f) => f.pit === p)).join(' dan ');
const limitRow = (f, pit, act) => `<tr><th scope="row">${esc(pit)}<small>${esc(f.name || 'Belum bernama')}, ${(polygonArea(f.geom.coordinates) / 10000).toFixed(1).replace('.', ',')} ha</small></th><td class="c"><input type="checkbox" data-change="limit" data-id="${esc(f.id)}" ${f.attrs?.batas_pit ? 'checked' : ''} aria-label="Pakai ${esc(f.name || 'batas baru')} sebagai batas pit"></td>${act}</tr>`;
export async function petaAdminView(ctx) {
  setBar('Admin');
  const [rows, bkey] = await Promise.all([ctx.api.surfaces(true), ctx.api.basemapKey().catch(() => ''), ctx.featureCache.all().catch(() => {})]); // the last: the team's outlines
  const areas = knownRows(ctx).filter(isOutline), used = areas.filter((f) => f.attrs?.batas_pit), on = used.length, bare = barePits(used);
  // cut to one pit before the limit of the other was drawn: that half is gone from the file
  const lacks = (r, f) => { const a = r.meta?.bbox, b = boxOf(f.geom.coordinates); return String(f.updated_at || '9') > r.created_at && !(a && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]); };
  const cuts = (r) => used.filter((f) => !r.meta?.pit || !f.pit || f.pit === r.meta.pit); // an EOM of one pit is cut by the limits of that pit only
  const short = rows.filter((r) => r.active && r.kind !== 'pdf' && cuts(r).some((f) => lacks(r, f)) && cuts(r).some((f) => String(f.updated_at) < r.created_at)), late = [...new Set(used.filter((f) => short.some((r) => cuts(r).includes(f) && lacks(r, f))).map((f) => f.pit))].join(' dan ');
  return shell('#/admin/peta', `<h1>EOM, desain, peta</h1>
    <p class="lead">Unggah sekali di sini, HP tim mengunduhnya saat peta dibuka dan memakainya tanpa sinyal. Peta PDF diunduh sendiri oleh anggota dari Lapisan.</p>
    <p class="note">Server menyimpan 3 desain bulanan, 3 peta PDF, dan 1 EOM terbaru untuk tiap pit. Yang lebih lama terhapus otomatis saat mengunggah yang baru, jadi simpan file aslinya. Desain final tetap ada sampai dihapus.</p>
    <h2>Batas pit</h2>
    <p class="lead">EOM dan desain dipotong di batas tiap pit supaya ringan di HP. ${on ? 'Peta PDF tidak ikut dipotong.' : 'Selama belum ada batas, semuanya dipakai utuh.'}</p>
    ${on && bare ? `<p class="note">${bare} belum punya batas, jadi desain di sana ikut terbuang dan EOM-nya dipakai utuh. Gambar dulu batasnya sebelum mengunggah.</p>` : ''}
    ${short.length ? `<p class="note" id="short">${esc(short.map((r) => r.name).join(', '))} dipotong sebelum batas ${late} ada, jadi bagian itu hilang di sana. Unggah lagi berkas aslinya.</p>` : ''}
    <div class="tbl"><table class="t" id="limits"><thead><tr><th scope="col">Pit</th><th scope="col" class="c">Dipakai</th><th scope="col"><span class="vh">Tindakan</span></th></tr></thead><tbody>
      ${PITS.map((pit) => { const l = areas.filter((f) => f.pit === pit), go = `<td class="act"><a class="btn small" href="#/garis?type=batas&limit=${pit}">${l.length ? 'Gambar ulang' : 'Gambar'}</a></td>`; return l.map((f, k) => limitRow(f, pit, k ? '<td></td>' : go)).join('') || `<tr><th scope="row">${pit}<small>Belum ada batas</small></th><td></td>${go}</tr>`; }).join('')}
      ${areas.filter((f) => !PITS.includes(f.pit)).map((f) => limitRow(f, f.pit || '–', '<td></td>')).join('')}</tbody></table></div>
    ${on && rows.some((r) => r.kind !== 'pdf') ? '<div class="btns"><button class="btn" data-act="recut">Potong yang sudah diunggah</button></div>' : ''}
    <h2>Unggah</h2>
    <div class="btns">
      <label class="btn">Unggah desain (DXF, bisa beberapa)<input type="file" id="adm-dxf" data-change="adm-dxf" multiple hidden></label>
      <label class="btn">Unggah folder desain<input type="file" id="adm-dxf-dir" data-change="adm-dxf" webkitdirectory hidden></label>
      ${PITS.map((p) => `<label class="btn">Unggah EOM ${p} (XYZ/DXF)<input type="file" id="adm-eom-${p.toLowerCase()}" data-change="adm-eom" data-pit="${p}" hidden></label>`).join('')}
      <label class="btn">Unggah peta PDF (GeoPDF)<input type="file" id="adm-pdf" data-change="adm-pdf" accept="application/pdf,.pdf" hidden></label>
    </div>
    <div id="adm-work"></div>
    <p class="msg" id="adm-msg" role="status"></p>
    <div class="tbl"><table class="t"><thead><tr><th scope="col">Jenis</th><th scope="col">Nama</th><th scope="col">Diunggah</th><th scope="col">Ukuran</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${{ eom: `EOM ${esc(r.meta?.pit || '')}`, design: 'Desain bulanan', final: 'Desain final', pdf: 'Peta PDF' }[r.kind]}</td><td>${esc(r.name)}</td><td>${fmtTime(r.created_at)}</td><td>${r.meta?.bytes ? mbs(r.meta.bytes) : ''}</td>
      <td>${r.active ? '<span class="tag ok">Aktif</span>' : `<button class="btn small" data-act="surf-on" data-id="${r.id}">Aktifkan</button>`}</td>
      <td><button class="btn small danger" data-act="surf-del" data-id="${r.id}">Hapus</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Belum ada EOM atau desain</td></tr>'}
    </tbody></table></div>
    <h2>Latar satelit (Esri)</h2>
    <p class="lead">${bkey ? `Key tersimpan, berakhiran <b class="mono">${esc(bkey.slice(-4))}</b>. Tempel key baru untuk mengganti.` : 'Tempel API key ArcGIS Location Platform dengan izin Basemaps saja. Setelah itu anggota bisa memilih Satelit di Lapisan.'}</p>
    <label class="field">API key<input id="bm-key" type="password" autocomplete="off" spellcheck="false"></label>
    <div class="btns"><button class="btn primary" data-act="bm-save">Simpan key</button>${bkey ? '<button class="btn danger" data-act="bm-del">Hapus key</button>' : ''}</div>
    <p class="msg" id="bm-msg" role="status"></p>`);
}
// newest kept on the server per kind; older ones go when a new one is up (final designs are never pruned)
const KEEP = { pdf: 3, design: 3 };
// one EOM per pit; one from before the pits were apart stays until both have their own. Rows: newest first
const oldEoms = (rows) => rows.filter((r, i) => (r.meta?.pit ? rows.findIndex((x) => x.meta?.pit === r.meta.pit) !== i : PITS.every((p) => rows.some((x) => x.meta?.pit === p)) || rows.findIndex((x) => !x.meta?.pit) !== i));
async function prune(ctx, kind) {
  const rows = (await ctx.api.surfaces(true)).filter((r) => r.kind === kind), old = kind === 'eom' ? oldEoms(rows) : rows.slice(KEEP[kind] ?? rows.length);
  for (const r of old) await ctx.api.removeSurface(r);
  return old.length ? `; ${old.length} yang lama dihapus` : '';
}
export const petaAdminChanges = {
  async limit(ctx, el) {
    const f = knownRows(ctx).find((x) => x.id === el.dataset.id), attrs = { ...f.attrs, batas_pit: el.checked }; if (!el.checked) delete attrs.batas_pit;
    ctx.outbox.add({ ...f, attrs }); await ctx.sync(); await ctx.render();
  },
  async 'adm-pdf'(ctx, el) {
    const file = el.files[0]; el.value = ''; if (!file) return;
    try {
      const { parseGeoPdf } = await import('../pdfgeo.js');
      if (!parseGeoPdf(new Uint8Array(await file.arrayBuffer()))) throw new Error('PDF ini tidak punya georeferensi (bukan GeoPDF). Ekspor ulang dari QGIS sebagai GeoPDF.');
      if (file.size > 50 * 1048576) throw new Error(`PDF ${mbs(file.size)}, batas server 50 MB. Sederhanakan geometri saat ekspor dari QGIS.`);
      say(`Mengunggah ${mbs(file.size)}...`);
      await upload(ctx, 'pdf', file.name.replace(/\.pdf$/i, ''), { bytes: file.size }, file);
      const said = `Peta diunggah${await prune(ctx, 'pdf')}`; await ctx.render(); toast(said); // said last: a file picked while the page is redrawn would be lost
    } catch (e) { say(e.message || 'Gagal mengunggah peta'); }
  },
  async 'adm-dxf'(ctx, el) {
    const all = [...el.files], dir = el.id === 'adm-dxf-dir'; el.value = ''; if (!all.length) return;
    // a folder brings everything that is in it; by name, so that the last month goes up last and counts as the newest
    const files = (dir || all.length > 1 ? all.filter((f) => /\.dxf$/i.test(f.name)) : all).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true })), dgn = all.filter((f) => /\.dgn$/i.test(f.name)).length;
    $('adm-work').innerHTML = ''; pendingDxf = null;
    const unread = dgn ? ` ${dgn} file DGN tidak ikut, ekspor dulu sebagai DXF.` : '';
    if (!files.length || /\.dgn$/i.test(files[0].name)) return say(`Tidak ada file DXF yang dipilih.${unread}`);
    const [{ parseDxf, swatch }, { ROLES, defaultRoles }] = await Promise.all([import('../dxf.js'), import('../design.js')]);
    const read = [], failed = [], colors = {};
    for (const f of files) {
      if (files.length > 1) { say(`Membaca ${f.name}...`); await new Promise((r) => setTimeout(r)); }
      try { const parsed = parseDxf(await f.text()); read.push({ name: f.name.replace(/\.dxf$/i, ''), parsed }); for (const [c, k] of Object.entries(parsed.colors)) colors[c] = (colors[c] || 0) + k; } catch (e) { failed.push(files.length > 1 ? `${f.name}: ${e.message}` : e.message); }
    }
    say(`${failed.join(' ')}${unread}`.trim()); if (!read.length) return;
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
    const roles = defaultRoles(colors, saved), many = read.length > 1;
    pendingDxf = read;
    const colours = Object.keys(colors).sort((a, b) => colors[b] - colors[a]);
    $('adm-work').innerHTML = `<div class="panel"><h2>${many ? `${read.length} file desain` : 'Arti tiap warna'}</h2>
      ${many ? `<p class="lead" id="adm-dxf-files">${read.map((r) => esc(r.name)).join(', ')}</p>
      <label class="field">Simpan sebagai<select id="adm-dxf-as"><option value="each">Desain sendiri-sendiri, nama ikut file</option><option value="one">Satu desain, semua file digabung</option></select></label>` : ''}
      <label class="field">${many ? 'Nama kalau digabung' : 'Nama desain'}<input id="adm-dxf-name" value="${esc((dir && many && all[0].webkitRelativePath?.split('/')[0]) || read[0].name)}"></label>
      <label class="field">Jenis desain<select id="adm-dxf-kind"><option value="design">Bulanan</option><option value="final">Final / tahunan (batas akhir)</option></select></label>
      <table class="t"><tbody>${colours.map((c) => `<tr><td><span class="dot" style="background:${swatch(isNaN(c) ? c : Number(c))};width:16px;height:16px"></span> Warna ${esc(c)}</td><td>${colors[c]} garis/titik</td>
        <td><select data-colour="${esc(c)}" aria-label="Arti warna ${esc(c)}">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${roles[c] === k ? 'selected' : ''}>${r.label}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>
      <button class="btn primary" data-act="adm-dxf-up">Unggah desain ke semua HP</button></div>`;
  },
  async 'adm-eom'(ctx, el) {
    const file = el.files[0], { pit } = el.dataset; el.value = ''; if (!file) return;
    $('adm-work').innerHTML = '<div class="progress"><span></span></div>';
    try {
      const [{ buildEom }, { packEom }] = await Promise.all([import('../eomimport.js'), import('../surfacefile.js')]);
      say(`Memproses EOM (${mbs(file.size)})...`);
      const { meta, tiles } = await buildEom(file, { rings: limitRings(knownRows(ctx), pit), onProgress: (f) => { const b = document.querySelector('#adm-work .progress span'); if (b) b.style.width = `${Math.round(f * 100)}%`; say(`Memproses EOM: ${Math.round(f * 100)}%`); } });
      meta.pit = pit; const blob = packEom(meta, tiles), before = (await ctx.api.surfaces()).filter((r) => r.kind === 'eom' && r.meta?.pit !== pit);
      say(`Mengunggah ${mbs(blob.size)}...`);
      await upload(ctx, 'eom', file.name.replace(/\.[^.]+$/, ''), { ...meta, tiles: tiles.length, bytes: blob.size }, blob);
      const now = await ctx.api.surfaces(), lost = before.find((r) => !now.some((x) => x.id === r.id));
      if (lost) { await ctx.api.activateSurface(lost.id); await ctx.api.removeSurface(now.find((r) => r.kind === 'eom' && r.meta?.pit === pit)); throw new Error(`Server belum diperbarui, jadi EOM ${pit} akan menggusur ${lost.name}. Jalankan file SQL terbaru, lalu unggah lagi. Tidak ada yang berubah.`); } // the older rule keeps one EOM in all
      const said = `EOM ${pit} diunggah${await prune(ctx, 'eom')}`; await ctx.render(); toast(said); // said last: a file picked while the page is redrawn would be lost
    } catch (e) { if ($('adm-work')) $('adm-work').innerHTML = ''; say(e.message || 'Gagal mengunggah EOM'); }
  },
};
async function upload(ctx, kind, name, meta, blob) { await ctx.api.addSurface(kind, name, meta, blob); ctx.sentLog.add({ kind: 'file', row: { kind, name, bytes: blob.size } }); }
export const petaAdminActions = {
  // the files on the server, cut to the limits: the new one goes up before the old one goes
  async recut(ctx) {
    const bare = barePits(knownRows(ctx).filter((f) => isOutline(f) && f.attrs?.batas_pit));
    if (!(await ask('Potong EOM dan desain yang sudah diunggah?', { text: `${bare ? `${bare} belum punya batas, jadi datanya di sana ikut hilang. ` : ''}Bagian di luar batas pit hilang dari server. Kalau nanti batasnya diperbesar, unggah lagi file aslinya.`, ok: 'Potong' }))) return;
    const skipped = []; let before = 0, after = 0;
    try {
      const [{ unpackTile, packTile }, sf] = await Promise.all([import('../eom.js'), import('../surfacefile.js')]);
      const rows = (await ctx.api.surfaces(true)).filter((r) => r.kind !== 'pdf' && r.active).reverse(); // oldest first: the order of the months stays
      for (const r of rows) {
        say(`Memotong ${r.name}...`); const rings = limitRings(knownRows(ctx), r.meta?.pit); if (!rings.length) continue; // its pit has no limit: it stays whole
        const bytes = await ctx.api.downloadSurface(r); let blob, meta;
        if (r.kind === 'eom') {
          const f = sf.unpackEom(bytes), tiles = new Map(); for (const [k, b] of f.tiles) tiles.set(k, await unpackTile(b));
          const c = clipSurface({ tiles, bbox: f.meta.bbox }, rings), packed = []; for (const [k, t] of c.tiles) packed.push([k, await packTile(t)]);
          if (packed.length) { const m = { ...f.meta, bbox: c.bbox }; blob = sf.packEom(m, packed); meta = { ...m, tiles: packed.length }; }
        } else {
          const x = await sf.unpackDesign(bytes), design = clipDesign(x.design, rings);
          if (design.lines.length) { blob = await sf.packDesign({ ...x, design }); meta = { lines: design.lines.length, bbox: design.bbox }; }
        }
        if (!blob) { skipped.push(r.name); continue; } // wholly outside: never replaced by an empty file
        await upload(ctx, r.kind, r.name, { ...meta, bytes: blob.size }, blob); await ctx.api.removeSurface(r);
        before += bytes.byteLength; after += blob.size;
      }
      await ctx.render(); $('adm-msg').textContent = `${after ? `Selesai: ${mbs(before)} menjadi ${mbs(after)}. HP tim mengunduhnya saat peta dibuka.` : ''}${skipped.length ? ` Di luar batas pit, tidak diubah: ${skipped.join(', ')}.` : ''}`;
    } catch (e) { await ctx.render(); $('adm-msg').textContent = `Berhenti di tengah: ${e.message || 'server tidak bisa dihubungi'}. Yang belum terpotong tetap utuh, tekan Potong lagi.`; }
  },
  async 'adm-dxf-up'(ctx) {
    if (!pendingDxf) return;
    const [{ buildDesign }, { packDesign }] = await Promise.all([import('../design.js'), import('../surfacefile.js')]);
    const roles = {}; document.querySelectorAll('#adm-work [data-colour]').forEach((s) => { roles[s.dataset.colour] = s.value; });
    const name = $('adm-dxf-name').value.trim() || 'Desain', kind = $('adm-dxf-kind').value, one = $('adm-dxf-as')?.value === 'one', rings = limitRings(knownRows(ctx)), skipped = [], ready = [];
    const items = one ? [{ name, parsed: { lines: pendingDxf.flatMap((x) => x.parsed.lines), points: pendingDxf.flatMap((x) => x.parsed.points) } }] : pendingDxf.length === 1 ? [{ ...pendingDxf[0], name }] : pendingDxf;
    if (kind === 'design' && items.length > KEEP.design) return say(`Server hanya menyimpan ${KEEP.design} desain bulanan, sedangkan ini ${items.length}. Pilih "Satu desain, semua file digabung", atau jenis Final.`);
    let some = false;
    for (const x of items) { const whole = buildDesign(x.parsed, roles, x.name), design = clipDesign(whole, rings); some ||= whole.lines.length > 0; if (design.lines.length) ready.push({ x, design }); else skipped.push(x.name); }
    if (!ready.length) return say(some ? OUTSIDE : 'Semua warna diabaikan. Pilih minimal satu warna.');
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DXF_ROLES)) || {}; } catch { /* first time */ }
    localStorage.setItem(DXF_ROLES, JSON.stringify({ ...saved, ...roles }));
    try {
      for (const [i, { x, design }] of ready.entries()) {
        const blob = await packDesign({ roles, design });
        say(`Mengunggah ${x.name}, ${mbs(blob.size)}${ready.length > 1 ? ` (${i + 1} dari ${ready.length})` : ''}...`);
        await upload(ctx, kind, x.name, { lines: design.lines.length, bbox: design.bbox, bytes: blob.size }, blob);
        if (!one) pendingDxf = pendingDxf.filter((p) => p !== x); // the signal is gone halfway: pressed again, it goes on with the rest
      }
      pendingDxf = null; const said = `${ready.length > 1 ? `${ready.length} desain` : 'Desain'} diunggah${await prune(ctx, kind)}`; await ctx.render(); if (skipped.length) say(`Tidak ada garis yang dipakai, jadi dilewati: ${skipped.join(', ')}.`); toast(said); // said last: a file picked while the page is redrawn would be lost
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
    if (!(await ask('Hapus key satelit?', { text: 'Satelit tidak tampil lagi di HP tim.', ok: 'Hapus', danger: true }))) return;
    await ctx.api.setBasemapKey(''); toast('Key dihapus'); await ctx.render();
  },
  async 'surf-on'(ctx, el) { await ctx.api.activateSurface(el.dataset.id); toast('Diaktifkan'); await ctx.render(); },
  async 'surf-del'(ctx, el) {
    const row = (await ctx.api.surfaces(true)).find((r) => r.id === el.dataset.id);
    if (!row || !(await ask(`Hapus ${row.name}?`, { text: 'HP tim membuangnya saat peta dibuka.', ok: 'Hapus', danger: true }))) return;
    await ctx.api.removeSurface(row); toast('Dihapus'); await ctx.render();
  },
};

// ---------- instruments ----------
export async function instrumenView(ctx) { setBar('Admin'); const { instrumenAdminHtml } = await import('./instrumen.js'); return shell('#/admin/instrumen', await instrumenAdminHtml(ctx)); }
