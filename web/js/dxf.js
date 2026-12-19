// Minimal DXF reader for mine designs: LWPOLYLINE, POLYLINE/VERTEX, LINE, POINT in model space,
// with the colour each is drawn in (entity colour, or its layer's when BYLAYER). Pure, tested in node.

// Returns { lines: [{ color, layer, closed, pts: [[e, n, z]] }], points: [{ color, layer, pt }], colors: { color: count } }
export function parseDxf(text) {
  const rows = text.split(/\r?\n/);
  if (!/^\s*0\s*$/.test(rows[0] || '') && !text.includes('SECTION')) throw new Error('Ini bukan file DXF (teks). Ekspor desain sebagai DXF ASCII.');
  const pairs = [];
  for (let i = 0; i + 1 < rows.length; i += 2) pairs.push([parseInt(rows[i], 10), rows[i + 1].trim()]);
  if (!pairs.some(([c, v]) => c === 0 && v === 'SECTION')) throw new Error('Ini bukan file DXF (teks). Ekspor desain sebagai DXF ASCII.');

  const layerColor = {};
  const lines = [], points = [];
  let section = null, ent = null, poly = null;

  const colorOf = (e) => {
    let c = e.color;
    if (e.truecolor != null) return `#${e.truecolor.toString(16).padStart(6, '0')}`;
    if (c == null || c === 256) c = Math.abs(layerColor[e.layer] ?? 7); // BYLAYER
    if (c === 0) c = 7; // BYBLOCK: blocks are not read, draw as default
    return c;
  };
  const finish = () => {
    if (!ent) return;
    const t = ent.type;
    if (section === 'TABLES' && t === 'LAYER' && ent.name != null) layerColor[ent.name] = ent.color ?? 7;
    if (section !== 'ENTITIES') { ent = null; return; }
    if (t === 'LWPOLYLINE' && ent.xy.length >= 2) {
      lines.push({ color: colorOf(ent), layer: ent.layer, closed: !!(ent.flags & 1), pts: ent.xy.map(([e, n]) => [e, n, ent.elev ?? 0]) });
    } else if (t === 'LINE' && ent.p10 && ent.p11) {
      lines.push({ color: colorOf(ent), layer: ent.layer, closed: false, pts: [ent.p10, ent.p11] });
    } else if (t === 'POINT' && ent.p10) {
      points.push({ color: colorOf(ent), layer: ent.layer, pt: ent.p10 });
    } else if (t === 'POLYLINE') {
      poly = { color: colorOf(ent), layer: ent.layer, closed: !!(ent.flags & 1), z: ent.p10?.[2] ?? 0, is3d: !!(ent.flags & 8), pts: [] };
    } else if (t === 'VERTEX' && poly && ent.p10) {
      if (!(ent.flags & 16)) poly.pts.push(poly.is3d ? ent.p10 : [ent.p10[0], ent.p10[1], poly.z]); // 16 = spline frame point
    } else if (t === 'SEQEND' && poly) {
      if (poly.pts.length >= 2) lines.push({ color: poly.color, layer: poly.layer, closed: poly.closed, pts: poly.pts });
      poly = null;
    }
    ent = null;
  };

  for (const [code, v] of pairs) {
    if (code === 0) {
      finish();
      if (v === 'SECTION' || v === 'ENDSEC' || v === 'EOF') { if (v !== 'SECTION') section = null; ent = v === 'SECTION' ? { type: 'SECTION' } : null; continue; }
      ent = { type: v, layer: '0', xy: [] };
      continue;
    }
    if (!ent) continue;
    if (ent.type === 'SECTION') { if (code === 2) section = v; continue; }
    const num = Number(v);
    switch (code) {
      case 2: ent.name = v; break;
      case 8: ent.layer = v; break;
      case 62: ent.color = num; break;
      case 420: ent.truecolor = num; break;
      case 70: ent.flags = num; break;
      case 38: ent.elev = num; break;
      case 10: if (ent.type === 'LWPOLYLINE') ent.xy.push([num, 0]); else ent.p10 = [num, 0, 0]; break;
      case 20: if (ent.type === 'LWPOLYLINE') { if (ent.xy.length) ent.xy[ent.xy.length - 1][1] = num; } else if (ent.p10) ent.p10[1] = num; break;
      case 30: if (ent.p10) ent.p10[2] = num; break;
      case 11: ent.p11 = [num, 0, 0]; break;
      case 21: if (ent.p11) ent.p11[1] = num; break;
      case 31: if (ent.p11) ent.p11[2] = num; break;
      default: break;
    }
  }
  finish();
  const colors = {};
  for (const x of [...lines, ...points]) colors[x.color] = (colors[x.color] || 0) + 1;
  return { lines, points, colors };
}

// AutoCAD colour index -> screen colour for the swatches (the common ones; others grey)
const ACI = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#ffffff', 8: '#808080', 9: '#c0c0c0', 30: '#ff7f00', 40: '#ffbf00', 140: '#007fff', 150: '#007fff', 192: '#bf00ff', 210: '#ff00bf', 250: '#333333' };
export const swatch = (c) => (typeof c === 'string' ? c : ACI[c] || '#9ca3af');
