// Cut a GeoPDF into web-mercator tiles once, on the device. After that the map only reads small images.
import { parseGeoPdf, makeGeoref, pdfBounds, tileBlocks, blockTransform, pageToCanvas } from './pdfgeo.js';
import { putTiles, saveMap, deleteMap } from './tilestore.js';

const MAX_Z = 17; // about 1.2 m per pixel at the mine's latitude; the map zooms further by enlarging
const MIN_Z = 12;

const toBlob = (c) => new Promise((ok) => c.toBlob((b) => (b?.type === 'image/webp' ? ok(b) : c.toBlob(ok, 'image/png')), 'image/webp', 0.82));
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export async function importPdf(file, { onProgress = () => {}, signal } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = parseGeoPdf(bytes);
  if (!meta) throw new Error('PDF ini tidak punya georeferensi (bukan GeoPDF). Ekspor ulang dari QGIS/Avenza sebagai GeoPDF.');
  const g = makeGeoref(meta), bounds = pdfBounds(g);
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: bytes }).promise; // bytes move to the worker; parsed above already
  const id = `m${Date.now().toString(36)}`;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const blocks = tileBlocks(bounds, MIN_Z, MAX_Z);
    const canvas = document.createElement('canvas'), tile = document.createElement('canvas');
    tile.width = tile.height = 256;
    const tctx = tile.getContext('2d');
    const [x0, y0, x1, y1] = meta.bbox;
    let size = 0;
    for (let i = 0; i < blocks.length; i++) {
      if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
      const b = blocks[i];
      canvas.width = 256 * b.nx; canvas.height = 256 * b.ny;
      const ctx = canvas.getContext('2d');
      const T = blockTransform(b, g, viewport.transform), P = pageToCanvas(T, viewport.transform);
      ctx.save(); ctx.setTransform(...P); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      await page.render({ canvasContext: ctx, viewport, transform: T }).promise; // the legend and margins fall outside the clip
      ctx.restore();
      // frame outline in block pixels: tiles it does not touch stay empty and are not stored
      const fr = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => apply(P, x, y));
      const [fx0, fx1] = [Math.min(...fr.map((p) => p[0])), Math.max(...fr.map((p) => p[0]))], [fy0, fy1] = [Math.min(...fr.map((p) => p[1])), Math.max(...fr.map((p) => p[1]))];
      const entries = [];
      for (let tx = 0; tx < b.nx; tx++) for (let ty = 0; ty < b.ny; ty++) {
        if (tx * 256 > fx1 || (tx + 1) * 256 < fx0 || ty * 256 > fy1 || (ty + 1) * 256 < fy0) continue;
        tctx.clearRect(0, 0, 256, 256); tctx.drawImage(canvas, tx * 256, ty * 256, 256, 256, 0, 0, 256, 256);
        const blob = await toBlob(tile); size += blob.size;
        entries.push([`${id}/${b.z}/${b.x + tx}/${b.y + ty}`, blob]);
      }
      await putTiles(entries);
      onProgress((i + 1) / blocks.length);
    }
    const map = { id, name: file.name.replace(/\.pdf$/i, ''), bounds: [bounds.west, bounds.south, bounds.east, bounds.north], minzoom: MIN_Z, maxzoom: MAX_Z, created: Date.now(), size };
    await saveMap(map);
    return map;
  } catch (e) {
    await deleteMap(id).catch(() => {});
    throw e;
  } finally {
    doc.destroy();
  }
}
