// Cross-section A-A' (Tahap 3b): EOM vs design (and the previous EOM) every metre, from the measure tool.
import { $, esc, setBar, toast } from '../ui.js';
import { samplePoints, buildProfile, summarize, toCsv, oneToOne } from '../section.js';
import { listDesigns, listSurfaces } from '../tilestore.js';
import { designZAt } from '../designmap.js';
import { surfaceZ } from '../surfacemap.js';
import { download } from '../export.js';

let cur = null; // { rows, sum, a, b }
const n1 = (v, d = 1) => (v == null ? '–' : v.toFixed(d).replace('.', ','));
const parse = (s) => (s || '').split(',').map(Number);

export function penampangView() {
  setBar('Penampang', '#/peta', '‹ Peta');
  return `<div class="wide section-page">
    <h1>Penampang A–A′</h1>
    <p class="lead" id="sec-head">Menghitung...</p>
    <div id="sec-chart" class="sec-chart"></div>
    <p class="mono" id="sec-read" role="status">Sentuh grafik untuk membaca nilai.</p>
    <div id="sec-sum"></div>
    <div class="btns"><button class="btn" data-act="sec-png">Simpan gambar</button><button class="btn" data-act="sec-csv">Ekspor CSV</button></div>
  </div>`;
}

export async function penampangMounted() {
  const q = new URLSearchParams(location.hash.split('?')[1] || ''), a = parse(q.get('a')), b = parse(q.get('b'));
  if (a.length !== 2 || b.length !== 2 || a.some(isNaN) || b.some(isNaN)) { $('sec-head').textContent = 'Garis A–A′ tidak terbaca.'; return; }
  const [designs, surfaces] = await Promise.all([listDesigns(), listSurfaces()]); // newest EOM first
  const samples = samplePoints(a, b, 1), eom = [], design = [], prev = [];
  for (const p of samples) {
    eom.push(surfaces[0] ? await surfaceZ([surfaces[0]], p.e, p.n) : null);
    prev.push(surfaces[1] ? await surfaceZ([surfaces[1]], p.e, p.n) : null);
    design.push(designZAt(designs, p.e, p.n));
  }
  if (!$('sec-chart')) return; // left meanwhile
  const rows = buildProfile(samples, eom, design, prev), sum = summarize(rows);
  cur = { rows, sum, a, b };
  $('sec-head').textContent = `${Math.round(sum.length)} m, dari E ${a[0].toFixed(0)} N ${a[1].toFixed(0)} ke E ${b[0].toFixed(0)} N ${b[1].toFixed(0)}. `
    + `EOM: ${surfaces[0] ? esc(surfaces[0].name) : 'tidak ada'}; desain: ${designs.length ? esc(designs.map((d) => d.name).join(', ')) : 'tidak ada'}.`;
  $('sec-chart').innerHTML = chartSvg(rows, surfaces[1]?.name);
  $('sec-sum').innerHTML = `<table class="t sec-sum"><tbody>
    <tr><th scope="row">Sudut overall EOM</th><td>${sum.overall ? `${n1(sum.overall.deg)}° (jarak ${n1(sum.overall.from, 0)}–${n1(sum.overall.to, 0)} m)` : '–'}</td></tr>
    <tr><th scope="row">Belum tergali terbesar</th><td>${sum.under ? `${n1(sum.under.diff, 2)} m di jarak ${n1(sum.under.d, 0)} m` : '–'}</td></tr>
    <tr><th scope="row">Over-dig terbesar</th><td>${sum.over ? `${n1(-sum.over.diff, 2)} m di jarak ${n1(sum.over.d, 0)} m` : '–'}</td></tr>
    <tr><th scope="row">Luas belum tergali</th><td>${n1(sum.areaUnder)} m²</td></tr>
    <tr><th scope="row">Luas over-dig</th><td>${n1(sum.areaOver)} m²</td></tr></tbody></table>`;
  const svg = $('sec-chart').querySelector('svg');
  const show = (ev) => { // nearest metre under the finger
    const box = svg.getBoundingClientRect(), x = ((ev.clientX - box.left) / box.width) * W;
    const d = ((x - PAD.l) / (W - PAD.l - PAD.r)) * sum.length, r = rows.reduce((p, c) => (Math.abs(c.d - d) < Math.abs(p.d - d) ? c : p));
    svg.querySelector('#sec-cursor').setAttribute('x1', X(r.d)); svg.querySelector('#sec-cursor').setAttribute('x2', X(r.d));
    svg.querySelector('#sec-cursor').style.display = '';
    $('sec-read').textContent = `${n1(r.d, 0)} m · EOM ${n1(r.eom, 2)} · desain ${n1(r.design, 2)}${r.diff != null ? ` · ${r.diff > 0 ? 'belum tergali' : r.diff < 0 ? 'over-dig' : 'sesuai'} ${n1(Math.abs(r.diff), 2)} m` : ''}`;
  };
  svg.addEventListener('pointerdown', show); svg.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'mouse') show(e); });
}

