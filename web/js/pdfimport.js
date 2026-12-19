// Import a GeoPDF: keep the file on the device and cut only the overview now; closer zooms are drawn when viewed.
import { parseGeoPdf, makeGeoref, pdfBounds, tileBlocks } from './pdfgeo.js';
import { putTiles, putPdf, saveMap, deleteMap } from './tilestore.js';
import { loadPdfjs, renderBlock } from './pdfrender.js';

const MIN_Z = 12, PRE_MAX = 15, MAX_Z = 20; // 256 px tiles show one level up: up to z15 (map zoom 14) is cut at import, z16-17 (to the field zoom) follow in the background, z18-20 (to ≈ 0.15 m/px) are drawn when viewed

export async function importPdf(file, { onProgress = () => {}, signal } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = parseGeoPdf(bytes);
  if (!meta) throw new Error('PDF ini tidak punya georeferensi (bukan GeoPDF). Ekspor ulang dari QGIS/Avenza sebagai GeoPDF.');
  const g = makeGeoref(meta), bounds = pdfBounds(g);
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: bytes }).promise; // bytes move to the worker; parsed above already
  const id = `m${Date.now().toString(36)}`;
  try {
    await putPdf(id, file);
    const page = await doc.getPage(1);
    const blocks = tileBlocks(bounds, MIN_Z, PRE_MAX);
    let size = file.size;
    for (let i = 0; i < blocks.length; i++) {
      if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
      const entries = await renderBlock(page, g, meta.bbox, blocks[i], id);
      size += entries.reduce((s, [, b]) => s + b.size, 0);
      await putTiles(entries);
      onProgress((i + 1) / blocks.length);
    }
    const map = { id, name: file.name.replace(/\.pdf$/i, ''), bounds: [bounds.west, bounds.south, bounds.east, bounds.north], minzoom: MIN_Z, maxzoom: MAX_Z, preMax: PRE_MAX, ...meta, created: Date.now(), size };
    await saveMap(map);
    return map;
  } catch (e) {
    await deleteMap(id).catch(() => {});
    throw e;
  } finally {
    doc.destroy();
  }
}
