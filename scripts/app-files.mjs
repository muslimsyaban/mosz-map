// What a browser keeps to open mosz map without a signal: every file of the app with its fingerprint and size.
// Made when the web is put online: node scripts/app-files.mjs web > web/files.json   (web/sw.js reads it)
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SKIP = /^rockmass\/(tests|docs)\/|(^|\/)\.|(^|\/)(sw\.js|files\.json|package\.json|VERSION|README[^/]*|LI[CS]ENS[IE][^/]*)$/;
export function appFiles(root, read = readFileSync) {
  const out = {};
  for (const path of readdirSync(root, { recursive: true }).map((p) => p.replaceAll('\\', '/')).sort()) {
    if (SKIP.test(path) || !statSync(join(root, path)).isFile()) continue;
    const body = read(join(root, path)); out[path] = [`sha256-${createHash('sha256').update(body).digest('base64')}`, body.length];
  }
  return out;
}
if (process.argv[1] === import.meta.filename) console.log(JSON.stringify(appFiles(process.argv[2])));
