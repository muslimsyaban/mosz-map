// Files the admin uploads to Storage and phones download. Pure, tested in node.
// EOM: 'MOSZEOM1', 4-byte little-endian index length, JSON index { meta, tiles: [[key, length]] }, then the packed tiles.
const MAGIC = 'MOSZEOM1';
// where a surface row's file sits in the 'surfaces' bucket
export const surfacePath = (row) => `${row.workspace_id}/${row.id}.${{ eom: 'bin', pdf: 'pdf' }[row.kind] || 'json'}`;

export function packEom(meta, tiles) {
  const index = new TextEncoder().encode(JSON.stringify({ meta, tiles: tiles.map(([k, b]) => [k, b.byteLength]) }));
  const head = new Uint8Array(12); head.set(new TextEncoder().encode(MAGIC)); new DataView(head.buffer).setUint32(8, index.byteLength, true);
  return new Blob([head, index, ...tiles.map(([, b]) => b)]);
}
export function unpackEom(bytes) {
  if (bytes.byteLength < 12 || new TextDecoder().decode(bytes.subarray(0, 8)) !== MAGIC) throw new Error('Ini bukan file EOM mosz map.');
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  const { meta, tiles } = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + len)));
  let at = 12 + len;
  return { meta, tiles: tiles.map(([k, n]) => { const b = bytes.slice(at, at + n); at += n; return [k, b]; }) };
}

export async function packDesign(rec) {
  return new Response(new Blob([JSON.stringify(rec)]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}
export async function unpackDesign(bytes) {
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
