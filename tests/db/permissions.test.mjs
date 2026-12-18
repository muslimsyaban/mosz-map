import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, rows, uid } from './pg.mjs';

async function setup() {
  const db = await freshDb();
  await actAs(db, uid(1));
  await db.query("select create_workspace('GAM Geotek','GAM')");
  const ids = {};
  for (const [n, role] of [['A', 'anggota'], ['S', 'supervisor'], ['T', 'tamu'], ['K', 'kantor']]) {
    ids[n] = (await one(db, 'select create_member($1,$2,null) as id', [n, role])).id;
    const code = (await one(db, 'select issue_code($1) as c', [ids[n]])).c;
    ids[n + 'code'] = code;
  }
  let u = 10;
  ids.as = async (n) => { const id = uid(u++); await actAs(db, id, { anonymous: true }); await db.query('select redeem_code($1,$2)', [ids[n + 'code'], n]); };
  return { db, ids };
}
const can = async (db, fn, t) => (await one(db, `select ${fn}($1) as v`, [t])).v;

test('anggota writes dasar types but cannot see khusus', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  assert.equal(await can(db, 'can_write', 'failure'), true);
  assert.equal(await can(db, 'can_view', 'rockmass'), false);
});

test('admin override opens a khusus type for one anggota', async () => {
  const { db, ids } = await setup();
  await actAs(db, uid(1));
  await db.query("select set_permission($1,'rockmass',true,true)", [ids.A]);
  await ids.as('A');
  assert.equal(await can(db, 'can_view', 'rockmass'), true);
  assert.equal(await can(db, 'can_write', 'rockmass'), true);
});

test('tamu views but never writes', async () => {
  const { db, ids } = await setup();
  await ids.as('T');
  assert.equal(await can(db, 'can_view', 'pengamatan'), true);
  assert.equal(await can(db, 'can_write', 'pengamatan'), false);
});

test('kantor views dasar types', async () => {
  const { db, ids } = await setup();
  await ids.as('K');
  assert.equal(await can(db, 'can_view', 'pengamatan'), true);
});

test('supervisor cannot change permissions', async () => {
  const { db, ids } = await setup();
  await ids.as('S');
  await assert.rejects(db.query("select set_permission($1,'rockmass',true,true)", [ids.A]));
});

test('my_types lists 11 types for anggota with write flags', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  const list = await rows(db, 'select code, can_write from my_types()');
  assert.equal(list.length, 11);
  assert.ok(list.every((r) => r.can_write === true));
  assert.ok(!list.some((r) => r.code === 'rockmass' || r.code === 'material'));
});

test('admin sees overrides of own workspace', async () => {
  const { db, ids } = await setup();
  await actAs(db, uid(1));
  await db.query("select set_permission($1,'rockmass',true,true)", [ids.A]);
  assert.equal((await rows(db, 'select * from member_permission')).length, 1);
});
