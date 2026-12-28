// The readings of one instrument over time: a line above, bars below (or one of the two, taller), one axis of dates. A finger (or an arrow key) reads one date.
const DAY = 86400000, LEFT = 40, RIGHT = 12, TOP = 34, GAP = 44, FOOT = 22, ms = (d) => Date.parse(`${d}T00:00:00Z`);
const nice = (x, steps = [1, 2, 5, 10]) => { const s = 10 ** Math.floor(Math.log10(x || 1)); return steps.map((k) => k * s).find((k) => k >= x * 0.999); };
const num = (v) => String(Math.round(v * 1000) / 1000).replace('.', ',').replace('-', '−'), day = (t, year) => new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', ...(year ? { year: '2-digit' } : {}), timeZone: 'UTC' });

// the straight line that fits best (least squares, real days between readings): its value at the first and last date, and the change per day. null under three readings
export function fit(data) {
  const n = data.length; if (n < 3) return null; const x = data.map((p) => (ms(p.date) - ms(data[0].date)) / DAY), mx = x.reduce((a, b) => a + b) / n, my = data.reduce((a, p) => a + p.v, 0) / n;
  const k = x.reduce((a, q, i) => a + (q - mx) * (data[i].v - my), 0) / x.reduce((a, q) => a + (q - mx) ** 2, 0), from = my - k * mx; return { from, to: from + k * x[n - 1], perDay: k };
}

