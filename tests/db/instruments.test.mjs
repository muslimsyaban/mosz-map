import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, rows, uid } from './pg.mjs';

// admin uid(1); members A (anggota, all pits), S (anggota, Selatan only), T (tamu)
async function setup() {
  const db = await freshDb();
  await actAs(db, uid(1));
  await db.query("select create_workspace('GAM Geotek','GAM')");
  const ids = {};
  for (const [n, role, pits] of [['A', 'anggota', null], ['S', 'anggota', ['Selatan']], ['T', 'tamu', null]]) {
    ids[n] = (await one(db, 'select create_member($1,$2,$3) as id', [n, role, pits])).id;
    ids[n + 'code'] = (await one(db, 'select issue_code($1) as c', [ids[n]])).c;
  }
  await db.query(`select save_instrument('{"id":"NGP_25_07","kind":"gwl","pit":"Utara","e":576861.36,"n":129615.03,"z":134.69}')`);
  await db.query(`select save_instrument('{"id":"CM_P6_01","kind":"crack","pit":"Utara","location":"Pit Utara","limits":{"rate":[1,2,5],"total":[10,20,30]}}')`);
  let u = 10;
  ids.as = async (n) => { await actAs(db, uid(u++), { anonymous: true }); await db.query('select redeem_code($1,$2)', [ids[n + 'code'], n]); };
  ids.admin = () => actAs(db, uid(1));
  return { db, ids };
}
const reading = (id, date, vals, at = '2026-12-21T02:00:00Z') => JSON.stringify([{ instrument_id: id, date, vals, updated_at: at }]);

test('instruments are a special type: hidden until the admin allows them', async () => {
  const { db, ids } = await setup();
  await ids.as('A');
  assert.equal((await rows(db, 'select * from instrument')).length, 0);
  await assert.rejects(db.query('select save_readings($1)', [reading('NGP_25_07', '2026-12-21', { depth: 8.2 })]), /tidak boleh/);
  await ids.admin(); await db.query("select set_permission($1, 'gwl', true, true)", [ids.A]);
  await ids.as('A');
  assert.deepEqual((await rows(db, 'select id from instrument')).map((r) => r.id), ['NGP_25_07']);
  assert.equal((await one(db, 'select save_readings($1) as n', [reading('NGP_25_07', '2026-12-21', { depth: 8.2 })])).n, 1);
  assert.equal((await one(db, 'select vals from reading')).vals.depth, 8.2);
});

test('the same day typed again replaces the reading; an older copy does not overwrite a newer one', async () => {
  const { db, ids } = await setup();
  await ids.admin(); await db.query("select set_permission($1, 'crack', true, true)", [ids.A]);
  await ids.as('A');
  await db.query('select save_readings($1)', [reading('CM_P6_01', '2026-12-21', { h: 6.3, v: 6 }, '2026-12-21T02:00:00Z')]);
  await db.query('select save_readings($1)', [reading('CM_P6_01', '2026-12-21', { h: 6.5, v: 6 }, '2026-12-21T03:00:00Z')]);
  await db.query('select save_readings($1)', [reading('CM_P6_01', '2026-12-21', { h: 1, v: 1 }, '2026-12-21T01:00:00Z')]); // sent late from offline
  const r = await rows(db, 'select vals from reading');
  assert.equal(r.length, 1); assert.equal(r[0].vals.h, 6.5);
});

test('pit access and read-only roles hold for instruments too', async () => {
  const { db, ids } = await setup();
  await ids.admin();
  for (const m of [ids.S, ids.T]) await db.query("select set_permission($1, 'gwl', true, true)", [m]);
  await ids.as('S');
  assert.equal((await rows(db, 'select * from instrument')).length, 0, 'Selatan-only member does not see Pit Utara');
  await assert.rejects(db.query('select save_readings($1)', [reading('NGP_25_07', '2026-12-21', { depth: 1 })]), /tidak boleh/);
  await ids.as('T');
  assert.equal((await rows(db, 'select * from instrument')).length, 1, 'guest sees it');
  await assert.rejects(db.query('select save_readings($1)', [reading('NGP_25_07', '2026-12-21', { depth: 1 })]), /tidak boleh/);
});

test('only the admin adds or changes instruments; rainfall is per pit per day', async () => {
  const { db, ids } = await setup();
  await ids.admin(); await db.query("select set_permission($1, 'gwl', true, true)", [ids.A]);
  await ids.as('A');
  await assert.rejects(db.query(`select save_instrument('{"id":"X","kind":"gwl"}')`), /Hanya admin/);
  await db.query(`select save_rainfall('[{"pit":"Utara","date":"2026-12-21","mm":12.5,"hours":2,"updated_at":"2026-12-21T02:00:00Z"}]')`);
  await db.query(`select save_rainfall('[{"pit":"Utara","date":"2026-12-21","mm":14,"hours":2.5,"updated_at":"2026-12-21T03:00:00Z"}]')`);
  assert.deepEqual((await rows(db, 'select mm, hours from rainfall')).map((r) => [r.mm, r.hours]), [[14, 2.5]]);
});

test('admin removes an instrument with its readings', async () => {
  const { db, ids } = await setup();
  await ids.admin();
  await db.query('select save_readings($1)', [reading('NGP_25_07', '2026-12-20', { depth: 8 })]);
  await db.query("select delete_instrument('NGP_25_07')");
  assert.equal((await rows(db, 'select * from reading')).length, 0);
});
