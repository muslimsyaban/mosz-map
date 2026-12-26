"""E2E: the web that is online now, kept by a phone and opened again without a signal. Only its public files: nobody signs in, nothing is written.
Run: python3 tests/e2e_online.py [address]   (BROWSER=webkit: the engine of Safari)"""
import asyncio, os, sys
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'https://muslimsyaban.github.io/mosz-map/'
OPEN = "(async () => ({ version: (await import('./js/version.js')).VERSION, worker: !!navigator.serviceWorker.controller, form: !!document.querySelector('#code'), kept: (await (await import('./js/offline.js')).appState()).kept }))()"


async def run():
    async with async_playwright() as p:
        b = await (p.webkit if os.environ.get('BROWSER') == 'webkit' else p.chromium).launch(); errors = []
        c = await b.new_context(viewport={'width': 390, 'height': 780}, is_mobile=True, has_touch=True); g = await c.new_page(); g.on('pageerror', lambda e: errors.append(str(e)))
        await g.goto(URL); await g.wait_for_selector('#code'); a = await g.evaluate(OPEN); print('online:', a); assert not a['worker'] and not a['kept'], a
        n = await g.evaluate("(async () => { let n = 0; const r = await (await import('./js/offline.js')).keepApp((done, total) => { n = total || n; }); return [r.ok, n, Object.keys(await (await fetch('files.json')).json()).length]; })()"); print('kept, bytes, files:', n); assert n[0] and n[1] > 2e6 and n[2] > 100, n
        await c.set_offline(True); await g.goto('about:blank'); await g.goto(URL); await g.wait_for_selector('#code'); z = await g.evaluate(OPEN); print('without a signal:', z)
        assert z == {**a, 'worker': True, 'kept': True} and not errors, (z, errors)
        await b.close(); print('PASS e2e_online')


asyncio.run(run())
