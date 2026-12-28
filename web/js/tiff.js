// GeoTIFF orthophotos: header and pixels, read piece by piece from files of any size (classic and BigTIFF; strips or tiles; none, LZW, Deflate, PackBits, JPEG or WebP).
const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8]; // bytes of one value, by field type
const PACKING = { 1: 'tanpa kompresi', 5: 'LZW', 7: 'JPEG', 8: 'Deflate', 32946: 'Deflate', 32773: 'PackBits', 50001: 'WebP' }, OTHER = { 2: 'CCITT', 3: 'CCITT', 4: 'CCITT', 6: 'JPEG lama', 34712: 'JPEG 2000', 34887: 'LERC', 34925: 'LZMA', 50000: 'ZSTD', 50002: 'JPEG XL' };
const bad = (why) => new Error(`File TIFF rusak atau tidak lengkap (${why})`), ask = 'Simpan ulang sebagai GeoTIFF 8 bit dengan kompresi LZW atau JPEG.';

export async function openTiff(file) {
  const read = async (at, n) => { const b = await file.slice(at, at + n).arrayBuffer(); if (b.byteLength < n) throw bad('terpotong'); return new DataView(b); };
  const h = file.size > 16 ? await read(0, 16) : null, le = h?.getUint16(0) === 0x4949, kind = h?.getUint16(2, le); if (!h || (!le && h.getUint16(0) !== 0x4d4d) || (kind !== 42 && kind !== 43)) throw new Error('Ini bukan file TIFF');
  const big = kind === 43, u64 = (v, p) => Number(v.getBigUint64(p, le)), word = (v, p) => (big ? u64(v, p) : v.getUint32(p, le)), W = big ? 8 : 4, E = big ? 20 : 12;
  const value = (v, p, t) => (t === 3 ? v.getUint16(p, le) : t === 4 || t === 13 ? v.getUint32(p, le) : t === 12 ? v.getFloat64(p, le) : t === 11 ? v.getFloat32(p, le) : t >= 16 ? u64(v, p) : v.getUint8(p));
  let best = null;
  for (let at = big ? u64(h, 8) : h.getUint32(4, le), k = 0; at && k < 30; k++) { // the pictures in the file: the full one is the largest, the others are overviews or masks
    const n = big ? u64(await read(at, 8), 0) : (await read(at, 2)).getUint16(0, le), first = at + (big ? 8 : 2); if (n > 500) throw bad('daftar isi');
    const v = await read(first, n * E + W), tags = new Map(); for (let i = 0; i < n; i++) tags.set(v.getUint16(i * E, le), { type: v.getUint16(i * E + 2, le), count: word(v, i * E + 4), at: first + i * E + 4 + W });
    const get = async (tag) => { // all values of a field: in the entry itself when they fit, else elsewhere in the file
      const f = tags.get(tag); if (!f) return null; const size = SIZE[f.type] || 1, len = f.count * size; if (len > 1 << 28) throw bad('daftar isi');
      const from = len <= W ? f.at : word(await read(f.at, W), 0), d = await read(from, len); return Array.from({ length: f.count }, (_, i) => value(d, i * size, f.type));
    };
    const [w] = (await get(256)) || [0], [sub] = (await get(254)) || [0]; if (w > (best?.w || 0) && !(sub & 4)) best = { w, get };
    at = word(v, n * E);
  }
  if (!best) throw bad('tanpa gambar');
  const { get } = best, one = async (tag, other) => (await get(tag))?.[0] ?? other, w = best.w, hgt = await one(257, 0), bits = (await get(258)) || [1], spp = await one(277, 1), pack = await one(259, 1), photo = await one(262, 1), planar = (await one(284, 1)) === 2, format = await one(339, 1), extra = (await get(338)) || [];
  if (!w || !hgt) throw bad('ukuran'); if (format !== 1 || bits[0] > 16) throw new Error('TIFF ini berisi angka (misalnya elevasi), bukan foto. Untuk elevasi pakai EOM XYZ.');
  if (bits.some((b) => b !== bits[0]) || (bits[0] !== 8 && bits[0] !== 16)) throw new Error(`TIFF ${bits[0]} bit belum bisa dibaca. ${ask}`);
  if (!PACKING[pack]) throw new Error(`Kompresi TIFF ${OTHER[pack] || pack} belum bisa dibaca. ${ask}`); if (photo > 3 && !(photo === 6 && pack === 7)) throw new Error(`Warna TIFF jenis ini belum bisa dibaca. ${ask}`);
  const tiled = !!(await get(322)), offsets = await get(tiled ? 324 : 273), counts = (await get(tiled ? 325 : 279)) || [], cw = tiled ? await one(322) : w, rps = tiled ? await one(323) : Math.min(hgt, await one(278, hgt)); if (!offsets || !cw || !rps || (planar && pack === 7)) throw bad('letak piksel');
  if (offsets.some((at, i) => at + (counts[i] || 0) > file.size)) throw new Error('File TIFF ini terpotong. Salin ulang filenya sampai selesai.');
  const S = bits[0] / 8, per = planar ? 1 : spp, stride = cw * per * S, cols = Math.ceil(w / cw), rows = Math.ceil(hgt / rps), cut = tiled ? rps : pack === 1 && rps > 128 ? 128 : rps * Math.max(1, Math.floor(128 / rps)); // cut: rows handed over at once, several thin strips together; an unpacked strip can be read in parts
  if (pack !== 1 && stride * rps > 1.5e9) throw new Error(`TIFF ini satu potongan besar yang tidak bisa dibaca bertahap. ${ask}`);
  const colours = photo === 3 ? await get(320) : null, tables = pack === 7 ? await get(347) : null, predictor = await one(317, 1), alpha = extra.findIndex((x) => x === 1 || x === 2), A = alpha < 0 ? -1 : spp - extra.length + alpha;

  // the bytes of several pieces; pieces that lie side by side in the file are read in one go
  async function bytesOf(list) {
    const some = list.filter((p) => p.len), lo = some.reduce((m, p) => Math.min(m, p.at), Infinity), hi = some.reduce((m, p) => Math.max(m, p.at + p.len), 0), get1 = async (a2, b2) => new Uint8Array(await file.slice(a2, b2).arrayBuffer());
    if (hi - lo < 1.5 * some.reduce((n, p) => n + p.len, 65536)) { const all = some.length ? await get1(lo, hi) : null; return list.map((p) => (p.len ? all.subarray(p.at - lo, p.at - lo + p.len) : null)); }
    return Promise.all(list.map((p) => (p.len ? get1(p.at, p.at + p.len) : null)));
  }
  const unpack = (raw, want) => (pack === 1 ? raw.slice() : pack === 5 ? lzw(raw, new Uint8Array(want)) : pack === 32773 ? packbits(raw, new Uint8Array(want)) : inflate(raw, want));
  // rows y0 .. y0 + n of the picture as RGBA into `to`, w pixels wide; transparent pixels become black, as the border of an ortho without transparency is
  async function rowsAt(y0, n, to) {
    const list = [], bands = planar ? spp : 1;
    for (let y = y0; y < y0 + n;) { const r = Math.floor(y / rps), k = Math.min(y0 + n, (r + 1) * rps) - y; for (let col = 0; col < cols; col++) for (let b = 0; b < bands; b++) { const i = b * cols * rows + r * cols + col, skip = pack === 1 ? (y - r * rps) * stride : 0; list.push({ col, y: y - y0, n: k, at: offsets[i] + skip, len: !offsets[i] || counts[i] === 0 ? 0 : pack === 1 ? stride * k : counts[i] ?? file.size - offsets[i] }); } y += k; } // no length: left out of the file, empty
    const raw = await bytesOf(list), jobs = []; for (let i = 0; i < list.length; i += bands) jobs.push(place(list[i], raw.slice(i, i + bands), to)); await Promise.all(jobs);
  }
  async function place({ col, y: top, n, len }, raw, to) {
    if (!len) return; const x0 = col * cw, wide = Math.min(cw, w - x0);
    if (pack === 7 || pack === 50001) { const px = await picture(pack === 7 ? jpeg(raw[0], tables, photo === 2) : raw[0], pack === 7 ? 'image/jpeg' : 'image/webp', wide, n); for (let y = 0; y < n; y++) to.set(px.subarray(4 * y * wide, 4 * (y + 1) * wide), 4 * ((top + y) * w + x0)); return; }
    const parts = await Promise.all(raw.map((r) => (r ? unpack(r, stride * n) : new Uint8Array(stride * n)))); if (predictor === 2) for (const d of parts) undo(d, stride, per, S, le);
    const at = (k) => (planar ? [parts[k], 0, S] : [parts[0], k * S, per * S]), grey = spp < 3, [[R, r0, step], [G, g0], [B, b0]] = grey ? [at(0), at(0), at(0)] : [at(0), at(1), at(2)], [O, a0] = A < 0 ? [null, 0] : at(A), hi = S === 2 && le ? 1 : 0, m = colours ? colours.length / 3 : 0;
    for (let y = 0; y < n; y++) for (let x = 0, p = y * stride + hi, q = 4 * ((top + y) * w + x0); x < wide; x++, p += step, q += 4) {
      if (O && O[p + a0] < 128) { to[q] = to[q + 1] = to[q + 2] = 0; continue; }
      if (colours) { const c = R[p + r0]; to[q] = colours[c] >> 8; to[q + 1] = colours[m + c] >> 8; to[q + 2] = colours[2 * m + c] >> 8; } else if (photo === 0) to[q] = to[q + 1] = to[q + 2] = 255 - R[p + r0]; else { to[q] = R[p + r0]; to[q + 1] = G[p + g0]; to[q + 2] = B[p + b0]; }
    }
  }
  return { width: w, height: hgt, rows: cut, rowsAt, packing: PACKING[pack], ...geoKeys(await get(33550), await get(33922), await get(34264), await get(34735), await get(34737)) };
}

