// ECW orthophotos (versions 1, 2 and 3): any window at any of the resolutions the file holds, read from the file without loading it whole.
// Written from the format description of the ecw2tiff project (docs/SPEC.md, MIT, github.com/itamarwe/ecw2tiff); the section numbers below are its own.
// An image is a wavelet pyramid of `stages`, coarsest first. A stage holds three detail planes per band (the first also the base), cut into blocks.
const bad = (why) => new Error(`File ECW rusak atau tidak dikenal (${why})`);
const MAX_BLOCKS = 4e7, KEEP = 48 << 20; // KEEP: bytes of decoded blocks held for the next window, of all open files together
const kept = new Map(), weight = (d) => (d ? d.flat().reduce((n, x) => n + (x ? x.byteLength : 0), 64) : 64); let held = 0, files = 0;
const keep = (key, d) => { if (kept.has(key)) { held -= weight(kept.get(key)); kept.delete(key); } kept.set(key, d); held += weight(d); }; // the longest unused is first in line to go

// ---------- coefficients (section 5): each decoder fills `out` with the block's values, row by row ----------
function words(next, out) { // 15th bit: a run of zeros; 14th: negative
  for (let i = 0; i < out.length;) {
    const v = next();
    if (v & 0x8000) { const run = v & 0x7fff; if (!run) throw bad('zero run'); i += run; } else out[i++] = v & 0x4000 ? -(v & 0x3fff) : v;
  }
}
function prefixCode(b, p, end, out) {
  const kids = [], vals = [], open = []; let left = b[p] | (b[p + 1] << 8); p += 2; // inner node: the index of its second child, the first follows directly
  do {
    if (p >= end || left-- <= 0) throw bad('code tree');
    const t = b[p++], at = kids.length; if (open.length && kids[open[open.length - 1]] === -2) kids[open.pop()] = at; else if (open.length) kids[open[open.length - 1]] = -2;
    if (!t) { kids.push(-1); vals.push(0); open.push(at); } else { kids.push(0); if (t & 0x40) vals.push(((t & 0x30) << 10) | (t & 15)); else { vals.push(b[p] | (b[p + 1] << 8)); p += 2; } }
  } while (open.length);
  const kid = Int32Array.from(kids), val = Uint16Array.from(vals); let bits = 0, n = 0;
  words(() => {
    let at = 0;
    while (kid[at]) { if (!n) { bits = p < end ? b[p] : 0; p++; n = 8; } at = bits & 1 ? kid[at] : at + 1; bits >>= 1; n--; }
    if (p > end + 8) throw bad('data ends early'); return val[at];
  }, out);
}
// adaptive arithmetic code (5.7): returns the function that delivers the next symbol, 0 to 256
function arithmetic(b, p, end) {
  const C = new Int32Array(258), G = new Uint16Array(257); C[257] = 4096; for (let x = 0; x < 257; x++) G[x] = x < 241 ? 16 : 15;
  let R = 18, d = 0, k = 0, r = 0;
  const adjust = () => {
    if (r) { d++; k = r; r = 0; return; }
    if (R < 2000) R = Math.min(2 * R, 2000);
    let c = 4096, sum = 0; for (let x = 256; x > 0; x--) { c -= G[x]; C[x] = c; sum += G[x] = (G[x] >> 1) | 1; } sum += G[0] = (G[0] >> 1) | 1;
    d = Math.floor((4096 - sum) / R); r = (4096 - sum) % R; k = R - r;
  };
  adjust();
  let cur = b[p + 1] || 0, low = cur >> 1, width = 128; p += 2;
  return () => {
    while (width <= 0x800000) { low = ((low << 8) | ((cur << 7) & 255)) >>> 0; cur = p < end ? b[p] : 0; p++; low = (low | (cur >> 1)) >>> 0; width = width * 256; }
    if (p > end + 16) throw bad('data ends early');
    const step = Math.floor(width / 4096), t = Math.min(4095, Math.floor(low / step));
    let x = 0, hi = 256; while (x < hi) { const m = (x + hi + 1) >> 1; if (C[m] <= t) x = m; else hi = m - 1; }
    low = (low - step * C[x]) >>> 0; width = C[x + 1] < 4096 ? step * (C[x + 1] - C[x]) : width - step * C[x];
    if (k <= 0) adjust(); k--; G[x] += d; return x;
  };
}
function coefficients(b, p, end, n) { // null: all zero
  const enc = b[p++]; if (enc === 5) return null; const out = new Int16Array(n);
  if (enc === 1) { if (p + 2 * n > end) throw bad('data ends early'); for (let i = 0; i < n; i++, p += 2) out[i] = b[p] | (b[p + 1] << 8); } else if (enc === 2) prefixCode(b, p, end, out);
  else if (enc === 6) words(() => { if (p + 2 > end) throw bad('data ends early'); p += 2; return b[p - 2] | (b[p - 1] << 8); }, out);
  else if (enc === 3 || enc === 4) {
    const next = arithmetic(b, p, end), byte = () => { const s = next(); if (s > 255) throw bad('data ends early'); return s; };
    if (enc === 3) for (let i = 0; i < n; i++) { const lo = byte(); out[i] = lo | (byte() << 8); } else { let z = byte() << 8; z |= byte(); for (let i = 0; i < n; i++) out[i] = z += (byte() << 24) >> 24; }
  } else throw bad(`encoding ${enc}`);
  return out;
}

