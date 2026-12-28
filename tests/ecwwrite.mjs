// Writes invented ECW orthophotos for the tests (version 2 or 3), the reverse of web/js/ecw.js.
// node tests/ecwwrite.mjs out.ecw [side] [repeat] [version]: a pit drawn side x side pixels, repeated repeat x repeat times, 0.1 m per pixel.
import { openSync, writeSync, closeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// one row or column of n values into low and high halves, so that the reader's formula gives the same values back (a tridiagonal system)
function split(x, at, step, N, L, H, lo, hi, out) {
  const n = (N + 1) >> 1, c = new Float64Array(n), v = (i) => x[at + i * step];
  for (let k = 0; k < n; k++) {
    const odd = 2 * k + 1 < N, first = k === 0, last = k === n - 1; let a = first ? 0 : 0.25, b, d = v(2 * k), up = last ? 0 : 0.25;
    if (first) { b = odd ? (last ? 2 : 1.5) : 1; if (odd) { d += v(1); up = last ? 0 : 0.5; } } else { b = 1 + 0.25 + (odd ? (last ? 0.5 : 0.25) : 0); d += v(2 * k - 1) / 2 + (odd ? v(2 * k + 1) / 2 : 0); }
    const m = b - (first ? 0 : a * c[k - 1]); c[k] = up / m; L[k] = (d - (first ? 0 : a * L[k - 1])) / m;
  }
  for (let k = n - 2; k >= 0; k--) L[k] -= c[k] * L[k + 1];
  for (let k = 0; k < n; k++) { H[k] = 2 * k + 1 < N ? v(2 * k + 1) - (L[k] + L[Math.min(n - 1, k + 1)]) / 2 : 0; out[lo + k * step] = L[k]; out[hi + k * step] = H[k]; }
}
function analyse(p, w, h) { // -> the four half planes [low, x low y high, x high y low, high]
  const cw = (w + 1) >> 1, ch = (h + 1) >> 1, L = new Float64Array(Math.max(cw, ch)), H = new Float64Array(L.length), t = new Float32Array(2 * cw * h), u = new Float32Array(2 * cw * 2 * ch);
  for (let y = 0; y < h; y++) split(p, y * w, 1, w, L, H, 0, cw, t.subarray(y * 2 * cw, (y + 1) * 2 * cw));
  for (let x = 0; x < 2 * cw; x++) split(t, x, 2 * cw, h, L, H, x, x + ch * 2 * cw, u);
  const cut = (x0, y0) => { const o = new Float32Array(cw * ch); for (let y = 0; y < ch; y++) o.set(u.subarray((y0 + y) * 2 * cw + x0, (y0 + y) * 2 * cw + x0 + cw), y * cw); return o; };
  return { w: cw, h: ch, planes: [cut(0, 0), cut(0, ch), cut(cw, 0), cut(cw, ch)] };
}
// zero runs and values as words, then a prefix code over them
function pack(q) {
  const words = []; for (let i = 0; i < q.length;) { if (q[i]) { words.push(q[i] < 0 ? 0x4000 | Math.min(0x3fff, -q[i]) : Math.min(0x3fff, q[i])); i++; } else { let n = 1; while (i + n < q.length && !q[i + n] && n < 0x7fff) n++; words.push(0x8000 | n); i += n; } }
  if (words.length === 1 && words[0] === (0x8000 | q.length)) return Buffer.from([5]);
  const count = new Map(); for (const w of words) count.set(w, (count.get(w) || 0) + 1);
  const leaves = [...count].sort((a, b) => a[1] - b[1]).map(([w, n]) => ({ w, n })), joined = []; const least = () => (!joined.length || (leaves.length && leaves[0].n <= joined[0].n) ? leaves.shift() : joined.shift());
  while (leaves.length + joined.length > 1) { const a = least(), b = least(); joined.push({ n: a.n + b.n, a, b }); }
  const tree = [], code = new Map(); let nodes = 0;
  (function walk(t, bits, len) { nodes++; if (t.w === undefined) { tree.push(0); walk(t.a, bits, len + 1); walk(t.b, bits + 2 ** len, len + 1); } else { tree.push(1, t.w & 255, t.w >> 8); code.set(t.w, [bits, len]); } })(leaves[0] || joined[0], 0, 0);
  const out = [2, nodes & 255, nodes >> 8, ...tree]; let acc = 0, n = 0;
  for (const w of words) { let [bits, len] = code.get(w); while (len) { const k = Math.min(8 - n, len); acc |= (bits % 2 ** k) << n; bits = Math.floor(bits / 2 ** k); len -= k; n += k; if (n === 8) { out.push(acc); acc = 0; n = 0; } } } if (n) out.push(acc);
  return Buffer.from(out);
}

// rgba: Uint8 array of w x h; repeat: the picture that many times across and down (w and h then divisible by tile * 2 ** stages)
export function writeEcw(path, { rgba, w, h, repeat = 1, version = 2, cell = [0.1, -0.1], origin = [0, 0], projection = 'NUTM50', datum = 'WGS84', epsg = 32650, step = 6, tile = 64, stages = 5, alpha = false }) {
  if (repeat > 1 && (w % (tile * 2 ** stages) || h % (tile * 2 ** stages))) throw new Error(`a repeated picture needs sides of ${tile * 2 ** stages} px or a multiple`);
  const B = 3 + alpha, px = Array.from({ length: B }, () => new Float32Array(w * h));
  for (let i = 0; i < w * h; i++) { const [r, g, b, a] = rgba.subarray(4 * i, 4 * i + 4), y = 0.299 * r + 0.587 * g + 0.114 * b; px[0][i] = y; px[1][i] = (b - y) / 1.772; px[2][i] = (r - y) / 1.402; if (alpha) px[3][i] = a; }
  const st = []; let low = px, lw = w, lh = h; for (let s = stages - 1; s >= 0; s--) { const a = low.map((p) => analyse(p, lw, lh)); st[s] = { w: a[0].w, h: a[0].h, planes: a.map((x) => x.planes) }; low = a.map((x) => x.planes[0]); [lw, lh] = [a[0].w, a[0].h]; }
  const W = w * repeat, H = h * repeat, dim = []; let [a, b] = [W, H]; for (let s = stages - 1; s >= 0; s--) { a = (a + 1) >> 1; b = (b + 1) >> 1; dim[s] = [a, b]; }
  const steps = st.map((_, s) => Array.from({ length: B }, (__, k) => (s === stages - 1 ? 2 : 1) * (k === 1 || k === 2 ? 2 * step : k === 3 ? 1 : step))), list = [];
  st.forEach((S, s) => {
    const made = new Map(), [sw, sh] = dim[s];
    const block = (tx, ty) => {
      const key = `${tx}/${ty}`; if (made.has(key)) return made.get(key);
      const tw = Math.min(tile, S.w - tx * tile), th = Math.min(tile, S.h - ty * tile), parts = [];
      for (let k = 0; k < B; k++) for (let i = s ? 1 : 0; i < 4; i++) { const q = new Int32Array(tw * th), from = S.planes[k][i]; for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) q[y * tw + x] = Math.round(from[(ty * tile + y) * S.w + tx * tile + x] / steps[s][k]); parts.push(pack(q)); }
      const head = Buffer.alloc(4 * (parts.length - 1)); let at = 0; for (let i = 1; i < parts.length; i++) { at += parts[i - 1].length; head.writeUInt32BE(at, 4 * (i - 1)); }
      const out = Buffer.concat([head, ...parts]); made.set(key, out); return out;
    };
    const cols = Math.ceil(S.w / tile), rows = Math.ceil(S.h / tile); for (let ty = 0; ty * tile < sh; ty++) for (let tx = 0; tx * tile < sw; tx++) list.push(block(tx % cols, ty % rows));
  });
  const recs = Buffer.concat(dim.map(([sw, sh], s) => { const r = Buffer.alloc(9 + 4 * B); r[0] = s; r.writeUInt32BE(sw, 1); r.writeUInt32BE(sh, 5); steps[s].forEach((q, k) => r.writeUInt32BE(q, 9 + 4 * k)); return r; }));
  const box = (type, ...parts) => { const p = Buffer.concat(parts), o = Buffer.alloc(8); o.writeUInt32BE(p.length + 8); o.write(type, 4, 'latin1'); return Buffer.concat([o, p]); };
  const total = list.reduce((n, x) => n + x.length, 0), fd = openSync(path, 'w'); let pre;
  if (version === 2) {
    const o = Buffer.alloc(89); o[0] = 0x65; o[1] = 2; o[3] = 2; o[4] = stages; o.writeUInt32BE(W, 6); o.writeUInt32BE(H, 10); o.writeUInt16BE(B, 14); o.writeUInt16BE(1, 16); o.writeUInt16BE(tile, 18); o.writeUInt16BE(tile, 20); o[24] = 1;
    o.writeDoubleLE(cell[0], 25); o.writeDoubleLE(cell[1], 33); o.writeDoubleLE(origin[0], 41); o.writeDoubleLE(origin[1], 49); o.write(datum, 57, 'latin1'); o.write(projection, 73, 'latin1');
    const dir = Buffer.alloc(5 + 8 * (list.length + 1)); dir.writeUInt32BE(dir.length - 4); dir[4] = 1; let at = 0; list.forEach((x, i) => { dir.writeBigUInt64LE(BigInt(at), 5 + 8 * i); at += x.length; }); dir.writeBigUInt64LE(BigInt(at), 5 + 8 * list.length);
    pre = Buffer.concat([o, recs, dir]);
  } else {
    const ihdr = Buffer.alloc(22); ihdr[1] = 8; ihdr[2] = 2; ihdr.writeUInt32BE(H, 3); ihdr.writeUInt32BE(W, 7); ihdr.writeUInt16BE(B, 11); ihdr[13] = stages; ihdr[14] = 4; ihdr.writeUInt16BE(tile, 15); ihdr.writeUInt16BE(tile, 17);
    const rec = (tag, b2) => { const o = Buffer.alloc(6); o.writeUInt16BE(tag); o.writeUInt32BE(b2.length, 2); return Buffer.concat([o, b2]); }, f64 = (...v) => Buffer.from(new Float64Array(v).buffer), u16 = (...v) => Buffer.from(new Uint16Array(v).buffer);
    const top = Buffer.concat([box('ecw ', Buffer.alloc(8)), box('ecwh', box('ihdr', ihdr)), box('gtif', Buffer.alloc(5), rec(33550, f64(cell[0], -cell[1], 0)), rec(33922, f64(0, 0, 0, origin[0], origin[1], 0)), rec(34735, u16(1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, epsg)))]);
    const dir = Buffer.alloc(5 + 12 * list.length), first = top.length + 8 + recs.length + dir.length; dir.writeUInt32BE(dir.length - 4); dir[4] = 1; let at = first; list.forEach((x, i) => { dir.writeBigUInt64LE(BigInt(at), 5 + 12 * i); dir.writeUInt32LE(x.length, 13 + 12 * i); at += x.length; });
    const head = Buffer.alloc(8); head.writeUInt32BE(8 + recs.length + dir.length + total); head.write('ecwc', 4, 'latin1'); pre = Buffer.concat([top, head, recs, dir]);
  }
  writeSync(fd, pre); let batch = [], size = 0; const flush = () => { if (size) writeSync(fd, Buffer.concat(batch)); batch = []; size = 0; };
  for (const x of list) { batch.push(x); size += x.length; if (size > 1 << 24) flush(); } flush(); closeSync(fd);
  return { width: W, height: H, bytes: pre.length + total };
}

