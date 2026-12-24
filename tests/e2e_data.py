"""E2E: office browses and exports points (demo api)."""
import asyncio, io, os, subprocess, sys, time
import openpyxl
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8814
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']); errors = []
        ctx = await b.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True)
        a = await ctx.new_page(); a.on('pageerror', lambda e: errors.append(str(e)))
        await a.goto(URL); await a.fill('#code', 'GAM-7K3P-Q9XD'); await a.click('[data-act=redeem]'); await a.wait_for_function("location.hash === '#/peta'")
        for pit in ('Utara', 'Selatan'):
            await a.goto(URL + '#/catat'); await a.wait_for_selector('#note')
            await a.select_option('#type', 'failure'); await a.select_option('#pit', pit); await a.select_option('[data-attr=jenis]', 'Rockfall')
            await a.fill('#e', '576861.4'); await a.fill('#n', '129615.0'); await a.click('[data-act=save]'); await a.wait_for_function("location.hash === '#/peta'")
        k = await ctx.new_page(); k.on('pageerror', lambda e: errors.append(str(e)))
        await k.goto(URL + '#/kode'); await k.fill('#code', 'GAM-KNTR-2222'); await k.click('[data-act=redeem]')
        await k.wait_for_selector('h1:has-text("Data lapangan")')
        await k.wait_for_function("document.querySelectorAll('#rows tr').length === 2")
        await k.select_option('#f-pit', 'Selatan')
        await k.wait_for_function("document.querySelectorAll('#rows tr').length === 1")
        async with k.expect_download() as dl:
            await k.click('[data-act=xlsx]')
        d = await dl.value
        path = os.path.join('/tmp', d.suggested_filename); await d.save_as(path)
        wb = openpyxl.load_workbook(path)
        assert 'Lokasi failure' in wb.sheetnames, wb.sheetnames
        ws = wb['Lokasi failure']; assert ws.max_row == 2, ws.max_row  # header + one Selatan row
        got = dict(zip([c.value for c in ws[1]], [c.value for c in ws[2]])); assert got['Jenis'] == 'Lokasi failure' and got['Jenis failure'] == 'Rockfall' and got['Pit'] == 'Selatan', got
        # an office account only looks: no form, no waiting data; the point opens on the map
        assert await k.is_hidden('#status') and 'Status kirim' not in await k.inner_text('#nav')
        await k.click('#rows tr'); await k.wait_for_function("location.hash === '#/peta' && document.querySelector('#cc-en')?.textContent.includes('576861')")
        assert await k.locator('[data-act=pin], [data-act=plus]').count() == 0
        await b.close()
    assert not errors, errors
    print('E2E DATA PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
