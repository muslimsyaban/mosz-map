// The photos of a point or line: taken after the point itself is safe, because Android may close the app while the camera is open.
import { esc, toast, ask, fmtTime } from '../ui.js';
import { icon } from '../icons.js';
import { photosOf, savePhoto, deletePhoto, shrink } from '../photos.js';
import { sharePhoto, keepInGallery } from '../export.js';

let urls = [];
const box = (fid) => [...document.querySelectorAll('.photos')].find((b) => b.dataset.fid === fid);
// in the sheet of a point: what is there, then the camera and the gallery
export const photosHtml = (fid) => `<div class="photos" data-fid="${esc(fid)}"></div>`;
export async function fillPhotos(fid, can) {
  const list = await photosOf(fid).catch(() => []), b = box(fid); if (!b) return;
  urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
  if (can !== undefined) b.dataset.can = can ? '1' : '';
  b.innerHTML = `${list.map((p, i) => { const u = URL.createObjectURL(p.blob); urls.push(u); return `<button type="button" class="ph" data-act="photo-open" data-id="${p.id}" aria-label="Foto ${i + 1}, ${fmtTime(new Date(p.t).toISOString())}"><img src="${u}" alt=""></button>`; }).join('')}
    ${b.dataset.can ? `<button type="button" class="ph add" data-act="photo-cam">${icon('foto', 24)}<span>Ambil foto</span></button><button type="button" class="ph add" data-act="photo-pick">${icon('gallery', 24)}<span>Galeri</span></button>` : ''}
    ${list.length ? '<p class="hint">Foto hanya ada di HP ini, tidak dikirim ke server.</p>' : ''}`;
}
// must run inside the tap itself: Android opens the camera only then
export function pickPhoto(fid, name, camera) {
  const el = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true, id: 'photo-in' });
  if (camera) el.setAttribute('capture', 'environment'); else el.multiple = true;
  document.getElementById('photo-in')?.remove(); document.body.append(el);
  el.addEventListener('change', async () => {
    try {
      for (const file of el.files) await savePhoto({ id: crypto.randomUUID(), fid, t: Date.now(), blob: await shrink(file) });
      if (camera) keepInGallery(name);
      toast(el.files.length > 1 ? `${el.files.length} foto tersimpan di HP ini` : 'Foto tersimpan di HP ini');
    } catch (e) { toast(e?.name === 'QuotaExceededError' ? 'Penyimpanan HP penuh, foto tidak tersimpan' : e?.message || 'Foto tidak tersimpan'); }
    el.remove(); fillPhotos(fid);
  });
  el.click();
}
async function openPhoto(ctx, el) {
  const b = el.closest('.photos'), fid = b.dataset.fid, p = (await photosOf(fid)).find((x) => x.id === el.dataset.id); if (!p) return;
  const f = ctx.feature(fid), name = f?.name || 'Foto', u = URL.createObjectURL(p.blob);
  const go = await ask(name, { text: fmtTime(new Date(p.t).toISOString()), img: u, ok: 'Bagikan', no: 'Tutup', extra: b.dataset.can ? 'Hapus' : '' }); URL.revokeObjectURL(u);
  if (go === 'extra') { if (await ask('Hapus foto ini dari aplikasi?', { ok: 'Hapus', danger: true })) { await deletePhoto(p.id); fillPhotos(fid); } } else if (go) await sharePhoto(`${name} ${new Date(p.t).toISOString().slice(0, 10)}.jpg`, p.blob);
}
export const fotoActions = {
  'photo-cam'(ctx, el) { const fid = el.closest('.photos').dataset.fid; pickPhoto(fid, ctx.feature(fid)?.name, true); },
  'photo-pick'(ctx, el) { pickPhoto(el.closest('.photos').dataset.fid, '', false); },
  'photo-open': openPhoto,
};
