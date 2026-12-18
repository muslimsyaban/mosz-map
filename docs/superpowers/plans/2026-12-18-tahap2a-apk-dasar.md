# Tahap 2a: APK dasar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Android APK (and the same web app) whose home screen is a map showing the team's points and lines over a UTM grid with live GPS, with one + button for Titik, Garis (tap or walk) and Rekam track that keeps recording with the screen off, on Huawei too.

**Architecture:** Capacitor 7 wraps the existing `web/` folder unchanged; MapLibre GL draws the map from local GeoJSON only (no internet style). GPS goes through `web/js/gps.js`, which uses a small in-repo native plugin (`LocationManager` + foreground service, no Google services) inside the APK and `navigator.geolocation` in a browser. Track maths are pure JS in `web/js/track.js`. Saved lines and tracks go through the existing outbox and `upsert_features`, so the server needs no change.

**Tech Stack:** Capacitor 7.6 (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`), MapLibre GL JS 5.24 (vendored), Java for the plugin, GitHub Actions (JDK 21, Android SDK on `ubuntu-latest`), node:test, Python Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-aplikasi-peta-geotek-design.md` (sections 4, 7 Tahap 2, "Tahap 2 dipecah").

## Global Constraints

- No Google Play Services or Firebase anywhere in the Android build (Huawei has none). CI fails if `./gradlew :app:dependencies` mentions `com.google.android.gms` or `firebase`.
- Coordinates stored and shown as UTM 50N WGS84 (E/N); lat/lon only at the GPS boundary (`toUtm50`, `fromUtm50`).
- UI text in Indonesian. Visual style follows the mockup canvas, not a generic template.
- Offline first: every save goes to the outbox; the map works with no signal (no remote tiles, fonts or styles).
- Behaviour of the existing web pages (kode, catat, titik, data, admin) unchanged except the home route and catat prefill below.
- Tamu and kantor roles: map is view-only, no + button.
- Photos never leave the phone (no change in 2a).

## Review Focus

1. A GPS fix with accuracy worse than 30 m, or jitter while standing still, must not add distance or vertices (track.js tests pin this).
2. Android kills the WebView mid-track: fixes written by the service must survive, and reopening the app shows the running track with all points (gps.js adapter test with a fake plugin pins the read-from-offset path).
3. Location or notification permission refused: a clear Indonesian message, no crash, nothing recorded (E2E with permission denied).
4. Saving a line or track with no signal: it lands in the outbox as "Belum terkirim", like points (E2E offline).
5. Tamu/kantor open the map: features visible, no + button (E2E).

---

### Task 1: Capacitor shell and APK build in GitHub Actions

**Files:**
- Create: `capacitor.config.json`, `android/` (from `npx cap add android`), `.github/workflows/apk.yml`, `web/js/version.js`
- Modify: `package.json` (deps + `"cap": "cap sync android"`), `.gitignore` (`android/app/build`, `android/.gradle`, `node_modules`)

**Interfaces:**
- Produces: `web/js/version.js` exports `VERSION` (string, `'dev'` in repo; CI rewrites to the run number). Release asset `mosz-map.apk` on a GitHub Release tagged `v<run_number>`.

- [ ] **Step 1:** `capacitor.config.json` = `{ "appId": "id.mosz.map", "appName": "mosz map", "webDir": "web", "android": { "allowMixedContent": false } }`. Add deps `@capacitor/core@7.6.x`, `@capacitor/cli@7.6.x`, `@capacitor/android@7.6.x`; run `npx cap add android`; commit `android/`.
- [ ] **Step 2:** `apk.yml`: on push to `main` touching `web/**`, `android/**`, `capacitor.config.json`, and on `workflow_dispatch`. Steps: checkout, setup-node 22, setup-java 21 (temurin), `npm ci`, write `export const VERSION = '${{ github.run_number }}';` to `web/js/version.js`, `npx cap sync android`, gms/firebase dependency check (Global Constraints), `./gradlew assembleRelease` signed from secrets `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD` (alias `mosz`), falling back to `assembleDebug` with a warning in the log when the secret is absent, then `gh release create v<run_number> mosz-map.apk --latest`.
- [ ] **Step 3:** Signing key: generate a PKCS12 keystore here with `keytool` (alias `mosz`, 25 years). Try `gh secret set` for both secrets; if refused, hand the base64 file and password to the user to paste into GitHub secrets, and delete the local copy after they confirm. Ruling to ledger: a fixed key is needed so each new APK installs over the old one.
- [ ] **Step 4:** Push, run the workflow. Expected: green run, release `v<N>` with `mosz-map.apk`, dependency check prints no gms.
- [ ] **Step 5:** Commit.

### Task 2: Track maths

**Files:** Create `web/js/track.js`; Test `tests/track.test.mjs`

**Interfaces:**
- Produces: `createTrack(startedAt:number) -> state`, `addFix(state, {t, lat, lon, acc, alt}) -> boolean` (true if kept), `trackStats(state) -> {distance, movingMs, totalMs, ascent, descent, points, lastAlt}`, `trackLine(state) -> number[][]` (UTM `[e, n]`, simplified at 1 m).
- Rules: drop fixes with `acc > 30`; drop a fix closer than `max(3, acc/2)` m to the last kept fix; moving time counts a segment only if its speed ≥ 0.5 m/s and the gap ≤ 30 s (auto pause); ascent/descent use a 3 m hysteresis on `alt`; `trackLine` uses Douglas–Peucker with 1 m tolerance.

- [ ] **Step 1: failing tests** `tests/track.test.mjs`:
  - `inaccurate fix is ignored`: fix with `acc: 45` → `addFix` false, `points` 0.
  - `standing still adds no distance`: 20 fixes within 2 m of one spot, `acc: 5` → `distance < 1`, `points` 1.
  - `straight walk measures distance`: fixes every 10 s along 100 m north (via `fromUtm50`) → `distance` within 1 m of 100, `movingMs` 100 000 ± 10 000.
  - `long stop pauses moving time`: walk 50 m, stay 5 min, walk 50 m → `movingMs` < 120 000, `totalMs` ≥ 300 000.
  - `altitude noise below 3 m is not ascent`: alt alternating 100/102 → `ascent` 0; climb 100→120 → `ascent` 20 ± 1.
  - `line is simplified`: 50 collinear fixes → `trackLine` length 2.
- [ ] **Step 2:** `node --test tests/track.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** Implement `web/js/track.js` using `toUtm50`.
- [ ] **Step 4:** Run → PASS. Full `npm test` green.
- [ ] **Step 5:** Commit.

### Task 3: GPS that survives screen-off (native plugin + adapter)

**Files:**
- Create: `android/app/src/main/java/id/mosz/map/GpsPlugin.java`, `.../GpsService.java`, `web/js/gps.js`, `tests/gps.test.mjs`
- Modify: `android/app/src/main/java/id/mosz/map/MainActivity.java` (`registerPlugin(GpsPlugin.class)` before `super.onCreate`), `android/app/src/main/AndroidManifest.xml`

**Interfaces:**
- Native plugin `Gps` (Capacitor): `start({id}) -> {}` starts a foreground service (type `location`, ongoing notification "mosz map merekam track") that listens to `LocationManager.GPS_PROVIDER` every 1 s / 0 m and appends one JSON line `{t,lat,lon,acc,alt}` per fix to `files/tracks/<id>.jsonl`; `stop() -> {}`; `read({id, from}) -> {fixes: Fix[], total: number}` (lines from index `from`); `status() -> {running: boolean, id: string|null}`; `batterySettings() -> {}` opens `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` for the app; permission alias `location` (+ `POST_NOTIFICATIONS` on Android 13+).
- Manifest: `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, `WAKE_LOCK`; `<service android:name=".GpsService" android:foregroundServiceType="location" android:exported="false"/>`.
- `web/js/gps.js` produces: `watchPosition(onFix, onError) -> stop()` (live dot, both platforms, via `navigator.geolocation`); `makeRecorder({plugin, geolocation, storage}) -> {start(id), stop(), read(id, from), status()}` choosing the plugin when present (`window.Capacitor?.Plugins?.Gps`) and otherwise `watchPosition` writing fixes to `storage` key `gp_track_<id>`; `recorder` default instance.

- [ ] **Step 1: failing tests** `tests/gps.test.mjs`:
  - `browser recorder stores fixes and reads from offset`: fake geolocation emitting 3 fixes → `read(id, 1).fixes.length === 2`, `total === 3`.
  - `native recorder forwards to plugin`: fake plugin recording calls → `start('a')` calls `plugin.start({id:'a'})`; `read('a', 5)` calls `plugin.read({id:'a', from:5})`.
  - `status after reopen comes from the plugin`: fake plugin `status` → `{running:true, id:'a'}` returned unchanged.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `gps.js`; write the two Java classes and manifest entries.
- [ ] **Step 4:** `npm test` green; push and run `apk.yml`. Expected: green build (this is the Java compile gate), no gms in dependencies.
- [ ] **Step 5:** Commit.

### Task 4: Map home screen

**Files:**
- Create: `web/js/views/peta.js`, `web/js/maplayers.js`, `tests/maplayers.test.mjs`, `tests/e2e_peta.py`, `web/vendor/maplibre-gl.js`, `web/vendor/maplibre-gl.css`
- Modify: `web/js/app.js` (route `#/peta`; `home()` sends anggota and supervisor to `#/peta`, tamu and kantor keep `#/data` but get a "Peta" link), `web/index.html` (vendor tags), `web/css/app.css`, `web/js/views/catat.js` (route `^#\/catat(\?.*)?$`; prefill E/N from `?e=&n=`), `tests/e2e_member.py` if its home assertion changes.

**Interfaces:**
- Consumes: `ctx.api.features()`, `ctx.outbox.pending()`, `ctx.types()`, `fromUtm50`, `toUtm50`, `watchPosition`.
- Produces: `featuresGeojson(features, types) -> FeatureCollection` (lon/lat, properties `{id, name, type_code, label, color, kind, pending}`); `utmGrid(bbox:[e0,n0,e1,n1], step) -> FeatureCollection` of lines with `{label}`; `TYPE_COLORS` (code → hex, fallback `#6b7280`); `window.__map` set in demo mode only.
- Screen: full-height map; style = background + sources `grid`, `features`, `gps` (circle for accuracy + dot); top-left info chip `E 575 812  N 130 455  ±5 m` (GPS Z shown small); buttons: ikuti GPS, lapisan (disabled "Menyusul di 2b"), +; tap a feature → bottom sheet with name, type, pit, time, note. + opens sheet: **Titik** (→ `#/catat?e=&n=` from GPS, else map centre), **Garis** (→ `#/garis`), **Rekam track** (→ `#/track`). Grid step 100 m at zoom ≥ 15, 500 m below. Points drawn as circles in type colour (pending = hollow), lines as 3 px lines.

- [ ] **Step 1: failing unit tests** `tests/maplayers.test.mjs`: `point converts to lon/lat` (E 575000 N 130000 round-trips through `toUtm50` within 0.01 m); `pending flag set for outbox rows`; `unknown type gets fallback colour`; `grid lines every 100 m inside bbox` (bbox 1000×500 → 11 + 6 lines).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `maplayers.js`. **Step 4:** PASS.
- [ ] **Step 5: failing E2E** `tests/e2e_peta.py` (memory api, Chromium flags `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`, geolocation granted at a point inside the seeded data): member logs in with `GAM-7K3P-Q9XD` → lands on `#/peta`; `window.__map.querySourceFeatures('features').length` ≥ seeded count; info chip shows `E ` and `N `; + → Titik opens catat with E/N filled; tamu `GAM-TAMU-2345` opens `#/peta` and finds no + button; geolocation denied → chip says `GPS tidak tersedia`.
- [ ] **Step 6:** Run → FAIL. **Step 7:** Implement `peta.js`, routes, catat prefill, CSS. **Step 8:** All E2E and `npm test` green.
- [ ] **Step 9:** Commit.

### Task 5: Draw a line (tap or walk)

**Files:** Create `web/js/views/garis.js`, `tests/e2e_garis.py`; Modify `web/js/app.js`, `web/css/app.css`

**Interfaces:**
- Consumes: map setup from `peta.js` (export `mountMap(el, ctx, opts) -> map` from Task 4 if not already exported), `lineStats` from `export.js`, `createTrack/addFix/trackLine` for walk mode, `watchPosition`.
- Screen `#/garis`: crosshair at map centre; buttons **Tambah titik** (adds map centre), **Urungkan**, **Ikut GPS** (walk mode: each kept fix adds a vertex), **Selesai** (≥ 2 vertices). Live strip: panjang m, arah umum (bearing first→last, e.g. `N 045° E`), jumlah titik. Selesai → form: jenis (line types the member can write), pit, catatan → `ctx.outbox.add({type_code, pit, geom:{type:'LineString', coordinates}, attrs:{}, note})` → `ctx.sync()` → back to `#/peta`.

- [ ] **Step 1: failing E2E** `tests/e2e_garis.py`: pan + Tambah titik ×3, Urungkan → strip shows `2 titik`; Selesai, jenis `Line crack`, save → map has the new line with pending style and `#/titik`-style list shows it `Terkirim` (memory api); offline (`context.set_offline(True)`) save → `Belum terkirim`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS + suite green. **Step 5:** Commit.

### Task 6: Rekam track

**Files:** Create `web/js/views/track.js`, `tests/e2e_track.py`; Modify `web/js/app.js`, `web/css/app.css`

**Interfaces:**
- Consumes: `recorder` (Task 3), `createTrack/addFix/trackStats/trackLine` (Task 2), `mountMap`.
- Screen `#/track` (mockup "Rekam track"): big numbers jarak, waktu bergerak, naik/turun, elevasi; line drawn live; **Tandai titik** (adds a pending point at the last fix via catat prefill, without stopping); **Selesai** must be held 1.5 s. On first start inside the APK, a one-time sheet "Supaya track tidak terputus" with steps for Huawei (Pengaturan → Aplikasi → Peluncuran aplikasi → mosz map → Kelola manual, aktifkan semua) and a button calling `batterySettings()`; remembered in `localStorage` `gp_battery_ok`. Track id = UUID; state survives reopen: on mount, `recorder.status()` running → rebuild from `read(id, 0)`.
- Finish → choice **Simpan ke server sebagai Track jalan** (outbox LineString, type `track`, attrs `{jarak_m, durasi_min, naik_m, turun_m}`) or **Simpan di HP saja** (kept under `gp_tracks_local`, listed on the screen; GPX export is Tahap 4).

- [ ] **Step 1: failing E2E** `tests/e2e_track.py`: start, feed 12 geolocation updates 10 m apart → jarak shows `110` ± 5 m; reload page mid-track → still running with same distance; hold Selesai 1.6 s → choose server → outbox/list has a `Track jalan` line; quick tap on Selesai does not stop; geolocation denied → message `Izin lokasi ditolak`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS + suite green.
- [ ] **Step 5:** Push; APK build green. Commit.

### Task 7: Update notice and install guide

**Files:** Modify `web/js/views/peta.js` (or `app.js`), `README.md`; Test in `tests/e2e_peta.py`

**Interfaces:** Consumes `VERSION`. Inside the APK only (`window.Capacitor?.isNativePlatform()`), once per day fetch `https://api.github.com/repos/muslimsyaban/mosz-map/releases/latest`; if `tag_name` number > `VERSION`, banner "Versi baru tersedia" with a link to the APK asset. Any fetch error is silent.

- [ ] **Step 1: failing E2E** case: native flag stubbed, `VERSION` 3, route stub returns `v5` → banner visible; returns `v3` → none.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; README section "Pasang APK" (download from Releases, allow install from unknown source, Huawei background steps). **Step 4:** PASS. **Step 5:** Commit and push.

## Closing checks

- `npm test` and every `tests/e2e_*.py` green.
- Latest `apk.yml` run green; release has `mosz-map.apk`; dependency check shows no gms/firebase.
- Owner field test (cannot be done here): install APK on the MatePad and an Android phone, record a 10-minute track with the screen off, confirm no gaps and the line reaches Data lapangan.
