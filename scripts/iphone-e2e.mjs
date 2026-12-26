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
async function need(predicate, ms) { const e = await find(predicate, ms); if (!e) { console.log('  on screen:', await seen()); shot(`gagal-${shots.length}`); throw new Error(`not on screen: ${predicate}`); } return e; }
const rect = (e) => S('GET', `/element/${e}/rect`);
async function tap(what, ms) { const e = await need(/==|CONTAINS/.test(what) ? what : named(what), ms); await S('POST', `/element/${e}/click`, {}); await sleep(700); return e; }
async function fingers(...paths) { // each path [[x0, y0], [x1, y1]] in points
  await S('POST', '/actions', { actions: paths.map(([a, b], i) => ({ type: 'pointer', id: `finger${i}`, parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', duration: 0, x: a[0], y: a[1] }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 60 }, { type: 'pointerMove', duration: 500, x: b[0], y: b[1] }, { type: 'pointerUp', button: 0 }] })) });
  await sleep(700);
}
const allow = async () => { for (let i = 0; i < 3; i++) { const e = await find(`(label IN {"Allow While Using App", "Allow Once", "Izinkan Saat Menggunakan App", "Izinkan Sekali", "Allow", "Izinkan", "OK"}) AND type == "XCUIElementTypeButton"`, 2500); if (!e) return; await S('POST', `/element/${e}/click`, {}); await sleep(800); } };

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
const runtimes = Object.entries(JSON.parse(sh('xcrun simctl list devices available -j')).devices).filter(([k]) => /iOS/.test(k)).sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }));
const [runtime, list] = runtimes.find(([, l]) => l.some((d) => /^iPhone \d+$/.test(d.name))), phone = list.find((d) => /^iPhone \d+$/.test(d.name)); udid = phone.udid; console.log(phone.name, runtime);
// its language is written before its first start, which takes minutes on the Macs GitHub gives away: one start instead of two
const prefs = `${process.env.HOME}/Library/Developer/CoreSimulator/Devices/${udid}/data/Library/Preferences`, global = `"${prefs}/.GlobalPreferences.plist"`;
sh(`mkdir -p "${prefs}" && defaults write ${global} AppleLanguages -array id-ID && defaults write ${global} AppleLocale -string id_ID`);
sh(`xcrun simctl boot ${udid}`); console.log(sh(`xcrun simctl bootstatus ${udid} -b | tail -2`, { timeout: 1200000 }));
sh(`xcrun simctl location ${udid} set 1.1670,117.6930 || true`); sh(`xcrun simctl privacy ${udid} grant location com.apple.mobilesafari || true`);
sh(`xcrun simctl install ${udid} wda/WebDriverAgentRunner-Runner.app`); console.log(sh(`xcrun simctl launch ${udid} com.facebook.WebDriverAgentRunner.xctrunner`, { env: { ...process.env, SIMCTL_CHILD_USE_PORT: '8100' } }));
for (let i = 0; ; i++) { // right after its first start the phone is busy for minutes; if the driver stays away, say what the phone knows about it
  try { const s = await wda('GET', '/status'); console.log('driver:', s.message, s.os?.version, `after ${i * 2} s`); break; } catch (e) {
    if (i < 240) { await sleep(2000); continue; }
    const say = (c) => { try { console.log(sh(c).slice(-6000)); } catch (x) { console.log(c, x.message.slice(0, 300)); } };
    say(`xcrun simctl spawn ${udid} launchctl list | grep -i webdriver || echo "the driver is not running"`); say(`xcrun simctl spawn ${udid} log show --last 9m --style compact --predicate 'process CONTAINS "WebDriverAgent"' | tail -40`);
    say('for f in $(ls -t ~/Library/Logs/DiagnosticReports/* 2>/dev/null | head -3); do echo "$f"; head -c 1500 "$f"; done'); shot('tanpa-driver'); printShots(); throw e;
  }
}
session = (await wda('POST', '/session', { capabilities: { alwaysMatch: {} } })).sessionId;

let ended = false;
try {
  // 1. the link opened in Safari: put it on the Home Screen first
  sh(`xcrun simctl openurl ${udid} ${URL_}`); await need(has('Peta lapangan tim geoteknik'), 60000); shot('masuk'); console.log('  Safari:', await seen());
  await tap('Pasang di iPhone'); await need(has('Pasang di iPhone dulu')); shot('panduan');
  const h0 = await rect(await need(named('Pakai tanpa sinyal'))); await fingers([[180, 400], [100, 330]], [[220, 440], [300, 510]]); const h1 = await rect(await need(named('Pakai tanpa sinyal')));
  check(Math.abs(h0.width - h1.width) < 2 && Math.abs(h0.x - h1.x) < 2, `two fingers on a page leave the page alone (${JSON.stringify([h0, h1])})`);
  // Bagikan, Tambah ke Layar Utama, Tambah: the words in the guide are the words on the phone
  if (!(await find(`${named('Bagikan')} AND type == "XCUIElementTypeButton"`, 2500))) { await tap('label IN {"Menu Halaman", "Lainnya", "More"} AND type == "XCUIElementTypeButton"'); console.log('  menu:', await seen()); shot('menu-halaman'); }
  await tap(named('Bagikan')); await sleep(1500); console.log('  share:', await seen()); shot('bagikan');
  for (let i = 0; i < 4 && !(await find(named('Tambah ke Layar Utama'), 1200)); i++) await fingers([[200, 700], [200, 350]]);
  await tap('Tambah ke Layar Utama'); await sleep(1500); console.log('  add:', await seen()); shot('tambah'); await tap(`${named('Tambah')} AND type == "XCUIElementTypeButton"`); await sleep(2500);

  // 2. from its icon: signed in, the map says what is missing, one button fetches it
  await wda('POST', '/wda/homescreen'); await sleep(1500); shot('layar-utama'); await tap(`${named('mosz map')} AND type == "XCUIElementTypeIcon"`); await need(has('Peta lapangan tim geoteknik'), 40000); shot('dari-ikon');
  check(!(await find(named('Pasang di iPhone'), 1500)), 'opened from the icon the page no longer asks to be put on the Home Screen');
  await tap('type == "XCUIElementTypeTextField"'); await S('POST', '/wda/keys', { value: [...'budi\n'] }).catch((e) => console.log('  keys:', e.message)); await sleep(800); shot('ketik'); if (await find(named('Masuk'), 1500)) await tap('Masuk'); await allow();
  await need(has('Belum bisa dibuka tanpa sinyal'), 40000); await sleep(1500); await allow(); shot('peta'); await tap(has('Belum bisa dibuka tanpa sinyal')); await need(named('Unduh semua data'), 20000); shot('belum');
  await tap('Unduh semua data'); await need(has('Siap dipakai tanpa sinyal'), 180000); await sleep(4500); shot('siap'); console.log('  ready:', await seen());

  // 3. no signal, the app closed and opened again from its icon
  await net('off'); await wda('POST', '/wda/homescreen'); sh(`xcrun simctl terminate ${udid} com.apple.webapp || true`); await sleep(1500);
  await tap(`${named('mosz map')} AND type == "XCUIElementTypeIcon"`); await allow(); const map = await find(has('Tambah titik, garis, track'), 40000); await sleep(4000); shot('tanpa-sinyal'); check(!!map, 'without a signal it opens on the map'); console.log('  offline:', await seen());
  ended = true;
} catch (e) { console.log('FAIL', e.message); failed++; }
finally { printShots(); mine.stdin.end(); }
process.exit(failed || !ended ? 1 : 0);
