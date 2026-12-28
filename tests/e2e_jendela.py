"""E2E: the window over the map on a phone. Pulled down it stops at half and at a quarter of the screen instead of closing, the map above it
stays in use, and Ubah opens the form in that same window. Run: python3 tests/e2e_jendela.py"""
import asyncio, os, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8831
URL = f'http://localhost:{PORT}/web/?api=memory'
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
SEED = """(() => {
  const mem = JSON.parse(localStorage.mem), A = mem.members.find((m) => m.name === 'Anggota A'), now = new Date().toISOString(), day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const pt = (name, type_code, e, n, x = {}) => ({ id: crypto.randomUUID(), workspace_id: mem.workspace.id, type_code, name, name_locked: true, pit: 'Utara', geom: { type: 'Point', coordinates: [e, n] }, z: 84.25, attrs: {}, note: '', created_by: A.id, updated_by: A.id, created_at: now, updated_at: now, deleted: false, ...x });
  mem.features = [pt('T-01', 'tension_crack', 577000, 129500, { attrs: { bukaan: 12.5, arah: 'timur laut, mengikuti crest sampai parit lama' }, note: 'Retakan di crest, melebar sejak hujan kemarin sore' }), pt('P-03', 'pengamatan', 576950, 129450)];
  mem.features.push({ ...pt('J-01', 'garis_lain', 0, 0), geom: { type: 'LineString', coordinates: [[576930, 129520], [576970, 129520]] }, z: null });
  mem.perms = [{ member_id: A.id, type_code: 'crack', can_view: true, can_write: true }];
  mem.instruments = [{ id: 'CM_P6_01', kind: 'crack', pit: 'Utara', e: 577010, n: 129440, z: 80, location: 'HW Pit 6', active: true, limits: { rate: [1, 5, 10], total: [10, 30, 60] }, created_by: A.id, updated_at: now }, { id: 'CM_01_BARU', kind: 'crack', pit: 'Selatan', e: 578300, n: 115600, z: null, location: '', active: true, limits: {}, created_by: A.id, updated_at: now }];
  mem.readings = [6, 5, 4, 3, 2, 1].map((d, k) => ({ instrument_id: 'CM_P6_01', date: day(d), vals: { h: 3 + k, v: 1 + k }, member_id: A.id, updated_at: now })); mem.readings.push({ instrument_id: 'CM_01_BARU', date: day(1), vals: { h: 10, v: 5 }, member_id: A.id, updated_at: now }); mem.rainfall = [];
  localStorage.mem = JSON.stringify(mem);
})()"""
# height of the window, of the screen it stands on, and what it rests at
SIZE = "(() => { const s = document.querySelector('#sheet'); return { h: s.hidden ? 0 : s.offsetHeight, H: s.parentElement.clientHeight, top: s.getBoundingClientRect().top, stop: s.dataset.stop || '', full: s.scrollHeight }; })()"
# values that stick out of their own cell
WIDE = "[...document.querySelectorAll('.cells dd')].filter((d) => d.offsetParent && d.scrollWidth > d.clientWidth + 1).map((d) => d.textContent)"
RING = "(() => { const f = window.__map.getSource('sel').serialize().data.features[0]; if (!f) return null; const q = window.__map.project(f.geometry.coordinates), r = document.querySelector('#map').getBoundingClientRect(); return [r.left + q.x, r.top + q.y]; })()"


