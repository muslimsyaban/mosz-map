// Off the page's thread: takes an ECW or GeoTIFF into this device's storage once, then draws its map tiles from there.
import { openEcw } from './ecw.js';
import { openTiff } from './tiff.js';
import { crsOf, worldFile, frame, borderOf, drawTile } from './orthogeo.js';
import { PART, putParts, getPart, putTiles, getTile, getMap, saveMap } from './tilestore.js';

const N = 512, SMALL = 512; // px: side of the pieces a TIFF is cut into; largest side of the version its border is looked for on
const lru = (max, make) => { const m = new Map(); return (k) => { const v = m.has(k) ? m.get(k) : make(k); m.delete(k); m.set(k, v); if (m.size > max) m.delete(m.keys().next().value); return v; }; };
const canvas = (w, h) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });

// ---------- reading back ----------
function kept(id, size) { // the parts of an ECW, read like the file they came from
  const part = lru(64, (n) => getPart(id, n));
  return { size, slice: (a, b) => ({ arrayBuffer: async () => {
    const end = Math.min(b, size), out = new Uint8Array(Math.max(0, end - a)), first = Math.floor(a / PART), parts = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(end / PART) - first) }, (_, i) => part(first + i)));
    parts.forEach((x, i) => { if (!x) throw new Error('Data ortho di perangkat ini tidak lengkap. Hapus lalu tambahkan lagi.'); const at = (first + i) * PART, from = Math.max(a, at); out.set(new Uint8Array(x).subarray(from - at, Math.min(end, at + PART) - at), from - a); });
    return out.buffer;
  } }) };
}
function pieces({ id, w, h, levels }) { // a TIFF: its pieces are ordinary pictures
  const piece = lru(48, async (k) => { const blob = await getTile(`${id}/${k}`); return blob ? createImageBitmap(blob) : null; });
  return { width: w, height: h, levels, async region(j, x0, y0, x1, y1) {
    const g = canvas(x1 - x0, y1 - y0), jobs = []; for (let ty = Math.floor(y0 / N); ty * N < y1; ty++) for (let tx = Math.floor(x0 / N); tx * N < x1; tx++) jobs.push(piece(`${j}/${tx}/${ty}`).then((b) => { if (b) g.drawImage(b, tx * N - x0, ty * N - y0); }));
    await Promise.all(jobs); return g.getImageData(0, 0, x1 - x0, y1 - y0).data;
  } };
}
const opened = new Map();
const open = (id) => { if (!opened.has(id)) opened.set(id, (async () => { const m = await getMap(id); return { g: m.geo, src: m.ortho === 'ecw' ? await openEcw(kept(id, m.file)) : pieces(m) }; })()); return opened.get(id); };