// an invented pit seen from above: benches, a haul road, water; black outside its slanted outline, a red cross at `cross`, a grid line every 50 m
export function pit(w, h, { cross = [w / 2, h / 2], outline = true, seed = 1 } = {}) {
  const px = new Uint8Array(4 * w * h); let s = seed; const noise = () => { s = (s * 1664525 + 1013904223) >>> 0; return (s >>> 24) / 255 - 0.5; };
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const dx = (x - w * 0.5) / w, dy = (y - h * 0.48) / h, r = Math.sqrt(dx * dx * 1.6 + dy * dy * 2.4) + 0.02 * Math.sin(7 * Math.atan2(dy, dx)), bench = (r * 26) % 1, n = noise() * 26 + 9 * Math.sin(x / 9 + Math.sin(y / 23) * 3);
    let c = bench < 0.16 ? [96, 84, 72] : bench < 0.24 ? [214, 198, 170] : [176 - r * 90, 152 - r * 60, 118 - r * 30]; if (r < 0.07) c = [64, 112, 116]; if (r > 0.47) c = [84, 112, 62];
    if (Math.abs(dy - 0.35 * dx + 0.06) < 0.012 && dx > 0.05) c = [206, 196, 178];
    const flat = Math.abs(x - cross[0]) < 60 && Math.abs(y - cross[1]) < 4 || Math.abs(y - cross[1]) < 60 && Math.abs(x - cross[0]) < 4; if (flat) c = [230, 20, 20];
    const out = outline && (x < w * 0.04 + y * 0.05 || y < h * 0.05 || x > w * 0.985 - y * 0.03 || y > h * 0.96);
    for (let k = 0; k < 3; k++) px[i + k] = out ? 0 : Math.max(0, Math.min(255, c[k] + (flat ? 0 : n))); px[i + 3] = 255;
  }
  return px;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [out, side = 2048, repeat = 1, version = 2] = process.argv.slice(2), n = +side;
  console.log(JSON.stringify(writeEcw(out, { rgba: pit(n, n), w: n, h: n, repeat: +repeat, version: +version, origin: [576400, 130100] })));
}
