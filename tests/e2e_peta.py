"""E2E: map home screen (demo api). Run: python3 tests/e2e_peta.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8814
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
GEO = {'latitude': 1.17, 'longitude': 117.69, 'accuracy': 4}


async def login(pg, code):
    await pg.goto(URL)
    await pg.wait_for_selector('#code')
    await pg.fill('#code', code); await pg.click('[data-act=redeem]')


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 412, 'height': 915}, geolocation=GEO, permissions=['geolocation', 'clipboard-read', 'clipboard-write'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await login(pg, 'GAM-7K3P-Q9XD')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_selector('#map canvas')
        await pg.wait_for_selector('#gps-chip', state='hidden')  # a position: the blue dot says it, no second coordinate on screen
        assert await pg.is_hidden('.bar') and await pg.evaluate("document.querySelector('#map').getBoundingClientRect().top") <= 40, 'on a phone the map takes the header place (36 px is the demo notice)'
        assert await pg.locator('#status').count() == 0 and await pg.is_hidden('#cc-more')
        await pg.click('.corner'); await pg.wait_for_selector('#nav >> text=Status kirim'); assert await pg.evaluate('window.__onBack()') is True  # the menu opens from the corner
        await pg.wait_for_function("!document.body.classList.contains('nav-open')")

        # + -> Pengamatan opens the form with E/N from the map
        await pg.click('[data-act=plus]')
        await pg.wait_for_selector('.tile[data-act=add-titik]')
        assert await pg.is_visible('text=Rekam track') and await pg.is_visible('h3 >> text=Garis') and await pg.is_visible('text=Ke koordinat')
        await pg.click('.tile[data-type=pengamatan]')
        await pg.wait_for_function("location.hash.startsWith('#/catat')")
        await pg.wait_for_function("document.querySelector('#e')?.value.startsWith('57')")
        assert await pg.input_value('#type') == 'pengamatan'
        await pg.click('[data-act=save]')
        # saved from the map: back on the map, point drawn; Back must not reopen the saved form or the login page
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.go_back()
        await pg.wait_for_timeout(300)
        h = await pg.evaluate('location.hash')
        assert not h.startswith('#/catat') and h != '#/kode', h
        await pg.goto(URL + '#/peta')
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.querySourceFeatures('features').length >= 1", timeout=15000)

        # Avenza style: pan the map, + puts a point at the centre crosshair
        await pg.evaluate("new Promise(r => { window.__map.once('moveend', r); window.__map.panBy([150, -90], { duration: 0 }); })")
        # a server that never answers must not hold the panel back
        await pg.evaluate("window.__surf = window.__memoryApi.surfaces; window.__memoryApi.surfaces = () => new Promise(() => {}); window.__bk = window.__memoryApi.basemapKey; window.__memoryApi.basemapKey = () => new Promise(() => {}); document.querySelector('[data-act=layers]').click(); 0")
        assert await pg.evaluate("!document.querySelector('#sheet').hidden && document.querySelector('#sheet .loading') !== null"), 'the panel answers the tap at once'
        await pg.wait_for_selector('#sheet [data-act=pdf-pick]', timeout=1500); await pg.click('#sheet [data-act=close]')
        await pg.evaluate("window.__memoryApi.surfaces = window.__surf; window.__memoryApi.basemapKey = window.__bk; 0")
        assert not await pg.evaluate("document.querySelector('#btn-follow').classList.contains('on')"), 'the map never follows the GPS by itself'
        await pg.evaluate("new Promise(r => { window.__map.once('moveend', r); window.__map.panBy([10, 0], { duration: 0 }); })")
        import re; centre = re.fullmatch(r'E (\d{6}) N (\d+) 50N', ' '.join((await pg.text_content('#cc-en')).split())).groups()
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0')
        await pg.wait_for_function("location.hash.startsWith('#/catat')")
        await pg.wait_for_function("document.querySelector('#e')?.value")
        e_val, n_val = await pg.input_value('#e'), await pg.input_value('#n')
        f = lambda v: float(v.replace(',', '.')); assert abs(f(e_val) - f(centre[0])) <= 1 and abs(f(n_val) - f(centre[1])) <= 1, (centre, e_val, n_val)

        # point names are drawn on the map
        await pg.click('#back'); await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.hasImage('lbl:P-01')", timeout=15000)

        # the point list is a panel over the map: no page change, searchable, flies to the point
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=titik]')
        await pg.wait_for_selector('#sheet >> text=P-01')
        assert await pg.evaluate('location.hash') == '#/peta'
        assert 'Belum terkirim' not in await pg.inner_text('#sheet')
        await pg.fill('#list-q', 'zzz'); assert await pg.is_hidden('#sheet li[data-id]')
        await pg.fill('#list-q', 'p-01'); assert await pg.is_visible('#sheet li[data-id]')
        await pg.evaluate("window.__map.jumpTo({ center: [117.8, 1.3], zoom: 12 })")
        await pg.click('#sheet li[data-id]')
        await pg.wait_for_function("window.__map.getZoom() >= 16.9 && Math.abs(window.__map.getCenter().lng - 117.69) < 0.01", timeout=5000)
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=titik]'); await pg.wait_for_selector('#sheet >> text=P-01')
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_selector('#sheet', state='hidden')
        assert await pg.evaluate('location.hash') == '#/peta'
        # a point sent to the server: green triangle, kept after a reload (it went through the server)
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=titik]'); await pg.wait_for_selector('#list >> text=P-01')
        await pg.locator('#list li', has_text='P-01').locator('[data-act=feat-edit]').click()
        await pg.click('summary:has-text("Warna dan simbol")'); await pg.click('.sw:has(input[value="#16a34a"])'); await pg.select_option('#fe-sym', 'triangle')
        await pg.click('[data-act=save]'); await pg.wait_for_function("location.hash === '#/peta'"); await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.wait_for_function('''window.__map.querySourceFeatures('features').some(f => f.properties.name === 'P-01' && f.properties.sym === 'triangle' && f.properties.color === '#16a34a')''')
        await pg.wait_for_function("window.__map.hasImage('sym:triangle:#16a34a:0:pengamatan')", timeout=10000)
        await pg.screenshot(path='/tmp/style-map.png')
        await pg.reload(); await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.wait_for_function('''window.__map.querySourceFeatures('features').some(f => f.properties.name === 'P-01' && f.properties.sym === 'triangle')''', timeout=15000)
        await pg.click('[data-act=close]') if await pg.is_visible('#sheet') else None
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#type')

        # the top-left link always leads back to the map
        await pg.click('#back')
        await pg.wait_for_function("location.hash === '#/peta'"); await pg.wait_for_selector('[data-act=plus]')
        await pg.goto(URL + '#/kirim'); await pg.wait_for_selector('#list >> text=P-01')
        await pg.click('#back')
        await pg.wait_for_function("location.hash === '#/peta'"); await pg.wait_for_selector('[data-act=plus]')
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.querySourceFeatures('features').length >= 1", timeout=15000)
        xy = await pg.evaluate("(() => { const f = window.__map.querySourceFeatures('features')[0]; const p = window.__map.project(f.geometry.coordinates); const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + p.x, r.top + p.y]; })()")
        await pg.mouse.click(xy[0], xy[1])
        await pg.wait_for_selector('#sheet >> text=P-01')
        assert await pg.is_visible('#sheet >> text=Pengamatan')
        await pg.click('#sheet [data-act=copy]'); await pg.wait_for_selector('#toast.show >> text=Disalin: E 57')  # a point's own coordinate too

        # the grid: off takes its frame along; white, or see-through over a satellite; kept on this device, also from before there was a choice
        await pg.click('[data-act=close]'); look = lambda: pg.evaluate("[window.__map.getLayoutProperty('grid', 'visibility'), window.__map.getPaintProperty('grid', 'line-color'), window.__map.getPaintProperty('grid', 'line-opacity'), !!document.querySelector('#collar').offsetHeight]")
        await pg.click('[data-act=layers]'); assert await pg.input_value('#grid-sel') == 'grey'
        await pg.select_option('#grid-sel', 'off'); assert (await look())[::3] == ['none', False], await look()
        await pg.select_option('#grid-sel', 'white'); assert await look() == ['visible', '#ffffff', 1, True], await look()
        await pg.select_option('#grid-sel', 'clear'); assert (await look())[2] == 0.5 and await pg.evaluate("getComputedStyle(document.querySelector('#collar .ct')).backgroundColor") == 'rgba(0, 0, 0, 0)'
        await pg.reload(); await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getPaintProperty('grid', 'line-opacity') === 0.5")
        await pg.evaluate("localStorage.gp_layers = JSON.stringify({ ...JSON.parse(localStorage.gp_layers), grid: false })"); await pg.reload(); await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getLayoutProperty('grid', 'visibility') === 'none'")
        await pg.click('[data-act=layers]'); assert await pg.input_value('#grid-sel') == 'off'; await pg.select_option('#grid-sel', 'grey')

        # Android Back asks the app first (window.__onBack): close a sheet, then step back, leave only from the map
        await pg.click('[data-act=close]')  # the point's info sheet from above
        await pg.click('[data-act=plus]'); await pg.wait_for_selector('#sheet .tile')
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_selector('#sheet', state='hidden')  # slides down first
        assert await pg.evaluate('location.hash') == '#/peta'
        await pg.goto(URL + '#/kirim'); await pg.wait_for_selector('h1:has-text("Status kirim")')
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_function("location.hash === '#/peta'")
        assert await pg.evaluate('window.__onBack()') is False
        # Android sends a 'backbutton' event and never waits for an answer; the page leaves the app itself from the map
        await pg.evaluate("window.Capacitor = { Plugins: { Gps: { leave: () => { window.__left = (window.__left || 0) + 1; return Promise.resolve(); } } } }")
        await pg.goto(URL + '#/kirim'); await pg.wait_for_selector('h1:has-text("Status kirim")')
        await pg.evaluate("document.dispatchEvent(new Event('backbutton'))")
        await pg.wait_for_function("location.hash === '#/peta'")
        assert not await pg.evaluate('window.__left')
        await pg.evaluate("document.dispatchEvent(new Event('backbutton'))")
        await pg.wait_for_function("window.__left === 1")
        await pg.goto(URL + '#/kirim'); await pg.reload(); await pg.wait_for_selector('h1:has-text("Status kirim")')  # opened straight on a page, no history
        assert await pg.evaluate('window.__onBack()') is True
        await pg.wait_for_function("location.hash === '#/peta'")

        # Avenza-style tools: go to a coordinate (and navigate to it), navigate to a point
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]')
        await pg.fill('#goto-e', '577200'); await pg.fill('#goto-n', '129500'); await pg.click('[data-act=goto-go]')
        shown = lambda t: pg.wait_for_function("(t) => document.querySelector('#cc-en')?.textContent.replace(/\\s+/g, ' ') === t", arg=t)
        await shown('E 577200 N 129500 50N')
        await pg.wait_for_function("!document.querySelector('#nav-chip').hidden && document.querySelector('#nav-chip').textContent.includes(' m')")
        await pg.click('[data-act=nav-stop]')
        assert await pg.is_hidden('#nav-chip')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]')
        await pg.fill('#goto-e', 'abc'); await pg.click('[data-act=goto-go]')
        await pg.wait_for_selector('text=Isi Easting dan Northing yang benar')
        await pg.click('[data-act=close]')
        # a coordinate typed the way the total station prints it
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]'); await pg.fill('#goto-e', '577.210'); await pg.fill('#goto-n', '129.510'); await pg.click('[data-act=goto-go]'); await shown('E 577210 N 129510 50N')
        # recording something on the way does not stop the navigation
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#note'); await pg.click('#back'); await pg.wait_for_selector('#nav-chip:not([hidden])'); assert 'E 577210' in await pg.inner_text('#nav-chip')
        await pg.wait_for_function("window.__map && window.__map.loaded()"); await pg.click('[data-act=nav-stop]')
        # the coordinate goes to the clipboard, and back into Ke koordinat in one paste
        await pg.click('[data-act=coord-copy]'); await pg.wait_for_selector('#toast.show >> text=Disalin: E 577210 N 129510 50N')
        assert await pg.evaluate('navigator.clipboard.readText()') == 'E 577210 N 129510 50N'
        await pg.evaluate("new Promise(r => { window.__map.once('moveend', r); window.__map.panBy([200, 0], { duration: 0 }); })")
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]'); await pg.fill('#goto-n', '1'); await pg.fill('#goto-z', '51S'); await pg.click('#goto-e'); await pg.keyboard.press('Control+a'); await pg.keyboard.press('Control+v')
        assert [await pg.input_value(x) for x in ('#goto-e', '#goto-n', '#goto-z')] == ['577210', '129510', '50N'], await pg.input_value('#goto-e')
        await pg.click('[data-act=goto-go]'); await shown('E 577210 N 129510 50N'); await pg.click('[data-act=nav-stop]')
        # the block under the map opens with a tap or a swipe up, and shuts with a swipe down; what is under the crosshair stays
        before = await pg.text_content('#cc-en'); h = await pg.evaluate("document.querySelector('#map').clientHeight")
        await pg.click('#center-chip'); assert await pg.is_visible('.kf') and await pg.get_attribute('#center-chip', 'aria-expanded') == 'true'
        async def swipe(dy):
            box = await pg.locator('#center-chip').bounding_box(); x, y = box['x'] + 60, box['y'] + 30
            await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x, y + dy / 2); await pg.mouse.move(x, y + dy); await pg.mouse.up()
        await swipe(40); await pg.wait_for_selector('#cc-more', state='hidden'); assert await pg.evaluate("document.querySelector('#map').clientHeight") == h
        await swipe(-60); await pg.wait_for_selector('.kf'); assert await pg.text_content('#cc-en') == before
        # coordinate format, like Avenza; go-to then takes lat/lon
        await pg.click('[data-act=coord-fmt]'); await pg.click('#sheet [data-act=coord-set][data-f=dms]')
        await pg.wait_for_function('''/^1°10'\\d\\d\\.\\d" N, 117°\\d\\d'\\d\\d\\.\\d" E$/.test(document.querySelector('#cc-en').textContent)''')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]')
        await pg.fill('#goto-ll', '1.171, 117.69'); await pg.click('[data-act=goto-go]')
        await pg.wait_for_function('''document.querySelector('#cc-en').textContent === `1°10'15.6" N, 117°41'24.0" E`''')
        await pg.click('[data-act=nav-stop]')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]')
        await pg.fill('#goto-ll', '577200 129500'); await pg.click('[data-act=goto-go]')
        await pg.wait_for_selector('text=Lintang dan bujur tidak terbaca'); await pg.click('[data-act=close]')
        await pg.click('[data-act=coord-fmt]'); await pg.click('#sheet [data-act=coord-set][data-f=dd]'); await pg.wait_for_function("document.querySelector('#cc-en').textContent === '1.171000, 117.690000'")
        await pg.click('[data-act=coord-copy]'); await pg.wait_for_selector('#toast.show >> text=1.171000, 117.690000'); assert await pg.evaluate('navigator.clipboard.readText()') == '1.171000, 117.690000'  # as Google Maps takes it
        await pg.click('[data-act=coord-fmt]'); await pg.click('#sheet [data-act=coord-set][data-f=utm]')
        await pg.wait_for_function("document.querySelector('#cc-en').textContent.replace(/\\s+/g, ' ').startsWith('E 576766')")
        # another zone by its own numbers: Banjarbaru, 50S; Lahat, 48S by lat/lon, a point there is kept in local numbers
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]')
        await pg.fill('#goto-z', '50S'); await pg.fill('#goto-e', '258908'); await pg.fill('#goto-n', '9619498'); await pg.click('[data-act=goto-go]')
        await shown('E 258908 N 9619498 50S')
        await pg.click('[data-act=nav-stop]')
        await pg.click('[data-act=plus]'); await pg.click('[data-act=goto]')
        await pg.fill('#goto-z', '48S'); await pg.fill('#goto-e', '333422'); await pg.fill('#goto-n', '9579820'); await pg.click('[data-act=goto-go]')
        await shown('E 333422 N 9579820 48S')
        await pg.click('[data-act=nav-stop]'); await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#type')
        assert (await pg.input_value('#e'))[:6] in ('333421', '333422') and await pg.inner_text('.zone >> nth=0') == '48S', await pg.input_value('#e')
        await pg.fill('#e', '333500'); await pg.select_option('#type', 'pengamatan'); await pg.click('[data-act=save]')
        await pg.wait_for_function("location.hash === '#/peta'")
        got = await pg.evaluate("import('./js/utm.js').then(async (u) => { const f = (await window.__memoryApi.features()).sort((a, b) => a.updated_at < b.updated_at ? 1 : -1)[0], p = u.fromUtm50(...f.geom.coordinates), z = u.toUtm(p.lat, p.lon, { zone: 48, south: true }); return z.e; })")
        assert abs(got - 333500) < 0.1, got
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        if await pg.evaluate("document.querySelector('#btn-follow').classList.contains('on')"): await pg.click('#btn-follow')  # GPS follow would pull the map away
        await pg.evaluate("window.__map.getSource('features').getData().then((d) => window.__map.jumpTo({ zoom: 14, center: d.features.find((f) => f.geometry.type === 'Point').geometry.coordinates }))")
        await pg.wait_for_function("window.__map.querySourceFeatures('features').length >= 1")
        xy = await pg.evaluate("(() => { const f = window.__map.querySourceFeatures('features')[0]; window.__map.jumpTo({ center: f.geometry.coordinates }); const p = window.__map.project(f.geometry.coordinates); const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + p.x + 3, r.top + p.y + 3]; })()")
        await pg.wait_for_timeout(300)
        await pg.mouse.click(xy[0], xy[1])
        await pg.click('#sheet [data-act=nav]')
        await pg.wait_for_function("document.querySelector('#nav-chip').textContent.includes('P-01')")

        # tamu: view only
        ctx2 = await b.new_context(viewport={'width': 412, 'height': 915}, geolocation=GEO, permissions=['geolocation'])
        pg2 = await ctx2.new_page(); pg2.on('pageerror', lambda e: errors.append(str(e)))
        await login(pg2, 'GAM-TAMU-2345')
        await pg2.wait_for_function("location.hash === '#/data'")
        await pg2.click('#menu'); await pg2.click('#nav a[href="#/peta"]')
        await pg2.wait_for_selector('#map canvas')
        assert await pg2.locator('[data-act=plus]').count() == 0

        # GPS refused
        ctx3 = await b.new_context(viewport={'width': 412, 'height': 915})
        pg3 = await ctx3.new_page(); pg3.on('pageerror', lambda e: errors.append(str(e)))
        await login(pg3, 'GAM-7K3P-Q9XD')
        await pg3.wait_for_selector('#gps-chip >> text=Izin lokasi ditolak', timeout=15000)
        await ctx3.grant_permissions(['geolocation']); await ctx3.set_geolocation(GEO); await pg3.click('#gps-chip'); await pg3.wait_for_selector('#gps-chip', state='hidden', timeout=15000)  # allowed after all: one tap is enough
        await b.close()
    assert not errors, errors
    print('E2E PETA PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
