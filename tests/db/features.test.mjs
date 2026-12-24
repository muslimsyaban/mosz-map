import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, actAs, one, rows, uid } from './pg.mjs';

async function setup() {
  const db = await freshDb();
  await actAs(db, uid(1));
  await db.query("select create_workspace('GAM Geotek','GAM')");
  const ids = {};
  for (const [n, role, pits] of [['A', 'anggota', null], ['B', 'anggota', null], ['U', 'anggota', ['Utara']], ['S', 'supervisor', null]]) {
    ids[n] = (await one(db, 'select create_member($1,$2,$3) as id', [n, role, pits])).id;
    ids[n + 'code'] = (await one(db, 'select issue_code($1) as c', [ids[n]])).c;
  }
  let u = 10; const users = {};
  ids.as = async (n) => {
    if (n === 'admin') return actAs(db, uid(1));
    if (!users[n]) { users[n] = uid(u++); await actAs(db, users[n], { anonymous: true }); await db.query('select redeem_code($1,$2)', [ids[n + 'code'], n]); }
    else await actAs(db, users[n], { anonymous: true });
  };
  return { db, ids };
}
const pt = (over = {}) => ({ id: randomUUID(), type_code: 'failure', pit: 'Utara', geom: { type: 'Point', coordinates: [576861.4, 129615.0] },
  attrs: { jenis: 'Bidang' }, note: '', updated_at: '2026-12-18T10:00:00Z', ...over });
const up = async (db, list) => (await one(db, 'select upsert_features($1::jsonb) as r', [JSON.stringify(list)])).r;

test('insert gives auto name per type and pit', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const r = await up(db, [pt(), pt(), pt({ pit: 'Selatan' })]);
  assert.deepEqual(r.map((x) => x.status), ['applied', 'applied', 'applied']);
  assert.deepEqual(r.map((x) => x.row.name), ['F-01', 'F-02', 'F-01']);
});

test('typed name is kept', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const r = await up(db, [pt({ name: 'F-Longsor A', name_locked: true })]);
  assert.equal(r[0].row.name, 'F-Longsor A');
});

test('concurrent offline creates get distinct names', async () => {
  const { db, ids } = await setup();
  await ids.as('A'); const a = await up(db, [pt()]);
  await ids.as('B'); const b = await up(db, [pt(), pt()]);
  const names = [a[0].row.name, ...b.map((x) => x.row.name)];
  assert.equal(new Set(names).size, 3);
});

test('stale edit is rejected and returns the stored row', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const p = pt({ updated_at: '2026-12-18T10:00:00Z' });
  await up(db, [p]);
  const r = await up(db, [{ ...p, note: 'lama', updated_at: '2026-12-18T09:00:00Z' }]);
  assert.equal(r[0].status, 'stale');
  assert.equal(new Date(r[0].row.updated_at).toISOString(), '2026-12-18T10:00:00.000Z');
});

test('newer edit applies', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const p = pt(); await up(db, [p]);
  const r = await up(db, [{ ...p, note: 'baru', updated_at: '2026-12-18T11:00:00Z' }]);
  assert.equal(r[0].status, 'applied');
  assert.equal(r[0].row.note, 'baru');
  assert.equal(r[0].row.name, 'F-01');
});

test('anggota cannot edit someone else\'s point, supervisor can', async () => {
  const { db, ids } = await setup();
  await ids.as('A'); const p = pt(); await up(db, [p]);
  await ids.as('B');
  assert.equal((await up(db, [{ ...p, note: 'x', updated_at: '2026-12-18T12:00:00Z' }]))[0].status, 'denied');
  await ids.as('S');
  assert.equal((await up(db, [{ ...p, note: 'y', updated_at: '2026-12-18T12:00:00Z' }]))[0].status, 'applied');
});

test('pit limit is enforced by RLS', async () => {
  const { db, ids } = await setup();
  await ids.as('A'); await up(db, [pt(), pt({ pit: 'Selatan' })]);
  await ids.as('U');
  const list = await rows(db, 'select pit from feature');
  assert.equal(list.length, 1);
  assert.equal(list[0].pit, 'Utara');
  assert.equal((await up(db, [pt({ pit: 'Selatan' })]))[0].status, 'denied');
});

test('soft delete hides, logs, and admin restores', async () => {
  const { db, ids } = await setup();
  await ids.as('A'); const p = pt(); await up(db, [p]);
  await up(db, [{ ...p, deleted: true, updated_at: '2026-12-18T11:00:00Z' }]);
  assert.equal((await rows(db, 'select id from feature')).length, 0);
  await ids.as('admin');
  assert.equal((await rows(db, 'select id from feature')).length, 1);
  const h = await rows(db, "select action, before from history where action = 'delete'");
  assert.equal(h.length, 1);
  assert.equal(h[0].before.deleted, false);
  await db.query('select restore_feature($1)', [p.id]);
  await ids.as('A');
  assert.equal((await rows(db, 'select id from feature')).length, 1);
});

test('khusus type without permission is denied', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  assert.equal((await up(db, [pt({ type_code: 'rockmass' })]))[0].status, 'denied');
});