// ---------- one stage put together (section 6): base and details over `c` give the window `o` of the next finer plane ----------
const under = (o, s) => [Math.max(0, (o[0] >> 1) - 1), Math.max(0, (o[1] >> 1) - 1), Math.min(s.w, ((o[2] - 1) >> 1) + 2), Math.min(s.h, ((o[3] - 1) >> 1) + 2)]; // what a window needs of the stage below
function combine([S0, S1, S2, S3], s, c, o) {
  const W = o[2] - o[0], n = c[2] - c[0], out = new Float32Array(W * (o[3] - o[1])), L = new Float64Array(n + 2), H = new Float64Array(n + 2); // one column to spare each side: the edge repeats
  const row = (r) => (Math.max(0, Math.min(s.h - 1, r)) - c[1]) * n, first = c[0] === 0, last = c[2] === s.w;
  for (let y = o[1], at = 0; y < o[3]; y++) {
    const k = y >> 1;
    if (y & 1) { const a = row(k), b = row(k + 1); for (let i = 0; i < n; i++) { L[i + 1] = (S0[a + i] + S0[b + i]) / 2 + S1[a + i]; H[i + 1] = (S2[a + i] + S2[b + i]) / 2 + S3[a + i]; } } else {
      const a = row(k - 1), b = row(k); for (let i = 0; i < n; i++) { L[i + 1] = S0[b + i] - (S1[a + i] + S1[b + i]) / 2; H[i + 1] = S2[b + i] - (S3[a + i] + S3[b + i]) / 2; }
    }
    if (first) { L[0] = L[1]; H[0] = H[1]; } if (last) { L[n + 1] = L[n]; H[n + 1] = H[n]; }
    let x = o[0], i = (x >> 1) - c[0] + 1;
    if (x & 1) { out[at++] = (L[i] + L[i + 1]) / 2 + H[i]; x++; i++; }
    for (; x + 1 < o[2]; x += 2, i++) { out[at++] = L[i] - (H[i - 1] + H[i]) / 2; out[at++] = (L[i] + L[i + 1]) / 2 + H[i]; }
    if (x < o[2]) out[at++] = L[i] - (H[i - 1] + H[i]) / 2;
  }
  return out;
}