// where the picture lies: pixel (x, y) -> a x + b y + c, d x + e y + f, and which coordinates those are
function geoKeys(scale, tie, matrix, keys, ascii) {
  const out = { epsg: 0, geographic: false, citation: '' }, text = String.fromCharCode(...(ascii || [])); let point = false;
  for (let i = 4; keys && i + 3 < keys.length; i += 4) {
    const [key, where, n, v] = keys.slice(i, i + 4);
    if (key === 1024) out.geographic = v === 2; if (key === 1025) point = v === 2; if ((key === 2048 || key === 3072) && !where && v && v !== 32767) out.epsg = v;
    if (key === 3074 && !out.epsg && !where) out.epsg = v > 16000 && v <= 16060 ? v + 16600 : v > 16100 && v <= 16160 ? v + 16600 : 0; // UTM named by its projection only
    if ((key === 1026 || key === 3073) && where === 34737) out.citation += ` ${text.substr(v, n)}`;
  }
  let m = null; if (matrix?.length >= 8) m = [matrix[0], matrix[1], matrix[3], matrix[4], matrix[5], matrix[7]]; else if (scale && tie?.length >= 6 && scale[0]) m = [scale[0], 0, tie[3] - tie[0] * scale[0], 0, -scale[1], tie[4] + tie[1] * scale[1]];
  if (m && point) { m[2] -= (m[0] + m[1]) / 2; m[5] -= (m[3] + m[4]) / 2; } // the coordinate is that of the pixel's middle
  return { ...out, matrix: m };
}

