// The readings of one instrument over time: a line above, bars below, one axis of dates. A finger (or an arrow key) reads one date.
const DAY = 86400000, LEFT = 40, RIGHT = 12, TOP = 34, H1 = 132, GAP = 44, H2 = 52, FOOT = 22, ms = (d) => Date.parse(`${d}T00:00:00Z`);
const nice = (x, steps = [1, 2, 5, 10]) => { const s = 10 ** Math.floor(Math.log10(x || 1)); return steps.map((k) => k * s).find((k) => k >= x * 0.999); };
const num = (v) => String(Math.round(v * 1000) / 1000).replace('.', ',').replace('-', '−'), day = (t, year) => new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', ...(year ? { year: '2-digit' } : {}), timeZone: 'UTC' });

// line: { title, data: [{ date, v, r }], color, zero, limits: [{ v, label, color }] }, bars: { title, data: [{ date, v, color }] }; onRead(r) gets the row being read
export function readingChart(el, line, bars, onRead) {
  let at = line.data.length - 1, move = null, nearest = null;
  const draw = () => {
    const W = Math.max(240, el.clientWidth), D = line.data, B = bars.data, all = [...D, ...B].map((p) => ms(p.date)), H = TOP + H1 + GAP + H2 + FOOT, pad = B.length ? DAY / 2 : 0;
    const t0 = Math.min(...all) - pad, t1 = Math.max(...all, t0 + DAY) + pad, X = (t) => LEFT + ((t - t0) / (t1 - t0)) * (W - LEFT - RIGHT), x = (d) => X(ms(d)), f = (q) => q.toFixed(1);
    const vs = D.map((p) => p.v), limits = (line.limits || []).filter((k) => k.v <= Math.max(...vs) * 1.6), min = Math.min(...vs, ...(line.zero ? [0] : [])), max = Math.max(...vs, ...limits.map((k) => k.v));
    const step = nice(((max - min) || Math.abs(max) * 0.02 || 1) / 3), lo = Math.floor(min / step + 1e-9) * step, hi = Math.max(Math.ceil(max / step - 1e-9) * step, lo + step), y = (q) => TOP + H1 - ((q - lo) / (hi - lo)) * H1, ticks = [];
    for (let q = lo; q <= hi + step / 2; q += step) ticks.push(q);
    const base = TOP + H1 + GAP + H2, top = nice(Math.max(...B.map((p) => p.v), 0) || 1, [1, 1.5, 2, 3, 4, 5, 6, 8, 10]), bw = Math.max(1.5, Math.min(14, (DAY / (t1 - t0)) * (W - LEFT - RIGHT) - 2));
    const far = (q) => Math.abs(vs[0] - q) < Math.abs(vs[vs.length - 1] - q); // the name of a limit stands at the end where the line is not in its way
    const days = Math.round((t1 - t0) / DAY), n = Math.min(Math.floor((W - LEFT) / 84), Math.max(1, days)), dates = Array.from({ length: n }, (_, i) => Math.round((t0 + pad + ((t1 - t0 - 2 * pad) * i) / Math.max(1, n - 1)) / DAY) * DAY);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" tabindex="0" role="img" aria-label="${line.title} dan ${bars.title}, ${D.length} bacaan. Panah kiri dan kanan untuk membaca tiap tanggal.">
      <text class="ttl" x="0" y="13">${line.title}</text>${ticks.map((q) => `<path class="${q === lo ? 'ax' : 'gr'}" d="M${LEFT} ${f(y(q))}H${W - RIGHT}"/><text x="${LEFT - 7}" y="${f(y(q) + 4)}" text-anchor="end">${num(q)}</text>`).join('')}
      <text class="ttl" x="0" y="${TOP + H1 + GAP - 15}">${bars.title}</text>${[[base - H2, num(top), 'gr'], [base, '0', 'ax']].map(([v, t, c]) => `<path class="${c}" d="M${LEFT} ${v}H${W - RIGHT}"/><text x="${LEFT - 7}" y="${v + 4}" text-anchor="end">${t}</text>`).join('')}
      ${B.filter((q) => q.v > 0).map((q) => { const h = Math.max(1, (q.v / top) * H2); return `<rect x="${f(x(q.date) - bw / 2)}" y="${f(base - h)}" width="${f(bw)}" height="${f(h)}" fill="${q.color}"/>`; }).join('')}
      ${dates.map((t, i) => `<text x="${f(X(t))}" y="${H - 4}" text-anchor="${n > 1 && i === n - 1 ? 'end' : i ? 'middle' : 'start'}">${day(t, days > 330)}</text>`).join('')}<path class="cur"/>
      ${limits.map((k) => `<path class="lim" d="M${LEFT} ${f(y(k.v))}H${W - RIGHT}" stroke="${k.color}"/><text class="limt" ${far(k.v) ? `x="${W - RIGHT - 6}" text-anchor="end"` : `x="${LEFT + 6}"`} y="${f(y(k.v) - 4)}">${k.label} ${num(k.v)}</text>`).join('')}
      <polyline points="${D.map((q) => `${f(x(q.date))},${f(y(q.v))}`).join(' ')}" fill="none" stroke="${line.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${D.length <= 16 ? D.map((q) => `<circle cx="${f(x(q.date))}" cy="${f(y(q.v))}" r="2.6" fill="${line.color}"/>`).join('') : ''}
      <circle class="now" r="5.5" fill="${line.color}" stroke="#fff" stroke-width="2"/></svg>`;
    move = () => { const q = D[at], a = f(x(q.date)), dot = el.querySelector('.now'); el.querySelector('.cur').setAttribute('d', `M${a} ${TOP}V${base}`); dot.setAttribute('cx', a); dot.setAttribute('cy', f(y(q.v))); };
    nearest = (clientX) => { const b = el.firstElementChild.getBoundingClientRect(), a = ((clientX - b.left) / b.width) * W, d = (i) => Math.abs(x(D[i].date) - a); return D.reduce((best, _, i) => (d(i) < d(best) ? i : best), 0); };
    move();
  };
  const read = (i) => { if (i === at) return; at = i; move(); onRead(line.data[at].r); };
  // listeners on the box, not on the svg: a finger that is dragging keeps its hold when the svg is drawn again
  el.onpointerdown = el.onpointermove = (e) => read(nearest(e.clientX)); el.onpointerleave = (e) => { if (e.pointerType === 'mouse') read(line.data.length - 1); };
  el.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); read(Math.max(0, Math.min(line.data.length - 1, at + s))); } };
  draw(); onRead(line.data[at].r);
  let w = el.clientWidth; const ro = new ResizeObserver(() => { if (!el.isConnected) return ro.disconnect(); if (el.clientWidth !== w) { w = el.clientWidth; draw(); } }); ro.observe(el);
}
