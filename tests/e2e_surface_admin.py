"""E2E: admin uploads a design and an EOM once; a field phone gets them when its map opens (demo api).
Run: python3 tests/e2e_surface_admin.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8821
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
FIX = os.path.join(ROOT, 'tests', 'fixtures')


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 1100, 'height': 900})
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL + '#/masuk-admin')
        await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.click('[data-act=login]')
        await pg.wait_for_function("location.hash === '#/admin'")
        await pg.click('#nav >> text=EOM, desain, peta')
        await pg.wait_for_selector('text=Belum ada EOM atau desain')

        # design: colours mapped like on the phone, then uploaded
        await pg.set_input_files('#adm-dxf', os.path.join(FIX, 'mini-design.dxf'))
        await pg.wait_for_selector('#adm-work [data-colour="6"]')
        assert await pg.eval_on_selector('[data-colour="3"]', 'el => el.value') == 'crest'
        await pg.select_option('[data-colour="6"]', 'batas')
        await pg.fill('#adm-dxf-name', 'Desain Des')
        await pg.click('[data-act=adm-dxf-up]')
        await pg.wait_for_selector('td >> text=Desain Des')
        # EOM: built in the browser, then uploaded
        await pg.set_input_files('#adm-eom-utara', os.path.join(FIX, 'mini-eom.xyz'))
        await pg.wait_for_selector('td >> text=mini-eom', timeout=60000)
        assert await pg.locator('.tag.ok', has_text='Aktif').count() == 2
        # months stay side by side; the server keeps the newest 3 designs and 1 EOM
        for name in ('Desain Jan', 'Desain Feb', 'Desain Mar'):
            await pg.set_input_files('#adm-dxf', os.path.join(FIX, 'mini-design.dxf'))
            await pg.wait_for_selector('#adm-work [data-colour="6"]')
            assert await pg.eval_on_selector('[data-colour="6"]', 'el => el.value') == 'batas', 'colour choice remembered'
            await pg.fill('#adm-dxf-name', name); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector(f'td >> text={name}')
        await pg.wait_for_function("!document.querySelector('.admin-main').textContent.includes('Desain Des')")
        await pg.set_input_files('#adm-eom-utara', os.path.join(FIX, 'mini-eom.xyz')); await pg.wait_for_selector('#toast >> text=EOM Utara diunggah; 1 yang lama dihapus', timeout=60000)
        assert await pg.locator('td:text-is("mini-eom")').count() == 1 and await pg.locator('.tag.ok', has_text='Aktif').count() == 4

        # many at once: a folder with other things in it, then several files; one broken file does not hold up the rest
        import shutil, tempfile
        d = os.path.join(tempfile.mkdtemp(), 'Desain Des'); os.makedirs(os.path.join(d, 'sub')); DX = os.path.join(FIX, 'mini-design.dxf')
        for n in ('b10.dxf', 'b9.DXF', 'sub/b8.dxf'): shutil.copy(DX, os.path.join(d, n))
        open(os.path.join(d, 'catatan.txt'), 'w').write('x'); open(os.path.join(d, 'x.dgn'), 'w').write('x'); open(os.path.join(d, 'rusak.dxf'), 'w').write('bukan dxf')
        designs = lambda k: pg.evaluate("(k) => window.__memoryApi.surfaces().then((l) => l.filter((r) => r.kind === k).map((r) => r.name + ' ' + r.meta.lines))", k)
        lines = int((await designs('design'))[0].split()[-1])
        await pg.set_input_files('#adm-dxf-dir', d); await pg.wait_for_selector('#adm-work >> text=3 file desain')
        msg = await pg.inner_text('#adm-msg'); assert 'rusak.dxf: ' in msg and '1 file DGN tidak ikut' in msg, msg
        assert await pg.inner_text('#adm-dxf-files') == 'b8, b9, b10' and await pg.input_value('#adm-dxf-name') == 'Desain Des'
        await pg.screenshot(path='/tmp/dxf-folder.png', full_page=True)
        await pg.select_option('#adm-dxf-as', 'one'); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector('#toast >> text=Desain diunggah; 1 yang lama')
        assert (await designs('design'))[0] == f'Desain Des {3 * lines}', await designs('design')
        four = [os.path.join(d, n) for n in ('b10.dxf', 'b9.DXF', 'sub/b8.dxf')] + [DX]
        await pg.set_input_files('#adm-dxf', four); await pg.wait_for_selector('#adm-work >> text=4 file desain'); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector('#adm-msg >> text=hanya menyimpan 3 desain bulanan'); assert len(await designs('design')) == 3
        await pg.select_option('#adm-dxf-kind', 'final'); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector('#toast >> text=4 desain diunggah'); assert sorted(await designs('final')) == [f'{n} {lines}' for n in ('b10', 'b8', 'b9', 'mini-design')], await designs('final')
        # the connection breaks after the first: pressed again, only the rest goes up
        await pg.set_input_files('#adm-dxf', four[:3]); await pg.wait_for_selector('#adm-work >> text=3 file desain')
        await pg.evaluate("(() => { const a = window.__memoryApi, f = a.addSurface; let n = 0; a.addSurface = async (...x) => { if (++n === 2) throw new Error('sinyal putus'); return f(...x); }; })()")
        await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector('#adm-msg >> text=sinyal putus'); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector('#toast >> text=2 desain diunggah')
        assert sorted(x.split()[0] for x in await designs('design')) == ['b10', 'b8', 'b9'], await designs('design')
        # back to how it was for the steps below
        await pg.evaluate("window.__memoryApi.surfaces(true).then(async (l) => { for (const r of l) if (r.kind === 'design' || r.kind === 'final') await window.__memoryApi.removeSurface(r); })")
        for name in ('Desain Jan', 'Desain Feb', 'Desain Mar'):
            await pg.set_input_files('#adm-dxf', DX); await pg.wait_for_selector('#adm-work [data-colour="6"]'); await pg.fill('#adm-dxf-name', name); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector(f'td >> text={name}')

        # the south from a DXF: the north stays, each pit keeps one
        await pg.set_input_files('#adm-eom-selatan', os.path.join(FIX, 'mini-eom-south.dxf')); await pg.wait_for_selector('#toast >> text=EOM Selatan diunggah', timeout=60000)
        eoms = lambda: pg.evaluate("window.__memoryApi.surfaces().then((l) => l.filter((r) => r.kind === 'eom').map((r) => r.meta.pit + ' ' + r.name))")
        assert await eoms() == ['Selatan mini-eom-south', 'Utara mini-eom'], await eoms()
        # a server that still keeps one EOM in all (SQL not run yet): nothing is lost, and it says so
        await pg.evaluate("(() => { const a = window.__memoryApi; a.__on = a.activateSurface; a.activateSurface = async (id) => { const all = await a.surfaces(true), r = all.find((x) => x.id === id); await a.__on(id); if (r.kind === 'eom') for (const x of all) if (x.kind === 'eom' && x.id !== id) x.active = false; }; })()")
        await pg.evaluate("window.__memoryApi.surfaces(true).then((l) => window.__memoryApi.removeSurface(l.find((r) => r.meta.pit === 'Selatan')))")
        await pg.set_input_files('#adm-eom-selatan', os.path.join(FIX, 'mini-eom-south.dxf')); await pg.wait_for_selector('#adm-msg >> text=Jalankan file SQL terbaru', timeout=60000); assert await eoms() == ['Utara mini-eom'], await eoms()
        await pg.evaluate("(() => { const a = window.__memoryApi; a.activateSurface = a.__on; })()")
        # one from before the pits were apart stays until both have their own
        await pg.evaluate("(async () => { const a = window.__memoryApi, r = (await a.surfaces()).find((x) => x.kind === 'eom'); delete r.meta.pit; })()")
        await pg.set_input_files('#adm-eom-selatan', os.path.join(FIX, 'mini-eom-south.dxf')); await pg.wait_for_function("!document.querySelector('#adm-work').innerHTML && !document.querySelector('#adm-msg').textContent", timeout=60000); assert await eoms() == ['Selatan mini-eom-south', 'undefined mini-eom'], await eoms()
        await pg.set_input_files('#adm-eom-utara', os.path.join(FIX, 'mini-eom.xyz')); await pg.wait_for_selector('#toast >> text=EOM Utara diunggah; 1 yang lama dihapus', timeout=60000); assert await eoms() == ['Utara mini-eom', 'Selatan mini-eom-south'], await eoms()

        # monthly PDF maps: a plain PDF is refused; the server keeps the 3 newest
        await pg.set_input_files('#adm-pdf', os.path.join(FIX, 'mini-plain.pdf'))
        await pg.wait_for_selector('#adm-msg >> text=bukan GeoPDF')
        for i in range(4):
            await pg.set_input_files('#adm-pdf', os.path.join(FIX, 'mini-geo.pdf'))
            await pg.wait_for_function(f"document.querySelectorAll('td').length && [...document.querySelectorAll('tr')].filter(r => r.textContent.includes('Peta PDF')).length === {min(i + 1, 3)}", timeout=20000)
        await pg.wait_for_selector('#toast >> text=1 yang lama dihapus')

        # satellite key: a refused key is not saved, a good one is; the page never shows it whole
        PNG = open(os.path.join(ROOT, 'tests', 'tile.png'), 'rb').read()
        asked, refuse = [], [False]
        async def esri(route):
            u = route.request.url; asked.append(u)
            if 'GOODkey' in u and not refuse[0]: await route.fulfill(status=200, content_type='image/png', body=PNG, headers={'Access-Control-Allow-Origin': '*'})
            else: await route.fulfill(status=200, content_type='application/json', body='{"error":{"code":498}}', headers={'Access-Control-Allow-Origin': '*'})
        await ctx.route('**/ibasemaps-api.arcgis.com/**', esri)
        await pg.fill('#bm-key', 'AAPTbadkey12345'); await pg.click('[data-act=bm-save]'); await pg.wait_for_selector('#bm-msg >> text=Key ditolak Esri')
        await pg.fill('#bm-key', 'AAPTGOODkey.12-wxyz'); await pg.click('[data-act=bm-save]'); await pg.wait_for_selector('text=berakhiran wxyz')
        assert 'AAPTGOOD' not in await pg.content()

        # a field phone (same demo server): the map pulls the active design and EOM
        await pg.click('#logout'); await pg.click('[data-ask=yes]')
        await pg.wait_for_selector('#code')
        await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.wait_for_selector('#toast >> text=dari admin sudah diperbarui', timeout=20000)
        await pg.evaluate("new Promise(r => { const p = window.__fromUtm(577000, 129110); window.__map.once('moveend', r); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); })")
        await pg.wait_for_function("['#cc-dz dd', '#cc-z', '#cc-diff dd'].map((k) => document.querySelector(k).textContent).join(' ') === '115,0 Z 117,0 +2,0'")
        # the other pit, from the DXF: its own heights
        await pg.evaluate("new Promise(r => { const p = window.__fromUtm(577000, 119110); window.__map.once('moveend', r); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); })")
        await pg.wait_for_function("document.querySelector('#cc-z').textContent === 'Z 110,0'")
        await pg.click('[data-act=layers]')
        await pg.wait_for_selector('#sheet >> text=Desain dari admin')
        await pg.wait_for_selector('#sheet >> text=EOM Selatan dari admin')
        assert await pg.locator('#sheet [data-act=design-del]').count() == 0, 'admin items are not deleted on the phone'
        names = await pg.inner_text('#sheet')
        assert all(n in names for n in ('Desain Jan', 'Desain Feb', 'Desain Mar')) and 'Desain Des' not in names, names
        on = await pg.evaluate("[...document.querySelectorAll('#sheet [data-design][type=checkbox]')].filter(c => c.checked).map(c => c.closest('li').querySelector('b').textContent)")
        assert on == ['Desain Mar'], on  # only the newest month is drawn by itself
        months = await pg.evaluate("(async () => { const h = location.hash; const m = await import('./js/tilestore.js'); return (await m.listDesigns()).length })()"); assert months == 3
        # the admin's PDF maps wait for a tap (they are big); one is downloaded and drawn
        assert await pg.locator('#sheet [data-act=pdf-get]').count() == 3
        await pg.locator('#sheet [data-act=pdf-get]').first.click()
        await pg.wait_for_selector('#layer-msg >> text=siap dipakai', timeout=60000)
        assert await pg.locator('#sheet [data-act=pdf-get]').count() == 2
        await pg.wait_for_selector('#sheet >> text=Dari admin')
        assert await pg.evaluate("window.__map.getStyle().layers.some(l => l.id.startsWith('pdf-'))")

        # section: one month at a time, chosen by name
        await pg.evaluate("location.hash = '#/penampang?p=577000,129050_577000,129200'"); await pg.wait_for_selector('#sec-vs:not([hidden])', timeout=30000)
        assert await pg.locator('#sec-against option').all_inner_texts() == ['Desain Mar', 'Desain Feb', 'Desain Jan']
        head = await pg.inner_text('#sec-head'); assert 'EOM: mini-eom;' in head, head
        await pg.select_option('#sec-against', label='Desain Jan'); assert 'Luas belum tergali' in await pg.inner_text('#sec-sum')
        # the newest upload is the north; a line in the south still gets the EOM of the south
        await pg.evaluate("location.hash = '#/penampang?p=577000,119050_577000,119200'"); await pg.wait_for_selector('#sec-head >> text=EOM: mini-eom-south;', timeout=30000)
        await pg.evaluate("location.hash = '#/peta'"); await pg.wait_for_function("window.__map && window.__map.loaded()")

        # admin retires everything: the phone drops its copies on the next pull
        await pg.evaluate("""(async () => { const api = window.__memoryApi; await api.signOut(); await api.signInAdmin('admin@demo', 'demo');
          for (const r of await api.surfaces(true)) await api.removeSurface(r);
          await api.signOut(); await api.redeem('GAM-7K3P-Q9XD', 'tes'); })()""")
        changed = await pg.evaluate("import('./js/surfacesync.js').then(m => m.syncSurfaces(window.__memoryApi))")
        assert changed is True
        left = await pg.evaluate("import('./js/tilestore.js').then(async t => [(await t.listDesigns()).length, (await t.listSurfaces()).length, (await t.listMaps()).length])")
        assert left == [0, 0, 0], left

        # satellite: picked here, drawn under everything else, credited, kept after a reload, switched off again
        assert not any('/tile/1' in u for u in asked), 'no tiles before it is picked'
        if not await pg.is_visible('#bm-sel'): await pg.click('[data-act=layers]')
        await pg.select_option('#bm-sel', 'sat')
        await pg.wait_for_function("window.__map.getStyle().layers[1].id === 'basemap' && window.__map.isSourceLoaded('basemap')", timeout=20000)
        await pg.wait_for_selector('text=Powered by Esri')
        assert all('GOODkey' in u for u in asked if '/tile/1' in u) and any('/tile/1' in u for u in asked)
        await pg.click('#sheet [data-act=close]'); await pg.wait_for_timeout(500); await pg.screenshot(path='/tmp/sat.png')
        await pg.reload(); await pg.wait_for_function("window.__map && window.__map.getLayer('basemap')", timeout=20000)
        await pg.click('[data-act=layers]'); assert await pg.input_value('#bm-sel') == 'sat'
        await pg.select_option('#bm-sel', ''); await pg.wait_for_function("!window.__map.getLayer('basemap')")
        assert await pg.locator('text=Powered by Esri').count() == 0
        refuse[0] = True # the key ran out: said once, the map carries on
        await pg.evaluate("window.__map.jumpTo({ zoom: 12 })"); await pg.select_option('#bm-sel', 'sat')
        await pg.wait_for_selector('#toast >> text=Satelit gagal dimuat', timeout=10000)
        await b.close()
    assert not errors, errors
    print('E2E SURFACE ADMIN PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
