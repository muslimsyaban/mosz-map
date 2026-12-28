import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, rows, uid } from './pg.mjs';

const F = 'aaaaaaaa-0000-4000-8000-000000000001', S = 'aaaaaaaa-0000-4000-8000-000000000002', C = 'aaaaaaaa-0000-4000-8000-000000000003', P = (n) => `bbbbbbbb-0000-4000-8000-00000000000${n}`;
const point = (id, pit, type = 'rembesan', kind = 'Point') => ({ id, type_code: type, pit, geom: { type: kind, coordinates: kind === 'Point' ? [577000, 129500] : [[577000, 129500], [577010, 129510]] }, attrs: { prioritas: true }, updated_at: new Date().toISOString() });
// uid(1) admin; uid(2) field, pit Utara; uid(3) field, all pits; uid(4) the boss with only a link; uid(5) someone of another mine
async function setup() {
  const db = await freshDb(); await actAs(db, uid(1)); const ws = (await one(db, "select create_workspace('GAM Geotek','GAM') as id")).id, enter = {};
  for (const [n, name, role, pits] of [[2, 'Budi', 'anggota', ['Utara']], [3, 'Joko', 'anggota', null], [4, 'Pimpinan', 'tamu', null]]) { const m = (await one(db, 'select create_member($1, $2, $3) as id', [name, role, pits])).id; enter[n] = (await one(db, 'select issue_code($1) as c', [m])).c; }
  for (const n of [2, 3, 4]) { await actAs(db, uid(n), { anonymous: true }); await db.query("select redeem_code($1, 'HP')", [enter[n]]); }
  await db.exec('reset role'); const other = (await one(db, "insert into workspace(name, prefix) values ('Tambang lain', 'LAI') returning id")).id; await db.query("insert into member(workspace_id, name, role, user_id) values ($1, 'Admin lain', 'admin', $2)", [other, uid(5)]);
  await actAs(db, uid(3), { anonymous: true }); await db.query('select * from upsert_features($1)', [JSON.stringify([point(F, 'Utara'), point(S, 'Selatan'), point(C, 'Utara', 'line_crack', 'LineString')])]);
  return { db, ws };
}
const name = (ws, f, n) => `${ws}/${f}/179844000000${n}-${P(n)}.jpg`;
const add = (db, path) => db.query("insert into storage.objects(bucket_id, name, metadata) values ('photos', $1, '{\"size\": 300000}')", [path]);
const seen = async (db, f = null) => (await rows(db, 'select * from server_photos($1)', [f])).map((r) => r.name);

test('the field sends photos of points it may write; everyone who sees the point sees them', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(2), { anonymous: true }); await add(db, name(ws, F, 1)); await add(db, name(ws, C, 2)); await assert.rejects(add(db, name(ws, S, 3)), /row-level security/, 'a point of a pit that is not his');
  await actAs(db, uid(3), { anonymous: true }); await add(db, name(ws, S, 4)); assert.deepEqual(await seen(db, F), [name(ws, F, 1)]); assert.equal((await seen(db)).length, 3);
  await actAs(db, uid(4), { anonymous: true }); assert.equal((await seen(db)).length, 3); assert.equal((await one(db, 'select * from server_photos($1)', [F])).size, 300000); await assert.rejects(add(db, name(ws, F, 5)), /row-level security/, 'a viewer sends nothing');
  await actAs(db, uid(2), { anonymous: true }); assert.deepEqual((await seen(db)).sort(), [name(ws, F, 1), name(ws, C, 2)].sort(), 'only his pit');
  await actAs(db, uid(5)); assert.deepEqual(await seen(db), [], 'another mine sees nothing'); await assert.rejects(add(db, name(ws, F, 6)), /row-level security/);
});
test('names are checked, a deleted point takes no photos and hides the ones it had', async () => {
  const { db, ws } = await setup(); await actAs(db, uid(2), { anonymous: true });
  for (const bad of [`${ws}/${F}/foto.jpg`, `${ws}/${F}/1798440000001-${P(1)}.png`, `${ws}/${F}/x/1798440000001-${P(1)}.jpg`, `${ws}/bukan-id/1798440000001-${P(1)}.jpg`, `${name(ws, F, 1)}/lagi`]) await assert.rejects(add(db, bad), undefined, bad);
  await add(db, name(ws, F, 1)); await actAs(db, uid(3), { anonymous: true }); await db.query('select * from upsert_features($1)', [JSON.stringify([{ ...point(F, 'Utara'), deleted: true }])]); await actAs(db, uid(2), { anonymous: true }); assert.deepEqual(await seen(db), []); await assert.rejects(add(db, name(ws, F, 2)), /row-level security/);
});
test('taken away by the phone that sent it, a supervisor or the admin; nobody else', async () => {
  const { db, ws } = await setup(), drop = async (path) => (await rows(db, "delete from storage.objects where bucket_id = 'photos' and name = $1 returning name", [path])).length;
  await actAs(db, uid(3), { anonymous: true }); await add(db, name(ws, F, 1)); await add(db, name(ws, F, 2)); await add(db, name(ws, F, 3));
  await actAs(db, uid(2), { anonymous: true }); assert.equal(await drop(name(ws, F, 1)), 0); await actAs(db, uid(4), { anonymous: true }); assert.equal(await drop(name(ws, F, 1)), 0); await actAs(db, uid(5)); assert.equal(await drop(name(ws, F, 1)), 0);
  await actAs(db, uid(3), { anonymous: true }); assert.equal(await drop(name(ws, F, 1)), 1); await actAs(db, uid(1)); assert.equal(await drop(name(ws, F, 2)), 1);
  await db.exec('reset role'); await db.query("update member set role = 'supervisor' where name = 'Budi'"); await actAs(db, uid(2), { anonymous: true }); assert.equal(await drop(name(ws, F, 3)), 1);
});
test('the rules of the other bucket stay: photos rights open no EOM or design', async () => {
  const { db, ws } = await setup(); await actAs(db, uid(3), { anonymous: true }); await assert.rejects(db.query("insert into storage.objects(bucket_id, name) values ('surfaces', $1)", [name(ws, F, 1)]), /row-level security/);
  await db.exec('reset role'); const b = await one(db, "select * from storage.buckets where id = 'photos'"); assert.deepEqual([b.public, Number(b.file_size_limit), b.allowed_mime_types], [false, 2097152, ['image/jpeg']]);
});
