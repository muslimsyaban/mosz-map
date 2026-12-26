// mosz map on an iPhone simulator, used the way a person does: a link in Safari, onto the Home Screen, opened from its icon, made ready, then no signal at all.
// Touches through WebDriverAgent (prebuilt by Appium, in ./wda); behind it the invented mine of tests/live_seed.py with the real schema.sql. Run on a Mac by .github/workflows/iphone-e2e.yml.
import { execSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parseDxf } from '../web/js/dxf.js';
import { defaultRoles, buildDesign } from '../web/js/design.js';
import { parseXyz, buildSurface, packTile } from '../web/js/eom.js';
import { packDesign, packEom } from '../web/js/surfacefile.js';

const sh = (c, o = {}) => execSync(c, { encoding: 'utf8', timeout: 240000, ...o }).trim(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = 'http://localhost:8904', URL_ = `${BASE}/web/`, shots = [];
let failed = 0, udid = '', session = '';
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const post = async (path, body) => { const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), t = await r.text(); if (!r.ok) throw new Error(`${path}: ${t}`); return t && JSON.parse(t); };
const net = (mode) => post('/__test/net', { mode }), sql = (text, ...params) => post('/__test/sql', { sql: text, params, as: 'db' });
function shot(name) { const f = `iphone-${name}`; sh(`xcrun simctl io ${udid} screenshot ${f}.png 2>/dev/null; sips -Z 900 -s format jpeg -s formatOptions 55 ${f}.png --out ${f}.jpg >/dev/null`); shots.push(name); }
function printShots() { for (const n of shots) { const b = readFileSync(`iphone-${n}.jpg`).toString('base64'); for (let i = 0; i < b.length; i += 20000) console.log(`SHOT ${n} ${b.slice(i, i + 20000)}`); } }

