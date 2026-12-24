import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './pg.mjs';

test('service role can read every table for the weekly backup', async () => {
  const db = await freshDb();
  await db.exec('set role service_role');
  for (const t of ['workspace', 'member', 'access_code', 'device', 'feature_type', 'member_permission', 'feature', 'history', 'instrument', 'reading', 'rainfall']) {
    await db.query(`select count(*) from ${t}`);
  }
  assert.ok(true);
});
