# Tahap 1: Server, Kode Akses, Admin, Sinkron, Halaman Data — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Supabase backend plus a static web app where the admin creates members and access codes, members sign in with a code and record points that sync, and the office browses and exports points and lines.

**Architecture:** All rules live in Postgres (`supabase/schema.sql`): tables, row level security, and SECURITY DEFINER functions called over RPC. Members sign in anonymously and bind the session to a member by redeeming a code; the admin signs in with email and password. The web app is vanilla ES modules with no build step, talking to the server only through one `api` object, which has a Supabase implementation and an in-memory implementation used by tests and the offline demo.

**Tech Stack:** Supabase (Postgres, Auth, RPC), supabase-js 2.120.1 UMD (vendored), SheetJS 0.18.5 and JSZip (vendored, copied from the rockmass repo), node:test, PGlite 0.6.3 (Postgres in WASM, dev only, for SQL and RLS tests), proj4 (dev only, cross-check), Python Playwright for E2E, GitHub Pages and GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-18-aplikasi-peta-geotek-design.md` (sections 2, 4, 6, 7 "Tahap 1", 8, 9 for points and lines, 10, 12).

## Global Constraints

- Coordinates: UTM zone 50N WGS84 (EPSG:32650), stored as Easting/Northing in metres.
- Android without Google services: no Google SDKs, no FCM, no Google Maps.
- Photos are never sent to the server.
- Server: Supabase Free plan (500 MB database, 1 GB storage, 5 GB egress, paused after 1 week inactive, no backups).
- UI language: Indonesian. Style follows the mockup: neutral greys, accent `#1f5ed8`, dark `#15181d`, Inter; no cream, dark green or orange theme, no "·" or "—" in UI copy.
- Offline first: every write lands locally before it goes to the server.
- Access code format `XXX-XXXX-XXXX`: workspace prefix of 3 letters, then 8 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- Auto names `<prefix>-<n>` with at least two digits (F-03), per workspace, type and pit, unless the user typed a name.
- Conflicts: last edit wins per record by `updated_at`; deletes are soft.
- Roles: `admin`, `supervisor`, `anggota`, `tamu`, `kantor`.
- The rockmass repo and app are not touched in this plan.

## Review Focus

1. A device offline for days uploads an edit to a point someone else changed later: the server keeps the newer one, the device replaces its copy and tells the user (tests in Task 3 and Task 4).
2. An admin revokes a code while that device still has unsent points: uploads stop with "Kode dinonaktifkan admin", the unsent points stay on the device (test in Task 4).
3. Two devices create a point of the same type in the same pit while offline: both get distinct auto names when they sync (test in Task 3).
4. A member limited to Pit Utara queries the API directly: no Selatan rows come back, enforced by RLS, not by the UI (test in Task 3).
5. A code typed as `gam 7k3p q9xd` or without dashes is accepted (test in Task 1).

---

## File Structure

```
supabase/schema.sql            tables, functions, RLS, triggers, seed (run once in the Supabase SQL editor)
tests/db/pg.mjs                PGlite harness: auth stub, roles, loads schema.sql, actAs()
tests/db/*.test.mjs            SQL and RLS tests
web/index.html                 shell and router
web/js/config.js               SUPABASE_URL, SUPABASE_ANON_KEY (empty = demo mode)
web/js/api.js                  makeApi(): chooses supabase or memory implementation
web/js/supabase-api.js         api over supabase-js
web/js/memory-api.js           api in memory, same rules as schema.sql for the paths the UI uses
web/js/utm.js                  WGS84 <-> UTM 50N
web/js/sync.js                 outbox
web/js/export.js               Excel sheets, CSV, KML for points and lines
web/js/views/{kode,catat,admin,data}.js
web/css/app.css
web/vendor/{supabase.js,xlsx.full.min.js,jszip.min.js}
scripts/backup.mjs             weekly backup and keep-alive
.github/workflows/{pages.yml,backup.yml}
tests/*.test.mjs, tests/e2e_*.py
README.md                      setup guide in Indonesian
```

