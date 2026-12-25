"""E2E: admin imports instruments from the owner's Excel layouts and sets crack limits; a member reads them on the map,
gets the crack warning, saves offline and online; the Data page shows and exports them (demo api)."""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8827
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
FIX = os.path.join(ROOT, 'tests', 'fixtures')


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL); errors = []
        ctx = await b.new_context(viewport={'width': 1100, 'height': 1000}, accept_downloads=True)
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL + '#/masuk-admin')
        await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.click('[data-act=login]')
        await pg.wait_for_function("location.hash === '#/admin'")
        await pg.click('.side >> text=Instrumen')
        await pg.wait_for_selector('text=Belum ada instrumen')

        # import: a wrong file is refused; the crack and GWL files land with their history
        await pg.click('summary:has-text("Impor dari Excel")'); await pg.set_input_files('#imp-file', os.path.join(FIX, 'mini-design.dxf'))
        await pg.wait_for_selector('#imp-sum .msg')
        for f, expect in [('mini-crack.xlsx', 'Crack meter: 1 instrumen (CM_P6_01), 2 bacaan'), ('mini-gwl.xlsx', 'GWL piezometer: 1 instrumen (NGP_25_07), 2 bacaan, 1 hari curah hujan')]:
            if await pg.is_hidden('#imp-sum'): await pg.click('summary:has-text("Impor dari Excel")')
            await pg.set_input_files('#imp-file', os.path.join(FIX, f))
            await pg.wait_for_selector(f'#imp-sum >> text={expect}')
            await pg.click('[data-act=inst-import]')
            await pg.wait_for_selector(f'th >> text={f.split("-")[1] == "crack.xlsx" and "CM_P6_01" or "NGP_25_07"}')
        # crack limits: waspada, siaga, awas
        await pg.fill('[data-lim=rate][data-id=CM_P6_01]', '1; 2,5; 5'); await pg.fill('[data-lim=total][data-id=CM_P6_01]', '10; 20; 30')
        await pg.click('[data-act=inst-lim][data-id=CM_P6_01]')
        await pg.wait_for_selector('#toast >> text=Batas CM_P6_01 disimpan')
        # the member may read and fill both
        await pg.evaluate("""(async () => { const api = window.__memoryApi; const m = (await api.codes()).find(c => c.code === 'GAM-7K3P-Q9XD').member_id;
          for (const t of ['crack', 'gwl']) await api.setPermission(m, t, true, true); })()""")
        assert await pg.input_value('[data-lim=rate][data-id=CM_P6_01]') == '1; 2,5; 5'
        await pg.click('#logout'); await pg.click('[data-ask=yes]'); await pg.wait_for_selector('#code')
        await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getSource('inst')")
        assert await pg.evaluate("window.__map.getSource('inst').getData().then(d => d.features.length)") == 2

        # Lapisan > Instrumen: own tab, a kind switched off on its own, search, open and fly
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=inst]'); await pg.wait_for_selector('#sheet >> text=CM_P6_01')
        assert await pg.locator('#sheet .inst-kind').count() == 2, 'only the kinds this member may see'
        await pg.click('[data-act=inst-vis][data-kind=gwl]')
        await pg.wait_for_function("JSON.stringify(window.__map.getFilter('inst')).includes('gwl')")
        await pg.click('[data-act=inst-vis][data-kind=gwl]')
        await pg.wait_for_function("!JSON.stringify(window.__map.getFilter('inst')).includes('gwl')")
        await pg.fill('#list-q', 'cm_'); assert await pg.is_hidden('#sheet li[data-id=NGP_25_07]') and await pg.is_visible('#sheet li[data-id=CM_P6_01]')
        await pg.screenshot(path='/tmp/inst-tab.png')
        await pg.click('#sheet li[data-id=CM_P6_01] [data-act=inst-open]'); await pg.wait_for_selector('#sheet form.reading'); await pg.click('[data-act=close]')
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=inst]'); await pg.click('#sheet li[data-id=CM_P6_01] b')
        await pg.wait_for_function("(() => { const p = window.__fromUtm(577000, 129300), c = window.__map.getCenter(); return Math.abs(c.lng - p.lon) < 1e-4 && Math.abs(c.lat - p.lat) < 1e-4; })()")
        await pg.wait_for_timeout(800)

        # tap the crack meter: last reading, then a new one that crosses "Awas" (laju 9,5 cm/hari)
        await pg.evaluate("new Promise(r => { const p = window.__fromUtm(577000, 129300); window.__map.once('moveend', r); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); })")
        await pg.wait_for_timeout(500)
        xy = await pg.evaluate("(() => { const p = window.__fromUtm(577000, 129300), s = window.__map.project([p.lon, p.lat]), r = document.querySelector('#map').getBoundingClientRect(); return [r.left + s.x, r.top + s.y]; })()")
        await pg.mouse.click(xy[0], xy[1])
        await pg.wait_for_selector('#sheet >> text=Bacaan terakhir 9 Okt')
        last = lambda: pg.evaluate("Object.fromEntries([...document.querySelectorAll('#sheet dl.cells > div')].map((d) => [d.children[0].textContent, d.children[1].textContent]))")
        got = await last(); assert got['H total'] == '13,9 cm' and got['V total'] == '13,2 cm' and got['Status'], got
        # read either way: the total gives the movement since the last reading, the movement gives the total
        val = lambda *ids: pg.evaluate("(ids) => ids.map((i) => document.getElementById(i).value)", list(ids))
        await pg.fill('#rd-date', '2026-10-10'); assert await pg.inner_text('#rd-since') == 'Harian, sejak 9 Okt'
        await pg.fill('#rd-dh', '0,6'); await pg.fill('#rd-v', '13,5'); assert await val('rd-h', 'rd-dv') == ['14,5', '0,3'], await val('rd-h', 'rd-dv')
        # it turns out to be the 14th: days were skipped, the total stays and the rate is spread over them
        await pg.fill('#rd-h', '15,9'); await pg.fill('#rd-v', '13,2'); await pg.fill('#rd-date', '2026-10-14')
        assert await pg.inner_text('#rd-since') == 'Gerak 5 hari, sejak 9 Okt' and await val('rd-h', 'rd-v', 'rd-dh', 'rd-dv') == ['15,9', '13,2', '2', '0'], await val('rd-h', 'rd-v', 'rd-dh', 'rd-dv')
        assert 'Laju 0,40 cm/hari (rata-rata 5 hari), total displacement 20,67 cm' in await pg.inner_text('#rd-calc'), await pg.inner_text('#rd-calc')
        await pg.fill('#rd-date', '2026-10-09'); assert await val('rd-h', 'rd-dh') == ['13,9', '7,6']  # a day that has a reading shows that reading
        await pg.fill('#rd-date', '2026-10-08'); assert await pg.is_hidden('#rd-day')  # the first one has nothing before it
        await pg.fill('#rd-date', '2026-10-10'); assert await val('rd-h', 'rd-dh') == ['', '']
        await pg.fill('#rd-dh', '6,1'); await pg.fill('#rd-dv', '7.3'); assert await val('rd-h', 'rd-v') == ['20', '20,5']
        await pg.wait_for_selector('#rd-calc >> text=Awas')
        await pg.evaluate("window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true })")
        await pg.click('[data-act=rd-save]')
        await pg.wait_for_function("window.__toasts.includes('CM_P6_01: Awas')", timeout=10000)
        color = await pg.evaluate("window.__map.getSource('inst').getData().then(d => d.features.find(f => f.properties.iid === 'CM_P6_01').properties.color)")
        assert color == '#dc2626', color

        # a wrong number of an earlier day: picked from the history, replaced, then the new day deleted again
        await pg.click('#sheet summary:has-text("Riwayat bacaan (3)")'); await pg.click('#sheet .hist [data-act=rd-pick][data-date="2026-10-09"]')
        assert await pg.input_value('#rd-date') == '2026-10-09' and await pg.input_value('#rd-h') == '13,9' and '9 Okt' in await pg.inner_text('[data-act=rd-save]')
        await pg.fill('#rd-h', '14,4'); await pg.click('[data-act=rd-save]'); await pg.click('#sheet summary:has-text("Riwayat bacaan (3)")'); await pg.wait_for_selector('#sheet .hist >> text=H 14,4, V 13,2 cm')
        await pg.click('#sheet .hist [data-act=rd-del][data-date="2026-10-10"]'); await pg.click('[data-ask=yes]'); await pg.wait_for_selector('#sheet >> text=Bacaan terakhir 9 Okt')
        await pg.wait_for_function("window.__memoryApi.readings().then((rs) => JSON.stringify(rs.filter((r) => r.instrument_id === 'CM_P6_01' && r.date >= '2026-10-09').map((r) => [r.date, r.vals.h])) === '[[\"2026-10-09\",14.4]]')")
        await pg.fill('#rd-date', '2026-10-10'); await pg.fill('#rd-h', '20'); await pg.fill('#rd-v', '20,5'); await pg.click('[data-act=rd-save]'); await pg.wait_for_selector('#sheet dl.cells >> text=Awas')

        # the member puts in a new crack meter himself: next ID offered, warning limits taken from the one in the same pit
        await pg.click('#sheet [data-act=close]'); await pg.wait_for_timeout(300); await pg.click('[data-act=plus]'); await pg.click('.tile[data-type=crack]'); await pg.wait_for_selector('#fr-h')
        assert await pg.locator('.tile[data-type=drainhole]').count() == 0
        await pg.click('[data-act=save]'); await pg.wait_for_selector('#name-msg >> text=Isi ID instrumennya')
        await pg.select_option('#pit', await pg.evaluate("window.__memoryApi.instruments().then((l) => l.find((i) => i.id === 'CM_P6_01').pit)")); await pg.click('[data-act=id-next]'); assert await pg.input_value('#name') == 'CM_P6_02'
        assert 'mengikuti CM_P6_01' in await pg.inner_text('#lim-hint'), await pg.inner_text('#lim-hint')
        await pg.fill('#fr-h', '2'); await pg.click('[data-act=save]'); await pg.wait_for_selector('#toast.show >> text=Isi juga Vertikal')  # half a reading is asked for, not guessed
        await pg.fill('#fr-v', '1,5'); await pg.fill('#name', 'cm_p6_01'); await pg.click('[data-act=save]'); await pg.wait_for_selector('#name-msg >> text=CM_P6_01 sudah ada')
        await pg.fill('#name', 'CM_P6_02'); await pg.click('[data-act=save]'); await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_function("window.__memoryApi.instruments().then((l) => JSON.stringify(l.find((i) => i.id === 'CM_P6_02')?.limits) === JSON.stringify(l.find((i) => i.id === 'CM_P6_01').limits))")
        assert await pg.evaluate("window.__memoryApi.readings().then((rs) => rs.find((r) => r.instrument_id === 'CM_P6_02').vals)") == {'h': 2, 'v': 1.5}
        # put down in the wrong place: its maker deletes it again (nobody else has read it)
        await pg.goto(URL + '#/catat?iid=CM_P6_02'); await pg.click('[data-act=remove]'); await pg.click('[data-ask=yes]'); await pg.wait_for_function("window.__memoryApi.instruments().then((l) => !l.some((i) => i.id === 'CM_P6_02'))")
        await pg.goto(URL + '#/peta'); await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getSource('inst')")

        # a crack meter without limits never says Normal
        await pg.evaluate("window.__memoryApi.addInstrument({ id: 'CM_LAIN', kind: 'crack', pit: 'Utara', e: 577010, n: 129300 }).then(() => window.__memoryApi.saveReadings([{ instrument_id: 'CM_LAIN', date: '2026-10-09', vals: { h: 90, v: 90 } }]))")
        await pg.reload(); await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getSource('inst')")
        await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=inst]'); await pg.click('#sheet li[data-id=CM_LAIN] [data-act=inst-open]'); await pg.wait_for_selector('#sheet dl.cells >> text=Batas belum diisi')
        await pg.evaluate("window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true })")

        # offline: the GWL reading waits on the phone, then reaches the server
        await pg.click('#sheet [data-act=close]'); await pg.wait_for_timeout(400)
        await pg.evaluate("window.__memoryApi.offline = true")
        await pg.evaluate("new Promise(r => { const p = window.__fromUtm(576800, 129200); window.__map.once('moveend', r); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); })")
        await pg.wait_for_timeout(500)
        xy = await pg.evaluate("(() => { const p = window.__fromUtm(576800, 129200), s = window.__map.project([p.lon, p.lat]), r = document.querySelector('#map').getBoundingClientRect(); return [r.left + s.x, r.top + s.y]; })()")
        await pg.mouse.click(xy[0], xy[1])
        await pg.wait_for_selector('#sheet >> text=NGP_25_07')
        await pg.fill('#rd-date', '2025-05-30'); await pg.fill('#rd-depth', '24.79')
        await pg.wait_for_selector('#rd-calc >> text=Muka air 109,90 mdpl')
        await pg.click('[data-act=rd-save]')
        await pg.wait_for_function("window.__toasts.some(t => t.includes('Bacaan tersimpan'))", timeout=10000); assert await pg.evaluate("document.body.classList.contains('q-wait')")
        assert await pg.evaluate("JSON.parse(localStorage.getItem('gp_readq')).length") == 1
        await pg.evaluate("window.__memoryApi.offline = false")
        await pg.evaluate("window.dispatchEvent(new Event('online'))")
        await pg.wait_for_function("JSON.parse(localStorage.getItem('gp_readq') || '[]').length === 0", timeout=10000)
        server = await pg.evaluate("window.__memoryApi.readings().then(rs => rs.filter(r => r.instrument_id === 'NGP_25_07').map(r => r.date))")
        assert server == ['2025-05-28', '2025-05-29', '2025-05-30'], server

        # Data page: crack tab, filter by ID, export in the owner's layout
        await pg.goto(URL + '#/data')
        await pg.click('[data-act=tab][data-tab=crack]')
        await pg.wait_for_selector('td >> text=Awas')
        await pg.select_option('select[data-key=id]', 'CM_P6_01')
        await pg.wait_for_selector('svg.trend')
        async with pg.expect_download() as dl:
            await pg.click('[data-act=xlsx]')
        path = await (await dl.value).path()
        names = await pg.evaluate("""async (b64) => { const wb = XLSX.read(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { type: 'array' });
          return [wb.SheetNames, XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 })[6], XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 })[9][8]]; }""", __import__('base64').b64encode(open(path, 'rb').read()).decode())
        assert names[0] == ['CM_P6_01'] and names[1][2] == 'Horizontal' and names[2] == 'Awas', names
        await b.close()
    assert not errors, errors
    print('E2E INSTRUMEN PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try: asyncio.run(run())
    finally:
        if srv: srv.terminate()
