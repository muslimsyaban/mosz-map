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

const NEW = { id: 'NGP_26_01', kind: 'gwl', pit: 'Utara', e: 577010.5, n: 129310.2, z: null, location: 'Crest RL 120' };
const add = (db, p) => db.query('select add_instrument($1)', [JSON.stringify(p)]);
const fix = (db, p) => db.query('select fix_instrument($1)', [JSON.stringify(p)]);
async function withB() { // a second member who may fill in GWL
  const x = await setup();
  await x.ids.admin();
  x.ids.B = (await one(x.db, "select create_member('B','anggota',null) as id")).id; x.ids.Bcode = (await one(x.db, 'select issue_code($1) as c', [x.ids.B])).c;
  x.ids.V = (await one(x.db, "select create_member('V','supervisor',null) as id")).id; x.ids.Vcode = (await one(x.db, 'select issue_code($1) as c', [x.ids.V])).c;
  for (const m of ['A', 'B']) await x.db.query("select set_permission($1, 'gwl', true, true)", [x.ids[m]]);
  return x;
}

test('a field member with the tick adds an instrument of that kind, and only of that kind', async () => {
  const { db, ids } = await withB();
  await ids.as('A');
  await add(db, NEW); await add(db, NEW); // the answer got lost and the phone sent it again
  const [i] = await rows(db, "select * from instrument where id = 'NGP_26_01'");
  assert.equal(i.created_by, ids.A); assert.equal(i.e, 577010.5); assert.equal(i.location, 'Crest RL 120'); assert.equal(i.active, true);
  assert.equal((await one(db, 'select save_readings($1) as n', [reading('NGP_26_01', '2026-12-24', { depth: 3.1 })])).n, 1);
  await assert.rejects(add(db, { ...NEW, id: 'NGD_26_01', kind: 'drainhole' }), /tidak boleh/);
  await assert.rejects(add(db, { ...NEW, id: ' ' }), /ID/);
  await assert.rejects(add(db, { ...NEW, id: '<b>x</b>' }), /ID/);
});

test('an ID in use is refused, whatever its case, and nothing of the first one changes', async () => {
  const { db, ids } = await withB();
  await ids.as('A'); await add(db, NEW);
  await assert.rejects(add(db, { ...NEW, e: 570000 }), /sudah dipakai/, 'not even by the same person: that is another hole');
  await ids.as('B');
  await assert.rejects(add(db, NEW), /sudah dipakai/);
  await assert.rejects(add(db, { ...NEW, id: 'ngp_25_07' }), /sudah dipakai/);
  assert.deepEqual((await rows(db, "select e, created_by from instrument where id = 'NGP_26_01'")).map((r) => [r.e, r.created_by]), [[577010.5, ids.A]]);
});

test('pit access and read-only roles hold for adding too', async () => {
  const { db, ids } = await withB();
  await ids.admin(); for (const m of [ids.S, ids.T]) await db.query("select set_permission($1, 'gwl', true, true)", [m]);
  await ids.as('S'); await assert.rejects(add(db, NEW), /tidak boleh/); await add(db, { ...NEW, pit: 'Selatan' });
  await ids.as('T'); await assert.rejects(add(db, { ...NEW, id: 'NGP_26_09' }), /tidak boleh/);
});

test('correcting: the maker and a supervisor change it, others only fill what is still empty', async () => {
  const { db, ids } = await withB();
  const get = async () => { const r = await one(db, "select e, n, z, location from instrument where id = 'NGP_26_01'"); return [r.e, r.n, r.z, r.location]; };
  await ids.as('A'); await add(db, NEW); await fix(db, { id: 'NGP_26_01', e: 577011, n: 129311, z: null, location: 'Crest RL 121' });
  assert.deepEqual(await get(), [577011, 129311, null, 'Crest RL 121']);
  await ids.as('B'); await fix(db, { id: 'NGP_26_01', e: 1, n: 2, z: 120.44, location: 'lain' });
  assert.deepEqual(await get(), [577011, 129311, 120.44, 'Crest RL 121'], 'B measured the missing elevation; the rest stays');
  await ids.as('V'); await fix(db, { id: 'NGP_26_01', e: 577012, n: 129312, z: 120.5, location: 'Crest RL 121' });
  assert.deepEqual(await get(), [577012, 129312, 120.5, 'Crest RL 121']);
  await ids.as('S'); await assert.rejects(fix(db, { id: 'NGP_26_01', z: 1 }), /tidak boleh/);
});

test('in use or not: the maker, a supervisor and the admin decide, the readings stay', async () => {
  const { db, ids } = await withB(), turn = (on) => db.query("select set_instrument_active('NGP_26_01', $1)", [on]), now = async () => (await one(db, "select active from instrument where id = 'NGP_26_01'")).active;
  await ids.as('A'); await add(db, NEW); await db.query('select save_readings($1)', [reading('NGP_26_01', '2026-12-24', { depth: 3.1 })]);
  await turn(false); assert.equal(await now(), false); await fix(db, { id: 'NGP_26_01', e: 577011, n: 129311, z: 1, location: 'x' }); assert.equal(await now(), false, 'correcting its place does not bring it back');
  await ids.as('B'); await assert.rejects(turn(true), /Hanya pembuatnya/);
  await ids.as('S'); await assert.rejects(turn(true), /Hanya pembuatnya/);
  await ids.as('V'); await turn(true); assert.equal(await now(), true);
  await ids.admin(); await turn(false); assert.equal(await now(), false);
  assert.equal((await rows(db, "select * from reading where instrument_id = 'NGP_26_01'")).length, 1);
});

test('the maker removes a mistaken instrument until someone else has read it', async () => {
  const { db, ids } = await withB();
  await ids.as('A'); await add(db, NEW); await db.query('select save_readings($1)', [reading('NGP_26_01', '2026-12-24', { depth: 3 })]);
  await ids.as('B'); await assert.rejects(db.query("select delete_instrument('NGP_26_01')"), /tidak boleh|admin/);
  await ids.as('A'); await db.query("select delete_instrument('NGP_26_01')");
  assert.equal((await rows(db, "select 1 from instrument where id = 'NGP_26_01'")).length, 0);
  await add(db, NEW); await ids.as('B'); await db.query('select save_readings($1)', [reading('NGP_26_01', '2026-12-25', { depth: 3 })]);
  await ids.as('A'); await assert.rejects(db.query("select delete_instrument('NGP_26_01')"), /orang lain/);
});
