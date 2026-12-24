// Exports for points and lines: Excel sheets (one per type), CSV, KML.
import { fromUtm50, toUtm, zoneOf, zoneName, localPts } from './utm.js';
import { ask } from './ui.js';

export function lineStats(stored) {
  const coords = localPts(stored);
  let length = 0;
  for (let i = 1; i < coords.length; i++) length += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  const [a, b] = [coords[0], coords[coords.length - 1]];
  const bearing = ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
  return { length: Math.round(length * 10) / 10, bearing: Math.round(bearing) };
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const r1 = (x) => (x == null ? '' : Math.round(x * 100) / 100);

export function featureRow(f, type, names = {}) {
  const line = f.geom?.type === 'LineString';
  const first = line ? f.geom.coordinates[0] : f.geom.coordinates, g = fromUtm50(first[0], first[1]), z = zoneOf(g.lat, g.lon), home = zoneName(z) === '50N';
  const show = ([e, n]) => { if (home) return [e, n]; const p = fromUtm50(e, n), u = toUtm(p.lat, p.lon, z); return [u.e, u.n]; }, c = show(first);
  const row = { Nama: f.name, Jenis: type?.label || f.type_code, Pit: f.pit || '', Easting: r1(c[0]), Northing: r1(c[1]), ...(home ? {} : { 'Zona UTM': zoneName(z) }), Z: r1(f.z),
    Tanggal: stamp(f.created_at), 'Dibuat oleh': names[f.created_by] || '', Catatan: f.note || '' };
  for (const fl of type?.fields || []) { const h = fl.unit ? `${fl.label} (${fl.unit})` : fl.label; row[h in row ? `${h} rinci` : h] = f.attrs?.[fl.key] ?? ''; } // a field must never replace a fixed column
  if (line) {
    const s = lineStats(f.geom.coordinates);
    Object.assign(row, { 'Panjang (m)': s.length, 'Arah umum': s.bearing, Koordinat: f.geom.coordinates.map(show).map(([e, n]) => `${r1(e)} ${r1(n)}`).join('; ') });
  }
  return row;
}

export function featureSheets(features, types, names = {}) {
  const out = {};
  for (const f of features) {
    const t = types.find((x) => x.code === f.type_code);
    const sheet = (t?.label || f.type_code).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
    (out[sheet] ||= []).push(featureRow(f, t, names));
  }
  return out;
}

export function toCsv(rows) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const q = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '\uFEFF' + [cols.map(q).join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n');
}

const xml = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
export function toKml(features, types) {
  const ll = ([e, n]) => { const p = fromUtm50(e, n); return `${+p.lon.toFixed(7)},${+p.lat.toFixed(7)}`; };
  const marks = features.map((f) => {
    const t = types.find((x) => x.code === f.type_code);
    const geo = f.geom.type === 'LineString'
      ? `<LineString><coordinates>${f.geom.coordinates.map(ll).join(' ')}</coordinates></LineString>`
      : `<Point><coordinates>${ll(f.geom.coordinates)}</coordinates></Point>`;
    return `<Placemark><name>${xml(f.name)}</name><description>${xml(`${t?.label || f.type_code}, ${f.pit || ''}${f.note ? `. ${f.note}` : ''}`)}</description>${geo}</Placemark>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Titik lapangan</name>${marks.join('')}</Document></kml>`;
}

const native = () => window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.Files;
const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
export async function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type }), files = native();
  if (files) { // in the APK: into the Download folder, then to WhatsApp or anywhere else if wanted
    const mime = blob.type || type || 'application/octet-stream', { uri, downloads } = await files.save({ name, type: mime, data: await b64(blob) });
    if (!downloads || await ask('Tersimpan di folder Download', { text: name, ok: 'Bagikan', no: 'Tutup' })) await files.share({ uri, type: mime });
    return;
  }
  const url = URL.createObjectURL(blob), a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
// a photo straight to WhatsApp or anywhere else, without leaving a second copy in Download
export async function sharePhoto(name, blob) {
  const files = native(), file = new File([blob], name, { type: 'image/jpeg' });
  if (files) return files.share({ uri: (await files.save({ name, type: 'image/jpeg', data: await b64(blob), cache: true })).uri, type: 'image/jpeg' });
  return navigator.canShare?.({ files: [file] }) ? navigator.share({ files: [file] }) : download(name, blob);
}
// the camera leaves its full-size picture in a folder only this app sees: moved to the phone's gallery
export function keepInGallery(name) {
  const d = new Date(), p = (x) => String(x).padStart(2, '0');
  native()?.toGallery({ name: `${name || 'Foto'} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.jpg` }).catch(() => {});
}
