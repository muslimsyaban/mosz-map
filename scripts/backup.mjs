// Weekly backup and keep-alive for the Supabase Free plan (no backups, pauses after a week idle).
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY. Usage: node scripts/backup.mjs [--ping]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
const require = createRequire(import.meta.url);
globalThis.XLSX = require('../web/vendor/xlsx.full.min.js');
globalThis.JSZip = require('../web/vendor/jszip.min.js');
const { buildBackup } = await import('../web/js/backup.js');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
const all = async (table) => {
  const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from(table).select('*').range(i, i + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...data); if (data.length < 1000) return out;
  }
};

if (process.argv.includes('--ping')) {
  const { error } = await sb.from('workspace').select('id').limit(1);
  if (error) throw new Error(error.message);
  console.log('ping ok');
} else {
  const [workspaces, members, codes, permissions, features, history, instruments, readings, rainfall] = await Promise.all(
    ['workspace', 'member', 'access_code', 'member_permission', 'feature', 'history', 'instrument', 'reading', 'rainfall'].map(all));
  for (const ws of workspaces) {
    const mine = (rows) => rows.filter((r) => r.workspace_id === ws.id);
    const ids = new Set(mine(members).map((m) => m.id));
    const zip = await buildBackup({ workspace: ws, members: mine(members), codes: mine(codes), permissions: permissions.filter((p) => ids.has(p.member_id)),
      features: mine(features), history: mine(history), instruments: mine(instruments), readings: mine(readings), rainfall: mine(rainfall) });
    const name = `backup-${ws.prefix}-${new Date().toISOString().slice(0, 10)}.zip`;
    writeFileSync(name, zip); console.log('wrote', name, zip.length, 'bytes');
  }
}
