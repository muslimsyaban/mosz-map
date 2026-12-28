// What the app draws by hand on and around the map: badges, name tags, and the frame of a plan sheet with its grid numbers and scale bar.
import { ICON } from './icons.js';
import { toUtm, fromUtm } from './utm.js';

export const PR = Math.min(3, Math.max(2, Math.ceil(globalThis.devicePixelRatio || 1)));
const INK = '#10263a';
export const fontReady = () => Promise.race([Promise.all(['600 12px "Fira Sans Condensed"', '500 12px "Fira Sans Condensed"'].map((f) => document.fonts?.load(f))), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});

// a point's name as a small paper tag
export function labelImage(text) {
  const font = `600 ${12.5 * PR}px "Fira Sans Condensed", system-ui, sans-serif`, c = document.createElement('canvas'), x = c.getContext('2d');
  x.font = font;
  const w = Math.ceil(x.measureText(text).width) + 9 * PR, h = 18 * PR;
  c.width = w; c.height = h; x.font = font;
  x.fillStyle = 'rgba(255,255,255,.94)'; x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(16,38,58,.35)'; x.lineWidth = PR; x.strokeRect(PR / 2, PR / 2, w - PR, h - PR);
  x.fillStyle = INK; x.textBaseline = 'middle'; x.fillText(text, 4.5 * PR, h / 2 + PR / 2);
  return x.getImageData(0, 0, w, h);
}
// 'sym:<shape>:<#colour>:<0|1>:<type>': the type's symbol in its shape and colour; 1 = not sent yet, drawn hollow
export function symbolImage(id) {
  const [, shape, color, hollow, type] = id.split(':'), size = 30 * PR, m = size / 2, r = 10.5 * PR;
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size }), x = c.getContext('2d');
  const poly = (n, rr) => { x.beginPath(); for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; x.lineTo(m + rr(i) * Math.cos(a), m + rr(i) * Math.sin(a)); } x.closePath(); };
  if (shape === 'square') { x.beginPath(); x.rect(m - r * 0.92, m - r * 0.92, r * 1.84, r * 1.84); }
  else if (shape === 'triangle') poly(3, () => r * 1.3); else if (shape === 'diamond') poly(4, () => r * 1.28); else if (shape === 'star') poly(10, (i) => (i % 2 ? r * 0.62 : r * 1.32));
  else { x.beginPath(); x.arc(m, m, r, 0, 2 * Math.PI); }
  const light = color === '#ffffff', fill = hollow === '1' ? '#ffffff' : color, line = hollow === '1' ? (light ? INK : color) : light ? INK : '#ffffff';
  x.lineJoin = 'round'; x.strokeStyle = hollow === '1' ? '#ffffff' : light ? '#ffffff' : INK; x.globalAlpha = 0.55; x.lineWidth = 4.5 * PR; x.stroke(); x.globalAlpha = 1; // a thin dark rim keeps it apart from a busy PDF or satellite
  x.strokeStyle = line === '#ffffff' || hollow === '1' ? line : INK; x.lineWidth = 2.6 * PR; x.stroke(); x.fillStyle = fill; x.fill();
  if (ICON[type] && shape !== 'star') {
    const s = (shape === 'triangle' ? 0.44 : 0.6) * PR; x.translate(m - 12 * s, m - 12 * s + (shape === 'triangle' ? 2 * PR : 0)); x.scale(s, s);
    x.lineWidth = 2.3; x.lineCap = 'round'; x.strokeStyle = hollow === '1' ? line : light ? INK : '#ffffff'; x.stroke(new Path2D(ICON[type]));
  }
  return c.getContext('2d').getImageData(0, 0, size, size);
}

// the red mark of an urgent point or line, at the upper right of its symbol
export function urgentImage() {
  const size = 20 * PR, m = size / 2, c = Object.assign(document.createElement('canvas'), { width: size, height: size }), x = c.getContext('2d');
  x.beginPath(); x.arc(m, m, 8.6 * PR, 0, 2 * Math.PI); x.fillStyle = '#ffffff'; x.fill(); x.beginPath(); x.arc(m, m, 7 * PR, 0, 2 * Math.PI); x.fillStyle = '#dc2626'; x.fill();
  x.strokeStyle = '#ffffff'; x.lineCap = 'round'; x.lineWidth = 2.4 * PR; x.beginPath(); x.moveTo(m, m - 3.6 * PR); x.lineTo(m, m + 0.6 * PR); x.moveTo(m, m + 3.9 * PR); x.lineTo(m, m + 3.95 * PR); x.stroke();
  return x.getImageData(0, 0, size, size);
}

// ---------- the frame: Easting along the top, Northing down the left, at the grid lines, moving with the map ----------
const TOP = 18, LEFT = 18; // as #collar in app.css
const group = (v) => String(v).replace(/\B(?=(\d{3})+$)/g, ' ');
export function drawCollar(map, box, step, z) {
  const c = map.getContainer(), w = c.clientWidth, h = c.clientHeight;
  const utm = (x, y) => { const p = map.unproject([x, y]).wrap(); return toUtm(p.lat, p.lng, z); }, at = (e, n) => { const p = fromUtm(e, n, z); return map.project([p.lon, p.lat]); };
  const a = utm(LEFT, TOP), b = utm(w, TOP), d = utm(LEFT, h); let top = '', left = '';
  for (let e = Math.ceil(a.e / step) * step; e < b.e; e += step) { const x = at(e, a.n).x; if (x < w - 46) top += `<span style="transform:translateX(${x.toFixed(1)}px)">${group(e)}</span>`; }
  for (let n = Math.floor(a.n / step) * step; n > d.n; n -= step) { const y = at(a.e, n).y; if (y < h - 46) left += `<span style="transform:translateY(${y.toFixed(1)}px)"><b>${group(n)}</b></span>`; }
  box.innerHTML = `<div class="ct">${top}</div><div class="cl">${left}</div><i></i>`;
}
export function drawScale(map, box) {
  const mpp = (78271.517 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / 2 ** map.getZoom();
  const len = [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].filter((m) => m / mpp <= 112).pop() || 2;
  box.innerHTML = `${len < 1000 ? `${len} m` : `${len / 1000} km`}<i style="width:${(len / mpp).toFixed(1)}px"><u></u><u></u><u></u><u></u></i>`;
}
