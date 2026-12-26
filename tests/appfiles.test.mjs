import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { createHash } from 'node:crypto';
import { appFiles } from '../scripts/app-files.mjs';

const WEB = new URL('../web', import.meta.url).pathname, files = appFiles(WEB);

test('a phone without a signal has every file the app asks for', () => {
  const missing = [];
  const need = (from, to) => { const p = posix.normalize(posix.join(posix.dirname(from), to)); if (!(p in files) && !(p.startsWith('rockmass/') && !('rockmass/index.html' in files))) missing.push(`${from} -> ${p}`); };
  for (const path of Object.keys(files).filter((p) => !p.startsWith('rockmass/') && !p.startsWith('vendor/'))) {
    const text = readFileSync(`${WEB}/${path}`, 'utf8');
    if (/\.js$/.test(path)) for (const m of text.matchAll(/(?:\bfrom|\bimport|import\(|new URL\()\s*'(\.{1,2}\/[^']+)'/g)) need(path, m[1]);
    if (/\.js$/.test(path)) for (const m of text.matchAll(/fetch\('([\w./-]+\.\w+)'\)/g)) need('index.html', m[1]);
    if (/\.html$/.test(path)) for (const m of text.matchAll(/(?:src|href)="([\w./-]+\.\w+)"/g)) need(path, m[1]);
    if (/\.css$/.test(path)) for (const m of text.matchAll(/url\(["']?([\w./-]+\.\w+)["']?\)/g)) need(path, m[1]);
  }
  assert.deepEqual(missing, []);
  assert.ok(Object.keys(files).length > 80);
});
test('the fingerprint is what the browser checks a download against; nothing that is not the app', () => {
  const css = readFileSync(`${WEB}/css/app.css`);
  assert.deepEqual(files['css/app.css'], [`sha256-${createHash('sha256').update(css).digest('base64')}`, css.length]);
  assert.deepEqual(Object.keys(files).filter((p) => /tests|\/\.|LICENSE|LISENSI|README|package\.json|VERSION|sw\.js|files\.json|\.py$/.test(p)), []);
});
