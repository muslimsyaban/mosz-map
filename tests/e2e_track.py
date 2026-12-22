"""E2E: record a track in the browser (demo api). Run: python3 tests/e2e_track.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8816
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
LAT0, LON0, DLAT = 1.17, 117.69, 10 / 110574.0  # 10 m north per step


async def dist(pg):
    return int(''.join(ch for ch in (await pg.inner_text('#t-dist')) if ch.isdigit()) or 0)


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 412, 'height': 915}, geolocation={'latitude': LAT0, 'longitude': LON0, 'accuracy': 4}, permissions=['geolocation'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('text=Hubungkan')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_selector('#map canvas')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=add-track]')
        await pg.wait_for_function("location.hash === '#/track'")
        await pg.click('[data-act=start]')
        await pg.wait_for_selector('#t-dist')
        await pg.wait_for_timeout(500)
        for i in range(1, 12):
            await ctx.set_geolocation({'latitude': LAT0 + i * DLAT, 'longitude': LON0, 'accuracy': 4})
            await pg.wait_for_timeout(250)
        await pg.wait_for_function("parseInt(document.querySelector('#t-dist').textContent) >= 105", timeout=10000)
        d = await dist(pg)
        assert 105 <= d <= 115, d

        # reload mid-track: still running, same distance
        await pg.reload()
        await pg.wait_for_selector('#t-dist')
        await pg.wait_for_function("parseInt(document.querySelector('#t-dist').textContent) >= 105", timeout=10000)
        assert 105 <= await dist(pg) <= 115

        # a quick tap does not stop
        await pg.click('[data-act=finish]')
        await pg.wait_for_timeout(300)
        assert await pg.is_visible('#t-dist') and not await pg.is_visible('[data-act=save-server]')

        # hold 1.6 s stops, then save to server as Track jalan
        box = await pg.locator('[data-act=finish]').bounding_box()
        await pg.mouse.move(box['x'] + 20, box['y'] + 20); await pg.mouse.down(); await pg.wait_for_timeout(1700); await pg.mouse.up()
        await pg.wait_for_selector('[data-act=save-server]')
        await pg.click('[data-act=save-server]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.goto(URL + '#/titik')
        await pg.wait_for_selector('text=TR-01')
        assert 'Track jalan' in await pg.inner_text('#list')

        # a second track, named by hand and kept on the phone only: it shows on the map and in Titik saya
        await pg.goto(URL + '#/peta'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.click('[data-act=plus]'); await pg.click('[data-act=add-track]')
        await pg.click('[data-act=start]'); await pg.wait_for_selector('#t-dist')
        for i in range(1, 4):
            await ctx.set_geolocation({'latitude': LAT0 + 0.002 + i * DLAT, 'longitude': LON0, 'accuracy': 4}); await pg.wait_for_timeout(1300)
        box = await pg.locator('[data-act=finish]').bounding_box()
        await pg.mouse.move(box['x'] + 20, box['y'] + 20); await pg.mouse.down(); await pg.wait_for_timeout(1700); await pg.mouse.up()
        await pg.wait_for_selector('#tname')
        await pg.fill('#tname', 'Jalan ke disposal')
        await pg.click('[data-act=save-local]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=garis]')
        await pg.wait_for_selector('#sheet >> text=Jalan ke disposal')
        assert 'P-01' not in await pg.inner_text('#list'), 'points stay in the Titik tab'
        row = pg.locator('#list li', has_text='Jalan ke disposal')
        assert 'Di HP' in await row.inner_text()
        await row.click()  # flies there and keeps it on the map
        await pg.wait_for_timeout(800)
        names = await pg.evaluate("window.__map.querySourceFeatures('features').map(f => f.properties.name)")
        assert 'Jalan ke disposal' in names, names

        # rename and restyle the phone-only track: blue, thick, dashed
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=garis]')
        await pg.locator('#list li', has_text='Jalan ke disposal').locator('[data-act=feat-edit]').click()
        await pg.fill('#fe-name', 'Jalan hauling baru'); await pg.click('#sheet .sw:has(input[value="#2563eb"])')
        await pg.select_option('#fe-w', '6'); await pg.select_option('#fe-dash', 'dash'); await pg.click('[data-act=feat-save]')
        await pg.wait_for_selector('#list >> text=Jalan hauling baru')
        await pg.wait_for_function('''window.__map.querySourceFeatures('features').some(f => f.properties.name === 'Jalan hauling baru' && f.properties.color === '#2563eb' && f.properties.w === 6 && f.properties.dash === 'dash')''')
        # hide it, then show it again
        row = pg.locator('#list li', has_text='Jalan hauling baru')
        await row.locator('[data-act=feat-vis]').click()
        await pg.wait_for_function("!window.__map.querySourceFeatures('features').some(f => f.properties.name === 'Jalan hauling baru')")
        assert await pg.is_visible('#list >> text=Jalan hauling baru'), 'a hidden one stays in the list'
        await row.locator('[data-act=feat-vis]').click()
        await pg.wait_for_function("window.__map.querySourceFeatures('features').some(f => f.properties.name === 'Jalan hauling baru')")
        await pg.click('[data-act=close]')
        await pg.click('[data-act=layers]'); await pg.wait_for_selector('#sheet [data-act=pdf-pick]', timeout=8000)  # Lapisan opens on Peta, where imports are
        await pg.click('[data-act=close]')

        # location refused: clear message, nothing recorded
        ctx2 = await b.new_context(viewport={'width': 412, 'height': 915})
        pg2 = await ctx2.new_page(); pg2.on('pageerror', lambda e: errors.append(str(e)))
        await pg2.goto(URL); await pg2.fill('#code', 'GAM-7K3P-Q9XD'); await pg2.click('text=Hubungkan')
        await pg2.wait_for_function("location.hash === '#/peta'")
        await pg2.goto(URL + '#/track')
        await pg2.click('[data-act=start]')
        await pg2.wait_for_selector('text=Izin lokasi ditolak', timeout=15000)
        await b.close()
    assert not errors, errors
    print('E2E TRACK PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
