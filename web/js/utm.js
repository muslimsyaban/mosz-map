// WGS84 <-> UTM zone 50N (EPSG:32650), Krüger series (Karney 2011), accurate to well under 1 mm here.
const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, E0 = 500000, LON0 = 117 * Math.PI / 180;
const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n;
const A = a / (1 + n) * (1 + n2 / 4 + n4 / 64);
const alpha = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180, 13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440, 61 * n3 / 240 - 103 * n4 / 140, 49561 * n4 / 161280];
const beta = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360, n2 / 48 + n3 / 15 - 437 * n4 / 1440, 17 * n3 / 480 - 37 * n4 / 840, 4397 * n4 / 161280];
const e = Math.sqrt(f * (2 - f));
const R = Math.PI / 180;

export function toUtm50(lat, lon) {
  const phi = lat * R, lam = lon * R - LON0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  for (let j = 1; j <= 4; j++) {
    x += alpha[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    y += alpha[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return { e: E0 + k0 * A * x, n: k0 * A * y };
}

export function fromUtm50(easting, northing) {
  const xi = northing / (k0 * A), eta = (easting - E0) / (k0 * A);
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
  return { lat: phi / R, lon: (LON0 + Math.atan2(Math.sinh(ep), Math.cos(xp))) / R };
}
