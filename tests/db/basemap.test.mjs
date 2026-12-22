import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, uid } from './pg.mjs';

test('only the admin sets the basemap key; signed-in members read it, strangers do not', async () => {
  const db = await freshDb();
  await actAs(db, uid(1));
  await db.query("select create_workspace('GAM Geotek','GAM')");
  const m = (await one(db, "select create_member('Budi','anggota',null) as id")).id;
  await db.query("select issue_code($1, 'BUDI2026X')", [m]);
  await db.query("select set_basemap_key('  AAPTfake.key-1_x ')");
  await assert.rejects(db.query("select set_basemap_key('bad key<script>')"), /tidak valid/);
  await actAs(db, uid(5), { anonymous: true });
  assert.equal((await db.query('select basemap_key from workspace')).rows.length, 0, 'a stranger sees no workspace');
  await db.query("select redeem_code('BUDI2026X', 'HP')");
  assert.equal((await one(db, 'select basemap_key from workspace')).basemap_key, 'AAPTfake.key-1_x');
  await assert.rejects(db.query("select set_basemap_key('AAPTother12345')"), /Hanya admin/);
  await actAs(db, uid(1)); await db.query("select set_basemap_key('')");
  assert.equal((await one(db, 'select basemap_key from workspace')).basemap_key, null);
});
