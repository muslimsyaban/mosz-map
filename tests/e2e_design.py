"""E2E: import a design DXF on the device, map its colours, read crest/toe/design Z at the crosshair (demo api).
Run: python3 tests/e2e_design.py   (E2E_DXF=/path/real.dxf also checks the owner's file, locally only)"""
import asyncio, io, os, subprocess, sys, time
from PIL import Image
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8819
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
MINI = os.path.join(ROOT, 'tests', 'fixtures', 'mini-design.dxf')


async def pixel(pg, e, n):
    xy = await pg.evaluate(f"(() => {{ const p = window.__fromUtm({e}, {n}); const s = window.__map.project([p.lon, p.lat]); const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + s.x, r.top + s.y]; }})()")
    shot = Image.open(io.BytesIO(await pg.screenshot())).convert('RGB')
    assert 0 <= xy[0] < shot.width and 0 <= xy[1] < shot.height, ('point off screen', e, n, xy)
    return shot.getpixel((round(xy[0]), round(xy[1])))


async def open_layers(pg):  # tap Lapisan and wait until the panel is on screen, as a user would
    await pg.click('[data-act=layers]')
    await pg.wait_for_selector('#sheet [data-act=dxf-pick]', state='visible')


async def centre_at(pg, e, n, zoom=17):
    await pg.evaluate(f"new Promise(r => {{ const p = window.__fromUtm({e}, {n}); window.__map.once('moveend', r); window.__map.jumpTo({{ center: [p.lon, p.lat], zoom: {zoom} }}); }})")


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 800, 'height': 1000})
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('text=Hubungkan')
        await pg.wait_for_function("window.__map && window.__map.loaded()")

        # a file that is not a DXF is refused in plain words
        await open_layers(pg)
        await pg.set_input_files('#dxf-file', os.path.join(ROOT, 'tests', 'fixtures', 'mini-plain.pdf'))
        await pg.wait_for_selector('#layer-msg >> text=bukan file DXF')

        # the colour sheet: green crest, red toe, the rest "garis lain"; the admin sets magenta to boundary
        await pg.set_input_files('#dxf-file', MINI)
        await pg.wait_for_selector('#sheet >> text=arti tiap warna')
        roles = await pg.evaluate("Object.fromEntries([...document.querySelectorAll('[data-colour]')].map(s => [s.dataset.colour, s.value]))")
        assert roles == {'1': 'toe', '3': 'crest', '4': 'lain', '6': 'lain', '30': 'lain'}, roles
        await pg.select_option('[data-colour="6"]', 'batas')
        await pg.select_option('[data-colour="30"]', 'abaikan')
        await pg.fill('#dxf-name', 'Desain Des')
        await pg.click('[data-act=dxf-save]')
        await pg.wait_for_selector('#layer-msg >> text=Desain Des siap dipakai (7 garis)')
        assert await pg.evaluate("window.__map.getStyle().layers.filter(l => l.id.startsWith('dsg-')).length") == 2
        await pg.click('[data-act=close]')

        # crosshair between crest 120 and toe 110
        await centre_at(pg, 577000, 129110)
        await pg.wait_for_function("document.querySelector('#cc-dsg').textContent.includes('Crest 10 m S')")
        line = await pg.inner_text('#cc-dsg')
        assert line == 'Crest 10 m S · Toe 10 m U', line
        assert await pg.inner_text('#cc-z') == 'Z desain 115,0'
        assert await pg.is_visible('#cc-dsg')
        # the lines are drawn: crest green under the crosshair's south
        feats = await pg.evaluate("window.__map.queryRenderedFeatures({ layers: window.__map.getStyle().layers.filter(l => l.id.startsWith('dsg-') && l.type === 'line').map(l => l.id) }).map(f => f.properties.role)")
        assert {'crest', 'toe', 'batas'} <= set(feats), set(feats)
        # far away: no design line in the bar
        await centre_at(pg, 572000, 129110)
        await pg.wait_for_function("document.querySelector('#cc-dsg').hidden")

        # hidden design: no layer drawn, no readout; kept after reopening the map
        await centre_at(pg, 577000, 129110)
        await open_layers(pg)
        await pg.uncheck('#sheet input[data-design]')
        await pg.wait_for_function("document.querySelector('#cc-dsg').hidden")
        await pg.goto(URL + '#/titik'); await pg.goto(URL + '#/peta')
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getStyle().layers.some(l => l.id.startsWith('dsg-'))")
        lid = await pg.evaluate("window.__map.getStyle().layers.find(l => l.id.startsWith('dsg-')).id")
        assert await pg.evaluate(f"window.__map.getLayoutProperty('{lid}', 'visibility')") == 'none'
        await open_layers(pg); await pg.check('#sheet input[data-design]')
        await pg.click('[data-act=close]')
        await centre_at(pg, 577000, 129110)
        await pg.wait_for_function("document.querySelector('#cc-z').textContent === 'Z desain 115,0'")

        # EOM: a file that is not XYZ is refused; the mini EOM gives Z 117 here, 2 m above the design
        await open_layers(pg)
        await pg.set_input_files('#eom-file', MINI)
        await pg.wait_for_selector('#layer-msg >> text=Tidak ada titik E N Z', timeout=20000)
        await pg.set_input_files('#eom-file', os.path.join(ROOT, 'tests', 'fixtures', 'mini-eom.xyz'))
        await pg.wait_for_selector('#layer-msg >> text=mini-eom siap dipakai', timeout=60000)
        await pg.click('[data-act=close]')
        await pg.wait_for_function("document.querySelector('#cc-z').textContent === 'Z desain 115,0 · EOM 117,0 · EOM−desain +2,0'")
        await centre_at(pg, 576800, 129330)  # pit floor, 140 m from any design line: EOM only
        await pg.wait_for_function("document.querySelector('#cc-z').textContent === 'EOM 115,0'")
        # cross-section A-A' from the measure tool: north-south through the benches at E 577000
        await pg.goto(URL + '#/peta'); await pg.wait_for_selector('[data-act=plus]'); await pg.click('[data-act=plus]'); await pg.click('#sheet [data-act=penampang]'); await pg.wait_for_selector('#btn-section'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        for nn in (129050, 129200):
            await centre_at(pg, 577000, nn); await pg.click('[data-act=vertex]')
        await pg.wait_for_selector('#btn-section:not([disabled])')
        await pg.click('#btn-section')
        await pg.wait_for_selector('.sec-svg', timeout=30000)
        # 1:1: one metre along the line is as many pixels as one metre up the Z axis
        ppm = await pg.evaluate('''() => { const t = [...document.querySelectorAll('.sec-svg text')].filter((e) => /^\\d+$/.test(e.textContent) && e.getAttribute('text-anchor') === 'end');
          const [a, b] = t.slice(-2); return { z: (+a.getAttribute('y') - +b.getAttribute('y')) / (+b.textContent - +a.textContent), label: document.querySelector('.sec-svg').textContent.includes('Skala 1:1') }; }''')
        x0 = await pg.evaluate("(() => { const t = [...document.querySelectorAll('.sec-svg text')].filter((e) => e.getAttribute('text-anchor') === 'middle' && /^\\d+$/.test(e.textContent)); return (+t[1].getAttribute('x') - +t[0].getAttribute('x')) / (+t[1].textContent - +t[0].textContent); })()")
        assert ppm['label'] and abs(ppm['z'] - x0) < 0.01, (ppm, x0)
        head = await pg.inner_text('#sec-head')
        assert head.startswith('150 m') and 'mini-eom' in head, head
        summ = await pg.inner_text('#sec-sum')
        assert 'Luas belum tergali' in summ and 'm²' in summ, summ
        box = await pg.locator('.sec-svg').bounding_box()  # touch the chart at 60 m: crest 120 to toe 110 midway, EOM 117
        await pg.mouse.click(box['x'] + box['width'] * (52 + (60 / 150) * (900 - 52 - 14)) / 900, box['y'] + box['height'] / 2)
        read = await pg.inner_text('#sec-read')
        assert read.startswith('60 m') and 'EOM 117,00' in read and 'desain 115,00' in read and 'belum tergali 2,00 m' in read, read
        async with pg.expect_download() as dl:
            await pg.click('[data-act=sec-csv]')
        rows = open(await (await dl.value).path()).read().splitlines()
        assert len(rows) == 152 and rows[61].startswith('60,577000.0,129110.0,117.00,115.00'), rows[61]
        async with pg.expect_download() as dl2:
            await pg.click('[data-act=sec-png]')
        assert (await dl2.value).suggested_filename.endswith('.png')
        await pg.screenshot(path='/tmp/section.png')
        await pg.goto(URL + '#/peta'); await pg.wait_for_function("window.__map && window.__map.loaded()")

        # relief: off by default, shades the ground where the EOM is when switched on
        await centre_at(pg, 576600, 129330)  # the EOM's west edge (E 576500) on screen
        before = await pixel(pg, 576700, 129320)
        await open_layers(pg); await pg.check('#sheet input[data-relief]'); await pg.click('[data-act=close]')
        await pg.wait_for_function("window.__map.getLayoutProperty(window.__map.getStyle().layers.find(l => l.id.startsWith('relief-')).id, 'visibility') === 'visible'")
        await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=30000); await pg.wait_for_timeout(500)
        after = await pixel(pg, 576700, 129320)
        assert after[0] < before[0] - 15, ('relief shading expected', before, after)
        outside = await pixel(pg, 576440, 129320)  # 60 m west of the EOM edge, still on screen: untouched
        assert abs(outside[0] - before[0]) < 6, ('no relief outside the EOM', before, outside)
        await centre_at(pg, 575000, 129400)  # outside both
        await pg.wait_for_function("document.querySelector('#cc-z').hidden && document.querySelector('#cc-dsg').hidden")
        # EOM switched off, then deleted
        await centre_at(pg, 577000, 129110)
        await open_layers(pg); await pg.uncheck('#sheet input[data-surface]')
        await pg.wait_for_function("document.querySelector('#cc-z').textContent === 'Z desain 115,0'")
        pg.once('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.click('#sheet [data-act=surface-del]')
        await pg.wait_for_selector('#sheet [data-act=surface-del]', state='detached')
        await pg.click('[data-act=close]')

        # next month's DXF: the colour choices from last time come back
        await open_layers(pg)
        await pg.set_input_files('#dxf-file', MINI)
        await pg.wait_for_selector('#sheet >> text=arti tiap warna')
        assert await pg.eval_on_selector('[data-colour="6"]', 'el => el.value') == 'batas'
        assert await pg.eval_on_selector('[data-colour="30"]', 'el => el.value') == 'abaikan'
        await pg.click('#sheet [data-act=layers]')  # Batal
        await pg.wait_for_selector('#sheet [data-act=design-del]')

        # delete
        pg.once('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.click('#sheet [data-act=design-del]')
        await pg.wait_for_selector('#sheet [data-act=design-del]', state='detached')
        assert not await pg.evaluate("window.__map.getStyle().layers.some(l => l.id.startsWith('dsg-'))")
        await pg.click('[data-act=close]')
        await pg.wait_for_function("document.querySelector('#cc-dsg').hidden && document.querySelector('#cc-z').hidden")

        real = os.environ.get('E2E_DXF')
        if real:  # the owner's design: imports, readout appears on a crest vertex
            await open_layers(pg)
            t0 = time.time()
            await pg.set_input_files('#dxf-file', real)
            await pg.wait_for_selector('#sheet >> text=arti tiap warna', timeout=30000)
            n_col = await pg.evaluate("document.querySelectorAll('[data-colour]').length")
            await pg.click('[data-act=dxf-save]')
            await pg.wait_for_selector('#layer-msg >> text=siap dipakai', timeout=30000)
            print(f'  real DXF: {n_col} colours, imported in {time.time() - t0:.1f} s:', await pg.inner_text('#layer-msg'))
            await pg.click('[data-act=close]')
            at = os.environ.get('E2E_AT')  # "E N" of a crest vertex in the real file
            if at:
                e, n = map(float, at.split()[:2])
                await centre_at(pg, e + 6, n + 6, 18)
                await pg.wait_for_function("!document.querySelector('#cc-dsg').hidden")
                print('  readout 8 m off a crest vertex:', (await pg.inner_text('#center-chip')).replace('\n', ' | '))
            eom = os.environ.get('E2E_EOM')  # the owner's EOM XYZ, locally only
            if eom:
                await open_layers(pg)
                t0 = time.time()
                await pg.set_input_files('#eom-file', eom)
                await pg.wait_for_selector('#layer-msg >> text=siap dipakai', timeout=300000)
                print(f'  real EOM imported in {time.time() - t0:.1f} s:', await pg.inner_text('#layer-msg'))
                await pg.click('[data-act=close]')
                if at:
                    await centre_at(pg, e + 6, n + 6, 18)
                    await pg.wait_for_function("!document.querySelector('#cc-z').hidden && document.querySelector('#cc-z').textContent.includes('EOM')", timeout=20000)
                    print('  readout with EOM:', (await pg.inner_text('#center-chip')).replace('\n', ' | '))
                    await open_layers(pg); await pg.check('#sheet input[data-relief]'); await pg.click('[data-act=close]')
                    await centre_at(pg, e + 6, n + 6, 16)
                    t1 = time.time()
                    await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=60000); await pg.wait_for_timeout(800)
                    print(f'  relief drawn in {time.time() - t1:.1f} s')
                    await pg.screenshot(path='/tmp/relief-real.png')
                    # section across that crest: 60 m each side, north-south
                    await pg.goto(URL + f'#/penampang?a={e:.1f},{n - 60:.1f}&b={e:.1f},{n + 60:.1f}')
                    await pg.wait_for_selector('.sec-svg', timeout=60000)
                    print('  real section:', (await pg.inner_text('#sec-sum')).replace('\n', ' | '))
                    await pg.screenshot(path='/tmp/section-real.png')
            await pg.screenshot(path='/tmp/design-real.png')
        await b.close()
    assert not errors, errors
    print('E2E DESIGN PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
