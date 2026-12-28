// The photos of a point or line: taken after the point itself is safe, because Android may close the app while the camera is open.
// They stay on this phone. Those of a point marked Prioritas, and those someone sends by hand, also go to the server: whoever sees the point sees them.
import { esc, toast, ask, fmtTime, mb } from '../ui.js';
import { icon } from '../icons.js';
import { photosOf, savePhoto, deletePhoto, shrink, SERVER_MAX } from '../photos.js';
import { sharePhoto, keepInGallery } from '../export.js';
import { canEdit } from './lapisan.js';

const box = (fid) => [...document.querySelectorAll('.photos')].find((b) => b.dataset.fid === fid);
const idOf = (path) => path.slice(-40, -4), takenAt = (path) => Number(path.split('/').pop().split('-')[0]); // .../<taken, ms>-<photo>.jpg
let urls = [], shown = new Map(), turn = 0, last = null; // shown: what the strip on screen holds
const fetched = new Map(), heard = new Map(); // photos of others, and by point what the server last said it has; for as long as the app is open
async function fetchPhoto(ctx, path) {
  if (!fetched.has(path)) { fetched.set(path, await ctx.api.photo(path)); if (fetched.size > 40) fetched.delete(fetched.keys().next().value); }
  return fetched.get(path);
}
// in the sheet of a point: what is there, then the camera and the gallery
export const photosHtml = (fid) => `<div class="photos" data-fid="${esc(fid)}"></div>`;
export async function fillPhotos(ctx, fid, can) {
  const now = ++turn, mine = await photosOf(fid).catch(() => []), b = box(fid); if (!b || now !== turn) return; last = ctx;
  if (can !== undefined) b.dataset.can = can ? '1' : '';
  const draw = (there) => { // there: the paths on the server
    const paths = new Map(there.map((x) => [idOf(x), x])), queue = new Map(ctx.photoq.all().map((e) => [e.id, e])), known = new Set(mine.map((p) => p.id));
    const list = [...mine.map((p) => ({ ...p, path: paths.get(p.id), wait: queue.get(p.id) })), ...[...paths].filter(([id]) => !known.has(id)).map(([id, path]) => ({ id, path, t: takenAt(path), blob: fetched.get(path) }))].sort((x, y) => x.t - y.t);
    const key = JSON.stringify(list.map((p) => [p.id, p.path, p.wait?.refused || !!p.wait])); if (b.strip === key) return; b.strip = key; // nothing new: the pictures stay still
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; shown = new Map(list.map((p) => [p.id, p])); const url = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
    const state = (p) => (p.wait?.refused ? ['bad', 'alert', 'ditolak server'] : p.path ? ['ok', 'done', 'di server'] : p.wait ? ['wait', 'wait', 'menunggu dikirim'] : null), n = (f) => list.filter(f).length;
    const [up, waits, bad, here] = [n((p) => p.path), n((p) => !p.path && p.wait && !p.wait.refused), n((p) => p.wait?.refused), n((p) => !p.path && !p.wait)], f = ctx.feature(fid), send = b.dataset.can && here && f && !f.local;
    b.innerHTML = `${list.map((p, i) => { const s = b.dataset.can && state(p); return `<button type="button" class="ph" data-act="photo-open" data-id="${p.id}" aria-label="Foto ${i + 1}, ${fmtTime(new Date(p.t).toISOString())}${s ? `, ${s[2]}` : ''}">${p.blob ? `<img src="${url(p.blob)}" alt="">` : icon('foto', 24)}${s ? `<i class="${s[0]}">${icon(s[1], 13)}</i>` : ''}</button>`; }).join('')}
      ${b.dataset.can ? `<button type="button" class="ph add" data-act="photo-cam">${icon('foto', 24)}<span>Ambil foto</span></button><button type="button" class="ph add" data-act="photo-pick">${icon('gallery', 24)}<span>Galeri</span></button>` : ''}
      ${list.length && b.dataset.can ? `<p class="hint">${up || waits || bad ? [up && `${up} foto di server`, waits && `${waits} menunggu dikirim`, bad && `${bad} ditolak, lihat Status kirim`, here && `${here} hanya di HP ini`].filter(Boolean).join(', ') : 'Foto hanya ada di HP ini'}.${send ? ' <button type="button" class="link" data-act="photo-send">Kirim ke server</button>' : ''}</p>` : ''}`;
    for (const p of list) if (!p.blob) fetchPhoto(ctx, p.path).then((blob) => { p.blob = blob; const el = [...b.querySelectorAll('.ph')].find((x) => x.dataset.id === p.id); if (el && now === turn) el.firstElementChild.outerHTML = `<img src="${url(blob)}" alt="">`; }).catch(() => {}); // no signal: a tap on it tries again
  };
  draw([...(heard.get(fid) || []), ...mine.filter((p) => p.sent).map((p) => p.sent)]);
  const there = await ctx.api.photos(fid).catch(() => null); if (!there) return; // no signal: what this phone knows
  heard.set(fid, there.map((x) => x.name)); if (now === turn && b.isConnected) draw(heard.get(fid));
}
window.addEventListener('mosz-photos', () => document.querySelectorAll('.photos').forEach((b) => last && fillPhotos(last, b.dataset.fid))); // something arrived at the server, or a minute passed in Live
export async function queuePhotos(ctx, fid) { ctx.photoq.add(fid, (await photosOf(fid).catch(() => [])).filter((p) => !p.sent).map((p) => p.id)); }

