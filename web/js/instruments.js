// Instrument readings -> the columns of the owner's Excel files, and the crack meter warning level. Pure, tested in node.

const byDate = (rs) => [...rs].sort((a, b) => a.date.localeCompare(b.date));
const rainOf = (rain, pit, date) => rain.find((r) => r.pit === pit && r.date === date) || null;
const DAY = 86400000;

// GWL: Elevation of Water Level = Elevation - depth; Deviasi Yesterday = previous depth - depth
export function gwlRows(inst, readings, rain = []) {
  let prev = null;
  return byDate(readings).map(({ date, vals }) => {
    const depth = vals.depth ?? null;
    const row = { date, depth, elev: inst.z != null && depth != null ? inst.z - depth : null, dev: prev != null && depth != null ? prev - depth : null, rain: rainOf(rain, inst.pit, date)?.mm ?? null };
    if (depth != null) prev = depth;
    return row;
  });
}

// crack meter: ΔH, ΔV from the previous reading (the first counts from zero); rate per day over the real gap; total = √(H²+V²)
export function crackRows(readings) {
  let prev = null;
  return byDate(readings).map(({ date, vals }) => {
    const h = vals.h ?? 0, v = vals.v ?? 0;
    const dh = h - (prev?.h ?? 0), dv = v - (prev?.v ?? 0);
    const days = prev ? Math.max(1, Math.round((Date.parse(date) - Date.parse(prev.date)) / DAY)) : 1;
    prev = { h, v, date };
    return { date, h, v, dh, dv, days, rate: Math.hypot(dh, dv) / days, total: Math.hypot(h, v) };
  });
}

export const LEVELS = [
  { label: 'Normal', color: '#16a34a' },
  { label: 'Waspada', color: '#eab308' },
  { label: 'Siaga', color: '#f97316' },
  { label: 'Awas', color: '#dc2626' },
];
// 0 normal .. 3 awas: the higher of rate (cm/day) and total (cm) against the admin's [waspada, siaga, awas]
export function crackLevel({ rate, total }, limits = {}) {
  const lv = (x, t) => (Array.isArray(t) ? t.filter((k) => k != null && x >= k).length : 0);
  return Math.max(lv(rate, limits.rate), lv(total, limits.total));
}

export function drainRows(inst, readings, rain = []) {
  return byDate(readings).map(({ date, vals }) => {
    const r = rainOf(rain, inst.pit, date);
    return { date, debit: vals.debit ?? null, hours: r?.hours ?? null, rain: r?.mm ?? null };
  });
}
