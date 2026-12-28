"""E2E: instruments in use or not, corrected from the tables instead of one by one on the map, and the crack meter's chart with its switches.
The real SQL behind it (tests/server.mjs) with an invented mine (live_seed.py). Run: python3 tests/e2e_alat.py [folder for pictures]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from live_seed import *
from playwright.sync_api import sync_playwright

GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']; SHOTS = sys.argv[1] if len(sys.argv) > 1 else None; ERRORS = []
PHONE = dict(viewport={'width': 360, 'height': 760}, device_scale_factor=2, is_mobile=True, has_touch=True); LAPTOP = dict(viewport={'width': 1366, 'height': 768})
with Server(8905) as s, sync_playwright() as p:
    seed(s); U = s.base + '/web/'; b = p.chromium.launch(args=GL)
    for k in ('crack', 'gwl', 'drainhole'):
        for who in ('Budi Santoso', 'Sari'): s.sql('select set_permission($1, $2, true, true)', s.id[who], k, who='admin')
    def page(hash_, size):
        c = b.new_context(timezone_id=ZONE, locale='id-ID', **size); c.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js')); g = c.new_page(); g.on('pageerror', lambda e: ERRORS.append(str(e))); g.goto(U + hash_); return g
    def sign_in(g, code): g.wait_for_selector('#code'); g.fill('#code', code); g.click('[data-act=redeem]')
    def shot(g, name):
        if SHOTS: g.wait_for_timeout(700); g.screenshot(path=os.path.join(SHOTS, f'{name}.png'))
    def said(g, text): g.wait_for_selector(f'#toast.show >> text={text}')
    def fits(g, where): w = g.evaluate('document.documentElement.scrollWidth - innerWidth'); assert w <= 0, (where, w)
    row = lambda id: s.sql('select * from instrument where id = $1', id)[0]
    on_map = lambda g: g.evaluate("(async () => { const m = (await import('./js/views/mapview.js')).liveMap(); return m.queryRenderedFeatures({ layers: ['inst'] }).map((f) => f.properties.iid).sort(); })()")
    def map_ready(g):
        g.wait_for_selector('#center-chip')
        for _ in range(80):
            if g.evaluate("(async () => { const m = (await import('./js/views/mapview.js')).liveMap(); return !!m && m.loaded() && !!m.getLayer('inst'); })()"): return
            g.wait_for_timeout(500)
        raise AssertionError('the map did not come up')

    # ---- laptop: the menu stands at the left with the pages of Admin and Data in it; the admin's table is the form
    a = page('#/masuk-admin', LAPTOP); a.fill('#email', 'admin@uji'); a.fill('#pw', 'demo'); a.click('[data-act=login]'); a.wait_for_selector('[data-act=backup]')
    box = a.locator('#nav').bounding_box(); assert box['x'] == 0 and box['height'] == 768 and box['width'] < 230 and not a.is_visible('.bar #title') and not a.is_visible('.side'), box
    a.click('#nav >> text=Instrumen'); a.wait_for_selector('h2 >> text=GWL piezometer'); assert a.inner_text('.subnav .on') == 'Instrumen'; fits(a, 'admin'); shot(a, 'admin')
    was = row('NGP_01'); a.fill('[data-f=e][data-id=NGP_01]', '576.761,5'); a.press('[data-f=e][data-id=NGP_01]', 'Tab'); a.keyboard.type('129181,25'); a.keyboard.press('Tab')  # two cells, one right after the other
    a.wait_for_function("[...document.querySelectorAll('[data-id=NGP_01]')].every((x) => x.getAttribute('aria-invalid') !== 'true')"); said(a, 'NGP_01 disimpan'); a.wait_for_timeout(500)
    now = row('NGP_01'); assert (now['e'], now['n'], now['z'], now['location'], now['limits']) == (576761.5, 129181.25, was['z'], was['location'], was['limits']), now
    a.fill('[data-f=e][data-id=NGP_01]', '5767'); a.press('[data-f=e][data-id=NGP_01]', 'Tab'); said(a, 'Easting harus 6 angka'); assert a.get_attribute('[data-f=e][data-id=NGP_01]', 'aria-invalid') == 'true' and row('NGP_01')['e'] == 576761.5
    a.fill('[data-f=e][data-id=NGP_01]', '576761,5'); a.press('[data-f=e][data-id=NGP_01]', 'Tab'); said(a, 'NGP_01 disimpan')
    a.select_option('[data-f=active][data-id=NGP_02]', '0'); said(a, 'NGP_02 jadi tidak aktif'); a.wait_for_selector('summary >> text=Tidak aktif (1)'); assert row('NGP_02')['active'] is False
    a.click('summary >> text=Tidak aktif (1)'); assert a.is_visible('[data-f=active][data-id=NGP_02]'); shot(a, 'admin-idle')
    a.fill('[data-lim=rate][data-id=CM_S_02]', '1; 2; 5'); a.press('[data-lim=rate][data-id=CM_S_02]', 'Tab'); said(a, 'Batas CM_S_02 disimpan'); assert row('CM_S_02')['limits']['rate'] == [1, 2, 5]

    # ---- Data: the same, for points and for instruments, in a window over the table; what is chosen stays chosen
    a.click('#nav a[href="#/data"]'); a.wait_for_selector('#rows tr'); fits(a, 'data'); shot(a, 'data'); assert not a.is_visible('.data .tabs')
    a.click('[aria-label="Ubah Rembesan HW blok 6"]'); a.wait_for_selector('#sheet #note'); shot(a, 'data-ubah'); a.fill('#note', 'Puritan sudah sampai'); a.click('#sheet [data-act=save]'); a.wait_for_selector('#rows >> text=Puritan sudah sampai'); assert a.evaluate('location.hash') == '#/data' and not a.is_visible('.veil')
    a.click('[aria-label="Ubah Culvert C3 tersumbat"]'); a.wait_for_selector('#sheet #note'); a.click('[data-act=edit-back]'); a.wait_for_selector('.veil', state='hidden')
    a.click('#nav >> text=GWL'); a.wait_for_selector('tr[data-id=NGP_02] >> text=Tidak aktif'); assert a.inner_text('.subnav .on') == 'GWL' and a.locator('tbody tr').last.get_attribute('data-id') == 'NGP_02', 'those not in use come last'
    a.select_option('#f-status', 'aktif'); a.wait_for_selector('.count >> text=2 alat'); a.select_option('#f-status', 'tidak aktif'); a.wait_for_selector('h2 >> text=NGP_02'); a.select_option('#f-status', ''); a.wait_for_selector('.count >> text=3 alat'); shot(a, 'data-gwl')
    a.click('#nav >> text=Crack meter'); a.click('tr[data-id=CM_P6_01] b'); a.wait_for_selector('#inst-chart svg .tr'); assert a.locator('#inst-chart .tr').count() == 2 and 'harian dari' in a.inner_text('#inst-chart .hint'); shot(a, 'crack')
    a.click('#inst-chart >> text=Total'); assert not a.locator('#inst-chart polyline').count() and a.locator('#inst-chart rect').count() > 20; shot(a, 'crack-harian')
    a.click('#inst-chart >> text=Harian'); assert a.locator('#inst-chart polyline').count() == 1 and not a.locator('#inst-chart rect').count(), 'never an empty chart'
    a.click('#inst-chart .lname >> text=Tren'); assert not a.locator('#inst-chart .tr').count(); a.reload(); a.click('#nav >> text=Crack meter'); a.click('tr[data-id=CM_P6_01] b'); a.wait_for_selector('#inst-chart polyline'); assert not a.locator('#inst-chart rect').count(), 'remembered'
    a.context.close()

    # ---- phone: hidden from the map until asked for, and back in use from the window over the map
    g = page('', PHONE); sign_in(g, 'sari'); map_ready(g); g.evaluate("(async () => (await import('./js/views/mapview.js')).liveMap().setZoom(12))()"); g.wait_for_timeout(900); assert not on_map(g), ('points and lines only, until someone asks for the instruments', on_map(g))
    g.tap('[data-act=layers]'); g.tap('#sheet [data-tab=inst]'); g.wait_for_selector('text=GWL piezometer tidak aktif'); assert not g.locator('#sheet [data-act=inst-vis]:checked').count(); g.tap('[data-kind=gwl]'); g.wait_for_timeout(500); assert 'NGP_01' in on_map(g) and 'NGP_02' not in on_map(g), on_map(g); g.locator('[data-kind=xgwl]').scroll_into_view_if_needed(); shot(g, 'lapisan'); g.tap('[data-kind=xgwl]'); g.wait_for_timeout(500); assert 'NGP_02' in on_map(g)
    g.tap('[data-kind=gwl]'); g.wait_for_timeout(500); assert 'NGP_02' in on_map(g) and 'NGP_01' not in on_map(g); g.tap('[data-kind=gwl]')
    g.locator('[data-act=inst-open][data-id=NGP_02]').last.tap(); g.wait_for_selector('#sheet >> text=Tidak aktif.'); assert not g.locator('#sheet form.reading').count(); shot(g, 'tidak-aktif')
    g.tap('#sheet [data-act=inst-edit]'); g.wait_for_selector('#active'); g.locator('#active').scroll_into_view_if_needed(); shot(g, 'form'); g.select_option('#active', '1'); g.tap('#sheet [data-act=save]'); g.wait_for_selector('#sheet form.reading'); g.wait_for_timeout(800); assert row('NGP_02')['active'] is True
    g.tap('#sheet [data-act=close]'); g.tap('[data-act=layers]'); g.tap('#sheet [data-tab=inst]'); g.locator('[data-act=inst-open][data-id=CM_P6_01]').last.tap(); g.wait_for_selector('#sh-chart svg .tr'); g.locator('#sh-chart').scroll_into_view_if_needed(); shot(g, 'hp-crack'); fits(g, 'crack')
    g.tap('#sheet [data-act=close]'); g.wait_for_timeout(500); assert 'CM_P6_01' not in on_map(g), 'closed: hidden again, its kind was never ticked'; g.tap('[data-act=layers]'); g.tap('#sheet [data-tab=inst]'); g.locator('#sheet li[data-id=CM_P6_01] b').last.tap(); g.wait_for_timeout(1200); assert 'CM_P6_01' in on_map(g), 'chosen from the list: there to be tapped'; r = g.evaluate("(() => { const r = document.querySelector('#map').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()"); g.touchscreen.tap(*r); g.wait_for_selector('#sh-chart svg .tr')
    g.tap('#sh-chart >> text=Total'); assert not g.locator('#sh-chart polyline').count()
    g.evaluate("location.hash = '#/data'"); g.wait_for_selector('#rows tr'); fits(g, 'data'); shot(g, 'hp-data'); g.locator('#rows [data-act=edit]').first.tap(); g.wait_for_selector('#sheet #note'); shot(g, 'hp-ubah'); g.tap('[data-act=edit-back]'); g.wait_for_selector('.veil', state='hidden')
    g.tap('.tabs >> text=GWL'); g.wait_for_selector('tr[data-id=NGP_03]'); g.tap('tr[data-id=NGP_03] b'); g.tap('.onehead [data-act=inst-edit]'); g.wait_for_selector('#active'); g.select_option('#active', '0'); g.tap('#sheet [data-act=save]'); g.wait_for_selector('.onehead >> text=Tidak aktif'); shot(g, 'hp-gwl'); g.wait_for_timeout(800); assert row('NGP_03')['active'] is False
    g.context.close()

    # ---- Budi fills these in but did not add them: he may read, not switch off. A tablet: the menu beside the map is narrow
    g = page('', dict(viewport={'width': 920, 'height': 1400}, has_touch=True)); sign_in(g, 'budi'); map_ready(g); assert g.locator('#nav').bounding_box()['width'] < 90; shot(g, 'tablet-peta')
    g.tap('#nav >> text=Data'); g.wait_for_selector('#rows tr'); fits(g, 'tablet'); g.tap('#nav >> text=GWL'); g.wait_for_selector('tr[data-id=NGP_01]'); assert not g.locator('[data-act=inst-edit]').count(); shot(g, 'tablet-data')
    g.evaluate("location.hash = '#/live'"); g.wait_for_selector('#lv-list .lvrow'); g.tap('#lv-tabs >> text=Bacaan alat'); assert 'NGP_03' not in g.inner_text('#lv-list'), 'Live is about what is in use'; g.tap('.lvrow >> text=CM_P6_01'); g.wait_for_selector('#lv-chart svg .tr'); shot(g, 'tablet-live')
    g.context.close(); b.close()
assert not ERRORS, ERRORS
print('PASS e2e_alat')
