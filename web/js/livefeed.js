// Live: what happened in the field, newest first, and where each person last recorded something. Pure, tested in node.
import { gwlRows, crackRows, drainRows, crackLevel, hasLimits } from './instruments.js';
import { dayOf } from './ui.js';

const at = (iso) => Date.parse(iso);
const endOf = (g) => (g.type === 'Point' ? g.coordinates : g.coordinates[g.coordinates.length - 1]);
export const placeOf = (x) => { if (x.geom) { const [e, n] = endOf(x.geom); return { e, n }; } return x.e != null && x.n != null ? { e: x.e, n: x.n } : null; };

// When a point was recorded: the clock of the phone, never later than its arrival. An edit overwrites that time; then its first arrival is the best that is left.
export const timed = (rows, me) => rows.filter((f) => !f.local).map((f) => {
  const made = at(f.created_at || f.updated_at), t = Math.min(at(f.updated_at), at(f.synced_at || f.updated_at)), edited = t > made + 60000;
  return { ...f, t, edited, made: edited ? made : t, maker: f.created_by || me, by: edited ? f.updated_by : f.created_by || me };
});

// every active instrument with its computed rows; each row knows who read it, when, and its warning level
export function withRows(d) {
  const of = new Map(); for (const r of d.readings) { if (!of.has(r.instrument_id)) of.set(r.instrument_id, []); of.get(r.instrument_id).push(r); }
  return d.instruments.filter((i) => i.active !== false).map((i) => {
    const rs = (of.get(i.id) || []).sort((a, b) => a.date.localeCompare(b.date)), warns = i.kind === 'crack' && hasLimits(i.limits);
    const rows = i.kind === 'gwl' ? gwlRows(i, rs, d.rainfall) : i.kind === 'crack' ? crackRows(rs) : drainRows(i, rs, d.rainfall);
    rows.forEach((r, k) => { r.by = rs[k].member_id; r.t = at(rs[k].updated_at); r.level = warns ? crackLevel(r, i.limits) : null; });
    const last = rows[rows.length - 1] || null;
    return { ...i, rows, last, level: last ? last.level : null };
  });
}

// One line per point (its latest change) and one per instrument and day of typing, so a history imported from Excel does not flood the list.
export function feed(points, insts) {
  const out = points.map((f) => ({ id: f.id, f, pit: f.pit, t: f.t, by: f.by, edited: f.edited }));
  for (const i of insts) {
    const days = new Map(); for (const r of i.rows) { const d = dayOf(new Date(r.t)), old = days.get(d); if (!old || r.date > old.date) days.set(d, r); }
    for (const r of days.values()) out.push({ id: `${i.id} ${r.date}`, i, r, pit: i.pit, t: r.t, by: r.by });
  }
  return out.sort((a, b) => b.t - a.t);
}

// Where people last recorded something in the field. Office work says nothing about where someone stands: pit limits, later edits, readings of other days.
export function lastPlaces(points, insts, names) {
  const last = new Map(), seen = (id, t, x) => { const p = placeOf(x); if (names[id] && p && !(last.get(id)?.t >= t)) last.set(id, { id, name: names[id], t, x, pit: x.pit, ...p }); };
  for (const f of points) if (f.type_code !== 'batas') seen(f.maker, f.made, f);
  for (const i of insts) for (const r of i.rows) if (r.date === dayOf(new Date(r.t))) seen(r.by, r.t, i);
  return [...last.values()].sort((a, b) => b.t - a.t);
}
export const initials = (name) => { const w = String(name).trim().split(/\s+/); return ((w[0]?.[0] || '?') + (w.length > 1 ? w[w.length - 1][0] : w[0]?.[1] || '')).toUpperCase().replace(/[^\p{L}\p{N}?]/gu, ''); };
