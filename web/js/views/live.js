// Live: the same map and layers, with what is happening beside it. The latest records, the instruments with their charts, where people last recorded something.
// It only shows. Recording and changing stay on the map screen.
import { $, esc, setBar, toast, today, dayOf, fmtDay, copyText, wordy } from '../ui.js';
import { fromUtm50 } from '../utm.js';
import { styleOf, polygonArea } from '../maplayers.js';
import { lineStats } from '../export.js';
import { badge, icon } from '../icons.js';
import { LEVELS, groupOff } from '../instruments.js';
import { timed, withRows, feed, lastPlaces, placeOf, initials } from '../livefeed.js';
import { PR } from '../mapdraw.js';
import { live as onScreen, layerState, ll, mapHtml, mountMap, drawFeatures, showInstruments, showInst, mark, fitEN, coordHtml, copyable, navigateTo, sheet, bindSheetDrag } from './mapview.js';
import { KINDS, KIND_COLOR, instData, pullInst, staleInst, valueText, chartParts, drawReadings, IDLE } from './instrumen.js';
import { lapisanActions } from './lapisan.js';
import { fotoActions, photosHtml, fillPhotos } from './foto.js';

const DAY = 86400000, STEP = 60, ALL = 'semua', // ALL: readings of instruments between the points and lines too; they are left out until asked for (28 Dec 2026)
   PERSON = 33; // PERSON: the circle of a person stands this far above the point, so the point's own symbol stays visible
const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* a convenience only */ } };
const S = { tab: 'new', pit: '', days: '7', type: '', kind: '', range: '90', ...get('gp_live', {}), open: null, more: STEP, urgent: false };
let L = null, timer = null, busy = false, bad = '', at = 0, seen = 0, shown = '', fitted = '', charted = '', tops = {};
const save = () => { const { open, more, urgent, ...keep } = S; put('gp_live', keep); };