`package.json`: `"type": "module"`, script `"test": "node --test tests/*.test.mjs tests/db/*.test.mjs"`, devDependencies `@electric-sql/pglite@0.6.3`, `proj4`. `web/vendor/package.json` = `{"type":"commonjs"}` as in rockmass.

---

### Task 1: Workspace, members, access codes

**Files:**
- Create: `supabase/schema.sql` (first part), `tests/db/pg.mjs`, `tests/db/access.test.mjs`, `package.json`

**Interfaces:**
- Produces (SQL):
  - tables `workspace(id uuid, name, prefix char(3), created_at)`, `member(id uuid, workspace_id, user_id uuid null, name, role, pits text[] null, active bool)`, `access_code(code_norm text pk, workspace_id, member_id, active, created_at, revoked_at)`, `device(user_id uuid pk, member_id, code_norm, name, last_seen)`
  - `create_workspace(p_name text, p_prefix text) returns uuid` — caller must be a non-anonymous user; creates the workspace and an `admin` member with `user_id = auth.uid()`
  - `create_member(p_name text, p_role text, p_pits text[]) returns uuid` — admin only
  - `issue_code(p_member uuid) returns text` — admin only; returns the formatted code `PFX-XXXX-XXXX`
  - `revoke_code(p_code text) returns void` — admin only
  - `redeem_code(p_code text, p_device_name text) returns jsonb` — `{member_id, workspace_id, name, role}`; binds `auth.uid()` to the member through `device`
  - `current_member() returns member` — via `member.user_id` or via `device` joined to an active `access_code` and active member; null otherwise
  - `norm_code(p text) returns text` — upper case, letters and digits only
- Produces (JS): `tests/db/pg.mjs` exports `async function freshDb(): PGlite` (auth stub with `auth.uid()` reading `request.jwt.claim.sub` and `auth.jwt()` returning `{is_anonymous}` from `request.jwt.claim.is_anonymous`, roles `anon` and `authenticated`, then `schema.sql`) and `async function actAs(db, uid, {anonymous=false}={})`.

- [ ] **Step 1: Write the failing tests** in `tests/db/access.test.mjs`:
  - `admin creates workspace and becomes admin member`: after `create_workspace('GAM Geotek','GAM')` as a non-anonymous uid, `current_member().role === 'admin'`.
  - `anonymous user cannot create a workspace`: raises.
  - `issued code has the pinned format`: matches `/^GAM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/`.
  - `redeem accepts sloppy input`: code `GAM-7K3P-Q9XD` redeemed as `'gam 7k3p q9xd'` and as `'GAM7K3PQ9XD'` both return the member (Review Focus 5).
  - `revoked code loses access`: after `revoke_code`, the device's `current_member()` is null.
  - `non-admin cannot issue codes`: `issue_code` as an anggota raises.
  - `members of another workspace are invisible`: `select * from member` as workspace B's admin returns no workspace A rows.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL (schema missing).
- [ ] **Step 3: Implement** the tables, functions and RLS above in `supabase/schema.sql`. Functions that cross RLS are `SECURITY DEFINER` with `set search_path = public`. `member` select policy: same workspace as `current_member()`.
- [ ] **Step 4: Run** `npm test` — Expected: all access tests PASS.
- [ ] **Step 5: Commit** `git add supabase tests/db package.json && git commit -m "db: workspace, members, access codes"`

### Task 2: Point and line types, permissions

**Files:**
- Modify: `supabase/schema.sql`
- Test: `tests/db/permissions.test.mjs`

