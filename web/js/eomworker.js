// Builds an EOM surface off the main thread: XYZ or DXF file -> packed 2 m grid tiles. Started by eomimport.js.
import { parseXyz, buildSurface, packTile } from './eom.js';
import { isDxf, isBinaryDxf, parseDxfPoints } from './eomdxf.js';
import { clipSurface, OUTSIDE } from './pitlimit.js';

self.onmessage = async ({ data: { file, rings = [] } }) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isBinaryDxf(bytes)) throw new Error('DXF ini biner. Simpan ulang sebagai DXF ASCII.');
    const pts = isDxf(bytes) ? parseDxfPoints(bytes) : parseXyz(bytes);
    if (pts.n < 3) throw new Error('Tidak ada titik E N Z di file ini. Ekspor EOM sebagai XYZ (teks) atau DXF berisi titik dan garis 3D.');
    self.postMessage({ progress: 0.15 });
    const { tiles, bbox } = clipSurface(buildSurface(pts, { onProgress: (f) => self.postMessage({ progress: 0.3 + f * 0.5 }) }), rings);
    if (rings.length && !tiles.size) throw new Error(OUTSIDE);
    const out = [], transfer = [];
    let i = 0;
    for (const [k, t] of tiles) {
      const b = await packTile(t); out.push([k, b]); transfer.push(b.buffer);
      if (++i % 25 === 0) self.postMessage({ progress: 0.8 + (i / tiles.size) * 0.2 });
    }
    self.postMessage({ done: true, n: pts.n, bbox, tiles: out }, transfer);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};
