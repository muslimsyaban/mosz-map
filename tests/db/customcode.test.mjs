import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, uid } from './pg.mjs';

async function setup() {
  const db = await freshDb();
  await actAs(db, uid(1));
  await db.query("select create_workspace('GAM Geotek','GAM')");
  const m = (await one(db, "select create_member('Tamu Survey','tamu',null) as id")).id;
  return { db, m };
}

test('admin picks an easy code for a guest; it works however it is typed', async () => {
  const { db, m } = await setup();
  assert.equal((await one(db, "select issue_code($1, 'tamu-sangku-26') as c", [m])).c, 'TAMUSANGKU26');
  await actAs(db, uid(5), { anonymous: true });
  const me = (await one(db, "select redeem_code('Tamu Sangku 26', 'HP tamu') as r")).r;
  assert.equal(me.role, 'tamu');
});

test('a chosen username must be at least 3 letters or digits and not in use; a switched-off one can be given again', async () => {
  const { db, m } = await setup();
  await assert.rejects(db.query("select issue_code($1, 'a b')", [m]), /minimal 3/);
  assert.equal((await one(db, "select issue_code($1, 'test') as c", [m])).c, 'TEST');
  await db.query("select issue_code($1, 'TAMU2026X')", [m]);
  await assert.rejects(db.query("select issue_code($1, 'tamu 2026 x')", [m]), /sudah dipakai/);
  await actAs(db, uid(6), { anonymous: true }); await db.query("select redeem_code('test', 'HP lama')");
  await actAs(db, uid(1)); await db.query("select revoke_code('test')"); await db.query("select issue_code($1, 'test')", [m]);
  await actAs(db, uid(6), { anonymous: true }); assert.equal((await one(db, 'select me() as r')).r, null); // the old device does not come back in with it
});

test('without a chosen code it stays a random GAM-XXXX-XXXX code', async () => {
  const { db, m } = await setup();
  assert.match((await one(db, 'select issue_code($1) as c', [m])).c, /^GAM-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});

test('optional password: asked for, checked, locked after 5 wrong tries, removable; the hash is out of reach', async () => {
  const { db, m } = await setup();
  await db.query("select issue_code($1, 'syaban')", [m]);
  await assert.rejects(db.query("select set_code_password('syaban', 'abc')"), /minimal 4/);
  await db.query("select set_code_password('Syaban', 'rahasia 1')");
  assert.equal((await one(db, 'select has_password from access_code')).has_password, true);
  await assert.rejects(db.query('select * from code_password'), /permission denied/);
  const tryPw = async (pw) => (await one(db, 'select redeem_code($1, $2, $3) as r', ['syaban', 'HP', pw])).r;
  await actAs(db, uid(5), { anonymous: true });
  await assert.rejects(db.query("select redeem_code('syaban', 'HP')"), /memakai password/); // an older app, two arguments
  await assert.rejects(db.query("select set_code_password('syaban', '')"), /Hanya admin/);
  assert.match((await tryPw('salah')).error, /Password salah/); assert.equal((await one(db, 'select me() as r')).r, null);
  assert.equal((await tryPw('rahasia 1')).role, 'tamu');
  for (let i = 0; i < 5; i++) assert.match((await tryPw('salah')).error, /Password salah/);
  assert.match((await tryPw('rahasia 1')).error, /Terlalu banyak/);
  await actAs(db, uid(1)); await db.query("select set_code_password('syaban', '')");
  await actAs(db, uid(7), { anonymous: true }); assert.equal((await one(db, "select redeem_code('syaban', 'HP') as r")).r.role, 'tamu');
});

test('delete a username: device out, name free, member stays; delete a member: gone, or kept inactive when they made points', async () => {
  const { db, m } = await setup();
  await db.query("select issue_code($1, 'syaban')", [m]); await db.query("select set_code_password('syaban', 'rahasia')");
  await actAs(db, uid(5), { anonymous: true }); await db.query("select redeem_code('syaban', 'HP', 'rahasia')");
  await assert.rejects(db.query("select delete_code('syaban')"), /Hanya admin/); await assert.rejects(db.query('select delete_member($1)', [m]), /Hanya admin/);
  await actAs(db, uid(1)); await db.query("select delete_code('Syaban')");
  await actAs(db, uid(5), { anonymous: true }); assert.equal((await one(db, 'select me() as r')).r, null);
  await actAs(db, uid(1)); assert.equal((await one(db, "select issue_code($1, 'syaban') as c", [m])).c, 'SYABAN');
  const w = (await one(db, "select create_member('Pembuat titik','anggota',null) as id")).id; await db.query("select issue_code($1, 'budi')", [w]);
  await db.exec('reset role');
  await db.query("insert into feature(id, workspace_id, type_code, name, geom, created_by, updated_at) select gen_random_uuid(), workspace_id, 'pengamatan', 'P-01', '{\"type\":\"Point\",\"coordinates\":[1,2]}', id, now() from member where id = $1", [w]);
  await actAs(db, uid(1)); await db.query('select delete_member($1)', [m]); await db.query('select delete_member($1)', [w]);
  const left = (await db.query("select name, active from member where role <> 'admin'")).rows; assert.deepEqual(left, [{ name: 'Pembuat titik', active: false }]);
  assert.equal((await db.query('select * from access_code')).rows.length, 0); assert.equal((await db.query('select * from feature')).rows.length, 1);
  const own = (await one(db, "select id from member where role = 'admin'")).id; await assert.rejects(db.query('select delete_member($1)', [own]), /tidak ditemukan/);
});
