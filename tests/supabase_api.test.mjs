// What counts as "no signal". Safari words a lost connection differently from Chrome; data must wait then, not be marked as refused by the server.
import test from 'node:test';
import assert from 'node:assert/strict';

let answer;
globalThis.window = { supabase: { createClient: () => ({ rpc: async () => ({ data: null, error: answer }), storage: { from: () => ({ upload: async () => ({ data: null, error: answer }) }) } }) } };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
const { makeSupabaseApi } = await import('../web/js/supabase-api.js'), api = makeSupabaseApi('https://example.invalid', 'key');
const code = (error, ask) => { answer = error; return ask().then(() => 'ok', (e) => e.code); };

test('a request that did not get through is no signal, in Chrome and in Safari', async () => {
  for (const m of ['Failed to fetch', 'Load failed', 'The network connection was lost.', 'cancelled', 'The request timed out.', 'Could not connect to the server.', 'network timeout']) {
    assert.equal(await code({ message: `TypeError: ${m}` }, () => api.myTypes()), 'offline', m);
    assert.equal(await code({ message: m }, () => api.addPhoto('a/b/c.jpg', new Blob([]))), 'offline', `photo: ${m}`);
  }
});
test('what the server really says stays what it is', async () => {
  assert.equal(await code({ message: 'Tidak boleh mengubah data ini' }, () => api.myTypes()), 'denied');
  assert.equal(await code({ message: 'NOT_MEMBER' }, () => api.myTypes()), 'revoked');
  assert.equal(await code({ message: 'Could not find the function public.x in the schema cache', code: 'PGRST202' }, () => api.myTypes()), 'oldserver');
  assert.equal(await code({ message: 'Bucket not found', statusCode: '404' }, () => api.addPhoto('a/b/c.jpg', new Blob([]))), 'oldserver');
  assert.equal(await code({ message: 'new row violates row-level security policy', statusCode: '403' }, () => api.addPhoto('a/b/c.jpg', new Blob([]))), 'denied');
  assert.equal(await code({ message: 'Internal Server Error', status: 500 }, () => api.addPhoto('a/b/c.jpg', new Blob([]))), 'offline');
  assert.equal(await code({ message: 'The resource already exists', statusCode: '409' }, () => api.addPhoto('a/b/c.jpg', new Blob([]))), 'ok'); // it had arrived, only the answer was lost
});