**Interfaces:**
- Consumes: Task 1 tables and `current_member()`.
- Produces:
  - `feature_type(code text pk, label, kind in ('titik','garis'), category in ('dasar','khusus'), prefix text, fields jsonb)` seeded with:
    `pengamatan/Pengamatan/titik/dasar/P`, `failure/Lokasi failure/titik/dasar/F`, `tension_crack/Tension crack/titik/dasar/T`, `rembesan/Rembesan air/titik/dasar/R`, `culvert/Sumbatan culvert/titik/dasar/C`, `foto/Foto saja/titik/dasar/FT`, `lain/Jenis lain/titik/dasar/L`, `rockmass/Rock mass/titik/khusus/ST`, `material/Material good/bad/titik/khusus/M`, `line_crack/Line crack/garis/dasar/LC`, `track/Track jalan/garis/dasar/TR`, `batas/Batas area/garis/dasar/BA`, `garis_lain/Garis lain/garis/dasar/GL`. `fields` holds the spec section 8 form fields as `[{key,label,type:'text'|'number'|'choice',options?,unit?}]`.
  - `member_permission(member_id, type_code, can_view, can_write)` overrides.
  - Defaults: admin and supervisor view+write all; anggota view+write `dasar`, nothing `khusus`; tamu and kantor view all permitted `dasar`, write nothing.
  - `can_view(p_type text) returns bool`, `can_write(p_type text) returns bool` (override first, else default).
  - `set_permission(p_member uuid, p_type text, p_view bool, p_write bool) returns void` — admin only.
  - `my_types() returns setof feature_type` — types the caller can view, with a `can_write` column.
- [ ] **Step 1: Write the failing tests**: anggota `can_write('failure')` true and `can_view('rockmass')` false; after `set_permission(anggota,'rockmass',true,true)` both true; tamu `can_write('pengamatan')` false; kantor `can_view('pengamatan')` true; `set_permission` as supervisor raises; `my_types()` for anggota lists 11 types.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement** in `schema.sql`.
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "db: types and permissions"`

### Task 3: Features, auto names, last-edit-wins, history

**Files:**
- Modify: `supabase/schema.sql`
- Test: `tests/db/features.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `feature(id uuid pk, workspace_id, type_code, name text, name_locked bool, pit text, geom jsonb, z numeric null, attrs jsonb, note text, created_by uuid, created_at timestamptz, updated_by uuid, updated_at timestamptz, deleted bool default false)`; `geom` is `{"type":"Point","coordinates":[e,n]}` or `{"type":"LineString","coordinates":[[e,n],...]}` in UTM 50N.
  - `name_seq(workspace_id, type_code, pit, last int, primary key(workspace_id,type_code,pit))`.
  - `upsert_features(p_rows jsonb) returns jsonb` — array of `{id, status:'applied'|'stale'|'denied', row}`. Per row: insert if new and `can_write`; on existing row apply only if incoming `updated_at >= stored updated_at` and (owner with `can_write`, or role admin/supervisor), else `stale` with the stored row; `name` null or not `name_locked` on insert gets `<prefix>-<lpad(n,2)>` from `name_seq` under a row lock.
  - `history(id bigserial, feature_id, action in ('insert','update','delete','restore'), before jsonb, by_member uuid, at timestamptz)` filled by a trigger; `delete` = update setting `deleted = true`.
  - `restore_feature(p_id uuid) returns void` — admin only.
  - `upsert_features` also sets `device.last_seen = now()` for the caller's device.
  - Lines (`LineString`) go through the same function; drawing them in the UI comes with the map in Tahap 2.
  - RLS select on `feature`: same workspace, `can_view(type_code)`, `pit` in `current_member().pits` when that is not null, `deleted = false` unless admin. No direct insert or update grants: writes go through `upsert_features`.
