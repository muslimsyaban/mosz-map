// Small shared helpers for the views.
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// back: where the back arrow goes, '' on a main page (the menu button shows instead). map: on a phone the map takes the header's place.
export function setBar(title, back = '', map = false) { // a main page names itself in its own heading, so the header carries the app's name
  $('title').textContent = back ? title : 'mosz map';
  document.title = `${title} | mosz map`;
  const b = $('back'); b.href = back || '#/'; b.hidden = !back;
  document.body.classList.toggle('sub', !!back); document.body.classList.toggle('onmap', map);
}
export function toast(text) {
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500);
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch { // not offered by this browser, or not on a page without https
    const t = Object.assign(document.createElement('textarea'), { value: text, readOnly: true }); t.style.cssText = 'position:fixed;top:0;opacity:0'; document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); if (!ok) return toast('Tidak bisa menyalin di perangkat ini');
  }
  toast(`Disalin: ${text}`);
}
export function banner(text, kind = '') { const b = $('banner'); b.hidden = !text; b.textContent = text || ''; b.className = kind; }

// A question in the app's own window. Resolves to true (or the typed text), to 'extra' for a third button, and to null when cancelled, also with Android Back.
export function ask(title, { text = '', ok = 'Ya', no = 'Batal', danger = false, value, label = '', type = 'text', img = '', extra = '' } = {}) {
  return new Promise((done) => {
    const from = document.activeElement, d = document.createElement('div'), input = value !== undefined;
    d.className = 'ask'; d.id = 'ask';
    d.innerHTML = `<form ${img ? 'class="look" ' : ''}role="dialog" aria-modal="true" aria-labelledby="ask-t"><h2 id="ask-t">${esc(title)}</h2>${img ? `<div class="pic"><img src="${img}" alt=""></div>` : ''}${text ? `<p>${esc(text)}</p>` : ''}
      ${input ? `<label class="field">${esc(label)}<input id="ask-in" type="${type}" value="${esc(value)}" autocomplete="off" autocapitalize="none" spellcheck="false"></label>` : ''}
      <div class="btns">${extra ? `<button type="button" class="btn danger" data-ask="extra">${esc(extra)}</button>` : ''}${no ? `<button type="button" class="btn" data-ask="no">${esc(no)}</button>` : ''}<button type="submit" class="btn ${danger ? 'danger' : 'primary'}" data-ask="yes">${esc(ok)}</button></div></form>`;
    const close = (v) => { if (!d.isConnected) return; d.remove(); from?.focus?.(); done(v); };
    d.cancel = () => close(null);
    d.addEventListener('submit', (e) => { e.preventDefault(); close(input ? $('ask-in').value : true); });
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-ask=no]')) close(null); else if (e.target.closest('[data-ask=extra]')) close('extra'); });
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(null); });
    document.body.append(d); (input ? $('ask-in') : d.querySelector('[data-ask=yes]')).focus();
  });
}

// 8,25 and 8.25 and 577.123,4 and 577 123,4 are numbers here; null when empty, NaN when it is not a number
export function num(v) {
  let s = String(v ?? '').replace(/\s/g, '').replace('−', '-'); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '');
  return Number(s);
}
// typed Easting and Northing in metres; "577.123" is a grouped 577123, nobody types a coordinate of 577 m
export function numEN(e, n) {
  const g = (v) => (/^\s*\d{1,3}(\.\d{3})+\s*$/.test(v) ? Number(v.replace(/\./g, '')) : num(v)), E = g(e), N = g(n);
  return E > 100000 && E < 900000 && N >= 0 && N < 10000000 && n !== '' ? { e: E, n: N } : null;
}
export const dayOf = (d) => { const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
export const today = () => dayOf(new Date());
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
export const fmtDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', ...(d.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) });
// a cell with words: it takes the room they need and lets them wrap, while numbers stay in even columns
export const wordy = (v) => (String(v).length > 14 ? ' class="long"' : '');
export const fullDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }); // in a table, where dates of two years stand under each other
export const mb = (n) => (n < 104858 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',')} MB`);
export const PITS = ['Utara', 'Selatan'];
export const READONLY = ['tamu', 'kantor'];
