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

-- ---------- point and line types, permissions ----------
create table if not exists feature_type (
  code text primary key,
  label text not null,
  kind text not null check (kind in ('titik','garis')),
  category text not null check (category in ('dasar','khusus')),
  prefix text not null,
  fields jsonb not null default '[]',
  sort int not null default 0
);

-- Form fields follow spec section 8 (draft, to be corrected by the owner).
insert into feature_type(code, label, kind, category, prefix, sort, fields) values
 ('pengamatan','Pengamatan','titik','dasar','P',1,
  '[{"key":"kondisi","label":"Kondisi","type":"text"},{"key":"lereng","label":"Kategori lereng","type":"choice","options":["Highwall","Lowwall","Sidewall","Disposal","Jalan"]}]'),
 ('failure','Lokasi failure','titik','dasar','F',2,
  '[{"key":"jenis","label":"Jenis","type":"choice","options":["Bidang","Baji","Toppling","Busur","Rockfall"]},{"key":"status","label":"Status","type":"choice","options":["Aktif","Bergerak lambat","Berhenti"]},{"key":"lebar","label":"Lebar","type":"number","unit":"m"},{"key":"tinggi","label":"Tinggi","type":"number","unit":"m"},{"key":"volume","label":"Perkiraan volume","type":"number","unit":"m³"}]'),
 ('tension_crack','Tension crack','titik','dasar','T',3,
  '[{"key":"bukaan","label":"Bukaan","type":"number","unit":"cm"},{"key":"arah","label":"Arah umum","type":"text"},{"key":"beda_tinggi","label":"Beda tinggi","type":"number","unit":"cm"}]'),
 ('rembesan','Rembesan air','titik','dasar','R',4,
  '[{"key":"debit","label":"Debit perkiraan","type":"choice","options":["Kecil","Sedang","Besar"]},{"key":"warna","label":"Air","type":"choice","options":["Jernih","Keruh"]},{"key":"posisi","label":"Posisi di lereng","type":"choice","options":["Crest","Face","Toe"]}]'),
 ('culvert','Sumbatan culvert','titik','dasar','C',5,
  '[{"key":"id_culvert","label":"ID culvert","type":"text"},{"key":"tersumbat","label":"Tersumbat","type":"number","unit":"%"},{"key":"material","label":"Material penyumbat","type":"text"},{"key":"bersihkan","label":"Perlu dibersihkan","type":"choice","options":["Ya","Tidak"]}]'),
 ('foto','Foto saja','titik','dasar','FT',6,'[]'),
 ('lain','Jenis lain','titik','dasar','L',7,'[{"key":"keterangan","label":"Keterangan","type":"text"}]'),
 ('rockmass','Rock mass','titik','khusus','ST',8,'[]'),
 ('material','Material good/bad','titik','khusus','M',9,
  '[{"key":"kelas","label":"Kelas","type":"choice","options":["Good","Bad"]},{"key":"jenis","label":"Jenis material","type":"text"},{"key":"keterangan","label":"Keterangan","type":"text"}]'),
 ('line_crack','Line crack','garis','dasar','LC',10,
  '[{"key":"bukaan","label":"Bukaan","type":"number","unit":"cm"},{"key":"beda_tinggi","label":"Beda tinggi","type":"number","unit":"cm"}]'),
 ('track','Track jalan','garis','dasar','TR',11,'[{"key":"keterangan","label":"Keterangan","type":"text"}]'),
 ('batas','Batas area','garis','dasar','BA',12,'[{"key":"keterangan","label":"Keterangan","type":"text"}]'),
 ('garis_lain','Garis lain','garis','dasar','GL',13,'[{"key":"keterangan","label":"Keterangan","type":"text"}]')
on conflict (code) do nothing;

create table if not exists member_permission (
  member_id uuid not null references member(id) on delete cascade,
  type_code text not null references feature_type(code),
  can_view boolean not null,
  can_write boolean not null,
  primary key (member_id, type_code)
);

-- Role defaults: admin and supervisor everything; anggota dasar; tamu and kantor view dasar only.
create or replace function default_perm(p_role text, p_category text, p_write boolean) returns boolean
language sql immutable as $$
  select case
    when p_role in ('admin','supervisor') then true
    when p_role = 'anggota' then p_category = 'dasar'
    when p_role in ('tamu','kantor') then p_category = 'dasar' and not p_write
    else false end
$$;

create or replace function perm(p_type text, p_write boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case when p_write then mp.can_write else mp.can_view end
       from member_permission mp where mp.member_id = (current_member()).id and mp.type_code = p_type),
    (select default_perm((current_member()).role, t.category, p_write) from feature_type t where t.code = p_type),
    false)
  and (not p_write or (current_member()).role not in ('tamu','kantor'))
$$;

create or replace function can_view(p_type text) returns boolean language sql stable as $$ select perm(p_type, false) $$;
create or replace function can_write(p_type text) returns boolean language sql stable as $$ select perm(p_type, true) $$;

create or replace function set_permission(p_member uuid, p_type text, p_view boolean, p_write boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  if not exists (select 1 from member where id = p_member and workspace_id = (current_member()).workspace_id) then
    raise exception 'Anggota tidak ditemukan';
  end if;
  insert into member_permission(member_id, type_code, can_view, can_write)
  values (p_member, p_type, p_view or p_write, p_write)
  on conflict (member_id, type_code) do update set can_view = excluded.can_view, can_write = excluded.can_write;
end $$;

create or replace function my_types() returns table(code text, label text, kind text, category text, prefix text, fields jsonb, can_write boolean)
language sql stable as $$
  select t.code, t.label, t.kind, t.category, t.prefix, t.fields, can_write(t.code)
    from feature_type t where can_view(t.code) order by t.sort
$$;

alter table feature_type enable row level security;
alter table member_permission enable row level security;
drop policy if exists type_read on feature_type;
create policy type_read on feature_type for select to authenticated using (true);
drop policy if exists perm_read on member_permission;
create policy perm_read on member_permission for select to authenticated
  using (is_admin() and member_id in (select id from member where workspace_id = (current_member()).workspace_id));
revoke all on feature_type, member_permission from anon, authenticated;
grant select on feature_type, member_permission to authenticated;
