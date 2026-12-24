// Slope geometry of a section profile: walls (runs of faces dipping the same way), their benches and berms. Pure, tested in node.
const FACE = Math.tan((12 * Math.PI) / 180); // flatter than 12 deg counts as berm, ramp or floor
const MIN_H = 2, MIN_FLAT = 1.5, MAX_BERM = 60; // metres; a wider flat ends the wall

function simplify(p, tol) { // Douglas-Peucker on the vertical distance
  const keep = new Set([0, p.length - 1]), todo = [[0, p.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(); let far = tol, k = -1;
    for (let i = a + 1; i < b; i++) { const z = p[a].z + ((p[b].z - p[a].z) * (p[i].d - p[a].d)) / (p[b].d - p[a].d), e = Math.abs(p[i].z - z); if (e > far) { far = e; k = i; } }
    if (k > 0) { keep.add(k); todo.push([a, k], [k, b]); }
  }
  return [...keep].sort((x, y) => x - y).map((i) => p[i]);
}
const span = (from, to) => { const h = Math.abs(from.z - to.z), w = to.d - from.d; return { from, to, h, w, deg: (Math.atan2(h, w) * 180) / Math.PI }; };

// pts: [{ d, z, bend? }] along the line, z null where unknown. Never measured across a real bend: that would mix two directions.
// Returns [{ dir: -1 down | 1 up, from, to, h, w, deg, faces, berms }]
export function slopeWalls(pts, tol) {
  const runs = [[]]; for (const p of pts) { if (p.z == null) { if (runs[runs.length - 1].length) runs.push([]); } else { runs[runs.length - 1].push(p); if (p.bend > 10) runs.push([p]); } }
  const walls = [];
  for (const run of runs) {
    if (run.length < 2) continue;
    const s = simplify(run, tol); let segs = [];
    const push = (seg) => { const l = segs[segs.length - 1]; if (l && l.dir === seg.dir) l.to = seg.to; else segs.push(seg); };
    for (let i = 1; i < s.length; i++) { const g = (s[i].z - s[i - 1].z) / (s[i].d - s[i - 1].d); push({ dir: Math.abs(g) < FACE ? 0 : Math.sign(g), from: s[i - 1], to: s[i] }); }
    const small = segs; segs = []; // bumps too low for a face, and flats too short for a berm, join what is around them
    for (const g of small) push(g.dir && Math.abs(g.from.z - g.to.z) < MIN_H ? { ...g, dir: 0 } : g);
    const flats = segs; segs = [];
    flats.forEach((g, i) => push(!g.dir && g.to.d - g.from.d < MIN_FLAT && flats[i - 1]?.dir && flats[i - 1].dir === flats[i + 1]?.dir ? { ...g, dir: flats[i - 1].dir } : g));
    let wall = null;
    for (const g of segs) {
      if (!g.dir) continue;
      const f = span(g.from, g.to);
      if (wall && wall.dir === g.dir && g.from.d - wall.faces[wall.faces.length - 1].to.d <= MAX_BERM) {
        const last = wall.faces[wall.faces.length - 1]; wall.berms.push(span(last.to, g.from)); wall.faces.push(f);
      } else walls.push(wall = { dir: g.dir, faces: [f], berms: [] });
    }
  }
  return walls.map((w) => ({ ...w, ...span(w.faces[0].from, w.faces[w.faces.length - 1].to) }));
}
