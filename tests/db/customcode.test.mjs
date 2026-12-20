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

test('a chosen code must be at least 8 letters or digits and not already used', async () => {
  const { db, m } = await setup();
  await assert.rejects(db.query("select issue_code($1, 'test')", [m]), /minimal 8/);
  await db.query("select issue_code($1, 'TAMU2026X')", [m]);
  await assert.rejects(db.query("select issue_code($1, 'tamu 2026 x')", [m]), /sudah dipakai/);
});

test('without a chosen code it stays a random GAM-XXXX-XXXX code', async () => {
  const { db, m } = await setup();
  assert.match((await one(db, 'select issue_code($1) as c', [m])).c, /^GAM-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});
