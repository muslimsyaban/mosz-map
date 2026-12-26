"""E2E: a Rock mass point opens the rock mass app (its own code at web/rockmass) with a station tied to the point;
joints entered there reach the server with the point, without photos, and come back on another phone (demo api).
Needs web/rockmass (CI checks out muslimsyaban/rockmass there). Run: python3 tests/e2e_rockmass.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8823
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


async def run():
    assert os.path.exists(os.path.join(ROOT, 'web', 'rockmass', 'index.html')), 'clone muslimsyaban/rockmass into web/rockmass'
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 800, 'height': 1000})
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        # the admin lets this member use Rock mass points (special type)
        await pg.evaluate("""(async () => { const api = window.__memoryApi; await api.signOut(); await api.signInAdmin('admin@demo', 'demo');
          const m = (await api.codes()).find(c => c.code === 'GAM-7K3P-Q9XD').member_id; await api.setPermission(m, 'rockmass', true, true);
          await api.signOut(); await api.redeem('GAM-7K3P-Q9XD', 'tes'); })()""")
        await pg.reload(); await pg.wait_for_function("JSON.parse(localStorage.gp_types || '[]').some((t) => t.code === 'rockmass')"); await pg.goto(URL + '#/catat')
        await pg.wait_for_selector('#type option[value=rockmass]', state='attached')
        await pg.select_option('#type', 'rockmass')
        await pg.fill('#e', '577000'); await pg.fill('#n', '129300')
        await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.goto(URL + '#/peta')
        await pg.wait_for_function("window.__map && window.__map.loaded()")

        # tap the point on the map, as a finger would
        await pg.evaluate("new Promise(r => { const p = window.__fromUtm(577000, 129300); window.__map.once('moveend', r); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); })")
        await pg.wait_for_timeout(600)
        xy = await pg.evaluate("(() => { const p = window.__fromUtm(577000, 129300), s = window.__map.project([p.lon, p.lat]), r = document.querySelector('#map').getBoundingClientRect(); return [r.left + s.x, r.top + s.y]; })()")
        await pg.mouse.click(xy[0], xy[1])
        await pg.wait_for_selector('#sheet [data-act=rm-open]')
        name = await pg.inner_text('#sheet .sheet-head b')
        await pg.click('#sheet [data-act=rm-open]')

        # the rock mass app opens on the station named like the point
        frame = pg.frame_locator('#rm-frame')
        await frame.locator('text=Tambah kekar manual').wait_for(timeout=20000)
        assert name in await pg.inner_text('#title'), (name, await pg.inner_text('#title'))
        assert (await pg.eval_on_selector('#rm-frame', 'f => f.getBoundingClientRect().height')) > 700, 'rock mass fills the screen'
        await pg.screenshot(path='/tmp/rm.png')
        await frame.locator('text=Tambah kekar manual').click()
        f = pg.frame(url=lambda u: 'rockmass/index.html' in u)
        await f.wait_for_function("location.hash.includes('/j/')")
        # two fingers in there would enlarge the whole page on an iPhone, and the map gives no way back
        assert await f.evaluate("(() => { const e = new Event('gesturestart', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return [e.defaultPrevented, getComputedStyle(document.documentElement).touchAction]; })()") == [True, 'pan-x pan-y']
        # enter dip direction / dip like a user
        await f.fill('input[data-orient=j][data-part=a]', '120')
        await f.fill('input[data-orient=j][data-part=b]', '60')
        await f.press('input[data-orient=j][data-part=b]', 'Tab')
        await pg.wait_for_timeout(500)

        # Back goes to the station first, then out to the map; the station travels with the point
        await pg.evaluate("window.__onBack()")
        await f.wait_for_function("/^#\\/st\\/[^/]+$/.test(location.hash)")
        await pg.evaluate("window.__onBack()")
        await pg.wait_for_function("location.hash === '#/peta'", timeout=10000)
        await pg.wait_for_timeout(800)
        sent = await pg.evaluate("window.__memoryApi.features().then(fs => fs.find(f => f.type_code === 'rockmass'))")
        rm = sent['attrs'].get('rockmass')
        assert rm and rm['joints'][0]['dipDir'] == 120 and rm['joints'][0]['dip'] == 60, rm
        assert 'photos' not in rm and rm['id'] == sent['name'], rm

        # another phone (fresh storage): the station comes back from the server
        await pg.reload(); await pg.wait_for_function("window.__memoryApi")
        await pg.evaluate("new Promise((ok, no) => { const r = indexedDB.deleteDatabase('rockmass'); r.onsuccess = ok; r.onerror = no; r.onblocked = () => no('blocked'); })")
        await pg.goto(URL + f"#/rm?id={sent['id']}")
        await pg.frame_locator('#rm-frame').locator('text=Tambah kekar manual').wait_for(timeout=20000)
        rows = await pg.frame_locator('#rm-frame').locator('.joints tr.go').count()
        assert rows == 1, rows
        await pg.click('#back')
        await pg.wait_for_function("location.hash === '#/peta'")
        await b.close()
    assert not errors, errors
    print('E2E ROCKMASS PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
