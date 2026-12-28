// Data: everything as a table, for the office and for the field. Works without signal from this phone's copy.
import { esc, setBar, today, fullDay, PITS } from '../ui.js';
import { featureSheets, featureRow, toCsv, toKml, download } from '../export.js';
import { badge, icon } from '../icons.js';
import { styleOf } from '../maplayers.js';
import { ll, sheet, bindSheetDrag } from './mapview.js';
import { canEdit } from './lapisan.js';
import { catatActions, formSheet } from './catat.js';
import { KINDS, instrumentTabHtml, instrumentTabMounted, exportInstruments, pullInst, staleInst } from './instrumen.js';

const state = { tab: 'titik', pit: '', status: '', type: '', from: '', to: '', id: '' };
const filling = () => document.body.classList.contains('sheet-open'); // a form is open: the table under it waits
const isInst = () => Boolean(KINDS[state.tab]);
const localDay = (iso) => { const d = new Date(iso), p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }; // the day it was here, not in Greenwich

// This phone's copy is shown at once: with an expired login and no signal, one question to the server takes 25 s to fail.
// When the server does have something newer the table is drawn again.
let asked = 0;
function fromCopy(ctx, saved, ask) {
  if (!saved) return ask();
  if (Date.now() - asked > 30000) { asked = Date.now(); const old = JSON.stringify(saved); ask().then((now) => { if (now && JSON.stringify(now) !== old && location.hash === '#/data' && !filling()) ctx.render(); }).catch(() => {}); }
  return saved;
}
async function load(ctx) {
  const types = await ctx.types(), kind = new Map(types.map((t) => [t.code, t.kind]));
  const names = ctx.names();
  const waiting = [...ctx.outbox.pending(), ...ctx.outbox.denied()].map((f) => ({ ...f, created_at: f.created_at || f.updated_at, created_by: f.created_by || ctx.me.member_id, waiting: true })), ids = new Set(waiting.map((f) => f.id));
  const saved = ctx.featureCache.saved(), all = [...(await fromCopy(ctx, saved.length ? saved : null, () => ctx.featureCache.all())).filter((f) => !ids.has(f.id)), ...waiting].filter((f) => !f.deleted);
  const shown = all.filter((f) => kind.get(f.type_code) === state.tab && (!state.pit || f.pit === state.pit) && (!state.type || f.type_code === state.type)
    && (!state.from || localDay(f.created_at) >= state.from) && (!state.to || localDay(f.created_at) <= state.to)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return { types, names, shown };
}

const opts = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
// instrument tabs only for members who may see that instrument type; on a wide screen they stand in the menu at the left
export function dataTabs(types) {
  const seen = new Set(types.map((t) => t.code));
  return [['titik', 'Titik'], ['garis', 'Garis'], ...Object.entries({ gwl: 'GWL', drainhole: 'Drainhole', crack: 'Crack meter' }).filter(([k]) => seen.has(k))].map(([k, t]) => [k, t, state.tab === k]);
}
export const openTab = (tab) => { state.tab = tab; state.type = ''; state.id = ''; };
const tabs = async (ctx) => dataTabs(await ctx.types()).map(([k, t]) => `<button type="button" class="tab${state.tab === k ? ' on' : ''}" data-act="tab" data-tab="${k}" aria-pressed="${state.tab === k}">${t}</button>`).join('');
// the date as we write it; the phone's own calendar opens on a tap (its field writes mm/dd/yyyy on a laptop set to English)
const dateField = (label, key) => `<label class="datef">${label}<span class="dval">${state[key] ? fullDay(state[key]) : 'Semua'}</span><input type="date" data-change="filter" data-key="${key}" id="f-${key}" value="${state[key]}" max="${today()}"></label>`;
const page = async (ctx, count, filter, table) => `<div class="wide data">
  <div class="head"><h1>Data lapangan</h1><div class="btns">${isInst() ? '' : `<button type="button" class="btn" data-act="kml">${icon('down', 18)}KML</button>`}<button type="button" class="btn" data-act="csv">${icon('down', 18)}CSV</button><button type="button" class="btn primary" data-act="xlsx">${icon('down', 18)}Excel</button></div></div>
  <div class="tabs">${await tabs(ctx)}</div>
  <div class="filters">
    <label>Pit<select data-change="filter" data-key="pit" id="f-pit">${opts([['', 'Semua'], ...PITS.map((p) => [p, p])], state.pit)}</select></label>${filter}
    ${dateField('Dari', 'from')}${dateField('Sampai', 'to')}
    <span class="count">${count}</span></div>${table}</div><div class="veil"><div id="sheet" class="sheet" hidden></div></div>`;

export async function dataView(ctx) {
  setBar('Data');
  if (isInst()) {
    if (staleInst(30000)) pullInst(ctx).then((ok) => { if (ok && location.hash === '#/data' && isInst() && !filling()) ctx.render(); });
    const t = await instrumentTabHtml(ctx, state.tab, state);
    return page(ctx, t.count, `<label>Status<select data-change="filter" data-key="status" id="f-status">${opts([['', 'Semua'], ['aktif', 'Aktif'], ['tidak aktif', 'Tidak aktif']], state.status)}</select></label><label>ID<select data-change="filter" data-key="id">${opts([['', 'Semua'], ...t.ids.map((i) => [i, i])], t.pick)}</select></label>`, t.html);
  }
  const { types, names, shown } = await load(ctx);
  const may = shown.some((f) => canEdit(ctx, f)), rows = shown.map((f) => { const r = featureRow(f, types.find((t) => t.code === f.type_code), names);
    return `<tr data-act="show" data-id="${esc(f.id)}"><th scope="row"><button type="button" class="idc" aria-label="Lihat ${esc(r.Nama || r.Jenis)} di peta">${badge(f.type_code, styleOf(f).color)}<span><b>${esc(r.Nama || 'Baru')}</b><small>${esc(r.Jenis)}</small>${f.attrs?.prioritas ? '<span class="lvl lvl3">Prioritas</span>' : ''}</span></button></th><td>${esc(r.Pit)}</td><td class="num"><span class="cap">E</span>${r['Zona UTM'] ? `${r['Zona UTM']} ` : ''}${r.Easting}</td><td class="num"><span class="cap">N</span>${r.Northing}</td><td>${esc(r.Tanggal)}</td><td>${esc(r['Dibuat oleh'])}${f.waiting ? ' <span class="tag wait">Belum terkirim</span>' : ''}</td><td class="note-c">${esc(r.Catatan)}</td>${may ? `<td class="act">${canEdit(ctx, f) ? `<button type="button" class="ib" data-act="edit" data-id="${esc(f.id)}" aria-label="Ubah ${esc(r.Nama || r.Jenis)}">${icon('edit', 18)}</button>` : ''}</td>` : ''}</tr>`; }).join('');
  return page(ctx, `${shown.length} ${state.tab}`, `<label>Jenis<select data-change="filter" data-key="type" id="f-type">${opts([['', 'Semua'], ...types.filter((t) => t.kind === state.tab).map((t) => [t.code, t.label])], state.type)}</select></label>`,
    `<div class="tbl"><table class="t flow"><thead><tr><th scope="col">Nama</th><th scope="col">Pit</th><th scope="col" class="num">Easting</th><th scope="col" class="num">Northing</th><th scope="col">Tanggal</th><th scope="col">Dibuat oleh</th><th scope="col">Catatan</th>${may ? '<th scope="col"><span class="vh">Ubah</span></th>' : ''}</tr></thead><tbody id="rows">${rows}</tbody></table>${rows ? '' : '<p class="empty">Belum ada data untuk pilihan ini.</p>'}</div>`);
}

export const dataMounted = () => { bindSheetDrag(); return isInst() && instrumentTabMounted(); };

const fname = (ext) => `Data_lapangan_${state.tab}_${today()}.${ext}`;
// corrected in a window over the table; afterwards the table is where it was
const editing = (ctx, q) => formSheet(ctx, q, async () => { const y = scrollY; sheet(''); await ctx.render(); scrollTo(0, y); });
export const dataActions = {
  ...catatActions,
  edit: (ctx, el) => editing(ctx, { id: el.dataset.id }),
  'inst-edit': (ctx, el) => editing(ctx, { iid: el.dataset.id }),
  tab(ctx, el) { openTab(el.dataset.tab); ctx.render(); },
  'inst-pick'(ctx, el) { state.id = el.dataset.id; return ctx.render(); },
  show(ctx, el) { // from the table to the place itself
    const f = ctx.feature(el.dataset.id); if (!f || String(getSelection())) return; // selecting a coordinate to copy is not a tap
    const c = f.geom.type === 'Point' ? f.geom.coordinates : f.geom.coordinates[Math.floor(f.geom.coordinates.length / 2)];
    localStorage.setItem('gp_view', JSON.stringify({ center: ll(c[0], c[1]), zoom: 17 })); ctx.go('#/peta');
  },
  async xlsx(ctx) {
    if (isInst()) return exportInstruments(ctx, state.tab, state, 'xlsx');
    const { types, names, shown } = await load(ctx);
    const wb = XLSX.utils.book_new();
    const sheets = featureSheets(shown, types, names);
    for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name);
    if (!Object.keys(sheets).length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Tidak ada data']]), 'Data');
    return download(fname('xlsx'), new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  },
  async csv(ctx) { if (isInst()) return exportInstruments(ctx, state.tab, state, 'csv'); const { types, names, shown } = await load(ctx); return download(fname('csv'), toCsv(shown.map((f) => featureRow(f, types.find((t) => t.code === f.type_code), names))), 'text/csv'); },
  async kml(ctx) { const { types, shown } = await load(ctx); return download(fname('kml'), toKml(shown, types), 'application/vnd.google-earth.kml+xml'); },
};
export const dataChanges = { filter(ctx, el) { state[el.dataset.key] = el.value; ctx.render(); } };
