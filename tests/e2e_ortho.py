"""E2E: an orthophoto from the viewer's own computer. Someone with only a link opens a large ECW and GeoTIFFs in Live; the field map does the same on a phone. Nothing is sent to the server.
The real SQL behind it (tests/server.mjs), invented pictures (ecwwrite.mjs, fixtures/ortho). Run: python3 tests/e2e_ortho.py [folder for pictures]   (BROWSER=webkit: the engine of Safari, where it is installed)"""
import io, os, re, struct, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from live_seed import *
from PIL import Image
from playwright.sync_api import sync_playwright

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None; ERRORS = []; FIX = os.path.join(ROOT, 'tests', 'fixtures', 'ortho'); T = tempfile.mkdtemp()
LAPTOP = dict(viewport={'width': 1366, 'height': 768}); PHONE = dict(viewport={'width': 360, 'height': 740}, device_scale_factor=2, is_mobile=True, has_touch=True)
MAP = "(await import('./js/views/mapview.js')).liveMap()"; tmp = lambda n: os.path.join(T, n)

def ecw(name, side, repeat, version): subprocess.run(['node', os.path.join(ROOT, 'tests', 'ecwwrite.mjs'), tmp(name), str(side), str(repeat), str(version)], check=True, stdout=subprocess.DEVNULL); return tmp(name)
def tiff(name, w, h, colour, geo=None):  # plain rows, one colour with a lighter left half
    row = bytes(colour) * (w - w // 2); row = bytes(min(255, c + 40) for c in colour) * (w // 2) + row; tags = [(256, 4, [w]), (257, 4, [h]), (258, 3, [8, 8, 8]), (259, 3, [1]), (262, 3, [2]), (273, 4, [0]), (277, 3, [3]), (278, 4, [h]), (279, 4, [w * h * 3])]
    if geo: x, y, cell = geo; tags += [(33550, 12, [cell, cell, 0.0]), (33922, 12, [0.0, 0.0, 0.0, x, y, 0.0]), (34735, 3, [1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, 32650])]
    head = 8 + 2 + 12 * len(tags) + 4; more = b''; entries = b''; kind = {3: ('H', 2), 4: ('I', 4), 12: ('d', 8)}; size = sum(len(v) * kind[t][1] for _, t, v in tags if len(v) * kind[t][1] > 4)
    for tag, t, v in tags:
        if tag == 273: v = [head + size]
        b = struct.pack(f'<{len(v)}{kind[t][0]}', *v); entries += struct.pack('<HHI', tag, t, len(v)) + (b.ljust(4, b'\0') if len(b) <= 4 else struct.pack('<I', head + len(more))); more += b if len(b) > 4 else b''
    with open(tmp(name), 'wb') as f:
        f.write(b'II*\0' + struct.pack('<I', 8) + struct.pack('<H', len(tags)) + entries + b'\0\0\0\0' + more)
        for _ in range(h): f.write(row)
    return tmp(name)

big = ecw('Ortho Pit Utara.ecw', 2048, 4, 2); v3 = ecw('Pit 6 v3.ecw', 1024, 1, 3); cross = (576502.4, 129997.6); plain = tiff('tanpa koordinat.tif', 600, 400, (40, 90, 200)); open(tmp('tanpa koordinat.tfw'), 'w').write('0.5\n0\n0\n-0.5\n577500.25\n129299.75\n')
huge = tiff('besar.tif', 7000, 6000, (150, 120, 60), (576400, 130100, 0.1)); cut = tmp('terpotong.ecw'); open(cut, 'wb').write(open(big, 'rb').read()[:4_000_000]); note = tmp('catatan.txt.ecw'); open(note, 'w').write('ini bukan gambar')
with Server(8909) as s, sync_playwright() as p:
    seed(s); s.person('Pimpinan', 'tamu', 'gam7k3pq9xd'); U = s.base + '/web/'; safari = os.environ.get('BROWSER') == 'webkit'; b = p.webkit.launch() if safari else p.chromium.launch(args=GL); sent = []
    def page(hash_, **o):
        c = b.new_context(timezone_id=ZONE, locale='id-ID', **o); None if safari else c.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js')); g = c.new_page(); g.on('pageerror', lambda e: ERRORS.append(str(e)))
        g.on('request', lambda r: sent.append((r.method, r.url, len(r.post_data_buffer or b'')))); g.goto(U + hash_); return g
    def drawn(g):  # asked again and again from here: Safari's engine takes an unfinished promise for a yes in wait_for_function
        for _ in range(300):
            if g.evaluate(f"(async () => {{ const m = {MAP}; return !!m && m.loaded() && m.areTilesLoaded(); }})()"): return g.wait_for_timeout(500)
            g.wait_for_timeout(200)
        raise AssertionError('the map was never complete')
    def pixel(g, e, n, r=0):  # the colour on the screen at a coordinate, or the mean around it
        x, y = g.evaluate(f"(async ([e, n]) => {{ const m = {MAP}, u = await import('./js/utm.js'), q = u.fromUtm50(e, n), k = m.getContainer().getBoundingClientRect(), p = m.project([q.lon, q.lat]); return [k.left + p.x, k.top + p.y]; }})", [e, n])
        im = Image.open(io.BytesIO(g.screenshot())).convert('RGB'); d = g.evaluate('devicePixelRatio'); box = im.crop((int(x * d) - r, int(y * d) - r, int(x * d) + r + 1, int(y * d) + r + 1)).resize((1, 1), Image.BOX); return box.getpixel((0, 0))
    def look(g, e, n, z): g.evaluate(f"(async ([e, n, z]) => {{ const m = {MAP}, u = await import('./js/utm.js'), q = u.fromUtm50(e, n); m.jumpTo({{ center: [q.lon, q.lat], zoom: z }}); }})", [e, n, z]); drawn(g)
    red = lambda c: c[0] > 170 and c[1] < 90 and c[2] < 90
    def lapisan(g):
        if g.locator('#ortho-file').count() == 0 or not g.is_visible('#sheet'): g.click('[data-act=layers]'); g.wait_for_selector('#ortho-file', state='attached')
    def pick(g, *files, by_click=False):
        lapisan(g)
        if by_click:
            with g.expect_file_chooser() as fc: g.click('[data-act=ortho-pick]')
            assert fc.value.is_multiple(); fc.value.set_files(list(files))
        else: g.set_input_files('#ortho-file', list(files))
    def told(g, text, timeout=90000): g.wait_for_function("(t) => (document.querySelector('#layer-msg')?.textContent || '').includes(t)", arg=text, timeout=timeout); return g.inner_text('#layer-msg')
    def shot(g, name):
        if SHOTS: g.wait_for_timeout(300); g.screenshot(path=os.path.join(SHOTS, f'{name}.png'))
    stored = lambda g: g.evaluate("(async () => { const t = await import('./js/tilestore.js'); return { maps: (await t.listMaps()).map((m) => m.name), keys: (await t.tileKeys()).length }; })()")

    # ---- someone who only has the link, on a laptop: Lapisan, Ortho, and the picture lies under the points
    g = page('#/buka/GAM-7K3P-Q9XD', **LAPTOP); g.wait_for_selector('#lv-list .lvrow'); drawn(g); assert g.is_visible('.lv-lay >> text=Lapisan'); sent.clear(); lapisan(g); shot(g, 'lapisan')
    t = time.time(); pick(g, big, by_click=True); told(g, 'Ortho Pit Utara siap dipakai.'); print('ECW 8192 x 8192:', round(time.time() - t, 1), 's'); assert 'Ortho ECW' in g.inner_text('#sheet') and g.locator('#sheet [data-act=map-clear]').count() == 0; shot(g, 'lapisan-ortho'); g.click('[data-act=close]'); drawn(g); shot(g, 'ecw-semua')
    look(g, *cross, 19.4); assert red(pixel(g, cross[0] + 3.5, cross[1])) and red(pixel(g, cross[0], cross[1] - 3.5)) and not red(pixel(g, cross[0] + 3.5, cross[1] + 1.5)), 'the red cross lies where its coordinate says'; shot(g, 'ecw-dekat'); look(g, cross[0] + 614.4, cross[1] - 204.8, 21); assert red(pixel(g, cross[0] + 614.4 + 3.5, cross[1] - 204.8)), 'and the one further on'
    look(g, 576402, 130000, 18.5); assert max(abs(a - b2) for a, b2 in zip(pixel(g, 576406, 130010, 2), pixel(g, 576390, 130010, 2))) < 8, 'the black border is see-through'; assert not any(n > 20000 for _, _, n in sent), 'nothing of it left the computer'
    # still there after the page was closed; the list and its points still work on top of it
    g.reload(); g.wait_for_selector('#lv-list .lvrow'); drawn(g); look(g, *cross, 19.4); assert red(pixel(g, cross[0] + 3.5, cross[1])); g.click('.lvrow >> text=Rembesan HW blok 6'); g.wait_for_selector('.lv-title'); g.click('[data-act=lv-back]')
    # ---- quick dragging and zooming: tiles that are no longer wanted are dropped, the last view is complete
    for i in range(12): g.evaluate(f"(async (i) => {{ const m = {MAP}; m.zoomTo(15 + (i * 7) % 7, {{ duration: 60 }}); }})", i); g.mouse.move(800, 400); g.mouse.down(); g.mouse.move(800 - 90 * (i % 3), 340 + 30 * (i % 4), steps=4); g.mouse.up()
    look(g, *cross, 20); assert red(pixel(g, cross[0] + 3.5, cross[1]))

    # ---- GeoTIFFs: JPEG inside (YCbCr and plain RGB), one without coordinates with its .tfw beside it, two at once
    pick(g, os.path.join(FIX, 'jpeg_ycc.tif'), os.path.join(FIX, 'jpeg_rgb.tif'), os.path.join(FIX, 'lzw_strip.tif')); told(g, 'jpeg_ycc dan jpeg_rgb dan lzw_strip siap dipakai.'); assert stored(g)['maps'].count('jpeg_rgb') == 1
    for name in ('lzw_strip', 'jpeg_rgb'):  # the newest lies on top; hidden one by one with its tick
        g.locator('#sheet li', has_text=name).locator('input[type=checkbox]').first.uncheck()
        if name == 'lzw_strip': g.click('[data-act=close]'); look(g, 576422, 130085, 20); c = pixel(g, 576422, 130085, 30); assert abs(c[0] - 122) < 14 and abs(c[1] - 96) < 14 and abs(c[2] - 76) < 14, ('plain RGB in JPEG', c); lapisan(g)
    g.click('[data-act=close]'); look(g, 576422, 130085, 20); c = pixel(g, 576422, 130085, 30); assert abs(c[0] - 122) < 14 and abs(c[1] - 96) < 14 and abs(c[2] - 76) < 14, ('YCbCr in JPEG', c)
    pick(g, plain); m = told(g, 'tidak punya koordinat'); assert '.tfw' in m, m; before = stored(g)['keys']; pick(g, tmp('tanpa koordinat.tfw'), plain); m = told(g, 'siap dipakai'); assert 'dianggap UTM 50N' in m, m; g.click('[data-act=close]'); drawn(g); look(g, 577650, 129200, 17); c = pixel(g, 577784, 129114, 3); assert abs(c[0] - 40) < 12 and abs(c[2] - 200) < 12, c; c = pixel(g, 577516, 129114, 3); assert abs(c[0] - 80) < 12, c
    # ---- what cannot be opened says why, and leaves nothing behind
    keys = stored(g); pick(g, cut); told(g, 'terpotong'); pick(g, note); told(g, 'bukan ECW atau TIFF'); pick(g, os.path.join(FIX, 'dem.tif')); told(g, 'elevasi'); pick(g, tmp('tanpa koordinat.tfw')); told(g, 'Pilih file .ecw atau .tif-nya'); assert stored(g) == keys, 'nothing left behind'
    # ---- two at once and the second is broken: the first is there and on the map, and the message says which one is not
    pick(g, os.path.join(FIX, 'grey.tif'), cut); told(g, 'terpotong.ecw: File ECW ini terpotong'); m = g.evaluate("(async () => (await (await import('./js/tilestore.js')).listMaps())[0].id)()"); assert g.evaluate(f"(async () => {{ const m = {MAP}; return !!m.getLayer('pdf-{m}'); }})()"); keys = stored(g)
    # ---- a large TIFF takes a while: there is a way out, and then it is gone; the second time it is left to finish
    pick(g, huge); g.wait_for_selector('#import-cancel:not([hidden])'); g.wait_for_function("/Membaca ortho: \\d+%/.test(document.querySelector('#layer-msg').textContent)"); shot(g, 'membaca'); g.click('#import-cancel'); told(g, 'dibatalkan'); g.wait_for_timeout(300); assert stored(g) == keys, 'cancelled: nothing left behind'
    t = time.time(); pick(g, huge); told(g, 'besar siap dipakai.'); print('TIFF 7000 x 6000:', round(time.time() - t, 1), 's'); g.click('[data-act=close]'); drawn(g); look(g, 576900, 129800, 18); c = pixel(g, 576913, 129787, 3); assert abs(c[0] - 150) < 10, c
    # ---- order, transparency, name, removal: as for the PDF maps
    lapisan(g); row = g.locator('#sheet li', has_text='besar'); row.locator('summary').click(); row.locator('[data-act=map-rename]').click(); g.fill('#ask-in', 'Ortho Desember'); g.press('#ask-in', 'Enter'); g.wait_for_selector('#sheet >> text=Ortho Desember'); row = g.locator('#sheet li', has_text='Ortho Desember'); row.locator('summary').click(); row.locator('[data-act=map-del]').click(); g.click('[data-ask=yes]'); g.wait_for_function("!document.querySelector('#sheet').textContent.includes('Ortho Desember')"); assert stored(g) == keys; g.context.close()

    # ---- no room left on the disk
    if not safari: g = page('#/buka/GAM-7K3P-Q9XD', **LAPTOP); g.wait_for_selector('#lv-list .lvrow'); drawn(g); g.context.new_cdp_session(g).send('Storage.overrideQuotaForOrigin', {'origin': s.base, 'quotaSize': 6_000_000}); pick(g, big); told(g, 'Ruang penyimpanan browser tidak cukup'); assert stored(g) == {'maps': [], 'keys': 0}; g.context.close()

    # ---- the field map on a phone: the same button, version 3
    g = page('#/peta', **PHONE); g.wait_for_selector('#code'); g.fill('#code', 'budi'); g.click('[data-act=redeem]'); g.wait_for_selector('#center-chip'); drawn(g); lapisan(g); g.locator('[data-act=ortho-pick]').scroll_into_view_if_needed(); shot(g, 'hp-lapisan'); pick(g, v3, by_click=True); told(g, 'Pit 6 v3 siap dipakai.'); g.click('[data-act=close]'); g.wait_for_timeout(300); drawn(g); shot(g, 'hp-ortho')
    c = (576400 + 51.2, 130100 - 51.2); look(g, *c, 20); assert red(pixel(g, c[0] + 3.5, c[1])); shot(g, 'hp-dekat'); g.context.close(); b.close()
assert not ERRORS, ERRORS
print('PASS: ortho from this device, ECW 2 and 3 and GeoTIFF, in Live by link and on the field map')