// ---------- unpacking ----------
// codes of 9 to 12 bits, high bit first; every code after the first 258 stands for bytes that are already in the output
export function lzw(b, out) {
  const at = new Int32Array(4097), ln = new Int32Array(4097); let bits = 0, n = 0, p = 0, width = 9, next = 258, o = 0, was = -1;
  while (o < out.length) {
    while (n < width) { if (p >= b.length) return out; bits = ((bits & ((1 << n) - 1)) << 8) | b[p++]; n += 8; }
    n -= width; const code = (bits >> n) & ((1 << width) - 1); if (code === 257) break; if (code === 256) { width = 9; next = 258; was = -1; continue; }
    if (was >= 0 && next < 4097) { at[next] = was; ln[next++] = o - was + 1; if (next >= (1 << width) - 1 && width < 12) width++; }
    was = o; if (code < 256) out[o++] = code; else { if (code >= next) throw bad('LZW'); for (let a = at[code], l = ln[code]; l-- && o < out.length;) out[o++] = out[a++]; }
  }
  return out;
}
export function packbits(b, out) {
  for (let p = 0, o = 0; p < b.length && o < out.length;) { let n = b[p++]; if (n < 128) for (n++; n-- && o < out.length;) out[o++] = b[p++]; else if (n > 128) { const v = b[p++]; for (n = 257 - n; n-- && o < out.length;) out[o++] = v; } }
  return out;
}
async function inflate(raw, want) { // what comes after the last wanted byte does not matter
  const out = new Uint8Array(want), r = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(); let o = 0;
  try { while (o < want) { const { done, value } = await r.read(); if (done) break; out.set(value.subarray(0, want - o), o); o += value.length; } } catch (e) { if (!o) throw bad('Deflate'); }
  r.cancel().catch(() => {}); return out;
}
function undo(d, stride, per, S, le) { // horizontal differences back to values
  if (S === 1) { for (let r = 0; r + stride <= d.length; r += stride) for (let i = r + per; i < r + stride; i++) d[i] += d[i - per]; return; }
  const v = new DataView(d.buffer, d.byteOffset, d.length); for (let r = 0; r + stride <= d.length; r += stride) for (let i = r + 2 * per; i < r + stride; i += 2) v.setUint16(i, v.getUint16(i, le) + v.getUint16(i - 2 * per, le), le);
}
function jpeg(raw, tables, rgb) { // a piece without its tables, made a whole picture; the marker says "these are red, green and blue as they are"
  const mark = rgb ? [0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0] : [], head = tables ? tables.slice(2, tables[tables.length - 1] === 0xd9 ? -2 : undefined) : [];
  const out = new Uint8Array(2 + mark.length + head.length + raw.length - 2); out.set([0xff, 0xd8, ...mark, ...head]); out.set(raw.subarray(2), 2 + mark.length + head.length); return out;
}
async function picture(bytes, type, w, h) {
  const bmp = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none' }).catch(() => { throw bad('JPEG'); }), g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close(); return g.getImageData(0, 0, w, h).data;
}
