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
  $$ select case when length(p_norm) = 11 then substr(p_norm,1,3) || '-' || substr(p_norm,4,4) || '-' || substr(p_norm,8,4) else p_norm end $$;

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
  -- sign-ups must stay on for anonymous member logins, so lock this to the first (owner's) workspace
  if exists (select 1 from workspace) then
    raise exception 'Workspace sudah dibuat. Minta kode akses ke admin.';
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

-- optional password on a code or username. The hash sits in its own table that nobody but these functions can read;
-- it is not in the weekly backup, so after a restore a code with a password needs a new one.
alter table access_code add column if not exists has_password boolean not null default false;
create table if not exists code_password (
  code_norm text primary key references access_code(code_norm) on delete cascade,
  hash text not null,
  fails int not null default 0,
  locked_until timestamptz
);
alter table code_password enable row level security;
revoke all on code_password from anon, authenticated;

create or replace function set_code_password(p_code text, p_password text) returns void -- '' removes it
language plpgsql security definer set search_path = public, extensions as $$
declare v text;
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  select code_norm into v from access_code where code_norm = norm_code(p_code) and workspace_id = (current_member()).workspace_id;
  if v is null then raise exception 'Kode tidak ditemukan'; end if;
  delete from code_password where code_norm = v;
  if coalesce(p_password, '') <> '' then
    if length(p_password) < 4 then raise exception 'Password minimal 4 karakter'; end if;
    insert into code_password(code_norm, hash) values (v, crypt(p_password, gen_salt('bf', 8)));
  end if;
  update access_code set has_password = coalesce(p_password, '') <> '' where code_norm = v;
end $$;
revoke execute on function set_code_password(text, text) from public, anon;
grant execute on function set_code_password(text, text) to authenticated;

-- p_code: a username the admin chooses, at least 3 letters/digits (short ones are guessable: the owner's choice); null = random GAM-XXXX-XXXX
drop function if exists issue_code(uuid);
create or replace function issue_code(p_member uuid, p_code text default null) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  alph constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_prefix text; v_norm text; i int;
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  select w.prefix into v_prefix from member m join workspace w on w.id = m.workspace_id
   where m.id = p_member and m.workspace_id = (current_member()).workspace_id;
  if v_prefix is null then raise exception 'Anggota tidak ditemukan'; end if;
  if nullif(trim(p_code), '') is not null then
    v_norm := norm_code(p_code);
    if length(v_norm) < 3 then raise exception 'Username minimal 3 huruf atau angka'; end if;
    delete from access_code where code_norm = v_norm and not active and workspace_id = (current_member()).workspace_id; -- a switched-off username can be given out again; its old devices go with it
    if exists (select 1 from access_code where code_norm = v_norm) then raise exception 'Kode sudah dipakai'; end if;
  else loop
    v_norm := v_prefix;
    for i in 1..8 loop
      v_norm := v_norm || substr(alph, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1);
    end loop;
    exit when not exists (select 1 from access_code where code_norm = v_norm);
  end loop; end if;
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

-- delete a username or code for good: its devices are signed out and the name is free again
create or replace function delete_code(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  delete from access_code where code_norm = norm_code(p_code) and workspace_id = (current_member()).workspace_id;
end $$;

-- delete a member with all their codes. Someone who made field points stays as an inactive row, so the points keep their maker
create or replace function delete_member(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  if not exists (select 1 from member where id = p_member and role <> 'admin' and workspace_id = (current_member()).workspace_id) then
    raise exception 'Anggota tidak ditemukan';
  end if;
  delete from access_code where member_id = p_member;
  begin
    delete from member where id = p_member;
  exception when foreign_key_violation then
    update member set active = false where id = p_member;
  end;
end $$;
revoke execute on function delete_code(text), delete_member(uuid) from public, anon;
grant execute on function delete_code(text), delete_member(uuid) to authenticated;

drop function if exists redeem_code(text, text);
create or replace function redeem_code(p_code text, p_device_name text, p_password text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c access_code; m member; w code_password;
begin
  if auth.uid() is null then raise exception 'Belum masuk'; end if;
  select * into c from access_code where code_norm = norm_code(p_code) and active;
  if c is null then raise exception 'Kode tidak dikenal atau sudah dinonaktifkan'; end if;
  select * into m from member where id = c.member_id and active;
  if m is null then raise exception 'Anggota tidak aktif'; end if;
  if c.has_password then
    if coalesce(p_password, '') = '' then raise exception 'Username ini memakai password'; end if;
    select * into w from code_password where code_norm = c.code_norm for update;
    -- returned, not raised: an exception would undo the count of wrong tries
    if w.locked_until > now() then return jsonb_build_object('error', 'Terlalu banyak salah password. Coba lagi 10 menit lagi.'); end if;
    if crypt(p_password, w.hash) is distinct from w.hash or w.hash is null then
      update code_password set fails = case when fails >= 4 then 0 else fails + 1 end,
        locked_until = case when fails >= 4 then now() + interval '10 minutes' end where code_norm = c.code_norm;
      return jsonb_build_object('error', 'Password salah.');
    end if;
    update code_password set fails = 0, locked_until = null where code_norm = c.code_norm;
  end if;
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
  kind text not null,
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
  '[{"key":"jenis","label":"Jenis failure","type":"choice","options":["Bidang","Baji","Toppling","Busur","Rockfall"]},{"key":"status","label":"Status","type":"choice","options":["Aktif","Bergerak lambat","Berhenti"]},{"key":"lebar","label":"Lebar","type":"number","unit":"m"},{"key":"tinggi","label":"Tinggi","type":"number","unit":"m"},{"key":"volume","label":"Perkiraan volume","type":"number","unit":"m³"}]'),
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
-- it was called just "Jenis", the same as the column with the point's type
update feature_type set fields = jsonb_set(fields, '{0,label}', '"Jenis failure"') where code = 'failure' and fields->0->>'key' = 'jenis';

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

-- ---------- points and lines ----------
create table if not exists feature (
  id uuid primary key,                       -- made on the device, so offline records keep their identity
  workspace_id uuid not null references workspace(id) on delete cascade,
  type_code text not null references feature_type(code),
  name text not null,
  name_locked boolean not null default false,
  pit text,
  geom jsonb not null check (jsonb_typeof(geom) = 'object' and geom->>'type' in ('Point','LineString')
                             and jsonb_typeof(geom->'coordinates') = 'array'),  -- UTM 50N
  z numeric,
  attrs jsonb not null default '{}',
  note text not null default '',
  created_by uuid references member(id),
  created_at timestamptz not null default now(),
  updated_by uuid references member(id),
  updated_at timestamptz not null,
  deleted boolean not null default false
);
create index if not exists feature_ws_idx on feature(workspace_id, type_code, pit);
-- server clock of the last write: phones download only rows changed since their last sync (device clocks can be wrong)
alter table feature add column if not exists synced_at timestamptz not null default now();
create index if not exists feature_synced_idx on feature(workspace_id, synced_at);

create table if not exists name_seq (
  workspace_id uuid not null, type_code text not null, pit text not null,
  last int not null,
  primary key (workspace_id, type_code, pit)
);

create table if not exists history (
  id bigserial primary key,
  feature_id uuid not null,
  workspace_id uuid not null,
  action text not null check (action in ('insert','update','delete','restore')),
  before jsonb,
  by_member uuid,
  at timestamptz not null default now()
);

create or replace function log_feature() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into history(feature_id, workspace_id, action, before, by_member)
  values (new.id, new.workspace_id,
          case when tg_op = 'INSERT' then 'insert'
               when not old.deleted and new.deleted then 'delete'
               when old.deleted and not new.deleted then 'restore'
               else 'update' end,
          case when tg_op = 'INSERT' then null else to_jsonb(old) end,
          (current_member()).id);
  return new;
end $$;
drop trigger if exists feature_log on feature;
create trigger feature_log after insert or update on feature for each row execute function log_feature();

create or replace function next_name(p_ws uuid, p_type text, p_pit text) returns text
language plpgsql security definer set search_path = public as $$
declare v int; v_prefix text;
begin
  insert into name_seq(workspace_id, type_code, pit, last) values (p_ws, p_type, coalesce(p_pit, ''), 1)
  on conflict (workspace_id, type_code, pit) do update set last = name_seq.last + 1
  returning last into v;
  select prefix into v_prefix from feature_type where code = p_type;
  return v_prefix || '-' || lpad(v::text, 2, '0');
end $$;

-- Upload rows from a device. Last edit wins by updated_at; deletes are soft.
-- Returns [{id, status: applied|stale|denied, row}].
create or replace function upsert_features(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me member; r jsonb; cur feature; out jsonb := '[]'; v_type text; v_pit text; v_at timestamptz; res feature;
begin
  me := current_member();
  if me.id is null then raise exception 'NOT_MEMBER'; end if;
  update device set last_seen = now() where user_id = auth.uid();
  for r in select * from jsonb_array_elements(p_rows) loop
   begin -- one malformed row is refused alone, the rest of the batch still applies
    select * into cur from feature where id = (r->>'id')::uuid;
    v_at := coalesce((r->>'updated_at')::timestamptz, now());
    if cur.id is null then
      v_type := r->>'type_code'; v_pit := r->>'pit';
      if not can_write(v_type) or (me.pits is not null and not (v_pit = any(me.pits))) then
        out := out || jsonb_build_object('id', r->>'id', 'status', 'denied', 'row', null); continue;
      end if;
      insert into feature(id, workspace_id, type_code, name, name_locked, pit, geom, z, attrs, note,
                          created_by, updated_by, updated_at, deleted)
      values ((r->>'id')::uuid, me.workspace_id, v_type,
              case when coalesce((r->>'name_locked')::boolean, false) and coalesce(r->>'name', '') <> ''
                   then r->>'name' else next_name(me.workspace_id, v_type, v_pit) end,
              coalesce((r->>'name_locked')::boolean, false) and coalesce(r->>'name', '') <> '',
              v_pit, r->'geom', (r->>'z')::numeric, coalesce(r->'attrs', '{}'), coalesce(r->>'note', ''),
              me.id, me.id, v_at, coalesce((r->>'deleted')::boolean, false))
      returning * into res;
      out := out || jsonb_build_object('id', res.id, 'status', 'applied', 'row', to_jsonb(res));
    elsif cur.workspace_id <> me.workspace_id
       or not ((cur.created_by = me.id and can_write(cur.type_code)) or me.role in ('admin','supervisor'))
       or (me.pits is not null and not (cur.pit = any(me.pits) and coalesce(r->>'pit', cur.pit) = any(me.pits))) then
      out := out || jsonb_build_object('id', cur.id, 'status', 'denied', 'row', null);
    elsif v_at < cur.updated_at then
      out := out || jsonb_build_object('id', cur.id, 'status', 'stale', 'row', to_jsonb(cur));
    else
      -- a wrong type can be corrected to one of the same shape this member may fill in; an automatic name follows type and pit
      v_pit := coalesce(r->>'pit', cur.pit);
      v_type := case when can_write(r->>'type_code') and exists (select 1 from feature_type a join feature_type b on a.kind = b.kind where a.code = r->>'type_code' and b.code = cur.type_code)
                     then r->>'type_code' else cur.type_code end;
      update feature set type_code = v_type,
        name = case when coalesce((r->>'name_locked')::boolean, false) and coalesce(r->>'name', '') <> '' then r->>'name'
                    when not cur.name_locked and (v_type <> cur.type_code or v_pit is distinct from cur.pit) then next_name(me.workspace_id, v_type, v_pit) else name end,
        name_locked = name_locked or (coalesce((r->>'name_locked')::boolean, false) and coalesce(r->>'name', '') <> ''),
        pit = v_pit, geom = coalesce(r->'geom', geom), z = (r->>'z')::numeric,
        attrs = coalesce(r->'attrs', attrs), note = coalesce(r->>'note', note),
        deleted = coalesce((r->>'deleted')::boolean, deleted), updated_by = me.id, updated_at = v_at, synced_at = now()
      where id = cur.id returning * into res;
      out := out || jsonb_build_object('id', res.id, 'status', 'applied', 'row', to_jsonb(res));
    end if;
   exception when others then
    out := out || jsonb_build_object('id', r->>'id', 'status', 'denied', 'row', null, 'error', sqlerrm);
   end;
  end loop;
  return out;
end $$;

create or replace function restore_feature(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  update feature set deleted = false, updated_at = now(), synced_at = now(), updated_by = (current_member()).id
   where id = p_id and workspace_id = (current_member()).workspace_id;
end $$;

-- phones keep a local copy; members cannot read deleted rows, so they learn about deletions through ids only
create or replace function deleted_since(p_since timestamptz) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if current_member() is null then raise exception 'NOT_MEMBER'; end if;
  return query select id from feature
   where workspace_id = (current_member()).workspace_id and deleted and synced_at > p_since;
end $$;

alter table feature enable row level security;
alter table name_seq enable row level security;
alter table history enable row level security;
drop policy if exists feature_read on feature;
create policy feature_read on feature for select to authenticated using (
  workspace_id = (current_member()).workspace_id
  and can_view(type_code)
  and ((current_member()).pits is null or pit = any((current_member()).pits))
  and (not deleted or is_admin()));
drop policy if exists history_read on history;
create policy history_read on history for select to authenticated
  using (is_admin() and workspace_id = (current_member()).workspace_id);
revoke all on feature, name_seq, history from anon, authenticated;
grant select on feature, history to authenticated;

-- ---------- explicit grants ----------
-- Newer Supabase projects may not expose new tables and functions automatically, so grant what the app needs.
grant usage on schema public to authenticated, service_role;
grant select on workspace, member, access_code, device, feature_type, member_permission, feature, history to service_role;
grant execute on function current_member(), is_admin(), me(), norm_code(text), fmt_code(text),
  create_workspace(text, text), create_member(text, text, text[]), update_member(uuid, text, text, text[], boolean),
  issue_code(uuid, text), revoke_code(text), redeem_code(text, text, text), default_perm(text, text, boolean), perm(text, boolean),
  can_view(text), can_write(text), set_permission(uuid, text, boolean, boolean), my_types(),
  next_name(uuid, text, text), upsert_features(jsonb), restore_feature(uuid), deleted_since(timestamptz) to authenticated;

-- Tahap 2c: EOM surfaces and mine designs. The admin uploads one file per item to the private Storage bucket
-- "surfaces" at <workspace_id>/<surface id>.<bin|json>; every member of the workspace downloads the active ones.
create table if not exists surface (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspace(id) on delete cascade,
  kind text not null,
  name text not null,
  meta jsonb not null default '{}',
  active boolean not null default false,
  created_at timestamptz not null default now()
);
alter table surface drop constraint if exists surface_kind_check;
alter table surface add constraint surface_kind_check check (kind in ('eom', 'design', 'pdf', 'final')); -- pdf: monthly map, the admin keeps the latest 3; final: final or yearly design
alter table surface enable row level security;
drop policy if exists surface_read on surface;
create policy surface_read on surface for select to authenticated using (workspace_id = (current_member()).workspace_id);
drop policy if exists surface_delete on surface;
create policy surface_delete on surface for delete to authenticated using (is_admin() and workspace_id = (current_member()).workspace_id);
grant select, delete on surface to authenticated;

-- new row stays inactive until its file is uploaded; activate_surface then retires the older one of that kind
create or replace function add_surface(p_kind text, p_name text, p_meta jsonb) returns surface
language plpgsql security definer set search_path = public as $$
declare r surface;
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  insert into surface(workspace_id, kind, name, meta) values ((current_member()).workspace_id, p_kind, p_name, coalesce(p_meta, '{}'))
  returning * into r;
  return r;
end $$;
create or replace function activate_surface(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r surface;
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  select * into r from surface where id = p_id and workspace_id = (current_member()).workspace_id;
  if r.id is null then raise exception 'Tidak ditemukan'; end if;
  if r.kind <> 'eom' then update surface set active = true where id = p_id; -- several stay available (3 months of maps and designs, pruned by the admin page; final designs per pit)
  else update surface set active = (id = p_id) where workspace_id = r.workspace_id and kind = r.kind; end if;
end $$;
grant execute on function add_surface(text, text, jsonb), activate_surface(uuid) to authenticated;

insert into storage.buckets (id, name, public) values ('surfaces', 'surfaces', false) on conflict (id) do nothing;
drop policy if exists surfaces_read on storage.objects;
create policy surfaces_read on storage.objects for select to authenticated
  using (bucket_id = 'surfaces' and (storage.foldername(name))[1] = (current_member()).workspace_id::text);
drop policy if exists surfaces_insert on storage.objects;
create policy surfaces_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'surfaces' and is_admin() and (storage.foldername(name))[1] = (current_member()).workspace_id::text);
drop policy if exists surfaces_delete on storage.objects;
create policy surfaces_delete on storage.objects for delete to authenticated
  using (bucket_id = 'surfaces' and is_admin() and (storage.foldername(name))[1] = (current_member()).workspace_id::text);

-- Tahap 3a: instruments (GWL piezometer, drainhole, crack meter). Special types; readings one per instrument per day.
alter table feature_type drop constraint if exists feature_type_kind_check;
alter table feature_type add constraint feature_type_kind_check check (kind in ('titik','garis','instrumen'));
insert into feature_type(code, label, kind, category, prefix, sort, fields) values
 ('gwl','GWL piezometer','instrumen','khusus','NGP',20,'[]'),
 ('drainhole','Debit drainhole','instrumen','khusus','NGD',21,'[]'),
 ('crack','Crack meter','instrumen','khusus','CM',22,'[]')
on conflict (code) do nothing;

create table if not exists instrument (
  workspace_id uuid not null references workspace(id) on delete cascade,
  id text not null,                     -- the owner's ID, e.g. NGP_25_07
  kind text not null check (kind in ('gwl','drainhole','crack')),
  pit text, e double precision, n double precision, z double precision,
  location text,
  active boolean not null default true,
  limits jsonb not null default '{}',   -- crack: {"rate":[waspada,siaga,awas] cm/day, "total":[...] cm}
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id)
);
create table if not exists reading (
  workspace_id uuid not null,
  instrument_id text not null,
  date date not null,
  vals jsonb not null default '{}',     -- gwl {depth}, drainhole {debit}, crack {h, v}
  member_id uuid references member(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, instrument_id, date),
  foreign key (workspace_id, instrument_id) references instrument(workspace_id, id) on delete cascade on update cascade
);
create table if not exists rainfall (
  workspace_id uuid not null references workspace(id) on delete cascade,
  pit text not null,
  date date not null,
  mm double precision, hours double precision,
  member_id uuid references member(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, pit, date)
);

create or replace function pit_ok(p_pit text) returns boolean language sql stable as
  $$ select (current_member()).pits is null or p_pit = any((current_member()).pits) $$;

alter table instrument enable row level security;
alter table reading enable row level security;
alter table rainfall enable row level security;
drop policy if exists instrument_read on instrument;
create policy instrument_read on instrument for select to authenticated
  using (workspace_id = (current_member()).workspace_id and can_view(kind) and pit_ok(pit));
drop policy if exists reading_read on reading;
create policy reading_read on reading for select to authenticated
  using (exists (select 1 from instrument i where i.workspace_id = reading.workspace_id and i.id = reading.instrument_id
                 and i.workspace_id = (current_member()).workspace_id and can_view(i.kind) and pit_ok(i.pit)));
drop policy if exists rainfall_read on rainfall;
create policy rainfall_read on rainfall for select to authenticated
  using (workspace_id = (current_member()).workspace_id and (can_view('gwl') or can_view('drainhole')) and pit_ok(pit));
grant select on instrument, reading, rainfall to authenticated;

create or replace function save_instrument(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  insert into instrument(workspace_id, id, kind, pit, e, n, z, location, active, limits, updated_at)
  values ((current_member()).workspace_id, p->>'id', p->>'kind', p->>'pit', (p->>'e')::float8, (p->>'n')::float8, (p->>'z')::float8,
          p->>'location', coalesce((p->>'active')::boolean, true), coalesce(p->'limits', '{}'), now())
  on conflict (workspace_id, id) do update set kind = excluded.kind, pit = excluded.pit, e = excluded.e, n = excluded.n, z = excluded.z,
    location = excluded.location, active = excluded.active, limits = excluded.limits, updated_at = now();
end $$;
-- Field members add instruments themselves: the tick for that kind is enough, no admin first.
alter table instrument add column if not exists created_by uuid references member(id) on delete set null;
create or replace function add_instrument(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me member; old instrument; v_id text := btrim(coalesce(p->>'id', ''));
begin
  me := current_member();
  if me.id is null then raise exception 'NOT_MEMBER'; end if;
  if not coalesce(can_write(p->>'kind') and pit_ok(p->>'pit'), false) then raise exception 'Anda tidak boleh menambah instrumen ini'; end if;
  if v_id !~ '^[A-Za-z0-9][A-Za-z0-9 _./-]{0,39}$' then raise exception 'ID instrumen hanya huruf, angka, spasi, dan tanda _ . / -'; end if;
  select * into old from instrument where workspace_id = me.workspace_id and upper(id) = upper(v_id);
  if old.id is not null then
    -- the same one sent twice (the answer got lost) is fine; anything else would hand old readings to another hole
    if old.created_by = me.id and old.id = v_id and old.kind = p->>'kind' and old.e is not distinct from (p->>'e')::float8 and old.n is not distinct from (p->>'n')::float8 then return; end if;
    raise exception 'ID % sudah dipakai', old.id;
  end if;
  insert into instrument(workspace_id, id, kind, pit, e, n, z, location, limits, created_by)
  values (me.workspace_id, v_id, p->>'kind', p->>'pit', (p->>'e')::float8, (p->>'n')::float8, (p->>'z')::float8, p->>'location', coalesce(p->'limits', '{}'), me.id);
end $$;
-- The one who added it, a supervisor or the admin corrects position and place; anyone else allowed to fill it in only adds what is still empty.
create or replace function fix_instrument(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me member; i instrument; own boolean;
begin
  me := current_member();
  select * into i from instrument where workspace_id = me.workspace_id and id = p->>'id' for update;
  if i.id is null or not can_write(i.kind) or not pit_ok(i.pit) then raise exception 'Anda tidak boleh mengubah instrumen %', p->>'id'; end if;
  own := me.role in ('admin', 'supervisor') or i.created_by is not distinct from me.id;
  update instrument set
    e = case when own then (p->>'e')::float8 else coalesce(i.e, (p->>'e')::float8) end,
    n = case when own then (p->>'n')::float8 else coalesce(i.n, (p->>'n')::float8) end,
    z = case when own then (p->>'z')::float8 else coalesce(i.z, (p->>'z')::float8) end,
    location = case when own then p->>'location' else coalesce(nullif(i.location, ''), p->>'location') end, updated_at = now()
  where workspace_id = i.workspace_id and id = i.id;
end $$;
-- In use or not (broken, blocked, mined out): its readings stay. The same people as those who may correct its position.
create or replace function set_instrument_active(p_id text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me member; i instrument;
begin
  me := current_member();
  select * into i from instrument where workspace_id = me.workspace_id and id = p_id;
  if i.id is null or not can_write(i.kind) or not pit_ok(i.pit) or not (me.role in ('admin', 'supervisor') or i.created_by is not distinct from me.id) then
    raise exception 'Hanya pembuatnya, supervisor, atau admin yang boleh mengubah status %', p_id; end if;
  update instrument set active = coalesce(p_active, true), updated_at = now() where workspace_id = i.workspace_id and id = i.id;
end $$;
-- The admin, or the one who added it as long as nobody else has read it.
create or replace function delete_instrument(p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare me member; i instrument;
begin
  me := current_member();
  select * into i from instrument where workspace_id = me.workspace_id and id = p_id;
  if not is_admin() then
    if i.created_by is distinct from me.id or not can_write(i.kind) then raise exception 'Hanya admin atau pembuatnya yang boleh menghapus instrumen ini'; end if;
    if exists (select 1 from reading r where r.workspace_id = i.workspace_id and r.instrument_id = i.id and r.member_id is distinct from me.id) then
      raise exception 'Sudah ada bacaan orang lain di %. Minta admin untuk menghapus.', i.id; end if;
  end if;
  delete from instrument where workspace_id = i.workspace_id and id = i.id;
end $$;
create or replace function save_readings(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; i instrument; n int := 0;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    select * into i from instrument where workspace_id = (current_member()).workspace_id and id = r->>'instrument_id';
    if i.id is null or not can_write(i.kind) or not pit_ok(i.pit) then
      raise exception 'Anda tidak boleh mengisi instrumen %', r->>'instrument_id';
    end if;
    insert into reading(workspace_id, instrument_id, date, vals, member_id, updated_at)
    values (i.workspace_id, i.id, (r->>'date')::date, coalesce(r->'vals', '{}'), (current_member()).id, coalesce((r->>'updated_at')::timestamptz, now()))
    on conflict (workspace_id, instrument_id, date) do update set vals = excluded.vals, member_id = excluded.member_id, updated_at = excluded.updated_at
      where reading.updated_at <= excluded.updated_at;
    n := n + 1;
  end loop;
  return n;
end $$;
create or replace function delete_reading(p_instrument text, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare i instrument;
begin
  select * into i from instrument where workspace_id = (current_member()).workspace_id and id = p_instrument;
  if i.id is null or not can_write(i.kind) or not pit_ok(i.pit) then raise exception 'Anda tidak boleh mengubah instrumen %', p_instrument; end if;
  delete from reading where workspace_id = i.workspace_id and instrument_id = i.id and date = p_date;
end $$;
create or replace function save_rainfall(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    if not (can_write('gwl') or can_write('drainhole')) or not pit_ok(r->>'pit') then raise exception 'Anda tidak boleh mengisi curah hujan'; end if;
    insert into rainfall(workspace_id, pit, date, mm, hours, member_id, updated_at)
    values ((current_member()).workspace_id, r->>'pit', (r->>'date')::date, (r->>'mm')::float8, (r->>'hours')::float8, (current_member()).id,
            coalesce((r->>'updated_at')::timestamptz, now()))
    on conflict (workspace_id, pit, date) do update set mm = excluded.mm, hours = excluded.hours, member_id = excluded.member_id, updated_at = excluded.updated_at
      where rainfall.updated_at <= excluded.updated_at;
    n := n + 1;
  end loop;
  return n;
end $$;
grant select on instrument, reading, rainfall to service_role; -- weekly backup
grant execute on function pit_ok(text), save_instrument(jsonb), add_instrument(jsonb), fix_instrument(jsonb), set_instrument_active(text, boolean), delete_instrument(text), save_readings(jsonb), delete_reading(text, date), save_rainfall(jsonb) to authenticated;

-- Tahap 4: satellite basemap key (Esri). Members read it through ws_read; only the admin sets it. '' clears it.
alter table workspace add column if not exists basemap_key text;
create or replace function set_basemap_key(p_key text) returns void
language plpgsql security definer set search_path = public as $$
declare k text := nullif(btrim(coalesce(p_key, '')), '');
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  if k is not null and (k !~ '^[A-Za-z0-9._-]+$' or length(k) not between 10 and 1000) then raise exception 'Key tidak valid'; end if;
  update workspace set basemap_key = k where id = (current_member()).workspace_id;
end $$;
revoke execute on function set_basemap_key(text) from public, anon;
grant execute on function set_basemap_key(text) to authenticated;

-- Photos of urgent points and lines (28 Dec 2026): a private bucket, one folder per point, <workspace>/<feature>/<taken, ms>-<photo>.jpg.
-- Whoever sees the point sees its photos; whoever may write its type may add them. Taken away by the phone that sent them, a supervisor or the admin.
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'] where id = 'photos';
drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and exists (select 1 from feature f where f.id = ((storage.foldername(objects.name))[2])::uuid and f.workspace_id::text = (storage.foldername(objects.name))[1])); -- objects.name: feature has a name too. The rules of feature apply inside, so only what this member may see
drop policy if exists photos_insert on storage.objects;
create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9]{13}-[0-9a-f-]{36}\.jpg$'
    and exists (select 1 from feature f where f.id = ((storage.foldername(objects.name))[2])::uuid and f.workspace_id::text = (storage.foldername(objects.name))[1] and not f.deleted and can_write(f.type_code)));
drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (current_member()).workspace_id::text and (owner_id = auth.uid()::text or (current_member()).role in ('admin', 'supervisor')));
-- what is there, for one point or for everything this member may see (it runs with the member's own rights)
create or replace function server_photos(p_feature uuid default null) returns table (name text, size bigint, at timestamptz)
language sql stable set search_path = public as $$
  select o.name, coalesce((o.metadata->>'size')::bigint, 0), o.created_at from storage.objects o
   where o.bucket_id = 'photos' and (p_feature is null or (storage.foldername(o.name))[2] = p_feature::text) order by o.name
$$;
revoke execute on function server_photos(uuid) from public, anon;
grant execute on function server_photos(uuid) to authenticated;
