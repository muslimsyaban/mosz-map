// A stand-in for the live server: the real supabase/schema.sql in PGlite behind the few Supabase URLs the app calls,
// plus the web app itself. The signal can be turned bad on purpose. Usage: node tests/server.mjs <port>
//   POST /__test/net {"mode":"ok"|"down"|"hang"|"up"|"read"|"off"}   off = nothing answers, not even the web page itself; down = connection refused, hang = weak signal (no answer ever comes),
//                                                       "after": 40 = only once 40 more files of the app were fetched; up = what the phone sends arrives, the lists it asks for do not, read = the other way round, nophoto = only photos hang
//   POST /__test/sql {"sql":"...","params":[],"as":"admin"|"db"}
//   POST /__test/asked {}   the app's files a phone fetched to keep, since the last time this was asked
//   POST /__test/file {"path":"web/js/version.js","body":"..."}   another version of a file is online from now on ("list": false: but files.json does not know it yet)
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { freshDb, actAs, uid } from './db/pg.mjs';
import { appFiles } from '../scripts/app-files.mjs';

const PORT = Number(process.argv[2] || 8900), ROOT = new URL('..', import.meta.url).pathname;
const db = await freshDb();
let mode = 'ok', nextUser = 100, turn = Promise.resolve();
const oneAtATime = (fn) => { const p = turn.then(fn, fn); turn = p.catch(() => {}); return p; }; // one connection: requests take turns

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const user = (id, anon) => ({ id, aud: 'authenticated', role: 'authenticated', is_anonymous: anon, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
const session = (id, anon, ttl = 3600) => { const exp = Math.floor(Date.now() / 1000) + ttl;
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, exp, is_anonymous: anon, role: 'authenticated' })}.x`, token_type: 'bearer', expires_in: ttl, expires_at: exp, refresh_token: `${anon ? 'a' : 'p'}:${id}`, user: user(id, anon) }; };
const claims = (req) => { try { return JSON.parse(Buffer.from(req.headers.authorization.split(' ')[1].split('.')[1], 'base64url')); } catch { return null; } };

const sql = async (text, params = []) => (await db.query(text, params)).rows;
const sigs = new Map(), bucket = new Map(), newer = new Map();
let listed = null, asked = [], cut = null; // listed: what files.json says, as when the web was put online; cut: the signal goes after so many files
const online = (file) => newer.get(file) ?? (file.endsWith('/web/js/config.js') ? Buffer.from(`export const SUPABASE_URL = 'http://localhost:${PORT}';\nexport const SUPABASE_ANON_KEY = 'test-anon-key';\n`) : readFileSync(file));
async function rpc(fn, args) {
  if (!sigs.has(fn)) { await db.exec('reset role'); sigs.set(fn, (await sql('select proargnames names, proargtypes::regtype[]::text[] types, proretset as set, prorettype::regtype::text ret from pg_proc where proname = $1', [fn]))); }
  return (as) => as(async () => {
    const f = sigs.get(fn).find((s) => Object.keys(args).every((k) => s.names?.includes(k)) || !Object.keys(args).length);
    if (!f) return { status: 404, body: { code: 'PGRST202', message: `Could not find the function public.${fn}(${Object.keys(args).join(', ')}) in the schema cache` } };
    const names = Object.keys(args), vals = names.map((k) => (f.types[f.names.indexOf(k)] === 'jsonb' ? JSON.stringify(args[k]) : args[k]));
    const call = `${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
    if (f.ret === 'void') { await sql(`select ${call}`, vals); return { status: 204 }; }
    const rows = await sql(`select to_jsonb(t) as j from ${call} t`, vals);
    return { status: 200, body: f.set ? rows.map((r) => r.j) : rows[0]?.j ?? null };
  });
}
const OPS = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' };
function where(q) {
  const parts = [], params = [];
  for (const [k, v] of q) { if (['select', 'order', 'offset', 'limit'].includes(k)) continue; const i = v.indexOf('.'); params.push(v.slice(i + 1)); parts.push(`"${k}"::text ${OPS[v.slice(0, i)]} $${params.length}::text`); }
  // text comparison is fine for ids, booleans and names; timestamps are compared as timestamps
  return { text: parts.length ? ` where ${parts.join(' and ').replace(/"(\w+_at)"::text (\S+) (\$\d+)::text/g, '"$1" $2 $3::timestamptz')}` : '', params };
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json' };
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks), body = () => (raw.length ? JSON.parse(raw) : {});
  try {
    if (url.pathname === '/__test/file') { const b = body(); newer.set(join(ROOT, b.path), Buffer.from(b.body)); if (b.list !== false) listed = null; return send(200, {}); }
    if (url.pathname === '/__test/asked') { send(200, asked); asked = []; return; }
    if (url.pathname === '/__test/net') { const b = body(); if (b.after) cut = { left: b.after, mode: b.mode }; else mode = b.mode; return send(200, { mode }); }
    if (url.searchParams.has('h')) { asked.push(url.pathname); if (cut && !--cut.left) { mode = cut.mode; cut = null; } }
    if (url.pathname === '/__test/sql') {
      const { sql: text, params, as = 'admin' } = body();
      return send(200, await oneAtATime(async () => { if (as === 'admin') await actAs(db, uid(1)); else await db.exec('reset role'); return sql(text, params); }));
    }
    if (mode === 'off') return req.socket.destroy();
    if (/^\/(auth|rest|storage)\/v1\//.test(url.pathname)) {
      if (mode === 'down') return req.socket.destroy();
      if (mode === 'hang') return; // the request sits there, as it does at the edge of the pit
      const path = url.pathname;
      const sends = /\/rpc\/(upsert|add|fix|save|delete)_[a-z]+$/.test(path) || (req.method === 'POST' && path.includes('/object/photos/'));
      if (mode === 'up' && !sends) return;
      if (mode === 'read' && sends) return req.socket.destroy();
      if (path === '/auth/v1/signup') return send(200, session(uid(nextUser++), true));
      if (path === '/auth/v1/token') {
        const b = body();
        if (url.searchParams.get('grant_type') === 'password') return b.password === 'demo' ? send(200, session(uid(1), false)) : send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        const [k, id] = String(b.refresh_token).split(':'); return send(200, session(id, k === 'a'));
      }
      if (path === '/auth/v1/logout') return send(204);
      const c = claims(req);
      if (path.startsWith('/storage/') && !/\/object\/(authenticated\/)?photos(\/|$)/.test(path)) { // files of EOM and design: who may read them is tested in tests/db
        const key = decodeURIComponent(path.replace(/^\/storage\/v1\/object\/(authenticated\/)?surfaces\//, ''));
        if (req.method === 'POST') { const f = [...(await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData()).values()].find((v) => v instanceof Blob); bucket.set(key, Buffer.from(await f.arrayBuffer())); return send(200, { Key: key }); }
        if (!bucket.has(key)) return send(404, { message: 'Object not found' });
        res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(bucket.get(key));
      }
      if (path === '/auth/v1/user') return c?.sub ? send(200, user(c.sub, c.is_anonymous)) : send(401, { message: 'no user' });
      const as = (fn) => oneAtATime(async () => { if (c?.sub) await actAs(db, c.sub, { anonymous: !!c.is_anonymous }); else await db.exec("reset role; set request.jwt.claims = ''; set role anon"); return fn(); });
      if (path.startsWith('/storage/')) { // photos: the real rules of schema.sql decide, and the answers have the shape of Supabase Storage
        const key = decodeURIComponent(path.replace(/^\/storage\/v1\/object\/(authenticated\/)?photos\/?/, '')), no = (code, message) => send(400, { statusCode: String(code), error: message, message });
        if (!(await oneAtATime(async () => { await db.exec('reset role'); return sql("select 1 from storage.buckets where id = 'photos'"); })).length) return no(404, 'Bucket not found'); // a server whose SQL is older than the app
        if (mode === 'nophoto' && req.method === 'POST') return; // everything arrives except this
        if (req.method === 'DELETE') { const gone = await as(() => sql("delete from storage.objects where bucket_id = 'photos' and name = any($1) returning name", [body().prefixes])); for (const g of gone) bucket.delete(`photos/${g.name}`); return send(200, gone); }
        if (req.method === 'POST') {
          const f = [...(await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData()).values()].find((v) => v instanceof Blob), data = Buffer.from(await f.arrayBuffer()); if (data.length > 2097152) return no(413, 'The object exceeded the maximum allowed size'); if (f.type !== 'image/jpeg') return no(415, `mime type ${f.type} is not supported`);
          try { await as(() => sql("insert into storage.objects (bucket_id, name, metadata) values ('photos', $1, $2) returning name", [key, JSON.stringify({ size: data.length, mimetype: f.type })])); } catch (e) { return e.code === '23505' ? no(409, 'The resource already exists') : no(403, e.message); }
          bucket.set(`photos/${key}`, data); return send(200, { Key: `photos/${key}` });
        }
        if (!(await as(() => sql("select 1 from storage.objects where bucket_id = 'photos' and name = $1", [key]))).length) return no(404, 'Object not found');
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=604800' }); return res.end(bucket.get(`photos/${key}`));
      }
      if (path.startsWith('/rest/v1/rpc/')) { const r = await (await oneAtATime(() => rpc(path.slice(13), body())))(as); return send(r.status, r.body); }
      const table = path.slice('/rest/v1/'.length), w = where(url.searchParams);
      if (req.method === 'DELETE') { await as(() => sql(`delete from ${table}${w.text}`, w.params)); return send(204); }
      const order = (url.searchParams.get('order') || '').split(',').filter(Boolean).map((o) => o.replace('.', ' ')).join(', ');
      const rows = await as(() => sql(`select to_jsonb(t) as j from (select ${url.searchParams.get('select') || '*'} from ${table}${w.text}${order ? ` order by ${order}` : ''} limit ${Number(url.searchParams.get('limit') || 1000)} offset ${Number(url.searchParams.get('offset') || 0)}) t`, w.params));
      return send(200, rows.map((r) => r.j));
    }
    const file = normalize(join(ROOT, decodeURIComponent(url.pathname), url.pathname.endsWith('/') ? 'index.html' : ''));
    if (!file.startsWith(ROOT)) return send(403);
    if (file.endsWith('/web/files.json')) return send(200, listed ||= appFiles(join(ROOT, 'web'), online));
    const data = online(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data);
  } catch (e) { send(e.code === 'ENOENT' ? 404 : 400, { code: e.code || 'P0001', message: e.message }); }
}).listen(PORT, () => console.log(`ready on ${PORT}`));
