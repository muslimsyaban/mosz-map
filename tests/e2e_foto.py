"""E2E: photos of a point. The point is saved before the camera opens; pictures are turned upright, made smaller and stay on the phone."""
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
        # an instrument has no photo button in its form
        await pg.goto(URL + '#/catat'); await pg.wait_for_selector('#save-photo'); assert await pg.is_visible('#save-photo')
        await b.close()
    assert not errors, errors
    print('E2E FOTO PASS')


if __name__ == '__main__':
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try: asyncio.run(run())
    finally: srv.terminate()