test('lines go through the same path', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const r = await up(db, [pt({ type_code: 'line_crack', geom: { type: 'LineString', coordinates: [[0, 0], [30, 40]] } })]);
  assert.equal(r[0].row.name, 'LC-01');
});

test('revoked device cannot upload', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  await ids.as('admin'); await db.query('select revoke_code($1)', [ids.Acode]);
  await ids.as('A');
  await assert.rejects(up(db, [pt()]), /NOT_MEMBER/);
});

test('upload marks the device as seen', async () => {
  const { db, ids } = await setup();
  await ids.as('A'); await up(db, [pt()]);
  await ids.as('admin');
  assert.ok((await one(db, 'select max(last_seen) as t from device')).t);
});

test('one malformed row does not block the rest of the batch', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const r = await up(db, [pt({ geom: null }), pt()]);
  assert.deepEqual(r.map((x) => x.status), ['denied', 'applied']);
});

test('synced_at is server time on every write, whatever the device clock says', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const p = pt({ updated_at: '2020-01-01T00:00:00Z' }); // phone clock years behind
  await up(db, [p]);
  await db.exec('reset role'); // read as the database owner: members do not see deleted rows
  const t1 = (await one(db, 'select synced_at from feature where id = $1', [p.id])).synced_at;
  assert.ok(new Date(t1).getFullYear() >= 2026, String(t1));
  await db.query("update feature set synced_at = '2021-01-01' where id = $1", [p.id]);
  await ids.as('A');
  await up(db, [{ ...p, note: 'ubah', deleted: true, updated_at: '2020-01-02T00:00:00Z' }]);
  await db.exec('reset role');
  const t2 = (await one(db, 'select synced_at from feature where id = $1', [p.id])).synced_at;
  assert.ok(new Date(t2).getFullYear() >= 2026, String(t2));
  await db.query("update feature set synced_at = '2021-01-01' where id = $1", [p.id]);
  await ids.as('admin');
  await db.query('select restore_feature($1)', [p.id]);
  await db.exec('reset role');
  const t3 = (await one(db, 'select synced_at from feature where id = $1', [p.id])).synced_at;
  assert.ok(new Date(t3).getFullYear() >= 2026, String(t3));
});

test('deleted_since lists ids deleted after a time, own workspace only', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const keep = pt(), gone = pt(), old = pt();
  await up(db, [keep, gone, old]);
  await up(db, [{ ...old, deleted: true, updated_at: '2026-12-18T11:00:00Z' }]);
  await db.exec('reset role');
  await db.query("update feature set synced_at = '2021-01-01' where id = $1", [old.id]);
  await ids.as('B');
  const since = (await one(db, "select now() - interval '1 minute' as t")).t;
  await ids.as('A');
  await up(db, [{ ...gone, deleted: true, updated_at: '2026-12-18T11:00:00Z' }]);
  await ids.as('B');
  const got = (await rows(db, 'select deleted_since($1) as id', [since])).map((r) => r.id);
  assert.deepEqual(got, [gone.id]);
  await actAs(db, uid(99)); // not a member
  await assert.rejects(db.query('select deleted_since($1)', [since]));
});

test('a wrong type or pit is corrected afterwards: the automatic name follows, a typed name stays', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const p = pt(), q = pt({ name: 'Retakan A', name_locked: true });
  await up(db, [p, q]);
  const [a, b] = await up(db, [{ ...p, type_code: 'tension_crack', updated_at: '2026-12-18T11:00:00Z' }, { ...q, type_code: 'tension_crack', pit: 'Selatan', updated_at: '2026-12-18T11:00:00Z' }]);
  assert.deepEqual([a.row.type_code, a.row.name], ['tension_crack', 'T-01']);
  assert.deepEqual([b.row.type_code, b.row.pit, b.row.name], ['tension_crack', 'Selatan', 'Retakan A']);
  const [c] = await up(db, [{ ...p, type_code: 'tension_crack', pit: 'Selatan', name: 'T-01', updated_at: '2026-12-18T12:00:00Z' }]);
  assert.deepEqual([c.row.pit, c.row.name], ['Selatan', 'T-01'], 'numbered again in the other pit');
  const [d] = await up(db, [{ ...p, type_code: 'tension_crack', pit: 'Selatan', note: 'basah', updated_at: '2026-12-18T13:00:00Z' }]);
  assert.equal(d.row.name, 'T-01', 'other edits do not renumber');
});

test('correcting cannot reach a type or pit the member may not fill in, nor turn a point into a line', async () => {
  const { db, ids } = await setup();
  await ids.as('U');
  const p = pt(); await up(db, [p]);
  assert.equal((await up(db, [{ ...p, pit: 'Selatan', updated_at: '2026-12-18T11:00:00Z' }]))[0].status, 'denied');
  for (const t of ['rockmass', 'line_crack']) {
    const [r] = await up(db, [{ ...p, type_code: t, note: t, updated_at: '2026-12-18T12:00:00Z' }]);
    assert.deepEqual([r.status, r.row.type_code, r.row.note], ['applied', 'failure', t]);
  }
});
