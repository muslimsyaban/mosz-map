"""E2E: the pit's signal. The real supabase-js and the real SQL (tests/server.mjs), with the signal gone, weak, or back.
Opening the app, saving, the team's points, new permissions, a switched-off username, and the admin's backup. Run: python3 tests/e2e_sinyal.py"""
import asyncio, json, os, subprocess, urllib.request, zipfile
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
            await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#note'); await pg.fill('#note', note); await pg.click('[data-act=save]')
            await pg.wait_for_function("location.hash === '#/peta'", timeout=2000)  # back on the map at once, whatever the signal

        await pg.goto(BASE + '/web/'); await pg.fill('#code', code); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("location.hash === '#/peta'", timeout=15000); await drawn('inst', 1, 10000)
        await point('pertama'); await drawn('features', 1)
        for _ in range(20):
            if on_server(): break
            await pg.wait_for_timeout(200)
        assert [f['name'] for f in on_server()] == ['P-01'], on_server()

        # 1. opened with no signal at all, even with a login token older than an hour: straight to the map, with everything on it
        net('down')
        await pg.evaluate("(() => { const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token')), s = JSON.parse(localStorage[k]); s.expires_at = 1; localStorage[k] = JSON.stringify(s); })()")
        await pg.reload(); await pg.wait_for_selector('[data-act=plus]', timeout=4000)
        assert await hash_() == '#/peta', await hash_()
        await drawn('features', 1); await drawn('inst', 1)
        await point('tanpa sinyal'); await drawn('features', 2)
        assert await waiting() == 1
        await pg.goto(BASE + '/web/#/data'); await pg.wait_for_selector('#rows >> text=pertama', timeout=4000)  # the table too
        await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=plus]')

        # 2. weak signal: nothing answers. Saving must not wait, nor be saved twice
        net('hang')
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-act=add-titik] >> nth=0'); await pg.wait_for_selector('#note'); await pg.fill('#note', 'sinyal lemah')
        await pg.evaluate("(() => { const s = document.querySelector('[data-act=save]'); s.click(); s.click(); s.click(); })()")
        await pg.wait_for_function("location.hash === '#/peta'", timeout=2000)
        await drawn('features', 3); assert await waiting() == 2, await waiting()
        await pg.reload(); await pg.wait_for_selector('[data-act=plus]', timeout=4000); await drawn('features', 3); await drawn('inst', 1)

        # 3. signal back: everything arrives once
        net('ok'); await pg.reload()
        await pg.wait_for_function("JSON.parse(localStorage.gp_outbox || '[]').length === 0", timeout=20000)
        assert sorted(f['note'] for f in on_server()) == ['pertama', 'sinyal lemah', 'tanpa sinyal'], on_server()

        # 3a. by hand, on the way back into signal: what the team added and deleted meanwhile comes down, and the page says when
        team = lambda deleted: sql("select upsert_features($1::jsonb)", [json.dumps([{'id': '5b0e7c1a-0000-4000-8000-00000000abcd', 'type_code': 'failure', 'pit': 'Utara', 'geom': {'type': 'Point', 'coordinates': [577050, 129350]}, 'note': 'dari tim', 'deleted': deleted}])])
        have = lambda: pg.evaluate("JSON.parse(localStorage.gp_feat_cache).rows.some((f) => f.note === 'dari tim')")
        await pg.goto(BASE + '/web/#/kirim'); await pg.wait_for_selector('.log li'); await pg.wait_for_timeout(1500); team(False)
        net('down'); await pg.click('[data-act=sync-now]'); await pg.wait_for_selector('#toast.show >> text=Sinyal belum cukup', timeout=20000); assert not await have()  # nothing waits here, still the truth: no contact
        net('ok'); await pg.click('[data-act=sync-now]'); await pg.wait_for_selector('#toast.show >> text=Sudah sinkron', timeout=20000); assert await have()
        team(True); await pg.click('[data-act=sync-now]'); await pg.wait_for_function("!JSON.parse(localStorage.gp_feat_cache).rows.some((f) => f.note === 'dari tim')", timeout=20000)
        log = await pg.evaluate("[...document.querySelectorAll('.log li small')].map((x) => x.textContent)"); assert log == ['Pengamatan, Utara, Baru'] * 3, log
        assert 'pukul' in await pg.inner_text('.lead'); await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=plus]')

        # 3b. a new piezometer added in the field without signal, with its first reading; its elevation is measured later
        await drawn('inst', 1, 8000); net('down')
        async def new_gwl(id_, depth):
            await pg.click('[data-act=plus]'); await pg.click('.tile[data-type=gwl]'); await pg.wait_for_selector('#fr-depth')
            await pg.fill('#name', id_); await pg.fill('#fr-depth', depth); await pg.click('[data-act=save]'); await pg.wait_for_function("location.hash === '#/peta'", timeout=2000)
        await new_gwl('ngp_26_01', '3,1'); await drawn('inst', 2)
        await pg.goto(BASE + '/web/#/kirim'); await pg.wait_for_selector('text=NGP_26_01'); assert 'Water depth 3,1 m' in await pg.inner_text('#list')
        await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=plus]')
        # meanwhile someone else uses the next number for another hole
        sql('''select save_instrument('{"id":"NGP_26_02","kind":"gwl","pit":"Selatan","e":580000,"n":128000,"z":50}')''')
        await new_gwl('NGP_26_02', '7,7'); net('ok'); await pg.reload()
        await pg.wait_for_function("JSON.parse(localStorage.gp_readq || '[]').some((x) => x.refused)", timeout=20000)
        await pg.wait_for_function("JSON.parse(localStorage.gp_readq || '[]').length === 2", timeout=10000)
        one = sql("select i.id, i.e, i.z, m.name, r.vals from instrument i left join member m on m.id = i.created_by left join reading r on r.instrument_id = i.id where i.id like 'NGP_26%' order by i.id", who='db')
        assert [(i['id'], i['name'], i['vals']) for i in one] == [('NGP_26_01', 'Budi', {'depth': 3.1}), ('NGP_26_02', None, None)], one  # the reading of 7.7 m did not end up in the other hole
        assert one[1]['e'] == 580000
        assert await pg.evaluate("document.body.classList.contains('q-bad')"); await pg.click('.corner'); await pg.click('#nav >> text=Status kirim'); await pg.wait_for_selector('text=sudah dipakai'); assert 'ditahan' in await pg.inner_text('#list')
        await pg.click('[data-act=q-id]'); await pg.fill('#ask-in', 'NGP_26_03'); await pg.click('[data-ask=yes]')
        await pg.wait_for_function("JSON.parse(localStorage.gp_readq || '[]').length === 0", timeout=15000)
        assert sql("select vals from reading where instrument_id = 'NGP_26_03'", who='db') == [{'vals': {'depth': 7.7}}]
        # the elevation from the RTK the next day: the one who added it fills it in, no admin needed
        await pg.goto(BASE + '/web/#/catat?iid=NGP_26_01'); await pg.wait_for_selector('#z'); await pg.fill('#z', '120,44'); await pg.click('[data-act=save]')
        for _ in range(40):
            z = sql("select z from instrument where id = 'NGP_26_01'", who='db')[0]['z']
            if z: break
            await pg.wait_for_timeout(250)
        assert z == 120.44, z
        await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=plus]')

        # 3c. what we send arrives, but the team's lists do not come back: nothing we typed may disappear from this phone
        await drawn('inst', 4, 8000); await drawn('features', 3); net('up')
        await point('naik saja'); await pg.wait_for_function("JSON.parse(localStorage.gp_outbox || '[]').length === 0", timeout=10000)
        await pg.wait_for_timeout(500); await drawn('features', 4)
        fid = sql("select id from feature where note = 'naik saja'", who='db')[0]['id']
        await pg.goto(BASE + f'/web/#/catat?id={fid}'); await pg.wait_for_selector('#note', timeout=3000); assert await pg.input_value('#note') == 'naik saja'
        await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=plus]')
        await new_gwl('NGP_26_04', '4,4'); await pg.wait_for_function("JSON.parse(localStorage.gp_readq || '[]').length === 0", timeout=10000)
        await pg.wait_for_timeout(500); await drawn('inst', 5)
        await pg.reload(); await pg.wait_for_selector('[data-act=plus]', timeout=4000); await drawn('inst', 5); await drawn('features', 4)
        await pg.click('[data-act=layers]'); await pg.click('[data-tab=inst]'); await pg.wait_for_selector('#sheet li:has-text("NGP_26_04"):has-text("4,40 m")')
        net('ok'); await pg.reload(); await drawn('features', 4, 8000); await drawn('inst', 5, 8000)

        # 4. the admin ticks another type: seen on return to the app, without closing it
        sql("select set_permission($1::uuid,'material',true,true)", [m]); await pg.wait_for_timeout(3200)
        await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await pg.wait_for_function("JSON.parse(localStorage.gp_types || '[]').some((t) => t.code === 'material')", timeout=8000)

        # 5. the admin switches the username off: told so, and what was not sent yet waits for the next sign-in
        net('down'); await point('belum terkirim'); net('ok')
        sql("select revoke_code($1)", [code]); code2 = sql('select issue_code($1::uuid) as c', [m])[0]['c']
        await pg.reload(); await pg.wait_for_selector('#code', timeout=8000)
        assert 'belum terkirim' in (await pg.inner_text('#view')).lower(), await pg.inner_text('#view')
        await pg.fill('#code', code2); await pg.click('[data-act=redeem]'); await pg.wait_for_function("location.hash === '#/peta'", timeout=15000)
        await pg.wait_for_function("JSON.parse(localStorage.gp_outbox || '[]').length === 0", timeout=15000)
        assert len(on_server()) == 5, on_server()

        # 6. the backup is read from the server and feeds the daily report: a point typed in the pit goes up first, and what cannot go up is named
        actx = await b.new_context(viewport={'width': 360, 'height': 780}, geolocation={'latitude': 1.1712, 'longitude': 117.6923, 'accuracy': 4}, permissions=['geolocation'], accept_downloads=True)
        pg = await actx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(BASE + '/web/#/masuk-admin'); await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.click('[data-act=login]')
        await pg.wait_for_function("location.hash === '#/peta'", timeout=15000); await pg.wait_for_selector('[data-act=plus]')
        async def admin_page(): await pg.click('.corner'); await pg.click('#nav a[href="#/admin"]'); await pg.wait_for_selector('[data-act=backup]', timeout=15000)
        async def backup(tap):
            async with pg.expect_download(timeout=20000) as d: await pg.click(tap)
            await (await d.value).save_as('/tmp/cadangan.zip'); return [f['note'] for f in json.loads(zipfile.ZipFile('/tmp/cadangan.zip').read('data.json'))['features']]
        net('down'); await point('di pit'); net('ok'); await admin_page()
        assert 'di pit' in await backup('[data-act=backup]')
        await pg.goto(BASE + '/web/#/peta'); await pg.wait_for_selector('[data-act=plus]'); net('read'); await point('tertahan'); await admin_page()
        await pg.click('[data-act=backup]'); await pg.wait_for_selector('#ask >> text=1 data di HP ini belum terkirim', timeout=20000); await pg.screenshot(path='/tmp/cadangan-kurang.png')
        await pg.click('[data-ask=no]'); assert await pg.is_enabled('[data-act=backup]') and await pg.inner_text('[data-act=backup]') == 'Unduh cadangan'
        await pg.click('[data-act=backup]'); got = await backup('[data-ask=yes]'); assert 'di pit' in got and 'tertahan' not in got, got
        net('hang'); await pg.click('[data-act=backup]'); await pg.wait_for_selector('[data-act=backup]:disabled >> text=Menyiapkan cadangan'); net('ok')  # weak signal: the button shows it is busy
        await b.close()
    assert not errors, errors
    print('PASS')


if __name__ == '__main__':
    srv = subprocess.Popen(['node', 'tests/server.mjs', str(PORT)], cwd=ROOT, stdout=subprocess.PIPE)
    try: srv.stdout.readline(); asyncio.run(run())
    finally: srv.kill()
