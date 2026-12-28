import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhotoQueue } from '../web/js/photoq.js';

const box = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const no = (code, msg = code) => Object.assign(new Error(msg), { code });

test('a photo waits for its point, goes once, and survives the app being closed', async () => {
  const store = box(), went = []; let here = new Set(['p1']);
  const make = () => createPhotoQueue(store, { ready: (e) => !here.has(e.fid), send: async (e) => { went.push(e.id); } });
  make().add('p1', ['a', 'b']); make().add('p2', ['c']); make().add('p1', ['a']); assert.deepEqual(make().pending().map((e) => e.id), ['b', 'c', 'a'], 'asked twice, sent once');
  assert.deepEqual(await make().flush(), { sent: 1, refused: 0 }); assert.deepEqual(went, ['c']); here = new Set(); assert.deepEqual(await make().flush(), { sent: 2, refused: 0 }); assert.deepEqual(went, ['c', 'b', 'a']); assert.deepEqual(make().all(), []);
});
test('no signal or an older server: everything stays in line, in order', async () => {
  for (const code of ['offline', 'oldserver', 'revoked']) { const q = createPhotoQueue(box(), { ready: () => true, send: async () => { throw no(code, 'pesan'); } }); q.add('p', ['a', 'b']); assert.deepEqual(await q.flush(), { sent: 0, refused: 0, error: code, message: 'pesan' }); assert.equal(q.pending().length, 2); assert.equal(q.refused().length, 0); }
});
test('refused: kept with the reason while the others go on, until it is tried again or taken back', async () => {
  let ok = false; const went = [], q = createPhotoQueue(box(), { ready: () => true, send: async (e) => { if (e.id === 'a' && !ok) throw no('denied', 'tidak punya izin'); went.push(e.id); } }); q.add('p', ['a', 'b']);
  assert.deepEqual(await q.flush(), { sent: 1, refused: 1 }); assert.deepEqual(q.refused().map((e) => [e.id, e.refused]), [['a', 'tidak punya izin']]); assert.deepEqual(await q.flush(), { sent: 0, refused: 0 });
  ok = true; q.retry('a'); await q.flush(); assert.deepEqual(went, ['b', 'a']); q.add('p', ['c']); q.remove('c'); assert.deepEqual(q.all(), []);
});
test('a point thrown away takes its waiting photos along, those of others stay', () => {
  const q = createPhotoQueue(box(), { ready: () => true, send: async () => {} }); q.add('p', ['a', 'b']); q.add('r', ['c']); q.forget('p'); assert.deepEqual(q.all().map((e) => e.id), ['c']);
});
test('one more taken while the first is on its way goes along', async () => {
  const went = []; let q; q = createPhotoQueue(box(), { ready: () => true, send: async (e) => { went.push(e.id); if (e.id === 'a') q.add('p', ['b']); } }); q.add('p', ['a']); assert.deepEqual(await q.flush(), { sent: 2, refused: 0 }); assert.deepEqual(went, ['a', 'b']); assert.deepEqual(q.all(), []);
});
test('taken back while another one is on its way: not sent', async () => {
  const went = []; let q; q = createPhotoQueue(box(), { ready: () => true, send: async (e) => { went.push(e.id); q.remove('b'); } }); q.add('p', ['a', 'b']); await q.flush(); assert.deepEqual(went, ['a']);
});
