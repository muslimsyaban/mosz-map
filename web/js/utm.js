// WGS84 <-> UTM, Krüger series (Karney 2011), accurate to well under 1 mm here.
// Everything is STORED in zone 50N metres (lossless across Indonesia); other zones are for showing, typing and measuring.
const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, E0 = 500000;
const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n;
const A = a / (1 + n) * (1 + n2 / 4 + n4 / 64);
const alpha = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180, 13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440, 61 * n3 / 240 - 103 * n4 / 140, 49561 * n4 / 161280];
const beta = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360, n2 / 48 + n3 / 15 - 437 * n4 / 1440, 17 * n3 / 480 - 37 * n4 / 840, 4397 * n4 / 161280];
const e = Math.sqrt(f * (2 - f));
const R = Math.PI / 180;

const HOME = { zone: 50, south: false };
const lon0 = (z) => (z.zone * 6 - 183) * R, n00 = (z) => (z.south ? 1e7 : 0);
export const zoneOf = (lat, lon) => ({ zone: Math.min(60, Math.floor((lon + 180) / 6) + 1), south: lat < 0 });
export const zoneName = (z) => `${z.zone}${z.south ? 'S' : 'N'}`;
export const parseZone = (s) => { const m = /^\s*(\d{1,2})\s*([NS])\s*$/i.exec(s); return m && +m[1] >= 1 && +m[1] <= 60 ? { zone: +m[1], south: m[2].toUpperCase() === 'S' } : null; };
export const toUtm50 = (lat, lon) => toUtm(lat, lon, HOME);
export const fromUtm50 = (e, n) => fromUtm(e, n, HOME);

// stored metres -> metres of the zone they lie in, so lengths and areas are true; zone 50 comes back untouched
export function localPts(pts) {
  if (!pts.length) return pts;
  const g = fromUtm50(...pts[0]), z = zoneOf(g.lat, g.lon);
  if (z.zone === 50) return pts;
  return pts.map(([e, n]) => { const p = fromUtm50(e, n), u = toUtm(p.lat, p.lon, z); return [u.e, u.n]; });
}

export function toUtm(lat, lon, z) {
  const phi = lat * R, lam = lon * R - lon0(z);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  for (let j = 1; j <= 4; j++) {
    x += alpha[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    y += alpha[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return { e: E0 + k0 * A * x, n: n00(z) + k0 * A * y };
}

export function fromUtm(easting, northing, z) {
  const xi = (northing - n00(z)) / (k0 * A), eta = (easting - E0) / (k0 * A);
  let xp = xi, ep = eta;
  for (let j = 1; j <= 4; j++) {
    xp -= beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    ep -= beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xp) / Math.cosh(ep));
  let phi = chi; // conformal latitude -> geodetic latitude
  for (let i = 0; i < 8; i++) {
    const es = e * Math.sin(phi);
    phi = 2 * Math.atan(Math.tan(Math.PI / 4 + chi / 2) * Math.pow((1 + es) / (1 - es), e / 2)) - Math.PI / 2;
  }
  return { lat: phi / R, lon: (lon0(z) + Math.atan2(Math.sinh(ep), Math.cos(xp))) / R };
}
