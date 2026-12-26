"""An invented mine in the test server: four people, two pits, points, lines, nine instruments with two months of readings, rain. Used by e2e_live.py."""
import datetime as dt, json, math, os, random, subprocess, urllib.error, urllib.request, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NOW = dt.datetime.now(dt.timezone.utc)
SHIFT = (14 - NOW.hour + 11) % 24 - 11  # in the browser it is always about two in the afternoon, whatever the hour the test runs
ZONE = f'Etc/GMT{-SHIFT:+d}' if SHIFT else 'Etc/GMT'
TODAY = (NOW + dt.timedelta(hours=SHIFT)).date()


class Server:
    def __init__(self, port):
        self.base, self.id = f'http://localhost:{port}', {}
        self.p = subprocess.Popen(['node', os.path.join(ROOT, 'tests', 'server.mjs'), str(port)], stdout=subprocess.PIPE)
        assert b'ready' in self.p.stdout.readline()
    def __enter__(self): return self
    def __exit__(self, *a): self.p.terminate(); self.p.wait()
    def post(self, path, obj):
        r = urllib.request.Request(self.base + path, json.dumps(obj).encode(), {'content-type': 'application/json'})
        try: return json.loads(urllib.request.urlopen(r).read())
        except urllib.error.HTTPError as e: raise AssertionError(f'{path} {obj}: {e.read().decode()}') from None
    def sql(self, text, *a, who='db'): return self.post('/__test/sql', {'sql': text, 'params': list(a), 'as': who})
    def net(self, mode, **more): self.post('/__test/net', {'mode': mode, **more})
    def asked(self): return self.post('/__test/asked', {})

    def person(self, name, role, code, pits=None):
        self.id[name] = self.sql('select create_member($1, $2, $3) as id', name, role, pits, who='admin')[0]['id']; self.sql('select issue_code($1, $2)', self.id[name], code, who='admin')
    def point(self, type_, name, pit, xy, by, minutes_ago, z=None, attrs=None, note=''):
        t = (NOW - dt.timedelta(minutes=minutes_ago)).isoformat(); i = str(uuid.uuid4()); g = {'type': 'LineString' if isinstance(xy[0], (list, tuple)) else 'Point', 'coordinates': xy}
        self.sql("insert into feature(id, workspace_id, type_code, name, pit, geom, z, attrs, note, created_by, created_at, updated_by, updated_at, synced_at) values ($1, (select id from workspace), $2, $3, $4, $5, $6, $7, $8, $9, $10, $9, $10, $10)", i, type_, name, pit, g, z, attrs or {}, note, self.id[by], t); return i
    def instrument(self, id, kind, pit, e, n, z=None, place='', limits=None):
        self.sql("insert into instrument(workspace_id, id, kind, pit, e, n, z, location, limits) values ((select id from workspace), $1, $2, $3, $4, $5, $6, $7, $8)", id, kind, pit, e, n, z, place, limits or {})
    def reading(self, id, day, vals, by, t=None):
        self.sql("insert into reading(workspace_id, instrument_id, date, vals, member_id, updated_at) values ((select id from workspace), $1, $2, $3, $4, $5) on conflict (workspace_id, instrument_id, date) do update set vals = excluded.vals, updated_at = excluded.updated_at", id, str(day), vals, self.id[by], (t or dt.datetime.combine(day, dt.time(9, 10), dt.timezone(dt.timedelta(hours=SHIFT)))).isoformat())


