import { readFileSync, writeFileSync } from 'node:fs';
// Drives the debug APK in an Android emulator through the WebView's DevTools socket and presses the real
// Android Back key (adb keyevent 4). Run by .github/workflows/android-e2e.yml after the app is started.
import { execSync } from 'node:child_process';

const sh = (c) => execSync(c, { encoding: 'utf8', timeout: 20000 }).trim();
setTimeout(() => { console.log('FAIL whole test timed out'); process.exit(2); }, 840000).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const focused = () => sh('adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" || true');
const inApp = () => focused().includes('id.mosz.map');
let ws, seq = 0; const waiting = new Map();

async function connect() {
  for (let i = 0; i < 30; i++) {
    try {
      const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
      const page = pages.find((p) => p.type === 'page');
      if (page) {
        const sock = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((ok, fail) => { sock.addEventListener('open', ok); sock.addEventListener('error', fail); setTimeout(() => fail(new Error('ws timeout')), 5000); });
        ws = sock; break;
      }
    } catch { /* socket not ready */ }
    await sleep(1000);
  }
  if (!ws) throw new Error('no WebView DevTools page');
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.consoleAPICalled') console.log('  [page]', d.params.type, d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    if (d.method === 'Runtime.exceptionThrown') pageErrors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text || '');
    if (d.method === 'Runtime.exceptionThrown') console.log('  [page error]', d.params.exceptionDetails.exception?.description?.slice(0, 400) || d.params.exceptionDetails.text);
    waiting.get(d.id)?.(d); waiting.delete(d.id);
  });
}
const cdp = (method, params = {}) => new Promise((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (waiting.delete(id)) r({}); }, 10000); });
const js = async (expr) => {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) console.log('  [js threw]', (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || '').split('\n')[0], '<-', expr.slice(0, 80));
  return r.result?.result?.value;
};
const pageErrors = [];
async function until(expr, ms = 20000) {
  const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(300); }
  console.log('  state:', JSON.stringify(await js("({ hash: location.hash, msg: document.querySelector('#layer-msg')?.textContent, sheetHidden: document.querySelector('#sheet')?.hidden, progress: document.querySelector('#import-progress span')?.style.width })")));
  try { sh('adb exec-out screencap -p > emu-fail.png'); shots(['fail', 'masuk', 'design', 'instrument', 'tambah', 'form', 'foto', 'data']); } catch {}
  console.log(sh('adb logcat -d -t 80 -s Capacitor:* Capacitor/Console:* Capacitor/Plugin:* AndroidRuntime:E chromium:E System.err:W || true'));
  throw new Error(`timeout: ${expr}`);
}
const back = async () => { sh('adb shell input keyevent 4'); await sleep(1500); };

