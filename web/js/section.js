// Cross-section A-A': EOM (actual), design and the previous EOM sampled every metre. Pure, tested in node.

// every `step` metres along a line of two or more points, its ends and bends included; bend = how sharply it turns there, in degrees
export function samplePath(line, step = 1) {
  const pts = line.filter((p, i) => !i || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1]), out = [], r3 = (v) => Math.round(v * 1000) / 1000;
  const dir = (i) => Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
  let at = 0; // metres to the start of this stretch
  for (let i = 0; i < pts.length - 1; i++) {
    const [e0, n0] = pts[i], [e1, n1] = pts[i + 1], L = Math.hypot(e1 - e0, n1 - n0), turn = i ? Math.abs(dir(i) - dir(i - 1)) * (180 / Math.PI) : 0;
    out.push({ d: r3(at), e: e0, n: n0, ...(i ? { bend: Math.min(turn, 360 - turn) } : {}) });
    for (let d = (Math.floor(at / step) + 1) * step; d < at + L; d += step) out.push({ d, e: e0 + ((e1 - e0) * (d - at)) / L, n: n0 + ((n1 - n0) * (d - at)) / L });
    at += L;
  }
  const [e, n] = pts[pts.length - 1]; out.push({ d: r3(at), e, n });
  return out;
}

// ref = the design compared with (monthly, or the final/yearly one); diff = EOM - ref: positive = not dug down to design yet, negative = over-dig
export function buildProfile(samples, eom, design, prev, final = [], against = 'design') {
  const ref = against === 'final' ? final : design;
  return samples.map((p, i) => ({ ...p, eom: eom[i], design: design[i], prev: prev[i], final: final[i], ref: ref[i], diff: less(eom[i], ref[i]) }));
}

const less = (a, b) => (a != null && b != null ? a - b : null);

// the part of the line on screen, kept on the line and at least 10 m long; null = all of it
export function clampWin([a, b], L) {
  const w = Math.max(b - a, 10); if (w >= L) return null;
  const from = Math.min(Math.max((a + b - w) / 2, 0), L - w);
  return [from, from + w];
}

export function summarize(rows) {
  const length = rows.length ? rows[rows.length - 1].d : 0;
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
  return { length, under, over, areaUnder, areaOver };
}

const f = (v, d) => (v == null ? '' : v.toFixed(d));
export function toCsv(rows) {
  const fin = rows.some((r) => r.final != null);
  return [`Jarak (m),Easting,Northing,Z EOM,Z desain,Z EOM sebelumnya,EOM - desain${fin ? ',Z desain final,EOM - final' : ''}`,
    ...rows.map((r) => [Math.round(r.d * 1000) / 1000, f(r.e, 1), f(r.n, 1), f(r.eom, 2), f(r.design, 2), f(r.prev, 2), f(less(r.eom, r.design), 2), ...(fin ? [f(r.final, 2), f(less(r.eom, r.final), 2)] : [])].join(','))].join('\n');
}

// Chart at 1:1 (vertical scale = horizontal): grow the plot height up to maxH, else widen the Z range around the data.
// ve < 1 only when a short line crosses a tall wall; the chart then says so.
export function oneToOne(L, lo, hi, plotW, minH = 292, maxH = 900) {
  const plotH = Math.min(maxH, Math.max(minH, (plotW * (hi - lo)) / L));
  const span = Math.max(hi - lo, (plotH * L) / plotW), mid = (lo + hi) / 2;
  return { lo: mid - span / 2, hi: mid + span / 2, plotH, ve: plotH / span / (plotW / L) };
}
