// Phones keep the admin's active EOM and design: download what is new, drop what the admin retired.
// Monthly PDF maps are downloaded by hand (they are big); one the admin retired is dropped here too.
// Items imported on this device (no `server` flag) are left alone. Returns true when anything changed.
import { listDesigns, saveDesign, deleteDesign, listSurfaces, saveSurface, deleteSurface, listMaps, deleteMap } from './tilestore.js';
import { nativePdf } from './pdfrender.js';
import { unpackEom, unpackDesign } from './surfacefile.js';

export const FILE = { eom: 'EOM', design: 'Desain bulanan', final: 'Desain final', pdf: 'Peta PDF' };
export async function syncSurfaces(api, say = () => {}) { // say(row): the file being downloaded now
  const rows = await api.surfaces();
  const [ds, ss] = await Promise.all([listDesigns(), listSurfaces()]);
  let changed = false;
  for (const r of rows) {
    if (r.kind === 'pdf' || (r.kind === 'eom' ? ss : ds).some((x) => x.id === r.id)) continue;
    say(r); const bytes = await api.downloadSurface(r), created = Date.parse(r.created_at);
    if (r.kind !== 'eom') {
      const x = await unpackDesign(bytes);
      await saveDesign({ id: r.id, server: true, final: r.kind === 'final', name: r.name, created, roles: x.roles, design: x.design });
    } else {
      const { meta, tiles } = unpackEom(bytes);
      await saveSurface({ ...meta, id: r.id, server: true, name: r.name, created, tiles: tiles.length, bytes: tiles.reduce((s, [, b]) => s + b.byteLength, 0) }, tiles);
    }
    changed = true;
  }
  const live = new Set(rows.map((r) => r.id));
  for (const d of ds) if (d.server && !live.has(d.id)) { await deleteDesign(d.id); changed = true; }
  for (const s of ss) if (s.server && !live.has(s.id)) { await deleteSurface(s.id); changed = true; }
  for (const m of await listMaps()) {
    if (!m.serverId || live.has(m.serverId)) continue;
    if (m.native) await nativePdf()?.remove({ id: m.id }).catch(() => {});
    await deleteMap(m.id); changed = true;
  }
  return changed;
}