// ---- WebDriverAgent
async function wda(method, path, body) {
  const r = await fetch(`http://127.0.0.1:8100${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), j = await r.json();
  if (j.value?.error) throw new Error(`${method} ${path}: ${j.value.error}: ${String(j.value.message).slice(0, 300)}`); return j.value;
}
const S = (method, path, body) => wda(method, `/session/${session}${path}`, body);
const all = async (predicate) => (await S('POST', '/elements', { using: 'predicate string', value: predicate }).catch(() => [])).map((e) => Object.values(e)[0]);
const q = (t) => JSON.stringify(t), named = (t) => `(label == ${q(t)} OR name == ${q(t)} OR value == ${q(t)})`, has = (t) => `(label CONTAINS ${q(t)} OR name CONTAINS ${q(t)} OR value CONTAINS ${q(t)})`;
async function seen() { // what is on the screen, for the log
  const out = [], walk = (n) => { if (n.label && n.isVisible !== '0') out.push(`${n.type}:${n.label.slice(0, 60)}`); (n.children || []).forEach(walk); };
  try { walk(await S('GET', '/source?format=json')); } catch (e) { return e.message; } return [...new Set(out)].join(' | ').slice(0, 3000);
}
async function find(predicate, ms = 15000) { for (const t = Date.now(); Date.now() - t < ms;) { const [e] = await all(`${predicate} AND visible == 1`); if (e) return e; await sleep(400); } return null; }
async function need(predicate, ms = 90000) { // long: on the Macs GitHub gives away, a page can take two minutes
  const e = await find(predicate, ms); if (!e) { console.log('  on screen:', await seen()); shot(`gagal-${shots.length}`); throw new Error(`not on screen: ${predicate}`); } return e; }
const rect = (e) => S('GET', `/element/${e}/rect`);
async function tap(what, ms) { const e = await need(/==|CONTAINS|BEGINSWITH|IN \{/.test(what) ? what : named(what), ms); await S('POST', `/element/${e}/click`, {}); await sleep(700); return e; }
async function fingers(...paths) { // each path [[x0, y0], [x1, y1]] in points
  await S('POST', '/actions', { actions: paths.map(([a, b], i) => ({ type: 'pointer', id: `finger${i}`, parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', duration: 0, x: a[0], y: a[1] }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 60 }, { type: 'pointerMove', duration: 500, x: b[0], y: b[1] }, { type: 'pointerUp', button: 0 }] })) });
  await sleep(700);
}
const allow = async () => { // the questions of iOS and of Safari about the location
  for (let i = 0; i < 5; i++) { const l = (await S('GET', '/wda/alert/buttons').catch(() => null)) || [], name = l.find((x) => /^(Allow|Izinkan|OK$)/.test(x)); if (!name) { if (l.length) console.log('  asked, not answered:', l.join(' / ')); await sleep(900); continue; } console.log('  asked:', l.join(' / ')); await S('POST', '/alert/accept', { name }); await sleep(900); }
};
async function openIcon() { // it can lie on a later page of the Home Screen
  const it = `${named('mosz map')} AND type == "XCUIElementTypeIcon"`; for (let i = 0; i < 4 && !(await find(it, 4000)); i++) await fingers([[340, 450], [40, 450]]); await tap(it, 5000);
}
const PINCH = [[[180, 400], [100, 330]], [[220, 440], [300, 510]]];
async function still(what, where) { const a = await rect(await need(what)); await fingers(...PINCH); const b = await rect(await need(what)); check(Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.width - b.width) < 2, `two fingers ${where} leave the page alone (${JSON.stringify([a, b])})`); }

// ---- the mine, an EOM and a design on the server
const mine = spawn('python3', ['-u', 'tests/live_seed.py', '8904'], { stdio: ['pipe', 'pipe', 'inherit'] });
await new Promise((ok, no) => { mine.stdout.on('data', (d) => /seeded/.test(d) && ok()); mine.on('exit', () => no(new Error('the test server stopped'))); });
async function surface(kind, name, blob, meta) {
  const [w] = await sql('select id from workspace'), id = randomUUID(), form = new FormData(); form.append('', blob, 'file');
  await fetch(`${BASE}/storage/v1/object/surfaces/${w.id}/${id}.${kind === 'eom' ? 'bin' : 'json'}`, { method: 'POST', body: form });
  await sql('insert into surface(id, workspace_id, kind, name, meta, active) values ($1, $2, $3, $4, $5, true)', id, w.id, kind, name, { ...meta, bytes: blob.size });
}
const dxf = parseDxf(readFileSync('tests/fixtures/mini-design.dxf', 'utf8')), roles = defaultRoles(dxf.colors), design = buildDesign(dxf, roles, 'Desain Des');
await surface('design', 'Desain Des', await packDesign({ roles, design }), { lines: design.lines.length });
const pts = parseXyz(new Uint8Array(readFileSync('tests/fixtures/mini-eom.xyz'))), grid = buildSurface(pts), packed = []; for (const [k, t] of grid.tiles) packed.push([k, await packTile(t)]);
await surface('eom', 'EOM 23 Des', packEom({ bbox: grid.bbox, points: pts.n }, packed), { bbox: grid.bbox, points: pts.n, tiles: packed.length });

// ---- an iPhone that speaks Indonesian
const runtimes = Object.entries(JSON.parse(sh('xcrun simctl list devices available -j')).devices).filter(([k]) => k.includes(`iOS-${process.env.IOS || ''}`)).sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }));
const [runtime, list] = runtimes.find(([, l]) => l.some((d) => /^iPhone \d+$/.test(d.name))), phone = list.find((d) => /^iPhone \d+$/.test(d.name)); udid = phone.udid; console.log(phone.name, runtime);
// two starts, minutes each: a language written before the first one is lost in it (tried 26 Dec 2026)
const boot = () => { sh(`xcrun simctl boot ${udid}`); console.log(sh(`xcrun simctl bootstatus ${udid} -b | tail -2`, { timeout: 1200000 })); };
boot(); sh(`xcrun simctl spawn ${udid} defaults write "Apple Global Domain" AppleLanguages -array id-ID`); sh(`xcrun simctl spawn ${udid} defaults write "Apple Global Domain" AppleLocale -string id_ID`); sh(`xcrun simctl shutdown ${udid}`); boot();
sh(`xcrun simctl location ${udid} set 1.1670,117.6930 || true`); sh(`xcrun simctl privacy ${udid} grant location com.apple.mobilesafari || true`);
sh(`xcrun simctl install ${udid} wda/WebDriverAgentRunner-Runner.app`);
// right after its start the phone is so busy that the driver gives up on it ("Timed out while loading Accessibility"): then once more
for (let i = 0; ; i++) {
  if (i % 8 === 0 && !sh(`xcrun simctl spawn ${udid} launchctl list | grep -i webdriver || true`)) console.log(sh(`xcrun simctl launch ${udid} com.facebook.WebDriverAgentRunner.xctrunner`, { env: { ...process.env, SIMCTL_CHILD_USE_PORT: '8100' } }));
  try { const s = await wda('GET', '/status'); console.log('driver:', s.message, s.os?.version); break; } catch (e) {
    if (i < 400) { await sleep(2000); continue; }
    try { console.log(sh(`xcrun simctl spawn ${udid} log show --last 5m --style compact --predicate 'process CONTAINS "WebDriverAgent" AND messageType >= 16' | tail -20`)); } catch (x) { console.log(x.message.slice(0, 300)); }
    shot('tanpa-driver'); printShots(); throw e;
  }
}
session = (await wda('POST', '/session', { capabilities: { alwaysMatch: {} } })).sessionId;

let ended = false;
try {
  // 1. the link opened in Safari: put it on the Home Screen first
  for (let i = 0; ; i++) try { sh(`xcrun simctl openurl ${udid} ${URL_}`); break; } catch (e) { if (i > 4) throw e; await sleep(20000); } // a busy phone may take too long to start Safari
  await need(has('Peta lapangan tim geoteknik'), 300000); shot('masuk'); console.log('  Safari:', await seen());
  const tip = 'label IN {"Close", "Tutup"} AND type == "XCUIElementTypeButton"'; if (await find(tip, 5000)) await tap(tip); // Safari's own tip lies over our page
  await tap('Pasang di iPhone dulu'); await need(named('Pakai tanpa sinyal')); await sleep(1500); shot('panduan'); console.log('  guide:', await seen());
  await still(named('Pakai tanpa sinyal'), 'on a page');
  // Bagikan, Tambah ke Layar Utama, Tambah: the words in the guide are the words on the phone
  const share = () => find(`${named('Bagikan')} AND type == "XCUIElementTypeButton"`, 4000); console.log('  bar:', await seen());
  if (!(await share())) { await tap('label == "Lainnya" AND type == "XCUIElementTypeButton"'); await sleep(1500); console.log('  menu ⋯:', await seen()); shot('menu'); check(!!(await share()), 'Bagikan is behind ⋯, as the guide says'); }
  await tap(named('Bagikan')); await sleep(1500); console.log('  share:', await seen()); shot('bagikan');
  for (let i = 0; i < 4 && !(await find(named('Tambah ke Layar Utama'), 1200)); i++) await fingers([[200, 700], [200, 350]]);
  await tap('Tambah ke Layar Utama'); await sleep(1500); console.log('  add:', await seen()); shot('tambah'); await tap(`${named('Tambah')} AND type == "XCUIElementTypeButton"`); await sleep(2500);

  // 2. from its icon: signed in, the map says what is missing, one button fetches it
  await wda('POST', '/wda/homescreen'); await sleep(1500); shot('layar-utama'); await openIcon(); await need(has('Peta lapangan tim geoteknik'), 200000); shot('dari-ikon');
  check(!(await find(named('Pasang di iPhone dulu'), 1500)), 'opened from the icon the page no longer asks to be put on the Home Screen');
  const field = await tap('type == "XCUIElementTypeTextField"'); await sleep(1500);
  for (let i = 0; i < 6; i++) { // a busy phone loses letters
    await S('POST', '/wda/keys', { value: [...'budi'], frequency: 4 }).catch((e) => console.log('  keys:', e.message)); await sleep(1500); const v = await S('GET', `/element/${field}/attribute/value`).catch(() => ''); if (v === 'budi') break;
    console.log('  typed only:', v); await S('POST', `/element/${field}/clear`, {}).catch(() => {}); await sleep(1500);
  }
  await sleep(800); shot('ketik'); console.log('  typed:', await seen());
  await S('POST', '/wda/keys', { value: ['\n'] }); await allow(); // the keyboard lies over Masuk: its own Enter signs in
  await need(has('Belum bisa dibuka tanpa sinyal'), 200000); await sleep(1500); await allow(); shot('peta'); await tap(has('Belum bisa dibuka tanpa sinyal')); await need(named('Unduh semua data'), 20000); shot('belum');
  await tap('Unduh semua data'); await need(has('Siap dipakai tanpa sinyal'), 300000); await sleep(4500); shot('siap'); console.log('  ready:', await seen());

  // 3. no signal, the app closed and opened again from its icon
  const apps = () => sh(`xcrun simctl spawn ${udid} launchctl list | grep UIKitApplication || true`); console.log(apps());
  await net('off'); await wda('POST', '/wda/homescreen'); await sleep(1000); for (const [, id] of apps().matchAll(/UIKitApplication:(com\.apple\.webapp[^[\s]*)/g)) sh(`xcrun simctl terminate ${udid} ${id} || true`); await sleep(2500); check(!/webapp/.test(apps()), 'the app is really closed');
  await openIcon(); await allow(); const map = await find(has('Tambah titik, garis, track'), 200000); await sleep(4000); shot('tanpa-sinyal'); check(!!map, 'without a signal it opens on the map'); console.log('  offline:', await seen());
  await still(has('Tambah titik, garis, track'), 'on the map');
  ended = true;

  // 4. a photo of a point, without a signal: two fingers enlarge the photo in its frame, the buttons stay where they are
  await tap(has('Tambah titik, garis, track')); await tap('Pengamatan'); await tap('Simpan lalu ambil foto'); await sleep(3000); console.log('  photo:', await seen()); shot('ambil-foto');
  if (await find('label IN {"Perpustakaan Foto", "Photo Library", "Galeri Foto"}', 4000)) { await tap('label IN {"Perpustakaan Foto", "Photo Library", "Galeri Foto"}'); await sleep(4000); console.log('  library:', await seen()); shot('galeri'); }
  await tap('type == "XCUIElementTypeImage" AND (label BEGINSWITH "Foto" OR label BEGINSWITH "Photo")'); await sleep(2500); if (await find('label IN {"Tambah", "Add", "Selesai", "Done", "Pilih", "Choose"} AND type == "XCUIElementTypeButton"', 3000)) await tap('label IN {"Tambah", "Add", "Selesai", "Done", "Pilih", "Choose"} AND type == "XCUIElementTypeButton"');
  await need(has('Tambah titik, garis, track')); await sleep(2500); shot('titik-berfoto'); const plus = await rect(await need(has('Tambah titik, garis, track'))), top = await rect(await need(named('Lapisan dan peta PDF'))); console.log('  buttons:', JSON.stringify([plus, top]));
  const { width, height } = await S('GET', '/window/size');
  for (const dy of [-12, -24, 0, -36, 12]) { await S('POST', '/wda/tap', { x: width / 2, y: height / 2 + dy }); if (await find('label BEGINSWITH "Foto 1"', 3500)) break; } // the crosshair: the middle of the map, a little above that of the phone
  console.log('  point:', await seen()); shot('titik');
  await tap('label BEGINSWITH "Foto 1"'); await need('label == "Tutup" AND type == "XCUIElementTypeButton"'); await sleep(800); shot('foto'); await still('label == "Tutup" AND type == "XCUIElementTypeButton"', 'on the photo'); shot('foto-dibesarkan');
} catch (e) { console.log('FAIL', e.message); failed++; }
finally { printShots(); mine.stdin.end(); }
await new Promise((r) => process.stdout.write('', r)); // the last picture, too
process.exit(failed || !ended ? 1 : 0);