// must run inside the tap itself: Android opens the camera only then
export function pickPhoto(ctx, fid, name, camera) {
  const el = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true, id: 'photo-in' });
  if (camera) el.setAttribute('capture', 'environment'); else el.multiple = true;
  document.getElementById('photo-in')?.remove(); document.body.append(el);
  el.addEventListener('change', async () => {
    const ids = [], urgent = !!ctx.feature(fid)?.attrs?.prioritas;
    try {
      for (const file of el.files) { const id = crypto.randomUUID(); await savePhoto({ id, fid, t: Date.now(), blob: await shrink(file) }); ids.push(id); }
      if (camera) keepInGallery(name);
      const n = ids.length > 1 ? `${ids.length} foto` : 'Foto'; toast(!urgent ? `${n} tersimpan di HP ini` : navigator.onLine === false ? `${n} tersimpan, dikirim saat ada sinyal` : `${n} tersimpan, sedang dikirim ke server`);
    } catch (e) { toast(e?.name === 'QuotaExceededError' ? 'Penyimpanan HP penuh, foto tidak tersimpan' : e?.message || 'Foto tidak tersimpan'); }
    if (urgent && ids.length) { ctx.photoq.add(fid, ids); ctx.sync(); }
    el.remove(); fillPhotos(ctx, fid);
  });
  el.click();
}
// Two fingers, a double tap or the mouse wheel enlarge the photo inside its frame; one finger then moves it
function zoomable(frame) {
  const img = frame.firstElementChild, on = new Map(); let k = 1, x = 0, y = 0, down = null, last = null;
  const at = (e) => { const r = frame.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; }; // from the middle of the frame
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const draw = () => {
    const W = frame.clientWidth, H = frame.clientHeight, fit = Math.min(W / img.naturalWidth, H / img.naturalHeight) * k;
    const edge = (v, size, room) => { const m = Math.max(0, (size - room) / 2); return Math.max(-m, Math.min(m, v)); }; // never past the edge of the photo
    x = edge(x, img.naturalWidth * fit, W); y = edge(y, img.naturalHeight * fit, H);
    img.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  };
  const zoom = (to, [px, py]) => { to = Math.max(1, Math.min(8, to)); x = px - ((px - x) * to) / k; y = py - ((py - y) * to) / k; k = to; draw(); }; // what is under the fingers stays there
  frame.addEventListener('pointerdown', (e) => { const p = at(e); on.set(e.pointerId, p); down = on.size === 1 ? { p, t: e.timeStamp } : null; frame.setPointerCapture(e.pointerId); });
  frame.addEventListener('pointermove', (e) => {
    if (!on.has(e.pointerId)) return;
    const [a, b] = [...on.values()]; on.set(e.pointerId, at(e)); const [c, d] = [...on.values()];
    if (!b) { x += c[0] - a[0]; y += c[1] - a[1]; return draw(); }
    x += (c[0] + d[0] - a[0] - b[0]) / 2; y += (c[1] + d[1] - a[1] - b[1]) / 2; zoom((k * far(c, d)) / (far(a, b) || 1), [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2]);
  });
  frame.addEventListener('pointerup', (e) => {
    const p = at(e); on.delete(e.pointerId);
    if (!down || far(p, down.p) > 10 || e.timeStamp - down.t > 300) { last = null; return; }
    if (last && e.timeStamp - last.t < 350 && far(p, last.p) < 40) { zoom(k > 1 ? 1 : 3, p); last = null; } else last = { p, t: e.timeStamp };
  });
  frame.addEventListener('pointercancel', (e) => on.delete(e.pointerId));
  frame.addEventListener('wheel', (e) => { e.preventDefault(); zoom(k * 2 ** (-e.deltaY / 300), at(e)); }, { passive: false });
}
async function openPhoto(ctx, el) {
  const b = el.closest('.photos'), fid = b.dataset.fid, p = shown.get(el.dataset.id); if (!p) return;
  if (!p.blob) p.blob = await fetchPhoto(ctx, p.path);
  const f = ctx.feature(fid), name = f?.name || 'Foto', u = URL.createObjectURL(p.blob);
  const asked = ask(name, { text: fmtTime(new Date(p.t).toISOString()), img: u, ok: 'Bagikan', no: 'Tutup', extra: b.dataset.can ? 'Hapus' : '' }); zoomable(document.querySelector('#ask .pic'));
  const go = await asked; URL.revokeObjectURL(u);
  if (go === 'extra') {
    if (!(await ask('Hapus foto ini dari aplikasi?', { text: p.path ? 'Foto ini juga hilang dari server, untuk semua orang.' : '', ok: 'Hapus', danger: true }))) return;
    if (p.path && !(await ctx.api.removePhotos([p.path]))) return toast('Foto di server hanya bisa dihapus pengirimnya, supervisor, atau admin');
    if (p.path) heard.set(fid, (heard.get(fid) || []).filter((x) => x !== p.path));
    ctx.photoq.remove(p.id); await deletePhoto(p.id); fillPhotos(ctx, fid);
  } else if (go) await sharePhoto(`${name} ${new Date(p.t).toISOString().slice(0, 10)}.jpg`, p.blob);
}
async function sendPhotos(ctx, el) { // of a point that is not marked: once, or with the mark
  const fid = el.closest('.photos').dataset.fid, f = ctx.feature(fid), list = [...shown.values()].filter((p) => !p.path && !p.wait), may = canEdit(ctx, f) && !f.attrs?.prioritas; if (!f || !list.length) return;
  const go = await ask(`Kirim ${list.length} foto ke server?`, { text: `Sekitar ${mb(list.reduce((n, p) => n + Math.min(p.blob.size, SERVER_MAX), 0))}. Semua yang boleh melihat titik ini bisa membukanya.${may ? ' Prioritas juga menandainya merah di peta dan Live.' : ''}`, ok: 'Kirim', extra: may ? 'Prioritas' : '' }); if (!go) return;
  if (go === 'extra') ctx.outbox.add({ ...f, attrs: { ...f.attrs, prioritas: true } });
  ctx.photoq.add(fid, list.map((p) => p.id)); toast(navigator.onLine === false ? 'Dikirim saat ada sinyal' : 'Sedang dikirim'); ctx.sync(); fillPhotos(ctx, fid);
}
export const fotoActions = {
  'photo-cam'(ctx, el) { const fid = el.closest('.photos').dataset.fid; pickPhoto(ctx, fid, ctx.feature(fid)?.name, true); },
  'photo-pick'(ctx, el) { pickPhoto(ctx, el.closest('.photos').dataset.fid, '', false); },
  'photo-open': openPhoto, 'photo-send': sendPhotos,
};
