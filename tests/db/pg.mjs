// Test harness: real Postgres (PGlite) with a stub of Supabase's auth schema, then supabase/schema.sql.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';

const SCHEMA = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8');
const AUTH_STUB = `
create schema if not exists auth;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create or replace function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(auth.jwt()->>'sub', '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
-- the parts of Supabase Storage that schema.sql and its policies touch
create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, owner uuid default auth.uid(), owner_id text default auth.uid()::text, metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
`;

export async function freshDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(AUTH_STUB);
  await db.exec(SCHEMA);
  return db;
}

// Switch the single connection to a signed-in user, as PostgREST does per request.
export async function actAs(db, uid, { anonymous = false } = {}) {
  await db.exec('reset role');
  const claims = JSON.stringify({ sub: uid, is_anonymous: anonymous, role: 'authenticated' }).replace(/'/g, "''");
  await db.exec(`set request.jwt.claims = '${claims}'; set role authenticated;`);
}

export const one = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
export const rows = async (db, sql, params = []) => (await db.query(sql, params)).rows;
export const uid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
