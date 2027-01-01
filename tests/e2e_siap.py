"""E2E: mosz map in the browser of an iPhone, made ready while there is a signal, then used without one. Real schema.sql, a signal that is really gone.
Run: python3 tests/e2e_siap.py [picture folder]   (BROWSER=webkit: the engine of Safari, where it is installed)"""
import asyncio, os, sys, urllib.parse
from playwright.async_api import async_playwright
from live_seed import Server, seed, ROOT, ZONE

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
FIX, OUT = os.path.join(ROOT, 'tests', 'fixtures'), sys.argv[1] if len(sys.argv) > 1 else None
IPHONE = "Object.defineProperty(navigator, 'standalone', { value: %s, configurable: true }); Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });"
MAP = "import('./js/views/mapview.js').then((m) => !!m.liveMap()?.loaded())"  # the map on screen is drawn


async def run(s):
    async with async_playwright() as p:
        b = await (p.webkit.launch() if os.environ.get('BROWSER') == 'webkit' else p.chromium.launch(args=GL)); errors = []
        async def person(standalone=None, w=390, h=780, touch=True):
            c = await b.new_context(viewport={'width': w, 'height': h}, is_mobile=touch, has_touch=touch, device_scale_factor=2 if touch else 1, timezone_id=ZONE, locale='id-ID', geolocation={'latitude': 1.17, 'longitude': 117.69, 'accuracy': 4}, permissions=['geolocation'])
            if standalone is not None: await c.add_init_script(IPHONE % standalone)
            g = await c.new_page(); g.on('pageerror', lambda e: errors.append(str(e))); g.on('console', lambda m: print('  [page]', m.text[:300]) if m.type == 'error' else None); return c, g
        shot = lambda g, name, **k: g.screenshot(path=os.path.join(OUT, f'{name}.png'), **k) if OUT else asyncio.sleep(0)
        async def until(g, js, ms=30000):  # asked again and again from here: Safari's engine takes an unfinished promise for a yes in wait_for_function
            for _ in range(ms // 200):
                try:
                    if await g.evaluate(js): return
                except Exception as e:
                    if 'context was destroyed' not in str(e) and 'navigat' not in str(e): raise  # the page is being opened again
                await g.wait_for_timeout(200)
            raise AssertionError((js, 'never came true. On the page:', await g.inner_text('body')))
        async def told(g, text, ms=60000):
            try: await g.wait_for_selector(f'#toast.show >> text={text}', timeout=ms)
            except Exception: raise AssertionError((text, 'was not said. On the page:', await g.inner_text('#toast'), await g.inner_text('#view'))) from None
        siap = lambda g: g.evaluate("[...document.querySelectorAll('#siap li')].map((l) => [l.querySelector('b').textContent, l.querySelector('small').textContent, (l.querySelector('.tag') || l.querySelector('.btn')).textContent])")

        for k in ('crack', 'gwl', 'drainhole'): s.sql('select set_permission($1, $2, true, true)', s.id['Budi Santoso'], k, who='admin')
        # the admin puts a design, an EOM and a monthly PDF map on the server
        a, ag = await person(w=1200, h=900, touch=False)
        await ag.goto(s.base + '/web/#/masuk-admin'); await ag.fill('#email', 'admin@uji'); await ag.fill('#pw', 'demo'); await ag.click('[data-act=login]'); await ag.click('#nav >> text=EOM, desain, peta')
        await ag.set_input_files('#adm-dxf', os.path.join(FIX, 'mini-design.dxf')); await ag.wait_for_selector('#adm-work [data-colour="6"]'); await ag.fill('#adm-dxf-name', 'Desain Des'); await ag.click('[data-act=adm-dxf-up]'); await ag.wait_for_selector('td >> text=Desain Des')
        await ag.set_input_files('#adm-eom-utara', os.path.join(FIX, 'mini-eom.xyz')); await ag.wait_for_selector('td >> text=mini-eom', timeout=60000)
        await ag.set_input_files('#adm-pdf', os.path.join(FIX, 'mini-geo.pdf')); await ag.wait_for_selector('td >> text=mini-geo', timeout=60000)
        # a laptop that never asked for it keeps nothing: it gets the newest version from the server, as before
        await ag.goto(s.base + '/web/#/live'); await until(ag, MAP); assert await ag.evaluate("navigator.serviceWorker.getRegistrations().then((l) => l.length)") == 0
        await a.close()

        # an iPhone in Safari is told to put it on the Home Screen first
        c, g = await person('false'); await g.goto(s.base + '/web/'); await g.wait_for_timeout(300); await shot(g, 'masuk-safari'); await g.tap('text=Pasang di iPhone dulu'); await g.wait_for_selector('text=Tambah ke Layar Utama'); await g.wait_for_selector('#siap li')
        assert [r[0] for r in await siap(g)] == ['Aplikasi'] and await g.locator('#siap-go').count() == 0 and 'unduh aplikasi' not in (await g.inner_text('#view')).lower().replace('masuk dulu, lalu unduh aplikasi', ''), await g.inner_text('#view')
        await shot(g, 'safari', full_page=True); await c.close()

        # opened from its icon, whichever page the icon was made on: sign in, the map says what is still missing
        c, g = await person('true')
        await g.goto(s.base + '/web/#/pembaruan'); await g.wait_for_selector('#code'); await g.fill('#code', 'budi'); await g.tap('[data-act=redeem]'); await until(g, MAP)
        await g.wait_for_selector('#update:not([hidden]) >> text=Belum bisa dibuka tanpa sinyal'); await g.wait_for_timeout(700); await shot(g, 'pill'); await g.tap('#update')
        await g.wait_for_selector('#siap li:has-text("mini-geo")'); r = {x[0]: x[2] for x in await siap(g)}; assert r['Aplikasi'] == 'Belum' and r['mini-geo'] == 'Unduh', r
        await shot(g, 'belum', full_page=True)

        # the signal goes in the middle: what arrived stays, the next try goes on from there
        s.net('off', after=60); await g.tap('#siap-go'); await told(g, 'Sinyal terputus', 70000); assert (await siap(g))[0][2] == 'Belum'
        s.net('ok'); before = s.asked()
        await g.tap('#siap-go'); await told(g, 'Siap dipakai tanpa sinyal'); await g.wait_for_selector('#siap >> text=Siap dipakai tanpa sinyal.')
        again = s.asked(); print('berkas, sebelum terputus dan sesudahnya:', len(before), len(again)); assert len(before) >= 60 and 40 < len(again) < 75, (len(before), len(again))
        r = await siap(g); print(r); assert {x[0] for x in r if x[2] == 'Tersimpan'} == {'Aplikasi', 'Titik dan garis tim', 'Alat dan bacaannya', 'Desain Des', 'mini-eom'}, r
        assert await g.inner_text('#siap-go') == 'Perbarui semua data'
        await g.tap('[data-act=siap-pdf]'); await told(g, 'mini-geo siap dipakai'); assert dict((x[0], x[2]) for x in await siap(g))['mini-geo'] == 'Tersimpan'
        await g.wait_for_timeout(3800); await shot(g, 'siap', full_page=True)

        # the rock mass app has its own worker on the same address, and it empties every cache that is not its own
        await g.evaluate("location.hash = '#/peta'"); await until(g, MAP); fid = await g.evaluate("JSON.parse(localStorage.gp_feat_cache).rows.find((r) => r.type_code === 'pengamatan').id")
        await g.evaluate(f"location.hash = '#/rm?id={fid}'"); rm = g.frame_locator('#rm-frame'); await rm.locator('button, input, a').first.wait_for(); await until(g, "navigator.serviceWorker.getRegistrations().then((l) => l.length === 2 && l.every((x) => x.active))")

        # no signal at all: the app opens, the map is there with the team's points, the heights, the design and the PDF map
        s.net('off'); await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, MAP); assert await g.evaluate('location.hash') == '#/peta'
        assert await g.locator('#update').is_hidden()
        on = lambda js: g.evaluate("(async () => { const m = (await import('./js/views/mapview.js')).liveMap(), { fromUtm50 } = await import('./js/utm.js'); " + js + " })()")
        await until(g, "import('./js/views/mapview.js').then((m) => !!m.liveMap()?.getSource('inst') && m.liveMap().getStyle().layers.some((l) => l.id.startsWith('dsg-')))")
        n = await on("const c = async (k) => (await m.getSource(k).getData()).features.length; return [await c('features'), await c('inst')];"); print('titik, alat:', n); assert n[0] > 70 and n[1] > 5, n
        layers = await on("return m.getStyle().layers.map((l) => l.id);"); assert any(x.startswith('dsg-') for x in layers) and any(x.startswith('pdf-') for x in layers), layers
        await on("const p = fromUtm50(577000, 129150); m.jumpTo({ center: [p.lon, p.lat], zoom: 17 });"); await g.wait_for_function("/^Z \\d/.test(document.querySelector('#cc-z').textContent)", timeout=15000); await g.wait_for_timeout(1200); await shot(g, 'tanpa-sinyal')
        # and it is used: a point, the cross-section, the rock mass form
        await g.tap('[data-act=plus]'); await g.tap('.tile[data-type=rembesan]'); await g.wait_for_selector('#save-photo')
        async with g.expect_file_chooser() as fc: await g.tap('#save-photo')
        await (await fc.value).set_files(os.path.join(ROOT, 'web/img/icon-180.png')); await told(g, 'Foto tersimpan di HP ini'); new = await g.evaluate("JSON.parse(localStorage.gp_outbox).find((x) => x.type_code === 'rembesan').id")
        # its photo is still there after opening the app again, and grows in its frame, not with the page
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, MAP); await g.tap('[data-act=layers]'); await g.tap('#sheet [data-tab=titik]'); await g.tap(f'#list li[data-id="{new}"] b'); await g.wait_for_timeout(1200)
        r = await g.evaluate("(() => { const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"); await g.touchscreen.tap(*r); await g.tap('.ph[data-act=photo-open]'); await g.wait_for_function("document.querySelector('#ask .pic img')?.naturalWidth === 180"); await g.wait_for_timeout(400)
        wide = lambda: g.evaluate("[document.querySelector('#ask .pic img').getBoundingClientRect().width, visualViewport.scale]"); w0 = await wide(); await g.touchscreen.tap(195, 330); await g.touchscreen.tap(195, 330); await g.wait_for_timeout(400); w1 = await wide(); print('foto:', w0, w1); assert w1[0] > 2.5 * w0[0] and w1[1] == 1, (w0, w1)
        await shot(g, 'foto'); await g.tap('[data-ask=no]')
        await g.evaluate("location.hash = '#/penampang?p=577000,129050_577000,129200'"); await g.wait_for_selector('.sec-svg >> text=Desain', timeout=30000)
        await g.evaluate(f"location.hash = '#/rm?id={fid}'"); await g.frame_locator('#rm-frame').locator('button, input, a').first.wait_for(timeout=20000)
        await g.evaluate("location.hash = '#/pembaruan'"); await g.wait_for_selector('text=Server belum bisa dihubungi', timeout=30000); assert {x[2] for x in await siap(g)} == {'Tersimpan'}, await siap(g); await shot(g, 'siap-tanpa-sinyal', full_page=True)

        # back in the office: what was written goes up; a newer version is fetched, only what changed, and used from the next load on
        s.net('ok'); await g.evaluate("window.dispatchEvent(new Event('online'))"); await g.wait_for_timeout(1500); assert s.sql("select count(*)::int n from feature where type_code = 'rembesan' and created_at > now() - interval '3 minutes'")[0]['n'] == 1
        s.post('/__test/file', {'path': 'web/js/version.js', 'body': "export const VERSION = 'uji 2';\n"}); s.asked()
        ver = lambda: g.evaluate("import('./js/version.js').then((m) => m.VERSION)")
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, MAP); assert await ver() == 'dev'
        # and says so on the map by itself: one tap, not closing the app and opening it twice
        await g.wait_for_selector('#update >> text=Versi baru sudah siap', timeout=30000); a = s.asked(); assert a == ['/web/js/version.js'], a; await shot(g, 'versi-baru')
        s.net('off'); await g.tap('#update'); await until(g, "import('./js/version.js').then((m) => m.VERSION === 'uji 2')"); await until(g, MAP); assert await g.locator('#update').is_hidden()
        # an app left open and looked at again hears of the next one too
        s.net('ok'); s.post('/__test/file', {'path': 'web/js/version.js', 'body': "export const VERSION = 'uji 3';\n"}); await g.evaluate("(() => { const now = Date.now; Date.now = () => now() + 660000; document.dispatchEvent(new Event('visibilitychange')); })()"); await g.wait_for_selector('#update >> text=Versi baru sudah siap', timeout=30000)
        await g.evaluate("location.hash = '#/pembaruan'"); await g.wait_for_selector('#siap >> text=Versi baru sudah diunduh'); s.net('off'); await g.tap('#siap [data-act=up-reload]'); await until(g, "import('./js/version.js').then((m) => m.VERSION === 'uji 3')"); await until(g, MAP)

        # GitHub answers with an old copy of a changed file: that set is not used, the one on the phone keeps working
        s.net('ok'); s.post('/__test/file', {'path': 'web/js/utm.js', 'body': 'export const broken = 1;\n'}); await g.request.get(s.base + '/web/files.json'); s.post('/__test/file', {'path': 'web/js/utm.js', 'body': 'something else', 'list': False})
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, MAP); await g.wait_for_timeout(1500); assert not (await g.evaluate("import('./js/offline.js').then((m) => m.appState())"))['fresh']
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, MAP); assert await ver() == 'uji 3'
        # and a version that breaks the page is replaced by the next one without anybody's help
        s.post('/__test/file', {'path': 'web/js/app.js', 'body': 'this is not a program\n'}); s.post('/__test/file', {'path': 'web/js/utm.js', 'body': open(os.path.join(ROOT, 'web/js/utm.js')).read()})
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, "import('./js/offline.js').then((m) => m.appState()).then((x) => x.fresh)"); known = len(errors)
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await g.wait_for_timeout(1200); assert not (await g.inner_text('#view')).strip(); del errors[known:]
        s.post('/__test/file', {'path': 'web/js/app.js', 'body': open(os.path.join(ROOT, 'web/js/app.js')).read()})
        await g.goto('about:blank'); await g.goto(s.base + '/web/'); await g.wait_for_timeout(2500); del errors[known:]; await g.goto('about:blank'); await g.goto(s.base + '/web/'); await until(g, MAP)
        await b.close()
    assert not errors, errors
    print('PASS e2e_siap')


if __name__ == '__main__':
    with Server(8904) as srv: seed(srv); asyncio.run(run(srv))
