"""E2E: the pit's signal. The real supabase-js and the real SQL (tests/server.mjs), with the signal gone, weak, or back.
Opening the app, saving, the team's points, new permissions, and a switched-off username. Run: python3 tests/e2e_sinyal.py"""
import asyncio, json, os, subprocess, urllib.request
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8902
BASE = f'http://localhost:{PORT}'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


def post(path, obj):
    r = urllib.request.Request(BASE + path, json.dumps(obj).encode(), {'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r).read())
def sql(s, p=(), who='admin'): return post('/__test/sql', {'sql': s, 'params': list(p), 'as': who})
def net(m): return post('/__test/net', {'mode': m})
def on_server(): return sql("select name, note, type_code from feature where not deleted order by created_at", who='db')

DRAWN = """(async (src) => { const s = (await import('./js/views/peta.js')).liveMap?.()?.getSource(src); return s ? (await s.getData()).features.length : -1; })"""


async def run():
    sql("select create_workspace('GAM Geotek','GAM')")
    m = sql("select create_member('Budi','anggota',null) as id")[0]['id']
    code = sql('select issue_code($1::uuid) as c', [m])[0]['c']
    sql("select set_permission($1::uuid,'gwl',true,true)", [m])
    sql("""select save_instrument('{"id":"NGP_25_07","kind":"gwl","pit":"Utara","e":577000,"n":129300,"z":134.69}')""")
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL); errors = []
        ctx = await b.new_context(viewport={'width': 360, 'height': 780}, geolocation={'latitude': 1.1712, 'longitude': 117.6923, 'accuracy': 4}, permissions=['geolocation'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        hash_ = lambda: pg.evaluate('location.hash')
        waiting = lambda: pg.evaluate("JSON.parse(localStorage.gp_outbox || '[]').length")
        async def drawn(src, n, ms=4000):
            await pg.wait_for_function(f"{DRAWN}('{src}').then((k) => k === {n})", timeout=ms, polling=200)
        async def point(note):
            await pg.click('[data-act=pin]'); await pg.wait_for_selector('#note'); await pg.fill('#note', note); await pg.click('[data-act=save]')
            await pg.wait_for_function("location.hash === '#/peta'", timeout=2000)  # back on the map at once, whatever the signal

        await pg.goto(BASE + '/web/'); await pg.fill('#code', code); await pg.click('text=Hubungkan')
        await pg.wait_for_function("location.hash === '#/peta'", timeout=15000); await drawn('inst', 1, 10000)
        await point('pertama'); await drawn('features', 1)
        for _ in range(20):
            if on_server(): break
            await pg.wait_for_timeout(200)
        assert [f['name'] for f in on_server()] == ['P-01'], on_server()

        # 1. opened with no signal at all, even with a login token older than an hour: straight to the map, with everything on it
        net('down')
        await pg.evaluate("(() => { const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token')), s = JSON.parse(localStorage[k]); s.expires_at = 1; localStorage[k] = JSON.stringify(s); })()")
        await pg.reload(); await pg.wait_for_selector('[data-act=pin]', timeout=4000)
        assert await hash_() == '#/peta', await hash_()
        await drawn('features', 1); await drawn('inst', 1)
        await point('tanpa sinyal'); await drawn('features', 2)
        assert await waiting() == 1
        await pg.goto(BASE + '/web/#/data'); await pg.wait_for_selector('#rows >> text=pertama', timeout=4000)  # the table too
        await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=pin]')

        # 2. weak signal: nothing answers. Saving must not wait, nor be saved twice
        net('hang')
        await pg.click('[data-act=pin]'); await pg.wait_for_selector('#note'); await pg.fill('#note', 'sinyal lemah')
        await pg.evaluate("(() => { const s = document.querySelector('[data-act=save]'); s.click(); s.click(); s.click(); })()")
        await pg.wait_for_function("location.hash === '#/peta'", timeout=2000)
        await drawn('features', 3); assert await waiting() == 2, await waiting()
        await pg.reload(); await pg.wait_for_selector('[data-act=pin]', timeout=4000); await drawn('features', 3); await drawn('inst', 1)

        # 3. signal back: everything arrives once
        net('ok'); await pg.reload()
        await pg.wait_for_function("JSON.parse(localStorage.gp_outbox || '[]').length === 0", timeout=20000)
        assert sorted(f['note'] for f in on_server()) == ['pertama', 'sinyal lemah', 'tanpa sinyal'], on_server()

        # 4. the admin ticks another type: seen on return to the app, without closing it
        sql("select set_permission($1::uuid,'material',true,true)", [m])
        await pg.evaluate("window.__recheck?.(); document.dispatchEvent(new Event('visibilitychange'))")
        await pg.wait_for_function("JSON.parse(localStorage.gp_types || '[]').some((t) => t.code === 'material')", timeout=8000)

        # 5. the admin switches the username off: told so, and what was not sent yet waits for the next sign-in
        net('down'); await point('belum terkirim'); net('ok')
        sql("select revoke_code($1)", [code]); code2 = sql('select issue_code($1::uuid) as c', [m])[0]['c']
        await pg.reload(); await pg.wait_for_selector('#code', timeout=8000)
        assert 'belum terkirim' in (await pg.inner_text('#view')).lower(), await pg.inner_text('#view')
        await pg.fill('#code', code2); await pg.click('text=Hubungkan'); await pg.wait_for_function("location.hash === '#/peta'", timeout=15000)
        await pg.wait_for_function("JSON.parse(localStorage.gp_outbox || '[]').length === 0", timeout=15000)
        assert len(on_server()) == 4, on_server()
        await b.close()
    assert not errors, errors
    print('PASS')


if __name__ == '__main__':
    srv = subprocess.Popen(['node', 'tests/server.mjs', str(PORT)], cwd=ROOT, stdout=subprocess.PIPE)
    try: srv.stdout.readline(); asyncio.run(run())
    finally: srv.kill()
