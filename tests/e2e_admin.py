"""E2E: admin members, codes, permissions, revoke, history restore, guest view-only (demo api)."""
import asyncio, os, re, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8812
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
FIX = os.path.join(ROOT, 'tests', 'fixtures')


async def phone(b, errors):  # the admin is in the field too: every page fits a small phone, also with the tables of a workbook on it
    ctx = await b.new_context(viewport={'width': 320, 'height': 640}, is_mobile=True, has_touch=True)
    pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    async def fits(where): w = await pg.evaluate('[innerWidth, document.documentElement.scrollWidth]'); assert w == [320, 320], (where, w)
    await pg.goto(URL + '#/masuk-admin'); await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.press('#pw', 'Enter'); await pg.wait_for_function("window.__map && window.__map.loaded()")
    await pg.evaluate("location.hash = '#/admin/instrumen'"); await pg.wait_for_selector('#imp-file', state='attached')
    async with pg.expect_file_chooser() as fc: await pg.tap('label:has(#imp-file)')
    await (await fc.value).set_files([os.path.join(FIX, f) for f in ('mini-crack.xlsx', 'mini-gwl.xlsx')]); await pg.wait_for_selector('[data-book="1"]'); await fits('workbooks')
    await pg.select_option('[data-book="0"] select', 'Utara'); await pg.tap('[data-act=inst-import]'); await pg.wait_for_selector('#toast.show >> text=Tersimpan'); await pg.wait_for_timeout(500)
    for h in ('#/admin', '#/admin/jenis', '#/admin/peta', '#/admin/instrumen', '#/admin/riwayat', '#/data', '#/kirim', '#/pembaruan', '#/live', '#/peta'):
        await pg.evaluate('(h) => { location.hash = h; }', h); await pg.wait_for_timeout(600); await fits(h)
        for i in range(await pg.locator('[data-act=tab]').count() if h == '#/data' else 0): await pg.locator('[data-act=tab]').nth(i).tap(); await pg.wait_for_timeout(500); await fits(f'{h} tab {i}')
    await ctx.close()


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True)
        errors = []
        adm = await ctx.new_page(); adm.on('pageerror', lambda e: errors.append(str(e))); adm.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await adm.goto(URL + '#/masuk-admin')
        await adm.fill('#email', 'admin@demo'); await adm.fill('#pw', 'demo'); await adm.press('#pw', 'Enter')
        await adm.wait_for_selector('h1:has-text("Anggota")')
        await adm.fill('#new-name', 'Anggota Baru'); await adm.select_option('#new-role', 'anggota'); await adm.select_option('#new-pit', 'Utara')
        await adm.click('text=Tambah anggota')
        row = adm.locator('.mem', has_text='Anggota Baru'); on = row.locator('.m-code .code:not(.off)')
        await row.locator('text=Buat kode').click(); await adm.wait_for_selector('#ask-in'); await adm.click('[data-ask=yes]')  # left empty: a random code
        await on.wait_for(); assert await row.locator('text=Buat kode').count() == 0  # one active code per member
        first = await on.inner_text(); assert re.fullmatch(rf'GAM-[{ALPH}]{{4}}-[{ALPH}]{{4}}', first), first
        await row.locator('[data-act=row-open]').click(); await row.locator('text=Ganti kode').click()
        await adm.click('[data-ask=yes]'); await adm.wait_for_selector('#ask-in'); await adm.click('[data-ask=yes]')
        await adm.wait_for_function("document.querySelectorAll('.mem .m-code .code.off').length === 1")
        assert await on.count() == 1; code = await on.inner_text(); assert code != first and re.fullmatch(rf'GAM-[{ALPH}]{{4}}-[{ALPH}]{{4}}', code), code
        await adm.goto(URL + '#/admin/jenis')
        await adm.wait_for_selector('h1:has-text("Jenis dan izin")')
        await adm.check('input[data-type="rockmass"][data-name="Anggota Baru"]')
        await adm.wait_for_selector('#toast.show >> text=izin dinyalakan')
        # member sees Rock mass
        mem = await ctx.new_page(); mem.on('pageerror', lambda e: errors.append(str(e)))
        await mem.goto(URL); await mem.fill('#code', code); await mem.click('[data-act=redeem]')
        await mem.wait_for_function("location.hash === '#/peta'"); await mem.goto(URL + '#/catat')
        await mem.wait_for_selector('#note')
        assert 'Rock mass' in await mem.inner_text('#type')
        # member records then deletes a point; admin restores it
        await mem.select_option('#type', 'pengamatan'); await mem.fill('#e', '576861.4'); await mem.fill('#n', '129615.0')
        await mem.click('[data-act=save]'); await mem.wait_for_function("window.__memoryApi.features().then((f) => f.length === 1)")
        fid = await mem.evaluate("window.__memoryApi.features().then((f) => f[0].id)")
        await mem.goto(URL + f'#/catat?id={fid}'); await mem.click('[data-act=remove]'); await mem.click('[data-ask=yes]')
        await mem.wait_for_function("window.__memoryApi.features().then((f) => f.length === 0)")
        await adm.goto(URL + '#/admin/riwayat'); await adm.wait_for_selector('text=P-01')
        await adm.click('[data-act=restore]'); await adm.wait_for_timeout(200)
        await mem.reload(); await mem.goto(URL + '#/data'); await mem.wait_for_selector('#rows >> text=P-01')
        # code switched off while the app is open: the next upload is refused, the person is told, the data waits on the phone
        await adm.goto(URL + '#/admin'); await row.locator('[data-act=row-open]').click(); await row.locator('text=Nonaktifkan').click(); await adm.click('[data-ask=yes]')
        await adm.wait_for_function("document.querySelectorAll('.mem .m-code .code.off').length === 2")
        await mem.goto(URL + '#/catat'); await mem.wait_for_selector('#note'); await mem.wait_for_timeout(3100)
        await mem.fill('#e', '576861.4'); await mem.fill('#n', '129615.0'); await mem.click('[data-act=save]')
        await mem.wait_for_selector('#code'); assert 'tetap aman di HP' in await mem.inner_text('#view'), await mem.inner_text('#view')
        assert await mem.evaluate("JSON.parse(localStorage.gp_outbox).length") == 1
        async with adm.expect_download() as dl:
            await adm.click('[data-act=backup]')
        assert (await dl.value).suggested_filename.startswith('cadangan-')
        # guest: view only
        gst = await ctx.new_page(); gst.on('pageerror', lambda e: errors.append(str(e)))
        await gst.goto(URL + '#/kode'); await gst.fill('#code', 'GAM-TAMU-2345'); await gst.click('[data-act=redeem]')
        await gst.wait_for_timeout(300)
        await gst.goto(URL + '#/catat'); await gst.wait_for_selector('text=Akun ini hanya untuk melihat data')
        await phone(b, errors)
        await b.close()
    assert not errors, errors
    print('E2E ADMIN PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
