"""E2E: an urgent point. Someone in the field ticks Prioritas and takes a photo; the photo is made smaller and goes to the server, the boss with only a link sees both.
With signal, without it, with a signal too weak for a photo, and on a server whose SQL is older. The real SQL behind it (tests/server.mjs). Run: python3 tests/e2e_prioritas.py [folder for pictures]   (BROWSER=webkit: the engine of Safari, where it is installed)"""
import io, os, random, sys, time, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from live_seed import *
from PIL import Image, ImageFilter
from playwright.sync_api import sync_playwright

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None; ERRORS = []
PHONE = dict(viewport={'width': 360, 'height': 740}, device_scale_factor=2, is_mobile=True, has_touch=True, geolocation={'latitude': 1.1705, 'longitude': 117.6935, 'accuracy': 4}, permissions=['geolocation']); LAPTOP = dict(viewport={'width': 1366, 'height': 768})
MAP = "(await import('./js/views/mapview.js')).liveMap()"

def picture(seed, w=4000, h=3000):  # as rough as broken rock: the camera's file is several MB
    r = random.Random(seed); im = Image.frombytes('RGB', (w // 4, h // 4), r.randbytes(w // 4 * (h // 4) * 3)).filter(ImageFilter.GaussianBlur(.8)).resize((w, h), Image.BICUBIC); im = Image.blend(im, Image.new('RGB', (w, h), (120 + seed * 9 % 60, 96, 70)), .3); out = io.BytesIO(); im.save(out, 'JPEG', quality=94)
    return {'name': 'IMG.jpg', 'mimeType': 'image/jpeg', 'buffer': out.getvalue()}

with Server(8910) as s, sync_playwright() as p:
    F = seed(s); s.person('Pimpinan', 'tamu', 'gam7k3pq9xd'); U = s.base + '/web/'; safari = os.environ.get('BROWSER') == 'webkit'; b = p.webkit.launch() if safari else p.chromium.launch(args=GL)
    def page(hash_, **o):
        c = b.new_context(timezone_id=ZONE, locale='id-ID', accept_downloads=True, **o); None if safari else c.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js')); g = c.new_page(); g.on('pageerror', lambda e: ERRORS.append(str(e))); g.goto(U + hash_); return g
    def sign_in(g, code): g.wait_for_selector('#code'); g.fill('#code', code); g.click('[data-act=redeem]'); g.wait_for_selector('#center-chip')
    def ready(g): until(g, lambda: g.evaluate(f"(async () => {{ const m = {MAP}; return !!m && m.loaded(); }})()"), 40000)
    def toast(g, text): g.wait_for_selector(f'#toast.show >> text={text}', timeout=20000)
    def shot(g, name):
        if SHOTS: g.wait_for_timeout(700); g.screenshot(path=os.path.join(SHOTS, f'{name}.png'))
    files = lambda: s.sql("select name, (metadata->>'size')::int as size from storage.objects where bucket_id = 'photos' order by created_at")
    urgent = lambda: {r['name'] for r in s.sql("select name from feature where attrs->>'prioritas' = 'true' and not deleted")}
    marks = lambda g: g.evaluate(f"(async () => {{ const m = {MAP}; return [...new Set(m.queryRenderedFeatures({{ layers: ['urgent', 'urgent-line'].filter((l) => m.getLayer(l)) }}).map((f) => f.properties.name))]; }})()")
    def until(g, test, ms=20000):
        for _ in range(ms // 200):
            if test(): return
            g.wait_for_timeout(200)
        raise AssertionError('did not happen in time')
    def shut(g):
        if g.locator('#sheet').is_visible(): g.tap('#sheet [data-act=close]'); g.wait_for_timeout(300)
    def record(g, type_, name, tick=True, photo=None):  # + , a type, the form, and the camera when there is a photo
        ready(g); shut(g); g.tap('[data-act=plus]'); g.tap(f'.tile[data-type={type_}]'); g.wait_for_selector('#name'); g.fill('#name', name)
        if tick: g.locator('#prio-row').scroll_into_view_if_needed(); g.tap('#prio-row'); assert g.is_checked('#prio')
        if not photo: g.tap('[data-act=save]'); g.wait_for_selector('#center-chip'); return
        with g.expect_file_chooser() as fc: g.tap('#save-photo')
        fc.value.set_files(photo); g.wait_for_selector('#center-chip')
    def open_point(g, name):
        ready(g); shut(g); g.tap('[data-act=layers]'); g.tap('#sheet [data-tab=titik]'); g.fill('#list-q', name); g.tap(f'#list li:has-text("{name}") b'); g.wait_for_timeout(900)
        x, y = g.evaluate("(() => { const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"); g.touchscreen.tap(x, y); g.wait_for_selector(f'#sheet .sheet-head >> text={name}'); g.wait_for_timeout(400)

    # ---- in the field, with signal: tick Prioritas, take the photo, done
    budi = page('#/peta', **PHONE); sign_in(budi, 'budi'); ready(budi); budi.tap('[data-act=plus]'); budi.tap('.tile[data-type=failure]'); budi.wait_for_selector('#name'); budi.fill('#name', 'Longsor jalan hauling'); assert not budi.is_checked('#prio')
    budi.locator('#prio-row').scroll_into_view_if_needed(); budi.tap('#prio-row'); shot(budi, 'prio-form'); big = picture(1); assert len(big['buffer']) > 2_500_000
    with budi.expect_file_chooser() as fc: budi.tap('#save-photo')
    until(budi, lambda: 'Longsor jalan hauling' in urgent())  # the point is on its way before the camera is back
    fc.value.set_files(big); toast(budi, 'Foto tersimpan, sedang dikirim ke server'); until(budi, lambda: len(files()) == 1); f = files()[0]; print('a photo of', len(big['buffer']) // 1024, 'KB arrives as', f['size'] // 1024, 'KB'); assert 60_000 < f['size'] <= 400_000
    ready(budi); until(budi, lambda: 'Longsor jalan hauling' in marks(budi)); shot(budi, 'prio-peta'); open_point(budi, 'Longsor jalan hauling'); assert budi.locator('.urgent .lvl').inner_text() == 'Prioritas'; budi.wait_for_selector('.photos i.ok'); assert '1 foto di server.' in budi.inner_text('.photos .hint') and budi.locator('[data-act=photo-send]').count() == 0; shot(budi, 'prio-titik')

    # ---- the boss, with only the link: on top of the list, on the map, with the photo; to look at, not to change
    boss = page('#/buka/GAM-7K3P-Q9XD', **LAPTOP); boss.wait_for_selector('#lv-list .lvrow'); top = boss.locator('.lv-warn button').first; assert 'Prioritas' in top.inner_text() and 'Longsor jalan hauling' in top.inner_text() and 'Budi Santoso' in top.inner_text(); shot(boss, 'prio-live')
    top.click(); boss.wait_for_function("document.querySelector('.lv-item .ph img')?.naturalWidth === 1600"); assert boss.locator('.ph').count() == 1 and boss.locator('.ph i, .ph.add').count() == 0; until(boss, lambda: 'Longsor jalan hauling' in marks(boss)); shot(boss, 'prio-live-buka')
    boss.click('.ph'); boss.wait_for_selector('#ask .pic img'); assert boss.locator('[data-ask=extra]').count() == 0; boss.click('[data-ask=no]')

    # ---- no signal at the pit bottom: point and photo wait together, also after the app was closed, and arrive in the right order
    s.net('down'); record(budi, 'rembesan', 'Rembesan toe blok 7', photo=picture(2, 1600, 1200)); budi.context.set_offline(False); toast(budi, 'Foto tersimpan'); budi.wait_for_timeout(500); budi.reload(); budi.wait_for_selector('#center-chip'); budi.evaluate("location.hash = '#/kirim'"); budi.wait_for_selector('h2 >> text=Belum terkirim')
    t = budi.locator('section', has_text='Belum terkirim').inner_text(); assert 'Rembesan toe blok 7' in t and 'Foto Rembesan toe blok 7' in t, t; assert budi.locator('.list.rows li').count() >= 2; shot(budi, 'prio-kirim'); assert len(files()) == 1
    s.net('ok'); budi.tap('[data-act=sync-now]'); until(budi, lambda: len(files()) == 2); budi.wait_for_selector('text=Semua data dari HP ini sudah sampai ke server'); assert 'Foto Rembesan toe blok 7' in budi.inner_text('.log')

    # ---- a signal that carries a point but not a photo: the photo waits, the next point does not wait for it
    s.net('nophoto'); budi.evaluate("location.hash = '#/peta'"); budi.wait_for_selector('#center-chip'); record(budi, 'culvert', 'Culvert runtuh', photo=picture(3, 1600, 1200)); toast(budi, 'Foto tersimpan'); until(budi, lambda: 'Culvert runtuh' in urgent()); budi.wait_for_timeout(1500)
    record(budi, 'pengamatan', 'Titik biasa', tick=False); until(budi, lambda: s.sql("select 1 from feature where name = 'Titik biasa'") != []); assert len(files()) == 2 and 'Titik biasa' not in urgent()
    s.net('ok'); budi.reload(); budi.wait_for_selector('#center-chip'); until(budi, lambda: len(files()) == 3)

    # ---- signed out with a photo still waiting: it goes after signing in again. A point the supervisor removed meanwhile: the photo stays and says why
    s.net('nophoto'); budi.evaluate("location.hash = '#/peta'"); record(budi, 'pengamatan', 'Batu gantung', photo=picture(8, 1600, 1200)); toast(budi, 'Foto tersimpan'); until(budi, lambda: 'Batu gantung' in urgent()); budi.tap('.corner'); budi.wait_for_timeout(300); budi.tap('#logout'); budi.wait_for_selector('#ask >> text=1 data belum terkirim'); budi.tap('[data-ask=yes]'); budi.wait_for_selector('#code'); s.net('ok'); budi.reload(); sign_in(budi, 'budi'); until(budi, lambda: len(files()) == 4)
    s.net('nophoto'); record(budi, 'pengamatan', 'Salah catat', photo=picture(9, 1600, 1200)); toast(budi, 'Foto tersimpan'); until(budi, lambda: 'Salah catat' in urgent()); s.sql("update feature set deleted = true, synced_at = now() where name = 'Salah catat'"); s.net('ok'); budi.reload(); budi.wait_for_selector('#center-chip'); budi.wait_for_timeout(1500); budi.evaluate("location.hash = '#/kirim'"); budi.wait_for_selector('[data-act=sync-now]'); budi.tap('[data-act=sync-now]'); budi.wait_for_selector('h2 >> text=Ditolak'); assert 'Fotonya tetap ada di HP ini' in budi.inner_text('#list'); shot(budi, 'prio-ditolak'); budi.tap('[data-act=ph-drop]'); budi.wait_for_selector('h2 >> text=Ditolak', state='hidden'); assert len(files()) == 4
    s.net('nophoto'); budi.evaluate("location.hash = '#/peta'"); record(budi, 'pengamatan', 'Dihapus sendiri', photo=picture(10, 1600, 1200)); toast(budi, 'Foto tersimpan'); until(budi, lambda: 'Dihapus sendiri' in urgent()); budi.evaluate("location.hash = '#/catat?id=%s'" % s.sql("select id from feature where name = 'Dihapus sendiri'")[0]['id']); budi.tap('[data-act=remove]'); budi.tap('[data-ask=yes]'); toast(budi, 'Dihapus sendiri dihapus'); s.net('ok')
    budi.evaluate("location.hash = '#/kirim'"); budi.wait_for_selector('[data-act=sync-now]'); budi.tap('[data-act=sync-now]'); budi.wait_for_selector('text=Semua data dari HP ini sudah sampai ke server'); assert len(files()) == 4 and budi.locator('h2 >> text=Ditolak').count() == 0; budi.evaluate("location.hash = '#/peta'")

    # ---- the photo hangs at the pit bottom, then a better signal: the button starts it again at once, it does not wait for the three minutes of the old one
    s.net('nophoto'); record(budi, 'pengamatan', 'Dinding basah', photo=picture(11, 1600, 1200)); toast(budi, 'Foto tersimpan'); until(budi, lambda: 'Dinding basah' in urgent()); budi.wait_for_timeout(21000); s.net('ok'); budi.evaluate("location.hash = '#/kirim'"); budi.wait_for_selector('text=Foto Dinding basah'); t0 = time.time(); budi.tap('[data-act=sync-now]'); toast(budi, '1 data terkirim'); assert len(files()) == 5 and time.time() - t0 < 15, time.time() - t0; budi.evaluate("location.hash = '#/peta'")

    # ---- a server whose SQL is older than the app: the photo waits and says why, nothing is lost
    s.sql("alter table storage.objects drop constraint objects_bucket_id_fkey"); s.sql("delete from storage.buckets where id = 'photos'"); record(budi, 'foto', 'Retakan baru', photo=picture(4, 1600, 1200)); toast(budi, 'Foto tersimpan'); until(budi, lambda: 'Retakan baru' in urgent()); budi.evaluate("location.hash = '#/kirim'"); budi.wait_for_selector('text=Foto Retakan baru'); budi.tap('[data-act=sync-now]'); toast(budi, 'Server belum diperbarui'); assert budi.locator('h2 >> text=Ditolak').count() == 0
    s.sql("insert into storage.buckets (id, name, public) values ('photos', 'photos', false)"); budi.wait_for_timeout(300); budi.tap('[data-act=sync-now]'); until(budi, lambda: len(files()) == 6)

    # ---- someone else's point: a photo added there stays on the phone until it is sent by hand; no mark, because the point is not his
    joko = page('#/peta', **PHONE); sign_in(joko, 'joko'); ready(joko); open_point(joko, 'Rembesan HW blok 6'); assert joko.locator('.urgent').count() == 0
    with joko.expect_file_chooser() as fc: joko.tap('[data-act=photo-pick]')
    fc.value.set_files([picture(5, 1600, 1200), picture(6, 1200, 1600)]); toast(joko, '2 foto tersimpan di HP ini'); joko.wait_for_selector('text=Foto hanya ada di HP ini.'); joko.wait_for_timeout(500); assert len(files()) == 6; shot(joko, 'prio-kirim-manual')
    joko.tap('[data-act=photo-send]'); joko.wait_for_selector('#ask >> text=Kirim 2 foto ke server?'); assert joko.locator('[data-ask=extra]').count() == 0; joko.tap('[data-ask=yes]'); until(joko, lambda: len(files()) == 8); joko.wait_for_selector('text=2 foto di server.'); assert 'Rembesan HW blok 6' not in urgent()
    # his own point, marked later while sending: Prioritas and photo in one step
    record(joko, 'tension_crack', 'Crack di crest', tick=False, photo=picture(7, 1600, 1200)); toast(joko, 'Foto tersimpan di HP ini'); open_point(joko, 'Crack di crest'); joko.tap('[data-act=photo-send]'); joko.wait_for_selector('[data-ask=extra] >> text=Prioritas'); shot(joko, 'prio-tanya'); joko.tap('[data-ask=extra]'); until(joko, lambda: len(files()) == 9 and 'Crack di crest' in urgent())
    # what he may not take away stays; what he sent himself goes for everyone
    open_point(joko, 'Longsor jalan hauling'); joko.wait_for_selector('.ph img'); joko.tap('.ph'); joko.tap('[data-ask=extra]'); joko.wait_for_selector('#ask >> text=hilang dari server'); joko.tap('[data-ask=yes]'); toast(joko, 'hanya bisa dihapus pengirimnya'); assert len(files()) == 9
    open_point(joko, 'Rembesan HW blok 6'); joko.wait_for_selector('.photos i.ok'); joko.tap('.ph >> nth=0'); joko.tap('[data-ask=extra]'); joko.wait_for_selector('#ask >> text=hilang dari server'); joko.tap('[data-ask=yes]'); until(joko, lambda: len(files()) == 8); joko.wait_for_selector('text=1 foto di server.')

    # ---- a line can be urgent too; dealt with: the mark goes everywhere, the photo stays
    line = s.sql("select id from feature where name = 'Line crack crest timur'")[0]['id']; joko.evaluate("(id) => { location.hash = `#/catat?id=${id}`; }", line); joko.wait_for_selector('#prio-row'); joko.tap('#prio-row'); joko.tap('[data-act=save]'); until(joko, lambda: 'Line crack crest timur' in urgent()); boss.click('[data-act=lv-back]'); boss.click('[data-act=lv-again]'); boss.wait_for_selector('.lv-warn >> text=Line crack crest timur'); until(boss, lambda: 'Line crack crest timur' in marks(boss)); assert boss.locator('[data-act=lv-urgent]').count() == 1, 'four, and a way to the rest'; boss.click('[data-act=lv-urgent]'); assert boss.locator('.lv-warn .lvl3').count() >= 5; shot(boss, 'prio-live-banyak')
    budi.evaluate("location.hash = '#/peta'"); budi.wait_for_selector('#center-chip'); open_point(budi, 'Longsor jalan hauling'); budi.tap('[data-act=urgent-off]'); toast(budi, 'Tanda prioritas dihapus'); until(budi, lambda: 'Longsor jalan hauling' not in urgent()); assert budi.locator('.urgent').count() == 0 and budi.locator('.ph img').count() == 1
    boss.click('[data-act=lv-again]'); boss.wait_for_function("!document.querySelector('.lv-warn').textContent.includes('Longsor jalan hauling')")

    # ---- the admin's backup holds the photos, and only then offers to clear what is older than a week and no longer urgent
    s.sql("update storage.objects set created_at = now() - interval '9 days' where bucket_id = 'photos'"); a = page('#/masuk-admin', **LAPTOP); a.fill('#email', 'admin@uji'); a.fill('#pw', 'demo'); a.click('[data-act=login]'); a.wait_for_selector('[data-act=backup]')
    with a.expect_download(timeout=30000) as d: a.click('[data-act=backup]')
    z = zipfile.ZipFile(d.value.path()); pics = [n for n in z.namelist() if n.endswith('.jpg')]; assert len(pics) == 8 and any(n.startswith('foto/Utara/Longsor jalan hauling/') for n in pics), pics; assert Image.open(io.BytesIO(z.read(pics[0]))).size[0] >= 1200
    a.wait_for_selector('#ask >> text=Hapus 2 foto lama dari server?'); shot(a, 'prio-arsip'); a.click('[data-ask=yes]'); toast(a, '2 foto dihapus dari server'); assert len(files()) == 6; b.close()
assert not ERRORS, ERRORS
print('PASS: urgent points with their photos, sent small, seen by link, waiting without signal')
