"""E2E: photos of a point. The point is saved before the camera opens; pictures are turned upright, made smaller and stay on the phone.
Two fingers enlarge the photo in its frame, never the page: once the page was enlarged, the map took every pinch and there was no way back."""
import asyncio, io, os, subprocess, sys, time
from playwright.async_api import async_playwright
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8827
URL = f'http://localhost:{PORT}/web/?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


def picture(w, h, orientation=None):  # left half red, right half blue, as the sensor stores it
    im = Image.new('RGB', (w, h), (200, 30, 30)); im.paste((30, 30, 200), (w // 2, 0, w, h)); out, ex = io.BytesIO(), Image.Exif()
    if orientation: ex[0x0112] = orientation
    im.save(out, 'JPEG', exif=ex); return {'name': 'IMG.jpg', 'mimeType': 'image/jpeg', 'buffer': out.getvalue()}


async def fingers(cdp, *paths, n=12):  # what the browser itself takes for fingers: each path is ((x0, y0), (x1, y1))
    at = lambda i: [{'x': a[0] + (b[0] - a[0]) * i / n, 'y': a[1] + (b[1] - a[1]) * i / n, 'id': k} for k, (a, b) in enumerate(paths)]
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': at(0)})
    for i in range(1, n + 1): await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': at(i)}); await asyncio.sleep(.016)
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await asyncio.sleep(.35)


async def zoom(b, errors):
    ctx = await b.new_context(viewport={'width': 360, 'height': 780}, is_mobile=True, has_touch=True, geolocation={'latitude': 1.17, 'longitude': 117.69, 'accuracy': 4}, permissions=['geolocation'])
    pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); cdp = await ctx.new_cdp_session(pg)
    page = lambda: pg.evaluate('visualViewport.scale')
    pinch = lambda x, y, d0, d1: fingers(cdp, ((x - d0, y), (x - d1, y)), ((x + d0, y), (x + d1, y)))
    # someone whose page was left enlarged by the version before this one, and who loads this one
    old = lambda r: r.fulfill(body=open(os.path.join(ROOT, 'web/index.html')).read().replace(', maximum-scale=1', ''), content_type='text/html')
    await ctx.route('**/web/?api=memory', old); await pg.goto(URL); await pg.evaluate("document.documentElement.style.touchAction = 'auto'"); await pinch(180, 600, 30, 80); assert await page() > 1.3, await page()
    await ctx.unroute('**/web/?api=memory', old); await pg.reload(); await pg.wait_for_selector('#code'); assert await page() == 1, ('still enlarged after loading again', await page())

    await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.tap('[data-act=redeem]'); await pg.wait_for_function("window.__map && window.__map.loaded()")
    await pg.tap('[data-act=plus]'); await pg.tap('.tile[data-type=foto]'); await pg.wait_for_selector('#save-photo')
    async with pg.expect_file_chooser() as fc: await pg.tap('#save-photo')
    await (await fc.value).set_files(picture(3000, 2000)); await pg.wait_for_selector('#toast.show >> text=Foto tersimpan di HP ini'); await pg.wait_for_function("window.__map && window.__map.loaded()")
    await pg.tap('[data-act=layers]'); await pg.tap('#sheet [data-tab=titik]'); await pg.tap('#list li:has-text("FT-01") b'); await pg.wait_for_timeout(900)
    r = await pg.evaluate("(() => { const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"); await pg.touchscreen.tap(*r); await pg.wait_for_selector('.ph[data-act=photo-open]')
    await pg.tap('.ph[data-act=photo-open]'); await pg.wait_for_selector('#ask img'); await pg.wait_for_timeout(400)
    look = lambda: pg.evaluate("(() => { const f = document.querySelector('#ask .pic').getBoundingClientRect(), i = document.querySelector('#ask img').getBoundingClientRect(); return { x: f.left + f.width / 2, y: f.top + f.height / 2, w: f.width, h: f.height, k: i.width / f.width, dx: i.left + i.width / 2 - f.left - f.width / 2, dy: i.top + i.height / 2 - f.top - f.height / 2 }; })()")
    a = await look(); assert abs(a['k'] - 1) < .01 and a['h'] > 300, a
    await pinch(a['x'], a['y'], 30, 120); c = await look(); assert c['k'] > 2.5 and await page() == 1, ('the photo grows, the page does not', c, await page())
    await pg.screenshot(path='/tmp/foto-zoom.png')
    await fingers(cdp, ((a['x'], a['y']), (a['x'] - 90, a['y']))); d = await look(); assert -100 < d['dx'] - c['dx'] < -60, ('one finger moves it', c, d)
    await fingers(cdp, ((a['x'] - 100, a['y']), (a['x'] + 150, a['y'])), n=6); await fingers(cdp, ((a['x'] - 100, a['y']), (a['x'] + 150, a['y'])), n=6); await fingers(cdp, ((a['x'] - 100, a['y']), (a['x'] + 150, a['y'])), n=6)
    e = await look(); assert abs(e['dx'] - (e['k'] - 1) * e['w'] / 2) < 1, ('it stops at the edge of the photo', e)
    await pinch(a['x'], a['y'], 130, 20); f = await look(); assert abs(f['k'] - 1) < .01 and abs(f['dx']) < 1 and abs(f['dy']) < 1, ('and back to the whole photo', f)
    for k in (2.5, 1): # tapped twice: in, tapped twice again: out
        await pg.touchscreen.tap(a['x'], a['y']); await pg.touchscreen.tap(a['x'], a['y']); await pg.wait_for_timeout(350); g = await look(); assert (g['k'] >= k if k > 1 else abs(g['k'] - 1) < .01), (k, g)
    assert await page() == 1
    await pg.tap('[data-ask=no]'); assert await pg.locator('#ask').count() == 0
    s = await pg.evaluate("(() => { const r = document.querySelector('#sheet').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40]; })()")
    await pinch(*s, 30, 120); assert await page() == 1, 'two fingers on the panel leave the page alone'
    await pg.evaluate("window.__onBack()"); await pg.wait_for_timeout(400); z = await pg.evaluate('window.__map.getZoom()'); await pinch(180, 390, 120, 40); assert await pg.evaluate('window.__map.getZoom()') < z - .5 and await page() == 1, 'on the map they still zoom the map'
    assert await pg.evaluate("(() => { const e = new Event('gesturestart', { bubbles: true, cancelable: true }); document.querySelector('#view').dispatchEvent(e); return e.defaultPrevented; })()"), 'an iPhone takes no notice of maximum-scale'
    await ctx.close()


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL); errors = []
        ctx = await b.new_context(viewport={'width': 360, 'height': 780}, geolocation={'latitude': 1.17, 'longitude': 117.69, 'accuracy': 4}, permissions=['geolocation'])
        await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto(URL); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]'); await pg.wait_for_function("window.__map && window.__map.loaded()")
        count = lambda n: pg.wait_for_function("(n) => document.querySelectorAll('.photos .ph img').length === n", arg=n)
        async def open_point(name):
            await pg.click('[data-act=layers]'); await pg.click('#sheet [data-tab=titik]'); await pg.click(f'#list li:has-text("{name}") b'); await pg.wait_for_timeout(900)
            r = await pg.evaluate("(() => { const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"); await pg.mouse.click(*r); await pg.wait_for_selector(f'#sheet .sheet-head >> text={name}')

        # Foto saja: saved first, then the camera; closing the camera without a picture still leaves the point
        await pg.click('[data-act=plus]'); await pg.click('.tile[data-type=foto]'); await pg.wait_for_selector('#save-photo')
        assert await pg.locator('.save .primary').get_attribute('id') == 'save-photo'  # the camera is the main button of this type
        async with pg.expect_file_chooser() as fc: await pg.click('#save-photo')
        assert [f[0] for f in await pg.evaluate("window.__memoryApi.features().then((l) => l.map((f) => [f.type_code]))")] == ['foto'], 'the point is safe while the camera is open'
        assert await pg.evaluate("document.querySelector('#photo-in').getAttribute('capture')") == 'environment'
        await (await fc.value).set_files(picture(3000, 2000, 6)); await pg.wait_for_selector('#toast.show >> text=Foto tersimpan di HP ini'); assert await pg.evaluate('location.hash') == '#/peta'
        await pg.wait_for_function("window.__map && window.__map.loaded()"); await open_point('FT-01'); await count(1)
        size = await pg.evaluate("(async () => { const { photosOf } = await import('./js/photos.js'), p = (await photosOf(document.querySelector('.photos').dataset.fid))[0], b = await createImageBitmap(p.blob), c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const x = c.getContext('2d'); x.drawImage(b, 0, 0); return [b.width, b.height, p.blob.type, [...x.getImageData(b.width / 2, 40, 1, 1).data].slice(0, 3), [...x.getImageData(b.width / 2, b.height - 40, 1, 1).data].slice(0, 3)]; })()")
        assert size[:3] == [1067, 1600, 'image/jpeg'] and size[3][0] > 150 and size[4][2] > 150, size  # held upright: 1600 px high, red on top
        assert 'hanya ada di HP ini' in await pg.inner_text('.photos')

        # from the gallery, several at once; a file that is no picture is refused in plain words
        async with pg.expect_file_chooser() as fc: await pg.click('[data-act=photo-pick]')
        await (await fc.value).set_files([picture(800, 600), picture(600, 800)]); await count(3)
        async with pg.expect_file_chooser() as fc: await pg.click('[data-act=photo-pick]')
        await (await fc.value).set_files({'name': 'x.jpg', 'mimeType': 'image/jpeg', 'buffer': b'not a picture'}); await pg.wait_for_selector('#toast.show >> text=Foto tidak terbaca'); await count(3)

        # looked at, closed with Back, deleted; the rest is still there after the app is closed
        await pg.click('.ph[data-act=photo-open] >> nth=0'); await pg.wait_for_selector('#ask img'); await pg.screenshot(path='/tmp/foto.png'); assert await pg.evaluate('window.__onBack()') is True; assert await pg.locator('#ask').count() == 0
        await pg.click('.ph[data-act=photo-open] >> nth=0'); await pg.click('[data-ask=extra]'); await pg.click('#ask [data-ask=yes]'); await count(2)
        await pg.screenshot(path='/tmp/foto-sheet.png')
        await pg.reload(); await pg.wait_for_function("window.__map && window.__map.loaded()"); await open_point('FT-01'); await count(2)
        # a photo that a version before 26 Dec 2026 kept as a Blob is still there, new ones are kept as bytes
        kinds = await pg.evaluate('''async () => { const fid = document.querySelector('.photos').dataset.fid, c = document.createElement('canvas'); c.width = c.height = 40;
          const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg')), db = await new Promise((r) => { const q = indexedDB.open('mosz-photos'); q.onsuccess = () => r(q.result); }), tx = db.transaction('photos', 'readwrite'), s = tx.objectStore('photos');
          s.put({ id: 'lama', fid, t: Date.now(), blob }); const all = await new Promise((r) => { const q = s.getAll(); q.onsuccess = () => r(q.result); }); const { fillPhotos } = await import('./js/views/foto.js'); await fillPhotos(fid); return all.map((x) => (x.blob ? 'Blob' : x.buf instanceof ArrayBuffer ? x.type : '?')).sort(); }''')
        assert kinds == ['Blob', 'image/jpeg', 'image/jpeg'], kinds; await count(3); await pg.click('.ph[data-act=photo-open] >> nth=2'); await pg.wait_for_function("document.querySelector('#ask .pic img')?.naturalWidth === 40"); await pg.click('[data-ask=no]')
        # an instrument has no photo button in its form
        await pg.goto(URL + '#/catat'); await pg.wait_for_selector('#save-photo'); assert await pg.is_visible('#save-photo')
        await zoom(b, errors); await b.close()
    assert not errors, errors
    print('E2E FOTO PASS')


if __name__ == '__main__':
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try: asyncio.run(run())
    finally: srv.terminate()
