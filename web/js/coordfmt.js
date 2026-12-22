// Coordinate format the user picks by tapping the coordinate bar (like Avenza), kept on this device.
export const FORMATS = [['utm', 'UTM (zona otomatis)'], ['dd', 'Derajat desimal'], ['dms', 'Derajat menit detik'], ['ddm', 'Derajat menit desimal']];
export const coordFmt = () => { try { return localStorage.getItem('gp_coordfmt') || 'utm'; } catch { return 'utm'; } };
export const setCoordFmt = (f) => { try { localStorage.setItem('gp_coordfmt', f); } catch { /* private mode: this session only */ } };

export function fmtLatLon(lat, lon, f) {
  if (f === 'dd') return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  const part = (v, pos, neg) => {
    const a = Math.abs(v), h = v < 0 && a >= 1e-9 ? neg : pos;
    if (f === 'ddm') { const t = Math.round(a * 60000); return `${Math.floor(t / 60000)}°${((t % 60000) / 1000).toFixed(3)}' ${h}`; }
    const t = Math.round(a * 36000); // tenths of a second, so 59.96" rounds into the next minute
    return `${Math.floor(t / 36000)}°${String(Math.floor((t % 36000) / 600)).padStart(2, '0')}'${((t % 600) / 10).toFixed(1).padStart(4, '0')}" ${h}`;
  };
  return `${part(lat, 'N', 'S')}, ${part(lon, 'E', 'W')}`;
}

// Decimal, DMS or DDM, hemisphere letter before or after (N/S/E/W or U/S/T/B); null when it is not a lat/lon.
export function parseLatLon(text) {
  let s = String(text).toUpperCase();
  if (!s.includes('.')) s = s.replace(/(\d),(\d)/g, '$1.$2'); // "2,5" is a decimal comma when no dots are used
  const toks = s.match(/-?\d+(?:\.\d+)?|[NSEWUTB]/g) || [], isNum = (t) => /\d/.test(t);
  let parts = [];
  if (!toks.some((t) => !isNum(t))) {
    if (!toks.length || toks.length % 2 || toks.length > 6) return null;
    const h = toks.length / 2; parts = [{ n: toks.slice(0, h).map(Number) }, { n: toks.slice(h).map(Number) }];
  } else {
    const prefix = !isNum(toks[0]); let g = { n: [], h: null };
    for (const t of toks) {
      if (isNum(t)) g.n.push(Number(t));
      else if (prefix) { if (g.n.length) parts.push(g); g = { n: [], h: t }; } else { g.h = t; parts.push(g); g = { n: [], h: null }; }
    }
    if (g.n.length) parts.push(g);
  }
  if (parts.length !== 2) return null;
  const val = ({ n, h }) => {
    if (!n.length || n.length > 3 || n.slice(1).some((x) => x < 0 || x >= 60)) return NaN;
    const v = Math.abs(n[0]) + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
    return n[0] < 0 || Object.is(n[0], -0) || h === 'S' || h === 'W' || h === 'B' ? -v : v;
  };
  const isLon = (p) => 'EWTB'.includes(p.h || '-') && p.h != null;
  const [a, b] = isLon(parts[0]) || ('NSU'.includes(parts[1].h || '-') && parts[1].h != null) ? [parts[1], parts[0]] : parts;
  const lat = val(a), lon = val(b);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