async def phone(b, errors, w, h):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, is_mobile=True, has_touch=True, geolocation={'latitude': 1.1712, 'longitude': 117.6921, 'accuracy': 4}, permissions=['geolocation'])
    await ctx.add_init_script(path=os.path.join(ROOT, 'tests', 'oldwebview.js'))
    pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); cdp = await ctx.new_cdp_session(pg)
    size = lambda: pg.evaluate(SIZE)
    near = lambda a, b, by=3: abs(a - b) <= by

    async def finger(x, y0, y1, slow=True, x1=None):  # slow: comes to rest before it lets go. Fast: a flick
        n, x1 = (24, x if x1 is None else x1) if slow else (4, x if x1 is None else x1)
        at = lambda i: [{'x': x + (x1 - x) * i / n, 'y': y0 + (y1 - y0) * i / n}]
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': at(0)})
        for i in range(1, n + 1): await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': at(i)}); await asyncio.sleep(.012 if slow else .002)
        if slow:
            for _ in range(12): await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': at(n)}); await asyncio.sleep(.016)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await asyncio.sleep(.45)
    head = lambda: pg.evaluate("(() => { const r = document.querySelector('#sheet .sheet-head').getBoundingClientRect(); return [r.left + r.width * .6, r.top + r.height / 2]; })()")
    async def pull(to, slow=True): x, y = await head(); await finger(x, y, to, slow)
    async def at(e, n): return await pg.evaluate(f"(() => {{ const p = window.__fromUtm({e}, {n}), q = window.__map.project([p.lon, p.lat]), r = document.querySelector('#map').getBoundingClientRect(); return [r.left + q.x, r.top + q.y]; }})()")
    async def tap(e, n): await pg.touchscreen.tap(*await at(e, n)); await pg.wait_for_timeout(700)
    async def look(e, n, zoom=16.8): await pg.evaluate(f"(() => {{ const p = window.__fromUtm({e}, {n}); window.__map.jumpTo({{ center: [p.lon, p.lat], zoom: {zoom} }}); }})()"); await pg.wait_for_timeout(500)
    centre = lambda: pg.evaluate("window.__map.getCenter().toArray()")
    title = lambda: pg.inner_text('#sheet .sheet-head b')

    await pg.goto(URL); await pg.wait_for_selector('#code'); await pg.evaluate(SEED); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.tap('[data-act=redeem]'); await pg.wait_for_function("window.__map && window.__map.loaded()")
    await look(576985, 129480); await pg.wait_for_timeout(600)

    # as tall as what is in it, then pulled to a quarter of the screen: it stays there, with the name and the coordinate in sight
    await tap(577000, 129500); assert await title() == 'T-01'; a = await size(); assert a['stop'] == '' and near(a['h'], min(a['full'], a['H'] * .78)), a; assert await pg.evaluate(WIDE) == [], await pg.evaluate(WIDE)
    low = max(150, a['H'] * .25); base = a['top'] + a['h']
    await pull(base - a['H'] * .25 + 20); c = await size(); assert c['stop'] == 'low' and near(c['h'], low), ('a quarter, not closed', c)
    for sel in ('#sheet .sheet-head b', '#sheet .at'): r = await pg.locator(sel).bounding_box(); assert r['y'] > base - low - 1 and r['y'] + r['height'] <= base, (sel, r, base)
    await pg.screenshot(path=f'/tmp/jendela-{w}-low.png')
    # the map above it is in use: slid with one finger, tapped beside everything, and the window is still there
    m = await centre(); await finger(w * .5, h * .5, h * .5 - 90, x1=w * .5 - 60); assert await centre() != m and (await size())['stop'] == 'low', 'the map slides under a lowered window'
    await tap(577040, 129520); assert (await size())['stop'] == 'low' and await title() == 'T-01', 'a stray tap on the map leaves it'
    # another point is shown at the same height, and its ring is in sight above the window
    await look(576975, 129470); await tap(576950, 129450); assert await title() == 'P-03' and (await size())['stop'] == 'low'; x, y = await pg.evaluate(RING); assert 0 < x < w and 40 < y < base - low, (x, y, base - low)
    await tap(576950, 129520); assert await title() == 'J-01' and await pg.evaluate(RING) is None, ('the ring of the point before does not stay when a line is shown', await title(), await pg.evaluate(RING))
    await tap(577000, 129500); assert await title() == 'T-01'
    # up again: a finger on the window itself lifts it to half, a flick on its head to full, a tap on its head goes down and up
    await finger(w * .4, base - 40, base - 40 - a['H'] * .2); c = await size(); assert c['stop'] == 'mid' and near(c['h'], a['H'] * .5), c
    x, y = await pg.evaluate(RING); assert y < base - c['h'], ('the ring moves out from under it', y, c)
    x, y = await head(); await finger(x, y, y - 60, slow=False); c = await size(); assert c['stop'] == '' and near(c['h'], a['h']), (c, a)
    x, y = await head(); await finger(x, y, y + 60, slow=False); assert (await size())['stop'] == 'mid', 'a flick down goes one step'
    await pg.touchscreen.tap(*await head()); await pg.wait_for_timeout(400); assert (await size())['stop'] == ''
    await pg.touchscreen.tap(*await head()); await pg.wait_for_timeout(400); assert (await size())['stop'] == 'low'
    # it still closes: a flick from the quarter, one long pull to the edge, the cross, Back, and a tap on the map when it is full
    x, y = await head(); await finger(x, y, y + 70, slow=False); await pg.wait_for_selector('#sheet', state='hidden')
    await look(576985, 129480)
    for shut in (lambda: pull(base - 25), lambda: pg.tap('#sheet [data-act=close]'), lambda: pg.evaluate('window.__onBack()'), lambda: tap(577040, 129530)):
        await tap(577000, 129500); assert (await size())['stop'] == '' and near((await size())['h'], a['h']), await size(); await shut(); await pg.wait_for_selector('#sheet', state='hidden'); await pg.wait_for_timeout(250); await look(576985, 129480)

    # Ubah: the form comes in the same window, half the screen, with the point in sight above it
    await tap(577000, 129500); await pg.tap('#sheet [data-act=edit]'); await pg.wait_for_selector('#sheet #note'); await pg.wait_for_timeout(400)
    assert await pg.evaluate('location.hash') == '#/peta' and 'T-01' in await title(); c = await size(); assert c['stop'] == 'mid' and near(c['h'], a['H'] * .5), c
    x, y = await pg.evaluate(RING); assert 40 < y < base - c['h'], (y, c); assert await pg.input_value('#e') == '577000,0' and await pg.input_value('#z') == '84,25'
    assert await pg.evaluate("document.querySelector('#sheet').scrollWidth <= document.querySelector('#sheet').clientWidth"), 'nothing wider than the window'
    await pg.screenshot(path=f'/tmp/jendela-{w}-ubah.png')
    # with the keyboard up the whole field stands between the name above and the buttons below
    await pg.set_viewport_size({'width': w, 'height': 334}); await pg.wait_for_timeout(300)
    for q in ('#note', '#name', '#z'): r = await pg.evaluate("(q) => { document.activeElement?.blur(); document.querySelector(q).focus(); const [a, b, c] = [q, '#sheet .sheet-head', '#sheet .save'].map((x) => document.querySelector(x).getBoundingClientRect()); return [b.bottom, a.top, a.bottom, c.top]; }", q); assert r[0] <= r[1] + 1 and r[2] <= r[3] + 1, (q, r)
    await pg.evaluate("document.activeElement.blur()"); await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(400)
    # while it is filled in, the map is there to look at: a tap on something else or a long pull does not throw the form away
    await pg.fill('#note', 'melebar 3 cm'); await tap(576950, 129450); assert await pg.input_value('#note') == 'melebar 3 cm' and 'dulu' in await pg.inner_text('#toast')
    await pull(base - 15); assert (await size())['stop'] == 'low' and await pg.input_value('#note') == 'melebar 3 cm', 'a form is not pulled away'
    # moved to where the crosshair is: the map is slid under the lowered form, then the button takes that place and the ring goes there
    await finger(w * .6, h * .45, h * .45 + 60, x1=w * .6 - 50); m = await centre(); x, y = await head(); await finger(x, y, y - 200); await pg.tap('#sheet [data-act=centre]'); await pg.wait_for_timeout(400)
    want = await pg.evaluate("import('./js/utm.js').then(({ toUtm50 }) => { const c = window.__map.getCenter(); return toUtm50(c.lat, c.lng); })"); num = lambda v: float(v.replace(',', '.'))
    assert m == await centre() and abs(num(await pg.input_value('#e')) - want['e']) < .1 and abs(num(await pg.input_value('#n')) - want['n']) < .1, (want, await pg.input_value('#e'), await pg.input_value('#n'))
    moved = [num(await pg.input_value('#e')), num(await pg.input_value('#n'))]; x, y = await pg.evaluate(RING); u, v = await at(*moved); assert abs(x - u) < 2 and abs(y - v) < 2, 'the ring shows the new place'
    await pg.tap('#sheet [data-act=save]'); await pg.wait_for_selector('#sheet .at'); await pg.wait_for_timeout(500); assert await title() == 'T-01' and 'melebar 3 cm' in await pg.inner_text('#sheet') and str(round(moved[0])) in (await pg.inner_text('#sheet .at')).replace(' ', '')
    got = await pg.evaluate("window.__memoryApi.features().then((l) => l.find((f) => f.name === 'T-01')).then((f) => [...f.geom.coordinates, f.note, f.attrs.bukaan, f.z])"); assert got == [*moved, 'melebar 3 cm', 12.5, 84.25], got
    assert await pg.evaluate("window.__map.querySourceFeatures('features').some((f) => f.properties.name === 'T-01')")
    # the cross and Back leave the form for the point it was about, with nothing changed; Back once more closes it
    for leave in (lambda: pg.tap('#sheet .sheet-head .ib'), lambda: pg.evaluate('window.__onBack()')):
        await pg.tap('#sheet [data-act=edit]'); await pg.wait_for_selector('#sheet #note'); await pg.fill('#note', 'tidak jadi'); await leave(); await pg.wait_for_selector('#sheet .at'); assert 'melebar 3 cm' in await pg.inner_text('#sheet')
    await pg.evaluate('window.__onBack()'); await pg.wait_for_selector('#sheet', state='hidden')
    # without signal the correction shows on the map and in the window at once
    await pg.evaluate('window.__memoryApi.offline = true'); await look(576950, 129450); await tap(576950, 129450); await pg.tap('#sheet [data-act=edit]'); await pg.wait_for_selector('#sheet #note'); await pg.fill('#name', 'Retak baru'); await pg.tap('#sheet [data-act=save]')
    await pg.wait_for_selector('#sheet .sheet-head >> text=Retak baru'); assert 'belum terkirim' in await pg.inner_text('#sheet'); await pg.wait_for_function("window.__map.querySourceFeatures('features').some((f) => f.properties.name === 'Retak baru')")
    await pg.evaluate('window.__memoryApi.offline = false')
    # deleted from there: the window closes and it is off the map
    await pg.tap('#sheet [data-act=edit]'); await pg.wait_for_selector('#sheet #note'); await pg.tap('#sheet [data-act=remove]'); await pg.tap('[data-ask=yes]'); await pg.wait_for_selector('#sheet', state='hidden'); await pg.wait_for_function("!window.__map.querySourceFeatures('features').some((f) => f.properties.name === 'Retak baru')")

    # an instrument: a number typed for the day is not lost to a tap on the map; its place is corrected in the window too
    await pg.tap('[data-act=layers]'); await pg.tap('#sheet [data-tab=inst]'); await pg.tap('[data-act=inst-vis][data-kind=crack]'); await pg.tap('#sheet [data-act=close]'); await pg.wait_for_selector('#sheet', state='hidden')
    await look(577010, 129440); await tap(577010, 129440); await pg.wait_for_selector('#sheet form.reading'); await pg.fill('#rd-h', '9,4'); await pull(base - a['H'] * .25 + 20); assert (await size())['stop'] == 'low'
    await tap(*moved); assert await title() == 'CM_P6_01' and await pg.input_value('#rd-h') == '9,4', 'the typed number is still there'
    await pg.touchscreen.tap(*await head()); await pg.wait_for_timeout(400); await pg.tap('#sheet [data-act=rd-save]'); await pg.wait_for_function("window.__memoryApi.readings().then((l) => l.some((r) => r.vals.h === 9.4))"); await pg.wait_for_timeout(500)
    await pg.locator('#sheet [data-act=inst-edit]').scroll_into_view_if_needed(); await pg.tap('#sheet [data-act=inst-edit]'); await pg.wait_for_selector('#sheet #note'); assert await pg.evaluate('location.hash') == '#/peta' and await pg.input_value('#e') == '577010,0'
    await pg.fill('#z', '81,5'); await pg.tap('#sheet [data-act=save]'); await pg.wait_for_selector('#sheet form.reading'); assert await title() == 'CM_P6_01'; await pg.wait_for_function("window.__memoryApi.instruments().then((l) => l[0].z === 81.5)")
    await pg.tap('#sheet [data-act=close]'); await pg.wait_for_selector('#sheet', state='hidden')

    # the other windows: layers are switched with the map in sight; a menu has nothing to read beside the map, so a short pull or one flick closes it as it always did
    await pg.tap('[data-act=layers]'); await pg.wait_for_selector('#sheet [data-toggle=team]'); await pg.wait_for_timeout(300); await pull(base - a['H'] * .5 + 10); assert (await size())['stop'] == 'mid'
    await pg.locator('#sheet [data-toggle=team]').scroll_into_view_if_needed(); await pg.tap('#sheet [data-toggle=team]'); await pg.wait_for_timeout(300); assert (await size())['stop'] == 'mid' and await pg.evaluate("window.__map.getLayoutProperty('pts', 'visibility')") == 'none'
    await pg.tap('#sheet [data-toggle=team]'); await pg.tap('#sheet [data-tab=titik]'); await pg.wait_for_selector('#sheet #list [data-act=feat-vis]'); await pull(base - 120); assert (await size())['stop'] == 'low'; await pg.tap('#sheet #list [data-act=feat-vis] >> nth=0'); await pg.wait_for_timeout(300); assert (await size())['stop'] == 'low', 'a tick does not lift it'
    await pg.tap('#sheet [data-tab=garis]'); await pg.wait_for_selector('#sheet #list >> text=J-01'); assert (await size())['stop'] == 'low', 'another tab at the same height'
    await pg.tap('#sheet [data-act=close]'); await pg.wait_for_selector('#sheet', state='hidden')
    for slow, by in ((True, 90), (False, 60)):
        await pg.tap('[data-act=plus]'); await pg.wait_for_selector('#sheet .tiles'); await pg.wait_for_timeout(300); c = await size(); assert near(c['h'], min(c['full'], c['H'] * .78)), c
        await pg.touchscreen.tap(*await head()); await pg.wait_for_timeout(300); x, y = await head(); await finger(x, y, y + 40); assert near((await size())['h'], c['h']), 'a tap or a small move changes nothing'
        x, y = await head(); await finger(x, y, y + by, slow); await pg.wait_for_selector('#sheet', state='hidden')
    # with the keyboard up there is no room for half a window: it takes what there is, and is back at half when the keyboard goes
    await tap(577010, 129440); await pull(base - a['H'] * .5 + 10); assert (await size())['stop'] == 'mid'
    await pg.set_viewport_size({'width': w, 'height': 380}); await pg.wait_for_timeout(300); c = await size(); assert c['h'] > c['H'] * .7, c
    await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(400); c = await size(); assert near(c['h'], c['H'] * .5), c
    # Live has the same window for its layers
    await pg.evaluate("location.hash = '#/live'"); await pg.wait_for_selector('#lv-list'); await pg.wait_for_function("window.__map && window.__map.loaded()"); await pg.tap('[data-act=layers]'); await pg.wait_for_selector('#sheet [data-toggle=team]'); await pg.wait_for_timeout(300)
    await pull(base - a['H'] * .25 + 20); assert (await size())['stop'] == 'low'; x, y = await head(); await finger(x, y, y + 70, slow=False); await pg.wait_for_selector('#sheet', state='hidden')
    # words in the table of numbers stay in their cell too: a crack meter nobody has given limits
    await pg.evaluate("location.hash = '#/data'"); await pg.wait_for_selector('.tabs'); await pg.tap('.tabs >> text=Crack meter'); await pg.select_option('[data-key=id]', 'CM_01_BARU'); await pg.wait_for_selector('.cells >> text=Batas belum diisi'); await pg.wait_for_timeout(400)
    assert await pg.evaluate(WIDE) == [] and await pg.evaluate('document.documentElement.scrollWidth') <= w, (await pg.evaluate(WIDE), await pg.evaluate('document.documentElement.scrollWidth')); await pg.screenshot(path=f'/tmp/jendela-{w}-data.png')
    await ctx.close()


