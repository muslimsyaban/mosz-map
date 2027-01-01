// Cross-section A-A' (Tahap 3b): EOM vs design (and the previous EOM) every metre, from the measure tool.
import { $, esc, setBar, today } from '../ui.js';
import { samplePath, buildProfile, summarize, toCsv, oneToOne, clampWin } from '../section.js';
import { listDesigns, listSurfaces } from '../tilestore.js';
import { slopeWalls } from '../slopegeom.js';
import { designZAt } from '../designmap.js';
import { surfaceZ } from '../surfacemap.js';
import { download } from '../export.js';

let cur = null; // { samples, eom, design, final, prev, prevName, against, rows, sum, win, read }
const n1 = (v, d = 1) => (v == null ? '–' : v.toFixed(d).replace('.', ','));
const WORDS = {
  design: { under: 'belum tergali', over: 'over-dig', rows: ['Belum tergali terbesar', 'Over-dig terbesar', 'Luas belum tergali', 'Luas over-dig'] },
  final: { under: 'sisa ke final', over: 'lewat batas final', rows: ['Sisa ke final terbesar', 'Lewat batas final terbesar', 'Luas sisa ke final', 'Luas lewat batas final'] },
};

// geometry on the chart: which line, and which figures; the choice is kept on this phone
const GEO = 'gp_sec_geo', SHOW = { all: 'Sudut overall', dim: 'Tinggi dan lebar overall', fdeg: 'Sudut jenjang', fh: 'Tinggi jenjang', bw: 'Lebar berm' };
const LINES = { eom: 'EOM', design: 'Desain bulanan', final: 'Desain final' };
const geoPref = () => { try { return { line: 'design', all: true, dim: true, ...JSON.parse(localStorage.getItem(GEO)) }; } catch { return { line: 'design', all: true, dim: true }; } };
const deg = (v) => `${n1(v)}°`, met = (v) => `${n1(v)} m`;

