// Import a GeoPDF: keep the file on the device and cut only the overview now; closer zooms are drawn when viewed.
import { parseGeoPdf, makeGeoref, pdfBounds, tileBlocks } from './pdfgeo.js';
import { putTiles, putPdf, saveMap, deleteMap } from './tilestore.js';
import { loadPdfjs, renderBlock, nativePdf, fileUrl, drawBlock } from './pdfrender.js';

const MIN_Z = 12, PRE_MAX = 15, MAX_Z = 20; // 256 px tiles show one level up: up to z15 (map zoom 14) is cut at import, z16-17 (to the field zoom) follow in the background, z18-20 (to ≈ 0.15 m/px) are drawn when viewed

const NO_GEO = 'PDF ini tidak punya georeferensi (bukan GeoPDF). Ekspor ulang dari QGIS/Avenza sebagai GeoPDF.';
const aborted = (signal) => { if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError'); };

// a downloaded PDF (the admin's monthly map) handed to Android in pieces, as if it had been picked
async function writeNative(plugin, id, file) {
  const CHUNK = 3 << 20; // 3 MB: few bridge calls, modest memory
  for (let at = 0; at < file.size; at += CHUNK) {
    const buf = new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    await plugin.write({ id, data: btoa(bin), append: at > 0 });
  }
  return plugin.inspect({ id, name: file.name });
}

// APK: Android picks (or gets) the file and draws with its own PDF engine; only the georeference is read here.
// file + serverId: the admin's map, downloaded by the page
export async function importPdfNative({ onProgress = () => {}, signal, file, serverId } = {}) {
  const plugin = nativePdf(), id = `m${Date.now().toString(36)}`;
  const picked = file ? await writeNative(plugin, id, file) : await plugin.pick({ id });
  try {
    const meta = parseGeoPdf(new Uint8Array(await (await fetch(fileUrl(picked.path))).arrayBuffer()));
    if (!meta) throw new Error(NO_GEO);
    const g = makeGeoref(meta), bounds = pdfBounds(g);
    const map = { id, native: true, path: picked.path, pageH: picked.pageH, name: picked.name.replace(/\.pdf$/i, ''), bounds: [bounds.west, bounds.south, bounds.east, bounds.north], minzoom: MIN_Z, maxzoom: MAX_Z, preMax: PRE_MAX, ...meta, created: Date.now(), size: picked.size, ...(serverId ? { serverId } : {}) };
    const blocks = tileBlocks(bounds, MIN_Z, PRE_MAX);
    for (let i = 0; i < blocks.length; i++) {
      aborted(signal);
      await drawBlock(map, blocks[i]);
      onProgress((i + 1) / blocks.length);
    }
    await saveMap(map);
    return map;
  } catch (e) {
    await plugin.remove({ id }).catch(() => {});
    await deleteMap(id).catch(() => {});
    throw e;
  }
}

export async function importPdf(file, { onProgress = () => {}, signal, serverId } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = parseGeoPdf(bytes);
  if (!meta) throw new Error(NO_GEO);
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
      aborted(signal);
      const entries = await renderBlock(page, g, meta.bbox, blocks[i], id);
      size += entries.reduce((s, [, b]) => s + b.size, 0);
      await putTiles(entries);
      onProgress((i + 1) / blocks.length);
    }
    const map = { id, name: file.name.replace(/\.pdf$/i, ''), bounds: [bounds.west, bounds.south, bounds.east, bounds.north], minzoom: MIN_Z, maxzoom: MAX_Z, preMax: PRE_MAX, ...meta, created: Date.now(), size, ...(serverId ? { serverId } : {}) };
    await saveMap(map);
    return map;
  } catch (e) {
    await deleteMap(id).catch(() => {});
    throw e;
  } finally {
    doc.destroy();
  }
}
