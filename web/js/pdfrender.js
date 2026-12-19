// Draw part of a GeoPDF into map tiles. Used at import (overview) and while viewing (close zooms, like Avenza).
import { makeGeoref, blockTransform, pageToCanvas, nativeBlockRequest } from './pdfgeo.js';
import { getPdf, getTile, putTiles, saveMap } from './tilestore.js';

const toBlob = (c) => new Promise((ok) => c.toBlob((b) => (b?.type === 'image/webp' ? ok(b) : c.toBlob(ok, 'image/png')), 'image/webp', 0.82));
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const canvas = () => document.createElement('canvas');
let big = null, small = null;

export async function loadPdfjs() {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  return pdfjs;
}

// One pdf.js render fills a block of tiles; tiles outside the map frame are not stored. Returns [[key, blob]].
export async function renderBlock(page, g, bbox, b, id) {
  const viewport = page.getViewport({ scale: 1 });
  big ||= canvas(); small ||= canvas(); small.width = small.height = 256;
  big.width = 256 * b.nx; big.height = 256 * b.ny;
  const ctx = big.getContext('2d'), tctx = small.getContext('2d');
  const T = blockTransform(b, g, viewport.transform), P = pageToCanvas(T, viewport.transform);
  const [x0, y0, x1, y1] = bbox;
  const fr = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => apply(P, x, y));
  const fx = fr.map((p) => p[0]), fy = fr.map((p) => p[1]);
  const [fx0, fx1, fy0, fy1] = [Math.min(...fx), Math.max(...fx), Math.min(...fy), Math.max(...fy)];
  if (fx1 < 0 || fy1 < 0 || fx0 > big.width || fy0 > big.height) return []; // block outside the frame
  ctx.save(); ctx.setTransform(...P); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  await page.render({ canvasContext: ctx, viewport, transform: T }).promise; // legend and margins fall outside the clip
  ctx.restore();
  const out = [];
  for (let tx = 0; tx < b.nx; tx++) for (let ty = 0; ty < b.ny; ty++) {
    if (tx * 256 > fx1 || (tx + 1) * 256 < fx0 || ty * 256 > fy1 || (ty + 1) * 256 < fy0) continue;
    tctx.clearRect(0, 0, 256, 256); tctx.drawImage(big, tx * 256, ty * 256, 256, 256, 0, 0, 256, 256);
    out.push([`${id}/${b.z}/${b.x + tx}/${b.y + ty}`, await toBlob(small)]);
  }
  return out;
}

// ---- drawing while viewing ----
const BLOCK = 8; // 8x8 tiles (2048 px) per render: a render costs about the same at any size (the whole page is processed), so fewer bigger ones
let opened = null; // { id, doc, page, g }
let chain = Promise.resolve();
const jobs = new Map(); // block key -> { waiting, promise }
let busy = 0;
const busyEvent = () => window.dispatchEvent(new CustomEvent('mosz-render', { detail: busy }));

async function openMap(map) {
  if (opened?.id === map.id) return opened;
  opened?.doc.destroy(); opened = null;
  const blob = map.native ? await (await fetch(fileUrl(map.path))).blob() : await getPdf(map.id);
  if (!blob) return null;
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  opened = { id: map.id, doc, page: await doc.getPage(1), g: makeGeoref(map) };
  return opened;
}

// Tile blob for map/z/x/y, drawn now if needed (and stored). Renders run one at a time; blocks nobody waits for any more are skipped.
export function renderTile(map, z, x, y, signal) {
  const bx = Math.floor(x / BLOCK) * BLOCK, by = Math.floor(y / BLOCK) * BLOCK, key = `${map.id}/${z}/${bx}/${by}`;
  let job = jobs.get(key);
  if (!job) {
    job = { waiting: 0 };
    job.promise = chain.then(async () => {
      if (job.waiting <= 0) return new Map(); // the user already panned away
      busy++; busyEvent();
      try { await drawBlock(map, { z, x: bx, y: by, nx: BLOCK, ny: BLOCK }); } finally { busy--; busyEvent(); }
    });
    chain = job.promise.catch(() => null);
    job.promise.finally(() => jobs.delete(key)).catch(() => {});
    jobs.set(key, job);
  }
  job.waiting++;
  signal?.addEventListener('abort', () => { job.waiting--; }, { once: true });
  return job.promise;
}

// ---- where tiles live: files written by the Android renderer, or IndexedDB (web, pdf.js) ----
export const nativePdf = () => (window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.PdfTiles : null);
export const fileUrl = (path) => window.Capacitor.convertFileSrc(path);
const tilePath = (map, z, x, y) => `${map.path.replace(/maps\/[^/]+$/, 'tiles')}/${map.id}/${z}/${x}/${y}.webp`;

export async function readTile(map, z, x, y) {
  if (map.native) {
    try { const r = await fetch(fileUrl(tilePath(map, z, x, y))); if (r.ok) return await r.blob(); } catch { /* not drawn yet */ }
  }
  return getTile(`${map.id}/${z}/${x}/${y}`); // web maps, or a native map that fell back to pdf.js
}

// Draw one block of tiles: Android's PDF engine when available, pdf.js otherwise (or if Android cannot read this PDF)
export async function drawBlock(map, b) {
  const plugin = map.native && !map.engineFailed ? nativePdf() : null;
  if (plugin) {
    const req = nativeBlockRequest(b, makeGeoref(map), map.pageH, map.bbox, map.id);
    if (!req.tiles.length) return;
    try { await plugin.render({ path: map.path, ...req }); return; } catch (e) { map.engineFailed = true; console.warn('Android PDF engine failed, using pdf.js', e); }
  }
  const o = await openMap(map);
  if (o) await putTiles(await renderBlock(o.page, o.g, map.bbox, b, map.id));
}

// ---- field zoom in the background ----
// MapLibre shows 256 px tiles one level up: map zoom 16 (the usual field zoom) uses z17 tiles. The import stops at
// z15 to stay quick; this fills z16-17 afterwards while the map is already in use, and resumes on the next start.
export const DETAIL_Z = 17;
const preparing = new Set();
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => { const s = Math.sin((lat * Math.PI) / 180); return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z); };
const detailEvent = (f) => window.dispatchEvent(new CustomEvent('mosz-detail', { detail: f }));

export async function prepareDetail(map) {
  if (map.detail === 'done' || !map.preMax || preparing.has(map.id)) return;
  preparing.add(map.id);
  try {
    const [w, s, e, n] = map.bounds, blocks = [];
    for (let z = map.preMax + 1; z <= DETAIL_Z; z++) { // coarser level first, so the map sharpens step by step
      for (let x = Math.floor(lon2x(w, z) / BLOCK) * BLOCK; x <= lon2x(e, z); x += BLOCK) {
        for (let y = Math.floor(lat2y(n, z) / BLOCK) * BLOCK; y <= lat2y(s, z); y += BLOCK) blocks.push([z, x, y]);
      }
    }
    for (let i = map.detailNext || 0; i < blocks.length; i++) {
      detailEvent(i / blocks.length);
      await renderTile(map, ...blocks[i]); // queued with the tiles being viewed, which get their turn in between
      map.detailNext = i + 1;
      await saveMap(map);
    }
    map.detail = 'done';
    await saveMap(map);
  } finally {
    preparing.delete(map.id);
    detailEvent(map.detail === 'done' ? null : undefined);
  }
}
