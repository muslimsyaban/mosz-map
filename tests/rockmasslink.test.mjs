import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { stationForPoint, syncedCopy, changed } from '../web/js/rockmasslink.js';

const RM = new URL('../web/rockmass/js/model.js', import.meta.url);
const have = existsSync(RM);
const model = have ? await import(RM) : null;
const point = (extra = {}) => ({ id: 'f-1', name: 'ST-03', pit: 'Utara', geom: { type: 'Point', coordinates: [577000, 129300] }, attrs: {}, ...extra });

test('a new rock mass point gets a station named like the point, at its place', { skip: !have }, () => {
  const s = model.newSession();
  const st = stationForPoint(s, point(), model.addStation);
  assert.equal(st.id, 'ST-03'); assert.equal(st.pointId, 'f-1'); assert.equal(st.pit, 'Utara');
  assert.ok(Math.abs(st.lon - 117.6922) < 1e-3 && Math.abs(st.lat - 1.1694) < 1e-3, `${st.lat},${st.lon}`);
  assert.equal(s.stations.length, 1);
  assert.equal(stationForPoint(s, point(), model.addStation), st, 'opening again finds the same station');
});

test('a station from the server comes back without photos; one on this phone wins', { skip: !have }, () => {
  const saved = { id: 'ST-03', pit: 'Utara', joints: [{ id: 'j1', no: 'K1', dipDir: 120, dip: 60 }], photos: [], rqd: 70 };
  const s = model.newSession();
  const st = stationForPoint(s, point({ attrs: { rockmass: saved } }), model.addStation);
  assert.deepEqual(st.joints, saved.joints); assert.equal(st.rqd, 70); assert.equal(st.pointId, 'f-1');
  st.rqd = 80;
  assert.equal(stationForPoint(s, point({ attrs: { rockmass: saved } }), model.addStation).rqd, 80);
});

test('a second point named like a station already here keeps its own station id', { skip: !have }, () => {
  const s = model.newSession();
  model.addStation(s, {}); s.stations[0].id = 'ST-03';
  const st = stationForPoint(s, point(), model.addStation);
  assert.notEqual(st.id, 'ST-03'); assert.equal(s.stations.length, 2);
});

test('photos stay on the phone; only real edits count as a change', () => {
  const st = { id: 'ST-03', pointId: 'f-1', rqd: 70, joints: [], photos: [{ id: 'F1', blobKey: 'k', lines: [] }] };
  assert.equal(syncedCopy(st).photos, undefined);
  const f = point({ attrs: { rockmass: syncedCopy(st) } });
  assert.equal(changed(st, f), false);
  st.photos.push({ id: 'F2' });
  assert.equal(changed(st, f), false, 'a new photo is not uploaded');
  st.rqd = 75;
  assert.equal(changed(st, f), true);
});
