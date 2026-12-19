// Drives the debug APK in an Android emulator through the WebView's DevTools socket and presses the real
// Android Back key (adb keyevent 4). Run by .github/workflows/android-e2e.yml after the app is started.
import { execSync } from 'node:child_process';

const sh = (c) => execSync(c, { encoding: 'utf8', timeout: 20000 }).trim();
setTimeout(() => { console.log('FAIL whole test timed out'); process.exit(2); }, 240000).unref();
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
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); });
}
const cdp = (method, params = {}) => new Promise((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (waiting.delete(id)) r({}); }, 10000); });
const js = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
async function until(expr, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(300); } throw new Error(`timeout: ${expr} (hash ${await js('location.hash')})`); }
const back = async () => { sh('adb shell input keyevent 4'); await sleep(1500); };
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

console.log('pages:', await (await fetch('http://127.0.0.1:9222/json').catch(() => null))?.text?.());
await connect();
await cdp('Runtime.enable');
await js("location.href = 'https://localhost/?api=memory#/kode'");
await sleep(3000); await connect(); // navigation replaced the page target
await until("!!document.querySelector('#code')");
await js("document.querySelector('#code').value = 'GAM-7K3P-Q9XD'; document.querySelector('[data-act=redeem]') ? document.querySelector('[data-act=redeem]').click() : [...document.querySelectorAll('button')].find(b => b.textContent.includes('Hubungkan')).click()");
await until("location.hash === '#/peta'");
console.log('logged in, on', await js('location.hash'), '| native:', await js('!!window.Capacitor?.isNativePlatform?.()'), '| UA:', await js('navigator.userAgent'));

// 1. list of points, then Back -> map
await js("document.querySelector('[data-act=list]') ? document.querySelector('[data-act=list]').click() : document.querySelector('a[href=\"#/titik\"]').click()");
await sleep(1500);
const listOpen = await js("location.hash === '#/titik' || !document.querySelector('#sheet')?.hidden");
check(listOpen, 'point list opens');
await back();
check(inApp(), 'Back from the point list stays in the app');
check(await js("location.hash === '#/peta' && (document.querySelector('#sheet')?.hidden ?? true)"), `Back from the point list shows the map (hash ${await js('location.hash')})`);

// 2. + sheet, Back closes it
await js("document.querySelector('[data-act=plus]').click()"); await sleep(800);
await back();
check(inApp() && (await js("document.querySelector('#sheet').hidden")), 'Back closes the + sheet');

// 3. form opened from the pin, Back -> map
await js("document.querySelector('[data-act=pin]').click()"); await until("location.hash.startsWith('#/catat')");
await back();
check(inApp() && (await js("location.hash === '#/peta'")), `Back from the form returns to the map (hash ${await js('location.hash')})`);

// 4. Back on the map leaves the app
await back();
check(!inApp(), 'Back on the map leaves the app');
console.log(focused());
if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log('ANDROID BACK OK');
process.exit(0);
