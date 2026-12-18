"""E2E: admin members, codes, permissions, revoke, history restore, guest view-only (demo api)."""
import asyncio, os, re, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8812
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True)
        errors = []
        adm = await ctx.new_page(); adm.on('pageerror', lambda e: errors.append(str(e))); adm.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await adm.goto(URL + '#/masuk-admin')
        await adm.fill('#email', 'admin@demo'); await adm.fill('#pw', 'demo'); await adm.click('[data-act=login]')
        await adm.wait_for_selector('h1:has-text("Anggota dan kode")')
        await adm.fill('#new-name', 'Anggota Baru'); await adm.select_option('#new-role', 'anggota'); await adm.select_option('#new-pit', 'Utara')
        await adm.click('text=Tambah anggota')
        row = adm.locator('tr', has_text='Anggota Baru')
        await row.locator('text=Buat kode').click()
        await adm.wait_for_function("[...document.querySelectorAll('tr')].some(r => r.textContent.includes('Anggota Baru') && /GAM-[A-Z0-9]{4}-[A-Z0-9]{4}/.test(r.textContent))")
        assert await row.locator('text=Buat kode').count() == 0  # one active code per member
        first = re.search(r'GAM-[A-Z0-9]{4}-[A-Z0-9]{4}', await row.inner_text()).group(0)
        await row.locator('text=Ganti kode').click()
        await adm.wait_for_function("[...document.querySelectorAll('tr')].some(r => r.textContent.includes('Anggota Baru') && r.querySelectorAll('.code-line').length === 2)")
        assert await row.locator('.code-line:has(.tag.ok)').count() == 1
        code = await row.locator('.code-line:has(.tag.ok) .mono').inner_text()
        assert code != first
        assert re.fullmatch(rf'GAM-[{ALPH}]{{4}}-[{ALPH}]{{4}}', code), code
        await adm.goto(URL + '#/admin/jenis')
        await adm.wait_for_selector('h1:has-text("Jenis titik dan garis")')
        await adm.check('input[data-type="rockmass"][data-name="Anggota Baru"]')
        await adm.wait_for_timeout(200)
        # member sees Rock mass
        mem = await ctx.new_page(); mem.on('pageerror', lambda e: errors.append(str(e)))
        await mem.goto(URL); await mem.fill('#code', code); await mem.click('text=Hubungkan')
        await mem.wait_for_function("location.hash === '#/peta'"); await mem.goto(URL + '#/catat')
        await mem.wait_for_selector('text=Catat titik')
        assert 'Rock mass' in await mem.inner_text('#type')
        # member records then deletes a point; admin restores it
        await mem.select_option('#type', 'pengamatan'); await mem.fill('#e', '576861.4'); await mem.fill('#n', '129615.0')
        await mem.click('text=Simpan titik'); await mem.wait_for_selector('text=P-01')
        mem.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await mem.click('[data-act="del"]'); await mem.wait_for_selector('text=Belum ada titik')
        await adm.goto(URL + '#/admin/riwayat'); await adm.wait_for_selector('text=P-01')
        await adm.click('[data-act=restore]'); await adm.wait_for_timeout(200)
        await mem.reload(); await mem.goto(URL + '#/titik'); await mem.wait_for_selector('text=P-01')
        # revoke: next upload is refused, data stays queued
        await adm.goto(URL + '#/admin'); await adm.wait_for_selector('text=Anggota Baru')
        await adm.locator('tr', has_text='Anggota Baru').locator('text=Nonaktifkan').click()
        await adm.wait_for_selector('span.tag.bad:has-text("Nonaktif")')
        await mem.goto(URL + '#/catat'); await mem.wait_for_selector('#type')
        await mem.fill('#e', '576861.4'); await mem.fill('#n', '129615.0'); await mem.click('text=Simpan titik')
        await mem.wait_for_selector('text=Kode dinonaktifkan admin')
        assert 'Belum terkirim' in await mem.inner_text('#list')
        async with adm.expect_download() as dl:
            await adm.click('[data-act=backup]')
        assert (await dl.value).suggested_filename.startswith('cadangan-')
        # guest: view only
        gst = await ctx.new_page(); gst.on('pageerror', lambda e: errors.append(str(e)))
        await gst.goto(URL + '#/kode'); await gst.fill('#code', 'GAM-TAMU-2345'); await gst.click('text=Hubungkan')
        await gst.wait_for_timeout(300)
        await gst.goto(URL + '#/catat'); await gst.wait_for_selector('text=Akun ini hanya untuk melihat data')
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