// ---- chart: actual (EOM) solid, design dashed green, previous EOM grey; red fill = not dug yet, blue = over-dig ----
const W = 900, PAD = { l: 52, r: 14, t: 14, b: 34 };
let H = 340, X = (d) => d, Y = (z) => z; // H follows the 1:1 fit of the last chart
function chartSvg(rows, prevName) {
  const zs = rows.flatMap((r) => [r.eom, r.design, r.prev]).filter((z) => z != null);
  if (!zs.length) return '<p class="hint">Tidak ada EOM atau desain di sepanjang garis ini.</p>';
  const L = rows[rows.length - 1].d || 1, fit = oneToOne(L, Math.min(...zs) - 2, Math.max(...zs) + 2, W - PAD.l - PAD.r), { lo, hi } = fit;
  H = Math.round(fit.plotH) + PAD.t + PAD.b;
  X = (d) => PAD.l + (d / L) * (W - PAD.l - PAD.r); Y = (z) => PAD.t + ((hi - z) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = (k) => { let s = '', pen = false; for (const r of rows) { if (r[k] == null) { pen = false; continue; } s += `${pen ? 'L' : 'M'}${X(r.d).toFixed(1)},${Y(r[k]).toFixed(1)}`; pen = true; } return s; };
  const fills = []; // one quad per metre where both exist, coloured by sign
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]; if (a.diff == null || b.diff == null || (a.diff === 0 && b.diff === 0)) continue;
    const c = a.diff + b.diff > 0 ? 'under' : 'over';
    fills.push(`<path class="${c}" d="M${X(a.d)},${Y(a.eom)}L${X(b.d)},${Y(b.eom)}L${X(b.d)},${Y(b.design)}L${X(a.d)},${Y(a.design)}Z"/>`);
  }
  const step = (s) => [1, 2, 5, 10, 20, 50, 100, 200, 500].find((k) => s / k <= 8) || 1000;
  const zt = step(hi - lo), dt = step(L), ticks = [];
  for (let z = Math.ceil(lo / zt) * zt; z <= hi; z += zt) ticks.push(`<line class="grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${Y(z)}" y2="${Y(z)}"/><text x="${PAD.l - 6}" y="${Y(z) + 4}" text-anchor="end">${z}</text>`);
  for (let d = 0; d <= L; d += dt) ticks.push(`<text x="${X(d)}" y="${H - PAD.b + 18}" text-anchor="middle">${d}</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" class="sec-svg" role="img" aria-label="Penampang EOM dan desain sepanjang ${Math.round(L)} m">
    <style>.sec-svg text{font:12px system-ui,sans-serif;fill:#4b5563}.grid{stroke:#e5e7eb}.under{fill:rgba(220,38,38,.28)}.over{fill:rgba(37,99,235,.28)}</style>
    <rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>${ticks.join('')}${fills.join('')}
    <path d="${path('prev')}" fill="none" stroke="#9ca3af" stroke-width="1.5"/>
    <path d="${path('design')}" fill="none" stroke="#16a34a" stroke-width="2" stroke-dasharray="6 4"/>
    <path d="${path('eom')}" fill="none" stroke="#111827" stroke-width="2.2"/>
    <line id="sec-cursor" y1="${PAD.t}" y2="${H - PAD.b}" stroke="#111827" stroke-width="1" style="display:none"/>
    <text x="${PAD.l}" y="${H - 4}">A</text><text x="${W - PAD.r}" y="${H - 4}" text-anchor="end">A′ (m)</text>
    <text x="${W / 2}" y="${H - 4}" text-anchor="middle">${Math.abs(fit.ve - 1) < 0.01 ? 'Skala 1:1' : `Skala tegak ×${n1(fit.ve, 2)} (dinding terlalu tinggi untuk 1:1)`}</text>
    <g transform="translate(${PAD.l + 8},${PAD.t + 6})"><rect width="${prevName ? 400 : 320}" height="20" fill="#fff" opacity=".9"/>
      <line x1="4" x2="22" y1="10" y2="10" stroke="#111827" stroke-width="2.2"/><text x="26" y="14">EOM</text>
      <line x1="64" x2="82" y1="10" y2="10" stroke="#16a34a" stroke-width="2" stroke-dasharray="6 4"/><text x="86" y="14">Desain</text>
      <rect x="132" y="4" width="12" height="12" class="under"/><text x="148" y="14">Belum tergali</text>
      <rect x="234" y="4" width="12" height="12" class="over"/><text x="250" y="14">Over-dig</text>
      ${prevName ? `<line x1="312" x2="330" y1="10" y2="10" stroke="#9ca3af" stroke-width="1.5"/><text x="334" y="14">EOM lama</text>` : ''}</g>
  </svg>`;
}

const fname = (ext) => `Penampang_${new Date().toISOString().slice(0, 10)}.${ext}`;
export const penampangActions = {
  'sec-csv'() { if (cur) download(fname('csv'), toCsv(cur.rows), 'text/csv'); },
  async 'sec-png'() {
    const svg = $('sec-chart')?.querySelector('svg'); if (!svg) return;
    const img = new Image(), url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const c = Object.assign(document.createElement('canvas'), { width: W * 2, height: H * 2 });
    c.getContext('2d').drawImage(img, 0, 0, W * 2, H * 2); URL.revokeObjectURL(url);
    c.toBlob((b) => (b ? download(fname('png'), b, 'image/png') : toast('Gagal membuat gambar')), 'image/png');
  },
};
