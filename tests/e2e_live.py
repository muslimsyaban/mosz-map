"""E2E: Live, used the way people use it: the operation team on a phone, geotech on a laptop, signal lost half way, a username switched off.
The real SQL behind it (tests/server.mjs) with an invented mine (live_seed.py). Run: python3 tests/e2e_live.py [folder for pictures]"""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from live_seed import *
from playwright.sync_api import sync_playwright

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
PHONE = dict(viewport={'width': 393, 'height': 800}, device_scale_factor=2, is_mobile=True, has_touch=True); ERRORS = []
MAP = "(await import('./js/views/mapview.js')).liveMap()"  # the map on screen
with Server(8903) as s, sync_playwright() as p:
    F = seed(s); U = s.base + '/web/'; b = p.chromium.launch(args=GL)
    def page(hash_='', **o):
        c = b.new_context(timezone_id=ZONE, locale='id-ID', permissions=['clipboard-read', 'clipboard-write'], **(o or PHONE)); c.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
        c.add_init_script("navigator.geolocation.watchPosition = () => { window.__gpsAsked = true; return 1; };"); g = c.new_page(); g.on('pageerror', lambda e: ERRORS.append(str(e))); g.asked = []; g.on('request', lambda r: g.asked.append(f"{r.method} {r.url.split('/v1/')[-1]}") if '/rest/v1/' in r.url else None)
        g.clock.install(); g.goto(U + hash_); return g
    def sign_in(g, code): g.wait_for_selector('#code'); g.fill('#code', code); g.click('[data-act=redeem]')
    def ready(g): g.wait_for_function(f"(async () => {{ const m = {MAP}; return !!m && m.loaded() && !!m.getSource('lv-people'); }})()", timeout=40000)
    on_map = lambda g, src: g.evaluate(f"(async (s) => {{ const x = {MAP}.getSource(s); return x ? (await x.getData()).features.map((f) => f.properties) : []; }})", src)
    names = lambda g: g.locator('#lv-list .lvrow b').all_inner_texts()
    hash_of = lambda g: g.evaluate('location.hash')
    minute = lambda g: g.clock.fast_forward(61000)
    def shot(g, name):
        if SHOTS: g.wait_for_timeout(900); g.screenshot(path=os.path.join(SHOTS, f'{name}.png'))
    def at_top(g): g.wait_for_selector('#lv-tabs .tab', state='visible')

    # ---- the link that is sent to the operation team opens Live after signing in; without it the app opens where it always did
    g = page(); sign_in(g, 'operasi'); g.wait_for_function("location.hash === '#/data'"); g.context.close()
    g = page('#/live'); sign_in(g, 'operasi'); g.wait_for_selector('#lv-list .lvrow'); assert hash_of(g) == '#/live'; ready(g); assert not g.evaluate('window.__gpsAsked'), 'a screen to look at does not ask where you are'

    # ---- a link that needs no signing in: straight to Live, only to look, and it does not push out who is signed in already
    s.person('Pimpinan', 'tamu', 'gam7k3pq9xd'); s.person('Pimpinan 2', 'tamu', 'link2'); role = "import('./js/config.js').then(() => JSON.parse(localStorage.gp_me).name)"
    v = page('#/buka/GAM-7K3P-Q9XD'); v.wait_for_selector('#lv-list .lvrow'); assert hash_of(v) == '#/live' and v.evaluate(role) == 'Pimpinan' and v.locator('#code').count() == 0; ready(v); shot(v, 'link')
    v.evaluate("location.hash = '#/peta'"); v.wait_for_selector('#center-chip'); assert v.locator('[data-act=plus]').count() == 0, 'nothing to add for a viewer'
    v.goto('about:blank'); v.goto(U + '#/buka/GAM-7K3P-Q9XD'); v.wait_for_selector('#lv-list .lvrow'); v.evaluate("location.hash = '#/buka/link2'"); v.wait_for_function(f"{role}.then((n) => n === 'Pimpinan 2')"); v.wait_for_selector('#lv-list .lvrow')
    s.sql("select revoke_code('gam7k3pq9xd')", who='admin'); v.evaluate("location.hash = '#/buka/GAM-7K3P-Q9XD'"); v.wait_for_selector('text=Link ini sudah tidak berlaku'); v.context.close()
    v = page('#/buka/joko'); v.wait_for_selector('text=Link ini sudah tidak berlaku'); v.goto(U + '#/peta'); v.wait_for_selector('#code'); v.context.close()  # a code that may write is no link
    v = page(); sign_in(v, 'budi'); v.wait_for_selector('#center-chip'); v.evaluate("location.hash = '#/buka/link2'"); v.wait_for_selector('#lv-list .lvrow'); assert v.evaluate(role) == 'Budi Santoso'; v.context.close()

    # ---- the latest: summary, warning, and a map that shows what the list shows
    t = g.inner_text('#lv-head h1').replace('\n', ' '); assert re.match(r'Hari ini 2 titik, 1 garis, dan \d bacaan dari 2 orang', t), t; assert 'CM_P6_01' in g.inner_text('.lv-warn')
    assert names(g)[0] == 'Rembesan HW blok 6' and 'Culvert C3 tersumbat' in names(g) and 'Pengamatan' in names(g), 'a point without a name goes by its type'; shot(g, 'latest')
    INST = ('CM_', 'NGP_', 'DH_'); assert not [x for x in names(g) if x.startswith(INST)] and not on_map(g, 'inst'), 'points and lines only, until readings are asked for'; g.select_option('[data-key=type]', 'semua'); g.wait_for_timeout(300); assert {'CM_P6_01', 'NGP_01', 'DH_01'} <= set(names(g)) and 'CM_P6_01' in {x['iid'] for x in on_map(g, 'inst')}
    assert {'Rembesan HW blok 6', 'Batas Pit Utara', 'Batas Pit Selatan'} <= {x['name'] for x in on_map(g, 'features')}; assert {x['lbl'] for x in on_map(g, 'lv-people')} == {'lbl:Budi Santoso', 'lbl:Joko Purnomo'}
    g.select_option('[data-key=pit]', 'Selatan'); g.wait_for_timeout(300); assert 'Rembesan HW blok 6' not in names(g) and 'Culvert C3 tersumbat' in names(g); assert 'Batas Pit Utara' not in {x['name'] for x in on_map(g, 'features')}
    g.select_option('[data-key=pit]', ''); g.select_option('[data-key=type]', 'crack'); assert set(names(g)) == {'CM_P6_01', 'CM_P6_02', 'CM_S_01', 'CM_S_02'}; g.wait_for_timeout(300); assert {x['iid'] for x in on_map(g, 'inst')} == set(names(g)); g.select_option('[data-key=type]', 'semua')
    g.select_option('[data-key=days]', '1'); assert 'Culvert C3 tersumbat' not in names(g); g.select_option('[data-key=days]', '0'); assert g.locator('#lv-list .lvrow').count() == 60; g.click('text=/Tampilkan \\d+ lagi/'); assert g.locator('#lv-list .lvrow').count() > 60
    g.reload(); g.wait_for_selector('#lv-list .lvrow'); assert g.input_value('[data-key=days]') == '0', 'the choice is remembered'; g.select_option('[data-key=days]', '7'); ready(g)

    # ---- open one, go back to the same place in the list; Back works in the browser and in the Android app
    top = lambda: g.evaluate("document.querySelector('#lv').scrollTop"); r = g.locator('#lv-list .lvrow').nth(11); r.scroll_into_view_if_needed(); g.wait_for_timeout(100); y = top(); assert y > 100; title = names(g)[11]; r.tap(); g.wait_for_selector('.lv-title h1'); assert g.inner_text('.lv-title h1') == title and top() == 0
    g.go_back(); at_top(g); assert abs(top() - y) < 3 and hash_of(g) == '#/live'; g.click('.lvrow >> text=Rembesan HW blok 6'); g.wait_for_selector('.lv-title'); assert g.evaluate('window.__onBack()') is True; at_top(g); g.click('.lv-big'); assert not g.is_visible('#lv'); assert g.evaluate('window.__onBack()') is True and g.is_visible('#lv')

    # ---- a point: everything about it; then the same one with a finger on the map, and the person who stands above it
    g.click('.lvrow >> text=Rembesan HW blok 6'); g.wait_for_selector('.lv-title'); t = g.inner_text('.lv-item'); assert all(k in t for k in ['Rembesan air, Pit Utara', 'Puritan belum sampai', 'Debit perkiraan', 'Sedang', '18,4 mdpl', 'Dicatat Budi Santoso, 1']), t; g.wait_for_timeout(1100); shot(g, 'point')
    g.click('.lv-item [data-act=copy]'); assert g.evaluate('navigator.clipboard.readText()') == 'E 577180 N 129241 Z 18,4 50N', g.evaluate('navigator.clipboard.readText()'); m = re.search(r'query=([\d.]+),([\d.]+)', g.get_attribute('text=Google Maps', 'href')); assert abs(float(m[1]) - 1.169) < .003 and abs(float(m[2]) - 117.6935) < .003
    x, y = g.evaluate(f"(async () => {{ const m = {MAP}, k = m.getContainer().getBoundingClientRect(), p = m.project(m.getCenter()); return [k.left + p.x, k.top + p.y]; }})()")
    g.click('[data-act=lv-back]'); at_top(g); g.wait_for_timeout(300); g.touchscreen.tap(x, y); g.wait_for_selector('.lv-title h1 >> text=Rembesan HW blok 6', timeout=6000); g.click('[data-act=lv-back]'); at_top(g); g.touchscreen.tap(x, y - 34); g.wait_for_selector('.lv-title h1 >> text=Budi Santoso', timeout=6000); assert 'Tension crack jalan RL 60' in names(g)
    g.click('[data-act=lv-back]'); at_top(g); g.click('.lvrow >> text=Line crack crest timur'); g.wait_for_selector('.lv-title'); assert re.search(r'Panjang\s+1[5-6]\d m', g.inner_text('.lv-item')); g.wait_for_timeout(200); assert g.evaluate(f"(async () => (await {MAP}.getSource('lv-line').getData()).geometry.coordinates.length)()") == 4; g.click('[data-act=lv-back]'); at_top(g)

    # ---- instruments: what needs a look first, the chart read with a finger and with arrow keys
    g.click('#lv-tabs >> text=Bacaan alat'); g.wait_for_selector('#lv-head >> text=/dari 9 alat dibaca hari ini/'); assert names(g)[0] == 'CM_P6_01'; g.wait_for_timeout(300); assert {x['iid'] for x in on_map(g, 'inst')} == {'CM_P6_01', 'CM_P6_02', 'CM_S_01', 'CM_S_02', 'NGP_01', 'NGP_02', 'NGP_03', 'DH_01'}, 'without a coordinate it is not on the map'; shot(g, 'instruments')
    g.click('.lvrow >> text=CM_P6_01'); g.wait_for_selector('#lv-chart svg'); now = g.inner_text('#lv-cells'); shot(g, 'crack'); g.evaluate("document.querySelector('#lv-chart').scrollIntoView()"); k = g.locator('#lv-chart svg').bounding_box(); g.touchscreen.tap(k['x'] + k['width'] * .4, k['y'] + 90); assert g.inner_text('#lv-cells') != now and f' {TODAY.day} ' not in g.inner_text('#lv-day')
    g.focus('#lv-chart svg'); old = g.inner_text('#lv-day'); g.keyboard.press('ArrowRight'); assert g.inner_text('#lv-day') != old; g.click('text=30 hari'); assert g.get_attribute('.lv-range [data-v="30"]', 'aria-pressed') == 'true'; g.click('#lv-hist summary'); assert g.locator('#lv-hist tbody tr').count() > 40; g.click('[data-act=lv-back]')
    for id, word in [('NGP_01', 'Muka air tanah, mdpl'), ('NGP_03', 'Kedalaman air dari permukaan, m'), ('DH_02', 'Koordinat alat ini belum diisi')]: at_top(g); g.click(f'.lvrow >> text={id}'); g.wait_for_selector(f'.lv-item >> text={word}'); g.wait_for_selector('.lv-item >> text=/Hujan Pit/'); g.click('[data-act=lv-back]')

    # ---- people; the layers of the map screen; an instrument chosen there opens here, and nothing can be recorded here
    at_top(g); g.click('#lv-tabs >> text=Orang'); g.wait_for_selector('#lv-head >> text=bukan posisi GPS'); assert names(g) == ['Budi Santoso', 'Joko Purnomo'], 'Sari only drew the pit limits, in the office'; shot(g, 'people')
    g.click('[data-act=layers]'); g.wait_for_selector('#sheet [data-tab=inst]'); g.click('#sheet [data-tab=inst]'); g.wait_for_selector('#sheet li[data-id=NGP_02]'); assert g.locator('#sheet [data-act=add-titik]:visible').count() == 0; g.click('#sheet li[data-id=NGP_02] b'); g.wait_for_selector('.lv-title h1 >> text=NGP_02')
    g.click('[data-act=lv-go]'); g.wait_for_function("location.hash === '#/peta'"); g.wait_for_selector('#nav-chip >> text=NGP_02'); g.click('[data-act=nav-stop]'); g.goto(U + '#/live'); at_top(g); g.click('#lv-tabs >> text=Terbaru'); ready(g)
    bad = [r for r in g.asked if not re.match(r'(GET (member|feature|instrument|reading|rainfall|workspace|surface)\?|POST rpc/(me|my_types|deleted_since|redeem_code|server_photos)$)', r)]; assert not bad, bad

    # ---- news comes in by itself, with what was changed and removed; asked little by little, not everything every time
    minute(g); g.wait_for_timeout(600); g.asked.clear(); new = s.point('failure', '<img src=x onerror="window.hacked=1">', 'Utara', [577010, 129010], 'Joko Purnomo', 0); s.sql('update feature set synced_at = now() where id = $1', new)
    s.sql("update feature set name = 'Rembesan mengering', updated_at = now(), synced_at = now(), updated_by = $2 where id = $1", F['seep'], s.id['Sari']); s.sql('update feature set deleted = true, synced_at = now() where id = $1', F['crack']); minute(g); g.wait_for_selector('.lvrow >> text=Rembesan mengering')
    N = names(g); assert '<img src=x onerror="window.hacked=1">' in N and 'Tension crack jalan RL 60' not in N and not g.evaluate('window.hacked'); assert 'Sari, diubah' in g.inner_text('.lvrow >> nth=0'); assert g.locator('.lvrow:has(.tag) b').all_inner_texts() == N[:2], 'marked as new, the older ones not'; g.wait_for_timeout(300); assert any(x['name'].startswith('<img') for x in on_map(g, 'features'))
    assert sorted({r.split('?')[0] for r in g.asked}) == ['GET feature', 'POST rpc/deleted_since'], g.asked
    s.reading('CM_P6_02', TODAY, {'h': 9.9, 'v': 0}, 'Budi Santoso', NOW); g.asked.clear(); g.clock.fast_forward(301000); g.wait_for_selector('.lv-warn >> text=CM_P6_02'); assert 'Awas' in g.inner_text('.lv-warn'); assert all('date=gte.' in r for r in g.asked if 'reading?' in r) and any('reading?' in r for r in g.asked), g.asked
    g.click('.lv-warn >> text=CM_P6_02'); g.wait_for_selector('#lv-hist'); g.click('#lv-hist summary'); assert g.locator('#lv-hist tbody tr').count() > 40, 'the older readings are still there'; g.click('[data-act=lv-back]')

    # ---- signal lost: the last data stays, also after the app is closed and opened again; weak signal does not freeze the screen
    at_top(g); s.net('down'); g.click('#lv-again'); g.wait_for_selector('#lv-at >> text=/Tanpa sinyal, data/'); assert 'Rembesan mengering' in names(g); g.reload(); g.wait_for_selector('.lvrow >> text=Rembesan mengering'); g.wait_for_selector('#lv-at >> text=/Tanpa sinyal/'); shot(g, 'no-signal')
    s.net('hang'); minute(g); g.wait_for_timeout(200); g.click('.lvrow >> text=Rembesan mengering'); g.wait_for_selector('.lv-title', timeout=2000); g.click('[data-act=lv-back]'); g.clock.fast_forward(16000); g.wait_for_selector('#lv-at >> text=/Tanpa sinyal/'); s.net('ok'); minute(g); g.wait_for_selector('#lv-at >> text=/Diperbarui/')

    # ---- rights as in the rest of the app: one pit, no instruments; a username switched off is out at the next minute
    s.person('Tamu Selatan', 'tamu', 'selatan', ['Selatan']); g = page('#/live'); sign_in(g, 'selatan'); g.wait_for_selector('.lvrow >> text=Culvert C3'); assert not any('Rembesan' in x for x in names(g)) and g.locator('[data-key=pit]').count() == 0; g.click('#lv-tabs >> text=Bacaan alat'); g.wait_for_selector('text=Belum ada alat yang bisa dilihat')
    s.sql("select revoke_code('selatan')", who='admin'); minute(g); g.wait_for_selector('text=sudah tidak aktif'); assert hash_of(g) == '#/kode'

    # ---- side by side on a laptop, and nothing falls off the screen on any other; Peta keeps its own place on the map
    for size, o in {'laptop': dict(viewport={'width': 1360, 'height': 800}), 'small': dict(viewport={'width': 320, 'height': 533}, is_mobile=True, has_touch=True), 'turned': dict(viewport={'width': 780, 'height': 360}, is_mobile=True, has_touch=True), 'tablet': dict(viewport={'width': 800, 'height': 1280}, is_mobile=True, has_touch=True)}.items():
        g = page('#/live', **o); sign_in(g, 'sari'); g.wait_for_selector('#lv-list .lvrow'); ready(g); shot(g, size)
        for tab in ['Terbaru', 'Bacaan alat', 'Orang']:
            g.click(f'#lv-tabs >> text={tab}'); g.wait_for_timeout(150); w = g.evaluate("[document.documentElement.scrollWidth - innerWidth, document.querySelector('#lv').scrollWidth - document.querySelector('#lv').clientWidth]"); assert max(w) <= 0, (size, tab, w)
        g.click('#lv-tabs >> text=Bacaan alat'); g.click('.lvrow >> text=CM_P6_01'); g.wait_for_selector('#lv-chart svg'); w = g.evaluate("document.querySelector('#lv').scrollWidth - document.querySelector('#lv').clientWidth"); assert w <= 0, (size, w); shot(g, f'{size}-crack')
        a, c = g.locator('#lv').bounding_box(), g.locator('.mapbox').bounding_box(); assert (abs(a['x'] + a['width'] - c['x']) < 2) if size in ('laptop', 'turned') else abs(c['y'] + c['height'] - a['y']) < 2, (size, a, c)
        if size == 'laptop':
            g.click('#nav a[href="#/peta"]'); g.wait_for_selector('#center-chip'); g.wait_for_timeout(600); v = g.evaluate("localStorage.gp_view"); g.click('#nav a[href="#/live"]'); g.wait_for_selector('#lv-list .lvrow'); ready(g); g.wait_for_timeout(700); assert g.evaluate("localStorage.gp_view") == v and g.evaluate("!!localStorage.gp_live_view")

    # ---- a device that cannot draw the map still has the list
    c = b.new_context(timezone_id=ZONE, locale='id-ID', **PHONE); c.add_init_script("const a = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...x) { return /webgl/.test(t) ? null : a.call(this, t, ...x); };"); g = c.new_page(); g.goto(U + '#/live'); sign_in(g, 'operasi'); g.wait_for_selector('text=Peta tidak bisa ditampilkan di sini'); g.click('#lv-tabs >> text=Bacaan alat'); g.click('.lvrow >> text=CM_P6_01'); g.wait_for_selector('#lv-chart svg')
    assert not ERRORS, ERRORS; print('PASS e2e_live')