async def tablet(b, errors):  # beside the map there is room for all of it: no heights, and the form in that same column
    ctx = await b.new_context(viewport={'width': 1280, 'height': 800}, geolocation={'latitude': 1.1712, 'longitude': 117.6921, 'accuracy': 4}, permissions=['geolocation'])
    pg = await ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    await pg.goto(URL); await pg.wait_for_selector('#code'); await pg.evaluate(SEED); await pg.fill('#code', 'GAM-7K3P-Q9XD'); await pg.click('[data-act=redeem]'); await pg.wait_for_function("window.__map && window.__map.loaded()")
    await pg.evaluate("(() => { const p = window.__fromUtm(577000, 129500); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 17 }); })()"); await pg.wait_for_timeout(900)
    r = await pg.evaluate("(() => { const p = window.__fromUtm(577000, 129500), q = window.__map.project([p.lon, p.lat]), r = document.querySelector('#map').getBoundingClientRect(); return [r.left + q.x, r.top + q.y]; })()"); await pg.mouse.click(*r)
    await pg.wait_for_selector('#sheet [data-act=edit]'); await pg.wait_for_timeout(300); c = await pg.evaluate(SIZE); assert abs(c['h'] - c['H']) < 2, c
    x, y = await pg.evaluate("(() => { const r = document.querySelector('#sheet .sheet-head').getBoundingClientRect(); return [r.left + 200, r.top + 30]; })()"); await pg.mouse.click(x, y); await pg.wait_for_timeout(300); assert abs((await pg.evaluate(SIZE))['h'] - c['H']) < 2, 'a click on its head does nothing here'
    await pg.click('#sheet [data-act=edit]'); await pg.wait_for_selector('#sheet #note'); await pg.wait_for_timeout(300); assert abs((await pg.evaluate(SIZE))['h'] - c['H']) < 2
    b0, b1 = await pg.locator('#sheet').bounding_box(), await pg.locator('#sheet #note').bounding_box(); assert b1['x'] >= b0['x'] and b1['x'] + b1['width'] <= b0['x'] + b0['width'] and b1['width'] > 300, (b0, b1)
    await pg.screenshot(path='/tmp/jendela-tablet.png'); await pg.click('#sheet [data-act=save]'); await pg.wait_for_selector('#sheet .at')
    await ctx.close()


async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=GL); errors = []
        for w, h in ((360, 780), (320, 640)): await phone(b, errors, w, h); print(f'{w} x {h} ok', flush=True)
        await tablet(b, errors)
        await b.close()
    assert not errors, errors
    print('E2E JENDELA PASS')


if __name__ == '__main__':
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        asyncio.run(run())
    finally:
        srv.terminate()
