// Cross-section A-A': EOM (actual), design and the previous EOM sampled every metre. Pure, tested in node.

export function samplePoints([e0, n0], [e1, n1], step = 1) {
  const L = Math.hypot(e1 - e0, n1 - n0), out = [];
  for (let d = 0; d < L; d += step) out.push({ d, e: e0 + ((e1 - e0) * d) / L, n: n0 + ((n1 - n0) * d) / L });
  out.push({ d: Math.round(L * 1000) / 1000, e: e1, n: n1 });
  return out;
}

// diff = EOM - design: positive = not dug down to design yet, negative = over-dig
export function buildProfile(samples, eom, design, prev) {
  return samples.map((p, i) => ({ ...p, eom: eom[i], design: design[i], prev: prev[i], diff: eom[i] != null && design[i] != null ? eom[i] - design[i] : null }));
}

export function summarize(rows) {
  const length = rows.length ? rows[rows.length - 1].d : 0;
  const g = rows.filter((r) => r.eom != null);
  let overall = null;
  if (g.length >= 2) {
    const hi = g.reduce((a, r) => (r.eom > a.eom ? r : a)), lo = g.reduce((a, r) => (r.eom < a.eom ? r : a));
    const dd = Math.abs(lo.d - hi.d);
    if (hi.eom === lo.eom) overall = { deg: 0, from: g[0].d, to: g[g.length - 1].d }; // flat ground
    else if (dd > 0) overall = { deg: (Math.atan2(hi.eom - lo.eom, dd) * 180) / Math.PI, from: Math.min(hi.d, lo.d), to: Math.max(hi.d, lo.d) };
  }
  let under = null, over = null, areaUnder = 0, areaOver = 0;
  for (const r of rows) {
    if (r.diff == null) continue;
    if (r.diff > 0 && (!under || r.diff > under.diff)) under = r;
    if (r.diff < 0 && (!over || r.diff < over.diff)) over = r;
  }
  for (let i = 1; i < rows.length; i++) { // trapezoids, split where the difference changes sign
    const a = rows[i - 1], b = rows[i];
    if (a.diff == null || b.diff == null) continue;
    const dx = b.d - a.d;
    if (a.diff >= 0 && b.diff >= 0) areaUnder += ((a.diff + b.diff) / 2) * dx;
    else if (a.diff <= 0 && b.diff <= 0) areaOver -= ((a.diff + b.diff) / 2) * dx;
    else { const t = a.diff / (a.diff - b.diff); const [p, q] = [(a.diff * t * dx) / 2, (b.diff * (1 - t) * dx) / 2];
      if (a.diff > 0) { areaUnder += p; areaOver -= q; } else { areaOver -= p; areaUnder += q; } }
  }
  return { length, overall, under, over, areaUnder, areaOver };
}

const f = (v, d) => (v == null ? '' : v.toFixed(d));
export function toCsv(rows) {
  return ['Jarak (m),Easting,Northing,Z EOM,Z desain,Z EOM sebelumnya,EOM - desain',
    ...rows.map((r) => [Math.round(r.d * 1000) / 1000, f(r.e, 1), f(r.n, 1), f(r.eom, 2), f(r.design, 2), f(r.prev, 2), f(r.diff, 2)].join(','))].join('\n');
}

// Chart at 1:1 (vertical scale = horizontal): grow the plot height up to maxH, else widen the Z range around the data.
// ve < 1 only when a short line crosses a tall wall; the chart then says so.
export function oneToOne(L, lo, hi, plotW, minH = 292, maxH = 900) {
  const plotH = Math.min(maxH, Math.max(minH, (plotW * (hi - lo)) / L));
  const span = Math.max(hi - lo, (plotH * L) / plotW), mid = (lo + hi) / 2;
  return { lo: mid - span / 2, hi: mid + span / 2, plotH, ve: plotH / span / (plotW / L) };
}
