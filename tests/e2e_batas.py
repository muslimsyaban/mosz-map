"""E2E: the admin draws a pit limit on the map, ticks it, cuts what is on the server; later uploads are cut too (demo api).
Run: python3 tests/e2e_batas.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8829
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
FIX = os.path.join(ROOT, 'tests', 'fixtures')
AREA = [(576990, 129060), (577040, 129060), (577040, 129120), (576990, 129120)]
# height of the EOM and extent of the design as a phone would get them from the server
READ = """(async () => { const { unpackEom, unpackDesign } = await import('./js/surfacefile.js'), { unpackTile, sampleZ } = await import('./js/eom.js');
  const api = window.__memoryApi, rows = await api.surfaces(), out = { eom: null, design: null, n: rows.length };
  for (const r of rows) { const b = await api.downloadSurface(r);
    if (r.kind === 'eom') { const f = unpackEom(b), t = new Map(); for (const [k, v] of f.tiles) t.set(k, await unpackTile(v)); const z = (e, n) => sampleZ((x, y) => t.get(`${x}/${y}`) || null, e, n);
      out.eom = { in: z(577010, 129100), out: z(577010, 129160), bbox: f.meta.bbox, bytes: b.byteLength }; }
    else out.design = (await unpackDesign(b)).design.bbox; }
  return out; })()"""


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 1100, 'height': 900})
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL + '#/masuk-admin')
        await pg.fill('#email', 'admin@demo'); await pg.fill('#pw', 'demo'); await pg.click('[data-act=login]')
        await pg.wait_for_function("location.hash === '#/admin'")
        await pg.click('.side >> text=EOM, desain, peta'); await pg.wait_for_selector('text=Belum ada batas')

        async def design(name):
            await pg.set_input_files('#adm-dxf', os.path.join(FIX, 'mini-design.dxf')); await pg.wait_for_selector('#adm-work [data-colour="6"]')
            await pg.fill('#adm-dxf-name', name); await pg.click('[data-act=adm-dxf-up]'); await pg.wait_for_selector(f'td >> text={name}')
        await design('Desain A')
        await pg.set_input_files('#adm-eom', os.path.join(FIX, 'mini-eom.xyz')); await pg.wait_for_selector('td >> text=mini-eom', timeout=60000)
        whole = await pg.evaluate(READ); assert whole['eom']['in'] is not None and whole['eom']['out'] is not None, whole

        # draw it on the map: closed by itself, with its size
        await pg.click('text=Gambar batas pit'); await pg.wait_for_selector('#btn-finish'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        for i, (e, n) in enumerate(AREA):
            await pg.evaluate(f"(() => {{ const p = window.__fromUtm({e}, {n}); window.__map.jumpTo({{ center: [p.lon, p.lat], zoom: 18 }}); }})()"); await pg.click('[data-act=vertex]')
            assert await pg.is_disabled('#btn-finish') == (i < 2)
        assert '0,30' in await pg.inner_text('#line-stats'), await pg.inner_text('#line-stats')
        await pg.click('[data-act=finish]'); await pg.wait_for_selector('#name'); assert await pg.input_value('#type') == 'batas'
        await pg.fill('#name', 'Pit Utara'); await pg.click('[data-act=save]'); await pg.wait_for_function("location.hash === '#/admin/peta'")  # back where the ticks are

        # tick it, cut what is already there
        await pg.wait_for_selector('#limits >> text=Pit Utara')
        assert '0,3 ha' in await pg.inner_text('#limits') and await pg.locator('[data-act=recut]').count() == 0
        await pg.check('#limits input'); await pg.wait_for_selector('text=dipotong mengikuti 1 batas')
        await pg.click('[data-act=recut]'); await pg.click('[data-ask=yes]'); await pg.wait_for_selector('#adm-msg >> text=Selesai', timeout=60000)
        cut = await pg.evaluate(READ); assert cut['n'] == 2 and cut['eom']['out'] is None and abs(cut['eom']['in'] - whole['eom']['in']) < 0.01 and cut['eom']['bytes'] < whole['eom']['bytes'], cut
        x = cut['design']; assert x[0] >= 576990 - .2 and x[1] >= 129060 - .2 and x[2] <= 577040 + .2 and x[3] <= 129120 + .2, x
        await pg.screenshot(path='/tmp/batas-admin.png')

        # what is uploaded later is cut by itself; unticked, it stays whole
        await design('Desain B'); assert (await pg.evaluate(READ))['design'][3] <= 129120.2
        await pg.set_input_files('#adm-eom', os.path.join(FIX, 'mini-eom.xyz')); await pg.wait_for_selector('#toast >> text=1 yang lama dihapus', timeout=60000)
        assert (await pg.evaluate(READ))['eom']['out'] is None
        await pg.uncheck('#limits input'); await pg.wait_for_selector('text=Belum ada batas')
        await pg.set_input_files('#adm-eom', os.path.join(FIX, 'mini-eom.xyz')); await pg.wait_for_function("!document.querySelector('#adm-work')?.innerHTML && document.querySelector('#toast')?.textContent.includes('EOM diunggah')", timeout=60000)
        assert (await pg.evaluate(READ))['eom']['out'] is not None
        await b.close()
    assert not errors, errors
    print('E2E BATAS PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