// ---------- the file (sections 3 and 4) ----------
const text = (b, p, n) => { let s = ''; for (; n-- && b[p]; p++) s += String.fromCharCode(b[p]); return s.trim(); };
async function layout(read, size) {
  const head = await read(0, Math.min(size, 65536)); let v = new DataView(head.buffer), h, p, body = null; const u64 = (q) => v.getUint32(q) * 2 ** 32 + v.getUint32(q + 4);
  if (head[0] === 0x65 && (head[1] === 1 || head[1] === 2) && size > 100) {
    const two = head[1] === 2; p = two ? 89 : 22;
    h = { version: head[1], model: head[3], L: head[4], W: v.getUint32(6), H: v.getUint32(10), B: v.getUint16(14), Q: v.getUint16(16), TW: v.getUint16(18), TH: v.getUint16(20),
      cell: two ? [v.getFloat64(25, true), v.getFloat64(33, true)] : [1, 1], origin: two ? [v.getFloat64(41, true), v.getFloat64(49, true)] : [0, 0], datum: two ? text(head, 57, 16) : 'RAW', projection: two ? text(head, 73, 16) : 'RAW', geographic: two && head[24] === 2 };
  } else if (v.getUint32(0) === 16) { // boxes, as in an MP4
    h = { version: 3, Q: 1, cell: [1, -1], origin: [0, 0], datum: '', projection: 'RAW' };
    const box = (q, end, on) => { while (q + 8 <= end) { let n = v.getUint32(q), a = q + 8; if (n === 1) { n = u64(q + 8); a = q + 16; } else if (!n) n = end - q; if (n < 8) throw bad('box'); if (on(text(head, q + 4, 4), a, q + n) === false) return; q += n; } };
    box(0, head.length, (type, a, e) => {
      if (type === 'ecwh') box(a, Math.min(e, head.length), (t, q) => { if (t === 'ihdr') Object.assign(h, { depth: head[q + 1], model: head[q + 2], H: v.getUint32(q + 3), W: v.getUint32(q + 7), B: v.getUint16(q + 11), L: head[q + 13], TW: v.getUint16(q + 15), TH: v.getUint16(q + 17) }); });
      if (type === 'gtif') for (let q = a + 5; q + 6 <= Math.min(e, head.length);) {
        const tag = v.getUint16(q), n = v.getUint32(q + 2), d = q + 6; q = d + n; if (q > Math.min(e, head.length)) break;
        if (tag === 33550 && n >= 16) h.cell = [v.getFloat64(d, true), -Math.abs(v.getFloat64(d + 8, true))];
        if (tag === 33922 && n >= 48) h.origin = [v.getFloat64(d + 24, true), v.getFloat64(d + 32, true)];
        if (tag === 34735) for (let g = d + 8; g + 8 <= d + n; g += 8) { const [key, where, , value] = [0, 2, 4, 6].map((x) => v.getUint16(g + x, true)); if (key === 1024) h.geographic = value === 2; if ((key === 2048 || key === 3072) && !where && value && value !== 32767) h.epsg = value; }
      }
      if (type === 'ecwc') { body = [a, Math.min(e, size)]; return false; } return true;
    });
    if (!h.W || !body) throw bad('header'); p = body[0];
  } else throw new Error(head[0] === 0x65 ? `ECW versi ${head[1]} belum bisa dibaca` : 'Ini bukan file ECW');
  if (!h.W || !h.H || !h.B || !h.L || !h.Q || !h.TW || !h.TH || h.model > 4 || (h.model === 2 && h.B < 3) || h.L > 40) throw bad('header');
  const rec = 9 + 4 * h.B, b = await read(p, Math.min(size, p + rec * h.L + 5)), w = new DataView(b.buffer); let N = 0; if (b.length < rec * h.L + 5) throw bad('header');
  h.stages = Array.from({ length: h.L }, (_, s) => {
    const q = s * rec, st = { w: w.getUint32(q + 1), h: w.getUint32(q + 5), step: Array.from({ length: h.B }, (__, k) => w.getUint32(q + 9 + 4 * k) / h.Q), first: N };
    if (b[q] !== s || !st.w || !st.h || st.w > h.W || st.h > h.H) throw bad('stage'); st.cols = Math.ceil(st.w / h.TW); N += st.cols * Math.ceil(st.h / h.TH); return st;
  });
  if (N > MAX_BLOCKS) throw bad('too many blocks');
  // the directory: where each block lies
  p += rec * h.L; const P = w.getUint32(rec * h.L), enc = b[rec * h.L + 4]; p += 5;
  if (h.version === 3) {
    if (enc !== 1) throw new Error('ECW versi 3 jenis ini belum bisa dibaca. Simpan ulang sebagai ECW versi 2 atau GeoTIFF.');
    if (p + 12 * N > body[1]) throw bad('directory'); const d = await read(p, p + 12 * N), x = new DataView(d.buffer);
    h.block = (i) => { const from = x.getUint32(12 * i, true) + x.getUint32(12 * i + 4, true) * 2 ** 32; return [from, from + x.getUint32(12 * i + 8, true)]; };
  } else {
    const D = p + P - 1, need = 8 * (N + 1); if (D > size || (enc === 1 && P - 1 < need)) throw bad('directory');
    const raw = await read(p, enc === 1 ? p + need : D), whole = new Uint8Array(raw.length + 1); whole[0] = enc; whole.set(raw, 1);
    const list = enc === 1 ? raw : new Uint8Array((coefficients(whole, 0, whole.length, need / 2) || new Int16Array(need / 2)).buffer), x = new DataView(list.buffer, list.byteOffset), at = (i) => D + x.getUint32(8 * i, true) + x.getUint32(8 * i + 4, true) * 2 ** 32;
    h.block = (i) => [at(i), at(i + 1)];
  }
  if (h.block(N - 1)[1] > size) throw new Error('File ECW ini terpotong. Salin ulang filenya sampai selesai.');
  return h;
}

