import { readFileSync } from 'node:fs';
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
// a finger dragged over an element, dy CSS pixels (up is negative)
async function swipeEl(sel, dy) {
  const r = await js(`(() => { const b = document.querySelector('${sel}').getBoundingClientRect(); return { x: b.left + b.width / 3, y: b.top + b.height / 2, w: innerWidth }; })()`);
  sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); const wv = webViewBox(), k = wv ? (+wv[3] - +wv[1]) / r.w : 1, x = Math.round((wv ? +wv[1] : 0) + r.x * k), y = Math.round((wv ? +wv[2] : 0) + r.y * k);
  sh(`adb shell input swipe ${x} ${y} ${x} ${Math.round(y + dy * k)} 250`); await sleep(900);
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

// ---- what do two fingers do in this WebView?
await js(`(async () => { const { savePhoto } = await import('./js/photos.js'), f = (await window.__memoryApi.features())[0]; window.__f = f?.id; return f?.name; })()`);
await js("location.hash = '#/peta'"); await until("window.__map && window.__map.loaded()", 30000);
console.log('chrome', await js('navigator.userAgent'));
const id = await js(`(async () => {
  const { savePhoto } = await import('./js/photos.js'), c = document.createElement('canvas'); c.width = 1200; c.height = 900; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 600, 900); x.fillStyle = '#33c'; x.fillRect(600, 0, 600, 900);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8)); await savePhoto({ id: 'p1', fid: 'x1', t: Date.now(), blob });
  const { fotoActions, photosHtml, fillPhotos } = await import('./js/views/foto.js'); const d = document.createElement('div'); d.innerHTML = photosHtml('x1'); document.body.append(d); await fillPhotos('x1', true);
  fotoActions['photo-open']({ feature: () => ({ name: 'uji' }) }, d.querySelector('.ph')); return 'ok'; })()`);
console.log('opened', id); await sleep(1500);
await js(`(() => { window.__p = []; for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchend']) document.querySelector('#ask .pic').addEventListener(t, (e) => window.__p.push([t, e.pointerId ?? e.touches.length, Math.round(e.clientX || 0), e.isTrusted])); addEventListener('error', (e) => window.__p.push(['error', e.message])); return 1; })()`);
const look = () => js("(() => { const f = document.querySelector('#ask .pic').getBoundingClientRect(), i = document.querySelector('#ask img').getBoundingClientRect(), p = window.__p.splice(0); return { x: Math.round(f.left + f.width / 2), y: Math.round(f.top + f.height / 2), k: Math.round((i.width / f.width) * 100) / 100, page: visualViewport.scale, n: p.length, first: p.slice(0, 6), last: p.slice(-3) }; })()");
const at = await look(); console.log('start', JSON.stringify(at));
const reset = () => js("(() => { const i = document.querySelector('#ask img'); return i.style.transform; })()");
// A
let r = await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x - 30, y: at.y, id: 0 }, { x: at.x + 30, y: at.y, id: 1 }] }); console.log('A start', JSON.stringify(r).slice(0, 300));
for (let i = 1; i <= 10; i++) { r = await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x - 30 - 6 * i, y: at.y, id: 0 }, { x: at.x + 30 + 6 * i, y: at.y, id: 1 }] }); await sleep(20); } console.log('A move', JSON.stringify(r).slice(0, 300));
r = await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); console.log('A end', JSON.stringify(r).slice(0, 200)); await sleep(500); console.log('A', JSON.stringify(await look()), await reset());
// B
r = await cdp('Input.synthesizePinchGesture', { x: at.x, y: at.y, scaleFactor: 2.5, relativeSpeed: 400, gestureSourceType: 'touch' }); console.log('B answer', JSON.stringify(r).slice(0, 300)); await sleep(800); console.log('B', JSON.stringify(await look()), await reset());
// C: the touch screen itself
const devs = sh('adb shell getevent -lp 2>/dev/null || true'); console.log(devs.split('add device').filter((d) => /ABS_MT_POSITION_X/.test(d)).map((d) => d.split('\n').filter((l) => /name:|MT_POSITION|MT_SLOT|MT_PRESSURE|MT_TOUCH|\/dev/.test(l)).join(' | ')).join('\n'));
console.log('root?', sh('adb shell su 0 id || true'));
const dev = devs.split('add device').filter((d) => /ABS_MT_POSITION_X/.test(d)).map((d) => ({ path: d.match(/\/dev\/input\/event\d+/)[0], name: d.match(/name:\s+"([^"]*)"/)?.[1], mx: +d.match(/ABS_MT_POSITION_X.*?max (\d+)/)?.[1], my: +d.match(/ABS_MT_POSITION_Y.*?max (\d+)/)?.[1] })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })); console.log(JSON.stringify(dev));
sh('adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true'); const wv = webViewBox(), size = sh('adb shell wm size').match(/(\d+)x(\d+)/).slice(1).map(Number), w0 = await js('innerWidth'), sc = (+wv[3] - +wv[1]) / w0;
for (const d of dev.slice(0, 2)) {
  const X = (x) => Math.round(((+wv[1] + x * sc) / size[0]) * d.mx), Y = (y) => Math.round(((+wv[2] + y * sc) / size[1]) * d.my), e = (t, c, v) => `sendevent ${d.path} ${t} ${c} ${v}`, L = [];
  const pt = (slot, x, y, id) => [e(3, 47, slot), ...(id != null ? [e(3, 57, id)] : []), e(3, 53, X(x)), e(3, 54, Y(y)), e(3, 58, 512)];
  L.push(...pt(0, at.x - 30, at.y, 11), ...pt(1, at.x + 30, at.y, 12), e(0, 0, 0));
  for (let i = 1; i <= 10; i++) L.push(...pt(0, at.x - 30 - 7 * i, at.y), ...pt(1, at.x + 30 + 7 * i, at.y), e(0, 0, 0));
  L.push(e(3, 47, 0), e(3, 57, -1), e(3, 47, 1), e(3, 57, -1), e(0, 0, 0));
  (await import('node:fs')).writeFileSync('p.sh', L.join('\n') + '\n'); sh('adb push p.sh /data/local/tmp/p.sh'); const t = Date.now(); console.log('C', d.name, sh('adb shell su 0 sh /data/local/tmp/p.sh 2>&1 || true').slice(0, 300), Date.now() - t, 'ms'); await sleep(600);
  console.log('C', JSON.stringify(await look()), await reset());
}
sh('adb exec-out screencap -p > emu-fail.png'); shots(['fail']);
process.exit(0);
