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

// read either way: the total since it was installed, or what it moved since the last reading. One gives the other, without float dust.
export const crackOther = (prev, { total, moved }) => Math.round((moved == null ? total - (prev ?? 0) : (prev ?? 0) + moved) * 1000) / 1000;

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

// The map starts with points and lines only: each kind of instrument is hidden until it is ticked in Lapisan. The ones no longer in use are a group of their own ('xgwl').
export const groupOf = (i) => (i.active === false ? `x${i.kind}` : i.kind);
export const groupOff = (off, g) => off?.[g] ?? true;

// what a reading of each kind holds
export const FIELDS = { gwl: [['depth', 'Water depth', 'm']], drainhole: [['debit', 'Debit', 'liter/detik']], crack: [['h', 'Horizontal', 'cm'], ['v', 'Vertikal', 'cm']] };

const NUMBERED = /^(.*?)(\d+)$/;
// the ID that comes after the last one of this kind (in this pit when there is one): NGP_25_07 in 2026 -> NGP_26_01, CM_P6_07 -> CM_P6_08
export function nextId(list, kind, pit, year = new Date().getFullYear() % 100) {
  const of = list.filter((i) => i.kind === kind && NUMBERED.test(i.id)), here = of.filter((i) => i.pit === pit);
  const last = (here.length ? here : of).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })).pop(); if (!last) return '';
  const [, old, no] = last.id.match(NUMBERED), stem = old.replace(/_(2\d)_$/, (m, y) => (Number(y) < year ? `_${year}_` : m));
  const used = list.map((i) => i.id.match(NUMBERED)).filter((m) => m && m[1].toUpperCase() === stem.toUpperCase()).map((m) => Number(m[2]));
  return stem + String(Math.max(0, ...used) + 1).padStart(no.length, '0');
}

export const hasLimits = (l) => ['rate', 'total'].some((k) => Array.isArray(l?.[k]) && l[k].some((x) => x != null));
// a new crack meter starts with the warning limits of the newest one in its pit (or anywhere); null when nobody set any
export function borrowedLimits(list, pit) {
  const of = list.filter((i) => i.kind === 'crack' && hasLimits(i.limits)).sort((a, b) => (b.pit === pit) - (a.pit === pit) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return of[0] ? { from: of[0].id, limits: of[0].limits } : null;
}

// the admin's three limits as typed: "1, 2, 5", "0,5; 1; 2", "1,2,5". [] when empty, null when it is not three rising numbers (or fewer)
export function parseLimits(text) {
  const s = String(text || '').trim(); if (!s) return [];
  const parts = (s.includes(';') ? s.split(';') : /\s/.test(s) ? s.split(/,?\s+/) : s.split(',')).map((x) => x.trim()).filter(Boolean), v = parts.map((x) => Number(x.replace(',', '.')));
  return v.length <= 3 && v.every((x, i) => x >= 0 && (!i || x > v[i - 1])) ? v : null;
}
