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


async def cells(pg, **want):  # the block under the map, opened: crest, toe, dz (design), diff, and eom = the Z beside E and N; '–' = nothing here
    if await pg.is_hidden('#cc-more'): await pg.click('#center-chip')
    for k, v in want.items():
        try: await pg.wait_for_function("([k, v]) => { const d = document.querySelector(k === 'eom' ? '#cc-z' : `#cc-${k}`); return (d.offsetParent ? (d.querySelector('dd') || d).textContent.replace('Z ', '') : null) === v; }", arg=[k, v], timeout=20000)
        except Exception: raise AssertionError((k, 'want', v, 'have', await pg.inner_text('.kop')))


async def more(pg, name):  # the three dots of one layer
    li = pg.locator('#sheet li', has_text=name); await li.locator('summary').click(); return li


async def centre_at(pg, e, n, zoom=17):
    await pg.evaluate(f"new Promise(r => {{ const p = window.__fromUtm({e}, {n}); window.__map.once('moveend', r); window.__map.jumpTo({{ center: [p.lon, p.lat], zoom: {zoom} }}); }})")


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 800, 'height': 1000})
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("window.__map && window.__map.loaded()")

        # a tall panel that scrolls: the map above it is still drawn (Chromium drops a canvas under an opaque scrolling panel)
        await pg.set_viewport_size({'width': 360, 'height': 560}); await open_layers(pg); await pg.wait_for_timeout(600); await pg.evaluate("document.querySelectorAll('.corner, .chips').forEach((x) => { x.style.visibility = 'hidden'; })")
        top = await pg.evaluate("[document.querySelector('#map').getBoundingClientRect().top, document.querySelector('#sheet').getBoundingClientRect().top, document.querySelector('#sheet').scrollHeight - document.querySelector('#sheet').clientHeight]"); assert top[2] > 0, top
        seen = Image.open(io.BytesIO(await pg.screenshot())).convert('RGB').crop((30, int(top[0]) + 25, 280, int(top[1]) - 4)); assert len(seen.getcolors(100000)) > 1, 'the map vanished above the panel'
        await pg.click('[data-act=close]'); await pg.set_viewport_size({'width': 800, 'height': 1000}); await pg.wait_for_timeout(300)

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
        await cells(pg, crest='10 m S', toe='10 m U', dz='115,0', eom=None, diff=None)  # no EOM on this phone: no empty cells for it
        # the lines are drawn: crest green under the crosshair's south
        feats = await pg.evaluate("window.__map.queryRenderedFeatures({ layers: window.__map.getStyle().layers.filter(l => l.id.startsWith('dsg-') && l.type === 'line').map(l => l.id) }).map(f => f.properties.role)")
        assert {'crest', 'toe', 'batas'} <= set(feats), set(feats)
        # far away: dashes, and the block keeps its height
        await centre_at(pg, 572000, 129110)
        await cells(pg, crest='–', toe='–', dz='–')

        # hidden design: no layer drawn, no readout; kept after reopening the map
        await centre_at(pg, 577000, 129110)
        await open_layers(pg)
        await pg.uncheck('#sheet input[data-design]')
        await cells(pg, crest=None, dz=None)
        await pg.goto(URL + '#/data'); await pg.wait_for_selector('#rows', state='attached'); await pg.goto(URL + '#/peta')
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getStyle().layers.some(l => l.id.startsWith('dsg-'))")
        lid = await pg.evaluate("window.__map.getStyle().layers.find(l => l.id.startsWith('dsg-')).id")
        assert await pg.evaluate(f"window.__map.getLayoutProperty('{lid}', 'visibility')") == 'none'
        await open_layers(pg); await pg.check('#sheet input[data-design]')
        await pg.click('[data-act=close]')
        await centre_at(pg, 577000, 129110)
        await cells(pg, dz='115,0')

        # EOM: a file that is not XYZ is refused; the mini EOM gives Z 117 here, 2 m above the design
        await open_layers(pg)
        await pg.set_input_files('#eom-file', os.path.join(ROOT, 'tests', 'fixtures', 'mini-geo.pdf'))
        await pg.wait_for_selector('#layer-msg >> text=Tidak ada titik E N Z', timeout=20000)
        await pg.set_input_files('#eom-file', os.path.join(ROOT, 'tests', 'fixtures', 'mini-eom.xyz'))
        await pg.wait_for_selector('#layer-msg >> text=mini-eom siap dipakai', timeout=60000)
        await pg.click('[data-act=close]')
        await cells(pg, dz='115,0', eom='117,0', diff='+2,0'); assert 'cut' in await pg.get_attribute('#cc-diff', 'class')
        # the phone's own altitude is not needed: the form offers the EOM's height at this spot
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#z-eom >> text=117,0'); await pg.click('[data-act=z-eom]'); assert await pg.input_value('#z') == '117,0'
        await pg.goto(URL + '#/peta'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        await centre_at(pg, 576800, 129330)  # pit floor, 140 m from any design line: EOM only
        await cells(pg, dz='–', eom='115,0', diff='–')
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
        WW = await pg.evaluate("document.querySelector('.sec-svg').viewBox.baseVal.width")
        at = lambda d, a=0, b=150: box['x'] + box['width'] * (40 + ((d - a) / (b - a)) * (WW - 52)) / WW
        await pg.mouse.click(at(60), box['y'] + box['height'] / 2); await pg.wait_for_function("document.querySelector('#sec-read dd')?.textContent === '60 m'")
        read = await pg.evaluate("Object.fromEntries([...document.querySelectorAll('#sec-read > div')].map((d) => [d.children[0].textContent, d.children[1].textContent]))")
        assert read == {'Jarak': '60 m', 'EOM': '117,00', 'Desain': '115,00', 'Belum tergali': '2,00 m'}, read
        async with pg.expect_download() as dl:
            await pg.click('[data-act=sec-csv]')
        rows = open(await (await dl.value).path()).read().splitlines()
        assert len(rows) == 152 and rows[61].startswith('60,577000.0,129110.0,117.00,115.00'), rows[61]
        async with pg.expect_download() as dl2:
            await pg.click('[data-act=sec-png]')
        assert (await dl2.value).suggested_filename.endswith('.png')
        # geometry: what is ticked is drawn and listed; the choice is remembered
        assert 'Overall' in await pg.inner_text('#geo-tbl') and '°' in await pg.inner_text('#geo-tbl'), await pg.inner_text('#geo-tbl')
        assert await pg.locator('.geo-l').count() >= 1
        assert 'Jenjang' not in await pg.inner_text('#geo-tbl')
        await pg.check('[data-geo=fdeg]'); await pg.check('[data-geo=fh]'); assert 'Jenjang 1' in await pg.inner_text('#geo-tbl')
        assert await pg.text_content('.geo-n') == '1' and await pg.text_content('.geo-no') == '1' and 'Lereng (' in await pg.text_content('.sec-svg')  # same number on chart and table, and the legend says which line is measured
        print('  geometry:', (await pg.inner_text('#geo-tbl')).replace('\n', ' | ')[:300])
        await pg.screenshot(path='/tmp/section.png', full_page=True)
        await pg.uncheck('[data-geo=all]'); await pg.uncheck('[data-geo=dim]'); assert await pg.locator('.geo-l').count() == 0
        # zoom around the metre just read, slide, and back
        lab = "document.querySelector('.sec-svg').getAttribute('aria-label')"
        await pg.click('[data-act=sec-in]'); await pg.wait_for_function(lab + ".endsWith('jarak 30 sampai 105 m')")
        box = await pg.locator('.sec-svg').bounding_box(); y = box['y'] + box['height'] / 2
        await pg.mouse.move(at(90, 30, 105), y); await pg.mouse.down(); await pg.mouse.move(at(75, 30, 105), y, steps=4); await pg.mouse.up()
        await pg.wait_for_function(lab + ".endsWith('jarak 45 sampai 120 m')")
        await pg.click('[data-act=sec-all]'); await pg.wait_for_function(lab + ".endsWith('jarak 0 sampai 150 m')")
        await pg.goto(URL + '#/peta'); await pg.wait_for_function("window.__map && window.__map.loaded()")

        # design points are off until switched on; a second DXF kept as the final design: own colour, not in the monthly readout, comparable in the section
        vis = "window.__map.getLayoutProperty(window.__map.getStyle().layers.find(l => /^dsg-.*-pt$/.test(l.id)).id, 'visibility')"
        await pg.wait_for_function("window.__map.getStyle().layers.some(l => /^dsg-.*-pt$/.test(l.id))"); assert await pg.evaluate(vis) == 'none'
        await open_layers(pg); await pg.check('[data-toggle=vertex]'); assert await pg.evaluate(vis) == 'visible'
        await pg.uncheck('[data-toggle=vertex]'); assert await pg.evaluate(vis) == 'none'
        await pg.set_input_files('#dxf-file', MINI); await pg.wait_for_selector('#dxf-kind'); await pg.select_option('#dxf-kind', 'final')
        await pg.fill('#dxf-name', 'Final 2027'); await pg.click('[data-act=dxf-save]'); await pg.wait_for_selector('#layer-msg >> text=Final 2027 siap dipakai')
        assert 'Desain final' in await pg.inner_text('#sheet'); await pg.click('[data-act=close]')
        assert await pg.evaluate("window.__map.getStyle().layers.filter(l => l.id.startsWith('dsg-') && l.paint['line-color'] === '#c026d3').length") == 1
        await pg.goto(URL + '#/penampang?p=577000,129050_577000,129200'); await pg.wait_for_selector('#sec-vs:not([hidden])', timeout=30000)
        await pg.select_option('#sec-against', 'final'); await pg.wait_for_selector('text=Luas sisa ke final')
        assert 'Final' in await pg.text_content('.sec-svg')
        async with pg.expect_download() as dl3: await pg.click('[data-act=sec-csv]')
        assert open(await (await dl3.value).path()).read().split('\n')[0].endswith('Z desain final,EOM - final')
        # a narrow phone: chart drawn at its size (text not shrunk), and a two-finger pinch zooms it
        await pg.set_viewport_size({'width': 360, 'height': 740}); await pg.wait_for_function("document.querySelector('.sec-svg').viewBox.baseVal.width <= 360")
        await pg.evaluate('''() => { const b = document.querySelector('#sec-chart'), r = b.getBoundingClientRect(), y = r.top + 80, ev = (t, id, x) => b.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: r.left + x, clientY: y, bubbles: true, pointerType: 'touch' }));
          ev('pointerdown', 11, 140); ev('pointerdown', 12, 200); ev('pointermove', 11, 80); ev('pointermove', 12, 260); ev('pointerup', 11, 80); ev('pointerup', 12, 260); }''')
        await pg.wait_for_function(lab + ".match(/jarak (\\d+) sampai (\\d+)/).slice(1).reduce((a, b) => b - a) < 80")
        await pg.screenshot(path='/tmp/section-phone.png', full_page=True)
        await pg.set_viewport_size({'width': 800, 'height': 1000})
        await pg.goto(URL + '#/peta'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        await open_layers(pg); await (await more(pg, 'Final 2027')).locator('[data-act=design-del]').click(); await pg.click('[data-ask=yes]')
        await pg.wait_for_function("!document.querySelector('#sheet').textContent.includes('Final 2027')"); await pg.click('[data-act=close]')

        # relief: off by default, shades the ground where the EOM is when switched on
        await centre_at(pg, 576600, 129330)  # the EOM's west edge (E 576500) on screen
        before = await pixel(pg, 576700, 129320)
        await open_layers(pg); await more(pg, 'mini-eom'); await pg.check('#sheet input[data-relief]'); await pg.click('[data-act=close]')
        await pg.wait_for_function("window.__map.getLayoutProperty(window.__map.getStyle().layers.find(l => l.id.startsWith('relief-')).id, 'visibility') === 'visible'")
        await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=30000); await pg.wait_for_timeout(500)
        after = await pixel(pg, 576700, 129320)
        assert after[0] < before[0] - 15, ('relief shading expected', before, after)
        outside = await pixel(pg, 576440, 129320)  # 60 m west of the EOM edge, still on screen: untouched
        assert abs(outside[0] - before[0]) < 6, ('no relief outside the EOM', before, outside)
        await centre_at(pg, 575000, 129400)  # outside both
        await cells(pg, crest='–', eom='–')
        # EOM switched off, then deleted
        await centre_at(pg, 577000, 129110)
        await open_layers(pg); await pg.uncheck('#sheet input[data-surface]')
        await cells(pg, dz='115,0', eom=None)
        await (await more(pg, 'mini-eom')).locator('[data-act=surface-del]').click(); await pg.click('[data-ask=yes]')
        await pg.wait_for_selector('#sheet [data-act=surface-del]', state='detached')
        await pg.click('[data-act=close]')

        # next month's DXF: the colour choices from last time come back
        await open_layers(pg)
        await pg.set_input_files('#dxf-file', MINI)
        await pg.wait_for_selector('#sheet >> text=arti tiap warna')
        assert await pg.eval_on_selector('[data-colour="6"]', 'el => el.value') == 'batas'
        assert await pg.eval_on_selector('[data-colour="30"]', 'el => el.value') == 'abaikan'
        await pg.click('#sheet [data-act=layers]')  # Batal
        await pg.wait_for_selector('#sheet >> text=Desain Des')

        # delete
        await (await more(pg, 'Desain Des')).locator('[data-act=design-del]').click(); await pg.click('[data-ask=no]'); assert 'Desain Des' in await pg.inner_text('#sheet')
        await pg.click('#sheet [data-act=design-del]'); await pg.click('[data-ask=yes]')
        await pg.wait_for_selector('#sheet [data-act=design-del]', state='detached')
        assert not await pg.evaluate("window.__map.getStyle().layers.some(l => l.id.startsWith('dsg-'))")
        await pg.click('[data-act=close]')
        await cells(pg, crest=None, eom=None)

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
                await pg.wait_for_function("document.querySelector('#cc-crest dd').textContent !== '–'")
                print('  readout 8 m off a crest vertex:', (await pg.inner_text('.kop')).replace('\n', ' | '))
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
                    await pg.wait_for_function("/\\d/.test(document.querySelector('#cc-z').textContent)", timeout=20000)
                    print('  readout with EOM:', (await pg.inner_text('.kop')).replace('\n', ' | '))
                    await open_layers(pg); await pg.click('#sheet li:has(input[data-relief]) summary'); await pg.check('#sheet input[data-relief]'); await pg.click('[data-act=close]')
                    await centre_at(pg, e + 6, n + 6, 16)
                    t1 = time.time()
                    await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=60000); await pg.wait_for_timeout(800)
                    print(f'  relief drawn in {time.time() - t1:.1f} s')
                    await pg.screenshot(path='/tmp/relief-real.png')
                    # section across that crest: 60 m each side, north-south
                    await pg.goto(URL + f'#/penampang?p={e:.1f},{n - 60:.1f}_{e:.1f},{n + 60:.1f}')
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