export async function openEcw(file) {
  const read = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()), h = await layout(read, file.size), { stages, L, TW, TH } = h;
  const bands = h.model === 1 ? 1 : Math.min(h.B, 3), alpha = h.version === 3 && h.model === 2 && h.B === 4, used = [0, 1, 2, 3].filter((k) => k < bands || (alpha && k === 3)), shade = h.depth === 16 ? 1 / 256 : 1;
  const mine = ++files * 2 ** 32; // block numbers of this file in `kept`
  function decode(bytes, s, tw, th) { // streams, band by band; a damaged block is flat, not the end of the whole picture
    const per = s ? 3 : 4, n = h.B * per, T = 4 * (n - 1), v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    try {
      if (bytes.length < T) throw bad('block');
      return used.map((k) => Array.from({ length: per }, (_, i) => { const j = k * per + i, p = T + (j ? v.getUint32(4 * (j - 1)) : 0); if (p >= bytes.length) throw bad('block'); return coefficients(bytes, p, bytes.length, tw * th); }));
    } catch (e) { console.warn(e.message); return null; }
  }
  // the coefficients of one stage over the window c, in planes: [band][subband]
  async function planes(s, c) {
    const st = stages[s], per = s ? 3 : 4, W = c[2] - c[0], out = used.map(() => Array.from({ length: per }, () => new Float32Array(W * (c[3] - c[1])))), jobs = [];
    for (let ty = Math.floor(c[1] / TH); ty * TH < c[3]; ty++) {
      const row = []; for (let tx = Math.floor(c[0] / TW); tx * TW < c[2]; tx++) row.push(tx);
      const id = (tx) => st.first + ty * st.cols + tx, want = row.filter((tx) => !kept.has(mine + id(tx))).map((tx) => { const [a, b] = h.block(id(tx)); return { tx, a, b }; });
      jobs.push((async () => {
        const some = want.filter((x) => x.b > x.a); if (some.some((x) => x.b > file.size)) throw bad('file ends early');
        const lo = Math.min(...some.map((x) => x.a)), hi = Math.max(...some.map((x) => x.b)), one = some.length && hi - lo < 4 * some.reduce((n, x) => n + x.b - x.a, 65536) ? await read(lo, hi) : null; // neighbours lie side by side: one read
        for (const x of want) x.bytes = x.b <= x.a ? null : one ? one.subarray(x.a - lo, x.b - lo) : await read(x.a, x.b);
        const th = Math.min(TH, st.h - ty * TH), fresh = new Map(want.map((x) => [x.tx, x.bytes]));
        for (const tx of row) {
          const key = mine + id(tx), tw = Math.min(TW, st.w - tx * TW); let d = kept.get(key);
          if (d === undefined) { const bytes = fresh.has(tx) ? fresh.get(tx) : await (async () => { const [a, b] = h.block(id(tx)); return b > a ? read(a, b) : null; })(); d = bytes && decode(bytes, s, tw, th); }
          keep(key, d); if (!d) continue;
          const x0 = Math.max(c[0], tx * TW), x1 = Math.min(c[2], tx * TW + tw), y0 = Math.max(c[1], ty * TH), y1 = Math.min(c[3], ty * TH + th);
          for (let k = 0; k < used.length; k++) for (let i = 0; i < per; i++) {
            const from = d[k][i], to = out[k][i], step = st.step[used[k]]; if (!from) continue;
            for (let y = y0; y < y1; y++) for (let x = x0, a = (y - ty * TH) * tw + x0 - tx * TW, b = (y - c[1]) * W + x0 - c[0]; x < x1; x++) to[b++] = from[a++] * step;
          }
        }
      })());
    }
    await Promise.all(jobs);
    for (const [key, d] of kept) { if (held < KEEP) break; kept.delete(key); held -= weight(d); }
    return out;
  }
  const levels = [{ w: h.W, h: h.H }, ...stages.map(({ w, h: hh }) => ({ w, h: hh })).reverse()]; // 0: every pixel, then each half of the one before
  return { // even: a pixel of a smaller version lies on an even pixel of the larger one, not between two
    width: h.W, height: h.H, levels, even: true, alpha, version: h.version, cell: h.cell, origin: h.origin, datum: h.datum, projection: h.projection, epsg: h.epsg, geographic: h.geographic,
    // RGBA of the window [x0, x1) x [y0, y1) of level j
    async region(j, x0, y0, x1, y1) {
      const top = L - 1 - j, want = []; let o = [x0, y0, x1, y1]; for (let s = top; s >= 0; s--) { want[s] = { o, c: under(o, stages[s]) }; o = want[s].c; }
      const got = await Promise.all((top < 0 ? [{ c: o }] : want).map((x, s) => planes(s, x.c)));
      const P = used.map((_, k) => { let base = got[0][k][0]; for (let s = 0; s <= top; s++) base = combine([base, ...got[s][k].slice(s ? 0 : 1)], stages[s], want[s].c, want[s].o); return base; });
      const n = (x1 - x0) * (y1 - y0), out = new Uint8ClampedArray(4 * n), [A, B, C] = P, O = alpha ? P[P.length - 1] : null;
      for (let i = 0, q = 0; i < n; i++, q += 4) {
        const y = A[i] * shade; out[q + 3] = O ? O[i] * shade : 255;
        if (h.model === 2) { const cb = B[i] * shade, cr = C[i] * shade; out[q] = y + 1.402 * cr; out[q + 1] = y - 0.34414 * cb - 0.71414 * cr; out[q + 2] = y + 1.772 * cb; } else { out[q] = y; out[q + 1] = B ? B[i] * shade : y; out[q + 2] = C ? C[i] * shade : y; }
      }
      return out;
    },
  };
}
