"""E2E: member signs in with a code and records points (demo api). Run: python3 tests/e2e_member.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8811
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
E_EXPECT, N_EXPECT = '566758.9', '93955.8'  # proj4 for lat 0.85, lon 117.6


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        errors = []
        ctx = await b.new_context(viewport={'width': 412, 'height': 915}, geolocation={'latitude': 0.85, 'longitude': 117.6, 'accuracy': 4}, permissions=['geolocation'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL)
        await pg.wait_for_selector('text=Masuk dengan kode tim')
        await pg.fill('#code', 'GAM-AAAA-AAAA'); await pg.click('text=Hubungkan')
        await pg.wait_for_selector('text=Kode tidak dikenal')
        await pg.fill('#code', 'gam 7k3p q9xd'); await pg.fill('#devname', 'HP uji')
        await pg.click('text=Hubungkan')
        await pg.wait_for_function("location.hash === '#/peta'"); await pg.goto(URL + '#/catat')
        await pg.wait_for_selector('text=Catat titik')
        types = await pg.inner_text('#type')
        assert 'Lokasi failure' in types and 'Rock mass' not in types, types
        await pg.select_option('#type', 'failure'); await pg.select_option('#pit', 'Utara')
        await pg.click('text=Ambil lokasi')
        await pg.wait_for_function("document.querySelector('#e').value !== ''")
        assert await pg.input_value('#e') == E_EXPECT and await pg.input_value('#n') == N_EXPECT, (await pg.input_value('#e'), await pg.input_value('#n'))
        for _ in range(2):
            await pg.click('text=Simpan titik')
            await pg.wait_for_selector('text=Titik saya')
            await pg.click('text=Catat titik baru')
            await pg.select_option('#type', 'failure'); await pg.select_option('#pit', 'Utara'); await pg.click('text=Ambil lokasi')
            await pg.wait_for_function("document.querySelector('#e').value !== ''")
        await pg.goto(URL + '#/titik')
        await pg.wait_for_selector('text=F-02')
        lst = await pg.inner_text('#list')
        assert 'F-01' in lst and 'F-02' in lst and 'Belum terkirim' not in lst, lst
        # offline: saved locally, sent later
        await pg.evaluate('window.__memoryApi.offline = true')
        await pg.goto(URL + '#/catat'); await pg.select_option('#type', 'pengamatan'); await pg.select_option('#pit', 'Utara')
        await pg.fill('#e', '576861.4'); await pg.fill('#n', '129615.0'); await pg.fill('#note', 'retakan crest')
        await pg.click('text=Simpan titik')
        await pg.wait_for_selector('text=Belum terkirim')
        await pg.evaluate('window.__memoryApi.offline = false')
        await pg.click('text=Kirim sekarang')
        await pg.wait_for_selector('text=P-01')
        assert 'Belum terkirim' not in await pg.inner_text('#list')
        # GPS refused: manual entry still works
        ctx2 = await b.new_context(viewport={'width': 412, 'height': 915})
        pg2 = await ctx2.new_page(); pg2.on('pageerror', lambda e: errors.append(str(e)))
        await pg2.goto(URL); await pg2.fill('#code', 'GAM-7K3P-Q9XD'); await pg2.click('text=Hubungkan')
        await pg2.wait_for_function("location.hash === '#/peta'"); await pg2.goto(URL + '#/catat')
        await pg2.wait_for_selector('text=Catat titik')
        await pg2.click('text=Ambil lokasi')
        await pg2.wait_for_selector('text=GPS tidak tersedia, isi E dan N manual', timeout=15000)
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
