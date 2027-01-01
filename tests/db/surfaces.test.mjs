import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, actAs, one, rows, uid } from './pg.mjs';

// admin uid(1) with workspace; field member signed in on a phone (anonymous uid(2)) through a code
async function setup() {
  const db = await freshDb();
  await actAs(db, uid(1));
  const ws = (await one(db, "select create_workspace('GAM Geotek','GAM') as id")).id;
  const m = (await one(db, "select create_member('Anggota A','anggota',array['Utara']) as id")).id;
  const code = (await one(db, 'select issue_code($1) as c', [m])).c;
  await actAs(db, uid(2), { anonymous: true });
  await db.query("select redeem_code($1, 'HP A')", [code]);
  return { db, ws };
}
const put = (db, name) => db.query("insert into storage.objects(bucket_id, name) values ('surfaces', $1)", [name]);

test('admin adds an EOM: hidden until its file is up, then it stands beside the one of the other pit', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(1));
  const a = await one(db, "select * from add_surface('eom', 'EOM Okt', '{\"tiles\": 3}')");
  assert.equal(a.workspace_id, ws); assert.equal(a.active, false);
  await put(db, `${ws}/${a.id}.bin`);
  await db.query('select activate_surface($1)', [a.id]);
  const b = await one(db, "select * from add_surface('eom', 'EOM Nov', '{}')");
  await put(db, `${ws}/${b.id}.bin`);
  await db.query('select activate_surface($1)', [b.id]);
  const d = await one(db, "select * from add_surface('design', 'Desain Des', '{}')");
  await db.query('select activate_surface($1)', [d.id]);
  const active = await rows(db, 'select name from surface where active order by name');
  assert.deepEqual(active.map((r) => r.name), ['Desain Des', 'EOM Nov', 'EOM Okt']);
});

test('a field member reads the rows and files of the workspace, but cannot add, change or remove any', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(1));
  const a = await one(db, "select * from add_surface('eom', 'EOM Nov', '{}')");
  await put(db, `${ws}/${a.id}.bin`);
  await db.query('select activate_surface($1)', [a.id]);
  await actAs(db, uid(2), { anonymous: true });
  assert.equal((await rows(db, 'select * from surface')).length, 1);
  assert.equal((await rows(db, "select * from storage.objects where bucket_id = 'surfaces'")).length, 1);
  await assert.rejects(db.query("select add_surface('eom', 'X', '{}')"), /Hanya admin/);
  await assert.rejects(db.query('select activate_surface($1)', [a.id]), /Hanya admin/);
  await assert.rejects(put(db, `${ws}/evil.bin`));
  await assert.rejects(db.query('update surface set name = $1', ['diubah']), /permission denied/); // no update right at all
  await db.query('delete from surface');
  await db.query("delete from storage.objects where bucket_id = 'surfaces'");
  await actAs(db, uid(1));
  assert.equal((await one(db, 'select name from surface')).name, 'EOM Nov');
  assert.equal((await rows(db, "select * from storage.objects where bucket_id = 'surfaces'")).length, 1);
});

test('someone who is not a member sees nothing; files outside the workspace folder stay hidden', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(1));
  const a = await one(db, "select * from add_surface('eom', 'EOM Nov', '{}')");
  await put(db, `${ws}/${a.id}.bin`);
  await assert.rejects(put(db, `lain/${a.id}.bin`));
  await actAs(db, uid(9), { anonymous: true });
  assert.equal((await rows(db, 'select * from surface')).length, 0);
  assert.equal((await rows(db, "select * from storage.objects where bucket_id = 'surfaces'")).length, 0);
});

test('admin removes a surface and its file', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(1));
  const a = await one(db, "select * from add_surface('design', 'Desain', '{}')");
  await put(db, `${ws}/${a.id}.json`);
  await db.query("delete from storage.objects where bucket_id = 'surfaces' and name = $1", [`${ws}/${a.id}.json`]);
  await db.query('delete from surface where id = $1', [a.id]);
  assert.equal((await rows(db, 'select * from surface')).length, 0);
  assert.equal((await rows(db, 'select * from storage.objects')).length, 0);
});

test('monthly PDF maps: a new one does not retire the others', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(1));
  for (const name of ['Peta Okt', 'Peta Nov']) {
    const r = await one(db, "select * from add_surface('pdf', $1, '{}')", [name]);
    await put(db, `${ws}/${r.id}.pdf`);
    await db.query('select activate_surface($1)', [r.id]);
  }
  assert.deepEqual((await rows(db, "select name from surface where active and kind = 'pdf' order by name")).map((r) => r.name), ['Peta Nov', 'Peta Okt']);
  await assert.rejects(db.query("select add_surface('foto', 'X', '{}')"), /check/);
});

test('monthly and final designs stay side by side (the admin page keeps 3 months)', async () => {
  const { db, ws } = await setup();
  await actAs(db, uid(1));
  for (const [kind, name] of [['design', 'Nov'], ['final', 'Final Utara'], ['final', 'Final Selatan'], ['design', 'Des']]) {
    const r = await one(db, "select * from add_surface($1, $2, '{}')", [kind, name]);
    await put(db, `${ws}/${r.id}.json`); await db.query('select activate_surface($1)', [r.id]);
  }
  assert.deepEqual((await rows(db, 'select name from surface where active order by name')).map((r) => r.name), ['Des', 'Final Selatan', 'Final Utara', 'Nov']);
});
