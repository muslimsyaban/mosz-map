"""E2E: the owner's day on the tablet, in an old WebView (about Chrome 110). Run: python3 tests/e2e_user_tablet.py
Walks the whole flow a field user does and fails on any page error."""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8818
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
OLD = os.path.join(ROOT, 'tests', 'oldwebview.js')
FIX = os.path.join(ROOT, 'tests', 'fixtures', 'mini-geo.pdf')
GEO = {'latitude': 1.1705, 'longitude': 117.6945, 'accuracy': 5}  # inside the fixture map


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 1180, 'height': 760}, device_scale_factor=2, has_touch=True, geolocation=GEO, permissions=['geolocation'])
        await ctx.add_init_script(path=OLD)
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and errors.append('console: ' + m.text))

        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("location.hash === '#/peta' && window.__oldWebView")
        await pg.wait_for_function("window.__map && window.__map.loaded()")

        # import the map PDF
        await pg.click('[data-act=layers]')
        await pg.set_input_files('#pdf-file', FIX)
        await pg.wait_for_selector('text=siap dipakai', timeout=60000)
        await pg.click('[data-act=close]')
        await pg.evaluate("window.__map.jumpTo({ zoom: 18.5 })")  # close zoom is drawn on demand
        await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=30000)

        # point at the crosshair, line, measure, go to, navigate, track
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#type')
        await pg.select_option('#type', 'failure'); await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-garis] >> nth=0')
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        for dx in (0, 90, 90):
            await pg.evaluate(f"new Promise(r => {{ window.__map.once('moveend', r); window.__map.panBy([{dx}, 20], {{ duration: 0 }}); }})")
            await pg.click('[data-act=vertex]')
        await pg.click('[data-act=finish]'); await pg.wait_for_selector('#note'); await pg.select_option('#type', 'line_crack'); await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]'); await pg.click('[data-act=goto-go]')
        await pg.wait_for_selector('#nav-chip:not([hidden])')
        await pg.click('[data-act=nav-stop]')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=add-track]')
        await pg.click('[data-act=start]'); await pg.wait_for_selector('#t-dist')
        for i in range(1, 4):
            await ctx.set_geolocation({**GEO, 'latitude': GEO['latitude'] + i * 0.0002}); await pg.wait_for_timeout(300)
        box = await pg.locator('[data-act=finish]').bounding_box()
        await pg.mouse.move(box['x'] + 20, box['y'] + 20); await pg.mouse.down(); await pg.wait_for_selector('#tname', timeout=15000); await pg.mouse.up()
        await pg.click('[data-act=save-server]')
        await pg.wait_for_function("location.hash === '#/peta'")
        # Back must not depend on browser history: in the Huawei WebView it can be empty and history.back() does nothing
        await pg.evaluate('history.back = () => {}')
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=garis]'); await pg.wait_for_selector('#sheet >> text=TR-01')
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_selector('#sheet', state='hidden')
        assert await pg.evaluate('location.hash') == '#/peta'
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#type')
        await pg.select_option('#type', 'rembesan'); await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'", timeout=3000)  # saving returns to the map without history
        # wide screen: the menu is a row in the header, one tap to any page
        assert await pg.is_hidden('#menu'); await pg.click('#nav >> text=Data'); await pg.wait_for_selector('h1:has-text("Data lapangan")')
        await pg.click('#nav >> text=Status kirim'); await pg.wait_for_selector('h1:has-text("Status kirim")')
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_function("location.hash === '#/data'", timeout=3000)  # one step back, not straight home
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_function("location.hash === '#/peta'", timeout=3000)
        assert await pg.evaluate('window.__onBack()') is False  # on the map: leave the app
        await b.close()
    assert not errors, errors
    print('E2E USER TABLET PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
