"""E2E: admin gives a guest an easy code of their own choosing; the guest types it in any case/spacing (demo api)."""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8825
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(); errors = []
        pg = await (await b.new_context(viewport={'width': 1100, 'height': 900})).new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        answers = ['ab', 'Tes', 'rahasia']  # first too short, then a short username, then its password
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept(answers.pop(0) if d.type == 'prompt' else None)))
        await pg.goto(URL + '#/masuk-admin')
        await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.click('[data-act=login]')
        await pg.wait_for_function("location.hash === '#/admin'")
        await pg.fill('#new-name', 'Tamu Survey'); await pg.select_option('#new-role', 'tamu'); await pg.click('[data-act=add]')
        row = pg.locator('tr', has_text='Tamu Survey')
        await row.locator('[data-act=issue]').click()
        await pg.wait_for_selector('#toast >> text=minimal 3')
        await row.locator('[data-act=issue]').click()
        await pg.wait_for_selector('#toast >> text=Kode baru TES')
        assert 'TES' in await row.inner_text()
        await row.locator('[data-act=code-pw]').click(); await row.locator('text=Ganti password').wait_for()
        # delete a username (the member stays), then a whole member
        answers += ['', '']  # random codes
        await pg.fill('#new-name', 'Salah Ketik'); await pg.click('[data-act=add]')
        bad = pg.locator('tr', has_text='Salah Ketik'); await bad.locator('[data-act=issue]').click(); await bad.locator('[data-act=code-del]').click()
        await bad.locator('text=Belum ada kode').wait_for() if 'Belum ada kode' in await pg.content() else await bad.locator('[data-act=issue]').wait_for()
        await pg.screenshot(path='/tmp/anggota.png')
        await bad.locator('[data-act=member-del]').click(); await bad.wait_for(state='detached')
        await pg.click('[data-act=logout]'); await pg.wait_for_selector('#code')
        await pg.fill('#code', 'tes'); await pg.click('text=Hubungkan'); await pg.wait_for_selector('#kode-msg >> text=memakai password')
        await pg.fill('#codepw', 'salah'); await pg.click('text=Hubungkan'); await pg.wait_for_selector('#kode-msg >> text=Password salah')
        await pg.fill('#codepw', 'rahasia'); await pg.click('text=Hubungkan')
        await pg.wait_for_function("location.hash !== '#/kode' && location.hash !== '#/'")
        assert (await pg.evaluate("window.__memoryApi.me().then(m => m.role)")) == 'tamu'
        await b.close()
    assert not errors, errors
    print('E2E CUSTOM CODE PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try: asyncio.run(run())
    finally:
        if srv: srv.terminate()
