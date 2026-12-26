"""E2E: the update page with a stand-in for the native updater (the real one runs in scripts/android-e2e.mjs).
Run: python3 tests/e2e_pembaruan.py"""
import asyncio, json, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8834
URL = f'http://localhost:{PORT}/web/?api=memory'
FAKE = """window.__calls = []; window.Capacitor = { isNativePlatform: () => true, convertFileSrc: (p) => p, Plugins: { Updater: {
  addListener: async (n, f) => { window.__progress = f; return { remove() {} }; },
  download: async (o) => { window.__calls.push(o); window.__progress({ done: 5, total: 10 }); window.__half = document.querySelector('#up-msg').textContent; if (window.__fail) throw Object.assign(new Error('x'), { code: window.__fail }); },
  install: async () => { window.__calls.push('install'); } } } };"""


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(); errors = []
        ctx = await b.new_context(viewport={'width': 360, 'height': 700}); pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL + '#/kode'); await pg.click('text=Pembaruan aplikasi')
        await pg.wait_for_selector('text=Muat ulang untuk memakai yang terbaru')
        ctx = await b.new_context(viewport={'width': 360, 'height': 700}); await ctx.add_init_script(FAKE)
        up = [True]
        async def gh(route):
            if not up[0]: return await route.abort()
            await route.fulfill(content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'tag_name': 'v99', 'published_at': '2026-12-23T01:00:00Z',
                'assets': [{'name': 'mosz-map.apk', 'size': 6280792, 'digest': 'sha256:' + 'a' * 64, 'browser_download_url': 'https://github.com/muslimsyaban/mosz-map/releases/download/v99/mosz-map.apk'}]}))
        await ctx.route('**/api.github.com/**', gh)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL + '#/pembaruan'); await pg.wait_for_selector('text=Tersedia v99, 6,3 MB')
        await pg.screenshot(path='/tmp/pembaruan.png')
        await pg.click('[data-act=up-go]'); await pg.wait_for_selector('text=Tekan Instal atau Update')
        assert await pg.evaluate('window.__half') == 'Mengunduh 50%'
        calls = await pg.evaluate('window.__calls'); assert calls[0]['sha256'] == 'a' * 64 and calls[1] == 'install', calls
        await pg.evaluate("window.__fail = 'NET'"); await pg.click('[data-act=up-go]'); await pg.wait_for_selector('text=Unduhan terputus')
        assert await pg.is_enabled('#up-go')
        await pg.evaluate("localStorage.setItem('gp_track_active', 't1')"); await pg.reload(); await pg.wait_for_selector('#up-go:not([hidden])')
        await pg.click('[data-act=up-go]'); await pg.wait_for_selector('text=Track sedang direkam'); assert await pg.evaluate('window.__calls.length') == 0
        up[0] = False; await pg.click('[data-act=up-check]'); await pg.wait_for_selector('text=Tidak bisa mengecek'); assert await pg.is_hidden('#up-go')
        assert not errors, errors
        await b.close(); print('E2E PEMBARUAN PASS')

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try: asyncio.run(run())
finally: srv.kill()