export function penampangView() {
  setBar('Penampang', '#/garis?ukur&penampang');
  return `<div class="wide section-page">
    <h1>Penampang A–A′</h1>
    <p class="lead" id="sec-head">Menghitung...</p>
    <label class="field" id="sec-vs" hidden>Bandingkan EOM dengan<select id="sec-against"></select></label>
    <div id="sec-chart" class="sec-chart"></div>
    <dl class="cells" id="sec-read" role="status"><p class="hint">Sentuh grafik untuk membaca nilai.</p></dl>
    <div class="btns sec-zoom"><button type="button" class="btn small" data-act="sec-in" aria-label="Perbesar">+</button><button type="button" class="btn small" data-act="sec-out" aria-label="Perkecil">−</button><button type="button" class="btn small" data-act="sec-all">Semua</button><small>Cubit untuk zoom, geser untuk pindah</small></div>
    <details class="fold" id="sec-geo" open><summary>Geometri lereng</summary>
      <label class="field">Ukur dari garis<select id="geo-line"></select></label>
      <div class="geo-show">${Object.entries(SHOW).map(([k, t]) => `<label class="lname"><input type="checkbox" data-geo="${k}" ${geoPref()[k] ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
      <div id="geo-tbl"></div>
      <p class="hint">Sudut yang benar didapat kalau garisnya tegak lurus lereng. Garis yang belok diukur per ruas lurus. Muka lebih landai dari 12° dihitung sebagai berm atau lantai.</p></details>
    <div id="sec-sum"></div>
    <div class="btns"><button class="btn" data-act="sec-png">Simpan gambar</button><button class="btn" data-act="sec-csv">Ekspor CSV</button></div>
  </div>`;
}

export async function penampangMounted() {
  const q = new URLSearchParams(location.hash.split('?')[1] || ''), line = (q.get('p') || '').split('_').map((s) => s.split(',').map(Number)), a = line[0], b = line[line.length - 1];
  if (line.length < 2 || line.some((c) => c.length !== 2 || c.some(isNaN))) { $('sec-head').textContent = 'Garis A–A′ tidak terbaca.'; return; }
  const [all, surfaces] = await Promise.all([listDesigns(), listSurfaces()]); // newest first
  const months = all.filter((d) => !d.final), finals = all.filter((d) => d.final);
  const samples = samplePath(line, 1), eom = [], prev = [], final = samples.map((p) => designZAt(finals, p.e, p.n));
  const met = []; for (const s of surfaces) for (const p of samples) if (await surfaceZ([s], p.e, p.n) != null) { met.push(s); break; } // only the EOMs under this line: the newest one may be of the other pit
  const now = met.filter((s, i) => !i || (s.pit && met[0].pit && s.pit !== met[0].pit && met.findIndex((x) => x.pit === s.pit) === i)), older = met.find((s) => !now.includes(s));
  for (const p of samples) { eom.push(await surfaceZ(now, p.e, p.n)); prev.push(older ? await surfaceZ([older], p.e, p.n) : null); }
  const len = samples[samples.length - 1].d, fine = samplePath(line, Math.max(0.25, len / 4000)); // designs have sharp crests: measured finer than the 2 m EOM
  const prof = (l) => (l.length ? fine.map((p) => ({ d: p.d, bend: p.bend, z: designZAt(l, p.e, p.n) })) : []);
  // each monthly design that this line crosses, newest first: one is compared at a time
  const byMonth = months.map((m) => ({ id: m.id, name: m.name, z: samples.map((p) => designZAt([m], p.e, p.n)), walls: slopeWalls(prof([m]), 0.15) })).filter((m) => m.z.some((v) => v != null));
  const design = byMonth[0]?.z || samples.map(() => null);
  const walls = { eom: slopeWalls(samples.map((p, i) => ({ d: p.d, bend: p.bend, z: eom[i] })), 0.75), design: byMonth[0]?.walls || [], final: slopeWalls(prof(finals), 0.15) };
  if (!$('sec-chart')) return; // left meanwhile
  const has = (z) => z.some((v) => v != null);
  cur = { walls, samples, eom, design, final, prev, prevName: older?.name, against: has(final) && !has(design) ? 'final' : 'design', win: null, read: null };
  $('sec-vs').hidden = byMonth.length + (has(final) ? 1 : 0) < 2;
  $('sec-against').innerHTML = byMonth.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('') + (has(final) ? '<option value="final">Desain final / tahunan</option>' : '');
  $('sec-against').addEventListener('change', (e) => {
    const m = byMonth.find((x) => x.id === e.target.value); cur.against = m ? 'design' : 'final';
    if (m) { cur.design = m.z; cur.walls.design = m.walls; } // the green line follows; against the final it stays the month last chosen
    geoTable(); compare();
  });
  const names = (l) => (l.length ? esc(l.map((d) => d.name).join(', ')) : 'tidak ada');
  $('sec-head').innerHTML = `${Math.round(samples[samples.length - 1].d)} m, ${line.length > 2 ? `${line.length} titik, ` : ''}dari E ${a[0].toFixed(0)} N ${a[1].toFixed(0)} ke E ${b[0].toFixed(0)} N ${b[1].toFixed(0)}. `
    + `EOM: ${now.length ? esc(now.map((s) => s.name).join(', ')) : 'tidak ada'}; desain: ${names(months)}${finals.length ? `; final: ${names(finals)}` : ''}.`;
  const lines = Object.keys(LINES).filter((k) => has({ eom, design, final }[k])), pref = geoPref();
  cur.geoLine = lines.includes(pref.line) ? pref.line : lines[0];
  $('geo-line').innerHTML = lines.map((k) => `<option value="${k}" ${k === cur.geoLine ? 'selected' : ''}>${LINES[k]}</option>`).join('');
  $('sec-geo').addEventListener('change', (e) => {
    const p = geoPref(); if (e.target.id === 'geo-line') p.line = cur.geoLine = e.target.value; else p[e.target.dataset.geo] = e.target.checked;
    localStorage.setItem(GEO, JSON.stringify(p)); geoTable(); draw();
  });
  geoTable(); compare(); gestures($('sec-chart'));
  const box = $('sec-chart'), onSize = () => { if (!box.isConnected) return window.removeEventListener('resize', onSize); draw(); }; // phone turned sideways
  window.addEventListener('resize', onSize);
}

function compare() {
  cur.rows = buildProfile(cur.samples, cur.eom, cur.design, cur.prev, cur.final, cur.against);
  const sum = cur.sum = summarize(cur.rows), w = WORDS[cur.against].rows;
  if (cur.read) cur.read = cur.rows.find((r) => r.d === cur.read.d);
  $('sec-sum').innerHTML = `<table class="t sec-sum"><tbody>
    <tr><th scope="row">${w[0]}</th><td>${sum.under ? `${n1(sum.under.diff, 2)} m di jarak ${n1(sum.under.d, 0)} m` : '–'}</td></tr>
    <tr><th scope="row">${w[1]}</th><td>${sum.over ? `${n1(-sum.over.diff, 2)} m di jarak ${n1(sum.over.d, 0)} m` : '–'}</td></tr>
    <tr><th scope="row">${w[2]}</th><td>${n1(sum.areaUnder)} m²</td></tr>
    <tr><th scope="row">${w[3]}</th><td>${n1(sum.areaOver)} m²</td></tr></tbody></table>`;
  draw();
}

function geoTable() {
  const ws = cur.walls[cur.geoLine] || [], p = geoPref();
  $('geo-tbl').innerHTML = !ws.length ? '<p class="hint">Tidak ada lereng yang terbaca di garis ini.</p>' : ws.map((w, i) => `<table class="t geo"><caption><b class="geo-no">${i + 1}</b>Lereng ${i + 1}, ${LINES[cur.geoLine].toLowerCase().replace('eom', 'EOM')}, jarak ${n1(w.from.d, 0)}–${n1(w.to.d, 0)} m</caption>
    <tbody><tr><th scope="row">Overall</th><td>${[p.all && deg(w.deg), p.dim && `tinggi ${met(w.h)}`, p.dim && `lebar ${met(w.w)}`].filter(Boolean).join(', ') || '–'}</td></tr>
    ${p.fdeg || p.fh || p.bw ? w.faces.map((f, k) => `<tr><th scope="row">Jenjang ${k + 1} (J${k + 1})</th><td>${[p.fdeg && deg(f.deg), p.fh && `tinggi ${met(f.h)}`, p.bw && w.berms[k] && `berm ${met(w.berms[k].w)}`].filter(Boolean).join(', ') || '–'}</td></tr>`).join('') : ''}</tbody></table>`).join('');
}
// Each slope as in the table: its number on the measured line, a dot at crest and toe, and a label tied to it.
// Bench labels are left out when their piece is too small on screen: zooming in brings them back.
function geoSvg(ws, X, Y, d0, d1, [top, bottom]) {
  const p = geoPref(), out = [], notes = [], used = [], seen = (q) => q.d >= d0 && q.d <= d1;
  const text = (x, y, t, anchor = 'middle', b = '') => `<text class="geo-t" x="${x.toFixed(1)}" y="${Math.min(bottom - 4, Math.max(top + 12, y)).toFixed(1)}" text-anchor="${anchor}"${b}>${t}</text>`;
  ws.forEach((w, i) => {
    if (w.to.d < d0 || w.from.d > d1) return;
    if ((p.all || p.dim) && seen(w.from) && seen(w.to)) {
      const [x1, y1, x2, y2] = [X(w.from.d), Y(w.from.z), X(w.to.d), Y(w.to.z)], x = (x1 + x2) / 2, short = Math.hypot(x2 - x1, y2 - y1) < 44, y = short ? Math.max(y1, y2) + 17 : (y1 + y2) / 2; // on a short slope the number hangs below it
      const rows = [`Lereng ${i + 1}${p.all ? `: ${deg(w.deg)}` : ''}`, ...(p.dim ? [`tinggi ${met(w.h)}, lebar ${met(w.w)}`] : [])], hh = rows.length * 14, half = Math.max(...rows.map((t) => t.length)) * 3.3;
      const tx = Math.min(Math.max(x, X(d0) + half), X(d1) - half), low = Math.max(y1, y2) + (short ? 30 : 14), high = Math.min(y1, y2) - 14 - hh; // under the slope first: above it runs the other profile
      const free = (t) => t >= top && t + hh <= bottom - 2 && !used.some((u) => Math.abs(u.x - tx) < u.half + half && t < u.t + u.hh + 4 && u.t < t + hh + 4);
      const t = [low, high, low + 34, high - 34, low + 68, high - 68].find(free); if (t != null) used.push({ x: tx, half, t, hh }); // no room: the number alone, the figures are in the table
      out.push(`<line class="geo-l" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><circle class="geo-d" cx="${x1}" cy="${y1}" r="3.5"/><circle class="geo-d" cx="${x2}" cy="${y2}" r="3.5"/>`);
      notes.push(`${short ? `<line class="geo-k" x1="${x}" y1="${(y1 + y2) / 2}" x2="${x}" y2="${y}"/>` : ''}${t == null ? '' : `<line class="geo-k" x1="${x}" y1="${y}" x2="${tx}" y2="${t > y ? t : t + hh}"/>`}<circle class="geo-d" cx="${x}" cy="${y}" r="9"/><text class="geo-n" x="${x}" y="${y + 4}" text-anchor="middle">${i + 1}</text>`, ...(t == null ? [] : rows).map((r, k) => text(tx, t + 11 + k * 14, r, 'middle', k ? '' : ' font-weight="700"')));
    }
    w.faces.forEach((f, k) => {
      const m = { d: (f.from.d + f.to.d) / 2, z: (f.from.z + f.to.z) / 2 }, t = [p.fdeg && deg(f.deg), p.fh && met(f.h)].filter(Boolean).join(' / ');
      if (t && seen(m) && Math.abs(Y(f.from.z) - Y(f.to.z)) >= 16) out.push(text(X(m.d) + (w.dir < 0 ? -8 : 8), Y(m.z) + 14, `J${k + 1} ${t}`, w.dir < 0 ? 'end' : 'start')); // on the ground side of the face
    });
    if (p.bw) for (const b of w.berms) { const x = (X(b.from.d) + X(b.to.d)) / 2; if (seen(b.from) && seen(b.to) && X(b.to.d) - X(b.from.d) >= 24) out.push(text(x, Y(Math.max(b.from.z, b.to.z)) - 5, met(b.w))); }
  });
  return [...out, ...notes].join('');
}

const PAD = { l: 40, r: 12, t: 14, b: 34 };
let W = 900; // drawn at the size of the screen, so the text stays readable on a phone
const winNow = () => cur.win || [0, cur.sum.length];
function draw() {
  const box = $('sec-chart'); if (!box || !cur) return;
  W = Math.max(300, Math.min(900, Math.round(box.clientWidth) || 900));
  box.innerHTML = chartSvg(cur, W); box.classList.toggle('zoomed', !!cur.win);
  const r = cur.read; if (!r) return;
  const word = r.diff > 0 ? WORDS[cur.against].under : r.diff < 0 ? WORDS[cur.against].over : 'sesuai';
  $('sec-read').innerHTML = [['Jarak', `${n1(r.d, 0)} m`], ['EOM', n1(r.eom, 2)], ['Desain', n1(r.design, 2)], ...(r.final != null ? [['Final', n1(r.final, 2)]] : []), ...(r.diff != null ? [[word[0].toUpperCase() + word.slice(1), `${n1(Math.abs(r.diff), 2)} m`, r.diff > 0 ? 'cut' : r.diff < 0 ? 'over' : '']] : [])].map(([l, v, c = '']) => `<div class="${c}"><dt>${l}</dt><dd>${v}</dd></div>`).join('');
}
let frame = 0;
const redraw = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };
const setWin = (w) => { cur.win = clampWin(w, cur.sum.length); redraw(); };
const zoomBy = (k) => { const [a, b] = winNow(), m = cur.read && cur.read.d >= a && cur.read.d <= b ? cur.read.d : (a + b) / 2; setWin([m - (m - a) * k, m + (b - m) * k]); }; // around the metre being read

// one finger reads (and, zoomed in, slides the view); two fingers zoom. The box keeps the pointers: the svg is redrawn under them
function gestures(box) {
  const on = new Map(); let from = null, slid = false;
  const frac = (x) => { const r = box.firstElementChild.getBoundingClientRect(); return (((x - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r); };
  const begin = () => { const [a, b] = winNow(); from = { a, b, x: [...on.values()].map((x) => a + frac(x) * (b - a)), px: [...on.values()] }; };
  const read = (x) => { const [a, b] = winNow(), d = a + frac(x) * (b - a); cur.read = cur.rows.reduce((p, c) => (Math.abs(c.d - d) < Math.abs(p.d - d) ? c : p)); redraw(); };
  box.addEventListener('pointerdown', (e) => {
    if (!box.querySelector('.sec-svg')) return;
    on.set(e.pointerId, e.clientX); slid = on.size > 1; try { box.setPointerCapture(e.pointerId); } catch { /* already up */ }
    begin(); if (on.size === 1) read(e.clientX);
  });
  box.addEventListener('pointermove', (e) => {
    if (!on.has(e.pointerId)) { if (e.pointerType === 'mouse' && box.querySelector('.sec-svg')) read(e.clientX); return; }
    on.set(e.pointerId, e.clientX);
    const xs = [...on.values()];
    if (xs.length === 2) { // keep the two metres first touched under the two fingers
      const f = xs.map(frac), k = (from.x[1] - from.x[0]) / (f[1] - f[0]);
      if (Number.isFinite(k) && k > 0) setWin([from.x[0] - f[0] * k, from.x[0] + (1 - f[0]) * k]);
    } else if (cur.win) {
      if (!slid && Math.abs(xs[0] - from.px[0]) < 6) return;
      slid = true; const w = from.b - from.a, a = from.x[0] - frac(xs[0]) * w; setWin([a, a + w]);
    } else if (!slid) read(e.clientX);
  });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, (e) => { on.delete(e.pointerId); if (on.size) begin(); });
  for (const t of ['touchstart', 'touchmove']) box.addEventListener(t, (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false }); // two fingers never scroll the page
}

// ---- chart: actual (EOM) solid, monthly design dashed green, final design dashed magenta, previous EOM grey; red = above the design compared with, blue = below ----
function chartSvg({ rows: all, sum, win, prevName, against, read, walls, geoLine }, W) {
  const [d0, d1] = win || [0, sum.length], rows = all.filter((r) => r.d >= d0 && r.d <= d1);
  const zs = rows.flatMap((r) => [r.eom, r.design, r.prev, r.final]).filter((z) => z != null);
  if (!zs.length) return `<p class="hint">Tidak ada EOM atau desain di ${win ? 'bagian' : 'sepanjang garis'} ini.</p>`;
  const L = d1 - d0 || 1, pw = W - PAD.l - PAD.r;
  const fit = oneToOne(L, Math.min(...zs) - 2, Math.max(...zs) + 2, pw, win ? Math.max(200, W * 0.5) : Math.max(150, W * 0.325), Math.max(560, W)), { lo, hi } = fit;
  const H = Math.round(fit.plotH) + PAD.t + PAD.b, X = (d) => PAD.l + ((d - d0) / L) * pw, Y = (z) => PAD.t + ((hi - z) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = (k) => { let s = '', pen = false; for (const r of rows) { if (r[k] == null) { pen = false; continue; } s += `${pen ? 'L' : 'M'}${X(r.d).toFixed(1)},${Y(r[k]).toFixed(1)}`; pen = true; } return s; };
  const fills = []; // one quad per metre where both exist, coloured by sign
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]; if (a.diff == null || b.diff == null || (a.diff === 0 && b.diff === 0)) continue;
    fills.push(`<path class="${a.diff + b.diff > 0 ? 'under' : 'over'}" d="M${X(a.d)},${Y(a.eom)}L${X(b.d)},${Y(b.eom)}L${X(b.d)},${Y(b.ref)}L${X(a.d)},${Y(a.ref)}Z"/>`);
  }
  const step = (s, px) => [1, 2, 5, 10, 20, 50, 100, 200, 500].find((k) => s / k <= px / 45) || 1000;
  const zt = step(hi - lo, fit.plotH), dt = step(L, pw), ticks = [];
  for (let z = Math.ceil(lo / zt) * zt; z <= hi; z += zt) ticks.push(`<line class="grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${Y(z)}" y2="${Y(z)}"/><text x="${PAD.l - 6}" y="${Y(z) + 4}" text-anchor="end">${z}</text>`);
  for (let d = Math.ceil(d0 / dt) * dt; d <= d1; d += dt) ticks.push(`<text x="${X(d)}" y="${H - PAD.b + 16}" text-anchor="middle">${d}</text>`);
  const bends = all.filter((r) => r.bend != null).map((r, i) => (r.d < d0 || r.d > d1 ? '' : `<line class="bend" x1="${X(r.d)}" x2="${X(r.d)}" y1="${PAD.t + 34}" y2="${H - PAD.b}"/><text class="geo-t" x="${X(r.d) + 4}" y="${H - PAD.b - 5}">belok ${i + 1}</text>`)).join('');
  const fin = all.some((r) => r.final != null), w = WORDS[against], cap = (t) => t[0].toUpperCase() + t.slice(1);
  const line = (c, dash) => `<line x2="18" y1="6" y2="6" stroke="${c}" stroke-width="2"${dash ? ' stroke-dasharray="6 4"' : ''}/>`, sw = (c) => `<rect width="12" height="12" class="${c}"/>`;
  let lx = PAD.l + 6, ly = PAD.t;
  const legend = [[line('#10263a'), 'EOM', 22], [line('#16a34a', 1), 'Desain', 22], ...(fin ? [[line('#c026d3', 1), 'Final', 22]] : []), ...(prevName ? [[line('#93a4ae'), 'EOM lama', 22]] : []), ...((walls[geoLine] || []).length && (geoPref().all || geoPref().dim) ? [[line('#b45309'), `Lereng (${LINES[geoLine].toLowerCase().replace('eom', 'EOM')})`, 22]] : []), [sw('under'), cap(w.under), 16], [sw('over'), cap(w.over), 16]]
    .map(([mark, t, dx]) => { const len = dx + t.length * 5.9 + 14; if (lx + len > W - PAD.r) { lx = PAD.l + 6; ly += 17; } const g = `<g transform="translate(${lx},${ly})">${mark}<text x="${dx}" y="10">${t}</text></g>`; lx += len; return g; }).join('');
  const at = read && read.d >= d0 && read.d <= d1 ? `<line id="sec-cursor" x1="${X(read.d)}" x2="${X(read.d)}" y1="${PAD.t}" y2="${H - PAD.b}" stroke="#10263a" stroke-width="1"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="sec-svg" role="img" aria-label="Penampang EOM dan desain, jarak ${Math.round(d0)} sampai ${Math.round(d1)} m">
    <style>.sec-svg text{font:500 12.5px 'Fira Sans Condensed',system-ui,sans-serif;fill:#4b5f6b}.grid{stroke:#d5dee2}.under{fill:rgba(220,38,38,.28)}.over{fill:rgba(37,99,235,.28)}.sec-svg .geo-t{font-size:12px;fill:#10263a;paint-order:stroke;stroke:#fff;stroke-width:3px;stroke-linejoin:round}.geo-l{stroke:#b45309;stroke-width:2}.geo-d{fill:#b45309;stroke:#fff;stroke-width:1}.geo-k{stroke:#b45309;stroke-width:1}.sec-svg .geo-n{fill:#fff;font-weight:700}.bend{stroke:#4b5f6b;stroke-dasharray:3 3}</style>
    <rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>${ticks.join('')}${fills.join('')}
    <path d="${path('prev')}" fill="none" stroke="#93a4ae" stroke-width="1.5"/>
    <path d="${path('final')}" fill="none" stroke="#c026d3" stroke-width="2" stroke-dasharray="6 4"/>
    <path d="${path('design')}" fill="none" stroke="#16a34a" stroke-width="2" stroke-dasharray="6 4"/>
    <path d="${path('eom')}" fill="none" stroke="#10263a" stroke-width="2.2"/>${geoSvg(walls[geoLine] || [], X, Y, d0, d1, [ly + 18, H - PAD.b - (bends ? 20 : 0)])}${bends}${at}
    <text x="${PAD.l}" y="${H - 4}">${d0 === 0 ? 'A' : ''}</text><text x="${W - PAD.r}" y="${H - 4}" text-anchor="end">${d1 === sum.length ? 'A′ (m)' : '(m)'}</text>
    <text x="${W / 2}" y="${H - 4}" text-anchor="middle">${Math.abs(fit.ve - 1) < 0.01 ? 'Skala 1:1' : `Skala tegak ×${n1(fit.ve, 2)}`}</text>${legend}
  </svg>`;
}

const fname = (ext) => `Penampang_${today()}.${ext}`;
export const penampangActions = {
  'sec-csv'() { if (cur) return download(fname('csv'), toCsv(cur.rows), 'text/csv'); },
  'sec-in'() { if (cur) zoomBy(0.5); }, 'sec-out'() { if (cur) zoomBy(2); }, 'sec-all'() { if (cur) { cur.win = null; draw(); } },
  async 'sec-png'() { // what is on screen, always at full width
    if (!cur) return;
    const box = document.createElement('div'); box.innerHTML = chartSvg(cur, 900);
    const svg = box.querySelector('svg'); if (!svg) return;
    try { // a picture of an svg only knows the fonts it carries
      const f = new Uint8Array(await (await fetch('fonts/fira-sans-condensed-latin-500-normal.woff2')).arrayBuffer()); let t = ''; for (const b of f) t += String.fromCharCode(b);
      svg.querySelector('style').textContent += `@font-face{font-family:'Fira Sans Condensed';font-weight:100 900;src:url(data:font/woff2;base64,${btoa(t)})}`;
    } catch { /* the system's own font then */ }
    const w = 1800, h = svg.viewBox.baseVal.height * 2;
    const img = new Image(), url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url);
    const png = await new Promise((r) => c.toBlob(r, 'image/png')); if (!png) throw new Error('Gagal membuat gambar');
    return download(fname('png'), png, 'image/png');
  },
};
