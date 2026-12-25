"""E2E: draw a line on the map (demo api). Run: python3 tests/e2e_garis.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8815
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
GEO = {'latitude': 1.17, 'longitude': 117.69, 'accuracy': 4}


async def pan(pg, dx, dy):
    await pg.evaluate(f"new Promise(r => {{ window.__map.once('moveend', r); window.__map.panBy([{dx}, {dy}], {{ duration: 0 }}); }})")


async def stats(pg): return await pg.evaluate("Object.fromEntries([...document.querySelectorAll('#line-stats > div')].map((d) => [d.children[0].textContent, d.children[1].textContent]))")


async def draw(pg, n, type_='line_crack'):  # from the + menu, as in the field
    await pg.goto(URL + '#/peta'); await pg.wait_for_selector('[data-act=plus]'); await pg.click('[data-act=plus]'); await pg.click(f'.tile[data-type={type_}]')
    await pg.wait_for_selector('#btn-finish'); await pg.wait_for_function("window.__map && window.__map.loaded()")
    for i in range(n):
        await pg.click('[data-act=vertex]')
        await pan(pg, 80, 30)


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 412, 'height': 915}, geolocation=GEO, permissions=['geolocation'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("location.hash === '#/peta'")

        on_server = lambda: pg.evaluate("window.__memoryApi.features().then((fs) => fs.map((f) => [f.name, f.type_code, f.pit, f.note, f.geom.coordinates.length]))")
        # finish needs two points
        await draw(pg, 1)
        assert await pg.is_disabled('[data-act=finish]')
        await pg.click('[data-act=undo]')

        await draw(pg, 3); assert (await stats(pg))['Titik'] == '3'
        await pg.click('[data-act=undo]')
        st = await stats(pg); assert st['Titik'] == '2' and st['Panjang'].endswith(' m') and st['Arah'].endswith('°'), st
        # the app is closed halfway (a call, a flat battery): the line is still there, and offered again
        await pg.reload(); await pg.wait_for_selector('#btn-finish'); await pg.wait_for_selector('#ask'); await pg.click('[data-ask=yes]')
        assert (await stats(pg))['Titik'] == '2'; await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.click('[data-act=finish]'); await pg.wait_for_selector('#note')
        assert await pg.input_value('#type') == 'line_crack'  # what was picked in the + menu
        # back to the drawing with the line as it was, by the arrow and by the phone's Back key: no question, it is the same line
        for go in ("document.querySelector('#back').click()", 'window.__onBack()'):
            await pg.evaluate(go); await pg.wait_for_selector('#btn-finish'); await pg.wait_for_function("window.__map && window.__map.loaded()"); assert (await stats(pg))['Titik'] == '2'
            await pg.wait_for_timeout(300); assert await pg.locator('#ask').count() == 0
            if 'back' in go: await pg.click('[data-act=finish]'); await pg.wait_for_selector('#note')
        # one more vertex, and on
        await pg.wait_for_function("window.__map && window.__map.loaded()"); await pan(pg, 60, 60); await pg.click('[data-act=vertex]'); await pg.click('[data-act=finish]')
        await pg.wait_for_selector('#note'); await pg.fill('#name', 'Crack utama'); await pg.fill('#note', 'retak di crest')
        await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.querySourceFeatures('features').some(f => f.geometry.type === 'LineString')", timeout=15000)
        assert await on_server() == [['Crack utama', 'line_crack', 'Utara', 'retak di crest', 3]], await on_server()
        # Back from the map leaves the app: neither the form nor the drawing screen opens again
        assert await pg.evaluate('window.__onBack()') is False

        # no signal: queued like points; a new drawing starts empty
        await pg.evaluate('window.__memoryApi.offline = true')
        await draw(pg, 3, 'batas'); assert (await stats(pg))['Titik'] == '3'
        await pg.click('[data-act=finish]'); await pg.wait_for_selector('#note'); await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.goto(URL + '#/kirim')
        await pg.wait_for_selector('#list >> text=Belum terkirim')
        await pg.evaluate('window.__memoryApi.offline = false'); await pg.click('[data-act=sync-now]')
        await pg.wait_for_function("!document.querySelector('#list').textContent.includes('Belum terkirim')")
        assert [r[1] for r in await on_server()] == ['line_crack', 'batas'], await on_server()

        # walk mode: GPS fixes add vertices
        await pg.goto(URL + '#/peta'); await pg.wait_for_selector('#map canvas')
        await pg.goto(URL + '#/garis')
        await pg.wait_for_selector('#btn-walk'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.click('[data-act=walk]')
        for i in range(1, 5):  # zig-zag, so simplification keeps the corners
            await ctx.set_geolocation({'latitude': 1.17 + i * 0.0002, 'longitude': 117.69 + (i % 2) * 0.0002, 'accuracy': 4})
            await pg.wait_for_timeout(300)
        await pg.wait_for_function("parseInt(document.querySelector('#line-stats dd').textContent) >= 4")
        assert '(GPS)' in (await stats(pg))['Titik']
        # measure: distance and area, nothing saved
        await pg.goto(URL + '#/peta'); await pg.wait_for_selector('#map canvas')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=ukur]')
        await pg.wait_for_function("location.hash.startsWith('#/garis?ukur')")
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        for dx, dy in [(0, 0), (120, 0), (0, 120)]:
            await pan(pg, dx, dy); await pg.click('[data-act=vertex]')
        st = await stats(pg); assert st['Luas'].endswith(' m²') and st['Panjang'].endswith(' m') and st['Hektare'] != '–', st
        assert await pg.locator('[data-act=finish]').count() == 0 and await pg.is_enabled('#btn-section')
        # the section tool: three points stay an open line, no area; the section follows the bend and Back returns to the same points
        await pg.goto(URL + '#/peta'); await pg.wait_for_selector('[data-act=plus]'); await pg.click('[data-act=plus]'); await pg.click('[data-act=penampang]'); await pg.wait_for_selector('#btn-section'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        while (await stats(pg))['Titik'] != '0': await pg.click('[data-act=undo]')
        for dx, dy in [(0, 0), (120, 0), (0, 120)]:
            await pan(pg, dx, dy); await pg.click('[data-act=vertex]')
        assert 'Luas' not in await stats(pg)
        d = await pg.evaluate("window.__map.getSource('draft').getData().then((d) => [d.features.filter((f) => f.geometry.type === 'LineString').map((f) => f.geometry.coordinates.length), d.features.map((f) => f.properties.lbl).filter(Boolean)])"); assert d == [[3], ['lbl:A', 'lbl:1', 'lbl:A′']], d
        await pg.click('#btn-section'); await pg.wait_for_function("document.querySelector('#sec-head')?.textContent.includes('3 titik')")
        await pg.evaluate('window.__onBack()'); await pg.wait_for_selector('#btn-section'); assert (await stats(pg))['Titik'] == '3'
        assert (await pg.inner_text('.deck')).startswith('Penampang.')
        await b.close()
    assert not errors, errors
    print('E2E GARIS PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