// ---------- taking a file in ----------
async function takeEcw(file, id, onProgress) {
  const src = await openEcw(file), [x, y] = src.origin, n = src.levels.findIndex((l) => Math.max(l.w, l.h) <= SMALL), j = n < 0 ? src.levels.length - 1 : n, l = src.levels[j], free = await navigator.storage?.estimate?.().catch(() => null);
  const px = await src.region(j, 0, 0, l.w, l.h), cells = !src.alpha && borderOf(px, l.w, l.h); // also the proof that the file can be read
  if (free && free.quota - free.usage < file.size * 1.05) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  const STEP = 16 * PART; for (let at = 0; at < file.size; at += STEP) {
    const b = await file.slice(at, at + STEP).arrayBuffer(); await putParts(id, at / PART, Array.from({ length: Math.ceil(b.byteLength / PART) }, (_, i) => b.slice(i * PART, (i + 1) * PART))); onProgress(Math.min(1, (at + STEP) / file.size));
  }
  const none = !x && !y && Math.abs(src.cell[0]) === 1; // nothing said about where it lies
  return { w: src.width, h: src.height, levels: src.levels, border: cells ? { j, w: l.w, h: l.h, cells } : null, says: src, matrix: none ? null : [src.cell[0], 0, x, 0, -Math.abs(src.cell[1]), y], size: file.size, file: file.size };
}
// A TIFF is read once from top to bottom and cut into JPEG pieces, with smaller and smaller versions of the whole for the far zooms
async function takeTiff(file, id, onProgress) {
  if (typeof OffscreenCanvas === 'undefined') throw new Error('Browser ini terlalu lama untuk membuka TIFF. Perbarui browsernya, atau pakai ECW.');
  const src = await openTiff(file), levels = [{ w: src.width, h: src.height }]; while (Math.max(levels[levels.length - 1].w, levels[levels.length - 1].h) > SMALL / 2) { const l = levels[levels.length - 1]; levels.push({ w: Math.ceil(l.w / 2), h: Math.ceil(l.h / 2) }); }
  const edge = levels.findIndex((l) => Math.max(l.w, l.h) <= SMALL), rows = levels.map((l) => ({ px: new Uint8Array(4 * l.w * Math.min(N, l.h)), n: 0, ty: 0 })), whole = new Uint8Array(4 * levels[edge].w * levels[edge].h); let size = 0;
  const flush = async (j) => { // the full row of pieces of version j is stored, and halved into the next version
    const L = levels[j], R = rows[j], jobs = [], words = new Uint32Array(R.px.buffer); if (!R.n) return;
    if (j === edge) whole.set(R.px.subarray(0, 4 * L.w * R.n), 4 * L.w * R.ty * N);
    for (let tx = 0; tx * N < L.w; tx++) {
      const w = Math.min(N, L.w - tx * N), px = new Uint32Array(w * R.n); let some = 0; for (let y = 0; y < R.n; y++) { const from = y * L.w + tx * N; for (let x = 0; x < w; x++) { const v = words[from + x] & 0xffffff; some |= v; px[y * w + x] = v | 0xff000000; } }
      if (some) jobs.push((async (key) => { const g = canvas(w, R.n); g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, R.n), 0, 0); const b = await g.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 }); size += b.size; return [key, b]; })(`${id}/${j}/${tx}/${R.ty}`)); // all black: left out
    }
    await putTiles(await Promise.all(jobs)); R.ty++;
    const D = levels[j + 1], T = rows[j + 1], n = R.n; R.n = 0; if (!D) return;
    for (let y = 0; y < n; y += 2) {
      const a = 4 * y * L.w, b = y + 1 < n ? a + 4 * L.w : a, o = 4 * T.n * D.w; for (let x = 0; x < D.w; x++) { const p = 8 * x, q = 2 * x + 1 < L.w ? p + 4 : p, t = o + 4 * x; for (let c = 0; c < 3; c++) T.px[t + c] = (R.px[a + p + c] + R.px[a + q + c] + R.px[b + p + c] + R.px[b + q + c] + 2) >> 2; }
      if (++T.n === N) await flush(j + 1);
    }
  };
  const R = rows[0], buf = new Uint8Array(4 * src.width * src.rows);
  for (let y = 0; y < src.height;) {
    const n = Math.min(src.rows, src.height - y); buf.fill(0, 0, 4 * src.width * n); await src.rowsAt(y, n, buf);
    for (let k = 0; k < n;) { const take = Math.min(n - k, N - R.n); R.px.set(buf.subarray(4 * src.width * k, 4 * src.width * (k + take)), 4 * src.width * R.n); R.n += take; k += take; if (R.n === N) await flush(0); }
    y += n; onProgress(y / src.height);
  }
  for (let j = 0; j < levels.length; j++) await flush(j);
  const cells = borderOf(whole, levels[edge].w, levels[edge].h); return { w: src.width, h: src.height, levels, border: cells ? { j: edge, ...levels[edge], cells } : null, says: src, matrix: src.matrix, size, file: file.size };
}
const mb = (n) => `${Math.round(n / 1e6)} MB`;
async function take(files, id, onProgress) {
  const ext = (f) => (/\.([^.]+)$/.exec(f.name)?.[1] || '').toLowerCase(), side = (re) => files.find((f) => f.size < 1e5 && re.test(ext(f))), main = files.filter((f) => f !== side(/^(tfw|tifw|eww|wld|prj)$/)).sort((a, b) => b.size - a.size)[0]; if (!main) throw new Error('Pilih file .ecw atau .tif-nya juga.');
  const b = new Uint8Array(await main.slice(0, 12).arrayBuffer()), tif = (b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d), ecw = b[0] === 0x65 || (!b[0] && !b[1] && !b[2] && b[3] === 0x10);
  if (b[0] === 0x25 && b[1] === 0x50) throw new Error('Ini file PDF. Tambahkan lewat tombol Peta PDF.'); if (b[4] === 0x6a && b[5] === 0x50) throw new Error('JPEG 2000 belum bisa dibaca. Simpan ulang sebagai ECW atau GeoTIFF.'); if (!tif && !ecw) throw new Error(`${main.name} bukan ECW atau TIFF.`);
  try {
    const { says, matrix, border, ...m } = await (tif ? takeTiff : takeEcw)(main, id, onProgress), world = side(/^(tfw|tifw|eww|wld)$/), prj = side(/^prj$/), M = world ? worldFile(await world.text()) : matrix;
    if (!M) throw new Error(`${main.name} tidak punya koordinat. Pilih bersama file ${tif ? '.tfw' : '.eww'}-nya, atau ekspor ulang sebagai ${tif ? 'GeoTIFF' : 'ECW dengan koordinat'}.`);
    const crs = crsOf({ ...says, prj: prj ? await prj.text() : '' }, [M[2], M[5]]), geo = { matrix: M, crs, border };
    const map = { id, ortho: tif ? 'tif' : 'ecw', name: main.name.replace(/\.[^.]+$/, ''), ...frame(geo, m.w, m.h, m.levels.length), geo, ...m, created: Date.now() }; await saveMap(map); return map;
  } catch (e) {
    if (e.name === 'QuotaExceededError') throw new Error(`Ruang penyimpanan browser tidak cukup untuk file ini (${mb(main.size)}). Hapus peta lama di Lapisan atau kosongkan disk.`);
    if (e instanceof RangeError || e instanceof TypeError) { console.error(e); throw new Error('File ini rusak, atau terlalu besar untuk memori perangkat ini.'); } throw e;
  }
}

self.onmessage = async ({ data: d }) => {
  try {
    if (d.files) { let last = 0; const map = await take(d.files, d.id, (f) => { if (f - last > 0.005 || f === 1) { last = f; self.postMessage({ progress: f }); } }); return self.postMessage({ map }); }
    const { src, g } = await open(d.id), px = await drawTile(src, g, d.z, d.x, d.y, d.size), bmp = px && await createImageBitmap(new ImageData(px, d.size, d.size)); self.postMessage({ bmp }, bmp ? [bmp] : []);
  } catch (e) { self.postMessage({ error: e.message || String(e) }); }
};
