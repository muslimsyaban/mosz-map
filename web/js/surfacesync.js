// Phones keep the admin's active EOM and design: download what is new, drop what the admin retired.
// Items imported on this device (no `server` flag) are left alone. Returns true when anything changed.
import { listDesigns, saveDesign, deleteDesign, listSurfaces, saveSurface, deleteSurface } from './tilestore.js';
import { unpackEom, unpackDesign } from './surfacefile.js';

export async function syncSurfaces(api) {
  const rows = await api.surfaces();
  const [ds, ss] = await Promise.all([listDesigns(), listSurfaces()]);
  let changed = false;
  for (const r of rows) {
    if ((r.kind === 'design' ? ds : ss).some((x) => x.id === r.id)) continue;
    const bytes = await api.downloadSurface(r), created = Date.parse(r.created_at);
    if (r.kind === 'design') {
      const x = await unpackDesign(bytes);
      await saveDesign({ id: r.id, server: true, name: r.name, created, roles: x.roles, design: x.design });
    } else {
      const { meta, tiles } = unpackEom(bytes);
      await saveSurface({ ...meta, id: r.id, server: true, name: r.name, created, tiles: tiles.length, bytes: tiles.reduce((s, [, b]) => s + b.byteLength, 0) }, tiles);
    }
    changed = true;
  }
  const live = new Set(rows.map((r) => r.id));
  for (const d of ds) if (d.server && !live.has(d.id)) { await deleteDesign(d.id); changed = true; }
  for (const s of ss) if (s.server && !live.has(s.id)) { await deleteSurface(s.id); changed = true; }
  return changed;
}