// Pick a file in Android's own file picker (DocumentsUI) the way a person does: open Downloads, tap the file.
async function pickInAndroid(fileName) {
  for (let step = 0; step < 12; step++) {
    await sleep(1500);
    sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
    const xml = sh('adb shell cat /sdcard/ui.xml');
    const node = (re) => { const m = xml.match(re); if (!m) return null; const b = m[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/); return b && [(+b[1] + +b[3]) >> 1, (+b[2] + +b[4]) >> 1]; };
    const tap = ([x, y]) => sh(`adb shell input tap ${x} ${y}`);
    const file = node(new RegExp(`<node[^>]*text="${fileName.replace('.', '\\.')}"[^>]*>`));
    if (file) { tap(file); console.log('picked', fileName); return; }
    if (/text="Files in Downloads?"/.test(xml)) { sh('adb shell input swipe 160 520 160 220 400'); continue; } // further down in the list
    const downloads = node(/<node[^>]*text="Downloads?"[^>]*>/);
    if (downloads) { tap(downloads); continue; }
    const roots = node(/<node[^>]*content-desc="Show roots"[^>]*>/);
    if (roots) { tap(roots); continue; }
  }
  console.log('  on screen:', focused(), [...sh('adb shell cat /sdcard/ui.xml').matchAll(/text="([^"]+)"/g)].map((m) => m[1]).slice(0, 40).join(' | '));
  try { sh('adb exec-out screencap -p > emu-fail.png'); shots(['fail', 'masuk', 'design', 'instrument', 'tambah', 'form']); } catch {}
  throw new Error(`could not pick ${fileName} in the Android file picker`);
}
// the first picture the phone's own picker offers
async function pickPicture() {
  for (let step = 0; step < 14; step++) {
    await sleep(1500); sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); const xml = sh('adb shell cat /sdcard/ui.xml');
    const m = (xml.match(/<node[^>]*resource-id="com\.android\.documentsui:id\/icon_thumb"[^>]*>/) || [''])[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
    if (m) { sh(`adb shell input tap ${Math.round(m[0] + (m[2] - m[0]) * 0.2)} ${Math.round(m[3] - (m[3] - m[1]) * 0.15)}`); await sleep(1500); if (inApp()) return true; } // its lower left: the middle opens a preview
    else if (step % 3 === 2 && /text="No items"/.test(xml)) { console.log('  the picker lists nothing yet: closed and opened again'); sh('adb shell input keyevent 4'); await sleep(1500); await tapEl('[data-act=photo-pick]'); }
    else console.log('  picker:', [...xml.matchAll(/(?:resource-id|text)="([^"]+)"/g)].map((x) => x[1]).slice(0, 60).join(' | '));
  }
  sh('adb exec-out screencap -p > emu-fail.png'); shots(['fail']); return false;
}
// the WebView's place on screen; uiautomator cannot dump while something animates, so the last good read is kept
let lastWv = null;
function webViewBox() {
  const m = sh('adb shell cat /sdcard/ui.xml').match(/<node[^>]*class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (m) lastWv = m;
  return m || lastWv;
}
// tap an element on the real screen, where a finger would: its page box x device pixels, offset by the WebView's place
async function tapEl(sel) {
  // scroll only the panel the element sits in (as a thumb would), then make sure nothing covers it
  const r = await js(`(() => { const el = document.querySelector('${sel}'); if (!el) return null; const box = el.closest('.sheet');
    if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2;
    else if (!el.closest('.save, .ask, header, .mapwrap')) el.scrollIntoView({ block: 'center' });
    return { d: devicePixelRatio, w: innerWidth, h: innerHeight }; })()`);
  if (!r) return false;
  await sleep(500);
  const again = await js(`(() => { const el = document.querySelector('${sel}'), b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    return { x, y, top: document.elementFromPoint(x, y)?.closest('${sel}') === el }; })()`);
  if (!again.top) { console.log(`  ${sel} is covered or off screen at ${again.x},${again.y}`); return false; }
  sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
  const wv = webViewBox();
  const left = wv ? +wv[1] : 0, top = wv ? +wv[2] : 0;
  const scale = wv ? (+wv[3] - +wv[1]) / r.w : r.d;
  const x = Math.round(left + again.x * scale), y = Math.round(top + again.y * scale);
  console.log(`  tap ${sel} at ${x},${y} (WebView ${wv ? wv.slice(1).join(',') : 'not found'}, page ${JSON.stringify(r)}, screen ${sh('adb shell wm size').trim()})`);
  sh(`adb shell input tap ${x} ${y}`);
  return true;
}
// type into a field with the phone's own keyboard: tap it, type, close the keyboard
async function typeIn(sel, text) {
  if (!(await tapEl(sel))) return false;
  await sleep(1200); sh(`adb shell input text ${text}`); await sleep(700);
  if (/mInputShown=true/.test(sh('adb shell dumpsys input_method | grep -m1 -o "mInputShown=[a-z]*" || true'))) { sh('adb shell input keyevent 4'); await sleep(900); } // Back first closes the keyboard
  return (await js(`document.querySelector('${sel}').value`)) === text;
}
const cells = () => js("[...document.querySelectorAll('#cc-cells > div')].filter((d) => d.offsetParent).map((d) => [...d.children].map((x) => x.textContent).join(' ')).join(', ')");
// tap a point of the page (CSS pixels) on the real screen, e.g. a marker on the map
async function tapAt(cssX, cssY) {
  const r = await js('({ w: innerWidth })');
  sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true');
  const wv = webViewBox();
  const scale = wv ? (+wv[3] - +wv[1]) / r.w : 1;
  sh(`adb shell input tap ${Math.round((wv ? +wv[1] : 0) + cssX * scale)} ${Math.round((wv ? +wv[2] : 0) + cssY * scale)}`);
}
// a finger dragged over an element, dy CSS pixels (up is negative) in ms: quick is a flick, slow is a pull
async function swipeEl(sel, dy, ms = 250) {
  const r = await js(`(() => { const b = document.querySelector('${sel}').getBoundingClientRect(); return { x: b.left + b.width / 3, y: b.top + b.height / 2, w: innerWidth }; })()`);
  sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); const wv = webViewBox(), k = wv ? (+wv[3] - +wv[1]) / r.w : 1, x = Math.round((wv ? +wv[1] : 0) + r.x * k), y = Math.round((wv ? +wv[2] : 0) + r.y * k);
  sh(`adb shell input swipe ${x} ${y} ${x} ${Math.round(y + dy * k)} ${ms}`); await sleep(900);
}
// the pictures also go into the log, in pieces: the only place they can be read from outside
function shots(names) { for (const n of names) { let b; try { b = readFileSync(`emu-${n}.png`).toString('base64'); } catch { continue; } for (let i = 0; i < b.length; i += 20000) console.log(`SHOT ${n} ${b.slice(i, i + 20000)}`); } }
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

sh('adb exec-out screencap -p > emu-masuk.png'); // the first thing people see, against the live server's address
console.log('pages:', await (await fetch('http://127.0.0.1:9222/json').catch(() => null))?.text?.());
await connect();
await cdp('Runtime.enable');
await js("location.href = 'https://localhost/?api=memory#/kode'");
await sleep(3000); await connect(); // navigation replaced the page target
await cdp('Runtime.enable');
await until("!!document.querySelector('#code')");
await js("document.querySelector('#code').value = 'GAM-7K3P-Q9XD'; document.querySelector('[data-act=redeem]') ? document.querySelector('[data-act=redeem]').click() : [...document.querySelectorAll('button')].find(b => b.textContent.includes('Hubungkan')).click()");
await until("location.hash === '#/peta'");
console.log('logged in, on', await js('location.hash'), '| native:', await js('!!window.Capacitor?.isNativePlatform?.()'), '| UA:', await js('navigator.userAgent'));

const fit = await js("JSON.stringify({ wrap: Math.round(document.querySelector('.mapwrap').getBoundingClientRect().bottom), screen: innerHeight })");
check(JSON.parse(fit).wrap <= JSON.parse(fit).screen + 1, `map fits the screen, nothing below the fold (${fit})`);
const lay = await js("JSON.stringify({ top: Math.round(document.querySelector('#map').getBoundingClientRect().top), header: getComputedStyle(document.querySelector('.bar')).visibility, map: Math.round(document.querySelector('#map').clientHeight / innerHeight * 100) })");
check(JSON.parse(lay).header === 'hidden' && JSON.parse(lay).top <= 40, `no header over the map (${lay}, 36 px is the demo notice)`);
// 1. list of points, then Back -> map
check(await tapEl('[data-act=layers]'), 'tapped Lapisan');
await until("!!document.querySelector('#sheet [data-tab=titik]')", 10000);
check(await tapEl('#sheet [data-tab=titik]'), 'tapped the Titik tab');
await until("!!document.querySelector('#sheet #list')", 10000);
const listOpen = await js("location.hash === '#/peta' && !document.querySelector('#sheet')?.hidden && document.querySelector('#sheet .tab.on')?.textContent === 'Titik'");
check(listOpen, 'point list opens as the Titik tab of Lapisan');
await back();
check(inApp(), 'Back from the point list stays in the app');
check(await js("location.hash === '#/peta' && (document.querySelector('#sheet')?.hidden ?? true)"), `Back from the point list shows the map (hash ${await js('location.hash')})`);

// 2. + sheet, Back closes it
await js("document.querySelector('[data-act=plus]').click()"); await sleep(800);
await back();
check(inApp() && (await js("document.querySelector('#sheet').hidden")), 'Back closes the + sheet');

// 3. form opened from +, Back -> map
check(await tapEl('[data-act=plus]'), 'tapped +'); await until("!!document.querySelector('.tile[data-type=pengamatan]')", 10000); await sleep(600);
check(await tapEl('.tile[data-type=pengamatan]'), 'tapped Pengamatan'); await until("location.hash.startsWith('#/catat')");
await back();
check(inApp() && (await js("location.hash === '#/peta'")), `Back from the form returns to the map (hash ${await js('location.hash')})`);

// 4. import a GeoPDF through Android's file picker, drawn by Android's own PDF engine
await js("document.querySelector('[data-act=layers]').click()"); await sleep(800);
await js("document.querySelector('[data-act=pdf-pick]').click()");
await pickInAndroid('mini-geo.pdf');
for (let i = 0; i < 12; i++) { await sleep(5000); console.log('  import:', await js("document.querySelector('#layer-msg')?.textContent + ' ' + (document.querySelector('#import-progress span')?.style.width || '')")); if (await js("/siap dipakai|Gagal|tidak|dibatalkan/.test(document.querySelector('#layer-msg')?.textContent || '')")) break; }
await until("/siap dipakai|Gagal|tidak|dibatalkan/.test(document.querySelector('#layer-msg')?.textContent || '')", 5000);
const msg = await js("document.querySelector('#layer-msg').textContent");
check(msg.includes('siap dipakai'), `PDF imported (${msg})`);
// the fixture's red square sits at the frame centre: read that pixel from the tile Android wrote
const px = await js(`(async () => {
  const { listMaps } = await import('./js/tilestore.js'); const g = await import('./js/pdfgeo.js'); const { readTile } = await import('./js/pdfrender.js');
  const m = (await listMaps())[0]; if (!m) return 'no map';
  const geo = g.makeGeoref(m), c = geo.toUtm((m.bbox[0] + m.bbox[2]) / 2 + 2, (m.bbox[1] + m.bbox[3]) / 2 + 2), ll = geo.toLonLat(c.e, c.n);
  const [x, y] = g.lonLatToPixel(ll.lon, ll.lat, 15), tx = Math.floor(x / 256), ty = Math.floor(y / 256);
  const blob = await readTile(m, 15, tx, ty); if (!blob) return 'no tile, native=' + m.native;
  const bmp = await createImageBitmap(blob), cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0);
  return { native: m.native, rgba: [...cx.getImageData(Math.floor(x) - tx * 256, Math.floor(y) - ty * 256, 1, 1).data] };
})()`);
console.log('tile pixel at the red square:', JSON.stringify(px));
check(px?.native === true && px.rgba[0] > 180 && px.rgba[1] < 90 && px.rgba[2] < 90, 'Android PDF engine drew the map in the right place');
await js("document.querySelector('[data-act=close]')?.click()"); await sleep(600);
sh('adb exec-out screencap -p > emu-map.png');

// 4b. import a design DXF through the same picker, map its colours, read crest/toe/design Z at the crosshair
await js("document.querySelector('#sheet [data-act=close]')?.click()"); await until("document.querySelector('#sheet').hidden", 5000); // a fresh panel, not the one still showing the last import
await js("document.querySelector('[data-act=layers]').click()"); await until("!document.querySelector('#sheet').hidden && !!document.querySelector('[data-act=dxf-pick]')"); await sleep(800);
await js("window.__clicks = []; document.addEventListener('click', (e) => window.__clicks.push(e.target.outerHTML.slice(0, 70)), true); document.getElementById('dxf-file').addEventListener('click', () => window.__clicks.push('input clicked'))");
sh('adb logcat -c');
check(await tapEl('[data-act=dxf-pick]'), 'tapped Impor desain (DXF) on the screen');
await sleep(2000);
console.log('  clicks seen by the page:', await js('JSON.stringify(window.__clicks)'));
console.log(sh("adb logcat -d | grep -iE 'chooser|GET_CONTENT|OPEN_DOCUMENT|ActivityTaskManager: START|Capacitor/WebChrome|BridgeWebChrome|File' | tail -15 || true"));
await pickInAndroid('mini-design.dxf');
await until("!!document.querySelector('[data-colour]') || /DXF/.test(document.querySelector('#layer-msg')?.textContent || '')", 20000);
const roles = await js("JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-colour]')].map(s => [s.dataset.colour, s.value])))");
check(roles === JSON.stringify({ 1: 'toe', 3: 'crest', 4: 'lain', 6: 'lain', 30: 'lain' }), `colour sheet offers green crest, red toe (${roles})`);
sh('adb exec-out screencap -p > emu-dxf-colours.png');
check(await tapEl('[data-act=dxf-save]'), 'tapped Simpan desain');
await until("/siap dipakai|garis/.test(document.querySelector('#layer-msg')?.textContent || '')", 20000);
check((await js("document.querySelector('#layer-msg').textContent")).includes('(8 garis)'), `design saved (${await js("document.querySelector('#layer-msg').textContent")})`);
await js("document.querySelector('[data-act=close]')?.click()"); await sleep(600);
const ping = async (what) => { const t = Date.now(); const v = await js('1 + 1'); console.log(`  ping ${what}: ${v === 2 ? Date.now() - t + ' ms' : 'NO ANSWER in ' + (Date.now() - t) + ' ms'}`); };
await ping('after close');
await js(`import('./js/utm.js').then(({ fromUtm50 }) => { const p = fromUtm50(577000, 129110); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 'moved'; })`);
for (let i = 0; i < 4; i++) { await sleep(1500); await ping(`${(i + 1) * 1.5} s after moving`); }
console.log('  readout timing:', await js(`(async () => { const { listDesigns } = await import('./js/tilestore.js'); const { designReadout } = await import('./js/designmap.js');
  const d = await listDesigns(), t = performance.now(), line = designReadout(d, 577000, 129110); return JSON.stringify({ n: d.length, ms: Math.round(performance.now() - t), line }); })()`));
console.log(sh("adb logcat -d | grep -iE 'ANR|not responding|FATAL|Choreographer.*Skipped' | tail -5 || true"));
check((await cells()) === '', 'crest, toe and design stay out of the way');
await swipeEl('#center-chip', -90); check(await js("document.querySelector('#kop').classList.contains('open')"), 'a swipe up opens them');
const readout = await cells();
check(readout === 'Crest 10 m S, Toe 10 m U, Desain 115,0', `crosshair readout: ${readout}`);
sh('adb exec-out screencap -p > emu-design.png');

// 4c. EOM (XYZ) through the picker, built in a worker; Z under the crosshair 2 m above the design
await js("document.querySelector('#sheet [data-act=close]')?.click()"); await until("document.querySelector('#sheet').hidden", 5000);
await js("document.querySelector('[data-act=layers]').click()"); await until("!document.querySelector('#sheet').hidden && !!document.querySelector('[data-act=eom-pick]')"); await sleep(800);
check(await tapEl('[data-act=eom-pick]'), 'tapped Impor EOM (XYZ) on the screen');
await pickInAndroid('mini-eom.xyz');
await until("/siap dipakai|Gagal|Tidak|bukan|memori/.test(document.querySelector('#layer-msg')?.textContent || '')", 60000);
const eomMsg = await js("document.querySelector('#layer-msg').textContent");
check(eomMsg.includes('mini-eom siap dipakai'), `EOM imported (${eomMsg})`);
await js("document.querySelector('[data-act=close]')?.click()"); await sleep(600);
await js(`import('./js/utm.js').then(({ fromUtm50 }) => { const p = fromUtm50(577000, 129110); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })`);
await sleep(1500);
const zline = await cells();
const xyz = await js("document.querySelector('#cc-xyz').textContent.replace(/\\s+/g, ' ').trim()");
check(zline === 'Crest 10 m S, Toe 10 m U, Desain 115,0, Selisih +2,0' && /^E 577000 N 129110 50N ?Z 117,0$/.test(xyz), `block under the map: ${xyz} | ${zline}`);
sh('adb exec-out screencap -p > emu-eom.png');
await swipeEl('#center-chip', 90); check(await js("!document.querySelector('#kop').classList.contains('open')"), 'a swipe down shuts them');
const relief = await js(`(async () => {
  const [{ listSurfaces }, { reliefTile }, { fromUtm50 }] = await Promise.all([import('./js/tilestore.js'), import('./js/surfacemap.js'), import('./js/utm.js')]);
  const s = (await listSurfaces())[0], p = fromUtm50(577000, 129300), z = 16, k = 2 ** z;
  const x = Math.floor((p.lon + 180) / 360 * k), y = Math.floor((1 - Math.log(Math.tan(p.lat * Math.PI / 180) + 1 / Math.cos(p.lat * Math.PI / 180)) / Math.PI) / 2 * k);
  const bmp = await createImageBitmap(new Blob([await reliefTile(s, z, x, y)], { type: 'image/png' }));
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0);
  const d = cx.getImageData(0, 0, 256, 256).data; let shaded = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) shaded++;
  return shaded;
})()`);
check(relief > 1000, `relief tile drawn in this WebView (${relief} shaded pixels)`);

// 4c2. an orthophoto from the phone's own Download folder: an ECW, then a GeoTIFF; decoded in this WebView's workers and drawn where its coordinates say
const ortho = async (file, name) => {
  await js("document.querySelector('#sheet [data-act=close]')?.click()"); await until("document.querySelector('#sheet').hidden", 5000); await tapEl('[data-act=layers]'); await until("!document.querySelector('#sheet').hidden && !!document.querySelector('[data-act=ortho-pick]')", 15000); await sleep(700);
  check(await tapEl('[data-act=ortho-pick]'), 'tapped Ortho ECW/TIFF'); await pickInAndroid(file); await until("/siap dipakai|bukan|tidak|gagal|rusak/i.test(document.querySelector('#layer-msg')?.textContent || '')", 60000);
  const said = await js("document.querySelector('#layer-msg').textContent"); check(said.startsWith(`${name} siap dipakai`), `ortho opened (${said})`); await js("document.querySelector('#sheet [data-act=close]').click()"); await sleep(900);
};
const orthoAt = (e, n) => js(`(async () => { const [{ listMaps }, { orthoTile }, { lonLatToPixel }, { fromUtm50 }] = await Promise.all([import('./js/tilestore.js'), import('./js/ortho.js'), import('./js/pdfgeo.js'), import('./js/utm.js')]);
  const m = (await listMaps())[0], p = fromUtm50(${e}, ${n}), [x, y] = lonLatToPixel(p.lon, p.lat, 20), b = await orthoTile(m.id, 20, Math.floor(x / 256), Math.floor(y / 256)); if (!b) return 'no tile';
  const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d'); g.drawImage(b, 0, 0); return [...g.getImageData(Math.floor((x % 256) * b.width / 256), Math.floor((y % 256) * b.height / 256), 1, 1).data]; })()`);
await ortho('emu-ortho.ecw', 'emu-ortho'); const cross = await orthoAt(576451.2 + 3, 130048.8), beside = await orthoAt(576451.2 + 3, 130048.8 + 2); check(cross[0] > 170 && cross[1] < 90 && cross[2] < 90 && !(beside[0] > 170 && beside[1] < 90), `the red cross of the ECW lies where it should (${cross}, beside it ${beside})`);
sh('adb exec-out screencap -p > emu-ortho.png');
await ortho('emu-foto.tif', 'emu-foto'); const mean = await orthoAt(576422, 130085); check(mean[3] === 255 && mean[0] > 60, `the GeoTIFF lies where it should (${mean})`);
sh('adb shell rm /sdcard/Download/emu-foto.tif'); sh('adb shell content call --method scan_volume --uri content://media --arg external_primary || true'); // the phone counts it among its pictures, and the step with the gallery takes the first one

// 4d. rock mass at a point: the rock mass app (its own code) in a frame, station tied to the point, Back key, sync
await js(`(async () => { const api = window.__memoryApi; await api.signOut(); await api.signInAdmin('admin@demo', 'demo');
  const m = (await api.codes()).find((c) => c.code === 'GAM-7K3P-Q9XD').member_id; await api.setPermission(m, 'rockmass', true, true);
  await api.signOut(); await api.redeem('GAM-7K3P-Q9XD', 'emu'); return 1; })()`);
await js("location.hash = '#/peta'; location.reload()"); await sleep(4000); await connect(); await cdp('Runtime.enable');
await until("JSON.parse(localStorage.gp_types || '[]').some((t) => t.code === 'rockmass')", 20000); await js("location.hash = '#/catat'");
await until("!!document.querySelector('#type option[value=rockmass]')", 20000);
await js("(() => { const t = document.querySelector('#type'); t.value = 'rockmass'; t.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#e').value = '577000'; document.querySelector('#n').value = '129300'; document.querySelector('[data-act=save]').click(); })()");
await until("window.__memoryApi.features().then((fs) => fs.some((f) => f.type_code === 'rockmass'))", 20000);
const rmId = await js("window.__memoryApi.features().then((fs) => fs.find((f) => f.type_code === 'rockmass').id)");
await js("location.hash = '#/peta'"); await until('window.__map && window.__map.loaded()', 20000); // opened from the map, as a user does
await js(`location.hash = '#/rm?id=${rmId}'`);
const frameDoc = "document.querySelector('#rm-frame')?.contentDocument";
await until(`!!${frameDoc}?.querySelector('[data-act=newJoint]')`, 30000);
check(await js("document.querySelector('#rm-frame').getBoundingClientRect().height > innerHeight * 0.7"), 'rock mass opens full screen for the point');
await js(`${frameDoc}.querySelector('[data-act=newJoint]').click()`);
await until(`${frameDoc}.location.hash.includes('/j/') && !!${frameDoc}.querySelector('input[data-part=b]')`, 10000);
await js(`(() => { const d = ${frameDoc}; for (const [part, v] of [['a', '120'], ['b', '60']]) { const el = d.querySelector('input[data-orient=j][data-part=' + part + ']'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
await sleep(800);
sh('adb exec-out screencap -p > emu-rockmass.png');
sh('adb shell input keyevent 4'); await sleep(1200);
check(/^#\/st\/[^/]+$/.test(await js(`${frameDoc}?.location.hash || ''`)), 'Back key: joint page -> station');
sh('adb shell input keyevent 4'); await sleep(2500);
check((await js('location.hash')) === '#/peta', `Back key: station -> map (${await js('location.hash')})`);
const synced = await js("window.__memoryApi.features().then((fs) => JSON.stringify(fs.find((f) => f.type_code === 'rockmass').attrs.rockmass?.joints?.[0] || null))");
check(/"dipDir":120/.test(synced) && /"dip":60/.test(synced), `station and joint sent with the point (${synced})`);

// 4e. the admin's monthly PDF: offered in Lapisan, downloaded on a tap, handed to Android in pieces, drawn natively
const geoB64 = readFileSync('tests/fixtures/mini-geo.pdf').toString('base64');
await js(`(async () => { const api = window.__memoryApi; await api.signOut(); await api.signInAdmin('admin@demo', 'demo');
  const bytes = Uint8Array.from(atob('${geoB64}'), (c) => c.charCodeAt(0));
  await api.addSurface('pdf', 'Peta Desember', { bytes: bytes.length }, new Blob([bytes]));
  await api.setBasemapKey('AAPTnot-a-real-key');
  await api.signOut(); await api.redeem('GAM-7K3P-Q9XD', 'emu'); return 1; })()`);
await js("document.querySelector('[data-act=layers]').click()");
await until("!document.querySelector('#sheet').hidden && !!document.querySelector('[data-act=pdf-get]')", 20000);
check(await tapEl('[data-act=pdf-get]'), 'tapped Unduh on the admin\'s PDF');
await until("/siap dipakai|Gagal|tidak/.test(document.querySelector('#layer-msg')?.textContent || '')", 60000);
const adminMap = await js("import('./js/tilestore.js').then(async (t) => JSON.stringify((await t.listMaps()).filter((m) => m.serverId).map((m) => ({ native: m.native, size: m.size, name: m.name }))))");
check(/"native":true/.test(adminMap) && /Peta Desember/.test(adminMap), `admin PDF downloaded and drawn by Android (${adminMap}; ${await js("document.querySelector('#layer-msg').textContent")})`);
await js("document.querySelector('[data-act=close]')?.click()"); await sleep(600);

// 4f. instruments: the crack meter on the map, tapped with a finger; a reading over the limit warns and turns it red
await js(`(async () => { const api = window.__memoryApi; await api.signOut(); await api.signInAdmin('admin@demo', 'demo');
  await api.saveInstrument({ id: 'CM_P6_01', kind: 'crack', pit: 'Utara', e: 577000, n: 129300, z: 110, limits: { rate: [1, 2, 5], total: [10, 20, 30] } });
  await api.saveReadings([{ instrument_id: 'CM_P6_01', date: '2026-10-08', vals: { h: 6.3, v: 6 } }, { instrument_id: 'CM_P6_01', date: '2026-10-09', vals: { h: 13.9, v: 13.2 } }]);
  const m = (await api.codes()).find((c) => c.code === 'GAM-7K3P-Q9XD').member_id; await api.setPermission(m, 'crack', true, true);
  await api.signOut(); await api.redeem('GAM-7K3P-Q9XD', 'emu'); return 1; })()`);
await js("location.hash = '#/data'; location.reload()"); await sleep(4000); await connect(); await cdp('Runtime.enable');
await js("location.hash = '#/peta'");
await until("window.__map && window.__map.loaded() && !!window.__map.getLayer('inst')", 30000);
if (await js("document.querySelector('#btn-follow')?.classList.contains('on')")) await tapEl('#btn-follow'); // stop following GPS, as a finger pan would
await js(`(() => { const p = window.__fromUtm(577000, 129300); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()`);
await sleep(2000);
const shownInst = () => js("window.__map.queryRenderedFeatures({ layers: ['inst'] }).map((f) => f.properties.iid)"), instTab = async () => { await tapEl('[data-act=layers]'); await until("!!document.querySelector('#sheet [data-tab=inst]')", 15000); await sleep(800); await tapEl('#sheet [data-tab=inst]'); await until("!!document.querySelector('#sheet [data-act=inst-vis]')", 15000); await sleep(500); };
const none = await shownInst(); check(!none.length, `points only: the crack meter is not on the map yet (${none})`); await instTab(); check(await tapEl('#sheet [data-kind=crack]'), 'tapped Crack meter in Lapisan'); await sleep(600); await tapEl('#sheet [data-act=close]'); await sleep(1200); const some = await shownInst(); check(some.includes('CM_P6_01'), `now it is (${some})`);
const mk = await js(`(() => { const p = window.__fromUtm(577000, 129300), s = window.__map.project([p.lon, p.lat]), b = document.querySelector('#map').getBoundingClientRect(); return { x: b.left + s.x, y: b.top + s.y }; })()`);
await tapAt(mk.x, mk.y);
await until("!!document.querySelector('#sheet form.reading')", 15000);
check(true, 'tapped the crack meter on the map: its reading form opened');
await js("(() => { const el = document.getElementById('rd-date'); el.value = '2026-10-10'; el.dispatchEvent(new Event('input', { bubbles: true })); })()"); // the calendar is Android's own UI
check(await typeIn('#rd-dh', '6.1') && await typeIn('#rd-dv', '7.3'), 'typed what it moved since yesterday');
check(await js("document.querySelector('#rd-h').value + ' ' + document.querySelector('#rd-v').value") === '20 20,5', `the total follows (${await js("document.querySelector('#rd-h').value + ' ' + document.querySelector('#rd-v').value")})`);
check(await js("document.querySelector('#rd-day .row2').getBoundingClientRect().top - document.querySelector('#rd-since').getBoundingClientRect().bottom <= 12"), 'no hole between a heading and its fields');
sh('adb exec-out screencap -p > emu-crack.png');
check(/Awas/.test(await js("document.querySelector('#rd-calc').textContent")), `live warning while typing (${await js("document.querySelector('#rd-calc').textContent")})`);
check(await tapEl('[data-act=rd-save]'), 'tapped Simpan bacaan');
await sleep(2500);
const mcol = await js("window.__map.getSource('inst').getData().then((d) => d.features[0].properties.color)");
const saved = await js("window.__memoryApi.readings().then((rs) => rs.length)");
check(mcol === '#dc2626' && saved === 3, `reading sent and the marker turned red (${mcol}, ${saved} readings)`);
await js("document.querySelector('#sheet [data-act=close]')?.click()"); await sleep(1000);
check(await tapEl('[data-act=layers]'), 'tapped Lapisan'); await until("!!document.querySelector('#sheet [data-tab=inst]')", 15000); await sleep(800);
check(await tapEl('#sheet [data-tab=inst]'), 'tapped the Instrumen tab'); await until("!!document.querySelector('#sheet [data-act=inst-vis]')", 15000);
const tabsFit = await js("(() => { const r = document.querySelector('.ltabs'); return r.scrollWidth <= r.clientWidth + 1; })()");
check(tabsFit, 'four tabs fit a 320 px screen');
check(await tapEl('#sheet [data-act=inst-vis]'), 'tapped that kind off again');
check(await js("!document.querySelector('#sheet [data-act=inst-vis]').checked && JSON.parse(localStorage.getItem('gp_layers')).instOff != null"), 'that kind is hidden');
await tapEl('#sheet [data-act=inst-vis]'); await js("document.querySelector('#sheet [data-act=close]').click()"); await sleep(800);
sh('adb exec-out screencap -p > emu-instrument.png');
await js("document.querySelector('#sheet [data-act=close]')?.click()"); await sleep(600);

// 4r. Live: opened from the menu with a finger, on the map with the same layers; Android's Back goes back one step at a time
check(await tapEl('.corner'), 'tapped the menu'); await until("document.body.classList.contains('nav-open')", 5000); await sleep(600);
check(await tapEl('#nav a[href="#/live"]'), 'tapped Live'); await until("location.hash === '#/live' && !!document.querySelector('.lv-warn button')", 20000);
await until("window.__map && window.__map.loaded() && !!window.__map.getSource('lv-people')", 30000); await sleep(1500);
const lv = JSON.parse(await js("JSON.stringify({ head: document.querySelector('#lv-head h1').textContent, warn: document.querySelector('.lv-warn').textContent, map: Math.round(document.querySelector('.mapbox').clientHeight), end: Math.round(document.querySelector('#lv').getBoundingClientRect().bottom), spill: document.querySelector('#lv').scrollWidth - document.querySelector('#lv').clientWidth, screen: innerHeight })"));
check(/^Hari ini/.test(lv.head) && /CM_P6_01/.test(lv.warn) && lv.map > 120 && lv.end <= lv.screen + 1 && lv.spill <= 0, `Live: map above, news below, the crack meter over its limit first (${JSON.stringify(lv)})`);
check(await js("window.__map.getSource('inst').getData().then((d) => d.features.length > 0)") && await js("window.__map.getLayer('grid') && !document.querySelector('.fab.plus')") === true, 'the same map, nothing to record with');
sh('adb exec-out screencap -p > emu-live.png');
check(await tapEl('.lv-warn button'), 'tapped the crack meter'); await until("!!document.querySelector('#lv-chart svg')", 10000); await sleep(900);
await js("document.querySelector('#lv-chart').scrollIntoView()"); await sleep(400); const day0 = await js("document.querySelector('#lv-day').textContent");
const ch = await js("(() => { const b = document.querySelector('#lv-chart svg').getBoundingClientRect(); return { x: b.left + b.width * 0.3, y: b.top + 80 }; })()"); await tapAt(ch.x, ch.y); await sleep(600);
check(await js("getComputedStyle(document.querySelector('#lv-chart svg')).outlineStyle") === 'none', 'no ring around the chart after a tap');
check(await js("document.querySelector('#lv-day').textContent") !== day0, `a finger on the chart reads another day (${day0}, then ${await js("document.querySelector('#lv-day').textContent")})`);
sh('adb exec-out screencap -p > emu-live-crack.png');
sh('adb shell input keyevent 4'); await sleep(900); check(await js("location.hash === '#/live' && !!document.querySelector('#lv-tabs .tab') && document.querySelector('#lv-tabs').offsetParent !== null"), 'Back: the list again');
sh('adb shell input keyevent 4'); await sleep(1500); check(await js("location.hash") === '#/peta', `Back again: the map screen (${await js('location.hash')})`);

// 4g. cross-section along three points (one bend) from the measure tool, with the design and EOM imported above
await js("location.hash = '#/garis?ukur&penampang'");
await until("window.__map && window.__map.loaded() && !!document.querySelector('[data-act=vertex]')", 20000);
for (const [ee, nn] of [[577000, 129050], [577000, 129200], [577040, 129200]]) {
  await js(`(() => { const p = window.__fromUtm(${ee}, ${nn}); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()`); await sleep(800);
  await tapEl('[data-act=vertex]'); await sleep(500);
}
const bar3 = await js("document.querySelector('.stats')?.textContent || document.body.innerText"); check(/Titik/.test(bar3) && !/Hektare/.test(bar3), 'three points stay a line, no area');
sh('adb exec-out screencap -p > emu-section-line.png');
check(await tapEl('#btn-section'), 'tapped Penampang with three points');
await until("!!document.querySelector('.sec-svg')", 60000);
const secHead = await js("document.querySelector('#sec-head').textContent");
check(/^190 m, 3 titik/.test(secHead) && /mini-eom/.test(secHead), `cross-section drawn (${secHead.slice(0, 90)})`);
check(await js("/Overall/.test(document.querySelector('#geo-tbl').textContent) && document.querySelectorAll('.geo-l').length > 0"), 'slope geometry drawn and listed');
check(await js("document.querySelectorAll('.geo-n').length > 0 && document.querySelectorAll('.sec-svg .bend').length === 1 && document.querySelector('.geo-no').textContent === '1'"), 'slopes numbered on the chart and in the table, bend marked');
await js("scrollTo(0, 0)"); check(await tapEl('[data-act=sec-in]'), 'tapped zoom in'); await sleep(800);
check(!(await js("document.querySelector('.sec-svg').getAttribute('aria-label')")).includes('jarak 0 sampai 190'), `zoomed (${await js("document.querySelector('.sec-svg').getAttribute('aria-label')")})`);
sh('adb exec-out screencap -p > emu-section.png');
sh('adb shell input keyevent 4'); await sleep(1500);
check((await js('location.hash')) === '#/garis?ukur&penampang', `Back key: section -> measure (${await js('location.hash')})`);
sh('adb shell input keyevent 4'); await sleep(1500);

// 4h. the coordinate: copied to Android's clipboard and pasted back into Ke koordinat; its format like Avenza: DMS, read it, back to UTM
await until("!!document.querySelector('#center-chip') && window.__map && window.__map.loaded()", 20000); await sleep(1000);
check(await tapEl('[data-act=coord-copy]'), 'tapped Salin koordinat'); await sleep(700);
const told = await js("document.querySelector('#toast').textContent"), en = (told.match(/E (\d+) N (\d+).* (\d+[NS])$/) || []).slice(1);
check(en.length === 3, `said what was copied (${told})`);
check(await tapEl('[data-act=plus]'), 'tapped +'); await until("!!document.querySelector('[data-act=goto]')", 10000); await sleep(600); check(await tapEl('[data-act=goto]'), 'tapped Ke koordinat'); await until("!!document.querySelector('#goto-e')", 10000);
await js("['goto-e', 'goto-n', 'goto-z'].forEach((i) => { document.getElementById(i).value = ''; })"); await sleep(600); check(await tapEl('#goto-e'), 'tapped Easting'); await sleep(1200);
sh('adb shell input keyevent 279'); await sleep(900); // paste
const back3 = await js("['goto-e', 'goto-n', 'goto-z'].map((i) => document.getElementById(i).value).join(' ')");
check(back3 === en.join(' '), `one paste fills Easting, Northing and zone (${back3})`);
if (/mInputShown=true/.test(sh('adb shell dumpsys input_method | grep -m1 -o "mInputShown=[a-z]*" || true'))) await back(); // the keyboard
await js("document.querySelector('#sheet [data-act=close]')?.click()"); await sleep(800);
check(await tapEl('#center-chip'), 'tapped the coordinate'); await sleep(600); check(await tapEl('[data-act=coord-fmt]'), 'tapped Format koordinat');
await until("!!document.querySelector('#sheet [data-f=dms]')", 10000);
check(await tapEl('#sheet [data-f=dms]'), 'picked derajat menit detik');
await sleep(800);
const dms = await js("document.querySelector('#cc-en').textContent");
check(/^\d+°\d\d'\d\d\.\d" [NS], \d+°\d\d'\d\d\.\d" [EW]$/.test(dms), `coordinate bar shows DMS (${dms})`);
await tapEl('[data-act=coord-fmt]'); await until("!!document.querySelector('#sheet [data-f=utm]')", 10000); await tapEl('#sheet [data-f=utm]'); await sleep(800);
const utm = await js("document.querySelector('#cc-en').textContent"); // the emulator's GPS is in California, zone 10N
check(/^E \d{6} N \d+ \d+[NS]$/.test(utm.replace(/\s+/g, ' ')), `back to UTM, zone named (${utm})`);

// 4j. satellite on Chrome 91: the layer goes in at the bottom with its credit (Esri also serves tiles for this made-up key)
await js("document.querySelector('[data-act=layers]').click()"); await until("document.querySelector('#bm-sel') && !document.querySelector('#bm-sel').options[1].disabled", 15000);
await js("(() => { const s = document.querySelector('#bm-sel'); s.value = 'sat'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()"); // a native <select> list is Android's own UI
await sleep(6000);
check(await js("window.__map.getStyle().layers[1].id === 'basemap' && document.body.textContent.includes('Powered by Esri')"), 'satellite layer under everything, with its credit');
check(await js("window.__map.isSourceLoaded('basemap')"), 'satellite tiles loaded over the real network');
await js("(() => { const s = document.querySelector('#grid-sel'); s.value = 'clear'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#sheet [data-act=close]').click(); return 1; })()"); await sleep(1500);
check(await js("getComputedStyle(document.querySelector('#collar .ct')).backgroundColor === 'rgba(0, 0, 0, 0)' && window.__map.getPaintProperty('grid', 'line-opacity') === 0.5"), 'the grid see-through over the satellite');
sh('adb exec-out screencap -p > emu-satellite.png');
await js("document.querySelector('[data-act=layers]').click()"); await until("!!document.querySelector('#grid-sel')", 15000); await js("(() => { const s = document.querySelector('#grid-sel'); s.value = 'grey'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
await js("(() => { const s = document.querySelector('#bm-sel'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#sheet [data-act=close]').click(); return 1; })()"); await sleep(800);

// 4i. Ubah on a real point with finger taps: blue star; a phone-only track drawn thick and dashed (data-driven dash on this WebView)
await js(`localStorage.setItem('gp_tracks_local', JSON.stringify([{ id: 'emu-track', name: 'Track emu', startedAt: Date.now(), distance: 100,
  line: [[576950, 129250], [577050, 129350]], style: { color: '#7c3aed', width: 6, dash: 'dash' } }]))`);
await js("location.hash = '#/data'"); await sleep(500); await js("location.hash = '#/peta'");
await until('window.__map && window.__map.loaded()', 20000);
await js("(() => { const p = window.__fromUtm(577000, 129300); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()"); await sleep(1500);
check(await tapEl('[data-act=layers]'), 'tapped Lapisan');
await until("!!document.querySelector('#sheet [data-tab=titik]')", 10000); await sleep(500);
check(await tapEl('#sheet [data-tab=titik]'), 'tapped the Titik tab');
await until(`!!document.querySelector('#list li[data-id="${rmId}"] [data-act=feat-edit]')`, 10000);
check(await tapEl(`#list li[data-id="${rmId}"] [data-act=feat-edit]`), 'tapped Ubah on our rock mass point');
await until("!!document.querySelector('#fe-sym')", 10000); await sleep(500);
check(await tapEl('#look summary'), 'opened Warna dan simbol'); await sleep(500);
check(await tapEl('.sw input[value="#2563eb"]'), 'tapped the blue swatch');
await js("(() => { const s = document.querySelector('#fe-sym'); s.value = 'star'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()"); // a native <select> list is Android's own UI
check(await tapEl('[data-act=save]'), 'tapped Simpan');
await until("location.hash === '#/peta' && window.__map && window.__map.loaded()", 20000);
if (await js("document.querySelector('#btn-follow')?.classList.contains('on')")) await tapEl('#btn-follow'); // GPS follow would pull the map back to the emulator's position
await js("(() => { const p = window.__fromUtm(577000, 129300); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()"); await sleep(2500);
const drawn = await js(`JSON.stringify({ star: window.__map.hasImage('sym:star:#2563eb:0:rockmass') || window.__map.hasImage('sym:star:#2563eb:1:rockmass'),
  pts: window.__map.queryRenderedFeatures({ layers: ['pts'] }).filter((f) => f.properties.sym === 'star').length,
  dashed: window.__map.queryRenderedFeatures({ layers: ['lines'] }).filter((f) => f.properties.dash === 'dash' && f.properties.w === 6).length })`);
const dr = JSON.parse(drawn);
check(dr.star && dr.pts > 0, `our point drawn as a blue star (${drawn})`);
check(dr.dashed > 0, `phone-only track drawn thick and dashed (${drawn})`);
sh('adb exec-out screencap -p > emu-style.png');

// 4l. a member with permission puts in a new crack meter himself, typing on the phone's keyboard
await js("(() => { const p = window.__fromUtm(577040, 129280); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()"); await sleep(1000);
check(await tapEl('[data-act=plus]'), 'tapped +'); await until("!!document.querySelector('.tile[data-type=crack]')", 10000); await sleep(600);
sh('adb exec-out screencap -p > emu-tambah.png');
check(await tapEl('.tile[data-type=crack]'), 'tapped Crack meter'); await until("!!document.querySelector('#fr-h')", 10000); await sleep(600);
check(await tapEl('[data-act=id-next]') && await js("document.querySelector('#name').value") === 'CM_P6_02', `the next ID is filled in (${await js("document.querySelector('#name').value")})`);
check(await typeIn('#fr-h', '2.5') && await typeIn('#fr-v', '1'), 'typed the first reading with the keyboard');
sh('adb exec-out screencap -p > emu-form.png');
check(await tapEl('[data-act=save]'), 'tapped Simpan'); await until("location.hash === '#/peta'", 10000); await sleep(2500);
const cm = await js("Promise.all([window.__memoryApi.instruments(), window.__memoryApi.readings()]).then(([is, rs]) => { const i = is.find((x) => x.id === 'CM_P6_02'); return JSON.stringify(i && [Math.round(i.e), Math.round(i.n), i.limits.rate, rs.find((r) => r.instrument_id === i.id)?.vals]); })");
check(cm === '[577040,129280,[1,2,5],{"h":2.5,"v":1}]', `instrument and first reading on the server, limits taken from CM_P6_01 (${cm})`);

// 4v. the crack meter's chart switched by finger, an instrument taken out of use and shown again from Lapisan, a point corrected from the Data page
const openInst = async (id) => { if (!(await js("document.querySelector('#sheet').hidden"))) { await tapEl('#sheet [data-act=close]'); await sleep(700); } await tapEl('[data-act=layers]'); await until("!!document.querySelector('#sheet [data-tab=inst]')", 15000); await sleep(700); await tapEl('#sheet [data-tab=inst]'); await until("!!document.querySelector('#sheet [data-act=inst-vis]')", 15000); await sleep(500); if (id) { await tapEl(`#sheet li[data-id=${id}] [data-act=inst-open]`); await until(`/${id}/.test(document.querySelector('#sheet .sheet-head').textContent)`, 10000); await sleep(700); } };
await openInst('CM_P6_01'); await until("!!document.querySelector('#sh-chart svg .tr')", 10000); await js("document.querySelector('#sh-chart').scrollIntoView({ block: 'center' })"); await sleep(500); sh('adb exec-out screencap -p > emu-grafik.png');
check(await tapEl('#sh-chart [data-part=total]'), 'tapped Total off'); await sleep(500); check(await js("!document.querySelector('#sh-chart polyline') && document.querySelectorAll('#sh-chart rect').length === 3 && document.documentElement.scrollWidth <= innerWidth"), 'only the daily bars are left, and they fit the screen');
await tapEl('#sh-chart [data-part=total]'); await openInst('CM_P6_02'); check(await tapEl('#sheet [data-act=inst-edit]'), 'tapped Ubah on my own instrument'); await until("!!document.querySelector('#active')", 10000); await sleep(600);
await js("(() => { const s = document.querySelector('#active'); s.value = '0'; s.dispatchEvent(new Event('change', { bubbles: true })); })()"); /* the list is Android's own window */ check(await tapEl('#sheet [data-act=save]'), 'tapped Simpan'); await until("/Tidak aktif\\./.test(document.querySelector('#sheet').textContent)", 10000); await sleep(1500);
const centred = () => js("(() => { const p = window.__fromUtm(577040, 129280); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()");
check(await js("window.__memoryApi.instruments().then((l) => l.find((i) => i.id === 'CM_P6_02').active === false)"), 'the server knows it is not in use'); await tapEl('#sheet [data-act=close]'); await centred(); await sleep(1500); const seen1 = await shownInst(); check(seen1.includes('CM_P6_01') && !seen1.includes('CM_P6_02'), `gone from the map (${seen1})`);
await openInst(''); check(await tapEl('#sheet [data-kind=xcrack]'), 'tapped Crack meter tidak aktif'); await sleep(900); await tapEl('#sheet [data-act=close]'); await sleep(1200); const seen2 = await shownInst(); check(seen2.includes('CM_P6_02'), `back on the map when asked for (${seen2})`); sh('adb exec-out screencap -p > emu-tidak-aktif.png');
await js("location.hash = '#/data'"); await until("!!document.querySelector('#rows [data-act=edit]')", 15000); await sleep(600); check(await tapEl('#rows [data-act=edit]'), 'tapped the pencil in the table'); await until("!!document.querySelector('#sheet #note')", 10000); await sleep(700); sh('adb exec-out screencap -p > emu-data-ubah.png');
check(await tapEl('#sheet [data-act=edit-back]'), 'tapped its cross'); await sleep(900); check(await js("location.hash === '#/data' && document.querySelector('#sheet').hidden"), 'back at the table'); await js("location.hash = '#/peta'"); await until("window.__map && window.__map.loaded() && !!window.__map.getLayer('inst')", 30000); await sleep(1000);

// 4n. a photo: the point is saved, Android's camera opens straight from the form, the picture is with the point and in the phone's gallery
await js("(() => { const p = window.__fromUtm(576960, 129330); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); return 1; })()"); await sleep(1000);
await tapEl('[data-act=plus]'); await until("!!document.querySelector('.tile[data-type=pengamatan]')", 10000); await sleep(600); await tapEl('.tile[data-type=pengamatan]'); await until("!!document.querySelector('#save-photo')", 10000); await sleep(600);
console.log('  camera apps:', sh('adb shell pm list packages | grep -i camera || true').replace(/\s+/g, ' '));
check(await tapEl('#prio') && await js("document.querySelector('#prio').checked"), 'ticked Prioritas'); await sleep(500); sh('adb exec-out screencap -p > emu-prioritas.png');
check(await tapEl('#save-photo'), 'tapped Foto in the form');
let cam = false; for (let i = 0; i < 20 && !cam; i++) { await sleep(1000); cam = /camera/i.test(focused()); }
check(cam, `Android's camera opens (${focused().split('\n')[0]})`);
for (let i = 0; i < 25 && !inApp(); i++) { // the first run asks a few things, then shutter, then the tick
  sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); const xml = sh('adb shell cat /sdcard/ui.xml');
  const at = [/content-desc="(?:Done|Review done)"[^>]*/i, /text="(?:while using the app|allow|next|ok|got it|no thanks)"[^>]*/i, /content-desc="(?:Shutter|Take photo)[^"]*"[^>]*/i].map((re) => xml.match(re)?.[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)).find(Boolean);
  if (at) sh(`adb shell input tap ${(+at[1] + +at[3]) >> 1} ${(+at[2] + +at[4]) >> 1}`); else console.log('  camera screen:', [...xml.matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).slice(0, 12).join(' | '));
  await sleep(2500);
}
check(inApp(), 'back in the app after the picture'); await sleep(2500);
const fotoOf = "window.__memoryApi.features().then(async (fs) => { const f = fs[fs.length - 1], { photosOf } = await import('./js/photos.js'), l = await photosOf(f.id); return JSON.stringify([f.name, Math.round(f.geom.coordinates[0]), l.length, l.every((p) => p.blob.size > 1000)]); })";
const foto1 = await js(fotoOf); check(/,576960,1,true\]$/.test(foto1 || ''), `the picture is with the point (${foto1})`);
const gal = sh('adb shell content query --uri content://media/external/images/media --projection relative_path:_display_name:_size | grep "mosz map" || true');
check(/Pictures\/mosz map/.test(gal), `and in the phone's gallery (${gal})`);
await until("window.__memoryApi.photos().then((l) => l.length === 1)", 30000); const up = await js("window.__memoryApi.photos().then((l) => l[0].size)"); check(up > 5000 && up <= 400000, `urgent: the photo went to the server by itself, ${Math.round(up / 1024)} KB`);
const urgentOn = await js("window.__map.queryRenderedFeatures({ layers: ['urgent'] }).length"); check(urgentOn >= 1, `its red mark is on the map (${urgentOn})`);
await tapAt(...Object.values(await js("(() => { const p = window.__fromUtm(576960, 129330), s = window.__map.project([p.lon, p.lat]), b = document.querySelector('#map').getBoundingClientRect(); return { x: b.left + s.x, y: b.top + s.y }; })()")));
await until("document.querySelectorAll('.photos .ph img').length === 1", 15000); check(await js("!!document.querySelector('.photos i.ok') && /1 foto di server/.test(document.querySelector('.photos').textContent) && document.querySelector('.urgent .lvl').textContent === 'Prioritas'"), 'its window says Prioritas, and that the photo is on the server');
sh(`adb shell 'cp "/sdcard/Pictures/mosz map/"*.jpg /sdcard/Download/ && content call --method scan_volume --uri content://media --arg external_primary' || true`); await sleep(1500); // the picker opens where it was last, and that is Download since the orthophotos
check(await tapEl('[data-act=photo-pick]'), 'tapped Galeri'); check(await pickPicture(), 'picked a picture in Android\'s own picker'); await until("document.querySelectorAll('.photos .ph img').length === 2", 20000); check(true, 'a picture from the phone added');
await sleep(600); sh('adb exec-out screencap -p > emu-foto.png');
// two fingers on the photo enlarge the photo in its frame, never the screen around it; one finger moves it; Back closes it
async function fingers(...paths) { // each path [[x0, y0], [x1, y1]] in page pixels, written to the touch screen itself: DevTools touches never reach this WebView, and `input` has one finger
  sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); const wv = webViewBox(), k = (+wv[3] - +wv[1]) / (await js('innerWidth')), [W, H] = sh('adb shell wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
  const dev = sh('adb shell getevent -lp 2>/dev/null').split('add device').find((d) => /"virtio_input_multi_touch_1"/.test(d)).match(/\/dev\/input\/event\d+/)[0], e = (type, code, value) => `sendevent ${dev} ${type} ${code} ${value}`, out = [];
  for (let i = 0; i <= 10; i++) {
    paths.forEach(([p, q], id) => out.push(e(3, 47, id), ...(i ? [] : [e(3, 57, 40 + id)]), e(3, 53, Math.round(((+wv[1] + (p[0] + ((q[0] - p[0]) * i) / 10) * k) / W) * 32767)), e(3, 54, Math.round(((+wv[2] + (p[1] + ((q[1] - p[1]) * i) / 10) * k) / H) * 32767)), e(3, 58, 512)));
    out.push(e(0, 0, 0));
  }
  paths.forEach((_, id) => out.push(e(3, 47, id), e(3, 57, -1))); out.push(e(0, 0, 0));
  writeFileSync('fingers.sh', `${out.join('\n')}\n`); sh('adb push fingers.sh /data/local/tmp/fingers.sh'); sh('adb shell su 0 sh /data/local/tmp/fingers.sh'); await sleep(500);
}
const lookFoto = () => js("(() => { const f = document.querySelector('#ask .pic').getBoundingClientRect(), i = document.querySelector('#ask img').getBoundingClientRect(); return { x: Math.round(f.left + f.width / 2), y: Math.round(f.top + f.height / 2), h: Math.round(f.height), k: Math.round((i.width / f.width) * 100) / 100, dx: Math.round(i.left + i.width / 2 - f.left - f.width / 2), page: visualViewport.scale }; })()");
check(await tapEl('.ph[data-act=photo-open]'), 'tapped the photo'); await until("document.querySelector('#ask .pic img')?.naturalWidth > 0", 10000); await sleep(600);
const ph0 = await lookFoto(); await fingers([[ph0.x - 30, ph0.y], [ph0.x - 100, ph0.y]], [[ph0.x + 30, ph0.y], [ph0.x + 100, ph0.y]]); const ph1 = await lookFoto();
check(ph0.k === 1 && ph1.k > 2 && ph1.page === 1, `two fingers enlarge the photo, not the screen (${JSON.stringify([ph0, ph1])})`);
await fingers([[ph0.x, ph0.y], [ph0.x - 60, ph0.y]]); const ph2 = await lookFoto(); check(ph2.dx < ph1.dx - 40, `one finger moves it (${ph1.dx}, then ${ph2.dx})`);
sh('adb exec-out screencap -p > emu-foto-zoom.png');
await fingers([[ph0.x - 110, ph0.y], [ph0.x - 20, ph0.y]], [[ph0.x + 110, ph0.y], [ph0.x + 20, ph0.y]]); const ph3 = await lookFoto(); check(ph3.k === 1 && ph3.dx === 0 && ph3.page === 1, `and back to the whole photo (${JSON.stringify(ph3)})`);
await back(); check(await js("!document.querySelector('#ask') && !document.querySelector('#sheet').hidden"), 'Back closes the photo, the point is still open');

// 4u. the window over the map, by finger: pulled down it rests at a quarter instead of closing, the map above it is slid, and Ubah is filled in there
const win = () => js("(() => { const s = document.querySelector('#sheet'), H = s.parentElement.clientHeight; return { open: !s.hidden, stop: s.dataset.stop || '', h: s.offsetHeight, H, part: Math.round((s.offsetHeight / H) * 100) }; })()"), midMap = () => js("import('./js/utm.js').then(({ toUtm50 }) => { const c = window.__map.getCenter(), u = toUtm50(c.lat, c.lng); return [Math.round(u.e * 10) / 10, Math.round(u.n * 10) / 10]; })");
const w0 = await win(); await swipeEl('#sheet .sheet-head', w0.h - w0.H * 0.25, 1500); const w1 = await win(); check(w0.stop === '' && w1.open && w1.stop === 'low' && w1.h < w0.h / 1.4, `pulled to a quarter it stays (${JSON.stringify([w0, w1])})`);
const m0 = await midMap(); await swipeEl('#map', -70, 700); const m1 = await midMap(); check(m1[1] < m0[1] - 10 && (await win()).stop === 'low', `the map slides above it (${m0}, then ${m1})`);
const bare = await js("(() => { const m = window.__map, b = document.querySelector('#map').getBoundingClientRect(); for (let y = 100; y < b.height * 0.6; y += 20) for (let x = 80; x < b.width - 100; x += 20) if (!m.queryRenderedFeatures([[x - 26, y - 26], [x + 26, y + 26]], { layers: ['pts', 'inst', 'lines'] }).length) return [b.left + x, b.top + y]; return null; })()");
await tapAt(...bare); await sleep(700); check((await win()).stop === 'low', `a tap on the bare map leaves it (${bare})`); sh('adb exec-out screencap -p > emu-jendela.png');
await swipeEl('#sheet .at', -110, 120); const w2 = await win(); check(w2.stop === 'mid', `a flick on the window lifts it to half (${JSON.stringify(w2)})`);
check(await tapEl('#sheet .sheet-head b'), 'tapped its head'); await sleep(600); check((await win()).stop === '', 'a tap on its head opens it');
check(await tapEl('#sheet [data-act=edit]'), 'tapped Ubah'); await until("!!document.querySelector('#sheet #note')", 10000); await sleep(700); const w3 = await win(); check((await js('location.hash')) === '#/peta' && w3.stop === 'mid', `the form comes in the same window (${JSON.stringify(w3)})`);
check(await tapEl('#note'), 'tapped Catatan'); await sleep(1500); sh('adb shell input text dicek'); await sleep(900);
const typing = await js("(() => { const r = document.querySelector('#note').getBoundingClientRect(), b = document.querySelector('#sheet .save').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), save: Math.round(b.top), screen: innerHeight, value: document.querySelector('#note').value }; })()"); sh('adb exec-out screencap -p > emu-ubah.png');
check(typing.value === 'dicek' && typing.top > 0 && typing.bottom <= typing.save + 1 && typing.save < typing.screen, `the field is in sight above the keyboard (${JSON.stringify(typing)})`);
if (/mInputShown=true/.test(sh('adb shell dumpsys input_method | grep -m1 -o "mInputShown=[a-z]*" || true'))) { sh('adb shell input keyevent 4'); await sleep(1200); }
const w4 = await win(); check(w4.open && w4.stop === 'mid' && Math.abs(w4.part - 50) <= 1, `half the screen again when the keyboard is gone (${JSON.stringify(w4)})`);
await swipeEl('#sheet .sheet-head', w4.H * 0.25, 1500); check((await win()).stop === 'low', 'the form is lowered to see the map'); await swipeEl('#map', 60, 700); const m2 = await midMap(); await swipeEl('#sheet .sheet-head', -w4.H * 0.25, 1200);
check(await tapEl('#sheet [data-act=centre]') && JSON.stringify(await midMap()) === JSON.stringify(m2), 'tapped Dari tanda + di peta, the map has not moved'); check(await tapEl('#sheet [data-act=save]'), 'tapped Simpan'); await until("!!document.querySelector('#sheet .at')", 10000); await sleep(1500);
const put = await js("window.__memoryApi.features().then((l) => { const f = l.find((x) => x.note === 'dicek'); return f && f.geom.coordinates; })"); check(!!put && Math.abs(put[0] - m2[0]) < 0.2 && Math.abs(put[1] - m2[1]) < 0.2 && (await win()).open, `the point is where the crosshair was, its window is open (${put} and ${m2})`);
await swipeEl('#sheet .sheet-head', (await win()).H * 0.8, 1500); check(!(await win()).open, 'one long pull closes it');

// 4w. Live, as the office sees it: the urgent point on top, with its photo from the server
await js("location.hash = '#/live'"); await until("/Prioritas/.test(document.querySelector('.lv-warn button')?.textContent || '')", 20000); await sleep(1500); sh('adb exec-out screencap -p > emu-live-prioritas.png');
check(await tapEl('.lv-warn button'), 'tapped the urgent point in Live'); await until("document.querySelector('.lv-item .ph img')?.naturalWidth > 0", 20000); check(await js("!document.querySelector('.lv-item .ph.add') && document.querySelector('#lv').scrollWidth <= document.querySelector('#lv').clientWidth"), 'its photo is there, to look at only');
await back(); await back(); check(await js("location.hash") === '#/peta', `Back twice: the map (${await js('location.hash')})`); await until("window.__map && window.__map.loaded() && !!window.__map.getLayer('urgent')", 30000); await sleep(1200);

// 4m. the table saved as a file on the phone, in Download, as any app would
await js("location.hash = '#/data'"); await until("!!document.querySelector('#rows tr')", 15000); await sleep(600);
sh('adb exec-out screencap -p > emu-data.png');
check(await tapEl('[data-act=xlsx]'), 'tapped Excel'); await until("!!document.querySelector('#ask')", 20000);
const files = sh('adb shell ls -l /sdcard/Download/ | grep Data_lapangan || true');
check(/Data_lapangan_titik_[\d-]+\.xlsx/.test(files) && +files.trim().split(/\s+/)[4] > 4000, `Excel file in Download (${files})`);
sh('adb exec-out screencap -p > emu-simpan-file.png');
check(await tapEl('[data-ask=yes]'), 'tapped Bagikan'); let share = false; for (let i = 0; i < 15 && !share; i++) { await sleep(1000); share = /chooser|resolver|DevicePicker/i.test(focused()); } // this bare Android has only Bluetooth to share to, and opens it at once
check(share, `Android's share sheet opens (${focused().split('\n')[0]})`); sh('adb shell input keyevent 4'); await sleep(1500);
await js("location.hash = '#/peta'"); await until('window.__map && window.__map.loaded()', 20000);

// 4p. sent by hand: a point saved without signal puts a dot on the menu button; the button sends it and the history says when
await js("window.__memoryApi.offline = true"); await tapEl('[data-act=plus]'); await until("!!document.querySelector('.tile[data-type=rembesan]')", 10000); await sleep(600); await tapEl('.tile[data-type=rembesan]'); await until("!!document.querySelector('[data-act=save]')", 10000); await sleep(600);
check(await tapEl('[data-act=save]'), 'saved a point without signal'); await until("location.hash === '#/peta' && document.body.classList.contains('q-wait')", 10000); await sleep(4000); // the message is gone
check(await tapEl('.corner'), 'tapped the menu in the corner of the map'); await until("document.body.classList.contains('nav-open')", 5000); await sleep(600);
sh('adb exec-out screencap -p > emu-menu.png'); check(await js("document.querySelector('#q').textContent.trim() === '1 belum terkirim'"), 'the menu says how many wait');
check(await tapEl('#nav a[href="#/kirim"]'), 'tapped Status kirim'); await until("!!document.querySelector('[data-act=sync-now]')", 10000); await sleep(600);
check(await tapEl('[data-act=sync-now]'), 'tapped Sinkronkan sekarang'); await until("/Sinyal belum cukup/.test(document.querySelector('#toast').textContent)", 15000); check(true, 'without signal it says so');
await js("window.__memoryApi.offline = false"); await sleep(3500); check(await tapEl('[data-act=sync-now]'), 'tapped it again with signal'); await until("/1 data terkirim|Sudah sinkron/.test(document.querySelector('#toast').textContent)", 20000); // the app also sends by itself every minute and may have been first
const top1 = await js("[...document.querySelectorAll('.log li')][0]?.innerText.replace(/\\s+/g, ' ')"); check(/^\d\d[.:]\d\d R-01 Rembesan air, .*Baru$/.test(top1 || ''), `history, newest first (${top1})`);
sh('adb exec-out screencap -p > emu-sinkron.png'); await back(); check((await js('location.hash')) === '#/peta' && !(await js("document.body.classList.contains('q-wait')")), 'back on the map, no dot left');

// 4o. pit limit: an outline tapped on the map, ticked by the admin; an EOM imported after that on this phone keeps only what is inside
await js("location.hash = '#/garis?type=batas'"); await until("!!document.querySelector('#btn-finish') && window.__map && window.__map.loaded()", 20000);
for (const [ee, nn] of [[576990, 129060], [577040, 129060], [577040, 129120], [576990, 129120]]) {
  await js(`(() => { const p = window.__fromUtm(${ee}, ${nn}); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 18 }); return 1; })()`); await sleep(700);
  await tapEl('[data-act=vertex]'); await sleep(400);
}
check((await js("document.querySelector('#line-stats').textContent")).includes('0,30'), 'area outline closed, 0,30 ha');
sh('adb exec-out screencap -p > emu-batas.png');
check(await tapEl('#btn-finish'), 'tapped Selesai'); await until("!!document.querySelector('[data-act=save]')", 10000); await sleep(600);
await js("document.querySelector('[data-act=save]').click()"); await until("location.hash === '#/peta'", 15000); await sleep(2500);
await js(`(async () => { const api = window.__memoryApi; await api.signOut(); await api.signInAdmin('admin@demo', 'demo');
  const f = (await api.features()).find((x) => x.type_code === 'batas'); await api.upsertFeatures([{ ...f, attrs: { ...f.attrs, batas_pit: true }, updated_at: new Date().toISOString() }]);
  await api.signOut(); await api.redeem('GAM-7K3P-Q9XD', 'emu'); return 1; })()`);
await js("location.hash = '#/data'"); await sleep(1500); await js("location.hash = '#/peta'"); await until('window.__map && window.__map.loaded()', 20000); await sleep(2500);
await js("document.querySelector('[data-act=layers]').click()"); await until("!document.querySelector('#sheet').hidden && !!document.querySelector('[data-act=eom-pick]')"); await sleep(800);
await tapEl('[data-act=eom-pick]'); await pickInAndroid('mini-eom.xyz');
await until("/siap dipakai|Gagal|Tidak|bukan|memori|batas/.test(document.querySelector('#layer-msg')?.textContent || '')", 60000);
const cutBox = await js("import('./js/tilestore.js').then(async (t) => JSON.stringify((await t.listSurfaces()).sort((a, b) => b.created - a.created)[0].bbox.map(Math.round)))");
check(cutBox === '[576990,129060,577040,129120]', `EOM cut to the pit limit on this phone (${cutBox}; ${await js("document.querySelector('#layer-msg').textContent")})`);
await js("document.querySelector('#sheet [data-act=close]')?.click()"); await sleep(800);

// 4q. the admin's own phone: a point typed without signal is in the backup taken on the way back into signal. The daily report is made from that file
check(await tapEl('.corner'), 'tapped the menu'); await until("document.body.classList.contains('nav-open')", 5000); await sleep(600);
check(await tapEl('#logout'), 'tapped Keluar'); await until("!!document.querySelector('#ask')", 5000); await sleep(600); await tapEl('[data-ask=yes]'); await until("!!document.querySelector('#code')", 10000); await sleep(600);
check(await tapEl('a[href="#/masuk-admin"]'), 'tapped Masuk sebagai admin'); await until("!!document.querySelector('#email')", 10000); await sleep(600);
check(await typeIn('#email', 'admin@demo') && await typeIn('#pw', 'demo'), 'typed the admin account'); check(await tapEl('[data-act=login]'), 'tapped Masuk');
await until("location.hash === '#/peta' && !!window.__map && window.__map.loaded()", 30000); await sleep(1500); await js('window.__memoryApi.offline = true');
check(await tapEl('[data-act=plus]'), 'tapped +'); await until("!!document.querySelector('.tile[data-type=failure]')", 10000); await sleep(600); await tapEl('.tile[data-type=failure]'); await until("!!document.querySelector('#note')", 10000); await sleep(600);
check(await typeIn('#note', 'dari_pit'), 'typed a note without signal'); check(await tapEl('[data-act=save]'), 'saved it'); await until("location.hash === '#/peta' && document.body.classList.contains('q-wait')", 10000); await sleep(3500);
// the signal lets lists through first; what the phone sends gets through only from the moment the finger is on the button, or the timer could have sent it before
await js("(() => { const a = window.__memoryApi, send = a.upsertFeatures; a.upsertFeatures = async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); }; a.offline = false; window.__signal = () => document.addEventListener('pointerdown', () => { a.upsertFeatures = send; }, { once: true, capture: true }); })()");
check(await tapEl('.corner'), 'tapped the menu'); await until("document.body.classList.contains('nav-open')", 5000); await sleep(600); check(await tapEl('#nav a[href="#/admin"]'), 'tapped Admin'); await until("!!document.querySelector('[data-act=backup]')", 15000); await sleep(600);
await js('window.__signal()'); check(await js("JSON.parse(localStorage.gp_outbox || '[]').length === 1"), 'the point still waits on the phone'); check(await tapEl('[data-act=backup]'), 'tapped Unduh cadangan'); await until("/folder Download/.test(document.querySelector('#ask')?.textContent || '')", 30000);
sh('adb exec-out screencap -p > emu-cadangan.png'); const zipName = await js("document.querySelector('#ask p').textContent"); sh(`adb pull "/sdcard/Download/${zipName}" cadangan-emu.zip`);
const backed = JSON.parse(sh('unzip -p cadangan-emu.zip data.json')).features.map((f) => f.note).filter(Boolean); check(backed.includes('dari_pit'), `the backup in Download has the point from the pit (${zipName}: ${JSON.stringify(backed)})`);
await tapEl('[data-ask=no]'); await sleep(800);
// 4t. a workbook of instruments straight from the phone, one with macros, as Android's own picker offers it: what is new is shown, then saved
await js("location.hash = '#/admin/instrumen'"); await until("!!document.querySelector('#imp-file')", 15000); await sleep(800); const before = await js("window.__memoryApi.instruments().then((l) => l.length)");
check(await tapEl('.admin-main .btns label.primary'), 'tapped Ambil dari Excel'); await pickInAndroid('mini-gwl.xlsm'); await until("!!document.querySelector('#imp-sum .panel')", 30000); await sleep(600);
sh('adb exec-out screencap -p > emu-excel.png'); check(await js("/GWL piezometer/.test(document.querySelector('#imp-sum').textContent)"), `what the workbook brings (${(await js("document.querySelector('#imp-sum').innerText")).replace(/\s+/g, ' ')})`);
check(await tapEl('[data-act=inst-import]'), 'tapped Simpan'); await until("/Tersimpan: 1 alat/.test(document.querySelector('#toast').textContent)", 20000); check((await js("window.__memoryApi.instruments().then((l) => l.length)")) === before + 1, 'the piezometer from Excel is on the server');
await js("location.hash = '#/peta'"); await until('window.__map && window.__map.loaded()', 20000); await sleep(800);

const missing = pageErrors.filter((e) => /is not a function|is not defined|Unexpected token/.test(e));
check(!missing.length, `no errors from browser features this WebView lacks${missing.length ? ': ' + [...new Set(missing.map((e) => e.split('\n')[0]))].join(' | ') : ''}`);
console.log('  before Back:', await js("JSON.stringify({ hash: location.hash, sheet: document.querySelector('#sheet')?.hidden })"));
// 4k. update from inside the app: the real latest release is downloaded and verified, Android asks its permission once, then its installer opens
await js("location.hash = '#/pembaruan'");
for (let i = 0; i < 4 && !(await js("document.querySelector('#up-go') && !document.querySelector('#up-go').hidden")); i++) { await sleep(8000); console.log('  update check:', await js("document.querySelector('#up-state')?.textContent"), await js("fetch('https://api.github.com/repos/muslimsyaban/mosz-map/releases/latest').then((r) => r.status + ' left ' + r.headers.get('x-ratelimit-remaining'))")); await js("document.querySelector('[data-act=up-check]')?.click()"); }
await until("document.querySelector('#up-go') && !document.querySelector('#up-go').hidden", 30000);
console.log('  update page:', await js("document.querySelector('#up-state').textContent"));
// 4s. what this phone holds for a place without a signal, and the button that fetches all of it
const held = "[...document.querySelectorAll('#siap li')].map((l) => l.querySelector('b').textContent + ': ' + (l.querySelector('.tag') || l.querySelector('.btn')).textContent).join(', ')";
await until("document.querySelectorAll('#siap li').length > 1", 20000); const held0 = await js(held); check(!/Aplikasi/.test(held0) && /Titik dan garis tim: Tersimpan/.test(held0), `what this phone holds (${held0})`);
check(await tapEl('#siap-go'), 'tapped the button that fetches everything'); await until("/Siap dipakai tanpa sinyal/.test(document.querySelector('#toast.show')?.textContent || '')", 40000); await sleep(600); check(!/Belum/.test(await js(held)), `ready without a signal (${await js(held)})`);
sh('adb exec-out screencap -p > emu-siap.png');
check(await tapEl('#up-go'), 'tapped Perbarui sekarang');
let settings = false; for (let i = 0; i < 60 && !settings; i++) { await sleep(1000); settings = /settings/i.test(focused()); }
check(settings, `downloaded, then Android's permission page opens (${await js("document.querySelector('#up-msg').textContent")})`);
sh('adb shell input keyevent 4'); await sleep(2000);
check(await js("/belum mengizinkan/.test(document.querySelector('#up-msg').textContent)"), 'going back without the permission is explained');
sh('adb shell appops set id.mosz.map REQUEST_INSTALL_PACKAGES allow'); await sleep(2000);
check(inApp() && await js("location.hash") === '#/pembaruan', 'app still open after the permission is given');
check(await tapEl('#up-go'), 'tapped Perbarui sekarang again');
let installer = false; for (let i = 0; i < 30 && !installer; i++) { await sleep(1000); installer = /packageinstaller/i.test(focused()); }
check(installer, `Android's installer opens on the downloaded APK (${focused().split('\n')[0]})`);
sh('adb exec-out screencap -p > emu-update.png');
sh('adb shell input keyevent 4'); await sleep(2000);
await back(); check((await js('location.hash')) === '#/peta', `Back: update page -> map (${await js('location.hash')})`);

// 5. Back on the map leaves the app
await back();
check(!inApp(), 'Back on the map leaves the app');
console.log(focused());
shots(['ortho', 'prioritas', 'live-prioritas', 'grafik', 'tidak-aktif', 'data-ubah', 'jendela', 'ubah', 'excel', 'siap', 'live', 'live-crack', 'masuk', 'map', 'eom', 'crack', 'satellite', 'menu', 'sinkron', 'cadangan', 'form', 'foto', 'foto-zoom', 'section-line', 'style']);
console.log(failed ? `${failed} check(s) failed` : 'ANDROID BACK OK');
setTimeout(() => process.exit(failed ? 1 : 0), 3000); // time for the log to be written out
