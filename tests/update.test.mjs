import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUpdate, latestRelease, isNewer } from '../web/js/update.js';

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const rel = (tag) => async () => ({ ok: true, json: async () => ({ tag_name: tag, assets: [{ name: 'mosz-map.apk', browser_download_url: `https://x/${tag}/mosz-map.apk`, size: 6000000, digest: 'sha256:ab' }], published_at: 'T' }) });
const NOW = 1_800_000_000_000;

test('newer release is offered with its APK link', async () => {
  assert.deepEqual(await checkUpdate({ version: '3', fetch: rel('v5'), storage: store(), now: NOW }), { tag: 'v5', url: 'https://x/v5/mosz-map.apk', size: 6000000, at: 'T', sha256: 'ab' });
});

test('same release is not offered', async () => {
  assert.equal(await checkUpdate({ version: '5', fetch: rel('v5'), storage: store(), now: NOW }), null);
});

test('checks at most once a day and remembers the answer', async () => {
  const s = store();
  await checkUpdate({ version: '3', fetch: rel('v5'), storage: s, now: NOW });
  let called = false;
  const got = await checkUpdate({ version: '3', fetch: async () => { called = true; }, storage: s, now: NOW + 3_600_000 });
  assert.equal(called, false);
  assert.equal(got.tag, 'v5');
  assert.equal(await checkUpdate({ version: '5', fetch: rel('v5'), storage: s, now: NOW + 3_600_000 }), null); // already updated
});

test('network error stays silent', async () => {
  assert.equal(await checkUpdate({ version: '3', fetch: async () => { throw new Error('offline'); }, storage: store(), now: NOW }), null);
});

test('dev build never checks', async () => {
  let called = false;
  assert.equal(await checkUpdate({ version: 'dev', fetch: async () => { called = true; }, storage: store(), now: NOW }), null);
  assert.equal(called, false);
});

test('asked for by hand: always goes to GitHub, and says when it cannot', async () => {
  const s = store(); await latestRelease(rel('v5'), s, NOW);
  assert.equal((await latestRelease(rel('v6'), s, NOW + 1)).tag, 'v6');
  await assert.rejects(latestRelease(async () => ({ ok: false, status: 403 }), s), /403/);
  assert.deepEqual([isNewer('v53', '52'), isNewer('v52', '52'), isNewer('v9', '52'), isNewer('v52', 'dev')], [true, false, false, true]);
});

test('API used up (shared WiFi): the release file answers instead; both down is still an error', async () => {
  const full = async () => ({ ok: false, status: 403 }), v = { tag: 'v60', url: 'u', size: 1, at: 'T', sha256: 'ab' };
  for (const data of [v, JSON.stringify(v)]) assert.deepEqual(await latestRelease(full, store(), NOW, { get: async () => ({ status: 200, data }) }), v);
  await assert.rejects(latestRelease(full, store(), NOW, { get: async () => ({ status: 404, data: 'Not Found' }) }), /403/);
  await assert.rejects(latestRelease(full, store(), NOW, { get: async () => { throw new Error('offline'); } }), /403/);
});
