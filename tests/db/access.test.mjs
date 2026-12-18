import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, rows, uid } from './pg.mjs';

const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RE = new RegExp(`^GAM-[${ALPH}]{4}-[${ALPH}]{4}$`);

async function setup() {
  const db = await freshDb();
  await actAs(db, uid(1));
  const ws = (await one(db, "select create_workspace('GAM Geotek','GAM') as id")).id;
  const m = (await one(db, "select create_member('Anggota A','anggota',array['Utara']) as id")).id;
  const code = (await one(db, 'select issue_code($1) as c', [m])).c;
  return { db, ws, m, code };
}

test('admin creates workspace and becomes admin member', async () => {
  const { db } = await setup();
  await actAs(db, uid(1));
  assert.equal((await one(db, 'select (current_member()).role as r')).r, 'admin');
});

test('anonymous user cannot create a workspace', async () => {
  const db = await freshDb();
  await actAs(db, uid(9), { anonymous: true });
  await assert.rejects(db.query("select create_workspace('X','XYZ')"));
});

test('a stranger with an email account cannot open a second workspace', async () => {
  const { db } = await setup();
  await actAs(db, uid(7));
  await assert.rejects(db.query("select create_workspace('Lain','LNA')"), /sudah dibuat/);
});

test('issued code has the pinned format', async () => {
  const { code } = await setup();
  assert.match(code, CODE_RE);
});

test('redeem accepts sloppy input', async () => {
  const { db, m, code } = await setup();
  const sloppy = code.toLowerCase().replace(/-/g, ' ');
  await actAs(db, uid(2), { anonymous: true });
  const r = (await one(db, 'select redeem_code($1, $2) as r', [sloppy, 'HP A'])).r;
  assert.equal(r.member_id, m);
  assert.equal(r.role, 'anggota');
  await actAs(db, uid(3), { anonymous: true });
  const r2 = (await one(db, 'select redeem_code($1, $2) as r', [code.replace(/-/g, ''), 'Tablet A'])).r;
  assert.equal(r2.member_id, m);
  assert.equal((await one(db, 'select (current_member()).id as id')).id, m);
});

test('wrong code is refused', async () => {
  const { db } = await setup();
  await actAs(db, uid(2), { anonymous: true });
  await assert.rejects(db.query("select redeem_code('GAM-AAAA-AAAA','HP')"));
});

test('revoked code loses access', async () => {
  const { db, code } = await setup();
  await actAs(db, uid(2), { anonymous: true });
  await db.query('select redeem_code($1,$2)', [code, 'HP A']);
  await actAs(db, uid(1));
  await db.query('select revoke_code($1)', [code]);
  await actAs(db, uid(2), { anonymous: true });
  assert.equal((await one(db, 'select (current_member()).id as id')).id, null);
});

test('non-admin cannot issue codes', async () => {
  const { db, m, code } = await setup();
  await actAs(db, uid(2), { anonymous: true });
  await db.query('select redeem_code($1,$2)', [code, 'HP A']);
  await assert.rejects(db.query('select issue_code($1)', [m]));
});

test('members of another workspace are invisible', async () => {
  const { db, ws } = await setup();
  await db.exec('reset role'); // a second workspace can't be made through the app, so seed it directly
  await db.query("with w as (insert into workspace(name,prefix) values ('Lain','LNA') returning id) insert into member(workspace_id,user_id,name,role) select id,$1,'Admin','admin' from w", [uid(5)]);
  await actAs(db, uid(5));
  const list = await rows(db, 'select workspace_id from member');
  assert.ok(list.length > 0 && list.every((r) => r.workspace_id !== ws));
});

test('admin sees codes and devices of own workspace only', async () => {
  const { db, code } = await setup();
  await actAs(db, uid(2), { anonymous: true });
  await db.query('select redeem_code($1,$2)', [code, 'HP A']);
  await actAs(db, uid(1));
  assert.equal((await rows(db, 'select * from access_code')).length, 1);
  assert.equal((await rows(db, 'select * from device')).length, 1);
  await actAs(db, uid(2), { anonymous: true });
  assert.equal((await rows(db, 'select * from access_code')).length, 0);
});