const n = (v, d = 2) => (v == null || Number.isNaN(Number(v)) ? '–' : Number(v).toFixed(d).replace('.', ',').replace('-', '−'));
const clock = (t) => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.'), yesterday = () => dayOf(new Date(Date.now() - DAY));
const dayName = (d) => (d === today() ? 'Hari ini' : d === yesterday() ? 'Kemarin' : new Date(`${d}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' }));
const when = (t) => { const d = dayOf(new Date(t)); return `${d === today() ? '' : d === yesterday() ? 'Kemarin ' : `${fmtDay(d)} `}${clock(t)}`; };
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'baru saja' : m < 60 ? `${m} menit lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`; };
const pitOf = (x) => (x.pit ? `Pit ${x.pit}` : ''), join = (...a) => esc(a.filter(Boolean).join(', '));
const who = (id) => L.names[id] || 'Tidak diketahui', typeName = (code) => L.types.get(code)?.label || code, colorOf = (i, level) => (i.active === false ? IDLE : level == null ? KIND_COLOR[i.kind] : LEVELS[level].color);
const URGENT = '<span class="lvl lvl3">Prioritas</span>';
const tag = (level, normal = false) => (level || (normal && level === 0) ? `<span class="lvl lvl${level}">${LEVELS[level].label}</span>` : '');

// ---------- what is known on this phone, computed once per change ----------
async function gather(ctx) {
  const d = await instData(ctx), waiting = [...ctx.outbox.pending(), ...ctx.outbox.denied()], ids = new Set(waiting.map((f) => f.id)), names = ctx.names(), types = await ctx.types();
  const points = timed([...ctx.featureCache.saved().filter((f) => !ids.has(f.id)), ...waiting].filter((f) => !f.deleted), ctx.me.member_id), all = withRows(d), insts = all.filter((i) => i.active !== false); // one no longer in use is not news, but can be opened from the map or Lapisan
  L = { points, insts, all, rain: d.rainfall, names, types: new Map(types.map((t) => [t.code, t])), feed: feed(points, insts), people: lastPlaces(points, insts, names) };
}
const inPit = (x) => !S.pit || x.pit === S.pit, since = () => (Number(S.days) ? Date.parse(`${dayOf(new Date(Date.now() - (S.days - 1) * DAY))}T00:00:00`) : 0);
const picked = () => L.feed.filter((k) => inPit(k) && k.t >= since() && (S.type === ALL || (S.type ? (k.f ? k.f.type_code : k.i.kind) === S.type : !!k.f)));
const instsNow = () => L.insts.filter((i) => inPit(i) && (!S.kind || i.kind === S.kind));
// the map shows what the list shows; pit limits stay as landmarks, and so does whatever is open
const onMap = { ids: new Set(), feature: (f) => onMap.ids.has(f.id) || ((f.type_code === 'batas' || f.attrs?.prioritas) && inPit(f)), inst: (i) => onMap.ids.has(i.id) || i.active === false || !groupOff(layerState().instOff, i.kind) }; // a kind ticked in Lapisan is there whatever the list says
function choose() {
  onMap.ids = new Set(S.tab === 'inst' ? instsNow().map((i) => i.id) : S.tab === 'new' ? picked().map((k) => (k.f || k.i).id) : []); if (S.open) onMap.ids.add(S.open.id);
  const some = S.tab === 'who' ? L.people.filter(inPit) : S.tab === 'new' && (!S.type || S.type === ALL) ? L.people.filter((p) => inPit(p) && p.t >= since()) : [];
  return S.open?.k === 'p' && !some.some((p) => p.id === S.open.id) ? [...some, ...L.people.filter((p) => p.id === S.open.id)] : some;
}

// ---------- the three lists ----------
const row = (k, id, mk, title, lines, right = '', cls = '') => `<li class="${cls}"><button type="button" class="lvrow" data-act="lv-open" data-k="${k}" data-id="${esc(id)}"${S.open?.k === k && S.open.id === id ? ' aria-current="true"' : ''}>${mk}<span><b>${esc(title)}</b>${lines.filter(Boolean).map((x) => `<small>${x}</small>`).join('')}</span>${right ? `<span class="right">${right}</span>` : ''}</button></li>`;
function newsRow(k) {
  const fresh = (k.f ? Date.parse(k.f.synced_at || k.f.updated_at) : k.t) > seen ? '<span class="tag">Baru</span>' : '', by = esc(`${who(k.by)}, ${k.edited ? 'diubah ' : ''}${clock(k.t)}`);
  if (k.f) return row('f', k.f.id, badge(k.f.type_code, styleOf(k.f).color), k.f.name || typeName(k.f.type_code), [join(typeName(k.f.type_code), pitOf(k.f)), by], (k.f.attrs?.prioritas ? URGENT : '') + fresh);
  return row('i', k.i.id, badge(k.i.kind, colorOf(k.i, k.r.level), true), k.i.id, [esc(`${valueText(k.i, k.r)}${k.r.date === dayOf(new Date(k.t)) ? '' : ` (${fmtDay(k.r.date)})`}`), by], tag(k.r.level) + fresh);
}
function byDay(list) { let day = '', out = ''; for (const k of list) { const d = dayOf(new Date(k.t)); if (d !== day) { out += `${day ? '</ul>' : ''}<h2>${dayName(d)}</h2><ul class="list">`; day = d; } out += newsRow(k); } return out + (day ? '</ul>' : ''); }
function spark(i) { // the last 14 readings at a glance
  const v = i.rows.slice(-14).map((r) => (i.kind === 'gwl' ? r.elev ?? (r.depth == null ? null : -r.depth) : i.kind === 'crack' ? r.total : r.debit)).filter((x) => x != null); if (v.length < 3) return '';
  const lo = Math.min(...v), k = Math.max(...v) - lo || 1, p = v.map((x, j) => [2 + (j * 58) / (v.length - 1), 22 - ((x - lo) / k) * 18]), [a, b] = p[p.length - 1];
  return `<svg class="spark" viewBox="0 0 66 26" aria-hidden="true"><polyline points="${p.map((q) => q.map((c) => c.toFixed(1)).join(',')).join(' ')}"/><circle cx="${a}" cy="${b.toFixed(1)}" r="2.8"/></svg>`;
}
const count = (list) => { const c = { titik: 0, garis: 0, bacaan: 0 }; for (const k of list) c[!k.f ? 'bacaan' : k.f.geom.type === 'Point' ? 'titik' : 'garis'] += 1; const o = Object.entries(c).filter(([, x]) => x).map(([a, x]) => `${x} ${a}`); return o.length > 2 ? `${o[0]}, ${o[1]}, dan ${o[2]}` : o.join(' dan '); };
const TABS = {
  new() {
    const now = L.feed.filter((k) => inPit(k) && dayOf(new Date(k.t)) === today()), last = L.feed.find(inPit), list = picked(), urgent = L.points.filter((f) => f.attrs?.prioritas && inPit(f)).sort((a, b) => b.t - a.t), warn = L.insts.filter((i) => i.level > 0 && inPit(i)).sort((a, b) => b.level - a.level || b.last.rate - a.last.rate);
    return { title: now.length ? `Hari ini ${count(now)} dari ${new Set(now.map((k) => k.by)).size} orang` : 'Belum ada catatan hari ini', sub: now.length || !last ? '' : `Terakhir ${when(last.t)}, ${who(last.by)}`,
      warn: urgent.slice(0, S.urgent ? 99 : 4).map((f) => `<button type="button" class="urg" data-act="lv-open" data-k="f" data-id="${esc(f.id)}">${URGENT}<span><b>${esc(f.name || typeName(f.type_code))}</b><small>${esc(who(f.maker))}, ${when(f.made)}</small></span></button>`).join('') + (urgent.length > 4 && !S.urgent ? `<button type="button" data-act="lv-urgent">${urgent.length - 4} prioritas lain</button>` : '') + warn.slice(0, 3).map((i) => `<button type="button" data-act="lv-open" data-k="i" data-id="${esc(i.id)}">${tag(i.level)}<b>${esc(i.id)}</b><small><span>${n(i.last.rate, 1)} cm/hari,</span> <span>total ${n(i.last.total, 1)} cm</span></small></button>`).join('') + (warn.length > 3 ? `<button type="button" data-act="lv-tab" data-tab="inst">${warn.length - 3} crack meter lain di atas batas</button>` : ''),
      list: list.length ? byDay(list.slice(0, S.more)) + (list.length > S.more ? `<button type="button" class="btn" data-act="lv-more">Tampilkan ${Math.min(STEP, list.length - S.more)} lagi dari ${list.length - S.more}</button>` : '') : `<p class="empty">Tidak ada yang cocok dengan pilihan di atas.</p>${S.days !== '0' || S.type || S.pit ? '<button type="button" class="btn" data-act="lv-all">Tampilkan semua</button>' : ''}` };
  },
  inst() {
    const done = (i) => i.last?.date === today(), list = instsNow().sort((a, b) => (b.level || 0) - (a.level || 0) || done(b) - done(a) || (b.last?.date || '').localeCompare(a.last?.date || '') || a.id.localeCompare(b.id, 'id', { numeric: true }));
    return { title: L.insts.length ? `${list.filter(done).length} dari ${list.length} alat dibaca hari ini` : 'Belum ada alat yang bisa dilihat', sub: L.insts.length ? '' : 'Izin melihat crack meter, piezometer, dan drainhole diatur admin di Jenis dan izin.', warn: '',
      list: list.length ? `<ul class="list">${list.map((i) => row('i', i.id, badge(i.kind, colorOf(i, i.level), true), i.id, [i.last ? esc(valueText(i, i.last)) : 'Belum ada bacaan', join(i.last && (done(i) ? 'Hari ini' : fmtDay(i.last.date)), pitOf(i), placeOf(i) ? '' : 'belum ada koordinat')], tag(i.level) + spark(i))).join('')}</ul>` : '' };
  },
  who() {
    const list = L.people.filter(inPit), now = list.filter((p) => dayOf(new Date(p.t)) === today()).length;
    return { title: now ? `${now} orang mencatat hari ini` : 'Belum ada yang mencatat hari ini', sub: list.length ? 'Titiknya di tempat terakhir ia mencatat, bukan posisi GPS saat ini.' : '', warn: '',
      list: list.length ? `<ul class="list">${list.map((p) => row('p', p.id, `<span class="mk per">${esc(initials(p.name))}</span>`, p.name, [join(p.x.name || p.x.id, pitOf(p))], `<small>${ago(p.t)}</small>`, dayOf(new Date(p.t)) === today() ? '' : 'old')).join('')}</ul>` : '' };
  },
};
const select = (key, items, label) => `<select data-change="lv-set" data-key="${key}" aria-label="${label}">${items.map(([v, t]) => `<option value="${esc(v)}"${String(S[key]) === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
function filters() {
  const pits = [...new Set([...L.points, ...L.insts].map((x) => x.pit).filter(Boolean))].sort().reverse(), out = pits.length > 1 || S.pit ? [select('pit', [['', 'Semua pit'], ...pits.map((p) => [p, `Pit ${p}`])], 'Pit')] : [], has = (k) => L.insts.some((i) => i.kind === k);
  if (S.tab === 'new') out.push(select('days', [['1', 'Hari ini'], ['7', '7 hari'], ['30', '30 hari'], ['0', 'Semua']], 'Rentang waktu'), select('type', [...(L.insts.length ? [['', 'Titik dan garis'], [ALL, 'Semua, dengan bacaan alat']] : [['', 'Semua jenis']]), ...[...L.types.values()].filter((t) => t.kind !== 'instrumen' || has(t.code)).map((t) => [t.code, t.label])], 'Jenis'));
  if (S.tab === 'inst') out.push(select('kind', [['', 'Semua alat'], ...Object.entries(KINDS).filter(([k]) => has(k))], 'Jenis alat'));
  return out.join('');
}

// ---------- one of them, opened ----------
const cells = (list) => (list.some(([, v]) => v) ? `<dl class="cells">${list.filter(([, v]) => v).map(([l, v]) => `<div${wordy(v)}><dt>${esc(l)}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '');
const head = (mk, title, sub, right = '') => `<div class="lv-title">${mk}<div><h1>${esc(title)}</h1><p class="hint">${sub}</p></div>${right}</div>`;
function whereHtml(p, z, name) { // the same coordinate line as on the map, and two ways to get there
  const g = fromUtm50(p.e, p.n); return `<p class="at">${coordHtml(g.lat, g.lon)}<button type="button" class="ib" data-act="copy" data-text="${esc(copyable(g.lat, g.lon, z))}" aria-label="Salin koordinat">${icon('copy', 20)}</button></p>
    <div class="btns"><button type="button" class="btn" data-act="lv-go" data-e="${p.e}" data-n="${p.n}" data-name="${esc(name)}">${icon('go', 18)}Navigasi ke sini</button><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${g.lat.toFixed(6)},${g.lon.toFixed(6)}">Google Maps</a></div>`;
}
const show = (v) => (typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : String(v));
const ITEM = {
  f(id) {
    const f = L.points.find((x) => x.id === id); if (!f) return null;
    const t = L.types.get(f.type_code), line = f.geom.type === 'LineString', p = placeOf(f), s = line && lineStats(f.geom.coordinates), name = f.name || typeName(f.type_code);
    const own = (t?.fields || []).filter((x) => f.attrs?.[x.key] != null && f.attrs[x.key] !== '').map((x) => [x.label, esc(`${show(f.attrs[x.key])}${x.unit ? ` ${x.unit}` : ''}`)]);
    return { line: line && f.geom.coordinates, at: line ? null : p, html: `${head(badge(f.type_code, styleOf(f).color), name, join(f.name && typeName(f.type_code), pitOf(f)), f.attrs?.prioritas ? URGENT : '')}
      ${f.note ? `<p class="lv-note">${esc(f.note)}</p>` : ''}${photosHtml(f.id)}${cells([...(f.type_code === 'batas' ? [['Luas', `${n(polygonArea(f.geom.coordinates) / 10000)} ha`]] : line ? [['Panjang', s.length < 1000 ? `${Math.round(s.length)} m` : `${n(s.length / 1000)} km`], ['Arah', `${s.bearing}°`]] : [['Elevasi', f.z == null ? '' : `${show(f.z)} mdpl`]]), ...own])}
      <p class="hint">Dicatat ${esc(who(f.maker))}, ${when(f.made)}${f.edited ? `. Diubah ${esc(who(f.by))}, ${when(f.t)}` : ''}</p>${line ? '' : whereHtml(p, f.z, name)}` };
  },
  i(id) {
    const i = L.all.find((x) => x.id === id); if (!i) return null; const p = placeOf(i), rows = [...i.rows].reverse();
    const cols = i.kind === 'crack' ? [['H', (r) => n(r.h, 1)], ['V', (r) => n(r.v, 1)], ['Total', (r) => n(r.total, 1)], ['Laju', (r) => n(r.rate)]] : i.kind === 'gwl' ? [['Depth', (r) => n(r.depth)], ['Muka air', (r) => n(r.elev)], ['Hujan', (r) => n(r.rain, 1)]] : [['Debit', (r) => n(r.debit)], ['Hujan', (r) => n(r.rain, 1)]];
    return { at: p, inst: i, html: `${head(badge(i.kind, colorOf(i, i.level), true), i.id, join(KINDS[i.kind], pitOf(i), i.location), i.active === false ? '<span class="tag">Tidak aktif</span>' : tag(i.level, true))}
      ${i.last ? `<div class="lv-range"><b id="lv-day"></b>${[['30', '30 hari'], ['90', '90 hari'], ['0', 'Semua']].map(([v, t]) => `<button type="button" data-act="lv-range" data-v="${v}">${t}</button>`).join('')}</div><dl class="cells" id="lv-cells"></dl><div class="rchart" id="lv-chart"></div>
      <details class="fold" id="lv-hist"><summary>Riwayat bacaan (${rows.length})</summary><div class="tbl"><table class="t"><thead><tr><th scope="col">Tanggal</th>${cols.map(([c]) => `<th scope="col" class="num">${c}</th>`).join('')}<th scope="col">Oleh</th></tr></thead><tbody>${rows.slice(0, 120).map((r) => `<tr><th scope="row">${fmtDay(r.date)}</th>${cols.map(([, f]) => `<td class="num">${f(r)}</td>`).join('')}<td>${esc(L.names[r.by] || '')}</td></tr>`).join('')}</tbody></table></div>${rows.length > 120 ? '<p class="hint">120 terakhir. Semuanya ada di halaman Data.</p>' : ''}</details>` : '<p class="hint">Belum ada bacaan.</p>'}
      ${p ? whereHtml(p, i.z, i.id) : '<p class="hint">Koordinat alat ini belum diisi, jadi belum tampil di peta.</p>'}` };
  },
  p(id) {
    const p = L.people.find((x) => x.id === id); if (!p) return null; const x = p.x;
    return { at: p, html: `${head(`<span class="mk per">${esc(initials(p.name))}</span>`, p.name, `Terakhir mencatat ${ago(p.t)}, ${when(p.t)}`)}
      <button type="button" class="link" data-act="lv-open" data-k="${x.geom ? 'f' : 'i'}" data-id="${esc(x.id)}">${join(x.name || typeName(x.type_code) || x.id, pitOf(p))}</button>${whereHtml(p, null, p.name)}<div>${byDay(L.feed.filter((k) => k.by === id).slice(0, 40))}</div>` };
  },
};
// chart and numbers of one instrument; the numbers follow the date under the finger
function drawChart(i) {
  const el = $('lv-chart'); if (!el) return; const from = S.range === '0' ? '' : dayOf(new Date(Date.parse(i.last.date) - S.range * DAY)), rows = i.rows.filter((r) => r.date >= from);
  for (const b of document.querySelectorAll('.lv-range button')) b.setAttribute('aria-pressed', String(b.dataset.v === S.range));
  const { line, bars } = chartParts(i, rows, L.rain, from || i.rows[0].date);
  const read = (r) => { $('lv-day').textContent = new Date(`${r.date}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
    $('lv-cells').innerHTML = (i.kind === 'crack' ? [['Total', `${n(r.total, 1)} cm`], ['Laju/hari', `${n(r.rate)} cm`], ['H', `${n(r.h, 1)} cm`], ['V', `${n(r.v, 1)} cm`]] : i.kind === 'gwl' ? [['Depth', `${n(r.depth)} m`], ['Muka air', n(r.elev)], ['Deviasi', r.dev == null ? '–' : `${r.dev > 0 ? '+' : ''}${n(r.dev)}`], ['Hujan', r.rain == null ? '–' : `${n(r.rain, 1)} mm`]] : [['Debit', `${n(r.debit)} L/detik`], ['Hujan', r.rain == null ? '–' : `${n(r.rain, 1)} mm`]]).map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join(''); };
  if (line.data.length < 2) { el.innerHTML = '<p class="hint">Grafik muncul setelah ada dua bacaan dalam rentang ini.</p>'; return read(i.last); }
  drawReadings(el, i, { line, bars }, read);
}

// ---------- drawing ----------
const written = new Map();
function write(id, html) { // only what changed is written again: a list being read or a chart being touched stays still
  const el = $(id); if (!el || (written.get(id)?.el === el && written.get(id).html === html)) return false;
  const open = [...el.querySelectorAll('details[open]')].map((d) => d.id), f = el.contains(document.activeElement) ? document.activeElement.dataset : null; written.set(id, { el, html }); el.innerHTML = html;
  for (const d of open) if ($(d)) $(d).open = true; if (f?.id) [...el.querySelectorAll('[data-id]')].find((b) => b.dataset.id === f.id && b.dataset.act === f.act)?.focus(); return true;
}
function status() {
  const el = $('lv-at'); if (!el) return; el.classList.toggle('bad', !!bad); el.textContent = at ? (bad ? `${bad}, data ${when(at)}` : `Diperbarui ${when(at)}`) : bad; $('lv-again')?.setAttribute('aria-busy', String(busy));
}
async function draw(ctx) {
  if (!$('lv') || !L) return;
  const item = S.open && ITEM[S.open.k](S.open.id), key = S.open ? `${S.open.k} ${S.open.id}` : S.tab, turned = key !== shown; if (turned && TABS[shown]) tops[shown] = $('lv').scrollTop;
  $('lv').classList.toggle('one', !!S.open);
  if (S.open) {
    write('lv-left', `<button type="button" class="lv-back" data-act="lv-back">${icon('back', 22)}${{ new: 'Terbaru', inst: 'Bacaan alat', who: 'Orang' }[S.tab]}</button>`); write('lv-head', '');
    const again = write('lv-list', item ? `<div class="lv-item">${item.html}</div>` : '<p class="empty">Tidak ditemukan. Mungkin sudah dihapus, atau akun ini tidak boleh melihatnya.</p>'), of = item?.inst ? `${key} ${JSON.stringify(item.inst.rows)} ${L.rain.length}` : '';
    if (item?.inst?.last && (again || of !== charted)) drawChart(item.inst); charted = of; if (item && S.open.k === 'f') fillPhotos(ctx, S.open.id, false);
  } else {
    const t = TABS[S.tab](); write('lv-left', new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' })); write('lv-head', `<h1>${esc(t.title)}</h1>${t.sub ? `<p class="hint">${esc(t.sub)}</p>` : ''}${t.warn ? `<div class="lv-warn">${t.warn}</div>` : ''}`);
    write('lv-tabs', [['new', 'Terbaru'], ['inst', 'Bacaan alat'], ['who', 'Orang']].map(([k, l]) => `<button type="button" class="tab${k === S.tab ? ' on' : ''}" data-act="lv-tab" data-tab="${k}" aria-pressed="${k === S.tab}">${l}</button>`).join('')); write('lv-filters', filters()); write('lv-list', t.list);
  }
  if (turned) { $('lv').scrollTop = S.open ? 0 : tops[S.tab] || 0; shown = key; } // back in the list: where it was, not at the top
  status(); await drawMap(ctx, item, turned);
}
async function drawMap(ctx, item, turned) {
  const map = onScreen?.map; if (!map?.getSource('lv-people')) return; const people = choose();
  showInst(S.open?.k === 'i' ? S.open.id : ''); showInstruments(ctx, true); await drawFeatures(ctx, ctx.featureCache.saved()); if (onScreen?.map !== map) return; // the instruments may ask the server first: not waited for
  map.getSource('lv-people').setData({ type: 'FeatureCollection', features: people.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: ll(p.e, p.n) }, properties: { pid: p.id, img: `who:${initials(p.name)}:${dayOf(new Date(p.t)) === today() ? 1 : 0}`, lbl: `lbl:${p.name}` } })) });
  map.getSource('lv-line').setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: item?.line ? item.line.map(([e, k]) => ll(e, k)) : [] } }); mark(item?.at ? [item.at.e, item.at.n] : null);
  if (S.open) { if (turned && item?.at) map.easeTo({ center: ll(item.at.e, item.at.n), zoom: Math.max(map.getZoom(), 16), duration: fitted ? 500 : 0 }); else if (turned && item?.line) fitEN(boxOf(item.line), fitted ? 500 : 0); if (item) fitted ||= 'open'; return; }
  const key = [S.tab, S.pit, S.tab === 'new' ? S.days + S.type : S.kind].join('|'); if (key === fitted) return; // the map moves by itself only when the choice changes
  const box = boxOf([...L.points.filter(onMap.feature).flatMap((f) => (f.geom.type === 'Point' ? [f.geom.coordinates] : f.geom.coordinates)), ...[...L.insts.filter(onMap.inst), ...people].map(placeOf).filter(Boolean).map((p) => [p.e, p.n])]);
  if (box) { map.fitBounds([ll(box[0], box[1]), ll(box[2], box[3])], { padding: { top: 66, left: 52, right: 66, bottom: 40 }, maxZoom: 17, duration: fitted ? 500 : 0 }); fitted = key; }
}
function boxOf(pts) { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [e, k] of pts) { b[0] = Math.min(b[0], e); b[1] = Math.min(b[1], k); b[2] = Math.max(b[2], e); b[3] = Math.max(b[3], k); } return b[0] <= b[2] ? b : null; }

// ---------- people on the map ----------
function personImage(id) { // 'who:<initials>:<1|0>'; 0 = nothing recorded today, so greyer
  const [, text, now] = id.split(':'), w = 34 * PR, h = 42 * PR, m = w / 2, c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d');
  const drop = (r, color) => { x.beginPath(); x.arc(m, m, r * PR, Math.PI * 0.68, Math.PI * 2.32); x.lineTo(m, h - (16 - r) * 1.6 * PR); x.closePath(); x.fillStyle = color; x.fill(); };
  drop(15.6, 'rgba(16,38,58,.55)'); drop(14.8, '#fff'); drop(12.8, now === '1' ? '#10263a' : '#8496a1');
  x.font = `700 ${13 * PR}px "Fira Sans Condensed", system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(text, m, m + PR * 0.8); return x.getImageData(0, 0, w, h);
}
function addPeople(map) {
  const none = { type: 'FeatureCollection', features: [] };
  map.moveLayer('sel', 'pts'); // the ring under the symbols and names, not across them
  map.on('styleimagemissing', ({ id }) => { if (id.startsWith('who:') && !map.hasImage(id)) map.addImage(id, personImage(id), { pixelRatio: PR }); });
  map.addSource('lv-line', { type: 'geojson', data: none }); map.addLayer({ id: 'lv-line', type: 'line', source: 'lv-line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffcb05', 'line-width': 11 } }, 'lines');
  map.addSource('lv-people', { type: 'geojson', data: none });
  map.addLayer({ id: 'lv-people', type: 'symbol', source: 'lv-people', layout: { 'icon-image': ['get', 'img'], 'icon-anchor': 'bottom', 'icon-offset': [0, -9], 'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 14, 0.85, 16, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({ id: 'lv-names', type: 'symbol', source: 'lv-people', minzoom: 14.5, layout: { 'icon-image': ['get', 'lbl'], 'icon-anchor': 'left', 'icon-offset': [17, -PERSON], 'icon-padding': 1 } });
}
// what the finger meant: the nearest symbol, a line only when no symbol is near (people, instruments and points often sit on one spot)
function hitAt(map, p) {
  const hits = map.queryRenderedFeatures([[p.x - 16, p.y - 16], [p.x + 16, p.y + 16]], { layers: ['lv-people', 'inst', 'pts', 'lines'].filter((l) => map.getLayer(l)) }), far = (f) => { const q = map.project(f.geometry.coordinates); return Math.hypot(q.x - p.x, q.y - (f.layer.id === 'lv-people' ? PERSON : 0) - p.y); };
  const h = hits.filter((f) => f.geometry.type === 'Point').sort((a, b) => far(a) - far(b))[0] || hits[0], q = h?.properties; return !q ? null : q.pid ? ['p', q.pid] : q.iid ? ['i', q.iid] : ['f', q.id];
}

// ---------- staying up to date ----------
async function refresh(ctx, byHand = false) {
  if (busy) return; busy = true; status();
  try {
    const had = L ? new Set(L.feed.map((k) => k.id)) : null; await ctx.featureCache.all(true);
    if ((byHand || staleInst()) && [...(await ctx.types())].some((t) => t.kind === 'instrumen') && !(await pullInst(ctx, !byHand))) throw Object.assign(new Error('offline'), { code: 'offline' });
    at = Date.now(); bad = ''; await gather(ctx);
    if (L.feed.some((k) => k.by && !L.names[k.by])) { await ctx.learnNames(); await gather(ctx); } // someone new in the team, or the first time on this phone
    const news = had ? L.feed.filter((k) => !had.has(k.id)) : []; if (news.length && $('lv')) toast(news.length === 1 ? `${who(news[0].by)}: ${news[0].f ? news[0].f.name || typeName(news[0].f.type_code) : `bacaan ${news[0].i.id}`}` : `${news.length} catatan baru`);
  } catch (e) {
    if (e.code === 'revoked') ctx.recheck(); bad = e.code === 'offline' ? 'Tanpa sinyal' : 'Gagal memperbarui'; if (byHand) toast(e.code === 'offline' ? 'Tidak ada sinyal. Yang tampil data terakhir.' : e.message); if (!['offline', 'revoked'].includes(e.code)) console.error(e);
    if (!L) write('lv-head', '<h1>Belum ada data di perangkat ini</h1><p class="hint">Pertama kali butuh sinyal. Halaman mencoba lagi sendiri tiap menit.</p>');
  } finally { busy = false; }
  status(); await draw(ctx);
}
const here = () => location.hash === '#/live', visible = () => document.visibilityState === 'visible';
let ctxNow = null;
document.addEventListener('visibilitychange', () => { if (!here() || !ctxNow) return; if (!visible()) return put('gp_live_seen', Date.now()); seen = get('gp_live_seen', seen); if (Date.now() - at > 60000) refresh(ctxNow); else draw(ctxNow); });
window.addEventListener('popstate', () => { if (here() && S.open && ctxNow) { S.open = null; draw(ctxNow); } }); // the browser's Back leaves what is open, not the page

function open(ctx, k, id) {
  if (!S.open) history.pushState({ lv: 1 }, ''); S.open = { k, id }; document.querySelector('.livewrap')?.classList.remove('big'); return draw(ctx);
}
function close(ctx) { if (history.state?.lv) history.back(); else { S.open = null; draw(ctx); } } // back() comes in through popstate
// Android Back: first what is open, then the big map; false = leave the page
export function liveBack() {
  const w = document.querySelector('.livewrap'); if (w?.classList.contains('big')) { w.classList.remove('big'); return true; }
  if (!S.open || !ctxNow) return false; S.open = null; draw(ctxNow); return true;
}

export async function liveView() {
  setBar('Live', '', true); document.body.classList.add('fullmap'); S.open = null; S.more = STEP; shown = charted = fitted = ''; tops = {}; seen = get('gp_live_seen', Date.now());
  return `<div class="mapwrap livewrap">${mapHtml(`<div class="mapbtns"><button type="button" class="fab lv-lay" data-act="layers" aria-label="Lapisan, peta, dan ortho">${icon('layers', 24)}<span>Lapisan</span></button><button type="button" class="fab lv-big" data-act="lv-big" aria-label="Perbesar atau kecilkan peta">${icon('bigger', 24)}${icon('smaller', 24)}</button></div>`)}
    <section class="pane" id="lv" aria-label="Live"><div class="lv-top"><div id="lv-left"></div><span id="lv-at" role="status"></span><button type="button" class="ib" id="lv-again" data-act="lv-again" aria-label="Perbarui sekarang">${icon('again', 22)}</button></div>
      <div id="lv-head"><p class="loading">Memuat...</p></div><div id="lv-tabs" class="tabs"></div><div id="lv-filters"></div><div id="lv-list"></div></section>
    <div id="sheet" class="sheet" hidden></div></div>`;
}
export async function liveMounted(ctx) {
  ctxNow = ctx; at = ctx.featureCache.at(); bad = ''; bindSheetDrag();
  window.addEventListener('hashchange', () => put('gp_live_seen', Date.now()), { once: true }); // left for another page: seen
  if (at) { await gather(ctx); await draw(ctx); } // what this phone already has, at once
  clearInterval(timer); timer = setInterval(() => { if (!here()) return clearInterval(timer); if (visible()) refresh(ctx); }, 60000);
  refresh(ctx);
  try {
    const map = await mountMap($('map'), ctx, { gps: false, view: 'gp_live_view', keep: onMap, onTap: (_, e) => { const h = hitAt(e.target, e.point); if (h) open(ctx, ...h); } }); if (onScreen?.map !== map) return;
    addPeople(map); map.on('mousemove', (e) => { map.getCanvas().style.cursor = hitAt(map, e.point) ? 'pointer' : ''; }); await draw(ctx);
  } catch (e) { console.error(e); $('map')?.insertAdjacentHTML('beforeend', '<p class="empty">Peta tidak bisa ditampilkan di sini. Daftarnya tetap bisa dipakai.</p>'); }
}

export const liveActions = {
  ...lapisanActions, 'photo-open': fotoActions['photo-open'],
  close() { sheet(''); },
  // chosen in Lapisan: opened here, beside the map
  fly(ctx, el) { sheet(''); return open(ctx, 'f', el.dataset.id); }, 'inst-fly'(ctx, el) { sheet(''); return open(ctx, 'i', el.dataset.id); }, 'inst-open'(ctx, el) { sheet(''); return open(ctx, 'i', el.dataset.id); },
  menu() { $('menu').click(); },
  copy: (ctx, el) => copyText(el.dataset.text),
  'lv-open': (ctx, el) => open(ctx, el.dataset.k, el.dataset.id),
  'lv-back': (ctx) => close(ctx),
  'lv-tab'(ctx, el) { S.tab = el.dataset.tab; S.more = STEP; save(); return draw(ctx); },
  'lv-urgent'(ctx) { S.urgent = true; return draw(ctx); },
  'lv-more'(ctx) { S.more += STEP; return draw(ctx); },
  'lv-all'(ctx) { S.pit = S.type = ''; S.days = '0'; save(); return draw(ctx); },
  'lv-range'(ctx, el) { S.range = el.dataset.v; save(); const i = L.all.find((x) => x.id === S.open?.id); if (i) drawChart(i); },
  'lv-again': (ctx) => refresh(ctx, true),
  'lv-big'() { document.querySelector('.livewrap').classList.toggle('big'); },
  'lv-go'(ctx, el) { navigateTo({ e: Number(el.dataset.e), n: Number(el.dataset.n), name: el.dataset.name }); ctx.go('#/peta'); },
};
export const liveChanges = { 'lv-set'(ctx, el) { S[el.dataset.key] = el.value; S.more = STEP; save(); return draw(ctx); } };
