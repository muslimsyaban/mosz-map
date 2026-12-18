-- Aplikasi Peta Geotek: database schema (Supabase / Postgres).
-- Run once in the Supabase SQL editor. All rules live here: tables, row level security, functions.
-- Coordinates are UTM zone 50N WGS84 (EPSG:32650), metres.

create extension if not exists pgcrypto;  -- on Supabase it already lives in schema extensions

-- ---------- workspace, members, access codes ----------
create table if not exists workspace (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  prefix char(3) not null check (prefix ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now()
);

create table if not exists member (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id) on delete cascade,
  user_id uuid unique,                -- set for the admin (email login); members sign in through device
  name text not null,
  role text not null check (role in ('admin','supervisor','anggota','tamu','kantor')),
  pits text[],                        -- null = all pits
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists access_code (
  code_norm text primary key,         -- upper case letters and digits only, e.g. GAM7K3PQ9XD
  workspace_id uuid not null references workspace(id) on delete cascade,
  member_id uuid not null references member(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists device (
  user_id uuid primary key,           -- anonymous auth user of one phone or browser
  member_id uuid not null references member(id) on delete cascade,
  code_norm text not null references access_code(code_norm) on delete cascade,
  name text not null default '',
  last_seen timestamptz not null default now()
);

create or replace function norm_code(p text) returns text language sql immutable as
  $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

create or replace function fmt_code(p_norm text) returns text language sql immutable as
  $$ select substr(p_norm,1,3) || '-' || substr(p_norm,4,4) || '-' || substr(p_norm,8,4) $$;

-- The member behind the current session: the admin's own login, or a device bound to an active code.
create or replace function current_member() returns member
language sql stable security definer set search_path = public as $$
  select m.* from member m where m.user_id = auth.uid() and m.active
  union all
  select m.* from device d
    join access_code c on c.code_norm = d.code_norm and c.active
    join member m on m.id = d.member_id and m.active
   where d.user_id = auth.uid()
  limit 1
$$;

create or replace function is_admin() returns boolean language sql stable as
  $$ select coalesce((current_member()).role = 'admin', false) $$;

create or replace function create_workspace(p_name text, p_prefix text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_ws uuid;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Hanya admin dengan email yang bisa membuat workspace';
  end if;
  if exists (select 1 from member where user_id = auth.uid()) then
    raise exception 'Akun ini sudah punya workspace';
  end if;
  insert into workspace(name, prefix) values (p_name, upper(p_prefix)) returning id into v_ws;
  insert into member(workspace_id, user_id, name, role) values (v_ws, auth.uid(), 'Admin', 'admin');
  return v_ws;
end $$;

create or replace function create_member(p_name text, p_role text, p_pits text[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  if p_role = 'admin' then raise exception 'Admin hanya satu'; end if;
  insert into member(workspace_id, name, role, pits)
  values ((current_member()).workspace_id, p_name, p_role, nullif(p_pits, '{}')) returning id into v_id;
  return v_id;
end $$;

create or replace function update_member(p_member uuid, p_name text, p_role text, p_pits text[], p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  update member set name = p_name, role = p_role, pits = nullif(p_pits, '{}'), active = p_active
   where id = p_member and workspace_id = (current_member()).workspace_id and role <> 'admin';
end $$;

create or replace function issue_code(p_member uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  alph constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_prefix text; v_norm text; i int;
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  select w.prefix into v_prefix from member m join workspace w on w.id = m.workspace_id
   where m.id = p_member and m.workspace_id = (current_member()).workspace_id;
  if v_prefix is null then raise exception 'Anggota tidak ditemukan'; end if;
  loop
    v_norm := v_prefix;
    for i in 1..8 loop
      v_norm := v_norm || substr(alph, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1);
    end loop;
    exit when not exists (select 1 from access_code where code_norm = v_norm);
  end loop;
  insert into access_code(code_norm, workspace_id, member_id)
  values (v_norm, (current_member()).workspace_id, p_member);
  return fmt_code(v_norm);
end $$;

create or replace function revoke_code(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  update access_code set active = false, revoked_at = now()
   where code_norm = norm_code(p_code) and workspace_id = (current_member()).workspace_id;
end $$;

create or replace function redeem_code(p_code text, p_device_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c access_code; m member;
begin
  if auth.uid() is null then raise exception 'Belum masuk'; end if;
  select * into c from access_code where code_norm = norm_code(p_code) and active;
  if c is null then raise exception 'Kode tidak dikenal atau sudah dinonaktifkan'; end if;
  select * into m from member where id = c.member_id and active;
  if m is null then raise exception 'Anggota tidak aktif'; end if;
  insert into device(user_id, member_id, code_norm, name, last_seen)
  values (auth.uid(), m.id, c.code_norm, coalesce(p_device_name, ''), now())
  on conflict (user_id) do update set member_id = excluded.member_id, code_norm = excluded.code_norm,
    name = excluded.name, last_seen = now();
  return jsonb_build_object('member_id', m.id, 'workspace_id', m.workspace_id, 'name', m.name,
                            'role', m.role, 'pits', m.pits);
end $$;

-- me(): the signed-in member as JSON, null when the code was revoked.
create or replace function me() returns jsonb language sql stable as $$
  select case when m.id is null then null else
    jsonb_build_object('member_id', m.id, 'workspace_id', m.workspace_id, 'name', m.name, 'role', m.role, 'pits', m.pits) end
  from (select (current_member()).*) m
$$;

alter table workspace enable row level security;
alter table member enable row level security;
alter table access_code enable row level security;
alter table device enable row level security;

drop policy if exists ws_read on workspace;
create policy ws_read on workspace for select to authenticated using (id = (current_member()).workspace_id);
drop policy if exists member_read on member;
create policy member_read on member for select to authenticated using (workspace_id = (current_member()).workspace_id);
drop policy if exists code_read on access_code;
create policy code_read on access_code for select to authenticated
  using (is_admin() and workspace_id = (current_member()).workspace_id);
drop policy if exists device_read on device;
create policy device_read on device for select to authenticated
  using (is_admin() and member_id in (select id from member where workspace_id = (current_member()).workspace_id));

-- Reads only; every write goes through the functions above.
revoke all on workspace, member, access_code, device from anon, authenticated;
grant select on workspace, member, access_code, device to authenticated;