def seed(s):
    random.seed(7); s.sql("select create_workspace('Tambang uji', 'UJI')", who='admin'); ago = lambda d: TODAY - dt.timedelta(days=d)
    s.person('Budi Santoso', 'anggota', 'budi'); s.person('Sari', 'supervisor', 'sari'); s.person('Joko Purnomo', 'anggota', 'joko'); s.person('Tim operasi', 'tamu', 'operasi')
    for k in ('crack', 'gwl', 'drainhole'): s.sql('select set_permission($1, $2, true, false)', s.id['Tim operasi'], k, who='admin')
    ring = lambda c, a, b, k: [[round(c[0] + a * math.cos(i * 2 * math.pi / k) * (1 + .12 * math.sin(3 * i)), 1), round(c[1] + b * math.sin(i * 2 * math.pi / k), 1)] for i in range(k)]
    s.point('batas', 'Batas Pit Utara', 'Utara', ring((577000, 129000), 620, 480, 14), 'Sari', 60 * 24 * 40); s.point('batas', 'Batas Pit Selatan', 'Selatan', ring((577400, 126300), 540, 420, 12), 'Sari', 60 * 24 * 40)
    F = {'seep': s.point('rembesan', 'Rembesan HW blok 6', 'Utara', [577180.4, 129240.7], 'Budi Santoso', 35, 18.4, {'debit': 'Sedang', 'warna': 'Keruh', 'posisi': 'Toe'}, 'Air keluar dari kontak pasir dan lempung.\nPuritan belum sampai ke sini.'),
         'crack': s.point('tension_crack', 'Tension crack jalan RL 60', 'Utara', [576890.2, 129310.1], 'Budi Santoso', 62, 60.2, {'bukaan': 3.5, 'arah': 'N 120 E'}),
         'line': s.point('line_crack', 'Line crack crest timur', 'Utara', [[577250, 129060], [577281, 129102], [577297, 129155], [577330, 129190]], 'Joko Purnomo', 95, None, {'bukaan': 4})}
    s.point('culvert', 'Culvert C3 tersumbat', 'Selatan', [577520, 126480], 'Joko Purnomo', 60 * 22, 12.1, {'tersumbat': 60}); s.point('pengamatan', '', 'Selatan', [577280, 126150], 'Joko Purnomo', 60 * 26, 30.5); s.point('failure', 'Longsor lokal LW', 'Utara', [576720, 128860], 'Budi Santoso', 60 * 50, 8.8, {'jenis': 'Bidang', 'lebar': 14})
    s.point('track', 'Inspeksi sore', 'Selatan', [[577100 + 9 * i, round(126200 + 60 * math.sin(i / 6), 1)] for i in range(70)], 'Joko Purnomo', 60 * 24 * 3)
    for i in range(70): s.point(random.choice(['pengamatan', 'rembesan', 'tension_crack', 'foto']), f'Catatan {i + 1}', random.choice(['Utara', 'Selatan']), [round(577000 + random.uniform(-400, 400), 1), round(random.choice([129000, 126300]) + random.uniform(-300, 300), 1)], random.choice(['Budi Santoso', 'Joko Purnomo']), 60 * 24 * random.uniform(4, 60), round(random.uniform(0, 60), 1))
    lim = {'rate': [1, 2, 5], 'total': [10, 20, 30]}
    for id, pit, e, n, rate, limits in [('CM_P6_01', 'Utara', 577090, 129380, .16, lim), ('CM_P6_02', 'Utara', 576980, 129420, .05, lim), ('CM_S_01', 'Selatan', 577610, 126390, .02, lim), ('CM_S_02', 'Selatan', 577180, 126420, .03, None)]:
        s.instrument(id, 'crack', pit, e, n, 45.2, 'Crest highwall', limits); h = v = 0
        for d in range(60, -1, -1):
            if d % 9 == 4 or (id == 'CM_S_02' and d == 0): continue
            h += rate * random.uniform(.4, 1.6) + (random.uniform(1.1, 1.5) if id == 'CM_P6_01' and d < 4 else 0); v += rate * random.uniform(0, .6); s.reading(id, ago(d), {'h': round(h, 1), 'v': round(v, 1)}, 'Budi Santoso' if pit == 'Utara' else 'Joko Purnomo', NOW - dt.timedelta(minutes=48) if d == 0 else None)
    for id, pit, e, n, z, deep in [('NGP_01', 'Utara', 576760, 129180, 62.4, 21), ('NGP_02', 'Utara', 577310, 128830, 55.1, 14), ('NGP_03', 'Selatan', 577450, 126050, None, 9)]:
        s.instrument(id, 'gwl', pit, e, n, z, 'Tepi crest')
        for d in range(60, 0 if id == 'NGP_03' else -1, -1): s.reading(id, ago(d), {'depth': round(deep + 1.6 * math.sin(d / 9) + random.uniform(-.15, .15), 2)}, 'Joko Purnomo', NOW - dt.timedelta(minutes=120) if d == 0 else None)
    for id, pit, e, n, q in [('DH_01', 'Utara', 577205, 129205, .8), ('DH_02', 'Selatan', None, None, .3)]:
        s.instrument(id, 'drainhole', pit, e, n, 12, 'Toe highwall')
        for d in range(60, 0, -1): s.reading(id, ago(d), {'debit': round(max(.02, q + .3 * math.sin(d / 5) + random.uniform(-.1, .1)), 2)}, 'Joko Purnomo')
    for d in range(60, 0, -1):
        for pit in ('Utara', 'Selatan'): s.sql("insert into rainfall(workspace_id, pit, date, mm, hours) values ((select id from workspace), $1, $2, $3, 2)", pit, str(ago(d)), round(random.uniform(4, 60), 1) if random.random() < .4 else 0)
    return F


if __name__ == '__main__':  # python3 tests/live_seed.py 8904: the invented mine stays online, for scripts/iphone-e2e.mjs
    import sys
    with Server(int(sys.argv[1])) as s:
        seed(s)
        for k in ('crack', 'gwl', 'drainhole'): s.sql('select set_permission($1, $2, true, true)', s.id['Budi Santoso'], k, who='admin')
        print('seeded', flush=True); sys.stdin.read()
