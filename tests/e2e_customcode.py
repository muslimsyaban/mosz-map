"""E2E: admin gives a guest an easy code of their own choosing; the guest types it in any case/spacing (demo api)."""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8825
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(); errors = []
        pg = await (await b.new_context(viewport={'width': 1100, 'height': 900}, permissions=['clipboard-read', 'clipboard-write'])).new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        async def answer(text): await pg.fill('#ask-in', text); await pg.click('[data-ask=yes]')
        async def new_code(row, text): await row.locator('[data-act=issue]').first.click(); await pg.wait_for_selector('#ask-in'); await answer(text)
        await pg.goto(URL + '#/masuk-admin')
        await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.click('[data-act=login]')
        await pg.wait_for_function("location.hash === '#/admin'")
        await pg.fill('#new-name', 'Tamu Survey'); await pg.select_option('#new-role', 'tamu'); await pg.click('[data-act=add]')
        row = pg.locator('.mem', has_text='Tamu Survey')
        await new_code(row, 'ab'); await pg.wait_for_selector('#toast >> text=minimal 3')
        await new_code(row, 'Tes'); await pg.wait_for_selector('#toast >> text=Kode baru TES')
        assert 'TES' in await row.inner_text()
        # a link for someone who should not have to sign in: only for those who may only look
        await row.locator('[data-act=link]').click(); await pg.wait_for_selector('#toast >> text=Disalin'); link = await pg.evaluate('navigator.clipboard.readText()'); assert link == URL + '#/buka/TES', link
        await row.locator('[data-change=role]').select_option('anggota'); await row.locator('[data-act=link]').wait_for(state='detached'); await row.locator('[data-change=role]').select_option('tamu'); await row.locator('[data-act=link]').wait_for()
        await pg.screenshot(path='/tmp/link-admin.png')
        await row.locator('[data-act=row-open]').click(); await row.locator('[data-act=code-pw]').click(); await answer('rahasia')
        await row.locator('text=pakai password').wait_for(); assert await row.locator('[data-act=link]').count() == 0, 'a link cannot carry a password'
        # delete a username (the member stays), then a whole member
        await pg.fill('#new-name', 'Salah Ketik'); await pg.click('[data-act=add]')
        bad = pg.locator('.mem', has_text='Salah Ketik'); await new_code(bad, ''); await bad.locator('.m-code .code').wait_for()
        await bad.locator('[data-act=row-open]').click(); await bad.locator('[data-act=code-del]').click(); await pg.click('[data-ask=yes]')
        await bad.locator('.m-code [data-act=issue]').wait_for()
        await bad.locator('[data-act=row-open]').click(); await bad.locator('[data-act=member-del]').click(); await pg.click('[data-ask=yes]'); await bad.wait_for(state='detached')
        await pg.click('#logout'); await pg.click('[data-ask=yes]'); await pg.wait_for_selector('#code')
        await pg.fill('#code', 'tes'); await pg.click('[data-act=redeem]'); await pg.wait_for_selector('#kode-msg >> text=memakai password')
        await pg.fill('#codepw', 'salah'); await pg.click('[data-act=redeem]'); await pg.wait_for_selector('#kode-msg >> text=Password salah')
        await pg.fill('#codepw', 'rahasia'); await pg.click('[data-act=redeem]')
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
