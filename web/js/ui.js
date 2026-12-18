// Small shared helpers for the views.
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function setBar(title, back = '', backLabel = '') {
  $('title').textContent = title; const b = $('back'); b.textContent = backLabel; b.href = back || '#/'; b.hidden = !backLabel;
}
export function toast(text) {
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3000);
}
export function banner(text, kind = '') { const b = $('banner'); b.hidden = !text; b.textContent = text || ''; b.className = kind; }
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
export const PITS = ['Utara', 'Selatan'];
