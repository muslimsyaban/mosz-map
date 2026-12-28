import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.XLSX = require('../web/vendor/xlsx.full.min.js');
globalThis.JSZip = require('../web/vendor/jszip.min.js');
const { buildBackup } = await import('../web/js/backup.js');

const data = {
  workspace: { id: 'w', name: 'GAM Geotek', prefix: 'GAM' },
  members: [{ id: 'm1', name: 'Anggota A', role: 'anggota', pits: null, active: true }],
  codes: [{ code: 'GAM-7K3P-Q9XD', member_id: 'm1', active: true, devices: [] }, { code_norm: 'GAMKNTR2222', member_id: 'm1', active: false }],
  permissions: [],
  features: [{ id: 'f1', type_code: 'failure', name: 'F-01', pit: 'Utara', geom: { type: 'Point', coordinates: [1, 2] }, attrs: {}, note: '', created_by: 'm1', created_at: '2026-12-18T02:00:00Z', deleted: false }],
  history: [{ id: 1, feature_id: 'f1', action: 'insert', before: null, by_member: 'm1', at: '2026-12-18T02:00:00Z' }],
};

test('backup zip has data.json and data.xlsx with the pinned sheets, and no full code', async () => {
  const zip = await JSZip.loadAsync(await buildBackup(data));
  const json = await zip.file('data.json').async('string');
  const back = JSON.parse(json);
  assert.deepEqual(back.features, data.features);
  assert.deepEqual(back.members, data.members);
  const wb = XLSX.read(await zip.file('data.xlsx').async('uint8array'), { type: 'array' });
  for (const s of ['Lokasi failure', 'Anggota', 'Riwayat']) assert.ok(wb.SheetNames.includes(s), s);
  const all = json + JSON.stringify(wb.SheetNames.map((s) => XLSX.utils.sheet_to_json(wb.Sheets[s])));
  for (const secret of ['7K3P', 'Q9XD'.slice(0, 0) + '7K3PQ9XD', 'KNTR']) assert.ok(!all.includes(secret), secret);
  assert.ok(json.includes('GAM-****-Q9XD'));
});

test('the basemap key never travels in the backup', async () => {
  const zip = await JSZip.loadAsync(await buildBackup({ workspace: { id: 'w', name: 'GAM Geotek', basemap_key: 'AAPTSECRET' } }));
  const json = await zip.file('data.json').async('string');
  assert.ok(json.includes('GAM Geotek') && !json.includes('AAPTSECRET') && !json.includes('basemap_key'));
});

test('instruments, their readings and rainfall are in the backup too', async () => {
  const zip = await JSZip.loadAsync(await buildBackup({ ...data, instruments: [{ id: 'NGP_26_01', kind: 'gwl', pit: 'Utara', e: 577000, n: 129300, z: 120, created_by: 'm1' }],
    readings: [{ instrument_id: 'NGP_26_01', date: '2026-12-24', vals: { depth: 3.1 }, member_id: 'm1' }], rainfall: [{ pit: 'Utara', date: '2026-12-24', mm: 12, hours: 2 }] }));
  assert.equal(JSON.parse(await zip.file('data.json').async('string')).readings[0].vals.depth, 3.1);
  const wb = XLSX.read(await zip.file('data.xlsx').async('uint8array'), { type: 'array' });
  assert.deepEqual(XLSX.utils.sheet_to_json(wb.Sheets.Bacaan)[0], { ID: 'NGP_26_01', Tanggal: '2026-12-24', depth: 3.1, Oleh: 'Anggota A' });
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets['Curah hujan'])[0].mm, 12);
});

test('photos from the server lie in a folder per pit and point, named by the moment they were taken; none overwrites another', async () => {
  const point = { id: 'f1', name: 'Rembesan: HW / blok 6', pit: 'Utara' }, at = new Date(2026, 11, 28, 14, 3, 9).getTime(), pic = (n) => ({ path: `w/f1/${at}-0000000${n}.jpg`, point, data: new Uint8Array([255, 216, n]) });
  const zip = await JSZip.loadAsync(await buildBackup({ ...data, photos: [pic(1), pic(2), { ...pic(3), point: undefined }] })), names = Object.keys(zip.files).filter((n) => n.endsWith('.jpg'));
  assert.deepEqual(names, ['foto/Utara/Rembesan HW blok 6/2026-12-28 14.03.09.jpg', 'foto/Utara/Rembesan HW blok 6/2026-12-28 14.03.09 (2).jpg', 'foto/Tanpa nama/Tanpa nama/2026-12-28 14.03.09.jpg']);
  assert.deepEqual([...await zip.file(names[1]).async('uint8array')], [255, 216, 2]);
});