- [ ] **Step 1: Write the failing tests**:
  - `insert gives auto name`: first failure in pit Utara is `F-01`, second `F-02`, first in Selatan `F-01`.
  - `typed name is kept`: row with `name:'F-Longsor A', name_locked:true` keeps it.
  - `concurrent offline creates get distinct names`: two rows from two devices in one call and in two calls, same type and pit, names differ (Review Focus 3).
  - `stale edit is rejected`: stored `updated_at` 10:00, incoming 09:00 → `status:'stale'` and `row.updated_at` is 10:00 (Review Focus 1).
  - `anggota cannot edit someone else's point`: → `denied`; supervisor can → `applied`.
  - `pit limit is enforced by RLS`: member with `pits={'Utara'}` selecting all features gets only Utara rows (Review Focus 4).
  - `soft delete hides and logs`: deleted row invisible to anggota, visible to admin, `history` has `delete` with `before`; `restore_feature` brings it back.
  - `khusus type without permission is denied`: anggota upserting `rockmass` → `denied`.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement** in `schema.sql`.
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "db: features, names, sync rules, history"`

### Task 4: Web core: UTM, api, outbox

**Files:**
- Create: `web/js/utm.js`, `web/js/api.js`, `web/js/supabase-api.js`, `web/js/memory-api.js`, `web/js/sync.js`, `web/js/config.js`, `web/vendor/*`
- Test: `tests/utm.test.mjs`, `tests/sync.test.mjs`, `tests/memory_api.test.mjs`

**Interfaces:**
- Consumes: SQL function names from Tasks 1 to 3.
- Produces:
  - `toUtm50(lat:number, lon:number) -> {e:number, n:number}` and `fromUtm50(e, n) -> {lat, lon}` (northern hemisphere, Krüger series).
  - `makeApi(config) -> Api`: memory implementation when `config.SUPABASE_URL` is empty or the URL has `?api=memory`.
  - `Api` methods (all async): `redeem(code, deviceName) -> Me`, `signInAdmin(email, password) -> Me`, `signOut()`, `me() -> Me|null`, `myTypes() -> Type[]`, `upsertFeatures(rows) -> Result[]`, `features({pit?, type?, from?, to?, includeDeleted?}) -> Feature[]`, `members() -> Member[]`, `createMember(name, role, pits) -> id`, `issueCode(memberId) -> code`, `revokeCode(code)`, `codes() -> {code, member_id, active, devices:{name,last_seen}[]}[]`, `permissions() -> {member_id,type_code,can_view,can_write}[]`, `setPermission(memberId, type, view, write)`, `history(featureId) -> History[]`, `restore(id)`. `Me = {member_id, workspace_id, name, role, pits}`. Errors: `Error` with `.code` `'revoked' | 'offline' | 'denied'`.
  - `createOutbox(storage:{get(k),set(k,v)}, api) -> {add(row), pending() -> Row[], flush() -> {applied:number, stale:Row[], error?:'revoked'|'offline'}}`. `add` stamps `updated_at = new Date().toISOString()` and an `id` (`crypto.randomUUID()`) when missing.
- [ ] **Step 1: Write the failing tests**:
  - `utm`: `toUtm50(0, 117)` → `{e:500000, n:0}` within 0.001 m; three points around Sangkulirang (`[0.85,117.6]`, `[1.2,118.1]`, `[0.5,117.0]`) match proj4 `EPSG:4326 → +proj=utm +zone=50 +datum=WGS84` within 0.01 m; `fromUtm50(toUtm50(p))` returns `p` within 1e-7 degrees.
  - `sync`: `flush` removes applied rows; a `stale` result removes the row and returns the server row in `stale`; an api throwing `code:'revoked'` keeps every pending row and returns `error:'revoked'` (Review Focus 2); `code:'offline'` keeps rows and returns `error:'offline'`; rows survive re-creating the outbox from the same storage.
  - `memory api`: the redeem, name sequence and stale rules from Tasks 1 and 3 hold for the same inputs (`redeem('gam 7k3p q9xd')`, `F-01` then `F-02`, stale at 09:00 vs 10:00).
- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement.** `supabase-api.js` uses `supabase.auth.signInAnonymously()` then `rpc('redeem_code')` for members, `signInWithPassword` for the admin, `rpc(...)` for every function and `from('feature').select()` for reads; network failures map to `'offline'`, a null `current_member()` to `'revoked'`. Vendor `supabase.js` from `@supabase/supabase-js@2.120.1/dist/umd/supabase.js`; copy `xlsx.full.min.js` and `jszip.min.js` and `vendor/package.json` from `/home/claude/rockmass-app/vendor`.
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git add web tests && git commit -m "web: utm, api, outbox"`

### Task 5: Member screens: enter code, record a point

**Files:**
- Create: `web/index.html`, `web/css/app.css`, `web/js/app.js`, `web/js/views/kode.js`, `web/js/views/catat.js`
- Test: `tests/e2e_member.py`

**Interfaces:**
- Consumes: `makeApi`, `createOutbox`, `toUtm50`.
- Produces: routes `#/kode`, `#/catat`, `#/titik` (my points with sync status). `app.js` exports nothing; it starts the router and flushes the outbox on `online` events and every 60 s.

Screens follow the mockup "Masuk dengan kode (HP)" and the form style of "Isi titik (HP)". `#/catat`: type chooser from `myTypes()` where `can_write` (kind `titik` only in this stage), pit select (Utara, Selatan), location from `navigator.geolocation` converted with `toUtm50`, editable E and N fields, the type's `fields`, note, Simpan. Copy: "Masuk dengan kode tim", "Hubungkan", "Ambil lokasi", "GPS tidak tersedia, isi E dan N manual", "Simpan titik", "Belum terkirim", "Terkirim", "Kode dinonaktifkan admin".

- [ ] **Step 1: Write the failing E2E** `tests/e2e_member.py` against `web/?api=memory` at 412×915: redeem `gam 7k3p q9xd` (memory api seeded with that code) → lands on `#/catat`; with geolocation granted at lat 0.85 lon 117.6 the E field shows the proj4 value rounded to 0.1 m; with geolocation denied the message "GPS tidak tersedia, isi E dan N manual" shows and manual E/N save works; saving a Lokasi failure in Utara twice lists `F-01` and `F-02` on `#/titik` as "Terkirim"; with the memory api switched offline (`window.__memoryApi.offline = true`) a new point shows "Belum terkirim", and after going online it shows "Terkirim"; the type list contains no Rock mass for an anggota.
- [ ] **Step 2: Run** `python3 tests/e2e_member.py` — Expected: FAIL.
- [ ] **Step 3: Implement** the views.
- [ ] **Step 4: Run** `python3 tests/e2e_member.py` — Expected: `E2E MEMBER PASS`.
- [ ] **Step 5: Commit** `git commit -am "web: code sign-in and point recording"`

### Task 6: Admin screens

**Files:**
- Create: `web/js/views/admin.js`
- Modify: `web/js/app.js`, `web/css/app.css`
- Test: `tests/e2e_admin.py`

**Interfaces:**
- Consumes: `Api` admin methods.
- Produces: routes `#/admin` (Anggota dan kode), `#/admin/jenis` (Jenis titik dan garis), `#/admin/riwayat` (deleted points and restore), `#/masuk-admin` (email and password).

Layout follows the mockups "Panel admin (laptop)" and "Admin: peta dan jenis titik (laptop)": dark side menu, members table with code, role, pit access, devices with last sync, status, actions Buat kode baru, Nonaktifkan; the type matrix as checkboxes per member (view and write combined: checked = view and write for anggota, view only for tamu and kantor). Tables are plain `<table>`.

- [ ] **Step 1: Write the failing E2E** at 1366×768 on `?api=memory`: sign in as admin; create member "Anggota A" role anggota pits Utara; "Buat kode" shows a code matching the Global Constraints format; ticking Rock mass for Anggota A then signing in with that code in a second page shows Rock mass in its type list; "Nonaktifkan" on that code makes the second page show "Kode dinonaktifkan admin" on its next save; a point deleted by Anggota A appears under `#/admin/riwayat` and "Pulihkan" brings it back to `#/titik`.
- [ ] **Step 2: Run** `python3 tests/e2e_admin.py` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: `E2E ADMIN PASS`.
- [ ] **Step 5: Commit** `git commit -am "web: admin members, codes, permissions, history"`

### Task 7: Data page and exports

**Files:**
- Create: `web/js/export.js`, `web/js/views/data.js`
- Test: `tests/export.test.mjs`, `tests/e2e_data.py`

**Interfaces:**
- Consumes: `Api.features`, `Api.myTypes`, `fromUtm50`.
- Produces:
  - `featureSheets(features, types) -> {[sheetName]: object[]}` — one sheet per type label (max 31 chars); columns `Nama, Jenis, Pit, Easting, Northing, Z, Tanggal, Dibuat oleh, Catatan` then the type's `fields` labels; lines add `Panjang (m), Arah umum, Koordinat` (`E N; E N; ...`).
  - `toCsv(rows) -> string` (UTF-8 BOM, comma, quoted when needed).
  - `toKml(features, types) -> string` (Placemark per feature, Point or LineString, coordinates from `fromUtm50`).
  - `lineStats(coords) -> {length:number, bearing:number}` (length in metres, bearing of first to last point in degrees from north).
  - Route `#/data`: tabs Titik and Garis (instrument tabs come in Tahap 3; EOM and design upload in admin come in Tahap 2), filters Pit, Jenis, Tanggal dari and sampai, table, Unduh Excel, Unduh CSV, Unduh KML.
- [ ] **Step 1: Write the failing tests**: `featureSheets` puts two failures and one culvert into sheets "Lokasi failure" and "Sumbatan culvert" with the pinned column order; a line from `[0,0]` to `[30,40]` has `Panjang (m)` 50 and `Arah umum` 37 (degrees, rounded); `toCsv` quotes a note containing a comma; `toKml` of a point at E 500000 N 0 has coordinates `117,0`. E2E `tests/e2e_data.py` on `?api=memory` at 1366×768 as kantor: two seeded points show in the table, filter Pit Selatan hides the Utara one, Unduh Excel downloads a file whose workbook has the sheet "Lokasi failure".
- [ ] **Step 2: Run** `npm test` and `python3 tests/e2e_data.py` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS and `E2E DATA PASS`.
- [ ] **Step 5: Commit** `git commit -am "web: data page and exports"`

### Task 8: Backup and keep-alive

**Files:**
- Create: `scripts/backup.mjs`, `.github/workflows/backup.yml`
- Modify: `web/js/views/admin.js` (button "Unduh cadangan")
- Test: `tests/backup.test.mjs`

**Interfaces:**
- Consumes: `featureSheets` (Task 7).
- Produces: `buildBackup({workspace, members, codes, permissions, features, history}) -> Promise<Uint8Array>` — ZIP with `data.json` (all inputs) and `data.xlsx` (Task 7 sheets plus sheets Anggota and Riwayat; codes are written masked as `GAM-****-Q9XD`). `scripts/backup.mjs` reads `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` from env, reads every table, writes `backup-YYYY-MM-DD.zip`; with `--ping` it only runs one `select 1` style read.
- `backup.yml`: `schedule: cron "17 3 */3 * *"` runs `node scripts/backup.mjs --ping`; `cron "41 4 * * 0"` runs the full backup and uploads the ZIP with `actions/upload-artifact` (retention 90 days). Secrets `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.
- [ ] **Step 1: Write the failing test**: `buildBackup` on a memory dataset yields a ZIP with `data.json` round-tripping the input and `data.xlsx` containing sheets "Lokasi failure", "Anggota", "Riwayat", and no full code string anywhere in the ZIP.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement**; the admin button calls `buildBackup` in the browser with the admin's reads.
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "backup and keep-alive"`

### Task 9: Setup guide, deploy, live check

**Files:**
- Create: `README.md`, `.github/workflows/pages.yml`
- Modify: `web/js/views/kode.js` (banner when not configured)

**Interfaces:**
- Consumes: everything above.
- Produces: `README.md` in Indonesian with numbered steps the owner follows: create the Supabase project, open SQL editor and run `supabase/schema.sql`, Authentication → enable anonymous sign-ins, create the admin user with email and password, copy Project URL and anon key into `web/js/config.js`, create the GitHub repo and enable Pages, add the two secrets for backup, sign in to `#/masuk-admin` and create the workspace (prefix 3 letters). `pages.yml` publishes `web/`. When `config.js` is empty the app shows "Mode demo, belum terhubung ke server" and uses the memory api.

- [ ] **Step 1:** Run every suite: `npm test`, `python3 tests/e2e_member.py`, `python3 tests/e2e_admin.py`, `python3 tests/e2e_data.py` — Expected: all PASS.
- [ ] **Step 2:** Push the repo and confirm the Pages run succeeds (`gh api repos/<owner>/<repo>/actions/runs --jq '.workflow_runs[0].conclusion'` → `success`); the live page in demo mode passes a smoke run of `e2e_member.py` pointed at the live URL.
- [ ] **Step 3:** After the owner finishes the README steps and shares the Project URL and anon key: put them in `config.js`, push, then sign in with a test code on the live site, save one point, and see it on `#/data` from a second browser. Delete the test member afterwards.
- [ ] **Step 4: Commit** `git commit -am "docs: setup guide; deploy"`