// line: { title, data: [{ date, v, r }], color, zero, limits: [{ v, label, color }] }, bars: { title, data: [{ date, v, color }] }; onRead(r) gets the row being read
// show: which parts; trend adds the dashed line of fit() to each
export function readingChart(el, line, bars, onRead, show = { line: true, bars: true }) {
  let at = line.data.length - 1, move = null, nearest = null;
  const draw = () => {
    const W = Math.max(240, el.clientWidth), D = line.data, B = bars.data, all = [...D, ...B].map((p) => ms(p.date)), H1 = !show.line ? 0 : show.bars ? 132 : 200, H2 = !show.bars ? 0 : show.line ? bars.height || 52 : 200, barTop = TOP + (show.line ? H1 + GAP : 0), base = show.bars ? barTop + H2 : TOP + H1, H = base + FOOT, pad = B.length ? DAY / 2 : 0;
    const t0 = Math.min(...all) - pad, t1 = Math.max(...all, t0 + DAY) + pad, X = (t) => LEFT + ((t - t0) / (t1 - t0)) * (W - LEFT - RIGHT), x = (d) => X(ms(d)), f = (q) => q.toFixed(1);
    const vs = D.map((p) => p.v), limits = (line.limits || []).filter((k) => k.v <= Math.max(...vs) * 1.6), min = Math.min(...vs, ...(line.zero ? [0] : [])), max = Math.max(...vs, ...limits.map((k) => k.v));
    const step = nice(((max - min) || Math.abs(max) * 0.02 || 1) / 3), lo = Math.floor(min / step + 1e-9) * step, hi = Math.max(Math.ceil(max / step - 1e-9) * step, lo + step), y = (q) => TOP + H1 - ((q - lo) / (hi - lo)) * H1, ticks = [];
    for (let q = lo; q <= hi + step / 2; q += step) ticks.push(q);
    const top = nice(Math.max(...B.map((p) => p.v), 0) || 1, [1, 1.5, 2, 3, 4, 5, 6, 8, 10]), bw = Math.max(1.5, Math.min(14, (DAY / (t1 - t0)) * (W - LEFT - RIGHT) - 2));
    const far = (q) => Math.abs(vs[0] - q) < Math.abs(vs[vs.length - 1] - q); // the name of a limit stands at the end where the line is not in its way
    const days = Math.round((t1 - t0) / DAY), n = Math.min(Math.floor((W - LEFT) / 84), Math.max(1, days)), dates = Array.from({ length: n }, (_, i) => Math.round((t0 + pad + ((t1 - t0 - 2 * pad) * i) / Math.max(1, n - 1)) / DAY) * DAY);
    const trend = (data, Y, low, high) => { // cut off where it would leave its own part
      const t = show.trend && fit(data); if (!t) return ''; let s = 0, e = 1; const d = t.to - t.from;
      if (d) for (const q of [low, high]) { const k = (q - t.from) / d; if ((q === low) === (d > 0)) s = Math.max(s, k); else e = Math.min(e, k); } if (s >= e) return '';
      const a = x(data[0].date), b = x(data[data.length - 1].date), at2 = (k) => `${f(a + (b - a) * k)} ${f(Y(t.from + d * k))}`; return `<path class="tr" d="M${at2(s)}L${at2(e)}"/>`;
    };
    const yb = (q) => base - (q / top) * H2, barTicks = H2 > 100 ? [0, top / 4, top / 2, (top * 3) / 4, top] : H2 > 60 ? [0, top / 2, top] : [0, top];
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" tabindex="0" role="img" aria-label="${[show.line && line.title, show.bars && bars.title].filter(Boolean).join(' dan ')}, ${D.length} bacaan. Panah kiri dan kanan untuk membaca tiap tanggal.">
      ${show.line ? `<text class="ttl" x="0" y="13">${line.title}</text>${ticks.map((q) => `<path class="${q === lo ? 'ax' : 'gr'}" d="M${LEFT} ${f(y(q))}H${W - RIGHT}"/><text x="${LEFT - 7}" y="${f(y(q) + 4)}" text-anchor="end">${num(q)}</text>`).join('')}` : ''}
      ${show.bars ? `<text class="ttl" x="0" y="${show.line ? barTop - 15 : 13}">${bars.title}</text>${barTicks.map((q) => `<path class="${q ? 'gr' : 'ax'}" d="M${LEFT} ${f(yb(q))}H${W - RIGHT}"/><text x="${LEFT - 7}" y="${f(yb(q) + 4)}" text-anchor="end">${num(q)}</text>`).join('')}
      ${B.filter((q) => q.v > 0).map((q) => { const h = Math.max(1, (q.v / top) * H2); return `<rect x="${f(x(q.date) - bw / 2)}" y="${f(base - h)}" width="${f(bw)}" height="${f(h)}" fill="${q.color}"/>`; }).join('')}${trend(B, yb, 0, top)}` : ''}
      ${dates.map((t, i) => `<text x="${f(X(t))}" y="${H - 4}" text-anchor="${n > 1 && i === n - 1 ? 'end' : i ? 'middle' : 'start'}">${day(t, days > 330)}</text>`).join('')}<path class="cur"/>
      ${show.line ? `${limits.map((k) => `<path class="lim" d="M${LEFT} ${f(y(k.v))}H${W - RIGHT}" stroke="${k.color}"/><text class="limt" ${far(k.v) ? `x="${W - RIGHT - 6}" text-anchor="end"` : `x="${LEFT + 6}"`} y="${f(y(k.v) - 4)}">${k.label} ${num(k.v)}</text>`).join('')}
      <polyline points="${D.map((q) => `${f(x(q.date))},${f(y(q.v))}`).join(' ')}" fill="none" stroke="${line.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${D.length <= 16 ? D.map((q) => `<circle cx="${f(x(q.date))}" cy="${f(y(q.v))}" r="2.6" fill="${line.color}"/>`).join('') : ''}${trend(D, y, lo, hi)}` : ''}
      <circle class="now" r="5.5" fill="${line.color}" stroke="#fff" stroke-width="2"${show.line ? '' : ' hidden'}/></svg>`;
    move = () => { const q = D[at], a = f(x(q.date)), dot = el.querySelector('.now'); el.querySelector('.cur').setAttribute('d', `M${a} ${TOP}V${base}`); dot.setAttribute('cx', a); dot.setAttribute('cy', f(y(q.v))); };
    nearest = (clientX) => { const b = el.firstElementChild.getBoundingClientRect(), a = ((clientX - b.left) / b.width) * W, d = (i) => Math.abs(x(D[i].date) - a); return D.reduce((best, _, i) => (d(i) < d(best) ? i : best), 0); };
    move();
  };
  const read = (i) => { if (i === at) return; at = i; move(); onRead(line.data[at].r); };
  // listeners on the box, not on the svg: a finger that is dragging keeps its hold when the svg is drawn again
  el.onpointerdown = el.onpointermove = (e) => read(nearest(e.clientX)); el.onpointerleave = (e) => { if (e.pointerType === 'mouse') read(line.data.length - 1); };
  el.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); read(Math.max(0, Math.min(line.data.length - 1, at + s))); } };
  draw(); onRead(line.data[at].r);
  el.ro?.disconnect(); let w = el.clientWidth; const ro = el.ro = new ResizeObserver(() => { if (!el.isConnected) return ro.disconnect(); if (el.clientWidth !== w) { w = el.clientWidth; draw(); } }); ro.observe(el);
}
