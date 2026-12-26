"""E2E: member signs in with a code and records points (demo api). Run: python3 tests/e2e_member.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8811
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
E_EXPECT, N_EXPECT = '566758,9', '93955,8'  # proj4 for lat 0.85, lon 117.6


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        errors = []
        ctx = await b.new_context(viewport={'width': 412, 'height': 915}, geolocation={'latitude': 0.85, 'longitude': 117.6, 'accuracy': 4}, permissions=['geolocation'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL)
        await pg.wait_for_selector('#code')
        await pg.fill('#code', 'GAM-AAAA-AAAA'); await pg.click('[data-act=redeem]')
        await pg.wait_for_selector('text=tidak dikenal')
        await pg.fill('#devname', 'HP uji'); await pg.fill('#code', 'gam 7k3p q9xd'); await pg.press('#code', 'Enter')  # on a phone the keyboard lies over the button
        on_map = lambda: pg.wait_for_function("location.hash === '#/peta'")
        rows = lambda: pg.evaluate("window.__memoryApi.features().then((fs) => fs.map((f) => [f.name, f.type_code, f.pit, f.note, f.z, ...f.geom.coordinates, f.attrs]))")
        async def form(hash_='#/catat'):
            await pg.goto(URL + '#/peta'); await pg.wait_for_selector('[data-act=plus]'); await pg.goto(URL + hash_); await pg.wait_for_selector('#note')
        await on_map(); await form()
        types = await pg.inner_text('#type')
        assert 'Lokasi failure' in types and 'Rock mass' not in types and 'GWL' not in types, types
        await pg.select_option('#type', 'failure'); await pg.select_option('#pit', 'Selatan')
        await pg.click('text=Ambil lokasi')
        await pg.wait_for_function("document.querySelector('#e').value !== ''")
        assert await pg.input_value('#e') == E_EXPECT and await pg.input_value('#n') == N_EXPECT, (await pg.input_value('#e'), await pg.input_value('#n'))
        assert '±4 m' in await pg.inner_text('#gps-msg')
        await pg.click('[data-act=save]'); await on_map()
        # the next one starts with the type and pit of the last; a typed coordinate with a slip is refused, not saved
        await form()
        assert [await pg.input_value('#type'), await pg.input_value('#pit')] == ['failure', 'Selatan']
        await pg.fill('#e', '57686'); await pg.fill('#n', '129615'); await pg.click('[data-act=save]')
        await pg.wait_for_selector('#toast.show >> text=Easting harus 6 angka'); assert '#/catat' in await pg.evaluate('location.hash')
        await pg.fill('#e', '576.861,4'); await pg.fill('#name', 'Longsor jalan'); await pg.select_option('#pit', 'Utara'); await pg.fill('#z', '84,25'); await pg.click('[data-act=save]'); await on_map()
        await pg.wait_for_function("window.__memoryApi.features().then((f) => f.length === 2)")
        got = await rows(); assert got[0][:3] == ['F-01', 'failure', 'Selatan'] and got[1][:7] == ['Longsor jalan', 'failure', 'Utara', '', 84.25, 576861.4, 129615], got

        # it was a tension crack in the other pit, two metres to the east: put right by the one who made it
        fid = await pg.evaluate("window.__memoryApi.features().then((f) => f[0].id)")
        await form(f'#/catat?id={fid}'); assert await pg.input_value('#e') == E_EXPECT
        await pg.select_option('#type', 'tension_crack'); await pg.fill('[data-attr=bukaan]', '12,5'); await pg.select_option('#pit', 'Utara'); await pg.fill('#e', '566760,9'); await pg.fill('#note', 'salah jenis')
        await pg.click('[data-act=save]'); await on_map()
        await pg.wait_for_function("window.__memoryApi.features().then((f) => f[0].type_code === 'tension_crack')")
        r = (await rows())[0]; assert r[:4] == ['T-01', 'tension_crack', 'Utara', 'salah jenis'] and r[5] == 566760.9 and r[7] == {'bukaan': 12.5}, r

        # no signal: saved here, corrected and deleted here, sent later
        await pg.evaluate('window.__memoryApi.offline = true')
        await form(); await pg.select_option('#type', 'pengamatan'); await pg.fill('#e', '576861.4'); await pg.fill('#n', '129615.0'); await pg.fill('#note', 'retakan crest')
        await pg.click('[data-act=save]'); await on_map()
        await form(); await pg.fill('#e', '576861.4'); await pg.fill('#n', '129615.0'); await pg.fill('#note', 'salah tekan'); await pg.click('[data-act=save]'); await on_map()
        assert await pg.evaluate("document.body.classList.contains('q-wait')")  # the dot on the menu button
        await pg.click('.corner'); await pg.wait_for_selector('#q', state='visible'); assert (await pg.inner_text('#q')).split() == ['2', 'belum', 'terkirim'], await pg.inner_text('#q')
        wrong = await pg.evaluate("JSON.parse(localStorage.gp_outbox).find((f) => f.note === 'salah tekan').id")
        await form(f'#/catat?id={wrong}'); await pg.click('[data-act=remove]'); await pg.click('[data-ask=yes]'); await on_map()
        await pg.click('.corner'); await pg.click('#nav >> text=Status kirim'); await pg.wait_for_selector('text=Belum terkirim'); assert 'retakan crest' in await pg.inner_text('#list')
        await pg.click('[data-act=sync-now]'); await pg.wait_for_selector('#toast.show >> text=Sinyal belum cukup'); assert 'Belum terkirim' in await pg.inner_text('#list')
        await pg.evaluate('window.__memoryApi.offline = false')
        await pg.click('[data-act=sync-now]')
        await pg.wait_for_selector('.log >> text=P-01'); await pg.wait_for_selector('#toast.show >> text=2 data terkirim')
        assert 'Belum terkirim' not in await pg.inner_text('#list') and 'salah tekan' not in str(await rows()), await rows()
        # the history: today, newest first, new or changed, with the time it arrived
        log = await pg.evaluate("[...document.querySelectorAll('.log li')].map((l) => [l.querySelector('time').textContent, l.querySelector('b').textContent, l.querySelector('small').textContent])")
        assert [x[1:] for x in log] == [['P-02', 'Pengamatan, Utara, Dihapus'], ['P-01', 'Pengamatan, Utara, Baru'], ['T-01', 'Tension crack, Utara, Diubah'], ['Longsor jalan', 'Lokasi failure, Utara, Baru'], ['F-01', 'Lokasi failure, Selatan, Baru']], log
        assert all(len(x[0]) == 5 for x in log) and await pg.is_visible('h3 >> text=Hari ini') and 'Sinkron terakhir hari ini pukul' in await pg.inner_text('.lead')
        assert not await pg.evaluate("document.body.classList.contains('q-wait')") and await pg.locator('#q:not([hidden])').count() == 0

        # the menu: the table with its exports, and signing out
        await pg.click('#back'); await on_map(); await pg.click('.corner'); await pg.click('#nav >> text=Data'); await pg.wait_for_selector('#rows >> text=Longsor jalan')
        async with pg.expect_download() as d: await pg.click('[data-act=xlsx]')
        assert (await d.value).suggested_filename.startswith('Data_lapangan_titik_')
        await pg.click('#rows >> text=Longsor jalan'); await on_map(); await pg.wait_for_function("document.querySelector('#cc-en')?.textContent.includes('576861')")
        await pg.click('.corner'); await pg.click('#logout'); await pg.click('[data-ask=no]'); assert '#/peta' in await pg.evaluate('location.hash')
        await pg.click('.corner'); await pg.click('#logout'); await pg.click('[data-ask=yes]'); await pg.wait_for_selector('#code')
        # GPS refused: manual entry still works
        ctx2 = await b.new_context(viewport={'width': 412, 'height': 915})
        pg2 = await ctx2.new_page(); pg2.on('pageerror', lambda e: errors.append(str(e)))
        await pg2.goto(URL); await pg2.fill('#code', 'GAM-7K3P-Q9XD'); await pg2.click('[data-act=redeem]')
        await pg2.wait_for_function("location.hash === '#/peta'"); await pg2.goto(URL + '#/catat')
        await pg2.wait_for_selector('#note')
        await pg2.click('text=Ambil lokasi')
        await pg2.wait_for_selector('text=Izin lokasi ditolak. Isi E dan N manual', timeout=15000)
        await b.close()
    assert not errors, errors
    print('E2E MEMBER PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
