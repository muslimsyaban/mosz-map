"""E2E: import a GeoPDF as basemap, layer controls (demo api). Run: python3 tests/e2e_pdfmap.py"""
import asyncio, io, os, subprocess, sys, time
from playwright.async_api import async_playwright
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8817
URL = os.environ.get('E2E_URL', f'http://localhost:{PORT}/web/') + '?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
FIX = os.path.join(ROOT, 'tests', 'fixtures')
# the fixture frame covers E 576500..577500, N 129000..129666.7; red square at its centre
CENTRE = (577008, 129341)  # diagonal from the exact centre, where the crosshair lines are


async def pixel(pg, e, n):
    xy = await pg.evaluate(f"(() => {{ const p = window.__fromUtm({e}, {n}); const s = window.__map.project([p.lon, p.lat]); const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + s.x, r.top + s.y]; }})()")
    shot = Image.open(io.BytesIO(await pg.screenshot())).convert('RGB')
    return shot.getpixel((round(xy[0]), round(xy[1])))


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL)
        errors = []
        ctx = await b.new_context(viewport={'width': 800, 'height': 900})  # no GPS: the map is moved by hand
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]')
        await pg.wait_for_function("location.hash === '#/peta'")
        await pg.wait_for_function("window.__map && window.__map.loaded()")

        # a PDF without georeference is refused with a clear message
        await pg.click('[data-act=layers]')
        await pg.set_input_files('#pdf-file', os.path.join(FIX, 'mini-plain.pdf'))
        await pg.wait_for_selector('text=tidak punya georeferensi', timeout=20000)

        # GeoPDF: imported, listed, map moves to it, drawn under the crosshair
        await pg.set_input_files('#pdf-file', os.path.join(FIX, 'mini-geo.pdf'))
        await pg.wait_for_selector('#sheet >> text=mini-geo', timeout=60000)
        await pg.click('[data-act=close]')
        await pg.wait_for_function("window.__map.getStyle().layers.some(l => l.id.startsWith('pdf-'))")
        await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=20000)
        await pg.wait_for_timeout(800)
        r, g, bl = await pixel(pg, *CENTRE)
        assert r > 180 and g < 90 and bl < 90, ('red square expected', (r, g, bl))
        # only the overview (z12-15) is cut at import; closer zooms are drawn when looked at
        keys = await pg.evaluate("window.__tileKeys()")
        assert keys and not any(k.split('/')[1] in ('19', '20') for k in keys), 'nothing that close was drawn yet'
        assert (await pg.evaluate("window.__listMaps()"))[0]['preMax'] == 15
        # the field zoom (map zoom 16 = 256 px tiles at z17) is prepared in the background after import
        await pg.wait_for_function("window.__listMaps().then(m => { window.__d = m[0].detail; }) && window.__d === 'done'", timeout=60000, polling=500)
        keys = await pg.evaluate("window.__tileKeys()")
        assert any(k.split('/')[1] == '17' for k in keys), 'field zoom prepared'
        await pg.evaluate(f"new Promise(r => {{ const p = window.__fromUtm({CENTRE[0]}, {CENTRE[1]}); window.__map.once('moveend', r); window.__map.jumpTo({{ center: [p.lon, p.lat], zoom: 18.5 }}); }})")
        await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=30000)
        await pg.wait_for_timeout(800)
        r, g, bl = await pixel(pg, CENTRE[0] - 4, CENTRE[1] - 4)
        assert r > 180 and g < 90 and bl < 90, ('red square at z18.5', (r, g, bl))
        keys = await pg.evaluate("window.__tileKeys()")
        assert any(k.split('/')[1] in ('19', '20') for k in keys), 'close tiles stored after viewing'  # 256 px tiles at map zoom 18.5: z19.5 rounds to z20
        await pg.evaluate("window.__map.fitBounds(window.__map.getStyle().sources[Object.keys(window.__map.getStyle().sources).find(k => k.startsWith('pdf-'))].bounds, { duration: 0 })")
        await pg.wait_for_function("window.__map.areTilesLoaded()", timeout=30000)
        await pg.wait_for_timeout(800)
        r, g, bl = await pixel(pg, 576587, 129537)  # not on a grid line
        assert abs(r - 0xd9) < 20 and abs(g - 0xeb) < 20, ('pale frame fill expected', (r, g, bl))
        outside = await pixel(pg, 576300, 129333)  # left of the frame: page white must be clipped away
        assert outside != (255, 255, 255), ('frame not clipped', outside)

        # clear close-zoom detail: z18+ tiles go, overview and field zoom stay
        await pg.click('[data-act=layers]')
        await pg.click('#sheet li:has([data-map]) summary'); await pg.wait_for_selector('#sheet [data-act=map-clear]')
        size = await pg.inner_text('#sheet .lrow small'); assert ' KB' in size or ' MB' in size, size
        await pg.click('#sheet [data-act=map-clear]'); await pg.click('[data-ask=yes]')
        await pg.wait_for_selector('text=Detail zoom dekat dihapus')
        keys = await pg.evaluate("window.__tileKeys()")
        assert not any(int(k.split('/')[1]) >= 18 for k in keys) and any(k.split('/')[1] == '17' for k in keys), 'only close zoom removed'

        # rename
        await pg.click('#sheet li:has([data-map]) summary'); await pg.click('#sheet [data-act=map-rename]'); assert await pg.input_value('#ask-in') == 'mini-geo'
        await pg.fill('#ask-in', 'Pit Utara Des'); await pg.press('#ask-in', 'Enter')
        await pg.wait_for_selector('#sheet >> text=Pit Utara Des')

        # a second map; order: the newer one on top, then moved down
        await pg.set_input_files('#pdf-file', os.path.join(FIX, 'mini-geo.pdf'))
        await pg.wait_for_selector('text=siap dipakai', timeout=60000)
        order = await pg.evaluate("window.__map.getStyle().layers.filter(l => l.id.startsWith('pdf-')).map(l => l.id)")
        assert len(order) == 2
        newest = order[1]  # drawn last = on top
        await pg.click(f'#sheet li:has([data-map="{newest[4:]}"]) summary'); await pg.click(f'#sheet [data-act=map-down][data-map="{newest[4:]}"]')
        await pg.wait_for_function(f"window.__map.getStyle().layers.filter(l => l.id.startsWith('pdf-'))[0].id === '{newest}'")
        order2 = await pg.evaluate("window.__map.getStyle().layers.filter(l => l.id.startsWith('pdf-')).map(l => l.id)")
        assert order2 == [order[1], order[0]], (order, order2)
        assert await pg.is_visible(f'#sheet [data-act=map-down][data-map="{newest[4:]}"]')  # its settings stay open for the next tap
        await pg.goto(URL + '#/data'); await pg.wait_for_selector('#rows', state='attached'); await pg.goto(URL + '#/peta')
        await pg.wait_for_function("window.__map && window.__map.loaded() && window.__map.getStyle().layers.filter(l => l.id.startsWith('pdf-')).length === 2")
        assert await pg.evaluate("window.__map.getStyle().layers.filter(l => l.id.startsWith('pdf-')).map(l => l.id)") == order2, 'order kept after reopening'
        await pg.click('[data-act=layers]'); await pg.click(f'#sheet li:has([data-map="{newest[4:]}"]) summary')
        await pg.click(f'#sheet [data-act=map-del][data-map="{newest[4:]}"]'); await pg.click('[data-ask=yes]')
        await pg.wait_for_function(f"!window.__map.getLayer('{newest}')")
        await pg.click('[data-act=close]')

        # an import cancelled before it finishes leaves nothing behind
        n_maps = await pg.evaluate("window.__listMaps().then(m => m.length)")
        msg = await pg.evaluate("""(async () => {
          const f = new File([await (await fetch('../tests/fixtures/mini-geo.pdf')).blob()], 'batal.pdf');
          const c = new AbortController(); c.abort();
          try { await (await import('./js/pdfimport.js')).importPdf(f, { signal: c.signal }); return 'finished'; } catch (e) { return e.name; }
        })()""")
        assert msg == 'AbortError', msg
        assert await pg.evaluate("window.__listMaps().then(m => m.length)") == n_maps

        # opacity, hide, survives reopening the map, delete
        await pg.click('[data-act=layers]')
        await pg.click('#sheet li:has([data-map]) summary'); await pg.wait_for_selector('#sheet input[type=range]')
        await pg.eval_on_selector('#sheet input[type=range]', "el => { el.value = 0; el.dispatchEvent(new Event('input', { bubbles: true })); }")
        lid = await pg.evaluate("window.__map.getStyle().layers.find(l => l.id.startsWith('pdf-')).id")
        assert await pg.evaluate(f"window.__map.getPaintProperty('{lid}', 'raster-opacity')") == 0
        await pg.uncheck('#sheet input[type=checkbox][data-map]')
        assert await pg.evaluate(f"window.__map.getLayoutProperty('{lid}', 'visibility')") == 'none'
        await pg.goto(URL + '#/data'); await pg.wait_for_selector('#rows', state='attached'); await pg.goto(URL + '#/peta')
        await pg.wait_for_function("window.__map && window.__map.loaded()")
        await pg.wait_for_function(f"window.__map.getLayer('{lid}') && window.__map.getLayoutProperty('{lid}', 'visibility') === 'none'")
        await pg.click('[data-act=layers]')
        await pg.click('#sheet li:has([data-map]) summary')
        await pg.click('#sheet [data-act=map-del]'); await pg.click('[data-ask=yes]')
        await pg.wait_for_function(f"!window.__map.getLayer('{lid}')")
        await pg.wait_for_selector('#sheet [data-act=map-del]', state='detached')  # list re-drawn after the delete finished
        assert await pg.evaluate("window.__listMaps().then(m => m.length)") == 0

        # team features toggle
        await pg.wait_for_selector('#sheet input[data-toggle=team]')
        await pg.uncheck('#sheet input[data-toggle=team]')
        assert await pg.evaluate("window.__map.getLayoutProperty('pts', 'visibility')") == 'none'
        await b.close()
    assert not errors, errors
    print('E2E PDFMAP PASS')


if __name__ == '__main__':
    srv = None
    if 'E2E_URL' not in os.environ:
        srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        if srv: srv.terminate()
